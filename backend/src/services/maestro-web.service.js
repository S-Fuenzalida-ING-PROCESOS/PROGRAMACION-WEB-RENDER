import pool from '../db/pool.js';
import { callAppScriptJson } from './appscript.service.js';
import {
  claveCurso, cohortesAEspecialidades,
  estadoHorasDesdeDatos, celdasHorasDesdeRegistros, calcularCambiosHoras, limpiarBloques, bloquesVacios,
  estadoPruebasDesdeDatos, celdasPruebasDesdeRegistros, calcularCambiosPruebas,
} from './maestro-sync.logic.js';
import { revisar, avisosPorAceptar, aceptacionesDeCurso } from './maestro-revision.logic.js';
import { guardarRespaldoHoras, guardarRespaldoPruebas } from './respaldo-maestro.service.js';

/*
 * Conexión con el MAESTRO usando las acciones web.* de Apps Script
 * (MAESTRO-DRIVE/api_web.gs). Son la misma lógica de las implementaciones de
 * Apps Script del plan B (respaldo-web): topes por plan, copia a no mandantes
 * (LC), detección de ediciones ajenas, LOG CAMBIOS y AVISOS ACEPTADOS.
 */

// Cada período tiene su propio MAESTRO (utils/periodo-utils.js): todas las
// llamadas indican el período.
export const web = {
  datosHorarios: (periodo) => callAppScriptJson('web.horarios.datos', {}, { periodo }),
  datosEvaluaciones: (periodo) => callAppScriptJson('web.evaluaciones.datos', {}, { periodo }),
  actualizarHorarios: (periodo, cambios, forzar, usuario) => callAppScriptJson('web.horarios.actualizar', { cambios, forzar, usuario }, { periodo }),
  actualizarEvaluaciones: (periodo, cambios, forzar, usuario) => callAppScriptJson('web.evaluaciones.actualizar', { cambios, forzar, usuario }, { periodo }),
  aceptarAvisos: (periodo, lista, usuario) => callAppScriptJson('web.avisos.aceptar', { lista, usuario }, { periodo }),
  quitarAvisos: (periodo, lista) => callAppScriptJson('web.avisos.quitar', { lista }, { periodo }),
};

/** Período de un dashboard (lanza un error si no existe). */
export async function periodoDashboard(dashboardId) {
  const r = await pool.query(`SELECT periodo FROM dashboards WHERE id = $1`, [dashboardId]);
  if (!r.rows.length) throw Object.assign(new Error('Dashboard no encontrado'), { status: 404 });
  return r.rows[0].periodo;
}

/* ------------------------------------------------------------------ *
 * Enriquecer el catálogo con semestres por plan, LC y fila del MAESTRO
 * ------------------------------------------------------------------ */

/**
 * Después de cargar el MAESTRO, completa cada curso del período con:
 *  - especialidades_semestres por plan de estudio (topes por plan)
 *  - lc y fila_maestro
 * Si la API web.* todavía no está publicada, no hace nada y devuelve el error,
 * para que la carga siga funcionando como antes.
 */
export async function enriquecerConDatosWeb(periodo, datos = null) {
  try {
    const d = datos || await web.datosHorarios(periodo);
    let actualizados = 0;
    for (const c of d.courses || []) {
      const esp = JSON.stringify(cohortesAEspecialidades(c.cohorts));
      const lc = c.lc ? String(c.lc).trim() : null;
      const fila = Number(c.row) || null;
      const r1 = await pool.query(
        `UPDATE horas_programables SET especialidades_semestres = $1, lc = $2, fila_maestro = $3
         WHERE periodo = $4 AND codigo = $5 AND seccion = $6`,
        [esp, lc, fila, periodo, String(c.codigo).trim(), String(c.seccion).trim()]
      );
      await pool.query(
        `UPDATE pruebas_programables SET especialidades_semestres = $1, lc = $2, fila_maestro = $3
         WHERE periodo = $4 AND codigo = $5 AND seccion = $6`,
        [esp, lc, fila, periodo, String(c.codigo).trim(), String(c.seccion).trim()]
      );
      actualizados += r1.rowCount;
    }
    return { ok: true, actualizados, avisosPlanes: d.avisosPlanes || [], datos: d };
  } catch (error) {
    console.warn('[maestro-web] No se pudo enriquecer con web.horarios.datos:', error.message);
    return { ok: false, error: error.message };
  }
}

