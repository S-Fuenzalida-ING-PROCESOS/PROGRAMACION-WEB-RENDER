import express from 'express';
import pool from '../db/pool.js';
import { obtenerPeriodoActual } from '../utils/periodo-utils.js';
import {
  pendientes, actualizarMaestroHoras, actualizarMaestroPruebas, registrarSincronizacion, web,
} from '../services/maestro-web.service.js';

/*
 * Sincronización del dashboard con el MAESTRO (misma lógica que las
 * implementaciones de Apps Script del plan B, vía acciones web.* de api.gs).
 *
 *   GET  /api/maestro/pendientes/:dashboardId     celdas con cambios sin enviar
 *   POST /api/maestro/actualizar/:dashboardId     { forzar, usuario, solo: 'horas'|'pruebas' }
 *   POST /api/maestro/sincronizar/:dashboardId    marca el dashboard como igual al MAESTRO
 *   POST /api/maestro/avisos/aceptar              { lista, usuario }
 *   POST /api/maestro/avisos/quitar               { lista }
 */
const router = express.Router();

async function validarDashboardActual(dashboardId, res) {
  const r = await pool.query(`SELECT periodo FROM dashboards WHERE id = $1`, [dashboardId]);
  if (r.rows.length === 0) {
    res.status(404).json({ ok: false, error: 'Dashboard no encontrado' });
    return false;
  }
  if (r.rows[0].periodo !== obtenerPeriodoActual()) {
    res.status(400).json({
      ok: false,
      error: `Este dashboard pertenece al período "${r.rows[0].periodo}". Solo los dashboards del período actual se pueden enviar al MAESTRO.`,
    });
    return false;
  }
  return true;
}

router.get('/pendientes/:dashboardId', async (req, res) => {
  try {
    res.json({ ok: true, ...(await pendientes(Number(req.params.dashboardId))) });
  } catch (err) {
    console.error('Error en pendientes:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * ACTUALIZAR MAESTRO. Envía horario y evaluaciones (o solo uno con "solo").
 * Responde 409 si hay que confirmar (otra persona editó celdas del MAESTRO, o
 * el dashboard nunca se sincronizó con el MAESTRO); se reintenta con forzar.
 */
router.post('/actualizar/:dashboardId', async (req, res) => {
  try {
    const dashboardId = Number(req.params.dashboardId);
    if (!(await validarDashboardActual(dashboardId, res))) return;
    const { forzar = false, usuario = '', solo = null } = req.body || {};
    const opciones = { forzar: !!forzar, usuario: String(usuario || '').slice(0, 120) };

    const horas = solo === 'pruebas' ? { ok: true, sinCambios: true } : await actualizarMaestroHoras(dashboardId, opciones);
    if (!horas.ok) return res.status(409).json({ ok: false, parte: 'horas', ...horas });

    const pruebas = solo === 'horas' ? { ok: true, sinCambios: true } : await actualizarMaestroPruebas(dashboardId, opciones);
    if (!pruebas.ok) return res.status(409).json({ ok: false, parte: 'pruebas', horas, ...pruebas });

    res.json({ ok: true, horas, pruebas });
  } catch (err) {
    console.error('Error en actualizar MAESTRO:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/sincronizar/:dashboardId', async (req, res) => {
  try {
    const dashboardId = Number(req.params.dashboardId);
    if (!(await validarDashboardActual(dashboardId, res))) return;
    res.json({ ok: true, ...(await registrarSincronizacion(dashboardId)) });
  } catch (err) {
    console.error('Error en sincronizar:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/avisos/aceptar', async (req, res) => {
  try {
    const { lista = [], usuario = '' } = req.body || {};
    res.json({ ok: true, registros: await web.aceptarAvisos(lista, String(usuario || '').slice(0, 120)) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/avisos/quitar', async (req, res) => {
  try {
    const { lista = [] } = req.body || {};
    res.json({ ok: true, ...(await web.quitarAvisos(lista)) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

export default router;
