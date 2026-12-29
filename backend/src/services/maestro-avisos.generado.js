// ============================================================================
// ARCHIVO GENERADO por backend/scripts/generar-avisos-plan-b.py. NO EDITAR.
// Copia exacta de las reglas de topes y avisos de la implementación de Apps
// Script del plan B (MAESTRO-DRIVE/respaldo-web/horarios/ProgramacionHorarios.html),
// para que la web de Render calcule las mismas claves y huellas de aviso y
// comparta con el plan B la hoja AVISOS ACEPTADOS del MAESTRO.
// Usar desde maestro-revision.logic.js.
// ============================================================================

let S = null;
export function fijarEstado(estado) { S = estado; }

const PROTEGIDOS_GRUPOS = ['plan_comun', '5to_6to', '7mo_8vo'];
const TIPOS = ['CLAS', 'AYUD', 'LABT'];
const TIPO_NOMBRE = { CLAS: 'Clase', AYUD: 'Ayudantía', LABT: 'Lab/Taller' };
const TIPO_CORTO = { CLAS: 'CLAS', AYUD: 'AYUD', LABT: 'LAB' };
const DIAS = [null, 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
const DIAS_CORTO = [null, 'Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
const PC = 'PLAN COMÚN';
function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(); }
function min(h) { const m = String(h || '').match(/^(\d{1,2}):(\d{2})$/); return m ? (+m[1]) * 60 + (+m[2]) : null; }
function hora(m) { return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); }
function bloque(b) { return S.data.bloques[b]; }
function bloqueTxt(b) { const x = bloque(b); return x.inicio + '-' + x.fin; }
function cohortLabel(c) { return (c.major === PC ? 'PC' : c.major) + ' ' + c.token + (c.verPlan && c.planes ? ' (' + planesCorto(c.planes) + ')' : ''); }
/** ['PE2023', 'PE2026'] → "PE23/26" */
function planesCorto(l) { return 'PE' + l.map(p => String(p).slice(-2)).join('/'); }
/** Planes en común (null = todos los planes). Devuelve null, o la lista (vacía si no comparten ninguno). */
function planesComunes(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a.filter(p => b.includes(p));
}
function pk(p) { return p.courseId + '|' + p.dia + '|' + p.type + '|' + p.b; }
function nombreCurso(c) { return c.codigo + '-' + c.seccion; }
function clonar(x) { return JSON.parse(JSON.stringify(x)); }
function firmaDia(s) { return TIPOS.map(t => ((s && s[t]) || []).slice().sort((a, b) => a - b).join(',')).join('|'); }
function gruposCurso(c) {
  const g = new Set();
  c.cohorts.forEach(x => {
    if (x.major === PC || x.num <= 4) g.add('plan_comun');
    if (x.num === 5 || x.num === 6) g.add('5to_6to');
    if (x.num === 7 || x.num === 8) g.add('7mo_8vo');
    if (x.num >= 9 && x.num <= 11) g.add('9no_10_11');
  });
  if (!g.size) g.add('otros');
  return g;
}
function usados(c, type) { let n = 0; for (let d = 1; d <= 5; d++) n += (c.sched[d][type] || []).length; return n; }
function cohorteComun(a, b) {
  for (const x of a.cohorts) for (const y of b.cohorts) {
    if (x.major !== y.major || x.num !== y.num || (x.suf && y.suf && x.suf !== y.suf)) continue;
    // Solo es tope si comparten al menos un plan de estudio
    const pl = planesComunes(x.planes, y.planes);
    if (pl && !pl.length) continue;
    const base = cohortLabel(Object.assign({}, x.suf ? x : y, { verPlan: false }));
    return pl && (x.verPlan || y.verPlan) ? `${base} · ${planesCorto(pl)}` : base;
  }
  return null;
}
function mismaLC(a, b) { return !!a.lc && a.lc === b.lc && a.seccion === b.seccion; }
function claveSala(s) { return norm(s).replace(/\s+/g, ''); }
function salaDe(c, type) {
  const s = c.salas[type];
  if (!s) return '';
  return S.data.salasNoExclusivas.includes(claveSala(s)) ? '' : s;
}
/** Docentes que dictan ese tipo de hora (para topes de profesor). */
function docentes(c, type) {
  const p12 = [c.prof1.rut, c.prof2.rut].filter(Boolean);
  if (type === 'AYUD') return [];
  if (type === 'CLAS') return p12;
  return c.soloLab ? p12 : c.labtRuts;   // LAB/TALLER
}
function interseccion(a, b) {
  const out = {};
  for (let d = 1; d <= 5; d++) {
    const r = [];
    (a[d] || []).forEach(x => (b[d] || []).forEach(y => {
      const s = Math.max(x[0], y[0]), e = Math.min(x[1], y[1]);
      if (e > s) r.push([s, e]);
    }));
    out[d] = r;
  }
  return out;
}
/**
 * Disponibilidad que aplica a un tipo de hora del curso.
 * { modo: 'completa'|'docente'|'comun'|'sin', disp, texto }
 */
