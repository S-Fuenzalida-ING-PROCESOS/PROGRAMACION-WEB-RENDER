-- ============================================================================
-- SINCRONIZACIÓN CON EL MAESTRO (misma lógica que MAESTRO-DRIVE/respaldo-web)
--
-- lc / fila_maestro: lista cruzada y fila del curso en el MAESTRO, que vienen
--   de la acción web.horarios.datos de Apps Script.
-- especialidades_semestres puede traer ahora { nombre, semestre, planes } para
--   revisar topes por plan de estudio (no requiere cambio de esquema).
--
-- maestro_estado_horas / maestro_estado_pruebas: por dashboard y celda del
--   MAESTRO (curso + día, o curso + fecha):
--     maestro = lo que tenía el MAESTRO al quedar sincronizado
--     base    = lo que tenía el dashboard en ese mismo momento
--   ACTUALIZAR MAESTRO envía solo las celdas que cambiaron respecto de "base"
--   y usa "maestro" para detectar si otra persona editó el MAESTRO entretanto.
-- ============================================================================

ALTER TABLE horas_programables ADD COLUMN IF NOT EXISTS lc VARCHAR(100);
ALTER TABLE horas_programables ADD COLUMN IF NOT EXISTS fila_maestro INTEGER;
ALTER TABLE pruebas_programables ADD COLUMN IF NOT EXISTS lc VARCHAR(100);
ALTER TABLE pruebas_programables ADD COLUMN IF NOT EXISTS fila_maestro INTEGER;

CREATE TABLE IF NOT EXISTS maestro_estado_horas (
  dashboard_id INTEGER NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  codigo VARCHAR(50) NOT NULL,
  seccion VARCHAR(50) NOT NULL,
  dia SMALLINT NOT NULL,
  maestro JSON NOT NULL DEFAULT '{}',
  base JSON NOT NULL DEFAULT '{}',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (dashboard_id, codigo, seccion, dia)
);

CREATE TABLE IF NOT EXISTS maestro_estado_pruebas (
  dashboard_id INTEGER NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  codigo VARCHAR(50) NOT NULL,
  seccion VARCHAR(50) NOT NULL,
  fecha DATE NOT NULL,
  maestro JSON NOT NULL DEFAULT '[]',
  base JSON NOT NULL DEFAULT '[]',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (dashboard_id, codigo, seccion, fecha)
);
