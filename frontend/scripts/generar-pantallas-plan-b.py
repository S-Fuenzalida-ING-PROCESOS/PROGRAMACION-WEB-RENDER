#!/usr/bin/env python3
"""
Genera las pantallas de Render a partir de las implementaciones de Apps Script
del plan B (MAESTRO-DRIVE/respaldo-web):

  horarios/ProgramacionHorarios.html       -> frontend/src/planb/horarios.generado.js
  evaluaciones/CalendarioEvaluaciones.html -> frontend/src/planb/evaluaciones.generado.js

La pantalla es la MISMA del plan B (aspecto, reglas, arrastrar y soltar,
secciones juntas, buscador, feriados, etc.). Solo cambia:
  1. Un adaptador reemplaza google.script.run por la API de Render
     (/api/pantallas y /api/maestro): lee el MAESTRO + el dashboard y envía
     con el ACTUALIZAR MAESTRO de Render.
  2. Cada movimiento se guarda al instante en el dashboard (SQL): el adaptador
     compara las celdas después de cada render() y guarda las que cambiaron.
  3. Unos pocos parches, todos verificados (si el plan B cambia y un parche ya
     no aplica, este script se detiene con error en vez de generar algo roto).

Uso:  python3 frontend/scripts/generar-pantallas-plan-b.py /ruta/a/MAESTRO-DRIVE
Volver a ejecutarlo cada vez que cambie una pantalla del plan B.
"""
import json
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
DESTINO = AQUI.parent / 'src' / 'planb'


def parchar(html, reemplazos, nombre):
    for viejo, nuevo in reemplazos:
        n = html.count(viejo)
        if n != 1:
            raise SystemExit(f'[{nombre}] El parche no aplica ({n} coincidencias): {viejo[:90]!r}')
        html = html.replace(viejo, nuevo)
    return html