function dispPara(c, type) {
  if (type === 'AYUD') return { modo: 'completa', disp: null, texto: 'Completa (ayudantía)' };
  if (type === 'CLAS') {
    return c.disp ? { modo: 'docente', disp: c.disp, texto: 'Profesor principal' }
      : { modo: 'sin', disp: null, texto: 'Sin disponibilidad informada' };
  }
  if (!c.soloLab) {
    const t = c.labtRuts.length ? `Completa · se revisa tope de ${c.labtNombre || 'profesor LAB/TALLER'}` : 'Completa';
    return { modo: 'completa', disp: null, texto: t };
  }
  const d1 = c.disp || (c.prof1.rut && S.data.dispPorRut[c.prof1.rut]) || null;
  const d2 = c.prof2.rut && c.prof2.rut !== c.prof1.rut ? (S.data.dispPorRut[c.prof2.rut] || null) : null;
  if (d1 && d2) return { modo: 'comun', disp: interseccion(d1, d2), texto: 'Común profesor 1 y 2' };
  if (d1) return { modo: 'docente', disp: d1, texto: c.prof2.rut ? 'Profesor 1 (profesor 2 sin disponibilidad informada)' : 'Profesor principal' };
  return { modo: 'sin', disp: null, texto: 'Sin disponibilidad informada' };
}
function disponible(dp, dia, b) {
  if (!dp.disp) return true;
  const s = min(bloque(b).inicio), e = min(bloque(b).fin);
  return (dp.disp[dia] || []).some(iv => iv[0] <= s && iv[1] >= e);
}
function textoDisp(dp) {
  if (!dp.disp) return '';
  return [1, 2, 3, 4, 5].map(d => `${DIAS_CORTO[d]}: ${(dp.disp[d] || []).map(iv => hora(iv[0]) + '-' + hora(iv[1])).join(', ') || '—'}`).join('\n');
}
function protegido(c, dia, b) {
  const lista = (S.data.protegidos[dia] || []);
  if (!lista.includes(bloque(b).inicio)) return false;
  const g = gruposCurso(c);
  return PROTEGIDOS_GRUPOS.some(x => g.has(x));
}
/** Lista plana de bloques programados. */
function calcularPlaced() {
  const out = [];
  S.courses.forEach(c => {
    for (let d = 1; d <= 5; d++) TIPOS.forEach(t => (c.sched[d][t] || []).forEach(b => out.push({ courseId: c.id, dia: d, type: t, b })));
  });
  S.placed = out;
  S.porSlot = {};
  out.forEach(p => (S.porSlot[p.dia + '|' + p.b] = S.porSlot[p.dia + '|' + p.b] || []).push(p));
}
/**
 * Conflictos de un bloque (real o hipotético) contra los ya programados.
 * conf/warn: textos. items: lo mismo con una clave estable por aviso (no depende
 * del texto) y el curso involucrado, para aceptar avisos uno por uno.
 */
