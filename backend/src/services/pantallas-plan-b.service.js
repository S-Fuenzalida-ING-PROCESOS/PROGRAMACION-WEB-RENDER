import pool from '../db/pool.js';
import { calcularHorariosDestino } from '../utils/horario-utils.js';
import { DIAS } from '../constants/horarios.js';
import {
  BLOQUES_WEB, claveCurso, limpiarBloques, bloquesVacios, fechaISO, parsearToken, firmaBloques, firmaTokens,
} from './maestro-sync.logic.js';
import {
  web, periodoDashboard, celdasHorasDashboard, celdasPruebasDashboard, leerEstadoHoras, leerEstadoPruebas,
} from './maestro-web.service.js';

/*
 * Pantallas del plan B (grilla de horarios y calendario de evaluaciones de
 * MAESTRO-DRIVE/respaldo-web) dentro de Render.
 *
 * Las pantallas son las mismas del plan B; cambia de dónde leen y dónde
 * guardan:
 *   - Datos del curso (cohortes por plan, requeridos, disponibilidad, salas,
 *     JORNADA, bloques de examen…) = lectura del MAESTRO (web.*.datos). Si el
 *     MAESTRO no responde, la última lectura guardada (tabla maestro_datos).
 *   - Horario y evaluaciones = los del DASHBOARD (SQL). Cada movimiento se guarda
 *     en el dashboard al instante.
 *   - "original" (lo que hay en el MAESTRO, para marcar ✎ lo no enviado) = estado
 *     de sincronización del dashboard (maestro_estado_*).
 */

const TIPO_WEB_A_HORA = { CLAS: 'CLASE', AYUD: 'AYUDANTIA', LABT: 'LAB/TALLER' };
const TIPO_A_PRUEBA = { CLAS: 'CLASE', AYUD: 'AYUDANTIA', LABT: 'LAB/TALLER', TARDE: 'TARDE', EXAM: 'EXAMEN' };
const MAX_CELDAS = 2000;

/* ------------------------------------------------------------------ *
 * Lectura del MAESTRO con copia de respaldo
 * ------------------------------------------------------------------ */

async function guardarCopia(periodo, tipo, datos) {
  await pool.query(
    `INSERT INTO maestro_datos (periodo, tipo, datos, leido_en) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (periodo, tipo) DO UPDATE SET datos = EXCLUDED.datos, leido_en = CURRENT_TIMESTAMP`,
    [periodo, tipo, JSON.stringify(datos)]
  );
}

/**
 * Lee el MAESTRO del período (y guarda la copia). Si falla, usa la última
 * copia guardada e indica en "copia" desde cuándo es.
 */
export async function leerDatosMaestro(periodo, tipo) {
  try {
    const datos = tipo === 'horarios' ? await web.datosHorarios(periodo) : await web.datosEvaluaciones(periodo);
    try {
      await guardarCopia(periodo, tipo, datos);
    } catch (e) {
      console.warn(`[plan B] No se pudo guardar la copia de ${tipo}:`, e.message);
    }
    return { datos, copia: null };
  } catch (err) {
    const r = await pool.query(
      `SELECT datos, to_char(leido_en, 'YYYY-MM-DD HH24:MI') AS leido FROM maestro_datos WHERE periodo = $1 AND tipo = $2`,
      [periodo, tipo]
    );
    if (!r.rows.length) {
      throw Object.assign(new Error(`No se pudo leer el MAESTRO del período "${periodo}" y no hay una copia guardada: ${err.message}`), { status: 502 });
    }
    const datos = typeof r.rows[0].datos === 'string' ? JSON.parse(r.rows[0].datos) : r.rows[0].datos;
    return { datos, copia: { leido: r.rows[0].leido, error: err.message } };
  }
}

/* ------------------------------------------------------------------ *
 * Horarios
 * ------------------------------------------------------------------ */

/**
 * Datos para la grilla de horarios del plan B: los del MAESTRO con el horario
 * del dashboard en courses[].sched y, en "original", lo que hay en el MAESTRO.
 */
