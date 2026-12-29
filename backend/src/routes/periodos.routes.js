import express from 'express';
import { listarPeriodos, obtenerPeriodo, crearPeriodo, actualizarPeriodo } from '../services/periodos.service.js';
import { obtenerPeriodoActual } from '../utils/periodo-utils.js';

/*
 * Períodos (p. ej. 202710, 202720). Cada período tiene sus propios
 * dashboards, cursos y registros. El MAESTRO (URL de Apps Script) de cada
 * período se configura en Render (APPSCRIPT_URL / MAESTROS_POR_PERIODO),
 * nunca desde aquí.
 *
 *   GET  /api/periodos                lista con dashboards, cursos, editable y motivo
 *   GET  /api/periodos/:codigo
 *   POST /api/periodos                { codigo, nombre, fecha_inicio, fecha_fin, adminPassword }
 *   PUT  /api/periodos/:codigo        { nombre, estado: 'abierto'|'cerrado', fecha_inicio, fecha_fin, adminPassword }
 *
 * Crear y modificar períodos pide la clave de administrador
 * (ADMIN_REGISTRATION_PASSWORD), la misma del registro de usuarios.
 */
const router = express.Router();

function exigirAdmin(req, res) {
  const esperado = process.env.ADMIN_REGISTRATION_PASSWORD;
  if (!esperado) {
    res.status(500).json({ error: 'ADMIN_REGISTRATION_PASSWORD no configurada' });
    return false;
  }
  if ((req.body || {}).adminPassword !== esperado) {
    res.status(403).json({ error: 'Clave de administrador inválida' });
    return false;
  }
  return true;
}

function responderError(res, err, contexto) {
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(`Error ${contexto}:`, err);
  return res.status(500).json({ error: 'Error interno del servidor' });
}

router.get('/', async (req, res) => {
  try {
    res.json({ actual: obtenerPeriodoActual(), periodos: await listarPeriodos() });
  } catch (err) {
    responderError(res, err, 'listando períodos');
  }
});

router.get('/:codigo', async (req, res) => {
  try {
    const p = await obtenerPeriodo(req.params.codigo);
    if (!p) return res.status(404).json({ error: 'Período no encontrado' });
    res.json(p);
  } catch (err) {
    responderError(res, err, 'obteniendo período');
  }
});

router.post('/', async (req, res) => {
  try {
    if (!exigirAdmin(req, res)) return;
    const { codigo, nombre, fecha_inicio, fecha_fin } = req.body || {};
    res.status(201).json(await crearPeriodo({ codigo, nombre, fecha_inicio, fecha_fin }));
  } catch (err) {
    responderError(res, err, 'creando período');
  }
});

router.put('/:codigo', async (req, res) => {
  try {
    if (!exigirAdmin(req, res)) return;
    const { nombre, estado, fecha_inicio, fecha_fin } = req.body || {};
    res.json(await actualizarPeriodo(req.params.codigo, { nombre, estado, fecha_inicio, fecha_fin }));
  } catch (err) {
    responderError(res, err, 'actualizando período');
  }
});

export default router;
