-- ============================================================================
-- RESPALDO DEL MAESTRO EN LA BASE SQL
--
-- El MAESTRO es la fuente de verdad. Esta base guarda una copia de respaldo,
-- por período, de lo que la web dejó escrito en el MAESTRO:
--
--   - Cada ACTUALIZAR MAESTRO guarda aquí, en paralelo, las celdas enviadas.
--   - La primera "Cargar Datos" de un período (respaldo vacío) lo inicializa
--     con todo el contenido del MAESTRO.
--   - "Usar Respaldo" reconstruye el dashboard desde estas tablas, sin leer el
--     MAESTRO (sirve si el MAESTRO se dañó o Apps Script no responde).
--
-- Una fila por celda del MAESTRO: (curso, día) en horarios y (curso, fecha) en
-- evaluaciones. "contenido" es la forma estructurada (bloques / tokens) y
-- "texto" es la celda tal como se escribe en el MAESTRO.
-- respaldo_maestro_historial guarda cada cambio (antes / después), para no
-- perder nada aunque una celda se sobrescriba.
-- ============================================================================

CREATE TABLE IF NOT EXISTS respaldo_maestro_horas (
  periodo VARCHAR(100) NOT NULL REFERENCES periodos(codigo) ON UPDATE CASCADE,
  codigo VARCHAR(100) NOT NULL,
  seccion VARCHAR(100) NOT NULL,
  dia SMALLINT NOT NULL CHECK (dia BETWEEN 1 AND 5),
  contenido JSON NOT NULL,           -- { "CLAS": [i], "AYUD": [i], "LABT": [i] } (índices de bloque)
  texto TEXT NOT NULL DEFAULT '',    -- "CLAS 10:30-12:20, AYUD 14:30-15:20"
  origen VARCHAR(20) NOT NULL,       -- 'carga' (inicialización) | 'envio' (ACTUALIZAR MAESTRO)
  usuario VARCHAR(255),
  envio VARCHAR(100),                -- id del envío en la hoja LOG CAMBIOS (HOR-…)
  actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (periodo, codigo, seccion, dia)
);

CREATE TABLE IF NOT EXISTS respaldo_maestro_pruebas (
  periodo VARCHAR(100) NOT NULL REFERENCES periodos(codigo) ON UPDATE CASCADE,
  codigo VARCHAR(100) NOT NULL,
  seccion VARCHAR(100) NOT NULL,
  fecha DATE NOT NULL,
  contenido JSON NOT NULL,           -- ["CLAS 10:30-12:20", "EXAM", ...]
  texto TEXT NOT NULL DEFAULT '',
  origen VARCHAR(20) NOT NULL,
  usuario VARCHAR(255),
  envio VARCHAR(100),                -- EVA-…
  actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (periodo, codigo, seccion, fecha)
);

CREATE TABLE IF NOT EXISTS respaldo_maestro_historial (
  id SERIAL PRIMARY KEY,
  periodo VARCHAR(100) NOT NULL REFERENCES periodos(codigo) ON UPDATE CASCADE,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('horas', 'pruebas')),
  codigo VARCHAR(100) NOT NULL,
  seccion VARCHAR(100) NOT NULL,
  dia SMALLINT,
  fecha DATE,
  texto_antes TEXT,
  texto_despues TEXT NOT NULL DEFAULT '',
  origen VARCHAR(20) NOT NULL,
  usuario VARCHAR(255),
  envio VARCHAR(100),
  creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_respaldo_historial_periodo ON respaldo_maestro_historial(periodo, creado_en);
CREATE INDEX IF NOT EXISTS idx_respaldo_historial_curso ON respaldo_maestro_historial(periodo, codigo, seccion);