export async function datosHorarios(dashboardId) {
  const periodo = await periodoDashboard(dashboardId);
  const [{ datos, copia }, actual, estado] = await Promise.all([
    leerDatosMaestro(periodo, 'horarios'), celdasHorasDashboard(dashboardId), leerEstadoHoras(dashboardId),
  ]);
  const sincronizado = estado.size > 0;
  const original = {};
  // Celdas que cambiaron en el MAESTRO desde la última sincronización del
  // dashboard (alguien editó la planilla o usó el plan B)
  const externos = [];
  const courses = (datos.courses || []).map((c) => {
    const k = claveCurso(c.codigo, c.seccion);
    const sched = {};
    const orig = {};
    for (let d = 1; d <= 5; d++) {
      sched[d] = limpiarBloques(actual.celdas.get(`${k}|${d}`) || bloquesVacios());
      const vivo = limpiarBloques(c.sched?.[d]);
      // Sin sincronizar, lo que hay en el MAESTRO es lo recién leído
      orig[d] = sincronizado ? limpiarBloques(estado.get(`${k}|${d}`)?.maestro || bloquesVacios()) : vivo;
      if (sincronizado && !copia && firmaBloques(orig[d]) !== firmaBloques(vivo)) externos.push(`${c.codigo}-${c.seccion}`);
    }
    original[c.id] = orig;
    return { ...c, sched };
  });
  return {
    ...datos,
    courses,
    original,
    render: {
      dashboardId, periodo, copia, sincronizado, advertencias: actual.advertencias,
      externos: externos.length, cursosExternos: [...new Set(externos)].slice(0, 20),
      // Si el dashboard no refleja todo el MAESTRO (o no se pudo leer), la
      // pantalla no debe limpiar aceptaciones de avisos: podrían ser válidas.
      maestroDistinto: !!copia || externos.length > 0,
    },
  };
}

/** Cursos del período: "COD|SEC" → { TIPO: fila de horas_programables } */
async function programablesHoras(periodo, cursos) {
  const r = await pool.query(
    `SELECT id, codigo, seccion, tipo_hora, especialidades_semestres FROM horas_programables WHERE periodo = $1`,
    [periodo]
  );
  const m = new Map();
  r.rows.forEach((x) => {
    const k = claveCurso(x.codigo, x.seccion);
    if (cursos && !cursos.has(k)) return;
    if (!m.has(k)) m.set(k, {});
    m.get(k)[x.tipo_hora] = x;
  });
  return m;
}

/**
 * Guarda en el dashboard celdas de horario completas (curso y día):
 * celdas: [{ codigo, seccion, dia: 1..5, bloques: { CLAS:[i], AYUD:[i], LABT:[i] } }]
 * Cada bloque se registra en todas las vistas del curso (plan común, 5to-6to…).
 */
