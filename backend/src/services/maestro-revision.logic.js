import * as A from './maestro-avisos.generado.js';
import { claveCurso, limpiarBloques } from './maestro-sync.logic.js';

/*
 * Revisión de avisos y "Resumen por curso" (lógica pura, sin base de datos).
 *
 * Usa las mismas reglas del plan B (maestro-avisos.generado.js, copia exacta de
 * MAESTRO-DRIVE/respaldo-web/horarios/ProgramacionHorarios.html) sobre:
 *   - los datos del MAESTRO (acción web.horarios.datos: cursos, cohortes por
 *     plan, disponibilidad, salas, JORNADA, avisos aceptados), y
 *   - el horario que tiene el dashboard en ese momento.
 * Así las claves y huellas de cada aviso son las mismas que en el plan B y las
 * dos webs comparten la hoja AVISOS ACEPTADOS.
 */

const DIAS = [1, 2, 3, 4, 5];

function vacio() {
  return { CLAS: [], AYUD: [], LABT: [] };
}

/**
 * Arma el estado de análisis.
 * celdasDashboard: Map "COD|SEC|dia" → { CLAS, AYUD, LABT } (celdasHorasDesdeRegistros),
 *   o null para analizar el horario del MAESTRO tal cual.
 */
export function construirEstado(datos, celdasDashboard = null) {
  const courses = new Map();
  const original = new Map();
  (datos?.courses || []).forEach((c0) => {
    const c = A.clonar(c0);
    original.set(c.id, A.clonar(c0.sched || {}));
    if (celdasDashboard) {
      const k = claveCurso(c.codigo, c.seccion);
      c.sched = {};
      DIAS.forEach((d) => {
        const v = celdasDashboard.get(`${k}|${d}`);
        c.sched[d] = v ? limpiarBloques(v) : vacio();
      });
    }
    DIAS.forEach((d) => { if (!c.sched[d]) c.sched[d] = vacio(); });
    c.issues = c.issues || [];
    courses.set(c.id, c);
  });

  const S = {
    data: datos,
    courses,
    original,
    revisiones: new Map((Array.isArray(datos?.revisiones) ? datos.revisiones : []).map((r) => [`${r.curso}¦${r.clave}`, r])),
    jornada: new Set((datos?.jornadaRuts || []).concat((datos?.courses || []).filter((c) => c.jornada && c.prof1?.rut).map((c) => c.prof1.rut))),
    cacheAvisos: new Map(),
    analisis: new Map(),
    placed: [],
    porSlot: {},
  };
  A.fijarEstado(S);
  A.analizar();
  return S;
}

/** ¿El horario del curso en el dashboard es distinto del que tiene el MAESTRO? */
function modificado(S, c) {
  const o = S.original.get(c.id) || {};
  return DIAS.some((d) => A.firmaDia(c.sched[d]) !== A.firmaDia(o[d]));
}

/** "Lun CLAS 10:30-12:20, AYUD 14:30-15:20" por día. */
function horarioTexto(c) {
  return DIAS.map((d) => {
    const partes = [];
    A.TIPOS.forEach((t) => {
      const bl = [...((c.sched[d] || {})[t] || [])].sort((a, b) => a - b);
      let i0 = null;
      let prev = null;
      bl.concat([null]).forEach((b) => {
        if (b !== null && prev !== null && b === prev + 1) { prev = b; return; }
        if (i0 !== null) partes.push({ s: i0, t: `${A.TIPO_CORTO[t]} ${A.bloque(i0).inicio}-${A.bloque(prev).fin}` });
        i0 = b;
        prev = b;
      });
    });
    partes.sort((x, y) => x.s - y.s);
    return partes.length ? { dia: A.DIAS_CORTO[d], texto: partes.map((x) => x.t).join(', ') } : null;
  }).filter(Boolean);
}

