import express from 'express';
import {
  datosHorarios, guardarCeldasHoras, datosEvaluaciones, guardarCeldasPruebas, guardarFeriado,
} from '../services/pantallas-plan-b.service.js';
import { web, periodoDashboard } from '../services/maestro-web.service.js';
import { exigirPeriodoAbierto, exigirDashboardEditable } from '../services/periodos.service.js';

/*
 * API de las pantallas del plan B (grilla de horarios y calendario de
 * evaluaciones) dentro de Render. Ver services/pantallas-plan-b.service.js.
 *
 *   GET  /api/pantallas/:dashboardId/horarios          datos para la grilla
 *   POST /api/pantallas/:dashboardId/horarios/celdas   { celdas: [{ codigo, seccion, dia, bloques }] }
 *   GET  /api/pantallas/:dashboardId/evaluaciones      datos para el calendario
 *   POST /api/pantallas/:dashboardId/evaluaciones/celdas  { celdas: [{ codigo, seccion, date, tokens }] }
 *   POST /api/pantallas/:dashboardId/feriados          { fecha, datos: null | { tipo, desde, hasta, motivo }, usuario }
 *   POST /api/pantallas/:dashboardId/avisos/aceptar    { lista, usuario }   (hoja AVISOS ACEPTADOS)
 *   POST /api/pantallas/:dashboardId/avisos/quitar     { lista }
 */
const router = express.Router();

function idDe(req) {
  const id = Number(req.params.dashboardId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('dashboardId inválido'), { status: 400 });
  return id;
}

function responderError(res, err, contexto) {
  if (err.status) return res.status(err.status).json({ ok: false, error: err.message });
  console.error(`[pantallas] Error en ${contexto}:`, err);
  return res.status(500).json({ ok: false, error: err.message });
}

function listaAvisos(body) {
  const lista = Array.isArray(body?.lista) ? body.lista : null;
  if (!lista || lista.length > 500 || lista.some((x) => !x || typeof x.curso !== 'string' || typeof x.clave !== 'string')) {
    throw Object.assign(new Error('Lista de avisos no válida.'), { status: 400 });
  }
  return lista.map((x) => ({
    curso: x.curso.slice(0, 120), clave: x.clave.slice(0, 200),
    codigo: String(x.codigo ?? '').slice(0, 100), seccion: String(x.seccion ?? '').slice(0, 100),
    huella: String(x.huella ?? '').slice(0, 100), texto: String(x.texto ?? '').slice(0, 1000),
  }));
}

router.get('/:dashboardId/horarios', async (req, res) => {
  try {
    res.json(await datosHorarios(idDe(req)));
  } catch (err) {
    responderError(res, err, 'datos de horarios');
  }
});

router.post('/:dashboardId/horarios/celdas', async (req, res) => {
  try {
    const id = idDe(req);
    if (!(await exigirPeriodoAbierto(res, 'dashboard', id))) return;
    res.json(await guardarCeldasHoras(id, req.body?.celdas));
  } catch (err) {
    responderError(res, err, 'guardar horario');
  }
});

router.get('/:dashboardId/evaluaciones', async (req, res) => {
  try {
    res.json(await datosEvaluaciones(idDe(req)));
  } catch (err) {
    responderError(res, err, 'datos de evaluaciones');
  }
});

router.post('/:dashboardId/evaluaciones/celdas', async (req, res) => {
  try {
    const id = idDe(req);
    if (!(await exigirPeriodoAbierto(res, 'dashboard', id))) return;
    res.json(await guardarCeldasPruebas(id, req.body?.celdas));
  } catch (err) {
    responderError(res, err, 'guardar evaluaciones');
  }
});

router.post('/:dashboardId/feriados', async (req, res) => {
  try {
    const id = idDe(req);
    if (!(await exigirPeriodoAbierto(res, 'dashboard', id))) return;
    const { fecha, datos = null, usuario = '' } = req.body || {};
    res.json(await guardarFeriado(id, fecha, datos, usuario));
  } catch (err) {
    responderError(res, err, 'guardar feriado');
  }
});

router.post('/:dashboardId/avisos/aceptar', async (req, res) => {
  try {
    const id = idDe(req);
    if (!(await exigirDashboardEditable(id, res, 'aceptar avisos en'))) return;
    const lista = listaAvisos(req.body);
    const usuario = String(req.body?.usuario || '').slice(0, 120);
    res.json(await web.aceptarAvisos(await periodoDashboard(id), lista, usuario));
  } catch (err) {
    responderError(res, err, 'aceptar avisos');
  }
});

router.post('/:dashboardId/avisos/quitar', async (req, res) => {
  try {
    const id = idDe(req);
    if (!(await exigirDashboardEditable(id, res, 'quitar aceptaciones en'))) return;
    const lista = listaAvisos(req.body);
    res.json(await web.quitarAvisos(await periodoDashboard(id), lista));
  } catch (err) {
    responderError(res, err, 'quitar avisos');
  }
});

export default router;
