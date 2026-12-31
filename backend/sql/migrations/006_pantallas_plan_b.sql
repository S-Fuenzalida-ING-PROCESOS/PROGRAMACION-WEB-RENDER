-- ============================================================================
-- PANTALLAS DEL PLAN B EN RENDER
--
-- La grilla de horarios y el calendario de evaluaciones de Render son ahora
-- las mismas pantallas de la implementación de Apps Script del plan B,
-- guardando cada movimiento en el dashboard (SQL).
--
-- maestro_datos     Última lectura del MAESTRO por período (cursos, cohortes por
--                   plan, disponibilidad, salas, JORNADA, bloques de examen…), tal
--                   como la entregan web.horarios.datos y web.evaluaciones.datos.
--                   Se usa si el MAESTRO no responde al abrir una pantalla.
-- feriados_periodo  Feriados y suspensiones parciales del calendario de
--                   evaluaciones, por período (en el plan B viven en las
--                   propiedades del script).
-- ============================================================================

CREATE TABLE IF NOT EXISTS maestro_datos (
  periodo VARCHAR(100) NOT NULL REFERENCES periodos(codigo) ON UPDATE CASCADE,
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('horarios', 'evaluaciones')),
  datos JSON NOT NULL,
  leido_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (periodo, tipo)
);

CREATE TABLE IF NOT EXISTS feriados_periodo (
  periodo VARCHAR(100) NOT NULL REFERENCES periodos(codigo) ON UPDATE CASCADE,
  fecha DATE NOT NULL,
  tipo VARCHAR(10) NOT NULL DEFAULT 'completo' CHECK (tipo IN ('completo', 'parcial')),
  desde VARCHAR(5),                  -- "14:00" (solo parcial)
  hasta VARCHAR(5),                  -- "23:59" (solo parcial)
  motivo VARCHAR(255) NOT NULL DEFAULT '',
  usuario VARCHAR(255),
  actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (periodo, fecha)
);

-- Los feriados que ya estaban marcados en los dashboards pasan a su período
-- (como feriado completo). La columna dashboards.feriados queda sin uso.
INSERT INTO feriados_periodo (periodo, fecha, tipo, motivo)
SELECT DISTINCT d.periodo, (f.valor)::date, 'completo', ''
FROM dashboards d
CROSS JOIN LATERAL (
  SELECT CASE json_typeof(e) WHEN 'string' THEN e #>> '{}' WHEN 'object' THEN e ->> 'date' END AS valor
  FROM json_array_elements(CASE WHEN json_typeof(d.feriados) = 'array' THEN d.feriados ELSE '[]'::json END) e
) f
WHERE f.valor ~ '^\d{4}-\d{2}-\d{2}$'
ON CONFLICT (periodo, fecha) DO NOTHING;
