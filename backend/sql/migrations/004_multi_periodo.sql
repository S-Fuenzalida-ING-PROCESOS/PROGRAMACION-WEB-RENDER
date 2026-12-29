-- ============================================================================
-- MÚLTIPLES PERÍODOS
--
-- Cada período (p. ej. 202710, 202720) tiene su propio MAESTRO, sus propios
-- cursos y sus propios dashboards. Todos los registros de la base quedan
-- asociados al período que les corresponde:
--
--   periodos                 catálogo de períodos (abierto / cerrado)
--   dashboards               periodo  → periodos
--   horas_programables       periodo  → periodos
--   pruebas_programables     periodo  → periodos
--   horas_registradas        periodo  = el de su dashboard y el de su curso
--   pruebas_registradas      periodo  = el de su dashboard y el de su prueba
--   maestro_estado_horas     periodo  = el de su dashboard
--   maestro_estado_pruebas   periodo  = el de su dashboard
--
-- La coherencia la asegura la propia base con claves foráneas compuestas
-- (dashboard_id, periodo) y (hora_programable_id, periodo): no se puede
-- registrar una hora de un curso de 202710 en un dashboard de 202720.
-- Si un INSERT no indica el período, un trigger lo toma del dashboard.
--
-- usuarios, profesores y salas son catálogos comunes a todos los períodos
-- (una persona o una sala es la misma en cada semestre). Lo que cambia por
-- período (profesor asignado, disponibilidad, sala del curso) ya está en
-- horas_programables / pruebas_programables, que sí tienen período.
-- ============================================================================

-- 1. Catálogo de períodos ------------------------------------------------------
CREATE TABLE IF NOT EXISTS periodos (
  codigo VARCHAR(100) PRIMARY KEY,
  nombre VARCHAR(255),
  estado VARCHAR(20) NOT NULL DEFAULT 'abierto',
  fecha_inicio DATE,
  fecha_fin DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_periodos_estado CHECK (estado IN ('abierto', 'cerrado'))
);

-- Los períodos que ya se usan. "anterior" (datos de antes de los períodos)
-- queda cerrado: solo lectura, como hasta ahora.
INSERT INTO periodos (codigo, nombre, estado)
SELECT p.periodo,
       CASE WHEN p.periodo = 'anterior' THEN 'Anterior (antes de separar por período)' ELSE p.periodo END,
       CASE WHEN p.periodo = 'anterior' THEN 'cerrado' ELSE 'abierto' END
FROM (
  SELECT periodo FROM dashboards
  UNION SELECT periodo FROM horas_programables
  UNION SELECT periodo FROM pruebas_programables
) p
WHERE p.periodo IS NOT NULL
ON CONFLICT (codigo) DO NOTHING;

-- 2. Dashboards y catálogos de cursos → periodos ---------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_dashboards_periodo') THEN
    ALTER TABLE dashboards ADD CONSTRAINT fk_dashboards_periodo
      FOREIGN KEY (periodo) REFERENCES periodos(codigo) ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_horas_prog_periodo') THEN
    ALTER TABLE horas_programables ADD CONSTRAINT fk_horas_prog_periodo
      FOREIGN KEY (periodo) REFERENCES periodos(codigo) ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pruebas_prog_periodo') THEN
    ALTER TABLE pruebas_programables ADD CONSTRAINT fk_pruebas_prog_periodo
      FOREIGN KEY (periodo) REFERENCES periodos(codigo) ON UPDATE CASCADE;
  END IF;

  -- Claves (id, periodo) para las claves foráneas compuestas
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uk_dashboards_id_periodo') THEN
    ALTER TABLE dashboards ADD CONSTRAINT uk_dashboards_id_periodo UNIQUE (id, periodo);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uk_horas_prog_id_periodo') THEN
    ALTER TABLE horas_programables ADD CONSTRAINT uk_horas_prog_id_periodo UNIQUE (id, periodo);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uk_pruebas_prog_id_periodo') THEN
    ALTER TABLE pruebas_programables ADD CONSTRAINT uk_pruebas_prog_id_periodo UNIQUE (id, periodo);
  END IF;
END $$;

-- 3. Columna periodo en los registros, rellenada desde su dashboard -------------
ALTER TABLE horas_registradas      ADD COLUMN IF NOT EXISTS periodo VARCHAR(100);
ALTER TABLE pruebas_registradas    ADD COLUMN IF NOT EXISTS periodo VARCHAR(100);
ALTER TABLE maestro_estado_horas   ADD COLUMN IF NOT EXISTS periodo VARCHAR(100);
ALTER TABLE maestro_estado_pruebas ADD COLUMN IF NOT EXISTS periodo VARCHAR(100);

UPDATE horas_registradas t      SET periodo = d.periodo FROM dashboards d WHERE d.id = t.dashboard_id AND t.periodo IS NULL;
UPDATE pruebas_registradas t    SET periodo = d.periodo FROM dashboards d WHERE d.id = t.dashboard_id AND t.periodo IS NULL;
UPDATE maestro_estado_horas t   SET periodo = d.periodo FROM dashboards d WHERE d.id = t.dashboard_id AND t.periodo IS NULL;
UPDATE maestro_estado_pruebas t SET periodo = d.periodo FROM dashboards d WHERE d.id = t.dashboard_id AND t.periodo IS NULL;

ALTER TABLE horas_registradas      ALTER COLUMN periodo SET NOT NULL;
ALTER TABLE pruebas_registradas    ALTER COLUMN periodo SET NOT NULL;
ALTER TABLE maestro_estado_horas   ALTER COLUMN periodo SET NOT NULL;
ALTER TABLE maestro_estado_pruebas ALTER COLUMN periodo SET NOT NULL;