/** Un curso para la vista Resumen (sin ids internos ni casillas). */
function resumenCurso(S, c) {
  const e = A.estadoCurso(c);
  const avisos = e.avisos.map((a) => {
    const r = A.registroAviso(c, a);
    return {
      clave: a.clave,
      nivel: a.nivel,
      error: a.error,
      icono: a.icono,
      msg: a.msg,
      donde: a.donde,
      texto: A.textoAviso(a),
      huella: A.huellaAviso(a),
      aceptado: a.acep,
      registro: a.acep && r ? { fecha: r.fecha || '', usuario: r.usuario || '' } : null,
    };
  });
  const conteo = {};
  A.TIPOS.forEach((t) => { conteo[t] = { usados: A.usados(c, t), requeridos: c.req?.[t] || 0 }; });
  const regs = avisos.filter((a) => a.registro).map((a) => a.registro).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
  return {
    curso: A.claveRev(c),
    codigo: c.codigo,
    seccion: c.seccion,
    titulo: c.titulo || '',
    area: c.area || '',
    profesores: [c.prof1?.nombre, c.prof2?.nombre].filter(Boolean),
    cohortes: (c.cohorts || []).map(A.cohortLabel),
    grupos: [...A.gruposCurso(c)],
    especialidades: [...new Set((c.cohorts || []).map((x) => x.major))],
    semestres: [...new Set((c.cohorts || []).map((x) => x.num))].sort((a, b) => a - b),
    horario: horarioTexto(c),
    conteo,
    distribucion: { estado: e.dist.estado, texto: e.dist.texto, nota: e.dist.nota, aceptada: e.dist.estado === 'mal' && avisos.some((a) => a.clave === 'DIST' && a.aceptado) },
    faltantes: e.err,
    observaciones: e.av,
    avisos,
    pendientes: avisos.filter((a) => !a.aceptado).length,
    aceptados: avisos.filter((a) => a.aceptado).length,
    todoAceptado: e.acep,
    ultimaAceptacion: regs[0] || null,
    hayError: e.hayError,
    modificado: modificado(S, c),
  };
}

/**
 * Resultado completo de la revisión:
 *   { cursos, kpis, igualAlMaestro, vencidas }
 * vencidas: aceptaciones guardadas cuyo aviso ya no existe o cuyas casillas
 * cambiaron. Igual que el plan B, solo se informan cuando el dashboard es igual
 * al MAESTRO (así un cambio de prueba que no se ha enviado no las borra).
 */
export function revisar(datos, celdasDashboard) {
  const S = construirEstado(datos, celdasDashboard);
  const lista = [...S.courses.values()]
    .sort((a, b) => a.codigo.localeCompare(b.codigo) || String(a.seccion).localeCompare(String(b.seccion), undefined, { numeric: true }));
  const cursos = lista.map((c) => resumenCurso(S, c));
  const igualAlMaestro = !lista.some((c) => modificado(S, c));

  const vencidas = [];
  if (igualAlMaestro) {
    const porCurso = new Map(lista.map((c) => [A.claveRev(c), c]));
    S.revisiones.forEach((r) => {
      const c = porCurso.get(r.curso);
      if (!c) return;
      const av = A.avisosCurso(c).find((x) => x.clave === r.clave);
      if (!av || r.huella !== A.huellaAviso(av)) vencidas.push({ curso: r.curso, clave: r.clave });
    });
  }

  const kpis = {
    secciones: cursos.length,
    ok: cursos.filter((c) => !c.hayError).length,
    conError: cursos.filter((c) => c.hayError).length,
    conAvisosAceptados: cursos.filter((c) => c.todoAceptado).length,
    modificados: cursos.filter((c) => c.modificado).length,
  };
  return { cursos, kpis, igualAlMaestro, vencidas };
}

/**
 * Lista para web.avisos.aceptar con los avisos NO aceptados de un curso
 * ("COD|SEC"), con la huella calculada sobre el horario del dashboard.
 */
export function avisosPorAceptar(datos, celdasDashboard, curso) {
  const S = construirEstado(datos, celdasDashboard);
  const c = [...S.courses.values()].find((x) => A.claveRev(x) === curso);
  if (!c) return null;
  return A.avisosCurso(c)
    .filter((av) => !A.avisoAceptado(c, av))
    .map((av) => ({ curso: A.claveRev(c), codigo: c.codigo, seccion: c.seccion, clave: av.clave, huella: A.huellaAviso(av), texto: A.textoAviso(av) }));
}

/** Aceptaciones guardadas de un curso, para web.avisos.quitar. */
export function aceptacionesDeCurso(datos, curso) {
  return (Array.isArray(datos?.revisiones) ? datos.revisiones : [])
    .filter((r) => r.curso === curso)
    .map((r) => ({ curso: r.curso, clave: r.clave }));
}
