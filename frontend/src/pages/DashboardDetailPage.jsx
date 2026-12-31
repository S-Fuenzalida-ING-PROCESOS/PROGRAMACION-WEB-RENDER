import { useParams, useNavigate } from 'react-router-dom';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { 
  dashboardService, 
  sheetsService, 
  pruebasProgramablesService,
  pruebasRegistradasService,
  maestroService
} from '../services/api';
import { TimeTable } from '../components/TimeTable';
import { CalendarView } from '../components/CalendarView';
import { ResumenCursos } from '../components/ResumenCursos';
import { filtrarHorario, parseFechaLocal } from '../utils/filtros';
import '../styles/DashboardDetail.css';

export function DashboardDetailPage() {
  const { dashboardId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [horasRegistradas, setHorasRegistradas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cargandoDatos, setCargandoDatos] = useState(false);
  const [horariosProgramables, setHorariosProgramables] = useState([]);
  const [mostrarHorarios, setMostrarHorarios] = useState(false);
  const [expandirTabla, setExpandirTabla] = useState(false);
  const [vistaActual, setVistaActual] = useState('horarios'); // 'horarios', 'calendario' o 'resumen'
  const [pruebasProgramables, setPruebasProgramables] = useState([]);
  const [pruebasRegistradas, setPruebasRegistradas] = useState([]);
  const [feriados, setFeriados] = useState([]);
  
  // Estados para filtros
  const [filtroEspecialidad, setFiltroEspecialidad] = useState('TODOS'); // ICI, IOC, ICE, ICC, ICA, ICQ, TODOS
  const [filtroSemestre, setFiltroSemestre] = useState([]); // [] = todos, [1,2,3] = filtrados
  const [refreshKey, setRefreshKey] = useState(0);
  // Cambios del dashboard aún no enviados al MAESTRO
  const [pendientes, setPendientes] = useState(null);

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      const found = await dashboardService.getDashboard(parseInt(dashboardId));
      
      if (!found) {
        setError('Dashboard no encontrado');
        return;
      }
      
      setDashboard(found);
      let feriadosList = found.feriados || [];
      if (typeof feriadosList === 'string') {
        try { feriadosList = JSON.parse(feriadosList); } catch { feriadosList = []; }
      }
      setFeriados(feriadosList);
      setHorasRegistradas([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [dashboardId]);

  useEffect(() => {
    loadDashboard();
  }, [dashboardId, loadDashboard]);

  // Cargar el catálogo de programables al abrir el dashboard, para que los
  // sidebars y el calendario funcionen sin exigir "Cargar Datos".
  useEffect(() => {
    if (!dashboard?.periodo) return;
    let cancelado = false;

    const cargarCatalogos = async () => {
      try {
        const [respuesta, respuestaPruebas] = await Promise.all([
          sheetsService.getHorariosProgramables(dashboard.periodo),
          pruebasProgramablesService.obtenerPruebasProgramables(dashboard.periodo)
        ]);
        if (cancelado) return;
        setHorariosProgramables(respuesta.horarios || []);
        setPruebasProgramables(respuestaPruebas.pruebas || []);
      } catch (err) {
        console.error('Error cargando catálogos:', err);
      }
    };

    cargarCatalogos();
    return () => { cancelado = true; };
  }, [dashboard?.periodo]);

  const esPeriodoActual = dashboard?.periodo_actual !== false;

  // Resultado de Cargar Datos / Usar Respaldo: catálogos, grilla y resumen
  const aplicarResultadoCarga = async (respuesta, titulo) => {
    setHorariosProgramables(respuesta.horarios || []);
    setPruebasProgramables(respuesta.pruebas || []);
    setMostrarHorarios(true);

    // Forzar recarga de horas registradas (con conflictos) en la grilla
    setRefreshKey(prev => prev + 1);
    await cargarPruebasRegistradas();
    await cargarPendientes();

    const resumen = respuesta.resumen || {};
    const advertencias = Array.isArray(resumen.advertencias) ? resumen.advertencias : [];
    if (advertencias.length > 0) {
      console.warn(`Advertencias (${titulo}):`, advertencias);
    }

    let mensaje = titulo;
    mensaje += `\nHoras en el dashboard: ${resumen.horasRestauradas ?? 0}`;
    mensaje += `\nPruebas en el dashboard: ${resumen.pruebasRestauradas ?? 0}`;
    mensaje += `\nConflictos horas: ${resumen.conflictosHoras ?? 0}`;
    mensaje += `\nConflictos pruebas: ${resumen.conflictosPruebas ?? 0}`;
    if (resumen.respaldo?.inicializado) {
      mensaje += `\nRespaldo SQL del período creado (${resumen.respaldo.celdasHoras} celdas de horario, ${resumen.respaldo.celdasPruebas} de evaluaciones).`;
    }
    if (advertencias.length > 0) {
      mensaje += `\nAdvertencias: ${advertencias.length} (revisa la consola)`;
    }
    alert(mensaje);
  };

  // CARGAR DATOS: el MAESTRO es la fuente de verdad. El dashboard queda con
  // los horarios y evaluaciones que tiene el MAESTRO en este momento.
  const handleCargarDatos = async () => {
    const sinEnviar = (pendientes?.horas || 0) + (pendientes?.pruebas || 0);
    const aviso = sinEnviar > 0
      ? `Hay ${sinEnviar} celda(s) con cambios sin enviar al MAESTRO.\n\nCargar Datos reemplaza el horario y las evaluaciones del dashboard por lo que tiene el MAESTRO, y esos cambios se perderán.\n\n¿Continuar?`
      : 'Cargar Datos reemplaza el horario y las evaluaciones del dashboard por lo que tiene el MAESTRO.\n\n¿Continuar?';
    if (!window.confirm(aviso)) return;

    try {
      setCargandoDatos(true);
      setError('');
      const respuesta = await sheetsService.loadMaestros(dashboardId, user?.nombre || user?.mail || '');
      await aplicarResultadoCarga(respuesta, 'Datos cargados desde el MAESTRO');
    } catch (err) {
      setError(err.message);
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
      await aplicarResultadoCarga(respuesta, 'Respaldo aplicado desde la base de datos');
    } catch (err) {
      setError(err.message);
      console.error('Error usando respaldo:', err);
      alert(`Error: ${err.message}`);
    } finally {
      setCargandoDatos(false);
    }
  };

  const cargarPruebasRegistradas = useCallback(async () => {
    try {
      const { pruebasRegistradas: prs } = await pruebasRegistradasService.obtenerPorDashboard(dashboardId);
      setPruebasRegistradas(prs || []);
    } catch (err) {
      console.error('Error cargando pruebas registradas:', err);
    }
  }, [dashboardId]);
  
  useEffect(() => {
    if (dashboardId) {
      cargarPruebasRegistradas();
    }
  }, [dashboardId, cargarPruebasRegistradas]);

  const filtrarHorarioLocal = (horario) => {
    return filtrarHorario(horario, filtroEspecialidad, filtroSemestre);
  };

  const cargarPendientes = useCallback(async () => {
    try {
      setPendientes(await maestroService.pendientes(dashboardId));
    } catch (err) {
      console.warn('No se pudieron consultar los cambios pendientes:', err.message);
      setPendientes(null);
    }
  }, [dashboardId]);

  // Se actualiza al cargar, tras cada recarga de la grilla y cada 15 s
  // (los movimientos se guardan en el dashboard desde la grilla y el calendario).
  useEffect(() => {
    if (!dashboardId) return undefined;
    cargarPendientes();
    const t = setInterval(cargarPendientes, 15000);
    return () => clearInterval(t);
  }, [dashboardId, refreshKey, pruebasRegistradas, cargarPendientes]);

  const totalPendientes = pendientes ? (pendientes.horas || 0) + (pendientes.pruebas || 0) : 0;

  /**
   * ACTUALIZAR MAESTRO: envía solo las celdas (curso y día, o curso y fecha) que
   * cambiaron en el dashboard. Las copia a los no mandantes de la LC y las anota
   * en la hoja LOG CAMBIOS. Si alguien editó esas celdas en el MAESTRO, pregunta
   * antes de sobrescribir.
   */
  const handleActualizarMaestro = async (forzar = false) => {
    try {
      setCargandoDatos(true);
      setError('');
      const usuario = user?.nombre || user?.mail || '';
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
      alert(mensaje);
      await cargarPendientes();
    } catch (err) {
      setError(err.message);
      console.error('Error al actualizar el MAESTRO:', err);
      alert(`No se pudo actualizar el MAESTRO: ${err.message}\nLos cambios siguen en el dashboard; puedes reintentar.`);
    } finally {
      setCargandoDatos(false);
    }
  };

  const handleActualizarCalendario = async () => {
    try {
      setCargandoDatos(true);
      setError('');
      
      // Actualizar el calendario de pruebas basado en horas registradas
      const respuesta = await pruebasProgramablesService.actualizarCalendario(dashboardId);
      
      // Actualizar las pruebas programables en el estado
      setPruebasProgramables(respuesta.pruebas || []);
      
      // Si se eliminaron pruebas registradas con bloques obsoletos, recargar
      const eliminadas = respuesta.eliminadas || [];
      if (eliminadas.length > 0) {
        await cargarPruebasRegistradas();
      }
      
      // Construir mensaje del popup
      let msg = respuesta.mensaje;
      if (eliminadas.length > 0) {
        msg += `\n\nSe eliminaron ${eliminadas.length} prueba(s) registrada(s) cuyo bloque ya no existe:`;
        eliminadas.forEach(e => {
          const fechaStr = parseFechaLocal(e.fecha)?.toLocaleDateString() || e.fecha;
          msg += `\n  • ${e.codigo}-${e.seccion} ${e.tipo_prueba} (${e.hora_inicio}-${e.hora_fin}) del ${fechaStr}`;
        });
      }
      
      console.log('Calendario actualizado:', respuesta);
      alert(msg);
    } catch (err) {
      setError(err.message);
      console.error('Error al actualizar calendario:', err);
      alert(`Error: ${err.message}`);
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
    <div className="dashboard-detail-container">
      <header className="dashboard-detail-header">
        <div>
          <button className="back-btn" onClick={() => navigate('/dashboards')}>
            ← Volver
          </button>
          <h1>{dashboard?.nombre}</h1>
          <p>Creado: {new Date(dashboard?.created_at).toLocaleDateString()}</p>
          {dashboard?.fecha_inicio && dashboard?.fecha_fin && (
            <p className="date-range">Rango: {parseFechaLocal(dashboard.fecha_inicio)?.toLocaleDateString()} - {parseFechaLocal(dashboard.fecha_fin)?.toLocaleDateString()}</p>
          )}
          {dashboard?.periodo && (
            <p style={{ margin: '4px 0', color: esPeriodoActual ? '#2e7d32' : '#b26500' }}>
              Período: <strong>{dashboard.periodo}</strong>
              {dashboard.periodo_nombre && dashboard.periodo_nombre !== dashboard.periodo && ` · ${dashboard.periodo_nombre}`}
              {!esPeriodoActual && ` — ${dashboard.periodo_motivo || 'solo lectura'}`}
            </p>
          )}
        </div>
      </header>

      <div className="view-toggle">
        <button
          className={`toggle-btn ${vistaActual === 'horarios' ? 'active' : ''}`}
          onClick={() => setVistaActual('horarios')}
        >
          📅 Horarios
        </button>
        <button
          className={`toggle-btn ${vistaActual === 'calendario' ? 'active' : ''}`}
          onClick={() => setVistaActual('calendario')}
        >
          📆 Calendario
        </button>
        <button
          className={`toggle-btn ${vistaActual === 'resumen' ? 'active' : ''}`}
          onClick={() => setVistaActual('resumen')}
          title="Estado de cada sección, topes y avisos aceptados (compartidos con el MAESTRO)"
        >
          📋 Resumen por curso
        </button>
      </div>

      <div className="dashboard-controls">
        <button 
          className="load-data-btn" 
          onClick={handleCargarDatos}
          disabled={cargandoDatos || !esPeriodoActual}
          title={!esPeriodoActual ? dashboard?.periodo_motivo : 'Carga cursos, horarios y evaluaciones desde el MAESTRO'}
        >
          {cargandoDatos ? 'Cargando datos...' : 'Cargar Datos'}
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
        {horariosProgramables.length > 0 && (
          <>
            <button 
              className="update-calendar-btn" 
              onClick={handleActualizarCalendario}
              disabled={cargandoDatos}
            >
              {cargandoDatos ? 'Procesando...' : 'Actualizar Calendario'}
            </button>
          </>
        )}
        <button
          className="send-data-btn actualizar-maestro-btn"
          onClick={() => handleActualizarMaestro(false)}
          disabled={cargandoDatos || !esPeriodoActual}
          title={!esPeriodoActual
            ? dashboard?.periodo_motivo
            : 'Envía al MAESTRO las celdas de horario y evaluaciones que cambiaron en este dashboard'}
        >
          {cargandoDatos ? 'Procesando...' : '⬆ ACTUALIZAR MAESTRO'}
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

      {mostrarHorarios && horariosProgramables.length > 0 && (
        <div className="horarios-programables-section">
          <div className="horarios-programables-header">
            <h2>Horarios Programables Cargados ({horariosProgramables.length})</h2>
            <button 
              className="toggle-tabla-btn"
              onClick={() => setExpandirTabla(!expandirTabla)}
            >
              {expandirTabla ? '▼ Contraer' : '▶ Expandir'}
            </button>
          </div>
          {expandirTabla && (
            <div className="horarios-tabla">
              <table>
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Sección</th>
                    <th>Tipo</th>
                    <th>Título</th>
                    <th>Horas</th>
                    <th>Especialidades</th>
                    <th>Profesores</th>
                    <th>Creado</th>
                  </tr>
                </thead>
                <tbody>
                  {horariosProgramables.map((horario) => (
                    <tr key={horario.id}>
                      <td className="codigo">{horario.codigo}</td>
                      <td className="seccion">{horario.seccion}</td>
                      <td className="tipo">
                        <span className={`tipo-badge ${horario.tipo_hora.toLowerCase().replace('/', '-')}`}>
                          {horario.tipo_hora}
                        </span>
                      </td>
                      <td className="titulo">{horario.titulo || '-'}</td>
                      <td className="cantidad">{horario.cantidad_horas}</td>
                      <td className="especialidades">
                        {horario.especialidades_semestres
                          ? (() => {
                              const esp = typeof horario.especialidades_semestres === 'string' 
                                ? JSON.parse(horario.especialidades_semestres)
                                : horario.especialidades_semestres;
                              if (typeof esp === 'object' && Array.isArray(esp)) {
                                return esp.map((e) => e.nombre).join(', ');
                              } else if (typeof esp === 'object') {
                                return Object.keys(esp).join(', ');
                              }
                              return '-';
                            })()
                          : '-'}
                      </td>
                      <td className="profesores">
                        {horario.profesor_1_id || horario.profesor_2_id ? (
                          <span className="prof-list">
                            {horario.profesor_1_id && <span className="prof-1">P1</span>}
                            {horario.profesor_2_id && <span className="prof-2">P2</span>}
                          </span>
                        ) : (
                          <span className="sin-profesor">-</span>
                        )}
                      </td>
                      <td className="fecha">
                        {new Date(horario.created_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="dashboard-detail-layout">
        {vistaActual === 'resumen' ? (
          <main className="dashboard-detail-main">
            <ResumenCursos
              dashboardId={parseInt(dashboardId)}
              editable={esPeriodoActual}
              usuario={user?.nombre || user?.mail || ''}
              refreshKey={refreshKey}
            />
          </main>
        ) : vistaActual === 'horarios' ? (
          <main className="dashboard-detail-main">
            <TimeTable 
              dashboardId={parseInt(dashboardId)} 
              horasRegistradas={horasRegistradas} 
              horariosProgramables={horariosProgramables}
              filtroEspecialidad={filtroEspecialidad}
              filtroSemestre={filtroSemestre}
              onFiltroEspecialidadChange={setFiltroEspecialidad}
              onFiltroSemestreChange={setFiltroSemestre}
              filtrarHorario={filtrarHorarioLocal}
              refreshKey={refreshKey}
            />
          </main>
        ) : (
          <main className="dashboard-detail-main">
            <CalendarView
              fechaInicio={dashboard?.fecha_inicio}
              fechaFin={dashboard?.fecha_fin}
              horasRegistradas={horasRegistradas}
              horariosProgramables={horariosProgramables}
              pruebasRegistradas={pruebasRegistradas}
              pruebasProgramables={pruebasProgramables}
              dashboardId={dashboardId}
              onPruebasChanged={cargarPruebasRegistradas}
              filtroEspecialidad={filtroEspecialidad}
              filtroSemestre={filtroSemestre}
              onFiltroEspecialidadChange={setFiltroEspecialidad}
              onFiltroSemestreChange={setFiltroSemestre}
              filtrarPrueba={filtrarHorarioLocal}
              feriados={feriados}
              onToggleFeriado={async (fecha) => {
                try {
                  const updated = await dashboardService.toggleFeriado(dashboardId, fecha);
                  let feriadosList = updated.feriados || [];
                  if (typeof feriadosList === 'string') {
        try { feriadosList = JSON.parse(feriadosList); } catch { feriadosList = []; }
                  }
                  setFeriados(feriadosList);
                } catch (err) {
                  console.error('Error toggling feriado:', err);
                }
              }}
            />
          </main>
        )}
      </div>
    </div>
  );
}