export async function guardarCeldasHoras(dashboardId, celdas) {
  if (!Array.isArray(celdas) || !celdas.length) return { ok: true, guardadas: 0, advertencias: [] };
  if (celdas.length > MAX_CELDAS) throw Object.assign(new Error('Demasiadas celdas en un envío.'), { status: 400 });
  const periodo = await periodoDashboard(dashboardId);
  const cursos = new Set(celdas.map((c) => claveCurso(c.codigo, c.seccion)));
  const progs = await programablesHoras(periodo, cursos);
  const advertencias = [];
  let guardadas = 0;

  for (const cel of celdas) {
    const dia = Number(cel.dia);
    const nombreDia = DIAS[dia - 1];
    if (!nombreDia) { advertencias.push(`Día no válido: ${cel.dia}`); continue; }
    const k = claveCurso(cel.codigo, cel.seccion);
    const porTipo = progs.get(k) || {};
    const ids = Object.values(porTipo).map((p) => p.id);
    const bloques = limpiarBloques(cel.bloques);

    if (ids.length) {
      await pool.query(
        `DELETE FROM horas_registradas WHERE dashboard_id = $1 AND dia_semana = $2 AND hora_programable_id = ANY($3::int[])`,
        [dashboardId, nombreDia, `{${ids.join(',')}}`]
      );
    }
    const filas = [];
    Object.entries(TIPO_WEB_A_HORA).forEach(([t, tipoHora]) => {
      if (!bloques[t].length) return;
      const prog = porTipo[tipoHora];
      if (!prog) {
        advertencias.push(`${cel.codigo}-${cel.seccion}: no tiene ${tipoHora} en el período; no se guardó ${t} del ${nombreDia}. Usa "Cargar Datos".`);
        return;
      }
      const destinos = calcularHorariosDestino(prog.especialidades_semestres);
      const vistas = destinos.length ? destinos : ['plan_comun'];
      bloques[t].forEach((i) => {
        const b = BLOQUES_WEB[i];
        vistas.forEach((v) => filas.push([prog.id, nombreDia, b.inicio, b.fin, v]));
      });
    });
    if (filas.length) {
      // Un solo INSERT por celda; $1 = dashboard, luego 5 valores por fila
      const valores = [dashboardId];
      const tuplas = filas.map((f) => {
        valores.push(...f);
        const n = valores.length;
        return `($${n - 4}, $1, $${n - 3}, $${n - 2}, $${n - 1}, $${n}, (SELECT periodo FROM dashboards WHERE id = $1))`;
      });
      await pool.query(
        `INSERT INTO horas_registradas (hora_programable_id, dashboard_id, dia_semana, hora_inicio, hora_fin, horario, periodo)
         VALUES ${tuplas.join(', ')}`,
        valores
      );
    }
    guardadas += 1;
  }
  return { ok: true, guardadas, advertencias };
}

/* ------------------------------------------------------------------ *
 * Evaluaciones
 * ------------------------------------------------------------------ */

export async function listarFeriados(periodo) {
  const r = await pool.query(
    `SELECT to_char(fecha, 'YYYY-MM-DD') AS date, tipo, desde, hasta, motivo FROM feriados_periodo WHERE periodo = $1 ORDER BY fecha`,
    [periodo]
  );
  return r.rows.map((x) => (x.tipo === 'parcial'
    ? { date: x.date, tipo: 'parcial', desde: x.desde || '', hasta: x.hasta || '', motivo: x.motivo || '' }
    : { date: x.date, tipo: 'completo', motivo: x.motivo || '' }));
}

/**
 * Datos para el calendario de evaluaciones del plan B: los del MAESTRO con las
 * evaluaciones del dashboard, "original" = lo que hay en el MAESTRO por celda
 * ("courseId|fecha" → tokens) y los feriados del período.
 */
