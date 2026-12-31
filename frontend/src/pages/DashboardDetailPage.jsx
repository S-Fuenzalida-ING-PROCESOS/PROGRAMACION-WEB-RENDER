import { useParams, useNavigate } from 'react-router-dom';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { dashboardService, sheetsService, maestroService } from '../services/api';
import { PantallaPlanB } from '../components/PantallaPlanB';
import htmlHorarios from '../planb/horarios.generado.js';
import htmlEvaluaciones from '../planb/evaluaciones.generado.js';
import { parseFechaLocal } from '../utils/filtros';
import '../styles/DashboardDetail.css';

/*
 * Dashboard: las pantallas de horarios y de evaluaciones son las del plan B
 * (MAESTRO-DRIVE/respaldo-web), generadas con
 * frontend/scripts/generar-pantallas-plan-b.py. Cada movimiento se guarda en el
 * dashboard (SQL). Arriba quedan las acciones con el MAESTRO:
 *   - Cargar Datos: el dashboard queda igual al MAESTRO (fuente de verdad).
 *   - Usar Respaldo: el dashboard queda con el respaldo SQL (no lee el MAESTRO).
 *   - ACTUALIZAR MAESTRO: envía horario y evaluaciones cambiados (cada pantalla
 *     también tiene su propio botón, que envía solo lo suyo).
 */
