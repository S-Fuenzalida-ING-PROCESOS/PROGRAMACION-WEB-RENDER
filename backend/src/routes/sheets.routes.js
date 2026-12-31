import express from "express";
import { callAppScript } from "../services/appscript.service.js";
import {
  procesarMaestrosYCrearHorarios,
  obtenerHorariosProgramables,
  limpiarHorariosProgramables,
  obtenerPruebasProgramables,
  limpiarPruebasProgramables,
  actualizarCalendarioPruebas,
} from "../services/maestros.service.js";
import { reevaluarConflictosDashboard } from "../services/conflict-detector.service.js";
import { reevaluarConflictosPruebasDashboard } from "../services/conflict-detector-pruebas.service.js";
import  pool  from "../db/pool.js";
import { cargarDashboardDesdeMaestro, usarRespaldoSQL } from "../services/sheets-sync.service.js";
import { inicializarRespaldoSiVacio, infoRespaldo } from "../services/respaldo-maestro.service.js";
import { obtenerPeriodoActual } from "../utils/periodo-utils.js";
import { asegurarPeriodo, obtenerPeriodo, exigirPeriodoAbierto } from "../services/periodos.service.js";
import { enriquecerConDatosWeb, registrarSincronizacion, web } from "../services/maestro-web.service.js";

const router = express.Router();

