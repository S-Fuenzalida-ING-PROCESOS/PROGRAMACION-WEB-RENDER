import pool from '../db/pool.js';
import {
  limpiarBloques, firmaBloques, firmaTokens, textoCeldaHoras, textoCeldaPruebas,
  estadoHorasDesdeDatos, estadoPruebasDesdeDatos, fechaISO,
} from './maestro-sync.logic.js';

/*
 * Respaldo del MAESTRO en la base SQL (migración 005).
 *
 * El MAESTRO es la fuente de verdad; esta copia por período se actualiza en
 * paralelo con cada ACTUALIZAR MAESTRO y se inicializa con la primera "Cargar
 * Datos" del período. "Usar Respaldo" reconstruye un dashboard desde aquí sin
 * leer el MAESTRO. Cada cambio de celda queda en respaldo_maestro_historial.
 */

function separar(k) {
  const i = k.lastIndexOf('|');
  const curso = k.slice(0, i);
  const j = curso.indexOf('|');
  return { codigo: curso.slice(0, j), seccion: curso.slice(j + 1), resto: k.slice(i + 1) };
}

/**
 * Guarda celdas de horario en el respaldo del período.
 * filas: [{ codigo, seccion, dia, bloques }]
 * Devuelve cuántas celdas cambiaron (las iguales no se tocan).
 */
export async function guardarRespaldoHoras(periodo, filas, { origen, usuario = '', envio = '' }) {
  if (!filas.length) return 0;
  const previas = await pool.query(
    `SELECT codigo, seccion, dia, contenido, texto FROM respaldo_maestro_horas WHERE periodo = $1`,
    [periodo]
  );
  const antes = new Map(previas.rows.map((r) => [`${r.codigo}|${r.seccion}|${r.dia}`, r]));
  let cambiadas = 0;
  for (const f of filas) {
    const bloques = limpiarBloques(f.bloques);
    const texto = textoCeldaHoras(bloques);
    const prev = antes.get(`${f.codigo}|${f.seccion}|${f.dia}`);
    if (prev && firmaBloques(prev.contenido) === firmaBloques(bloques)) continue;
    await pool.query(
      `INSERT INTO respaldo_maestro_horas (periodo, codigo, seccion, dia, contenido, texto, origen, usuario, envio, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (periodo, codigo, seccion, dia) DO UPDATE SET
         contenido = EXCLUDED.contenido, texto = EXCLUDED.texto, origen = EXCLUDED.origen,
         usuario = EXCLUDED.usuario, envio = EXCLUDED.envio, actualizado_en = CURRENT_TIMESTAMP`,
      [periodo, f.codigo, f.seccion, f.dia, JSON.stringify(bloques), texto, origen, usuario || null, envio || null]
    );
    await pool.query(
      `INSERT INTO respaldo_maestro_historial (periodo, tipo, codigo, seccion, dia, texto_antes, texto_despues, origen, usuario, envio)
       VALUES ($1, 'horas', $2, $3, $4, $5, $6, $7, $8, $9)`,
      [periodo, f.codigo, f.seccion, f.dia, prev ? prev.texto : null, texto, origen, usuario || null, envio || null]
    );
    cambiadas += 1;
  }
  return cambiadas;
}

/**
 * Guarda celdas de evaluaciones en el respaldo del período.
 * filas: [{ codigo, seccion, fecha: 'YYYY-MM-DD', tokens }]
 */
export async function guardarRespaldoPruebas(periodo, filas, { origen, usuario = '', envio = '' }) {
  if (!filas.length) return 0;
  const previas = await pool.query(
    `SELECT codigo, seccion, to_char(fecha, 'YYYY-MM-DD') AS fecha, contenido, texto FROM respaldo_maestro_pruebas WHERE periodo = $1`,
    [periodo]
  );
  const antes = new Map(previas.rows.map((r) => [`${r.codigo}|${r.seccion}|${r.fecha}`, r]));
  let cambiadas = 0;
  for (const f of filas) {
    const fecha = fechaISO(f.fecha);
    if (!fecha) continue;
    const tokens = (f.tokens || []).map((t) => String(t).trim()).filter(Boolean);
    const texto = textoCeldaPruebas(tokens);
    const prev = antes.get(`${f.codigo}|${f.seccion}|${fecha}`);
    if (prev ? firmaTokens(prev.contenido) === firmaTokens(tokens) : !tokens.length) continue;
    await pool.query(
      `INSERT INTO respaldo_maestro_pruebas (periodo, codigo, seccion, fecha, contenido, texto, origen, usuario, envio, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (periodo, codigo, seccion, fecha) DO UPDATE SET
         contenido = EXCLUDED.contenido, texto = EXCLUDED.texto, origen = EXCLUDED.origen,
         usuario = EXCLUDED.usuario, envio = EXCLUDED.envio, actualizado_en = CURRENT_TIMESTAMP`,
      [periodo, f.codigo, f.seccion, fecha, JSON.stringify(tokens), texto, origen, usuario || null, envio || null]
    );
    await pool.query(
      `INSERT INTO respaldo_maestro_historial (periodo, tipo, codigo, seccion, fecha, texto_antes, texto_despues, origen, usuario, envio)
       VALUES ($1, 'pruebas', $2, $3, $4, $5, $6, $7, $8, $9)`,
      [periodo, f.codigo, f.seccion, fecha, prev ? prev.texto : null, texto, origen, usuario || null, envio || null]
    );
    cambiadas += 1;
  }
  return cambiadas;
}