export function DashboardDetailPage() {
  const { dashboardId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cargandoDatos, setCargandoDatos] = useState(false);
  const [vistaActual, setVistaActual] = useState('horarios'); // 'horarios' | 'evaluaciones'
  const [vistasAbiertas, setVistasAbiertas] = useState(new Set(['horarios']));
  const [recargarKey, setRecargarKey] = useState(0);
  // Cambios del dashboard aún no enviados al MAESTRO
  const [pendientes, setPendientes] = useState(null);
  const usuario = user?.nombre || user?.mail || '';

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      const found = await dashboardService.getDashboard(parseInt(dashboardId));
      if (!found) {
        setError('Dashboard no encontrado');
        return;
      }
      setDashboard(found);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [dashboardId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const cargarPendientes = useCallback(async () => {
    try {
      setPendientes(await maestroService.pendientes(dashboardId));
    } catch (err) {
      console.warn('No se pudieron consultar los cambios pendientes:', err.message);
      setPendientes(null);
    }
  }, [dashboardId]);

  // Al cargar, cada 15 s y cada vez que una pantalla guarda o envía
  useEffect(() => {
    if (!dashboardId) return undefined;
    cargarPendientes();
    const t = setInterval(cargarPendientes, 15000);
    return () => clearInterval(t);
  }, [dashboardId, cargarPendientes]);

  const esPeriodoActual = dashboard?.periodo_actual !== false;
  const totalPendientes = pendientes ? (pendientes.horas || 0) + (pendientes.pruebas || 0) : 0;

  const abrirVista = (v) => {
    setVistaActual(v);
    setVistasAbiertas((s) => (s.has(v) ? s : new Set([...s, v])));
  };

  // Después de Cargar Datos / Usar Respaldo / ACTUALIZAR: las pantallas se releen
  const recargarPantallas = async () => {
    setRecargarKey((k) => k + 1);
    await cargarPendientes();
  };

  const resumenCarga = (respuesta, titulo) => {
    const resumen = respuesta.resumen || {};
    const advertencias = Array.isArray(resumen.advertencias) ? resumen.advertencias : [];
    if (advertencias.length > 0) console.warn(`Advertencias (${titulo}):`, advertencias);
    let mensaje = titulo;
    mensaje += `\nHoras en el dashboard: ${resumen.horasRestauradas ?? 0}`;
    mensaje += `\nEvaluaciones en el dashboard: ${resumen.pruebasRestauradas ?? 0}`;
    if (resumen.respaldo?.inicializado) {
      mensaje += `\nRespaldo SQL del período creado (${resumen.respaldo.celdasHoras} celdas de horario, ${resumen.respaldo.celdasPruebas} de evaluaciones).`;
    }
    if (advertencias.length > 0) mensaje += `\nAdvertencias: ${advertencias.length} (revisa la consola)`;
    alert(mensaje);
  };

  // CARGAR DATOS: el MAESTRO es la fuente de verdad. El dashboard queda con
  // los horarios y evaluaciones que tiene el MAESTRO en este momento.
  const handleCargarDatos = async () => {
    const sinEnviar = totalPendientes;
    const aviso = sinEnviar > 0
      ? `Hay ${sinEnviar} celda(s) con cambios sin enviar al MAESTRO.\n\nCargar Datos reemplaza el horario y las evaluaciones del dashboard por lo que tiene el MAESTRO, y esos cambios se perderán.\n\n¿Continuar?`
      : 'Cargar Datos reemplaza el horario y las evaluaciones del dashboard por lo que tiene el MAESTRO.\n\n¿Continuar?';
    if (!window.confirm(aviso)) return;
    try {
      setCargandoDatos(true);
      setError('');
      const respuesta = await sheetsService.loadMaestros(dashboardId, usuario);
      await recargarPantallas();
      resumenCarga(respuesta, 'Datos cargados desde el MAESTRO');
    } catch (err) {
      console.error('Error cargando datos:', err);
      alert(`Error: ${err.message}`);
    } finally {
      setCargandoDatos(false);
    }
  };

  // USAR RESPALDO: trae el respaldo guardado en la base SQL (lo último que la
  // web dejó escrito en el MAESTRO). No lee el MAESTRO.
  const handleUsarRespaldo = async () => {
    try {
      const info = await sheetsService.infoRespaldo(dashboardId);
      if (info.vacio) {
        alert(`No hay respaldo guardado para el período ${dashboard?.periodo}.\n\nEl respaldo se crea con la primera "Cargar Datos" del período y se actualiza con cada ACTUALIZAR MAESTRO.`);
        return;
      }
      const cuando = info.ultimaActualizacion
        ? `\nÚltima actualización: ${info.ultimaActualizacion}${info.ultimoUsuario ? ` (${info.ultimoUsuario})` : ''}`
        : '';
      const ok = window.confirm(
        `Usar Respaldo reemplaza el horario y las evaluaciones del dashboard por el respaldo guardado en la base de datos (no lee el MAESTRO).\n\n`
        + `Respaldo del período ${info.periodo}: ${info.celdasHoras} celdas de horario y ${info.celdasPruebas} de evaluaciones.${cuando}\n\n`
        + 'Si el respaldo difiere del MAESTRO, esas celdas quedarán como cambios sin enviar y podrás reponerlas con ACTUALIZAR MAESTRO.\n\n¿Continuar?'
      );
      if (!ok) return;
      setCargandoDatos(true);
      setError('');
      const respuesta = await sheetsService.usarRespaldo(dashboardId);
      await recargarPantallas();
      resumenCarga(respuesta, 'Respaldo aplicado desde la base de datos');
    } catch (err) {
      console.error('Error usando respaldo:', err);
      alert(`Error: ${err.message}`);
    } finally {
      setCargandoDatos(false);
    }
  };

  /**
   * ACTUALIZAR MAESTRO: envía horario y evaluaciones que cambiaron en el
   * dashboard. Las copia a los no mandantes de la LC y las anota en LOG
   * CAMBIOS. Si alguien editó esas celdas en el MAESTRO, pregunta antes.
   */
  const handleActualizarMaestro = async (forzar = false) => {
    try {
      setCargandoDatos(true);
      setError('');
      const { status, data } = await maestroService.actualizar(dashboardId, { forzar, usuario });

      if (status === 409) {
        const parte = data.parte === 'pruebas' ? 'evaluaciones' : 'horario';
        let pregunta;
        if (data.sinSincronizar) {
          pregunta = `Este dashboard nunca se sincronizó con el MAESTRO ("Cargar Datos").\n\n`
            + `Se escribirán en el MAESTRO ${data.celdas} celda(s) de ${parte} con lo que tiene el dashboard, `
            + `reemplazando lo que haya en ellas.\n\n¿Continuar?`;
        } else {
          const dias = { 1: 'Lun', 2: 'Mar', 3: 'Mié', 4: 'Jue', 5: 'Vie' };
          const lista = (data.conflictos || []).slice(0, 15)
            .map(c => `• ${c.codigo}-${c.seccion} ${c.date || dias[c.dia] || ''}: ahora dice "${c.actual || '(vacío)'}"`).join('\n');
          const mas = (data.conflictos || []).length > 15 ? `\n… y ${data.conflictos.length - 15} más` : '';
          pregunta = `Estas celdas de ${parte} cambiaron en el MAESTRO desde la última sincronización (alguien más las editó):\n\n`
            + `${lista}${mas}\n\n¿Reemplazarlas con lo que tiene el dashboard?\n\nCancelar = no se envía nada.`;
        }
        if (window.confirm(pregunta)) {
          setCargandoDatos(false);
          return handleActualizarMaestro(true);
        }
        return;
      }

      const partes = [];
      const resumir = (r, nombre) => {
        if (!r || r.sinCambios) return;
        let t = `${nombre}: ${r.celdas} celda(s)`;
        if (r.replicadas) t += `, ${r.replicadas} copiada(s) a no mandantes (LC)`;
        if (r.log) t += `. LOG CAMBIOS: ${r.log.filas} cambio(s), envío ${r.log.envio}`;
        if (r.logError) t += `. No se pudo escribir en LOG CAMBIOS: ${r.logError}`;
        partes.push(t);
      };
      resumir(data.horas, 'Horario');
      resumir(data.pruebas, 'Evaluaciones');
      const advertencias = [...(data.horas?.advertencias || []), ...(data.pruebas?.advertencias || [])];
      let mensaje = partes.length ? `✓ MAESTRO actualizado.\n${partes.join('\n')}` : 'No hay cambios para enviar: el dashboard coincide con el MAESTRO.';
      if (advertencias.length) mensaje += `\n\nNo se enviaron (revisa la consola): ${advertencias.length}`;
      if (advertencias.length) console.warn('Advertencias ACTUALIZAR MAESTRO:', advertencias);
      if (partes.length) await recargarPantallas();
      alert(mensaje);
    } catch (err) {
      console.error('Error al actualizar el MAESTRO:', err);
      alert(`No se pudo actualizar el MAESTRO: ${err.message}\nLos cambios siguen en el dashboard; puedes reintentar.`);
    } finally {
      setCargandoDatos(false);
    }
  };

  if (loading) {
    return <div className="loading">Cargando dashboard...</div>;
  }

  if (error) {
    return (
      <div className="dashboard-detail-container">
        <div className="error-message">{error}</div>
        <button onClick={() => navigate('/dashboards')}>Volver a dashboards</button>
      </div>
    );
  }

  return (
    <div className="dashboard-detail-container dashboard-plan-b">
      <header className="dashboard-detail-header compacto">
        <div className="dd-titulo">
          <button className="back-btn" onClick={() => navigate('/dashboards')}>← Volver</button>
          <h1>{dashboard?.nombre}</h1>
          {dashboard?.periodo && (
            <span className="dd-periodo" style={{ color: esPeriodoActual ? '#2e7d32' : '#b26500' }}>
              Período <strong>{dashboard.periodo}</strong>
              {dashboard.periodo_nombre && dashboard.periodo_nombre !== dashboard.periodo && ` · ${dashboard.periodo_nombre}`}
              {!esPeriodoActual && ` — ${dashboard.periodo_motivo || 'solo lectura'}`}
            </span>
          )}
          {dashboard?.fecha_inicio && dashboard?.fecha_fin && (
            <span className="dd-rango">
              {parseFechaLocal(dashboard.fecha_inicio)?.toLocaleDateString()} – {parseFechaLocal(dashboard.fecha_fin)?.toLocaleDateString()}
            </span>
          )}
        </div>

        <div className="dashboard-controls">
          <div className="view-toggle">
            <button className={`toggle-btn ${vistaActual === 'horarios' ? 'active' : ''}`} onClick={() => abrirVista('horarios')}>
              📅 Horarios
            </button>
            <button className={`toggle-btn ${vistaActual === 'evaluaciones' ? 'active' : ''}`} onClick={() => abrirVista('evaluaciones')}>
              📆 Evaluaciones
            </button>
          </div>
          <button
            className="load-data-btn"
            onClick={handleCargarDatos}
            disabled={cargandoDatos || !esPeriodoActual}
            title={!esPeriodoActual ? dashboard?.periodo_motivo : 'Carga cursos, horarios y evaluaciones desde el MAESTRO'}
          >
            {cargandoDatos ? 'Procesando...' : 'Cargar Datos'}
          </button>
          <button
            className="use-backup-btn"
            onClick={handleUsarRespaldo}
            disabled={cargandoDatos || dashboard?.periodo_estado === 'cerrado'}
            title={dashboard?.periodo_estado === 'cerrado'
              ? dashboard?.periodo_motivo
              : 'Trae el respaldo guardado en la base de datos (lo último enviado al MAESTRO). No lee el MAESTRO.'}
          >
            {cargandoDatos ? 'Procesando...' : 'Usar Respaldo'}
          </button>
          <button
            className="send-data-btn actualizar-maestro-btn"
            onClick={() => handleActualizarMaestro(false)}
            disabled={cargandoDatos || !esPeriodoActual}
            title={!esPeriodoActual
              ? dashboard?.periodo_motivo
              : 'Envía al MAESTRO el horario y las evaluaciones que cambiaron en este dashboard'}
          >
            {cargandoDatos ? 'Procesando...' : '⬆ ACTUALIZAR MAESTRO (todo)'}
          </button>
          {pendientes && (
            <span
              className={`maestro-pendientes ${totalPendientes ? 'hay' : ''}`}
              title={pendientes.sincronizado ? '' : 'Este dashboard aún no se sincroniza con el MAESTRO: usa "Cargar Datos" para partir desde el horario actual del MAESTRO.'}
            >
              {totalPendientes
                ? `✎ ${totalPendientes} celda(s) sin enviar (${pendientes.horas || 0} de horario, ${pendientes.pruebas || 0} de evaluaciones)`
                : '✓ MAESTRO al día'}
              {!pendientes.sincronizado && ' · sin sincronizar'}
            </span>
          )}
        </div>
      </header>

      <div className="pantallas-plan-b">
        {vistasAbiertas.has('horarios') && (
          <PantallaPlanB
            html={htmlHorarios}
            titulo="Programación de horarios"
            dashboardId={dashboardId}
            usuario={usuario}
            soloLectura={dashboard?.periodo_estado === 'cerrado'}
            recargarKey={recargarKey}
            onGuardado={cargarPendientes}
            onMaestro={cargarPendientes}
            visible={vistaActual === 'horarios'}
          />
        )}
        {vistasAbiertas.has('evaluaciones') && (
          <PantallaPlanB
            html={htmlEvaluaciones}
            titulo="Calendario de evaluaciones"
            dashboardId={dashboardId}
            usuario={usuario}
            soloLectura={dashboard?.periodo_estado === 'cerrado'}
            recargarKey={recargarKey}
            onGuardado={cargarPendientes}
            onMaestro={cargarPendientes}
            visible={vistaActual === 'evaluaciones'}
          />
        )}
      </div>
    </div>
  );
}
