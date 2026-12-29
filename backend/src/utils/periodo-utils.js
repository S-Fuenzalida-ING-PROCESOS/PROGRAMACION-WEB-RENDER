/**
 * Períodos del maestro.
 *
 * Cada período (p. ej. 202710) tiene su propio MAESTRO, es decir, su propia
 * URL de Apps Script. Las URL se configuran SOLO por variables de entorno
 * (nunca desde la web), porque a esa URL se le envía la clave APPSCRIPT_KEY:
 *
 *   PERIODO_ACTUAL=202710                período por defecto al crear dashboards
 *   APPSCRIPT_URL=https://script.google.com/…/exec      MAESTRO del período actual
 *   MAESTROS_POR_PERIODO=202720=https://script.google.com/…/exec;202620=https://…
 *                                        (opcional) MAESTRO de otros períodos
 *
 * MAESTROS_POR_PERIODO también acepta JSON: {"202720": "https://…/exec"}.
 */

export const PERIODO_ANTERIOR = 'anterior';

/** Período por defecto del despliegue. Se lee en cada llamada. */
export function obtenerPeriodoActual() {
  return process.env.PERIODO_ACTUAL || 'actual';
}

const PATRON_CODIGO = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}$/;

/** Normaliza y valida el código de un período. Devuelve '' si no es válido. */
export function normalizarCodigoPeriodo(v) {
  const s = String(v ?? '').trim();
  return PATRON_CODIGO.test(s) ? s : '';
}

/** Solo se aceptan URL de Apps Script publicadas por Google. */
export function urlAppScriptValida(u) {
  try {
    const url = new URL(String(u || '').trim());
    return url.protocol === 'https:' && (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com');
  } catch {
    return false;
  }
}

/**
 * Lee MAESTROS_POR_PERIODO ("cod=url;cod=url" o JSON) y devuelve
 * { mapa: Map(codigo → url), errores: [texto] }.
 */
export function parsearMaestrosPorPeriodo(texto) {
  const mapa = new Map();
  const errores = [];
  const t = String(texto || '').trim();
  if (!t) return { mapa, errores };

  let pares = [];
  if (t.startsWith('{')) {
    try {
      pares = Object.entries(JSON.parse(t));
    } catch (e) {
      return { mapa, errores: [`MAESTROS_POR_PERIODO no es un JSON válido: ${e.message}`] };
    }
  } else {
    pares = t.split(/[;\n]+/).map((x) => x.trim()).filter(Boolean).map((x) => {
      const i = x.indexOf('=');
      return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)];
    });
  }

  pares.forEach(([cod, url]) => {
    const c = normalizarCodigoPeriodo(cod);
    if (!c) { errores.push(`Período no válido en MAESTROS_POR_PERIODO: "${cod}"`); return; }
    if (!urlAppScriptValida(url)) { errores.push(`URL no válida para el período ${c} (debe ser https://script.google.com/…)`); return; }
    mapa.set(c, String(url).trim());
  });
  return { mapa, errores };
}

/** Mapa codigo → URL de Apps Script de todos los períodos con MAESTRO configurado. */
export function maestrosConfigurados(env = process.env) {
  const { mapa } = parsearMaestrosPorPeriodo(env.MAESTROS_POR_PERIODO);
  const actual = env.PERIODO_ACTUAL || 'actual';
  if (env.APPSCRIPT_URL && !mapa.has(actual)) mapa.set(actual, env.APPSCRIPT_URL);
  return mapa;
}

/**
 * URL de Apps Script del MAESTRO de un período. Sin período, la del período
 * actual (APPSCRIPT_URL), como antes. null si el período no tiene MAESTRO.
 */
export function urlMaestroPeriodo(periodo, env = process.env) {
  if (periodo == null || periodo === '') return env.APPSCRIPT_URL || null;
  return maestrosConfigurados(env).get(String(periodo)) || null;
}

/**
 * ¿Se puede editar / enviar al MAESTRO un dashboard de este período?
 * periodo: fila de la tabla periodos (o null si no existe).
 * Devuelve { editable, motivo }.
 */
export function evaluarPeriodoEditable(periodo, env = process.env) {
  if (!periodo) return { editable: false, motivo: 'El período no existe.' };
  if (periodo.estado === 'cerrado') return { editable: false, motivo: `El período "${periodo.codigo}" está cerrado (solo lectura).` };
  if (!urlMaestroPeriodo(periodo.codigo, env)) {
    return { editable: false, motivo: `El período "${periodo.codigo}" no tiene un MAESTRO configurado (APPSCRIPT_URL / MAESTROS_POR_PERIODO en Render).` };
  }
  return { editable: true, motivo: '' };
}