# ---------------------------------------------------------------------------
# Adaptador común (va ANTES del script del plan B)
# ---------------------------------------------------------------------------
ADAPTADOR_ANTES = r'''<script>
/* ==== Adaptador Render (generado por frontend/scripts/generar-pantallas-plan-b.py) ==== */
window.RENDER = "__RENDER_CONFIG__";
(function () {
  const R = window.RENDER;
  R.cola = Promise.resolve();
  R.errores = 0;
  R.avisar = (tipo, extra) => { try { window.parent.postMessage(Object.assign({ fuente: 'planb', tipo }, extra || {}), '*'); } catch (e) { /* sin padre */ } };
  R.api = async (metodo, ruta, cuerpo) => {
    const r = await fetch(R.api_url + ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    let d = null;
    try { d = await r.json(); } catch (e) { d = null; }
    if (!r.ok && r.status !== 409) throw new Error((d && d.error) || ('Error ' + r.status));
    return { status: r.status, data: d };
  };
  /** Espera a que se guarden en el dashboard los movimientos pendientes. */
  R.esperarGuardado = () => R.cola.then(() => {
    if (R.errores) throw new Error('Hay movimientos que no se pudieron guardar en el dashboard. Recarga la página y revisa.');
  });
  /** Envía al MAESTRO (ACTUALIZAR MAESTRO de Render) solo la parte indicada. */
  R.actualizarMaestro = async (solo, forzar) => {
    await R.esperarGuardado();
    const { status, data } = await R.api('POST', '/maestro/actualizar/' + R.dashboardId, { forzar: !!forzar, usuario: R.usuario, solo });
    const parte = solo === 'horas' ? data.horas || data : data.pruebas || data;
    if (status === 409) {
      if (data.conflictos && data.conflictos.length) return { ok: false, conflictos: data.conflictos };
      if (data.sinSincronizar) {
        const ok = confirm('Este dashboard nunca se sincronizó con el MAESTRO ("Cargar Datos").\n\nSe escribirán en el MAESTRO '
          + data.celdas + ' celda(s) con lo que tiene el dashboard, reemplazando lo que haya en ellas.\n\n¿Continuar?');
        if (ok) return R.actualizarMaestro(solo, true);
        throw new Error('Envío cancelado.');
      }
      throw new Error(data.error || 'No se pudo enviar.');
    }
    R.avisar('maestro');
    if (!parte || parte.sinCambios) return { ok: true, cells: [], replicadas: 0, log: null, logError: '' };
    return { ok: true, cells: parte.cells || [], replicadas: parte.replicadas || 0, log: parte.log || null, logError: parte.logError || '' };
  };
  /** Guarda celdas en el dashboard, en orden; si falla, avisa y se reintenta en el siguiente movimiento. */
  R.guardar = (ruta, celdas, alFallar) => {
    if (!celdas.length) return;
    R.cola = R.cola.then(async () => {
      try {
        const { data } = await R.api('POST', '/pantallas/' + R.dashboardId + ruta, { celdas });
        if (data && data.advertencias && data.advertencias.length) {
          console.warn('[Render] Advertencias al guardar:', data.advertencias);
          if (typeof toast === 'function') toast(data.advertencias.slice(0, 5).join('\n'), 'err');
        }
        R.errores = 0;
        R.avisar('guardado');
      } catch (e) {
        R.errores += 1;
        alFallar();
        if (typeof toast === 'function') toast('No se pudo guardar en el dashboard: ' + e.message + '\nSe reintentará con el próximo movimiento.', 'err');
      }
    });
  };
  R.soloLectura = !!R.soloLectura;
  R.textoExternos = (info) => info.externos + ' celda(s) cambiaron en el MAESTRO desde la última "Cargar Datos" de este dashboard'
    + ' (alguien editó la planilla o usó el plan B): ' + (info.cursosExternos || []).slice(0, 8).join(', ') + (info.externos > 8 ? '…' : '') + '.'
    + '\nEste dashboard no las muestra: usa "Cargar Datos" para traerlas. Si envías, ACTUALIZAR MAESTRO te avisará de las que choquen.';
  /** google.script.run → API de Render. */
  function corredor(ok, fallo) {
    return new Proxy({}, {
      get(_, nombre) {
        if (nombre === 'withSuccessHandler') return (f) => corredor(f, fallo);
        if (nombre === 'withFailureHandler') return (f) => corredor(ok, f);
        return (...args) => {
          const fn = R.servidor[nombre];
          Promise.resolve()
            .then(() => { if (!fn) throw new Error('Función no disponible en Render: ' + String(nombre)); return fn(...args); })
            .then((r) => ok && ok(r), (e) => fallo && fallo(e));
        };
      },
    });
  }
  window.google = { script: { run: corredor(null, null) } };
  R.servidor = {};
})();
</script>
'''

# ---------------------------------------------------------------------------
# Horarios
# ---------------------------------------------------------------------------
SERVIDOR_HORARIOS = r'''<script>
(function () {
  const R = window.RENDER;
  R.servidor.phrObtenerDatos = async () => {
    const { data } = await R.api('GET', '/pantallas/' + R.dashboardId + '/horarios');
    const info = data.render || {};
    setTimeout(() => {
      if (info.copia) toast('No se pudo leer el MAESTRO (' + info.copia.error + ').\nSe muestran los datos de los cursos leídos el ' + info.copia.leido + '. El horario es el del dashboard.', 'err');
      if (info.externos) toast(R.textoExternos(info), 'err');
      if ((info.advertencias || []).length) toast(info.advertencias.slice(0, 5).join('\n'), 'warn');
      if (R.soloLectura) toast('Período cerrado: solo lectura. Los movimientos no se guardan.', 'err');
    }, 600);
    R.maestroDistinto = !!info.maestroDistinto;
    return data;
  };
  R.servidor.phrActualizarMaestro = (payload, forzar) => R.actualizarMaestro('horas', forzar);
  R.servidor.phrAceptarAvisos = async (lista) => R.soloLectura ? Promise.reject(new Error('Período cerrado: solo lectura.')) : (await R.api('POST', '/pantallas/' + R.dashboardId + '/avisos/aceptar', { lista, usuario: R.usuario })).data;
  R.servidor.phrQuitarAvisos = async (lista) => {
    const d = (await R.api('POST', '/pantallas/' + R.dashboardId + '/avisos/quitar', { lista })).data;
    return d && typeof d.borradas === 'number' ? d.borradas : d;
  };
})();
</script>
'''

