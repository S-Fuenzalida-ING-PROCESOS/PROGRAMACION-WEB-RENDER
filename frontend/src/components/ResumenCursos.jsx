import { useState, useEffect, useCallback, useMemo } from 'react';
import { maestroService } from '../services/api';

/*
 * Resumen por curso y revisión de avisos (igual que la vista "Resumen" del
 * plan B en Apps Script). Los avisos (topes, distribución, JORNADA, horario
 * protegido) se calculan en el backend con las mismas reglas del plan B sobre
 * el horario de este dashboard, y las aceptaciones se guardan en la hoja
 * AVISOS ACEPTADOS del MAESTRO del período: las dos webs las comparten.
 *
 * Un aviso aceptado sigue aceptado mientras no cambien las casillas
 * involucradas (curso y cursos con que topa, en esos días).
 */

const GRUPOS = [
  { id: 'plan_comun', nombre: 'Plan Común' },
  { id: '5to_6to', nombre: '5to y 6to' },
  { id: '7mo_8vo', nombre: '7mo y 8vo' },
  { id: '9no_10_11', nombre: '9no a 11vo' },
  { id: 'otros', nombre: 'Sin semestre' },
  { id: 'todos', nombre: 'Todos' },
];
const ESPECIALIDADES = ['TODOS', 'PLAN COMÚN', 'ICI', 'IOC', 'ICE', 'ICC', 'ICA', 'ICQ'];
const TIPOS = [['CLAS', 'CLAS'], ['AYUD', 'AYUD'], ['LABT', 'LAB']];

function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function Conteo({ c }) {
  if (!c.requeridos && !c.usados) return <span className="rc-muted">—</span>;
  return <span className={c.usados === c.requeridos ? 'rc-ok' : 'rc-mal'}>{c.usados}/{c.requeridos}</span>;
}

function ListaAvisos({ curso }) {
  const conf = curso.avisos.filter((a) => a.nivel === 'conf' && a.clave !== 'DIST');
  const dist = curso.avisos.filter((a) => a.clave === 'DIST');
  const jor = curso.avisos.filter((a) => a.nivel === 'jor');
  const warn = curso.avisos.filter((a) => a.nivel === 'warn' && a.clave !== 'DISTIDEAL');
  const todos = (l) => l.every((a) => a.aceptado);
  const item = (a) => (
    <li key={a.clave} className={a.aceptado ? 'rc-acep' : ''}>
      <b>{a.msg}</b>{a.donde && <><br /><span>{a.donde}</span></>}
    </li>
  );
  return (
    <>
      {conf.length > 0 && (
        <>
          <div className={`rc-det-tit ${todos(conf) ? '' : 'rc-mal'}`}>⛔ {conf.length} tope(s)/conflicto(s):</div>
          <ul className="rc-det">{conf.map(item)}</ul>
        </>
      )}
      {dist.length > 0 && (
        <div className={todos(dist) ? '' : 'rc-mal'} style={{ fontSize: 11.5, marginTop: 3 }}>
          Distribución incorrecta{todos(dist) ? ' (aceptada)' : ''}
        </div>
      )}
      {jor.length > 0 && (
        <>
          <div className={`rc-det-tit ${todos(jor) ? '' : 'rc-jor'}`}>👤 Alerta JORNADA:</div>
          <ul className="rc-det">{jor.map(item)}</ul>
        </>
      )}
      {warn.length > 0 && (
        <ul className="rc-det rc-warnl">
          {warn.map((a) => <li key={a.clave} className={a.aceptado ? 'rc-acep' : ''}>🔒 {a.msg}: {a.donde}</li>)}
        </ul>
      )}
    </>
  );
}