/* ------------------------------------------------------------------ *
 * Estado sincronizado por dashboard
 * ------------------------------------------------------------------ */

async function filasPorCurso(dashboardId) {
  const r = await pool.query(
    `SELECT DISTINCT hp.codigo, hp.seccion, hp.fila_maestro
     FROM horas_programables hp
     JOIN dashboards d ON d.periodo = hp.periodo
     WHERE d.id = $1 AND hp.fila_maestro IS NOT NULL`,
    [dashboardId]
  );
  return new Map(r.rows.map((x) => [claveCurso(x.codigo, x.seccion), x.fila_maestro]));
}

export async function celdasHorasDashboard(dashboardId) {
  const r = await pool.query(
    `SELECT hp.codigo, hp.seccion, hp.tipo_hora, hr.dia_semana, hr.hora_inicio
     FROM horas_registradas hr
     JOIN horas_programables hp ON hr.hora_programable_id = hp.id
     WHERE hr.dashboard_id = $1`,
    [dashboardId]
  );
  return celdasHorasDesdeRegistros(r.rows);
}

export async function celdasPruebasDashboard(dashboardId) {
  const r = await pool.query(
    `SELECT pp.codigo, pp.seccion, pp.tipo_prueba, pr.fecha, pr.hora_inicio, pr.hora_fin
     FROM pruebas_registradas pr
     JOIN pruebas_programables pp ON pr.prueba_programable_id = pp.id
     WHERE pr.dashboard_id = $1`,
    [dashboardId]
  );
  return celdasPruebasDesdeRegistros(r.rows);
}

export async function leerEstadoHoras(dashboardId) {
  const r = await pool.query(`SELECT codigo, seccion, dia, maestro, base FROM maestro_estado_horas WHERE dashboard_id = $1`, [dashboardId]);
  return new Map(r.rows.map((x) => [`${claveCurso(x.codigo, x.seccion)}|${x.dia}`, { maestro: limpiarBloques(x.maestro), base: limpiarBloques(x.base) }]));
}

export async function leerEstadoPruebas(dashboardId) {
  const r = await pool.query(
    `SELECT codigo, seccion, to_char(fecha, 'YYYY-MM-DD') AS fecha, maestro, base FROM maestro_estado_pruebas WHERE dashboard_id = $1`,
    [dashboardId]
  );
  return new Map(r.rows.map((x) => [`${claveCurso(x.codigo, x.seccion)}|${x.fecha}`, { maestro: x.maestro || [], base: x.base || [] }]));
}

async function guardarEstadoHoras(dashboardId, filas, { reemplazar = false } = {}) {
  if (reemplazar) await pool.query(`DELETE FROM maestro_estado_horas WHERE dashboard_id = $1`, [dashboardId]);
  for (const f of filas) {
    await pool.query(
      `INSERT INTO maestro_estado_horas (dashboard_id, codigo, seccion, dia, maestro, base, updated_at, periodo)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, (SELECT periodo FROM dashboards WHERE id = $1))
       ON CONFLICT (dashboard_id, codigo, seccion, dia)
       DO UPDATE SET maestro = EXCLUDED.maestro, base = EXCLUDED.base, updated_at = CURRENT_TIMESTAMP`,
      [dashboardId, f.codigo, f.seccion, f.dia, JSON.stringify(f.maestro), JSON.stringify(f.base)]
    );
  }
}