function evaluarBloque(c, type, dia, b, ignorarKey) {
  const conf = [], warn = [], items = [];
  const add = (nivel, clave, msg, otro) => {
    (nivel === 'conf' ? conf : warn).push(msg);
    if (!items.some(x => x.clave === clave)) items.push({ nivel, clave, msg, otro: otro || null });
  };
  const dp = dispPara(c, type);
  if (!disponible(dp, dia, b)) {
    const hoy = (dp.disp[dia] || []).map(iv => hora(iv[0]) + '-' + hora(iv[1])).join(', ');
    add('conf', 'DISP|' + type, `Fuera de disponibilidad (${dp.texto}; ${DIAS_CORTO[dia]} disponible: ${hoy || 'sin disponibilidad'})`);
  }
  if (protegido(c, dia, b)) add('warn', 'PROT', 'Horario protegido');
  const misDoc = docentes(c, type);
  const miSala = salaDe(c, type);
  (S.porSlot[dia + '|' + b] || []).forEach(q => {
    if (ignorarKey && (ignorarKey instanceof Set ? ignorarKey.has(pk(q)) : pk(q) === ignorarKey)) return;
    if (q.courseId === c.id) {
      if (q.type !== type) add('conf', 'PROPIA|' + [type, q.type].sort().join('-'), `Se superpone con su propia ${TIPO_NOMBRE[q.type].toLowerCase()}`);
      return;
    }
    const o = S.courses.get(q.courseId);
    if (!o) return;
    if (mismaLC(c, o)) return;
    if (o.codigo !== c.codigo) {
      const coh = cohorteComun(c, o);
      if (coh) add('conf', 'TOPE|' + claveRev(o), `Tope con ${nombreCurso(o)} ${o.titulo} (${TIPO_CORTO[q.type]}, ${coh})`, o.id);
    }
    const docComun = misDoc.find(r => docentes(o, q.type).includes(r));
    if (docComun) {
      const n = [c.prof1, c.prof2].find(p => p.rut === docComun);
      add('conf', 'PROF|' + docComun + '|' + claveRev(o), `Profesor ${n && n.nombre ? n.nombre : (docComun === c.labtRuts[0] && c.labtNombre ? c.labtNombre : docComun)} también en ${nombreCurso(o)} ${o.titulo} (${TIPO_CORTO[q.type]})`, o.id);
    }
    const os = salaDe(o, q.type);
    if (miSala && os && claveSala(miSala) === claveSala(os) && !(type === 'AYUD' && q.type === 'AYUD' && o.codigo === c.codigo)) {
      add('conf', 'SALA|' + claveSala(miSala) + '|' + claveRev(o), `Sala ${miSala} ocupada por ${nombreCurso(o)} ${o.titulo} (${TIPO_CORTO[q.type]})`, o.id);
    }
  });
  return { conf: [...new Set(conf)], warn: [...new Set(warn)], items };
}
function analizar() {
  calcularPlaced();
  const res = new Map();
  S.placed.forEach(p => {
    const c = S.courses.get(p.courseId);
    res.set(pk(p), evaluarBloque(c, p.type, p.dia, p.b, pk(p)));
  });
  S.analisis = res;
  S.cacheAvisos = new Map();
}
/**
 * Valida la columna "2+1 o 3? (distribución horario de clases)".
 * { estado: 'na'|'sin'|'pend'|'ok'|'mal', texto, nota }
 *   3-juntas       → los 3 bloques de CLAS el mismo día y seguidos
 *                    (ideal 10:30-13:20 o 12:30-15:20)
 *   2+1-separadas  → 2 bloques seguidos un día + 1 bloque otro día
 *                    (ideal: el bloque suelto 12:30-13:20)
 */