export function ResumenCursos({ dashboardId, editable, usuario, refreshKey }) {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [grupo, setGrupo] = useState('todos');
  const [especialidad, setEspecialidad] = useState('TODOS');
  const [buscar, setBuscar] = useState('');
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [guardando, setGuardando] = useState(new Set());

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      setDatos(await maestroService.revision(dashboardId));
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, [dashboardId]);

  useEffect(() => { cargar(); }, [cargar, refreshKey]);

  const cursos = useMemo(() => {
    if (!datos) return [];
    const q = normalizar(buscar).split(/\s+/).filter(Boolean);
    return datos.cursos.filter((c) => {
      if (grupo !== 'todos' && !c.grupos.includes(grupo)) return false;
      if (especialidad !== 'TODOS') {
        const esp = especialidad === 'PLAN COMÚN' ? 'PLAN COMÚN' : especialidad;
        if (!c.especialidades.includes(esp) && !c.especialidades.includes('PLAN COMÚN')) return false;
      }
      if (soloPendientes && !c.hayError && !c.pendientes) return false;
      if (q.length) {
        const texto = normalizar([c.codigo, c.seccion, c.titulo, c.area, ...c.profesores].join(' '));
        if (!q.every((w) => texto.includes(w))) return false;
      }
      return true;
    });
  }, [datos, grupo, especialidad, buscar, soloPendientes]);

  const marcarCurso = (curso, cambio) => {
    setDatos((d) => ({
      ...d,
      cursos: d.cursos.map((c) => {
        if (c.curso !== curso) return c;
        const avisos = c.avisos.map(cambio);
        const pendientes = avisos.filter((a) => !a.aceptado).length;
        const regs = avisos.filter((a) => a.registro).map((a) => a.registro).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
        return {
          ...c,
          avisos,
          pendientes,
          aceptados: avisos.length - pendientes,
          todoAceptado: avisos.length > 0 && pendientes === 0,
          ultimaAceptacion: regs[0] || null,
          hayError: c.faltantes.length > 0 || avisos.some((a) => a.error && !a.aceptado),
        };
      }),
    }));
  };

  const conGuardando = async (curso, fn) => {
    setGuardando((s) => new Set(s).add(curso));
    try {
      await fn();
    } catch (err) {
      alert(err.message);
    } finally {
      setGuardando((s) => { const n = new Set(s); n.delete(curso); return n; });
    }
  };

  const aceptar = (c) => conGuardando(c.curso, async () => {
    const r = await maestroService.aceptarAvisos(dashboardId, c.curso, usuario);
    const porClave = new Map((Array.isArray(r.registros) ? r.registros : []).map((x) => [x.clave, x]));
    marcarCurso(c.curso, (a) => (a.aceptado ? a : {
      ...a,
      aceptado: true,
      registro: { fecha: porClave.get(a.clave)?.fecha || 'ahora', usuario: porClave.get(a.clave)?.usuario || usuario },
    }));
  });

  const quitar = (c) => conGuardando(c.curso, async () => {
    await maestroService.quitarAvisos(dashboardId, c.curso);
    marcarCurso(c.curso, (a) => ({ ...a, aceptado: false, registro: null }));
  });

  const kpis = useMemo(() => ({
    secciones: cursos.length,
    ok: cursos.filter((c) => !c.hayError).length,
    mal: cursos.filter((c) => c.hayError).length,
    acep: cursos.filter((c) => c.todoAceptado).length,
  }), [cursos]);

  const celdaRevision = (c) => {
    if (!c.avisos.length) return <span className="rc-muted">—</span>;
    const ocupado = guardando.has(c.curso);
    const meta = c.ultimaAceptacion && (
      <div className="rc-meta">{c.ultimaAceptacion.fecha}{c.ultimaAceptacion.usuario && <><br />{c.ultimaAceptacion.usuario}</>}</div>
    );
    const botonQuitar = c.aceptados > 0 && (
      <button className="rc-mini" disabled={!editable || ocupado} onClick={() => quitar(c)} title="Quitar las aceptaciones de este curso">
        Quitar aceptación
      </button>
    );
    if (!c.pendientes) return <><div className="rc-acep-ok">✔ Aceptado</div>{meta}{botonQuitar}</>;
    const pend = c.avisos.filter((a) => !a.aceptado);
    return (
      <>
        <button
          className="rc-aceptar"
          disabled={!editable || ocupado}
          onClick={() => aceptar(c)}
          title={`Se aceptarán:\n${pend.map((a) => a.texto).join('\n')}\n\nCada aviso queda aceptado mientras no cambien las casillas involucradas.`}
        >
          {ocupado ? 'Guardando…' : `Aceptar${c.aceptados ? ` (${c.pendientes} nuevo${c.pendientes > 1 ? 's' : ''})` : ''}`}
        </button>
        {c.aceptados > 0 && <div className="rc-meta">{c.aceptados} ya aceptado(s)</div>}
        {botonQuitar}
      </>
    );
  };

  if (error) {
    return (
      <div className="rc-contenedor">
        <div className="rc-error">No se pudo leer la revisión: {error}</div>
        <button className="rc-mini" onClick={cargar}>Reintentar</button>
      </div>
    );
  }
  if (!datos) return <div className="rc-contenedor rc-muted">{cargando ? 'Leyendo el MAESTRO y calculando avisos…' : ''}</div>;

  return (
    <div className="rc-contenedor">
      <div className="rc-top">
        <span className="rc-kpi"><b>{kpis.secciones}</b>secciones</span>
        <span className="rc-kpi"><b className="rc-ok">{kpis.ok}</b>completas sin topes</span>
        <span className="rc-kpi"><b className="rc-mal">{kpis.mal}</b>con pendientes o topes</span>
        <span className="rc-kpi"><b className="rc-ok">{kpis.acep}</b>con avisos aceptados</span>
        <span className="rc-fuente">
          {datos.fuente} · leído {datos.leido}
          <button className="rc-mini" onClick={cargar} disabled={cargando}>{cargando ? 'Leyendo…' : '↻ Actualizar'}</button>
        </span>
      </div>

      {!datos.igualAlMaestro && (
        <div className="rc-nota">
          ✎ {datos.kpis.modificados} curso(s) tienen cambios sin enviar al MAESTRO. Los avisos se calculan con el horario de este dashboard;
          las aceptaciones que dejen de valer se limpian del MAESTRO después de ACTUALIZAR MAESTRO.
        </div>
      )}
      {datos.aceptacionesLimpiadas > 0 && (
        <div className="rc-nota">Se quitaron {datos.aceptacionesLimpiadas} aceptación(es) que ya no correspondían (sus casillas cambiaron).</div>
      )}
      {!editable && <div className="rc-nota">Período de solo lectura: no se pueden aceptar ni quitar avisos.</div>}
      {datos.avisosPlanes?.length > 0 && (
        <details className="rc-nota"><summary>Planes de estudio ({datos.avisosPlanes.length} aviso/s)</summary>{datos.avisosPlanes.map((a) => <div key={a}>{a}</div>)}</details>
      )}

      <div className="rc-filtros">
        {GRUPOS.map((g) => (
          <button key={g.id} className={`rc-tab ${grupo === g.id ? 'activo' : ''}`} onClick={() => setGrupo(g.id)}>{g.nombre}</button>
        ))}
        <select value={especialidad} onChange={(e) => setEspecialidad(e.target.value)}>
          {ESPECIALIDADES.map((e) => <option key={e} value={e}>{e === 'TODOS' ? 'Todas las carreras' : e}</option>)}
        </select>
        <input type="search" placeholder="🔍 Código, curso o profesor…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label><input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} /> Solo con pendientes o topes</label>
      </div>

      <div className="rc-tabla">
        <table>
          <thead>
            <tr>
              <th>Curso</th><th>Título / profesor</th><th>Semestre</th><th>Horario actual</th>
              <th>CLAS</th><th>AYUD</th><th>LAB</th><th>Distribución</th><th>Estado</th><th>Revisión</th>
            </tr>
          </thead>
          <tbody>
            {cursos.length === 0 && (
              <tr><td colSpan={10} className="rc-muted" style={{ padding: 20 }}>No hay cursos con estos filtros.</td></tr>
            )}
            {cursos.map((c) => (
              <tr key={c.curso}>
                <td>
                  <b>{c.codigo}-{c.seccion}</b>
                  {c.modificado && <span className="rc-mod" title="Horario distinto del MAESTRO (sin enviar)">✎</span>}
                  <div className="rc-sub">{c.area}</div>
                </td>
                <td>{c.titulo}<div className="rc-sub">{c.profesores.join(' / ')}</div></td>
                <td>{c.cohortes.length ? c.cohortes.map((x) => <span key={x} className="rc-badge">{x}</span>) : '—'}</td>
                <td>{c.horario.length ? c.horario.map((h) => <div key={h.dia}><b>{h.dia}</b> {h.texto}</div>) : <span className="rc-muted">sin horario</span>}</td>
                {TIPOS.map(([t]) => <td key={t} style={{ textAlign: 'center' }}><Conteo c={c.conteo[t]} /></td>)}
                <td className={`rc-dist ${c.distribucion.aceptada ? 'acep' : c.distribucion.estado}`}>
                  {c.distribucion.texto}
                  {c.distribucion.nota && <div className="rc-warn">{c.distribucion.nota}</div>}
                </td>
                <td>
                  {!c.hayError && <span className="rc-ok">{c.todoAceptado ? 'OK · avisos aceptados' : 'OK'}</span>}
                  {c.faltantes.length > 0 && <div className="rc-mal">{c.faltantes.map((f) => <div key={f}>{f}</div>)}</div>}
                  <ListaAvisos curso={c} />
                  {c.observaciones.length > 0 && <div className="rc-issue">{c.observaciones.map((o) => <div key={o}>{o}</div>)}</div>}
                </td>
                <td className="rc-revision">{celdaRevision(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
