export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

// ==================== USUARIOS ====================
export const authService = {
  async register(nombre, mail, password, adminPassword) {
    const res = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, mail, password, adminPassword })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || 'Error en registro');
    }
    return res.json();
  },

  async login(mail, password) {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mail, password })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || 'Error en login');
    }
    return res.json();
  },

  async getUser(userId) {
    const res = await fetch(`${API_URL}/users/${userId}`);
    if (!res.ok) throw new Error('Error obteniendo usuario');
    return res.json();
  }
};

// ==================== SHEETS ====================
export const sheetsService = {
  async getMaestroList() {
    const res = await fetch(`${API_URL}/sheets/master.list`);
    if (!res.ok) throw new Error('Error obteniendo maestros');
    return res.json();
  },

  /** Cargar Datos: el dashboard queda con lo que tiene el MAESTRO (fuente de verdad). */
  async loadMaestros(dashboardId, usuario = '') {
    const res = await fetch(`${API_URL}/sheets/load-maestros`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dashboardId, usuario })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || 'Error cargando maestros');
    }
    return res.json();
  },

  /** Resumen del respaldo SQL del período del dashboard. */
  async infoRespaldo(dashboardId) {
    const res = await fetch(`${API_URL}/sheets/respaldo/${dashboardId}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error leyendo el respaldo');
    return data;
  },

  /** Usar Respaldo: el dashboard queda con el respaldo SQL del período (no lee el MAESTRO). */
  async usarRespaldo(dashboardId) {
    const res = await fetch(`${API_URL}/sheets/usar-respaldo/${dashboardId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || 'Error aplicando respaldo');
    }
    return res.json();
  },

  async getHorariosProgramables(periodo) {
    const query = periodo ? `?periodo=${encodeURIComponent(periodo)}` : '';
    const res = await fetch(`${API_URL}/sheets/horas-programables${query}`);
    if (!res.ok) throw new Error('Error obteniendo horarios programables');
    return res.json();
  },

  async limpiarHorariosProgramables() {
    const res = await fetch(`${API_URL}/sheets/horas-programables`, {
      method: 'DELETE'
    });
    if (!res.ok) throw new Error('Error limpiando horarios');
    return res.json();
  }
};

// ==================== DASHBOARDS ====================
export const dashboardService = {
  async getDashboards(userId) {
    const res = await fetch(`${API_URL}/dashboards?usuario_id=${userId}`);
    if (!res.ok) throw new Error('Error obteniendo dashboards');
    return res.json();
  },

  async getDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/dashboards/${dashboardId}`);
    if (!res.ok) throw new Error('Error obteniendo dashboard');
    return res.json();
  },

  /** periodo: código del período (p. ej. 202710); sin él, el período actual. */
  async createDashboard(nombre, userId, fechaInicio, fechaFin, periodo = null) {
    const res = await fetch(`${API_URL}/dashboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, usuario_id: userId, fecha_inicio: fechaInicio, fecha_fin: fechaFin, periodo })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || 'Error creando dashboard');
    }
    return res.json();
  },

  async deleteDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/dashboards/${dashboardId}`, {
      method: 'DELETE'
    });
    if (!res.ok) throw new Error('Error eliminando dashboard');
    return res.json();
  },

  async updateDashboard(dashboardId, nombre, fechaInicio, fechaFin) {
    const res = await fetch(`${API_URL}/dashboards/${dashboardId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, fecha_inicio: fechaInicio, fecha_fin: fechaFin })
    });
    if (!res.ok) throw new Error('Error actualizando dashboard');
    return res.json();
  },

  async toggleFeriado(dashboardId, fecha) {
    const res = await fetch(`${API_URL}/dashboards/${dashboardId}/feriados`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fecha })
    });
    if (!res.ok) throw new Error('Error toggling feriado');
    return res.json();
  }
};

// ==================== HORAS REGISTRADAS ====================
export const horasRegistradasService = {
  async obtenerPorDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/horas-registradas/${dashboardId}`);
    if (!res.ok) throw new Error('Error obteniendo horas registradas');
    return res.json();
  },

  async crear(horaProgramableId, dashboardId, dia, bloqueIndex, semestreId, horarioEspecifico = null) {
    const body = {
      horaProgramableId,
      dashboardId,
      dia,
      bloqueIndex,
      semestreId
    };
    if (horarioEspecifico) body.horarioEspecifico = horarioEspecifico;
    const res = await fetch(`${API_URL}/horas-registradas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error creando hora registrada');
    }
    return res.json();
  },

  async actualizar(id, dia, bloqueIndex) {
    const res = await fetch(`${API_URL}/horas-registradas/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dia, bloqueIndex })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error actualizando hora registrada');
    }
    return res.json();
  },

  async eliminar(id) {
    const res = await fetch(`${API_URL}/horas-registradas/${id}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error eliminando hora registrada');
    }
    return res.json();
  },

  async limpiarDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/horas-registradas/dashboard/${dashboardId}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error limpiando horas registradas');
    }
    return res.json();
  },

  async obtenerDiccionarioParaGoogleSheets(dashboardId) {
    const res = await fetch(`${API_URL}/horas-registradas/diccionario/${dashboardId}`);
    if (!res.ok) throw new Error('Error obteniendo diccionario');
    return res.json();
  },

  async enviarDiccionarioAGoogleSheets(dashboardId) {
    const res = await fetch(`${API_URL}/horas-registradas/enviar-sheets/${dashboardId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error enviando datos a Google Sheets');
    }
    return res.json();
  }
};

// ==================== PRUEBAS PROGRAMABLES ====================
export const pruebasProgramablesService = {
  async obtenerPruebasProgramables(periodo) {
    const query = periodo ? `?periodo=${encodeURIComponent(periodo)}` : '';
    const res = await fetch(`${API_URL}/sheets/pruebas-programables${query}`);
    if (!res.ok) throw new Error('Error obteniendo pruebas programables');
    return res.json();
  },

  async limpiarPruebasProgramables() {
    const res = await fetch(`${API_URL}/sheets/pruebas-programables`, {
      method: 'DELETE'
    });
    if (!res.ok) throw new Error('Error limpiando pruebas');
    return res.json();
  },

  async actualizarCalendario(dashboardId) {
    const res = await fetch(`${API_URL}/sheets/actualizar-calendario/${dashboardId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error actualizando calendario');
    }
    return res.json();
  }
};