function validarDistribucion(c) {
  const regla = norm(c.distribucion);
  if (!regla) return { estado: 'sin', texto: '—', nota: '' };
  const es3 = regla.includes('3-JUNTAS') || regla === '3';
  const es21 = regla.includes('2+1');
  if (!es3 && !es21) return { estado: 'na', texto: `${c.distribucion}: valor no reconocido`, nota: '' };
  if (c.req.CLAS !== 3) return { estado: 'na', texto: `No aplica (CLAS a programar: ${c.req.CLAS})`, nota: '' };

  const porDia = [];
  for (let d = 1; d <= 5; d++) { const bl = c.sched[d].CLAS || []; if (bl.length) porDia.push({ d, bl }); }
  const total = porDia.reduce((a, x) => a + x.bl.length, 0);
  const seguidos = bl => bl.every((x, i) => i === 0 || x === bl[i - 1] + 1);
  const actual = porDia.map(x => `${DIAS_CORTO[x.d]} ${x.bl.length}${x.bl.length > 1 && !seguidos(x.bl) ? ' (no seguidos)' : ''} [${rangos(x.bl)}]`).join(' + ') || 'sin CLAS';
  if (total < 3) return { estado: 'pend', texto: `Pendiente: ${total}/3 bloques de CLAS (${actual})`, nota: '' };
  if (total > 3) return { estado: 'mal', texto: `Hay ${total} bloques de CLAS; se esperan 3. Actual: ${actual}`, nota: '' };

  if (es3) {
    const ok = porDia.length === 1 && seguidos(porDia[0].bl);
    if (!ok) return { estado: 'mal', texto: `Se pidió 3-juntas, pero está: ${actual}`, nota: '' };
    const ini = bloque(porDia[0].bl[0]).inicio;
    const ideal = ini === '10:30' || ini === '12:30';
    return { estado: 'ok', texto: `3-juntas ✔ (${actual})`, nota: ideal ? '' : 'No está en horario ideal (10:30-13:20 o 12:30-15:20). ' + dispIdeal(c, ['10:30', '12:30'], 3) };
  }
  const n = porDia.map(x => x.bl.length).sort();
  const ok = porDia.length === 2 && n[0] === 1 && n[1] === 2 && porDia.every(x => seguidos(x.bl));
  if (!ok) return { estado: 'mal', texto: `Se pidió 2+1-separadas, pero está: ${actual}`, nota: '' };
  const suelto = porDia.find(x => x.bl.length === 1);
  const ideal = bloque(suelto.bl[0]).inicio === '12:30';
  return { estado: 'ok', texto: `2+1-separadas ✔ (${actual})`, nota: ideal ? '' : 'El bloque suelto no está en el horario ideal (12:30-13:20). ' + dispIdeal(c, ['12:30'], 1) };
}
/** ¿El profesor entregó disponibilidad para el bloque ideal? Lista los días en que sí. */
function dispIdeal(c, inicios, largo) {
  const dp = dispPara(c, 'CLAS');
  if (!dp.disp) return 'El profesor no informó disponibilidad.';
  const si = [];
  for (let d = 1; d <= 5; d++) inicios.forEach(ini => {
    const b0 = S.data.bloques.findIndex(x => x.inicio === ini);
    if (b0 < 0 || b0 + largo - 1 >= S.data.bloques.length) return;
    let ok = true;
    for (let k = 0; k < largo; k++) if (!disponible(dp, d, b0 + k)) ok = false;
    if (ok) si.push(`${DIAS_CORTO[d]} ${bloque(b0).inicio}-${bloque(b0 + largo - 1).fin}`);
  });
  return si.length ? `El profesor SÍ entregó disponibilidad para el horario ideal: ${si.join(', ')}.`
    : 'El profesor NO entregó disponibilidad en el horario ideal.';
}
function rangos(bl) {
  const out = []; let i0 = null, prev = null;
  [...bl].sort((a, b) => a - b).concat([null]).forEach(b => {
    if (b !== null && prev !== null && b === prev + 1) { prev = b; return; }
    if (i0 !== null) out.push(`${bloque(i0).inicio}-${bloque(prev).fin}`);
    i0 = b; prev = b;
  });
  return out.join(', ');
}
function fmtSlots(ps) {
  const g = {};
  ps.forEach(p => { const k = p.dia + '|' + p.type; (g[k] = g[k] || []).push(p.b); });
  return Object.keys(g).sort().map(k => { const [d, t] = k.split('|'); return `${DIAS_CORTO[d]} ${rangos(g[k])} (${TIPO_CORTO[t]})`; }).join('; ');
}
function nombreDocente(c, rut) {
  if (rut === c.prof1.rut && c.prof1.nombre) return c.prof1.nombre;
  if (rut === c.prof2.rut && c.prof2.nombre) return c.prof2.nombre;
  if (c.labtRuts.includes(rut) && c.labtNombre) return c.labtNombre;
  if (rut === 'SIN_RUT') return 'principal (sin RUT en MAESTRO)';
  return rut;
}
/**
 * Profesores JORNADA programados en franjas no ideales (8:30-10:20, 17:30-19:20 y
 * viernes 10:30-12:20). Solo informa si NO se cumple la restricción.
 */