export async function datosEvaluaciones(dashboardId) {
  const periodo = await periodoDashboard(dashboardId);
  const [{ datos, copia }, actual, estado, feriados] = await Promise.all([
    leerDatosMaestro(periodo, 'evaluaciones'), celdasPruebasDashboard(dashboardId), leerEstadoPruebas(dashboardId), listarFeriados(periodo),
  ]);
  const sincronizado = estado.size > 0;
  const idPorCurso = new Map((datos.courses || []).map((c) => [claveCurso(c.codigo, c.seccion), String(c.id)]));

  // Texto no reconocido de las celdas (OTRO) se mantiene tal como está en el MAESTRO
  const evals = (datos.evals || []).filter((e) => e.type === 'OTRO');
  const sinCurso = [];
  actual.celdas.forEach((tokens, k) => {
    const i = k.lastIndexOf('|');
    const courseId = idPorCurso.get(k.slice(0, i));
    const date = k.slice(i + 1);
    if (!courseId) { sinCurso.push(k.slice(0, i)); return; }
    tokens.forEach((token) => {
      const p = parsearToken(token);
      if (p) evals.push({ courseId, date, type: p.type, inicio: p.inicio, fin: p.fin, token });
    });
  });

  // Lo que hay ahora en el MAESTRO por celda
  const vivo = {};
  (datos.evals || []).forEach((e) => {
    if (e.type === 'OTRO') return;
    const kk = `${e.courseId}|${e.date}`;
    (vivo[kk] = vivo[kk] || []).push(e.token);
  });
  // Lo que había en el MAESTRO en la última sincronización del dashboard
  let original = vivo;
  const externos = [];
  if (sincronizado) {
    original = {};
    estado.forEach((v, k) => {
      const i = k.lastIndexOf('|');
      const courseId = idPorCurso.get(k.slice(0, i));
      if (courseId && (v.maestro || []).length) original[`${courseId}|${k.slice(i + 1)}`] = v.maestro;
    });
    if (!copia) {
      const cursoDe = new Map((datos.courses || []).map((c) => [String(c.id), `${c.codigo}-${c.seccion}`]));
      new Set([...Object.keys(vivo), ...Object.keys(original)]).forEach((kk) => {
        if (firmaTokens(vivo[kk]) !== firmaTokens(original[kk])) externos.push(cursoDe.get(kk.slice(0, kk.lastIndexOf('|'))) || kk);
      });
    }
  }

  // Mismo orden que el plan B (fila del MAESTRO, fecha y orden dentro de la celda):
  // así, cuando un día tiene varias evaluaciones, se muestran en el mismo orden.
  const filaCurso = new Map((datos.courses || []).map((c, i) => [String(c.id), i]));
  const posToken = (e) => { const l = vivo[`${e.courseId}|${e.date}`] || []; const i = l.indexOf(e.token); return i < 0 ? 999 : i; };
  evals.sort((x, y) => (filaCurso.get(String(x.courseId)) ?? 1e9) - (filaCurso.get(String(y.courseId)) ?? 1e9)
    || String(x.date).localeCompare(String(y.date)) || posToken(x) - posToken(y));

  return {
    ...datos,
    evals,
    original,
    feriados,
    render: {
      dashboardId, periodo, copia, sincronizado,
      advertencias: [...actual.advertencias, ...[...new Set(sinCurso)].map((x) => `${x}: tiene evaluaciones en el dashboard pero no está en el MAESTRO.`)],
      externos: externos.length, cursosExternos: [...new Set(externos)].slice(0, 20),
      maestroDistinto: !!copia || externos.length > 0,
    },
  };
}

/**
 * Crea la prueba programable que falte (para no perder evaluaciones del MAESTRO),
 * solo para cursos que ya existen en el período.
 */
export async function asegurarPruebaProgramable(periodo, codigo, seccion, tipoPrueba) {
  await pool.query(
    // Tipos explícitos: cada parámetro se usa en varios lugares y PostgreSQL
    // no puede deducir un tipo único sin ellos.
    `INSERT INTO pruebas_programables (codigo, seccion, tipo_prueba, titulo, especialidades_semestres, periodo, cantidad_evaluaciones)
     SELECT $1::varchar, $2::varchar, $3::varchar,
            (SELECT titulo FROM horas_programables WHERE periodo = $4::varchar AND codigo = $1::varchar AND seccion = $2::varchar LIMIT 1),
            COALESCE((SELECT especialidades_semestres FROM horas_programables WHERE periodo = $4::varchar AND codigo = $1::varchar AND seccion = $2::varchar LIMIT 1), '[]'::json),
            $4::varchar, NULL
     WHERE EXISTS (SELECT 1 FROM horas_programables WHERE periodo = $4::varchar AND codigo = $1::varchar AND seccion = $2::varchar)
        OR EXISTS (SELECT 1 FROM pruebas_programables WHERE periodo = $4::varchar AND codigo = $1::varchar AND seccion = $2::varchar)
     ON CONFLICT (periodo, codigo, seccion, tipo_prueba) DO NOTHING`,
    [codigo, seccion, tipoPrueba, periodo]
  );
}

/**
 * Guarda en el dashboard celdas de evaluaciones completas (curso y fecha):
 * celdas: [{ codigo, seccion, date: 'YYYY-MM-DD', tokens: ['CLAS 10:30-12:20', 'EXAM 9:00-11:00'] }]
 */
