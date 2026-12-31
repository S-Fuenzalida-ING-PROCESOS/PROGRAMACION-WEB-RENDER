/**
 * Lógica pura (sin base de datos ni red) para sincronizar un dashboard con el
 * MAESTRO con las mismas reglas que las implementaciones de Apps Script
 * (MAESTRO-DRIVE/respaldo-web):
 *
 *  - Las celdas del MAESTRO se comparan por (curso, día) en horarios y por
 *    (curso, fecha) en evaluaciones.
 *  - "base"   = lo que tenía el dashboard la última vez que quedó igual al MAESTRO
 *               (al usar Cargar Datos o después de ACTUALIZAR MAESTRO).
 *  - "maestro"= lo que tenía el MAESTRO en ese momento.
 *  - Se envían solo las celdas cuyo contenido actual difiere de "base", con
 *    "maestro" como original; Apps Script avisa si alguien editó esas celdas
 *    en el MAESTRO entretanto (conflictos) y no escribe nada salvo forzar.
 */

/** Bloques de 50 min del MAESTRO (los mismos de respaldo-web: no existe 19:30-20:20). */
export const BLOQUES_WEB = [
  ['8:30', '9:20'], ['9:30', '10:20'], ['10:30', '11:20'], ['11:30', '12:20'],
  ['12:30', '13:20'], ['13:30', '14:20'], ['14:30', '15:20'], ['15:30', '16:20'],
  ['16:30', '17:20'], ['17:30', '18:20'], ['18:30', '19:20'],
].map(([inicio, fin]) => ({ inicio, fin }));

export const TIPO_HORA_A_WEB = { CLASE: 'CLAS', AYUDANTIA: 'AYUD', 'LAB/TALLER': 'LABT' };
export const TIPO_PRUEBA_A_TOKEN = { CLASE: 'CLAS', AYUDANTIA: 'AYUD', 'LAB/TALLER': 'LAB/TALLER', EXAMEN: 'EXAM', TARDE: 'TARDE' };

const DIA_A_NUMERO = { LUNES: 1, MARTES: 2, MIERCOLES: 3, JUEVES: 4, VIERNES: 5 };

function sinTildes(v) {
  return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}