function detalleJornada(c) {
  if (!S.jornada.size && !c.jornada) return [];
  const franjas = S.data.jornadaFranjas || [];
  const porMsg = new Map();
  S.placed.filter(p => p.courseId === c.id).forEach(p => {
    const ruts = docentes(c, p.type).filter(r => S.jornada.has(r));
    // Fila marcada JORNADA pero sin RUT PROFESOR 1: se aplica igual al profesor principal.
    if (c.jornada && !c.prof1.rut && (p.type === 'CLAS' || (p.type === 'LABT' && c.soloLab))) ruts.push('SIN_RUT');
    if (!ruts.length) return;
    const bi = min(bloque(p.b).inicio), bf = min(bloque(p.b).fin);
    franjas.forEach(fr => {
      if (!fr.dias.includes(p.dia)) return;
      if (!(bi >= min(fr.desde) && bf <= min(fr.hasta))) return;
      ruts.forEach(r => {
        const k = 'JORN|' + r + '|' + fr.desde + '-' + fr.hasta + '|' + fr.dias.join('');
        const m = `Profesor JORNADA ${nombreDocente(c, r)} en franja no ideal ${fr.desde}-${fr.hasta}${fr.dias.length === 1 ? ' (' + DIAS[fr.dias[0]].toLowerCase() + ')' : ''}`;
        if (!porMsg.has(k)) porMsg.set(k, { msg: m, ps: [] });
        porMsg.get(k).ps.push(p);
      });
    });
  });
  return [...porMsg.entries()].map(([clave, x]) => ({ clave, msg: x.msg, donde: fmtSlots(x.ps), n: x.ps.length, ps: x.ps }));
}
function claveRev(c) { return c.codigo + '|' + c.seccion; }
function hashTxt(t) { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
/** Avisos aceptables de un curso: [{ clave, nivel, error, icono, msg, donde, celdas: [[courseId, dia]] }] */
function avisosCurso(c) {
  if (S.cacheAvisos && S.cacheAvisos.has(c.id)) return S.cacheAvisos.get(c.id);
  const porClave = new Map();
  S.placed.filter(p => p.courseId === c.id).forEach(p => {
    const a = S.analisis.get(pk(p)); if (!a) return;
    (a.items || []).forEach(it => {
      if (!porClave.has(it.clave)) porClave.set(it.clave, { clave: it.clave, nivel: it.nivel, msg: it.msg, ps: [], otros: new Set() });
      const x = porClave.get(it.clave);
      x.ps.push(p);
      if (it.otro) x.otros.add(it.otro);
    });
  });
  const out = [];
  porClave.forEach(x => {
    const dias = [...new Set(x.ps.map(p => p.dia))];
    const celdas = [];
    dias.forEach(d => { celdas.push([c.id, d]); x.otros.forEach(o => celdas.push([o, d])); });
    out.push({ clave: x.clave, nivel: x.nivel, error: x.nivel === 'conf', icono: x.nivel === 'conf' ? '⛔' : '🔒', msg: x.msg, donde: fmtSlots(x.ps), celdas });
  });
  const todos = [1, 2, 3, 4, 5].map(d => [c.id, d]);
  const dist = validarDistribucion(c);
  if (dist.estado === 'mal') out.push({ clave: 'DIST', nivel: 'conf', error: true, icono: '📐', msg: 'Distribución: ' + dist.texto, donde: '', celdas: todos });
  if (dist.nota) out.push({ clave: 'DISTIDEAL', nivel: 'warn', error: false, icono: '📐', msg: 'Distribución: ' + dist.nota, donde: '', celdas: todos });
  detalleJornada(c).forEach(j => out.push({ clave: j.clave, nivel: 'jor', error: true, icono: '👤', msg: j.msg, donde: j.donde,
    celdas: [...new Set(j.ps.map(p => p.dia))].map(d => [c.id, d]) }));
  if (S.cacheAvisos) S.cacheAvisos.set(c.id, out);
  return out;
}
function textoAviso(av) { return `${av.icono} ${av.msg}${av.donde ? ': ' + av.donde : ''}`; }
/** Huella de las casillas involucradas (horario de esos cursos en esos días). */
function huellaAviso(av) {
  return hashTxt(av.celdas.map(([id, d]) => {
    const o = S.courses.get(id);
    return (o ? claveRev(o) : id) + '@' + d + '=' + firmaDia(o && o.sched[d]);
  }).sort().join('#'));
}
function registroAviso(c, av) { return S.revisiones.get(claveRev(c) + '¦' + av.clave); }
function avisoAceptado(c, av) { const r = registroAviso(c, av); return !!r && r.huella === huellaAviso(av); }
function claveAceptada(c, clave) {
  const av = avisosCurso(c).find(x => x.clave === clave);
  return !!av && avisoAceptado(c, av);
}
function estadoCurso(c) {
  const err = [], av = [];
  TIPOS.forEach(t => {
    const u = usados(c, t), r = c.req[t];
    if (u < r) err.push(`Faltan ${r - u} bloque(s) de ${TIPO_CORTO[t]}`);
    if (u > r) err.push(`Sobran ${u - r} bloque(s) de ${TIPO_CORTO[t]}`);
  });
  const dist = validarDistribucion(c);
  const avisos = avisosCurso(c).map(a => Object.assign({ acep: avisoAceptado(c, a) }, a));
  const pendientes = avisos.filter(a => !a.acep);
  const aceptados = avisos.filter(a => a.acep);
  const acep = avisos.length > 0 && !pendientes.length;
  c.issues.forEach(i => av.push(i));
  // Error = faltan/sobran bloques, o topes / distribución incorrecta / alerta JORNADA NO aceptados.
  const hayError = err.length > 0 || pendientes.some(a => a.error);
  return { err, av, dist, avisos, pendientes, aceptados, acep, hayError };
}

export {
  PROTEGIDOS_GRUPOS, TIPOS, TIPO_NOMBRE, TIPO_CORTO, DIAS, DIAS_CORTO, PC,
  norm, min, hora, bloque, bloqueTxt, cohortLabel, planesCorto, planesComunes, pk, nombreCurso, clonar, firmaDia, gruposCurso, usados, cohorteComun, mismaLC, claveSala, salaDe, docentes, interseccion, dispPara, disponible, textoDisp, protegido, calcularPlaced, evaluarBloque, analizar, validarDistribucion, dispIdeal, rangos, fmtSlots, nombreDocente, detalleJornada, claveRev, hashTxt, avisosCurso, textoAviso, huellaAviso, registroAviso, avisoAceptado, claveAceptada, estadoCurso,
};