async function guardarEstadoPruebas(dashboardId, filas, { reemplazar = false } = {}) {
  if (reemplazar) await pool.query(`DELETE FROM maestro_estado_pruebas WHERE dashboard_id = $1`, [dashboardId]);
  for (const f of filas) {
    await pool.query(
      `INSERT INTO maestro_estado_pruebas (dashboard_id, codigo, seccion, fecha, maestro, base, updated_at, periodo)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, (SELECT periodo FROM dashboards WHERE id = $1))
       ON CONFLICT (dashboard_id, codigo, seccion, fecha)
       DO UPDATE SET maestro = EXCLUDED.maestro, base = EXCLUDED.base, updated_at = CURRENT_TIMESTAMP`,
      [dashboardId, f.codigo, f.seccion, f.fecha, JSON.stringify(f.maestro), JSON.stringify(f.base)]
    );
  }
}

const separar = (k) => {
  const i = k.lastIndexOf('|');
  const [codigo, seccion] = k.slice(0, i).split('|');
  return { codigo, seccion, resto: k.slice(i + 1) };
};

/**
 * Marca el dashboard como sincronizado con el MAESTRO: guarda lo que tiene el
 * MAESTRO ("maestro") y lo que quedó en el dashboard ("base"). Se llama después
 * de "Usar respaldo".
 */
export async function registrarSincronizacion(dashboardId, { datosHorarios = null, datosEvaluaciones = null } = {}) {
  const periodo = await periodoDashboard(dashboardId);
  const dh = datosHorarios || await web.datosHorarios(periodo);
  const de = datosEvaluaciones || await web.datosEvaluaciones(periodo);

  const maestroH = estadoHorasDesdeDatos(dh);
  const { celdas: baseH } = await celdasHorasDashboard(dashboardId);
  const filasH = [...new Set([...maestroH.keys(), ...baseH.keys()])].map((k) => {
    const s = separar(k);
    return { codigo: s.codigo, seccion: s.seccion, dia: Number(s.resto), maestro: maestroH.get(k) || bloquesVacios(), base: baseH.get(k) || bloquesVacios() };
  });
  await guardarEstadoHoras(dashboardId, filasH, { reemplazar: true });

  const maestroP = estadoPruebasDesdeDatos(de);
  const { celdas: baseP } = await celdasPruebasDashboard(dashboardId);
  const filasP = [...new Set([...maestroP.keys(), ...baseP.keys()])].map((k) => {
    const s = separar(k);
    return { codigo: s.codigo, seccion: s.seccion, fecha: s.resto, maestro: maestroP.get(k) || [], base: baseP.get(k) || [] };
  });
  await guardarEstadoPruebas(dashboardId, filasP, { reemplazar: true });

  return { celdasHoras: filasH.length, celdasPruebas: filasP.length };
}

/* ------------------------------------------------------------------ *
 * Cambios pendientes y ACTUALIZAR MAESTRO
 * ------------------------------------------------------------------ */

export async function pendientes(dashboardId) {
  const [eh, ep, ah, ap, filas] = await Promise.all([
    leerEstadoHoras(dashboardId), leerEstadoPruebas(dashboardId),
    celdasHorasDashboard(dashboardId), celdasPruebasDashboard(dashboardId), filasPorCurso(dashboardId),
  ]);
  return {
    sincronizado: eh.size > 0 || ep.size > 0,
    horas: calcularCambiosHoras({ actual: ah.celdas, estado: eh, filas }).length,
    pruebas: calcularCambiosPruebas({ actual: ap.celdas, estado: ep, filas }).length,
    advertencias: [...ah.advertencias, ...ap.advertencias],
  };
}

/**
 * Envía al MAESTRO las celdas de horario que cambiaron en el dashboard.
 * Devuelve:
 *  { ok: true, sinCambios }                                   nada que enviar
 *  { ok: false, sinSincronizar, celdas }                      nunca se usó el respaldo: hay que confirmar
 *  { ok: false, conflictos: [...] }                           otra persona editó esas celdas: hay que confirmar
 *  { ok: true, celdas, replicadas, log, logError, advertencias }
 */
