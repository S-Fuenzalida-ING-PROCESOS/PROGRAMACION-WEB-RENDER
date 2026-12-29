import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { dashboardService, periodosService } from '../services/api';
import { parseFechaLocal } from '../utils/filtros';
import '../styles/Dashboards.css';

export function DashboardsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [dashboards, setDashboards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [newDashboardName, setNewDashboardName] = useState('');
  const [newDashboardStartDate, setNewDashboardStartDate] = useState('');
  const [newDashboardEndDate, setNewDashboardEndDate] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  // Períodos: cada uno tiene sus propios dashboards, cursos y MAESTRO
  const [periodos, setPeriodos] = useState([]);
  const [periodoActual, setPeriodoActual] = useState('');
  const [filtroPeriodo, setFiltroPeriodo] = useState('');
  const [newDashboardPeriodo, setNewDashboardPeriodo] = useState('');
  const [verPeriodos, setVerPeriodos] = useState(false);
  const [nuevoPeriodo, setNuevoPeriodo] = useState({ codigo: '', nombre: '' });
  const [claveAdmin, setClaveAdmin] = useState('');
  const [mensajePeriodos, setMensajePeriodos] = useState('');

  const cargarPeriodos = async () => {
    try {
      const data = await periodosService.listar();
      setPeriodos(data.periodos || []);
      setPeriodoActual(data.actual || '');
      setNewDashboardPeriodo((prev) => prev || data.actual || '');
      setFiltroPeriodo((prev) => prev || data.actual || '');
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    cargarPeriodos();
  }, []);

  useEffect(() => {
    const loadDashboards = async () => {
      try {
        setLoading(true);
        const data = await dashboardService.getDashboards(user.id);
        setDashboards(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    loadDashboards();
  }, [user.id]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newDashboardName.trim()) return;

    try {
      const newDashboard = await dashboardService.createDashboard(
        newDashboardName,
        user.id,
        newDashboardStartDate || null,
        newDashboardEndDate || null,
        newDashboardPeriodo || null
      );
      setDashboards([newDashboard, ...dashboards]);
      setFiltroPeriodo(newDashboard.periodo);
      cargarPeriodos();
      setNewDashboardName('');
      setNewDashboardStartDate('');
      setNewDashboardEndDate('');
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (dashboardId) => {
    if (!window.confirm('¿Estás seguro de que deseas eliminar este dashboard?')) return;

    try {
      await dashboardService.deleteDashboard(dashboardId);
      setDashboards(dashboards.filter(d => d.id !== dashboardId));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleEdit = async (dashboardId) => {
    if (!editName.trim()) return;

    try {
      const dashboardActual = dashboards.find(d => d.id === dashboardId);
      await dashboardService.updateDashboard(
        dashboardId,
        editName,
        dashboardActual?.fecha_inicio || null,
        dashboardActual?.fecha_fin || null
      );
      setDashboards(dashboards.map(d =>
        d.id === dashboardId ? { ...d, nombre: editName } : d
      ));
      setEditingId(null);
      setEditName('');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCrearPeriodo = async (e) => {
    e.preventDefault();
    try {
      const p = await periodosService.crear({ ...nuevoPeriodo, adminPassword: claveAdmin });
      setNuevoPeriodo({ codigo: '', nombre: '' });
      setMensajePeriodos(`Período ${p.codigo} creado.${p.tiene_maestro ? '' : ' Para cargar sus cursos, configura su MAESTRO en Render (MAESTROS_POR_PERIODO).'}`);
      await cargarPeriodos();
      setNewDashboardPeriodo(p.codigo);
    } catch (err) {
      setMensajePeriodos(err.message);
    }
  };

  const handleEstadoPeriodo = async (p) => {
    const estado = p.estado === 'cerrado' ? 'abierto' : 'cerrado';
    const aviso = estado === 'cerrado'
      ? `¿Cerrar el período ${p.codigo}? Sus dashboards quedan de solo lectura.`
      : `¿Reabrir el período ${p.codigo}?`;
    if (!window.confirm(aviso)) return;
    try {
      await periodosService.actualizar(p.codigo, { estado }, claveAdmin);
      setMensajePeriodos(`Período ${p.codigo} ${estado}.`);
      await cargarPeriodos();
      const data = await dashboardService.getDashboards(user.id);
      setDashboards(data);
    } catch (err) {
      setMensajePeriodos(err.message);
    }
  };

  const periodosAbiertos = periodos.filter((p) => p.estado !== 'cerrado');
  const dashboardsVisibles = filtroPeriodo
    ? dashboards.filter((d) => d.periodo === filtroPeriodo)
    : dashboards;
  const contarDashboards = (codigo) => dashboards.filter((d) => d.periodo === codigo).length;

  const startEdit = (dashboard) => {
    setEditingId(dashboard.id);
    setEditName(dashboard.nombre);
  };

  const handleDashboardClick = (dashboardId) => {
    navigate(`/dashboards/${dashboardId}`);
  };

  return (
    <div className="dashboards-container">
      <header className="dashboards-header">
        <div>
          <h1>Mis Dashboards</h1>
          <p>Bienvenido, {user?.nombre}</p>
        </div>
        <button onClick={logout} className="logout-btn">Cerrar Sesión</button>
      </header>

      {error && <div className="error-message">{error}</div>}

      <form onSubmit={handleCreate} className="create-dashboard-form">
        <input
          type="text"
          placeholder="Nombre del nuevo dashboard"
          value={newDashboardName}
          onChange={(e) => setNewDashboardName(e.target.value)}
        />
        <input
          type="date"
          value={newDashboardStartDate}
          onChange={(e) => setNewDashboardStartDate(e.target.value)}
          placeholder="Fecha inicio"
        />
        <input
          type="date"
          value={newDashboardEndDate}
          onChange={(e) => setNewDashboardEndDate(e.target.value)}
          placeholder="Fecha fin"
        />
        <select
          value={newDashboardPeriodo}
          onChange={(e) => setNewDashboardPeriodo(e.target.value)}
          title="Período del dashboard: sus cursos y su MAESTRO"
          className="periodo-select"
        >
          {periodosAbiertos.map((p) => (
            <option key={p.codigo} value={p.codigo}>
              Período {p.nombre && p.nombre !== p.codigo ? `${p.codigo} · ${p.nombre}` : p.codigo}
              {p.codigo === periodoActual ? ' (actual)' : ''}
              {p.tiene_maestro ? '' : ' · sin MAESTRO'}
            </option>
          ))}
        </select>
        <button type="submit">Crear Dashboard</button>
      </form>

      <div className="periodos-bar">
        <span className="periodos-label">Período:</span>
        {periodos.map((p) => (
          <button
            key={p.codigo}
            type="button"
            className={`periodo-tab ${filtroPeriodo === p.codigo ? 'activo' : ''} ${p.estado === 'cerrado' ? 'cerrado' : ''}`}
            onClick={() => setFiltroPeriodo(p.codigo)}
            title={p.motivo || 'Abierto, con MAESTRO configurado'}
          >
            {p.codigo}{p.codigo === periodoActual ? ' ★' : ''}{p.estado === 'cerrado' ? ' 🔒' : ''}
            <span className="periodo-n">{contarDashboards(p.codigo)}</span>
          </button>
        ))}
        <button type="button" className={`periodo-tab ${filtroPeriodo === '' ? 'activo' : ''}`} onClick={() => setFiltroPeriodo('')}>
          Todos <span className="periodo-n">{dashboards.length}</span>
        </button>
        <button type="button" className="periodos-admin-btn" onClick={() => setVerPeriodos((v) => !v)}>
          {verPeriodos ? 'Ocultar períodos' : 'Administrar períodos'}
        </button>
      </div>

      {verPeriodos && (
        <div className="periodos-panel">
          <table>
            <thead>
              <tr><th>Período</th><th>Nombre</th><th>Estado</th><th>MAESTRO</th><th>Dashboards</th><th>Cursos</th><th></th></tr>
            </thead>
            <tbody>
              {periodos.map((p) => (
                <tr key={p.codigo}>
                  <td><strong>{p.codigo}</strong>{p.codigo === periodoActual ? ' ★ actual' : ''}</td>
                  <td>{p.nombre}</td>
                  <td>{p.estado === 'cerrado' ? '🔒 Cerrado' : 'Abierto'}</td>
                  <td>{p.tiene_maestro ? '✔ configurado' : <span className="sin-maestro">sin MAESTRO</span>}</td>
                  <td>{p.dashboards}</td>
                  <td>{p.cursos}</td>
                  <td>
                    <button type="button" onClick={() => handleEstadoPeriodo(p)} disabled={!claveAdmin} title={claveAdmin ? '' : 'Escribe la clave de administrador'}>
                      {p.estado === 'cerrado' ? 'Reabrir' : 'Cerrar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <form onSubmit={handleCrearPeriodo} className="periodo-form">
            <input
              type="text"
              placeholder="Código (ej. 202720)"
              value={nuevoPeriodo.codigo}
              onChange={(e) => setNuevoPeriodo({ ...nuevoPeriodo, codigo: e.target.value })}
            />
            <input
              type="text"
              placeholder="Nombre (ej. Primer semestre 2027)"
              value={nuevoPeriodo.nombre}
              onChange={(e) => setNuevoPeriodo({ ...nuevoPeriodo, nombre: e.target.value })}
            />
            <input
              type="password"
              placeholder="Clave de administrador"
              value={claveAdmin}
              onChange={(e) => setClaveAdmin(e.target.value)}
              autoComplete="off"
            />
            <button type="submit" disabled={!nuevoPeriodo.codigo.trim() || !claveAdmin}>Crear período</button>
          </form>
          <p className="periodos-ayuda">
            Cada período tiene sus propios dashboards y cursos. El MAESTRO de cada período se configura en Render:
            <code> APPSCRIPT_URL</code> (período actual) y <code>MAESTROS_POR_PERIODO</code> (los demás).
            Un período cerrado queda de solo lectura.
          </p>
          {mensajePeriodos && <div className="periodos-mensaje">{mensajePeriodos}</div>}
        </div>
      )}

      {loading ? (
        <div className="loading">Cargando dashboards...</div>
      ) : dashboardsVisibles.length === 0 ? (
        <div className="empty-state">
          <p>{filtroPeriodo ? `No tienes dashboards del período ${filtroPeriodo}. ¡Crea uno para comenzar!` : 'No tienes dashboards aún. ¡Crea uno para comenzar!'}</p>
        </div>
      ) : (
        <div className="dashboards-grid">
          {dashboardsVisibles.map(dashboard => (
            <div key={dashboard.id} className="dashboard-card">
              {editingId === dashboard.id ? (
                <div className="edit-mode">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    autoFocus
                  />
                  <div className="edit-actions">
                    <button onClick={() => handleEdit(dashboard.id)} className="save-btn">Guardar</button>
                    <button onClick={() => setEditingId(null)} className="cancel-btn">Cancelar</button>
                  </div>
                </div>
              ) : (
                <>
                  <h3 onClick={() => handleDashboardClick(dashboard.id)} className="dashboard-title">
                    {dashboard.nombre}
                  </h3>
                  <p className="dashboard-date">
                    Creado: {new Date(dashboard.created_at).toLocaleDateString()}
                  </p>
                  {dashboard.fecha_inicio && dashboard.fecha_fin && (
                    <p className="dashboard-range">
                      Rango: {parseFechaLocal(dashboard.fecha_inicio)?.toLocaleDateString()} - {parseFechaLocal(dashboard.fecha_fin)?.toLocaleDateString()}
                    </p>
                  )}
                  {dashboard.periodo && (
                    <p
                      className="dashboard-range"
                      style={{ color: dashboard.periodo_actual === false ? '#b26500' : '#2e7d32' }}
                      title={dashboard.periodo_motivo || ''}
                    >
                      Período: {dashboard.periodo}
                      {dashboard.periodo_estado === 'cerrado' ? ' 🔒 cerrado' : dashboard.periodo_actual === false ? ' · solo lectura' : ''}
                    </p>
                  )}
                  <div className="dashboard-actions">
                    <button 
                      onClick={() => handleDashboardClick(dashboard.id)} 
                      className="open-btn"
                    >
                      Abrir
                    </button>
                    <button 
                      onClick={() => startEdit(dashboard)} 
                      className="edit-btn"
                    >
                      Editar
                    </button>
                    <button 
                      onClick={() => handleDelete(dashboard.id)} 
                      className="delete-btn"
                    >
                      Eliminar
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