DESPUES_HORARIOS = r'''<script>
/* ==== Adaptador Render: cada movimiento se guarda en el dashboard ==== */
(function () {
  const R = window.RENDER;
  let datos = null;
  let guardado = new Map();
  const firma = (s) => TIPOS.map((t) => ((s && s[t]) || []).slice().sort((a, b) => a - b).join(',')).join('|');
  function revisar() {
    if (!S.data) return;
    const nuevo = new Map();
    S.courses.forEach((c) => { for (let d = 1; d <= 5; d++) nuevo.set(c.id + '|' + d, firma(c.sched[d])); });
    if (S.data !== datos) { datos = S.data; guardado = nuevo; return; }
    const celdas = [];
    const claves = [];
    nuevo.forEach((f, k) => {
      if (guardado.get(k) === f) return;
      const i = k.lastIndexOf('|');
      const c = S.courses.get(k.slice(0, i));
      const d = +k.slice(i + 1);
      celdas.push({ codigo: c.codigo, seccion: c.seccion, dia: d, bloques: clonar(c.sched[d]) });
      claves.push([k, guardado.get(k)]);
    });
    if (!celdas.length) return;
    claves.forEach(([k]) => guardado.set(k, nuevo.get(k)));
    // Si falla, se marcan como no guardadas para reintentar
    R.guardar('/horarios/celdas', celdas, () => claves.forEach(([k, antes]) => guardado.set(k, antes)));
  }
  const renderOriginal = render;
  render = function () { const r = renderOriginal.apply(this, arguments); try { revisar(); } catch (e) { console.error('[Render] guardar:', e); } return r; };
  // Período cerrado: no se permiten movimientos
  const enviarOriginal = enviar;
  enviar = function () { if (R.soloLectura) { toast('Período cerrado: solo lectura.', 'err'); return; } return enviarOriginal.apply(this, arguments); };
  window.addEventListener('message', (e) => { if (e.data && e.data.fuente === 'render' && e.data.tipo === 'recargar') R.cola.then(cargar); });
  window.addEventListener('beforeunload', (e) => { if (R.errores) { e.preventDefault(); e.returnValue = ''; } });
})();
</script>
'''

PARCHES_HORARIOS = [
    # Render: solo se limpian aceptaciones vencidas si el dashboard refleja todo el MAESTRO
    # (si alguien cambió el MAESTRO por fuera, una aceptación válida podría parecer vencida)
    ("    S.limpiezaPendiente = true;   // al cargar, se borran aceptaciones cuyas casillas cambiaron",
     "    S.limpiezaPendiente = !(d.render && d.render.maestroDistinto);   // Render: solo si el dashboard refleja todo el MAESTRO"),
    ("  S.limpiezaPendiente = true;   // ahora el MAESTRO tiene el horario nuevo: limpiar aceptaciones vencidas",
     "  S.limpiezaPendiente = !(window.RENDER && window.RENDER.maestroDistinto);   // Render: solo si el dashboard refleja todo el MAESTRO"),
    # "original" = lo que hay en el MAESTRO (estado de sincronización del dashboard)
    ("    S.original = new Map(d.courses.map(c => [c.id, clonar(c.sched)]));",
     "    S.original = new Map(d.courses.map(c => [c.id, clonar((d.original && d.original[c.id]) || c.sched)]));"),
    # Los cambios quedan guardados en el dashboard: recargar no los descarta
    ("  if (n && !confirm(`Tienes ${n} celda(s) con cambios sin enviar al MAESTRO.\\nAl recargar se descartan y vuelves al horario del MAESTRO.\\n\\n¿Recargar de todos modos?`)) return;\n",
     "  void n; // Render: los cambios quedan guardados en el dashboard\n"),
    ('title="Volver a leer el MAESTRO (descarta los cambios no enviados)"',
     'title="Volver a leer el MAESTRO y el dashboard (los cambios no enviados quedan guardados en el dashboard)"'),
    ("window.addEventListener('beforeunload', e => {\n  if (S.pend > 0 || (S.data && celdasModificadas().length)) { e.preventDefault(); e.returnValue = ''; }\n});",
     "// Render: los cambios no enviados quedan guardados en el dashboard; no se pide confirmar al salir."),
]