export async function actualizarMaestroHoras(dashboardId, { forzar = false, usuario = '' } = {}) {
  const [estado, actual, filas] = await Promise.all([leerEstadoHoras(dashboardId), celdasHorasDashboard(dashboardId), filasPorCurso(dashboardId)]);
  const sinSincronizar = estado.size === 0;
  const cambios = calcularCambiosHoras({ actual: actual.celdas, estado, filas });
  if (!cambios.length) return { ok: true, sinCambios: true, advertencias: actual.advertencias };
  if (sinSincronizar && !forzar) return { ok: false, sinSincronizar: true, celdas: cambios.length, advertencias: actual.advertencias };

  const periodo = await periodoDashboard(dashboardId);
  const r = await web.actualizarHorarios(periodo, cambios, forzar, usuario);
  if (r.conflictos && r.conflictos.length) return { ok: false, conflictos: r.conflictos, advertencias: actual.advertencias };

  // Quedan sincronizadas: maestro = lo que quedó escrito, base = lo que tiene el dashboard
  const escritas = cambios.map((c, i) => ({
    codigo: c.codigo, seccion: c.seccion, dia: c.dia,
    maestro: limpiarBloques(r.cells?.[i]?.bloques || c.bloques), base: c.bloques,
  }));
  await guardarEstadoHoras(dashboardId, escritas);

  // En paralelo, el respaldo SQL del período guarda lo que quedó en el MAESTRO
  let respaldo = null;
  try {
    respaldo = await guardarRespaldoHoras(periodo, escritas.map((e) => ({ codigo: e.codigo, seccion: e.seccion, dia: e.dia, bloques: e.maestro })),
      { origen: 'envio', usuario, envio: r.log?.envio || '' });
  } catch (e) {
    respaldo = { error: e.message };
    console.error('[respaldo] No se pudo guardar el respaldo de horarios:', e);
  }
  return { ok: true, celdas: cambios.length, replicadas: r.replicadas || 0, log: r.log || null, logError: r.logError || '', respaldo, cells: r.cells || [], advertencias: actual.advertencias };
}

/** Igual que actualizarMaestroHoras, para las evaluaciones (pruebas). */
export async function actualizarMaestroPruebas(dashboardId, { forzar = false, usuario = '' } = {}) {
  const [estado, actual, filas] = await Promise.all([leerEstadoPruebas(dashboardId), celdasPruebasDashboard(dashboardId), filasPorCurso(dashboardId)]);
  const sinSincronizar = estado.size === 0;
  const cambios = calcularCambiosPruebas({ actual: actual.celdas, estado, filas });
  if (!cambios.length) return { ok: true, sinCambios: true, advertencias: actual.advertencias };
  if (sinSincronizar && !forzar) return { ok: false, sinSincronizar: true, celdas: cambios.length, advertencias: actual.advertencias };

  const periodo = await periodoDashboard(dashboardId);
  const r = await web.actualizarEvaluaciones(periodo, cambios, forzar, usuario);
  if (r.conflictos && r.conflictos.length) return { ok: false, conflictos: r.conflictos, advertencias: actual.advertencias };

  const escritas = cambios.map((c, i) => {
    const en = r.cells?.[i]?.entries;
    return {
      codigo: c.codigo, seccion: c.seccion, fecha: c.date,
      maestro: Array.isArray(en) ? en.filter((e) => e.type !== 'OTRO').map((e) => e.token) : c.tokens,
      base: c.tokens,
    };
  });
  await guardarEstadoPruebas(dashboardId, escritas);

  // En paralelo, el respaldo SQL del período guarda lo que quedó en el MAESTRO
  let respaldo = null;
  try {
    respaldo = await guardarRespaldoPruebas(periodo, escritas.map((e) => ({ codigo: e.codigo, seccion: e.seccion, fecha: e.fecha, tokens: e.maestro })),
      { origen: 'envio', usuario, envio: r.log?.envio || '' });
  } catch (e) {
    respaldo = { error: e.message };
    console.error('[respaldo] No se pudo guardar el respaldo de evaluaciones:', e);
  }
  return { ok: true, celdas: cambios.length, replicadas: r.replicadas || 0, log: r.log || null, logError: r.logError || '', respaldo, cells: r.cells || [], advertencias: actual.advertencias };
}