export async function guardarCeldasPruebas(dashboardId, celdas) {
  if (!Array.isArray(celdas) || !celdas.length) return { ok: true, guardadas: 0, advertencias: [] };
  if (celdas.length > MAX_CELDAS) throw Object.assign(new Error('Demasiadas celdas en un envío.'), { status: 400 });
  const periodo = await periodoDashboard(dashboardId);
  const advertencias = [];
  let guardadas = 0;

  for (const cel of celdas) {
    const fecha = fechaISO(cel.date);
    if (!fecha) { advertencias.push(`Fecha no válida: ${cel.date}`); continue; }
    const entradas = (cel.tokens || []).map((t) => ({ t, p: parsearToken(t) }));
    entradas.filter((x) => !x.p).forEach((x) => advertencias.push(`${cel.codigo}-${cel.seccion} ${fecha}: "${x.t}" no se reconoce; no se guardó.`));

    for (const tipo of [...new Set(entradas.filter((x) => x.p).map((x) => TIPO_A_PRUEBA[x.p.type]))]) {
      await asegurarPruebaProgramable(periodo, cel.codigo, cel.seccion, tipo);
    }
    const progs = await pool.query(
      `SELECT id, tipo_prueba FROM pruebas_programables WHERE periodo = $1 AND codigo = $2 AND seccion = $3`,
      [periodo, cel.codigo, cel.seccion]
    );
    const idPorTipo = new Map(progs.rows.map((x) => [x.tipo_prueba, x.id]));
    if (progs.rows.length) {
      await pool.query(
        `DELETE FROM pruebas_registradas WHERE dashboard_id = $1 AND fecha = $2 AND prueba_programable_id = ANY($3::int[])`,
        [dashboardId, fecha, `{${progs.rows.map((x) => x.id).join(',')}}`]
      );
    }
    for (const { p } of entradas.filter((x) => x.p)) {
      const id = idPorTipo.get(TIPO_A_PRUEBA[p.type]);
      if (!id) continue;
      await pool.query(
        `INSERT INTO pruebas_registradas (prueba_programable_id, dashboard_id, fecha, hora_inicio, hora_fin, periodo)
         VALUES ($1, $2, $3, $4, $5, (SELECT periodo FROM dashboards WHERE id = $2))`,
        [id, dashboardId, fecha, p.inicio || null, p.fin || null]
      );
    }
    guardadas += 1;
  }
  return { ok: true, guardadas, advertencias };
}

/**
 * Feriado o suspensión parcial del período (null = quitar). Devuelve la lista
 * completa, como cevGuardarFeriado del plan B.
 */
export async function guardarFeriado(dashboardId, fecha, datos, usuario = '') {
  const periodo = await periodoDashboard(dashboardId);
  const f = fechaISO(fecha);
  if (!f) throw Object.assign(new Error('Fecha no válida.'), { status: 400 });
  if (!datos) {
    await pool.query(`DELETE FROM feriados_periodo WHERE periodo = $1 AND fecha = $2`, [periodo, f]);
  } else {
    const parcial = datos.tipo === 'parcial';
    const hhmm = (v) => (String(v || '').match(/^\d{1,2}:\d{2}$/) ? String(v) : null);
    if (parcial && (!hhmm(datos.desde) || !hhmm(datos.hasta))) throw Object.assign(new Error('Indica "desde" y "hasta" (HH:MM).'), { status: 400 });
    await pool.query(
      `INSERT INTO feriados_periodo (periodo, fecha, tipo, desde, hasta, motivo, usuario, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
       ON CONFLICT (periodo, fecha) DO UPDATE SET tipo = EXCLUDED.tipo, desde = EXCLUDED.desde, hasta = EXCLUDED.hasta,
         motivo = EXCLUDED.motivo, usuario = EXCLUDED.usuario, actualizado_en = CURRENT_TIMESTAMP`,
      [periodo, f, parcial ? 'parcial' : 'completo', parcial ? hhmm(datos.desde) : null, parcial ? hhmm(datos.hasta) : null,
        String(datos.motivo || '').slice(0, 255), String(usuario || '').slice(0, 255) || null]
    );
  }
  return listarFeriados(periodo);
}
