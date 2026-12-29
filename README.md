# PROGRAMACION-WEB-RENDER

Web de programación académica (horarios y evaluaciones) de Ingeniería UAndes, desplegada en Render.
Se basa en [CalendarioHorariosWeb](https://github.com/direccioncurricularing-maker/CalendarioHorariosWeb) (historial incluido) y se actualizó para usar **las mismas reglas** que las implementaciones de Apps Script del plan B (`MAESTRO-DRIVE/respaldo-web`).

- **Frontend:** React + Vite (`frontend/`).
- **Backend:** Express + PostgreSQL (`backend/`). Los dashboards por usuario siguen siendo el espacio de trabajo: lo que se mueve queda en el dashboard hasta presionar **ACTUALIZAR MAESTRO**.
- **MAESTRO:** se lee y escribe a través del Apps Script de MAESTRO-DRIVE (`api.gs`). Las acciones nuevas `web.*` ejecutan el mismo código de `respaldo-web`, así que Render y el plan B no se separan.

## Qué se agregó respecto del original

| Mejora | Dónde |
|---|---|
| **Topes por plan de estudio.** Hay tope solo si dos cursos comparten carrera, semestre y algún plan, por ejemplo Macroeconomía en ICI 6 del PE2027. Los semestres por plan salen de las hojas CATALOGO PE2027, CATALOGO PE2026 y CATALOGO OLD del MAESTRO, juntando todas las filas de la LC. | `backend/src/services/conflict-utils.js`, enriquecimiento en `maestro-web.service.js` |
| **ACTUALIZAR MAESTRO** envía solo las celdas que cambiaron, de horario (curso y día) y de evaluaciones (curso y fecha). Si alguien editó esas celdas en el MAESTRO, pregunta antes de sobrescribir. | `/api/maestro/actualizar/:dashboardId`, `maestro-sync.logic.js` |
| **Copia a no mandantes:** cada celda enviada se copia a las filas no mandantes de su LC. | Apps Script (`web.horarios.actualizar` / `web.evaluaciones.actualizar`) |
| **LOG CAMBIOS:** cada envío queda en la hoja LOG CAMBIOS del MAESTRO, con usuario "Render: nombre". | Apps Script |
| **Cambios sin enviar:** indicador junto al botón, que se actualiza cada 15 s. | `/api/maestro/pendientes/:dashboardId` |
| **AVISOS ACEPTADOS** (backend listo): aceptar y quitar avisos en la misma hoja del MAESTRO que usa el plan B. | `/api/maestro/avisos/aceptar`, `/api/maestro/avisos/quitar` |

"Enviar Datos" y "Enviar Pruebas" se reemplazaron por ACTUALIZAR MAESTRO. Los endpoints antiguos (`enviar-sheets`) siguen en el backend, pero la interfaz ya no los usa.

## Cómo funciona la sincronización

Por cada dashboard y cada celda del MAESTRO se guarda (tablas `maestro_estado_horas` y `maestro_estado_pruebas`):

- **maestro:** lo que tenía el MAESTRO la última vez que quedaron iguales;
- **base:** lo que tenía el dashboard en ese momento.

**Usar Respaldo** deja el dashboard sincronizado. **ACTUALIZAR MAESTRO** envía las celdas cuyo contenido actual difiere de *base* y usa *maestro* para detectar ediciones ajenas. Si un dashboard nunca se sincronizó, el botón avisa cuántas celdas va a escribir y pide confirmación.

Los bloques que se repiten en varias vistas del dashboard (plan común, 5to-6to, …) cuentan una sola vez. Un bloque que no existe en el MAESTRO (19:30-20:20) no se envía, y se informa como advertencia.

## Despliegue

1. **Apps Script (MAESTRO-DRIVE):** copia `api.gs`, `api_web.gs`, `api_web_horarios.gs` y `api_web_evaluaciones.gs` al proyecto que publica la API que usa Render. Después publica una **Nueva versión**: Implementar → Gestionar implementaciones → editar. Las acciones existentes (`maestro.listar`, `sheet.escribir`, `pruebas.fechas`) no cambian.
2. **Render:** apunta el servicio a este repositorio, o copia los cambios al repositorio original. Las variables de entorno son las mismas (`APPSCRIPT_URL`, `APPSCRIPT_KEY`, `PERIODO_ACTUAL`, base de datos…). La migración `003_maestro_web.sql` se aplica sola al iniciar.
3. En cada dashboard del período actual, usa **Usar Respaldo** una vez para dejarlo sincronizado con el MAESTRO.
4. En la planilla del MAESTRO deben existir las hojas de catálogo (CATALOGO PE2027, CATALOGO PE2026, CATALOGO OLD). Si falta alguna, para ese plan se usan los semestres de la hoja MAESTRO y se avisa al cargar.

Si la API `web.*` todavía no está publicada, Render sigue funcionando como antes. Los topes se revisan sin plan, y ACTUALIZAR MAESTRO mostrará el error de Apps Script.

## Pruebas

```bash
cd backend && npm test
```

Incluye pruebas de los topes por plan (`tests/conflict-utils.test.js`) y de la lógica de sincronización (`tests/maestro-sync.logic.test.js`).

## Pendiente de portar desde el plan B (Apps Script)

- Interfaz para **aceptar avisos** (columna Revisión y resumen por curso). El backend ya está listo.
- Alerta **JORNADA** y validación de **distribución 2+1 / 3-juntas**.
- **Resumen por curso**, buscador en todas las pestañas, contador de horas sin programar y aviso de filas sin CURSO MANDANTE.
- Evaluaciones: **feriados parciales**, período de exámenes, TARDE solo lunes y jueves, y capacidad de salas especiales.

La rama `diseño` del repositorio original (mayo de 2026) es anterior a `main` y no se incorporó.