/** Resumen del respaldo de un período (para mostrarlo antes de usarlo). */
export async function infoRespaldo(periodo) {
  const r = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM respaldo_maestro_horas WHERE periodo = $1 AND texto <> '') AS celdas_horas,
       (SELECT count(*)::int FROM respaldo_maestro_pruebas WHERE periodo = $1 AND texto <> '') AS celdas_pruebas,
       (SELECT to_char(max(creado_en), 'YYYY-MM-DD HH24:MI') FROM respaldo_maestro_historial WHERE periodo = $1) AS ultima_actualizacion,
       (SELECT usuario FROM respaldo_maestro_historial WHERE periodo = $1 ORDER BY creado_en DESC, id DESC LIMIT 1) AS ultimo_usuario,
       (SELECT origen FROM respaldo_maestro_historial WHERE periodo = $1 ORDER BY creado_en DESC, id DESC LIMIT 1) AS ultimo_origen`,
    [periodo]
  );
  const x = r.rows[0] || {};
  return {
    periodo,
    vacio: !(x.celdas_horas || x.celdas_pruebas),
    celdasHoras: x.celdas_horas || 0,
    celdasPruebas: x.celdas_pruebas || 0,
    ultimaActualizacion: x.ultima_actualizacion || null,
    ultimoUsuario: x.ultimo_usuario || null,
    ultimoOrigen: x.ultimo_origen || null,
  };
}

/** ¿El período ya tiene respaldo (alguna celda guardada)? */
export async function hayRespaldo(periodo) {
  const r = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM respaldo_maestro_horas WHERE periodo = $1)
         OR EXISTS (SELECT 1 FROM respaldo_maestro_pruebas WHERE periodo = $1) AS hay`,
    [periodo]
  );
  return !!r.rows[0]?.hay;
}

/**
 * Inicializa el respaldo del período con todo el contenido del MAESTRO
 * (datos de web.horarios.datos y web.evaluaciones.datos). Solo si está vacío:
 * así un MAESTRO dañado no pisa un respaldo bueno al usar "Cargar Datos".
 */
export async function inicializarRespaldoSiVacio(periodo, { datosHorarios, datosEvaluaciones, usuario = '' }) {
  if (await hayRespaldo(periodo)) return { inicializado: false };
  const horas = [...estadoHorasDesdeDatos(datosHorarios).entries()]
    .map(([k, bloques]) => { const s = separar(k); return { codigo: s.codigo, seccion: s.seccion, dia: Number(s.resto), bloques }; })
    .filter((f) => firmaBloques(f.bloques) !== '||');
  const pruebas = datosEvaluaciones
    ? [...estadoPruebasDesdeDatos(datosEvaluaciones).entries()]
      .map(([k, tokens]) => { const s = separar(k); return { codigo: s.codigo, seccion: s.seccion, fecha: s.resto, tokens }; })
    : [];
  const ch = await guardarRespaldoHoras(periodo, horas, { origen: 'carga', usuario });
  const cp = await guardarRespaldoPruebas(periodo, pruebas, { origen: 'carga', usuario });
  return { inicializado: true, celdasHoras: ch, celdasPruebas: cp };
}

/**
 * Lee el respaldo del período como entradas para reconstruir un dashboard:
 *   { horas: [{ codigo, seccion, dia, texto }], pruebas: [{ codigo, seccion, fecha, texto }] }
 */
export async function leerRespaldo(periodo) {
  const [h, p] = await Promise.all([
    pool.query(`SELECT codigo, seccion, dia, texto FROM respaldo_maestro_horas WHERE periodo = $1 AND texto <> ''`, [periodo]),
    pool.query(`SELECT codigo, seccion, to_char(fecha, 'YYYY-MM-DD') AS fecha, texto FROM respaldo_maestro_pruebas WHERE periodo = $1 AND texto <> ''`, [periodo]),
  ]);
  return { horas: h.rows, pruebas: p.rows };
}