// ==================== PRUEBAS REGISTRADAS ====================
export const pruebasRegistradasService = {
  async obtenerPorDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/pruebas-registradas/${dashboardId}`);
    if (!res.ok) throw new Error('Error obteniendo pruebas registradas');
    return res.json();
  },

  async obtenerPorRangoFechas(dashboardId, fechaInicio, fechaFin) {
    const res = await fetch(`${API_URL}/pruebas-registradas/rango/${dashboardId}?fechaInicio=${fechaInicio}&fechaFin=${fechaFin}`);
    if (!res.ok) throw new Error('Error obteniendo pruebas por rango de fechas');
    return res.json();
  },

  async crear(pruebaProgramableId, dashboardId, fecha, horaInicio = null, horaFin = null) {
    const res = await fetch(`${API_URL}/pruebas-registradas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        pruebaProgramableId, 
        dashboardId, 
        fecha,
        horaInicio,
        horaFin
      })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error creando prueba registrada');
    }
    return res.json();
  },

  async actualizar(id, fecha, horaInicio = null, horaFin = null) {
    const res = await fetch(`${API_URL}/pruebas-registradas/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fecha, horaInicio, horaFin })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error actualizando prueba registrada');
    }
    return res.json();
  },

  async eliminar(id) {
    const res = await fetch(`${API_URL}/pruebas-registradas/${id}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error eliminando prueba registrada');
    }
    return res.json();
  },

  async limpiarDashboard(dashboardId) {
    const res = await fetch(`${API_URL}/pruebas-registradas/dashboard/${dashboardId}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error limpiando pruebas registradas');
    }
    return res.json();
  },

  async enviarPruebasAGoogleSheets(dashboardId) {
    const res = await fetch(`${API_URL}/pruebas-registradas/enviar-sheets/${dashboardId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error enviando pruebas a Google Sheets');
    }
    return res.json();
  }
};

// ==================== SINCRONIZACIÓN CON EL MAESTRO ====================
// Misma lógica que las implementaciones de Apps Script del plan B (acciones web.*).
export const maestroService = {
  /** Celdas con cambios sin enviar: { sincronizado, horas, pruebas, advertencias } */
  async pendientes(dashboardId) {
    const res = await fetch(`${API_URL}/maestro/pendientes/${dashboardId}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error consultando cambios pendientes');
    return data;
  },

  /**
   * ACTUALIZAR MAESTRO. No lanza error en 409: devuelve { status: 409, data }
   * para que la página pida confirmación y reintente con forzar.
   */
  async actualizar(dashboardId, { forzar = false, usuario = '', solo = null } = {}) {
    const res = await fetch(`${API_URL}/maestro/actualizar/${dashboardId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forzar, usuario, solo }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) throw new Error(data.error || 'Error actualizando el MAESTRO');
    return { status: res.status, data };
  },

  /**
   * Resumen por curso con avisos (topes, distribución, JORNADA, horario
   * protegido) y aceptaciones guardadas en el MAESTRO (hoja AVISOS ACEPTADOS).
   */
  async revision(dashboardId) {
    const res = await fetch(`${API_URL}/maestro/revision/${dashboardId}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error leyendo la revisión');
    return data;
  },

  /** Acepta los avisos pendientes de un curso ("COD|SEC"). */
  async aceptarAvisos(dashboardId, curso, usuario = '') {
    const res = await fetch(`${API_URL}/maestro/revision/${dashboardId}/aceptar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ curso, usuario }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo aceptar');
    return data;
  },

  /** Quita las aceptaciones de un curso ("COD|SEC"). */
  async quitarAvisos(dashboardId, curso) {
    const res = await fetch(`${API_URL}/maestro/revision/${dashboardId}/quitar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ curso }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo quitar la aceptación');
    return data;
  },
};

// ==================== PERÍODOS ====================
// Cada período (p. ej. 202710) tiene sus propios dashboards, cursos y MAESTRO.
export const periodosService = {
  /** { actual, periodos: [{ codigo, nombre, estado, editable, motivo, tiene_maestro, dashboards, cursos }] } */
  async listar() {
    const res = await fetch(`${API_URL}/periodos`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error obteniendo períodos');
    return data;
  },

  async crear({ codigo, nombre, fecha_inicio, fecha_fin, adminPassword }) {
    const res = await fetch(`${API_URL}/periodos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo, nombre, fecha_inicio, fecha_fin, adminPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error creando el período');
    return data;
  },

  /** cambios: { nombre, estado: 'abierto'|'cerrado', fecha_inicio, fecha_fin } */
  async actualizar(codigo, cambios, adminPassword) {
    const res = await fetch(`${API_URL}/periodos/${encodeURIComponent(codigo)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...cambios, adminPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error actualizando el período');
    return data;
  },
};