router.get("/ping", async (req, res) => {
  try {
    const result = await callAppScript("ping");

    res.json({
      ok: true,
      appscript: result,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

router.get("/master.list", async (req, res) => {
  try {
    const result = await callAppScript("maestro.listar");

    res.json({
      ok: true,
      appscript: result,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});
/**
 * CARGAR DATOS de un dashboard: cursos del período + horarios y evaluaciones
 * del MAESTRO en el dashboard, topes por plan, dashboard marcado como igual al
 * MAESTRO (para ACTUALIZAR MAESTRO) y, si el período aún no tiene respaldo
 * SQL, se inicializa con el contenido del MAESTRO.
 */
async function cargarDatosDashboard(id, periodo, usuario = "") {
  // Semestres por plan de estudio, LC y fila del MAESTRO (web.horarios.datos):
  // se aplican antes de ubicar las horas en el dashboard.
  const resultado = await cargarDashboardDesdeMaestro(id, { antesDeRestaurar: (p) => enriquecerConDatosWeb(p) });
  const enriquecido = resultado.previo;

  // Los cursos del período pudieron cambiar: re-evaluar topes de sus dashboards
  const dashboardsResult = await pool.query(`SELECT id FROM dashboards WHERE periodo = $1`, [periodo]);
  for (const dash of dashboardsResult.rows) {
    await reevaluarConflictosDashboard(dash.id);
    await reevaluarConflictosPruebasDashboard(dash.id);
  }

  const advertencias = [...new Set(resultado.advertencias)];
  let sincronizacion = null;
  let respaldo = null;
  if (enriquecido.ok) {
    let datosEvaluaciones = null;
    try {
      datosEvaluaciones = await web.datosEvaluaciones(periodo);
      sincronizacion = await registrarSincronizacion(id, { datosHorarios: enriquecido.datos, datosEvaluaciones });
    } catch (e) {
      sincronizacion = { error: e.message };
      advertencias.push(`No se pudo registrar la sincronización con el MAESTRO: ${e.message}`);
    }
    try {
      respaldo = await inicializarRespaldoSiVacio(periodo, {
        datosHorarios: enriquecido.datos, datosEvaluaciones, usuario: `Render: ${String(usuario || "").slice(0, 120)}`,
      });
    } catch (e) {
      respaldo = { error: e.message };
      advertencias.push(`No se pudo inicializar el respaldo SQL: ${e.message}`);
    }
    advertencias.push(...enriquecido.avisosPlanes);
  } else {
    advertencias.push(`No se pudieron leer los semestres por plan de estudio (${enriquecido.error}); los topes se revisan sin plan y no se podrá usar ACTUALIZAR MAESTRO hasta publicar la API web.* de Apps Script.`);
  }

  let mensaje = `Dashboard cargado desde el MAESTRO del período "${periodo}"`;
  if (resultado.desactivados.length > 0) {
    mensaje += `. ${resultado.desactivados.length} curso(s)/prueba(s) ya no vienen en el maestro y se conservaron ocultos: ${resultado.desactivados.join(", ")}`;
  }

  return {
    ok: true,
    mensaje,
    resumen: {
      origen: "MAESTRO",
      maestrosProcesados: resultado.maestrosProcesados,
      horariosProgramablesProcesados: resultado.horariosProgramablesProcesados,
      horasRestauradas: resultado.horasRestauradas,
      pruebasRestauradas: resultado.pruebasRestauradas,
      pruebasCalendarioCreadas: resultado.pruebasCalendarioCreadas,
      pruebasCalendarioEliminadas: resultado.pruebasCalendarioEliminadas,
      conflictosHoras: resultado.conflictosHoras,
      conflictosPruebas: resultado.conflictosPruebas,
      advertencias,
      sincronizacion,
      respaldo,
    },
    horarios: resultado.horarios,
    pruebas: resultado.pruebas,
  };
}


/**
 * POST /api/sheets/load-maestros
 * Carga los maestros desde Google Sheets y crea los horarios programables
 */
router.post("/load-maestros", async (req, res) => {
  try {
    // La carga es de un período: el del dashboard, el indicado en "periodo" o,
    // si no se indica, el período actual. Cada período lee su propio MAESTRO y
    // solo se cargan períodos abiertos con MAESTRO configurado.
    const { dashboardId, periodo: periodoPedido } = req.body || {};
    let periodo = periodoPedido || obtenerPeriodoActual();

    if (dashboardId) {
      const dashResult = await pool.query(
        `SELECT periodo FROM dashboards WHERE id = $1`,
        [dashboardId]
      );
      if (dashResult.rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Dashboard no encontrado" });
      }
      periodo = dashResult.rows[0].periodo;
    } else if (periodo === obtenerPeriodoActual()) {
      await asegurarPeriodo(periodo);
    }

    const infoPeriodo = await obtenerPeriodo(periodo);
    if (!infoPeriodo || !infoPeriodo.editable) {
      return res.status(400).json({
        ok: false,
        error: `No se puede cargar el maestro del período "${periodo}": ${infoPeriodo ? infoPeriodo.motivo : "el período no existe."}`,
      });
    }

    // Con dashboard: el MAESTRO es la fuente de verdad. Se cargan los cursos
    // del período y el dashboard queda con los horarios y evaluaciones del MAESTRO.
    if (dashboardId) {
      return res.json(await cargarDatosDashboard(Number(dashboardId), periodo, req.body?.usuario));
    }

    // Sin dashboard (uso antiguo): solo se actualizan los cursos del período.
    // Obtener datos de maestro.listar
    console.log(`Llamando a maestro.listar en AppScript (período "${periodo}")...`);
    const resultString = await callAppScript("maestro.listar", {}, { periodo });
    console.log(`Respuesta de maestro.listar recibida (${String(resultString).length} caracteres).`);
    // Parsear el JSON string
    let maestrosData;
    try {
      maestrosData = JSON.parse(resultString);
    } catch (parseError) {
      return res.status(400).json({
        ok: false,
        error: "Error parseando JSON de maestros",
        details: parseError.message,
      });
    }

    // Validar que sea un array
    if (!Array.isArray(maestrosData)) {
      return res.status(400).json({
        ok: false,
        error: "Los datos de maestros no son un array",
      });
    }

    // Procesar y crear horarios del período
    const resultadoMaestros = await procesarMaestrosYCrearHorarios(maestrosData, periodo);

    // Semestres por plan de estudio, LC y fila del MAESTRO (acción web.horarios.datos).
    // Si la API web.* aún no está publicada, la carga sigue como antes.
    const enriquecido = await enriquecerConDatosWeb(periodo);

    // Re-evaluar conflictos solo de los dashboards del período cargado
    const dashboardsResult = await pool.query(
      `SELECT id FROM dashboards WHERE periodo = $1`,
      [periodo]
    );
    for (const dash of dashboardsResult.rows) {
      await reevaluarConflictosDashboard(dash.id);
      await reevaluarConflictosPruebasDashboard(dash.id);
    }
    console.log(`[load-maestros] Re-evaluados conflictos de ${dashboardsResult.rows.length} dashboards del período "${periodo}"`);

    let mensaje = `Se procesaron ${resultadoMaestros.creados ?? 0} horarios programables para el período "${periodo}"`;
    if (resultadoMaestros.desactivados > 0) {
      mensaje += `. ${resultadoMaestros.desactivados} curso(s)/prueba(s) ya no vienen en el maestro y se conservaron ocultos: ${resultadoMaestros.detalleDesactivados.join(", ")}`;
    }

    if (!enriquecido.ok) {
      mensaje += `. Aviso: no se pudieron leer los semestres por plan de estudio (${enriquecido.error}); los topes se revisan sin plan.`;
    } else if (enriquecido.avisosPlanes.length) {
      mensaje += `. Planes de estudio: ${enriquecido.avisosPlanes.join(' ')}`;
    }

    res.json({
      ok: true,
      mensaje,
      planes: enriquecido.ok ? { actualizados: enriquecido.actualizados, avisos: enriquecido.avisosPlanes } : { error: enriquecido.error },
      horariosCreados: resultadoMaestros,
      desactivados: resultadoMaestros.detalleDesactivados || [],
    });
  } catch (err) {
    console.error("Error en load-maestros:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * POST /api/sheets/usar-respaldo/:dashboardId
 * Carga maestros como el flujo actual + restaura horas/pruebas registradas desde MAESTRO
 */
/**
 * USAR RESPALDO: reconstruye el dashboard desde el respaldo SQL del período
 * (lo último que la web dejó escrito en el MAESTRO). NO lee el MAESTRO: sirve
 * aunque el MAESTRO esté dañado o Apps Script no responda. No cambia el estado
 * de sincronización: si el respaldo difiere del MAESTRO, esas celdas aparecen
 * como cambios sin enviar y ACTUALIZAR MAESTRO puede reponerlas.
 */
router.post("/usar-respaldo/:dashboardId", async (req, res) => {
  try {
    const id = parseInt(req.params.dashboardId, 10);
    if (!(await exigirPeriodoAbierto(res, "dashboard", id))) return;

    const resultado = await usarRespaldoSQL(id);

    res.json({
      ok: true,
      mensaje: "Respaldo aplicado correctamente (desde la base de datos)",
      resumen: {
        origen: "base de datos",
        respaldo: resultado.respaldo,
        horasRestauradas: resultado.horasRestauradas,
        pruebasRestauradas: resultado.pruebasRestauradas,
        pruebasCalendarioCreadas: resultado.pruebasCalendarioCreadas,
        pruebasCalendarioEliminadas: resultado.pruebasCalendarioEliminadas,
        conflictosHoras: resultado.conflictosHoras,
        conflictosPruebas: resultado.conflictosPruebas,
        advertencias: resultado.advertencias,
      },
      horarios: resultado.horarios,
      pruebas: resultado.pruebas,
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ ok: false, error: err.message });
    console.error("Error en usar-respaldo:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/** Resumen del respaldo SQL del período del dashboard (celdas y última actualización). */
router.get("/respaldo/:dashboardId", async (req, res) => {
  try {
    const r = await pool.query(`SELECT periodo FROM dashboards WHERE id = $1`, [parseInt(req.params.dashboardId, 10)]);
    if (!r.rows.length) return res.status(404).json({ ok: false, error: "Dashboard no encontrado" });
    res.json({ ok: true, ...(await infoRespaldo(r.rows[0].periodo)) });
  } catch (err) {
    console.error("Error leyendo respaldo:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * GET /api/sheets/horas-programables
 * Obtiene todos los horarios programables creados
 */
router.get("/horas-programables", async (req, res) => {
  try {
    const { periodo } = req.query;
    const horarios = await obtenerHorariosProgramables(periodo || null);

    res.json({
      ok: true,
      cantidad: horarios.length,
      horarios,
    });
  } catch (err) {
    console.error("Error en horas-programables:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * DELETE /api/sheets/horas-programables
 * Limpia todos los horarios programables (para reload)
 */
router.delete("/horas-programables", async (req, res) => {
  try {
    const { periodo } = req.query;
    await limpiarHorariosProgramables(periodo || null);

    res.json({
      ok: true,
      mensaje: "Horarios programables eliminados",
    });
  } catch (err) {
    console.error("Error limpiando horas-programables:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * GET /api/sheets/pruebas-programables
 * Obtiene todas las pruebas programables creadas
 */
router.get("/pruebas-programables", async (req, res) => {
  try {
    const { periodo } = req.query;
    const pruebas = await obtenerPruebasProgramables(periodo || null);

    res.json({
      ok: true,
      cantidad: pruebas.length,
      pruebas,
    });
  } catch (err) {
    console.error("Error en pruebas-programables:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * DELETE /api/sheets/pruebas-programables
 * Limpia todas las pruebas programables (para reload)
 */
router.delete("/pruebas-programables", async (req, res) => {
  try {
    const { periodo } = req.query;
    await limpiarPruebasProgramables(periodo || null);

    res.json({
      ok: true,
      mensaje: "Pruebas programables eliminadas",
    });
  } catch (err) {
    console.error("Error limpiando pruebas-programables:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * POST /api/sheets/actualizar-calendario/:dashboardId
 * Crea/actualiza pruebas programables de CLASE, AYUDANTIA y LAB/TALLER
 * basándose en las horas registradas del dashboard
 */
router.post("/actualizar-calendario/:dashboardId", async (req, res) => {
  try {
    const { dashboardId } = req.params;
    const { pruebasCreadas, eliminadas } = await actualizarCalendarioPruebas(parseInt(dashboardId));

    const dashResult = await pool.query(
      `SELECT periodo FROM dashboards WHERE id = $1`,
      [dashboardId]
    );
    const todasLasPruebas = await obtenerPruebasProgramables(dashResult.rows[0]?.periodo || null);

    res.json({
      ok: true,
      mensaje: `Se crearon/actualizaron ${pruebasCreadas.length} pruebas programables desde el horario`,
      pruebasCreadas,
      eliminadas,
      pruebas: todasLasPruebas,
    });
  } catch (err) {
    console.error("Error en actualizar-calendario:", err);
    res.status(500).json({
      ok: false,
      error: err.message,
    });
  }
});

/**
 * GET /api/sheets/debug-profesores
 * Diagnóstico: verificar profesores y su asignación a horas_programables
 */
router.get("/debug-profesores", async (req, res) => {
  try {
    const { pool } = await import("../db/pool.js");
    
    // Contar profesores
    const profResult = await pool.query(
      `SELECT id, rut, nombre FROM profesores ORDER BY id`
    );
    
    // Horas programables con sus profesores
    const hpResult = await pool.query(
      `SELECT hp.id, hp.codigo, hp.seccion, hp.tipo_hora, hp.titulo,
              hp.profesor_1_id, hp.profesor_2_id,
              p1.nombre as prof1_nombre, p1.rut as prof1_rut,
              p2.nombre as prof2_nombre, p2.rut as prof2_rut
       FROM horas_programables hp
       LEFT JOIN profesores p1 ON hp.profesor_1_id = p1.id
       LEFT JOIN profesores p2 ON hp.profesor_2_id = p2.id
       ORDER BY hp.codigo, hp.seccion, hp.tipo_hora`
    );
    
    // Resumen
    const sinProfesor = hpResult.rows.filter(r => !r.profesor_1_id && !r.profesor_2_id);
    const conProfesor = hpResult.rows.filter(r => r.profesor_1_id || r.profesor_2_id);
    
    res.json({
      ok: true,
      profesores: {
        total: profResult.rows.length,
        lista: profResult.rows
      },
      horasProgramables: {
        total: hpResult.rows.length,
        conProfesor: conProfesor.length,
        sinProfesor: sinProfesor.length,
        sinProfesorDetalle: sinProfesor.map(r => `${r.codigo} Sec${r.seccion} ${r.tipo_hora}`),
        detalle: hpResult.rows.map(r => ({
          id: r.id,
          curso: `${r.codigo} Sec${r.seccion} ${r.tipo_hora}`,
          titulo: r.titulo,
          prof1: r.profesor_1_id ? `${r.prof1_nombre} (id=${r.profesor_1_id}, rut=${r.prof1_rut})` : null,
          prof2: r.profesor_2_id ? `${r.prof2_nombre} (id=${r.profesor_2_id}, rut=${r.prof2_rut})` : null
        }))
      }
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

export default router;
