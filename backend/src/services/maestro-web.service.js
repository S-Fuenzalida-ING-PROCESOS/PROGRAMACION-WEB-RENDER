import pool from '../db/pool.js';
import { callAppScriptJson } from './appscript.service.js';
import {
  claveCurso, cohortesAEspecialidades,
  estadoHorasDesdeDatos, celdasHorasDesdeRegistros, calcularCambiosHoras, limpiarBloques, bloquesVacios,
  estadoPruebasDesdeDatos, celdasPruebasDesdeRegistros, calcularCambiosPruebas,
} from './maestro-sync.logic.js';

/*
 * Conexión con el MAESTRO usando las acciones web.* de Apps Script
 * (MAESTRO-DRIVE/api_web.gs). Son la misma lógica de las implementaciones de
 * Apps Script del plan B (respaldo-web): topes por plan, copia a no mandantes
 * (LC), detección de ediciones ajenas, LOG CAMBIOS y AVISOS ACEPTADOS.
 */

export const web = {
  datosHorarios: () => callAppScriptJson('web.horarios.datos'),
  datosEvaluaciones: () => callAppScriptJson('web.evaluaciones.datos'),
  actualizarHorarios: (cambios, forzar, usuario) => callAppScriptJson('web.horarios.actualizar', { cambios, forzar, usuario }),
  actualizarEvaluaciones: (cambios, forzar, usuario) => callAppScriptJson('web.evaluaciones.actualizar', { cambios, forzar, usuario }),
  aceptarAvisos: (lista, usuario) => callAppScriptJson('web.avisos.aceptar', { lista, usuario }),
  quitarAvisos: (lista) => callAppScriptJson('web.avisos.quitar', { lista }),
};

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
    const d = datos || await web.datosHorarios();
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

async function celdasHorasDashboard(dashboardId) {
  const r = await pool.query(
    `SELECT hp.codigo, hp.seccion, hp.tipo_hora, hr.dia_semana, hr.hora_inicio
     FROM horas_registradas hr
     JOIN horas_programables hp ON hr.hora_programable_id = hp.id
     WHERE hr.dashboard_id = $1`,
    [dashboardId]
  );
  return celdasHorasDesdeRegistros(r.rows);
}

async function celdasPruebasDashboard(dashboardId) {
  const r = await pool.query(
    `SELECT pp.codigo, pp.seccion, pp.tipo_prueba, pr.fecha, pr.hora_inicio, pr.hora_fin
     FROM pruebas_registradas pr
     JOIN pruebas_programables pp ON pr.prueba_programable_id = pp.id
     WHERE pr.dashboard_id = $1`,
    [dashboardId]
  );
  return celdasPruebasDesdeRegistros(r.rows);
}

async function leerEstadoHoras(dashboardId) {
  const r = await pool.query(`SELECT codigo, seccion, dia, maestro, base FROM maestro_estado_horas WHERE dashboard_id = $1`, [dashboardId]);
  return new Map(r.rows.map((x) => [`${claveCurso(x.codigo, x.seccion)}|${x.dia}`, { maestro: limpiarBloques(x.maestro), base: limpiarBloques(x.base) }]));
}

async function leerEstadoPruebas(dashboardId) {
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
      `INSERT INTO maestro_estado_horas (dashboard_id, codigo, seccion, dia, maestro, base, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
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
      `INSERT INTO maestro_estado_pruebas (dashboard_id, codigo, seccion, fecha, maestro, base, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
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
  const dh = datosHorarios || await web.datosHorarios();
  const de = datosEvaluaciones || await web.datosEvaluaciones();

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

  const r = await web.actualizarHorarios(cambios, forzar, usuario);
  if (r.conflictos && r.conflictos.length) return { ok: false, conflictos: r.conflictos, advertencias: actual.advertencias };

  // Quedan sincronizadas: maestro = lo que quedó escrito, base = lo que tiene el dashboard
  await guardarEstadoHoras(dashboardId, cambios.map((c, i) => ({
    codigo: c.codigo, seccion: c.seccion, dia: c.dia,
    maestro: limpiarBloques(r.cells?.[i]?.bloques || c.bloques), base: c.bloques,
  })));
  return { ok: true, celdas: cambios.length, replicadas: r.replicadas || 0, log: r.log || null, logError: r.logError || '', advertencias: actual.advertencias };
}

/** Igual que actualizarMaestroHoras, para las evaluaciones (pruebas). */
export async function actualizarMaestroPruebas(dashboardId, { forzar = false, usuario = '' } = {}) {
  const [estado, actual, filas] = await Promise.all([leerEstadoPruebas(dashboardId), celdasPruebasDashboard(dashboardId), filasPorCurso(dashboardId)]);
  const sinSincronizar = estado.size === 0;
  const cambios = calcularCambiosPruebas({ actual: actual.celdas, estado, filas });
  if (!cambios.length) return { ok: true, sinCambios: true, advertencias: actual.advertencias };
  if (sinSincronizar && !forzar) return { ok: false, sinSincronizar: true, celdas: cambios.length, advertencias: actual.advertencias };

  const r = await web.actualizarEvaluaciones(cambios, forzar, usuario);
  if (r.conflictos && r.conflictos.length) return { ok: false, conflictos: r.conflictos, advertencias: actual.advertencias };

  await guardarEstadoPruebas(dashboardId, cambios.map((c, i) => {
    const en = r.cells?.[i]?.entries;
    return {
      codigo: c.codigo, seccion: c.seccion, fecha: c.date,
      maestro: Array.isArray(en) ? en.filter((e) => e.type !== 'OTRO').map((e) => e.token) : c.tokens,
      base: c.tokens,
    };
  }));
  return { ok: true, celdas: cambios.length, replicadas: r.replicadas || 0, log: r.log || null, logError: r.logError || '', advertencias: actual.advertencias };
}