# ---------------------------------------------------------------------------
# Evaluaciones
# ---------------------------------------------------------------------------
SERVIDOR_EVALUACIONES = r'''<script>
(function () {
  const R = window.RENDER;
  R.servidor.cevObtenerDatos = async () => {
    const { data } = await R.api('GET', '/pantallas/' + R.dashboardId + '/evaluaciones');
    const info = data.render || {};
    setTimeout(() => {
      if (info.copia) toast('No se pudo leer el MAESTRO (' + info.copia.error + ').\nSe muestran los datos de los cursos leídos el ' + info.copia.leido + '. Las evaluaciones son las del dashboard.', true);
      if (info.externos) toast(R.textoExternos(info), true);
      if ((info.advertencias || []).length) toast(info.advertencias.slice(0, 5).join('\n'), true);
      if (R.soloLectura) toast('Período cerrado: solo lectura. Los movimientos no se guardan.', true);
    }, 600);
    return data;
  };
  R.servidor.cevActualizarMaestro = (payload, forzar) => R.actualizarMaestro('pruebas', forzar);
  R.servidor.cevGuardarFeriado = async (fecha, datos) => R.soloLectura ? Promise.reject(new Error('Período cerrado: solo lectura.')) : (await R.api('POST', '/pantallas/' + R.dashboardId + '/feriados', { fecha, datos, usuario: R.usuario })).data;
})();
</script>
'''

DESPUES_EVALUACIONES = r'''<script>
/* ==== Adaptador Render: cada movimiento se guarda en el dashboard ==== */
(function () {
  const R = window.RENDER;
  let datos = null;
  let guardado = new Map();
  function celdas() {
    const m = new Map();
    S.evals.forEach((e) => {
      if (e.type === 'OTRO') return;
      const k = e.courseId + '|' + e.date;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e.token);
    });
    return m;
  }
  const firma = (l) => (l || []).slice().sort().join('¦');
  function revisar() {
    if (!S.data) return;
    const act = celdas();
    const nuevo = new Map();
    act.forEach((l, k) => nuevo.set(k, firma(l)));
    if (S.data !== datos) { datos = S.data; guardado = nuevo; return; }
    const claves = new Set([...nuevo.keys(), ...guardado.keys()]);
    const lista = [];
    const cambios = [];
    claves.forEach((k) => {
      const f = nuevo.get(k) || '';
      if ((guardado.get(k) || '') === f) return;
      const i = k.lastIndexOf('|');
      const c = S.courses.get(k.slice(0, i));
      if (!c) return;
      lista.push({ codigo: c.codigo, seccion: c.seccion, date: k.slice(i + 1), tokens: act.get(k) || [] });
      cambios.push([k, guardado.get(k)]);
    });
    if (!lista.length) return;
    cambios.forEach(([k]) => { if (nuevo.has(k)) guardado.set(k, nuevo.get(k)); else guardado.delete(k); });
    R.guardar('/evaluaciones/celdas', lista, () => cambios.forEach(([k, antes]) => { if (antes === undefined) guardado.delete(k); else guardado.set(k, antes); }));
  }
  const renderOriginal = render;
  render = function () { const r = renderOriginal.apply(this, arguments); try { revisar(); } catch (e) { console.error('[Render] guardar:', e); } return r; };
  // Período cerrado: no se permiten movimientos
  const puedeEditarOriginal = puedeEditar;
  puedeEditar = function () { if (R.soloLectura) { toast('Período cerrado: solo lectura.', true); return false; } return puedeEditarOriginal.apply(this, arguments); };
  window.addEventListener('message', (e) => { if (e.data && e.data.fuente === 'render' && e.data.tipo === 'recargar') R.cola.then(cargar); });
  window.addEventListener('beforeunload', (e) => { if (R.errores) { e.preventDefault(); e.returnValue = ''; } });
})();
</script>
'''

