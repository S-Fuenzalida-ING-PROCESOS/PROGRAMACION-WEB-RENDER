import { useEffect, useMemo, useRef } from 'react';
import { API_URL } from '../services/api';

/*
 * Muestra una pantalla del plan B (MAESTRO-DRIVE/respaldo-web) dentro de Render:
 * la grilla de horarios o el calendario de evaluaciones, idénticos al plan B.
 * El HTML se genera con frontend/scripts/generar-pantallas-plan-b.py; aquí solo
 * se le entrega la configuración (API, dashboard, usuario) y se comunica con la
 * página por postMessage:
 *   - recargarKey cambia  → la pantalla vuelve a leer MAESTRO y dashboard.
 *   - onGuardado()        → la pantalla guardó un movimiento en el dashboard.
 *   - onMaestro()         → la pantalla envió cambios al MAESTRO.
 */
export function PantallaPlanB({ html, titulo, dashboardId, usuario, soloLectura = false, recargarKey = 0, onGuardado, onMaestro, visible = true }) {
  const ref = useRef(null);
  const primera = useRef(true);

  const srcDoc = useMemo(() => {
    const config = { api_url: API_URL, dashboardId: Number(dashboardId), usuario: usuario || '', soloLectura: !!soloLectura };
    // JSON seguro dentro de <script>
    const json = JSON.stringify(config).replace(/</g, '\\u003c');
    return html.replace('"__RENDER_CONFIG__"', json);
  }, [html, dashboardId, usuario, soloLectura]);

  useEffect(() => {
    const alRecibir = (e) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const d = e.data || {};
      if (d.fuente !== 'planb') return;
      if (d.tipo === 'guardado' && onGuardado) onGuardado();
      if (d.tipo === 'maestro' && onMaestro) onMaestro();
    };
    window.addEventListener('message', alRecibir);
    return () => window.removeEventListener('message', alRecibir);
  }, [onGuardado, onMaestro]);

  useEffect(() => {
    if (primera.current) { primera.current = false; return; }
    ref.current?.contentWindow?.postMessage({ fuente: 'render', tipo: 'recargar' }, '*');
  }, [recargarKey]);

  return (
    <iframe
      ref={ref}
      title={titulo}
      srcDoc={srcDoc}
      className="pantalla-plan-b"
      style={{ display: visible ? 'block' : 'none' }}
    />
  );
}