/** "08:30:00" / "8:30" → "8:30" (null si no es una hora). */
export function normHora(v) {
  const m = String(v ?? '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return `${parseInt(m[1], 10)}:${m[2]}`;
}

/** "Miércoles" → 3 */
export function numeroDia(dia) {
  return DIA_A_NUMERO[sinTildes(dia)] || null;
}

/** Date local o "YYYY-MM-DD..." → "YYYY-MM-DD" */
export function fechaISO(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function claveCurso(codigo, seccion) {
  return `${String(codigo ?? '').trim()}|${String(seccion ?? '').trim()}`;
}

export function bloquesVacios() {
  return { CLAS: [], AYUD: [], LABT: [] };
}

/** Deja índices válidos, sin repetir y ordenados, para CLAS/AYUD/LABT. */
export function limpiarBloques(b) {
  const out = bloquesVacios();
  Object.keys(out).forEach((t) => {
    const set = new Set();
    ((b && b[t]) || []).forEach((i) => {
      const n = Number(i);
      if (Number.isInteger(n) && n >= 0 && n < BLOQUES_WEB.length) set.add(n);
    });
    out[t] = [...set].sort((x, y) => x - y);
  });
  return out;
}

export function firmaBloques(b) {
  const x = limpiarBloques(b);
  return `${x.CLAS.join(',')}|${x.AYUD.join(',')}|${x.LABT.join(',')}`;
}

export function firmaTokens(l) {
  return (l || []).map((t) => String(t).trim()).filter(Boolean).sort().join('¦');
}

/**
 * Cohortes de web.horarios.datos → formato especialidades_semestres de Render,
 * con los planes de estudio de cada semestre:
 *   [{ nombre: 'ICI', semestre: '6', planes: ['PE2027'] }, ...]
 */
export function cohortesAEspecialidades(cohorts) {
  return (cohorts || []).map((c) => {
    const nombre = sinTildes(c.major) === 'PLAN COMUN' ? 'PLAN COMUN' : String(c.major);
    const item = { nombre, semestre: `${c.num}${c.suf || ''}` };
    if (Array.isArray(c.planes) && c.planes.length) item.planes = [...c.planes];
    return item;
  });
}

/* ------------------------------------------------------------------ *
 * HORARIOS
 * ------------------------------------------------------------------ */

/**
 * Horario del MAESTRO por celda desde web.horarios.datos:
 * Map "COD|SEC|dia" → { CLAS: [i], AYUD: [i], LABT: [i] }  (los 5 días de cada curso)
 */
export function estadoHorasDesdeDatos(datos) {
  const out = new Map();
  (datos?.courses || []).forEach((c) => {
    for (let d = 1; d <= 5; d++) {
      out.set(`${claveCurso(c.codigo, c.seccion)}|${d}`, limpiarBloques(c.sched?.[d]));
    }
  });
  return out;
}

/**
 * Horario del dashboard por celda desde horas_registradas
 * (filas con codigo, seccion, tipo_hora, dia_semana, hora_inicio). Los bloques
 * espejados en varias vistas (plan común, 5to-6to, ...) cuentan una sola vez.
 * Devuelve { celdas: Map "COD|SEC|dia" → bloques, advertencias: [] }.
 */
export function celdasHorasDesdeRegistros(rows) {
  const celdas = new Map();
  const advertencias = [];
  const indicePorInicio = new Map(BLOQUES_WEB.map((b, i) => [b.inicio, i]));
  (rows || []).forEach((r) => {
    const tipo = TIPO_HORA_A_WEB[sinTildes(r.tipo_hora)] || TIPO_HORA_A_WEB[r.tipo_hora];
    const dia = numeroDia(r.dia_semana);
    const idx = indicePorInicio.get(normHora(r.hora_inicio));
    const curso = claveCurso(r.codigo, r.seccion);
    if (!tipo || !dia) {
      advertencias.push(`${curso}: tipo "${r.tipo_hora}" o día "${r.dia_semana}" no reconocido; no se envía.`);
      return;
    }
    if (idx == null) {
      advertencias.push(`${curso}: el bloque ${normHora(r.hora_inicio)} (${r.dia_semana}) no existe en el MAESTRO; no se envía.`);
      return;
    }
    const k = `${curso}|${dia}`;
    if (!celdas.has(k)) celdas.set(k, bloquesVacios());
    const b = celdas.get(k)[tipo];
    if (!b.includes(idx)) b.push(idx);
  });
  celdas.forEach((v, k) => celdas.set(k, limpiarBloques(v)));
  return { celdas, advertencias: [...new Set(advertencias)] };
}

/**
 * Cambios a enviar: celdas cuyo contenido actual difiere de "base".
 * estado: Map "COD|SEC|dia" → { maestro, base }  (puede estar vacío)
 * filas:  Map "COD|SEC" → fila del MAESTRO (pista para ubicar el curso)
 */
export function calcularCambiosHoras({ actual, estado, filas }) {
  const claves = new Set([...actual.keys(), ...estado.keys()]);
  const cambios = [];
  [...claves].sort().forEach((k) => {
    const act = actual.get(k) || bloquesVacios();
    const e = estado.get(k) || { maestro: bloquesVacios(), base: bloquesVacios() };
    if (firmaBloques(act) === firmaBloques(e.base)) return;
    const i = k.lastIndexOf('|');
    const curso = k.slice(0, i);
    const [codigo, seccion] = curso.split('|');
    cambios.push({
      courseId: String((filas && filas.get(curso)) || 0),
      codigo, seccion, dia: Number(k.slice(i + 1)),
      bloques: limpiarBloques(act),
      original: limpiarBloques(e.maestro),
    });
  });
  return cambios;
}

/* ------------------------------------------------------------------ *
 * EVALUACIONES
 * ------------------------------------------------------------------ */

/** Token del MAESTRO de una prueba registrada: "CLAS 10:30-12:20", "EXAM", ... */
export function tokenPrueba(tipoPrueba, horaInicio, horaFin) {
  const label = TIPO_PRUEBA_A_TOKEN[sinTildes(tipoPrueba)] || TIPO_PRUEBA_A_TOKEN[tipoPrueba];
  if (!label) return null;
  const a = normHora(horaInicio), b = normHora(horaFin);
  return a && b ? `${label} ${a}-${b}` : label;
}

/** Evaluaciones del MAESTRO por celda desde web.evaluaciones.datos: Map "COD|SEC|fecha" → [tokens] */
export function estadoPruebasDesdeDatos(datos) {
  const cursos = new Map((datos?.courses || []).map((c) => [String(c.id), claveCurso(c.codigo, c.seccion)]));
  const out = new Map();
  (datos?.evals || []).forEach((e) => {
    if (e.type === 'OTRO') return;
    const curso = cursos.get(String(e.courseId));
    if (!curso) return;
    const k = `${curso}|${e.date}`;
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(e.token);
  });
  return out;
}

/**
 * Evaluaciones del dashboard por celda desde pruebas_registradas
 * (filas con codigo, seccion, tipo_prueba, fecha, hora_inicio, hora_fin).
 */
export function celdasPruebasDesdeRegistros(rows) {
  const celdas = new Map();
  const advertencias = [];
  (rows || []).forEach((r) => {
    const token = tokenPrueba(r.tipo_prueba, r.hora_inicio, r.hora_fin);
    const fecha = fechaISO(r.fecha);
    const curso = claveCurso(r.codigo, r.seccion);
    if (!token || !fecha) {
      advertencias.push(`${curso}: prueba "${r.tipo_prueba}" del ${r.fecha} no reconocida; no se envía.`);
      return;
    }
    const k = `${curso}|${fecha}`;
    if (!celdas.has(k)) celdas.set(k, []);
    if (!celdas.get(k).includes(token)) celdas.get(k).push(token);
  });
  return { celdas, advertencias: [...new Set(advertencias)] };
}

/** Igual que calcularCambiosHoras, para evaluaciones (estado: Map → { maestro: [tokens], base: [tokens] }). */
export function calcularCambiosPruebas({ actual, estado, filas }) {
  const claves = new Set([...actual.keys(), ...estado.keys()]);
  const cambios = [];
  [...claves].sort().forEach((k) => {
    const act = actual.get(k) || [];
    const e = estado.get(k) || { maestro: [], base: [] };
    if (firmaTokens(act) === firmaTokens(e.base)) return;
    const i = k.lastIndexOf('|');
    const curso = k.slice(0, i);
    const [codigo, seccion] = curso.split('|');
    cambios.push({
      courseId: String((filas && filas.get(curso)) || 0),
      codigo, seccion, date: k.slice(i + 1),
      tokens: [...act],
      original: [...(e.maestro || [])],
    });
  });
  return cambios;
}

/* ------------------------------------------------------------------ *
 * TEXTO DE CELDA (respaldo SQL)
 * ------------------------------------------------------------------ */

const ETIQUETA_TIPO_CELDA = { CLAS: 'CLAS', AYUD: 'AYUD', LABT: 'LAB/TALLER' };

/**
 * Bloques de una celda de horario → texto como en el MAESTRO, con los
 * bloques consecutivos juntos y en orden de hora:
 * { CLAS: [2, 3], AYUD: [6] } → "CLAS 10:30-12:20, AYUD 14:30-15:20"
 */
export function textoCeldaHoras(bloques) {
  const b = limpiarBloques(bloques);
  const partes = [];
  Object.keys(ETIQUETA_TIPO_CELDA).forEach((t) => {
    let ini = null;
    let prev = null;
    b[t].concat([null]).forEach((i) => {
      if (i !== null && prev !== null && i === prev + 1) { prev = i; return; }
      if (ini !== null) partes.push({ ini, txt: `${ETIQUETA_TIPO_CELDA[t]} ${BLOQUES_WEB[ini].inicio}-${BLOQUES_WEB[prev].fin}` });
      ini = i;
      prev = i;
    });
  });
  return partes.sort((x, y) => x.ini - y.ini).map((p) => p.txt).join(', ');
}

/** Tokens de una celda de evaluaciones → texto ("CLAS 10:30-12:20, EXAM"). */
export function textoCeldaPruebas(tokens) {
  return (tokens || []).map((t) => String(t).trim()).filter(Boolean).join(', ');
}

const TOKEN_A_TIPO = { CLAS: 'CLAS', AYUD: 'AYUD', 'LAB/TALLER': 'LABT', LAB: 'LABT', TARDE: 'TARDE', EXAM: 'EXAM' };

/**
 * Token de evaluación del MAESTRO → tipo del plan B y horas:
 * "CLAS 10:30-12:20" → { type: 'CLAS', inicio: '10:30', fin: '12:20' }; "TARDE" → { type: 'TARDE', inicio: '', fin: '' }.
 * null si no es una evaluación reconocida.
 */
export function parsearToken(token) {
  const m = String(token || '').trim().match(/^([A-Za-z/]+)(?:\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2}))?$/);
  if (!m) return null;
  const type = TOKEN_A_TIPO[m[1].toUpperCase()];
  if (!type) return null;
  return { type, inicio: m[2] ? normHora(m[2]) : '', fin: m[3] ? normHora(m[3]) : '' };
}
