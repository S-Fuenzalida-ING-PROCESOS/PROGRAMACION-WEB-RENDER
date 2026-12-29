import pool from '../db/pool.js';
import {
  obtenerPeriodoActual, normalizarCodigoPeriodo, maestrosConfigurados, parsearMaestrosPorPeriodo,
  evaluarPeriodoEditable, PERIODO_ANTERIOR,
} from '../utils/periodo-utils.js';

/*
 * Catálogo de períodos (tabla periodos, migración 004).
 * Cada dashboard, curso, hora, prueba y estado de sincronización pertenece a
 * un período; aquí se crean, listan, abren/cierran y se valida si un período
 * se puede editar.
 */

const CAMPOS = 'codigo, nombre, estado, fecha_inicio, fecha_fin, created_at, updated_at';

function decorar(p) {
  const { editable, motivo } = evaluarPeriodoEditable(p);
  return {
    ...p,
    actual: p.codigo === obtenerPeriodoActual(),
    tiene_maestro: maestrosConfigurados().has(p.codigo),
    editable,
    motivo,
  };
}

/** Crea el período si no existe (sin cambiar uno existente). */
export async function asegurarPeriodo(codigo, nombre = null) {
  const c = normalizarCodigoPeriodo(codigo);
  if (!c) throw new Error(`Código de período no válido: "${codigo}"`);
  await pool.query(
    `INSERT INTO periodos (codigo, nombre, estado) VALUES ($1, $2, $3) ON CONFLICT (codigo) DO NOTHING`,
    [c, nombre || c, c === PERIODO_ANTERIOR ? 'cerrado' : 'abierto']
  );
  return c;
}

/**
 * Al arrancar: registra el período actual y los de MAESTROS_POR_PERIODO, y
 * avisa en el log si la variable tiene errores.
 */
export async function inicializarPeriodos() {
  const { errores } = parsearMaestrosPorPeriodo(process.env.MAESTROS_POR_PERIODO);
  errores.forEach((e) => console.warn(`[periodos] ${e}`));
  for (const codigo of [obtenerPeriodoActual(), ...maestrosConfigurados().keys()]) {
    try {
      await asegurarPeriodo(codigo);
    } catch (e) {
      console.warn(`[periodos] ${e.message}`);
    }
  }
}

export async function listarPeriodos() {
  const r = await pool.query(
    `SELECT ${CAMPOS},
       (SELECT count(*)::int FROM dashboards d WHERE d.periodo = p.codigo) AS dashboards,
       (SELECT count(DISTINCT (codigo, seccion))::int FROM horas_programables h WHERE h.periodo = p.codigo AND h.vigente) AS cursos
     FROM periodos p
     ORDER BY p.codigo DESC`
  );
  // "anterior" va al final
  const filas = r.rows.map(decorar);
  return [...filas.filter((p) => p.codigo !== PERIODO_ANTERIOR), ...filas.filter((p) => p.codigo === PERIODO_ANTERIOR)];
}

export async function obtenerPeriodo(codigo) {
  const r = await pool.query(`SELECT ${CAMPOS} FROM periodos WHERE codigo = $1`, [String(codigo ?? '')]);
  return r.rows[0] ? decorar(r.rows[0]) : null;
}

export async function crearPeriodo({ codigo, nombre, fecha_inicio, fecha_fin }) {
  const c = normalizarCodigoPeriodo(codigo);
  if (!c) throw Object.assign(new Error('Código de período no válido (letras, números, espacio, punto, guion; máx. 100).'), { status: 400 });
  const r = await pool.query(
    `INSERT INTO periodos (codigo, nombre, estado, fecha_inicio, fecha_fin)
     VALUES ($1, $2, 'abierto', $3, $4)
     ON CONFLICT (codigo) DO NOTHING
     RETURNING ${CAMPOS}`,
    [c, String(nombre || c).slice(0, 255), fecha_inicio || null, fecha_fin || null]
  );
  if (!r.rows.length) throw Object.assign(new Error(`El período "${c}" ya existe.`), { status: 409 });
  return decorar(r.rows[0]);
}

export async function actualizarPeriodo(codigo, { nombre, estado, fecha_inicio, fecha_fin }) {
  if (estado !== undefined && !['abierto', 'cerrado'].includes(estado)) {
    throw Object.assign(new Error('estado debe ser "abierto" o "cerrado".'), { status: 400 });
  }
  const sets = [];
  const vals = [];
  const add = (campo, v) => { vals.push(v); sets.push(`${campo} = $${vals.length}`); };
  if (nombre !== undefined) add('nombre', String(nombre || codigo).slice(0, 255));
  if (estado !== undefined) add('estado', estado);
  if (fecha_inicio !== undefined) add('fecha_inicio', fecha_inicio || null);
  if (fecha_fin !== undefined) add('fecha_fin', fecha_fin || null);
  if (!sets.length) throw Object.assign(new Error('Nada que actualizar.'), { status: 400 });
  vals.push(String(codigo));
  const r = await pool.query(
    `UPDATE periodos SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE codigo = $${vals.length} RETURNING ${CAMPOS}`,
    vals
  );
  if (!r.rows.length) throw Object.assign(new Error('Período no encontrado.'), { status: 404 });
  return decorar(r.rows[0]);
}

/** Período del dashboard, con editable/motivo. null si el dashboard no existe. */
export async function periodoDeDashboard(dashboardId) {
  const r = await pool.query(
    `SELECT p.codigo, p.nombre, p.estado, p.fecha_inicio, p.fecha_fin, p.created_at, p.updated_at
     FROM dashboards d JOIN periodos p ON p.codigo = d.periodo
     WHERE d.id = $1`,
    [dashboardId]
  );
  return r.rows[0] ? decorar(r.rows[0]) : null;
}

/**
 * Para las rutas que modifican un dashboard o lo envían al MAESTRO.
 * Responde 404/400 y devuelve null si no se puede; si se puede, devuelve el período.
 */
export async function exigirDashboardEditable(dashboardId, res, accion = 'modificar') {
  const p = await periodoDeDashboard(dashboardId);
  if (!p) {
    res.status(404).json({ ok: false, error: 'Dashboard no encontrado' });
    return null;
  }
  if (!p.editable) {
    res.status(400).json({ ok: false, error: `No se puede ${accion} este dashboard: ${p.motivo}` });
    return null;
  }
  return p;
}

const CONSULTA_ESTADO = {
  dashboard: `SELECT p.codigo, p.estado FROM dashboards t JOIN periodos p ON p.codigo = t.periodo WHERE t.id = $1`,
  hora: `SELECT p.codigo, p.estado FROM horas_registradas t JOIN periodos p ON p.codigo = t.periodo WHERE t.id = $1`,
  prueba: `SELECT p.codigo, p.estado FROM pruebas_registradas t JOIN periodos p ON p.codigo = t.periodo WHERE t.id = $1`,
};

/**
 * Los dashboards de un período cerrado son de solo lectura. Para las rutas que
 * crean, mueven o borran horas/pruebas: responde 400 y devuelve false si el
 * período está cerrado. Si el registro no existe devuelve true (la ruta
 * responde su propio 404).
 */
export async function exigirPeriodoAbierto(res, tipo, id) {
  if (id == null || id === '') return true;
  const r = await pool.query(CONSULTA_ESTADO[tipo], [id]);
  if (!r.rows.length || r.rows[0].estado !== 'cerrado') return true;
  res.status(400).json({ error: `El período "${r.rows[0].codigo}" está cerrado: sus dashboards son de solo lectura.` });
  return false;
}