PARCHES_EVALUACIONES = [
    # "original" = lo que hay en el MAESTRO (estado de sincronización del dashboard)
    ("    fijarOriginal();\n    S.historial = [];",
     "    fijarOriginal();\n    if (d.original) S.original = new Map(Object.entries(d.original));\n    S.historial = [];"),
    ('title="Volver a leer el MAESTRO (descarta los cambios no enviados)"',
     'title="Volver a leer el MAESTRO y el dashboard (los cambios no enviados quedan guardados en el dashboard)"'),
]


def construir(html, nombre, parches, servidor, despues):
    html = html.replace('\r\n', '\n')
    html = parchar(html, parches, nombre)
    # El confirm de "Recargar" y el aviso al salir de evaluaciones se ubican por texto
    if nombre == 'evaluaciones':
        import re
        m = re.search(r"\n(\s*)if \(n && !confirm\([^\n]*\)\) return;\n", html)
        if m and 'btnReload' in html[max(0, m.start() - 600):m.start()]:
            html = html[:m.start()] + '\n' + m.group(1) + 'void n; // Render: los cambios quedan guardados en el dashboard\n' + html[m.end():]
        else:
            raise SystemExit('[evaluaciones] No se encontró el confirm de Recargar')
        m = re.search(r"window\.addEventListener\('beforeunload', [^\n]*\n(?:[^\n]*\n){0,3}?\}\);", html)
        if not m:
            raise SystemExit('[evaluaciones] No se encontró el aviso beforeunload')
        html = html[:m.start()] + '// Render: los cambios no enviados quedan guardados en el dashboard; no se pide confirmar al salir.' + html[m.end():]
    i = html.index('<script>')
    j = html.rindex('</script>') + len('</script>')
    html = html[:i] + ADAPTADOR_ANTES + servidor + html[i:j] + '\n' + despues + html[j:]
    return html


def main():
    raiz = Path(sys.argv[1] if len(sys.argv) > 1 else '../maestro-drive')
    salidas = [
        ('horarios', raiz / 'respaldo-web/horarios/ProgramacionHorarios.html', PARCHES_HORARIOS, SERVIDOR_HORARIOS, DESPUES_HORARIOS),
        ('evaluaciones', raiz / 'respaldo-web/evaluaciones/CalendarioEvaluaciones.html', PARCHES_EVALUACIONES, SERVIDOR_EVALUACIONES, DESPUES_EVALUACIONES),
    ]
    DESTINO.mkdir(parents=True, exist_ok=True)
    for nombre, origen, parches, servidor, despues in salidas:
        html = construir(origen.read_text(encoding='utf-8'), nombre, parches, servidor, despues)
        js = ('// ARCHIVO GENERADO por frontend/scripts/generar-pantallas-plan-b.py. NO EDITAR.\n'
              f'// Origen: MAESTRO-DRIVE/{origen.relative_to(raiz).as_posix()}\n'
              f'export default {json.dumps(html, ensure_ascii=False)};\n')
        (DESTINO / f'{nombre}.generado.js').write_text(js, encoding='utf-8')
        print(f'Generado src/planb/{nombre}.generado.js ({len(html) // 1024} KB)')


if __name__ == '__main__':
    main()