/* ------------------------------------------------------------------ *
 * Revisión de avisos (Resumen por curso) y avisos aceptados
 * ------------------------------------------------------------------ */

// Datos del MAESTRO por período, para no leerlo de nuevo en cada "Aceptar".
// La vista Resumen siempre lee el MAESTRO al abrirse.
const CACHE_MS = 2 * 60 * 1000;
const cacheDatos = new Map();

async function datosHorariosCache(periodo, { fresco = false } = {}) {
  const c = cacheDatos.get(periodo);
  if (!fresco && c && Date.now() - c.t < CACHE_MS) return c.datos;
  const datos = await web.datosHorarios(periodo);
  cacheDatos.set(periodo, { t: Date.now(), datos });
  return datos;
}

function actualizarRevisionesCache(periodo, { agregar = [], quitar = [] }) {
  const c = cacheDatos.get(periodo);
  if (!c) return;
  const fuera = new Set(quitar.concat(agregar).map((r) => `${r.curso}¦${r.clave}`));
  c.datos.revisiones = (c.datos.revisiones || []).filter((r) => !fuera.has(`${r.curso}¦${r.clave}`)).concat(agregar);
}

/**
 * Resumen por curso del dashboard con sus avisos (topes, distribución,
 * JORNADA, horario protegido) y cuáles están aceptados en el MAESTRO.
 * Si el dashboard es igual al MAESTRO y se puede editar, borra del MAESTRO las
 * aceptaciones vencidas (igual que el plan B al cargar).
 */
export async function revisionDashboard(dashboardId, { editable = false } = {}) {
  const periodo = await periodoDashboard(dashboardId);
  const [datos, actual] = await Promise.all([datosHorariosCache(periodo, { fresco: true }), celdasHorasDashboard(dashboardId)]);
  const r = revisar(datos, actual.celdas);

  let limpiadas = 0;
  let errorLimpieza = '';
  if (editable && r.igualAlMaestro && r.vencidas.length) {
    try {
      await web.quitarAvisos(periodo, r.vencidas);
      actualizarRevisionesCache(periodo, { quitar: r.vencidas });
      limpiadas = r.vencidas.length;
    } catch (e) {
      errorLimpieza = e.message;
    }
  }
  return {
    periodo,
    fuente: datos.fuente || '',
    leido: datos.cargado || '',
    urlMaestro: datos.url || '',
    avisosPlanes: datos.avisosPlanes || [],
    advertencias: actual.advertencias,
    ...r,
    vencidas: undefined,
    aceptacionesLimpiadas: limpiadas,
    errorLimpieza,
  };
}

/** Acepta en el MAESTRO todos los avisos pendientes de un curso ("COD|SEC"). */
export async function aceptarAvisosCurso(dashboardId, curso, usuario = '') {
  const periodo = await periodoDashboard(dashboardId);
  const [datos, actual] = await Promise.all([datosHorariosCache(periodo), celdasHorasDashboard(dashboardId)]);
  const lista = avisosPorAceptar(datos, actual.celdas, String(curso || ''));
  if (lista === null) throw Object.assign(new Error(`El curso ${curso} no está en el MAESTRO.`), { status: 404 });
  if (!lista.length) return { ok: true, aceptados: 0, registros: [] };
  const registros = await web.aceptarAvisos(periodo, lista, usuario);
  actualizarRevisionesCache(periodo, { agregar: Array.isArray(registros) ? registros : lista });
  return { ok: true, aceptados: lista.length, registros };
}

/** Quita en el MAESTRO todas las aceptaciones de un curso ("COD|SEC"). */
export async function quitarAvisosCurso(dashboardId, curso) {
  const periodo = await periodoDashboard(dashboardId);
  const datos = await datosHorariosCache(periodo);
  const lista = aceptacionesDeCurso(datos, String(curso || ''));
  if (!lista.length) return { ok: true, quitados: 0 };
  await web.quitarAvisos(periodo, lista);
  actualizarRevisionesCache(periodo, { quitar: lista });
  return { ok: true, quitados: lista.length };
}