-- 4. Si un INSERT no trae el período, se toma del dashboard ---------------------
CREATE OR REPLACE FUNCTION fijar_periodo_desde_dashboard() RETURNS trigger AS $$
BEGIN
  IF NEW.periodo IS NULL THEN
    SELECT d.periodo INTO NEW.periodo FROM dashboards d WHERE d.id = NEW.dashboard_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_horas_reg_periodo ON horas_registradas;
CREATE TRIGGER trg_horas_reg_periodo BEFORE INSERT ON horas_registradas
  FOR EACH ROW EXECUTE FUNCTION fijar_periodo_desde_dashboard();
DROP TRIGGER IF EXISTS trg_pruebas_reg_periodo ON pruebas_registradas;
CREATE TRIGGER trg_pruebas_reg_periodo BEFORE INSERT ON pruebas_registradas
  FOR EACH ROW EXECUTE FUNCTION fijar_periodo_desde_dashboard();
DROP TRIGGER IF EXISTS trg_estado_horas_periodo ON maestro_estado_horas;
CREATE TRIGGER trg_estado_horas_periodo BEFORE INSERT ON maestro_estado_horas
  FOR EACH ROW EXECUTE FUNCTION fijar_periodo_desde_dashboard();
DROP TRIGGER IF EXISTS trg_estado_pruebas_periodo ON maestro_estado_pruebas;
CREATE TRIGGER trg_estado_pruebas_periodo BEFORE INSERT ON maestro_estado_pruebas
  FOR EACH ROW EXECUTE FUNCTION fijar_periodo_desde_dashboard();

-- 5. Coherencia: el registro, su dashboard y su curso son del mismo período -----
-- Se crean NOT VALID (rigen para todo lo nuevo) y luego se validan los datos
-- existentes. Si algún registro antiguo mezcla períodos, la migración no
-- falla: deja un aviso en el log y esa clave queda sin validar para lo antiguo.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_horas_reg_dashboard_periodo') THEN
    ALTER TABLE horas_registradas ADD CONSTRAINT fk_horas_reg_dashboard_periodo
      FOREIGN KEY (dashboard_id, periodo) REFERENCES dashboards(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_horas_reg_prog_periodo') THEN
    ALTER TABLE horas_registradas ADD CONSTRAINT fk_horas_reg_prog_periodo
      FOREIGN KEY (hora_programable_id, periodo) REFERENCES horas_programables(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pruebas_reg_dashboard_periodo') THEN
    ALTER TABLE pruebas_registradas ADD CONSTRAINT fk_pruebas_reg_dashboard_periodo
      FOREIGN KEY (dashboard_id, periodo) REFERENCES dashboards(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pruebas_reg_prog_periodo') THEN
    ALTER TABLE pruebas_registradas ADD CONSTRAINT fk_pruebas_reg_prog_periodo
      FOREIGN KEY (prueba_programable_id, periodo) REFERENCES pruebas_programables(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_estado_horas_dashboard_periodo') THEN
    ALTER TABLE maestro_estado_horas ADD CONSTRAINT fk_estado_horas_dashboard_periodo
      FOREIGN KEY (dashboard_id, periodo) REFERENCES dashboards(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_estado_pruebas_dashboard_periodo') THEN
    ALTER TABLE maestro_estado_pruebas ADD CONSTRAINT fk_estado_pruebas_dashboard_periodo
      FOREIGN KEY (dashboard_id, periodo) REFERENCES dashboards(id, periodo)
      ON UPDATE CASCADE ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

DO $$
DECLARE
  r RECORD;
  n INTEGER;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('horas_registradas', 'fk_horas_reg_dashboard_periodo',
        'SELECT count(*) FROM horas_registradas t JOIN dashboards d ON d.id = t.dashboard_id WHERE d.periodo <> t.periodo'),
      ('horas_registradas', 'fk_horas_reg_prog_periodo',
        'SELECT count(*) FROM horas_registradas t JOIN horas_programables p ON p.id = t.hora_programable_id WHERE p.periodo <> t.periodo'),
      ('pruebas_registradas', 'fk_pruebas_reg_dashboard_periodo',
        'SELECT count(*) FROM pruebas_registradas t JOIN dashboards d ON d.id = t.dashboard_id WHERE d.periodo <> t.periodo'),
      ('pruebas_registradas', 'fk_pruebas_reg_prog_periodo',
        'SELECT count(*) FROM pruebas_registradas t JOIN pruebas_programables p ON p.id = t.prueba_programable_id WHERE p.periodo <> t.periodo'),
      ('maestro_estado_horas', 'fk_estado_horas_dashboard_periodo', 'SELECT 0'),
      ('maestro_estado_pruebas', 'fk_estado_pruebas_dashboard_periodo', 'SELECT 0')
    ) AS v(tabla, restriccion, consulta)
  LOOP
    EXECUTE r.consulta INTO n;
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', r.tabla, r.restriccion);
    ELSE
      RAISE WARNING '[004_multi_periodo] % registro(s) de % mezclan períodos; % queda sin validar para los datos antiguos.', n, r.tabla, r.restriccion;
    END IF;
  END LOOP;
END $$;

-- 6. Índices ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_horas_registradas_periodo ON horas_registradas(periodo);
CREATE INDEX IF NOT EXISTS idx_pruebas_registradas_periodo ON pruebas_registradas(periodo);
CREATE INDEX IF NOT EXISTS idx_maestro_estado_horas_periodo ON maestro_estado_horas(periodo);
CREATE INDEX IF NOT EXISTS idx_maestro_estado_pruebas_periodo ON maestro_estado_pruebas(periodo);
