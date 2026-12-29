import express from 'express';
import {
  pendientes, actualizarMaestroHoras, actualizarMaestroPruebas, registrarSincronizacion,
  revisionDashboard, aceptarAvisosCurso, quitarAvisosCurso,
} from '../services/maestro-web.service.js';
import { exigirDashboardEditable, periodoDeDashboard } from '../services/periodos.service.js';

/*
 * Sincronización del dashboard con el MAESTRO (misma lógica que las
 * implementaciones de Apps Script del plan B, vía acciones web.* de api.gs).
 *
 *   GET  /api/maestro/pendientes/:dashboardId     celdas con cambios sin enviar
 *   POST /api/maestro/actualizar/:dashboardId     { forzar, usuario, solo: 'horas'|'pruebas' }
 *   POST /api/maestro/sincronizar/:dashboardId    marca el dashboard como igual al MAESTRO
 *   GET  /api/maestro/revision/:dashboardId       Resumen por curso con avisos y aceptaciones
 *   POST /api/maestro/revision/:dashboardId/aceptar  { curso: 'COD|SEC', usuario }
 *   POST /api/maestro/revision/:dashboardId/quitar   { curso: 'COD|SEC' }
 *
 * Cada dashboard usa el MAESTRO de su período (utils/periodo-utils.js).
 */
const router = express.Router();

function responderError(res, err, contexto) {
  if (err.status) return res.status(err.status).json({ ok: false, error: err.message });
  console.error(`Error en ${contexto}:`, err);
  return res.status(500).json({ ok: false, error: err.message });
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
    if (!(await exigirDashboardEditable(dashboardId, res, 'enviar al MAESTRO'))) return;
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
    if (!(await exigirDashboardEditable(dashboardId, res, 'sincronizar'))) return;
    res.json({ ok: true, ...(await registrarSincronizacion(dashboardId)) });
  } catch (err) {
    console.error('Error en sincronizar:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/revision/:dashboardId', async (req, res) => {
  try {
    const dashboardId = Number(req.params.dashboardId);
    const p = await periodoDeDashboard(dashboardId);
    if (!p) return res.status(404).json({ ok: false, error: 'Dashboard no encontrado' });
    if (!p.tiene_maestro) return res.status(400).json({ ok: false, error: p.motivo });
    res.json({ ok: true, editable: p.editable, ...(await revisionDashboard(dashboardId, { editable: p.editable })) });
  } catch (err) {
    responderError(res, err, 'revisión');
  }
});

router.post('/revision/:dashboardId/aceptar', async (req, res) => {
  try {
    const dashboardId = Number(req.params.dashboardId);
    if (!(await exigirDashboardEditable(dashboardId, res, 'aceptar avisos en'))) return;
    const { curso, usuario = '' } = req.body || {};
    if (!curso) return res.status(400).json({ ok: false, error: 'Falta el curso (COD|SEC).' });
    res.json(await aceptarAvisosCurso(dashboardId, curso, String(usuario || '').slice(0, 120)));
  } catch (err) {
    responderError(res, err, 'aceptar avisos');
  }
});

router.post('/revision/:dashboardId/quitar', async (req, res) => {
  try {
    const dashboardId = Number(req.params.dashboardId);
    if (!(await exigirDashboardEditable(dashboardId, res, 'quitar aceptaciones en'))) return;
    const { curso } = req.body || {};
    if (!curso) return res.status(400).json({ ok: false, error: 'Falta el curso (COD|SEC).' });
    res.json(await quitarAvisosCurso(dashboardId, curso));
  } catch (err) {
    responderError(res, err, 'quitar aceptaciones');
  }
});

export default router;
