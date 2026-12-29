import express from 'express';
import  pool  from '../db/pool.js';
import { obtenerPeriodoActual } from '../utils/periodo-utils.js';
import { listarPeriodos, obtenerPeriodo, asegurarPeriodo } from '../services/periodos.service.js';

/**
 * Agrega a cada dashboard los datos de su período:
 *   periodo_actual    true si se puede editar y enviar al MAESTRO (período
 *                     abierto con MAESTRO configurado). Se mantiene el nombre
 *                     por compatibilidad con el frontend.
 *   periodo_editable  igual que periodo_actual
 *   periodo_motivo    por qué no se puede editar
 *   periodo_nombre, periodo_estado, periodo_es_actual (el período por defecto)
 */
async function conPeriodo(rows) {
  const periodos = new Map((await listarPeriodos()).map((p) => [p.codigo, p]));
  return rows.map((d) => {
    const p = periodos.get(d.periodo);
    return {
      ...d,
      periodo_actual: !!p?.editable,
      periodo_editable: !!p?.editable,
      periodo_motivo: p ? p.motivo : 'El período no existe.',
      periodo_nombre: p?.nombre || d.periodo,
      periodo_estado: p?.estado || null,
      periodo_es_actual: d.periodo === obtenerPeriodoActual(),
    };
  });
}

const router = express.Router();

// Obtener dashboards de un usuario
router.get('/', async (req, res) => {
  try {
    const { usuario_id, periodo } = req.query;

    if (!usuario_id) {
      return res.status(400).json({ error: 'usuario_id es requerido' });
    }

    const valores = [usuario_id];
    let filtro = '';
    if (periodo) {
      valores.push(String(periodo));
      filtro = ' AND periodo = $2';
    }
    const result = await pool.query(
      `SELECT id, nombre, usuario_id, fecha_inicio, fecha_fin, periodo, feriados, created_at, updated_at FROM dashboards WHERE usuario_id = $1${filtro} ORDER BY periodo DESC, created_at DESC`,
      valores
    );

    res.json(await conPeriodo(result.rows));
  } catch (error) {
    console.error('Error obteniendo dashboards:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Obtener un dashboard por ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'SELECT id, nombre, usuario_id, fecha_inicio, fecha_fin, periodo, feriados, created_at, updated_at FROM dashboards WHERE id = $1',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dashboard no encontrado' });
    }

    const [dashboard] = await conPeriodo(result.rows);
    res.json(dashboard);
  } catch (error) {
    console.error('Error obteniendo dashboard:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Crear dashboard
router.post('/', async (req, res) => {
  try {
    const { nombre, usuario_id, fecha_inicio, fecha_fin } = req.body;

    if (!nombre || !usuario_id) {
      return res.status(400).json({ error: 'Nombre y usuario_id son requeridos' });
    }

    // Cada dashboard pertenece a un período: el elegido o, si no se indica,
    // el período actual. Solo se crean dashboards en períodos abiertos.
    const periodo = String(req.body.periodo || obtenerPeriodoActual());
    if (periodo === obtenerPeriodoActual()) await asegurarPeriodo(periodo);
    const infoPeriodo = await obtenerPeriodo(periodo);
    if (!infoPeriodo) {
      return res.status(400).json({ error: `El período "${periodo}" no existe. Créalo primero en Períodos.` });
    }
    if (infoPeriodo.estado === 'cerrado') {
      return res.status(400).json({ error: `El período "${periodo}" está cerrado; no se pueden crear dashboards en él.` });
    }

    // Verificar que el usuario existe
    const userCheck = await pool.query(
      'SELECT id FROM usuarios WHERE id = $1',
      [usuario_id]
    );

    if (userCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const result = await pool.query(
      `INSERT INTO dashboards (nombre, usuario_id, fecha_inicio, fecha_fin, periodo)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nombre, usuario_id, fecha_inicio, fecha_fin, periodo, feriados, created_at, updated_at`,
      [nombre, usuario_id, fecha_inicio || null, fecha_fin || null, periodo]
    );

    const [dashboard] = await conPeriodo(result.rows);
    res.status(201).json(dashboard);
  } catch (error) {
    console.error('Error creando dashboard:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Actualizar dashboard
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { nombre, fecha_inicio, fecha_fin } = req.body;

    if (!nombre && !fecha_inicio && !fecha_fin) {
      return res.status(400).json({ error: 'Debe enviar al menos un campo para actualizar' });
    }

    const campos = [];
    const valores = [];
    let index = 1;

    if (nombre) {
      campos.push(`nombre = $${index}`);
      valores.push(nombre);
      index++;
    }
    if (fecha_inicio !== undefined) {
      campos.push(`fecha_inicio = $${index}`);
      valores.push(fecha_inicio || null);
      index++;
    }
    if (fecha_fin !== undefined) {
      campos.push(`fecha_fin = $${index}`);
      valores.push(fecha_fin || null);
      index++;
    }

    valores.push(id);

    const result = await pool.query(
      `UPDATE dashboards SET ${campos.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${index} RETURNING id, nombre, usuario_id, fecha_inicio, fecha_fin, periodo, feriados, created_at, updated_at`,
      valores
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dashboard no encontrado' });
    }

    res.json((await conPeriodo(result.rows))[0]);
  } catch (error) {
    console.error('Error actualizando dashboard:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Eliminar dashboard
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'DELETE FROM dashboards WHERE id = $1 RETURNING id',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dashboard no encontrado' });
    }

    res.json({ message: 'Dashboard eliminado exitosamente', id });
  } catch (error) {
    console.error('Error eliminando dashboard:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Toggle feriado en un dashboard (agregar o quitar una fecha de la lista)
router.patch('/:id/feriados', async (req, res) => {
  try {
    const { id } = req.params;
    const { fecha } = req.body; // formato YYYY-MM-DD

    if (!fecha) {
      return res.status(400).json({ error: 'fecha es requerida (formato YYYY-MM-DD)' });
    }

    // Obtener feriados actuales
    const current = await pool.query(
      'SELECT feriados FROM dashboards WHERE id = $1',
      [id]
    );

    if (current.rows.length === 0) {
      return res.status(404).json({ error: 'Dashboard no encontrado' });
    }

    let feriados = current.rows[0].feriados || [];
    if (typeof feriados === 'string') {
      try { feriados = JSON.parse(feriados); } catch { feriados = []; }
    }

    // Toggle: si ya existe, quitar; si no, agregar
    const index = feriados.indexOf(fecha);
    if (index >= 0) {
      feriados.splice(index, 1);
    } else {
      feriados.push(fecha);
    }

    const result = await pool.query(
      `UPDATE dashboards SET feriados = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2
       RETURNING id, nombre, usuario_id, fecha_inicio, fecha_fin, periodo, feriados, created_at, updated_at`,
      [JSON.stringify(feriados), id]
    );

    res.json((await conPeriodo(result.rows))[0]);
  } catch (error) {
    console.error('Error toggling feriado:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

export default router;
