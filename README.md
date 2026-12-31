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
| **Resumen por curso y avisos aceptados.** Vista "📋 Resumen por curso" con el estado de cada sección (bloques faltantes o sobrantes, topes, distribución 2+1 / 3-juntas, alerta JORNADA, horario protegido) y la columna Revisión para **Aceptar** o **Quitar aceptación**. Los avisos se calculan con las mismas reglas del plan B (copiadas tal cual), así que las claves y huellas coinciden y las dos webs comparten la hoja AVISOS ACEPTADOS del MAESTRO. Un aviso aceptado deja de valer si se mueven sus casillas. | `frontend/src/components/ResumenCursos.jsx`, `maestro-revision.logic.js`, `maestro-avisos.generado.js`, `/api/maestro/revision/:dashboardId` |
| **Múltiples períodos.** Cada período (202710, 202720…) tiene sus propios dashboards, cursos y MAESTRO. Todos los registros de la base llevan su período y la base impide mezclar períodos. | migración `004_multi_periodo.sql`, `periodos.service.js`, `/api/periodos` |

"Enviar Datos" y "Enviar Pruebas" se reemplazaron por ACTUALIZAR MAESTRO. Los endpoints antiguos (`enviar-sheets`) siguen en el backend, pero la interfaz ya no los usa.

## Cómo funciona la sincronización

Por cada dashboard y cada celda del MAESTRO se guarda (tablas `maestro_estado_horas` y `maestro_estado_pruebas`):

- **maestro:** lo que tenía el MAESTRO la última vez que quedaron iguales;
- **base:** lo que tenía el dashboard en ese momento.

**Cargar Datos** deja el dashboard igual al MAESTRO y sincronizado. **ACTUALIZAR MAESTRO** envía las celdas cuyo contenido actual difiere de *base* y usa *maestro* para detectar ediciones ajenas. Si un dashboard nunca se sincronizó, el botón avisa cuántas celdas va a escribir y pide confirmación.

Los bloques que se repiten en varias vistas del dashboard (plan común, 5to-6to, …) cuentan una sola vez. Un bloque que no existe en el MAESTRO (19:30-20:20) no se envía, y se informa como advertencia.

## Cargar Datos, ACTUALIZAR MAESTRO y Usar Respaldo

El **MAESTRO es la fuente de verdad**; la base SQL guarda un respaldo de él por período.

| Botón | Qué hace |
|---|---|
| **Cargar Datos** | Lee el MAESTRO del período: actualiza los cursos, completa semestres por plan y LC, y deja el dashboard con los horarios y evaluaciones del MAESTRO (reemplaza lo que tenía; avisa si hay cambios sin enviar). Si el período aún no tiene respaldo SQL, lo crea con el contenido del MAESTRO. |
| **⬆ ACTUALIZAR MAESTRO** | Envía al MAESTRO las celdas cambiadas y, en paralelo, las guarda en el respaldo SQL del período (con usuario e id del envío de LOG CAMBIOS). |
| **Usar Respaldo** | Reconstruye el dashboard desde el respaldo SQL, **sin leer el MAESTRO** (sirve si el MAESTRO se dañó o Apps Script no responde). Si el respaldo difiere del MAESTRO, esas celdas quedan como cambios sin enviar y ACTUALIZAR MAESTRO puede reponerlas. |

- Tablas (migración `005_respaldo_maestro.sql`): `respaldo_maestro_horas` (curso, día), `respaldo_maestro_pruebas` (curso, fecha), con el contenido y el texto de la celda como en el MAESTRO, y `respaldo_maestro_historial` con cada cambio (antes → después, origen, usuario, envío).
- Después de crearse, el respaldo **solo cambia con ACTUALIZAR MAESTRO**: un MAESTRO dañado no lo pisa aunque se use Cargar Datos. Las ediciones hechas directamente en la planilla no llegan al respaldo.
- `GET /api/sheets/respaldo/:dashboardId` informa celdas guardadas y última actualización (se muestra antes de usar el respaldo).

## Períodos

- **Tabla `periodos`**: código, nombre, estado (`abierto` / `cerrado`) y fechas. Se administra en "Administrar períodos" (página de dashboards); crear, cerrar o reabrir pide la clave de administrador (`ADMIN_REGISTRATION_PASSWORD`).
- **Cada registro tiene período**: `dashboards`, `horas_programables`, `pruebas_programables`, `horas_registradas`, `pruebas_registradas`, `maestro_estado_horas` y `maestro_estado_pruebas`. Claves foráneas compuestas `(dashboard_id, periodo)` y `(hora_programable_id, periodo)` impiden registrar un curso de 202710 en un dashboard de 202720. Si un INSERT no trae el período, un trigger lo toma del dashboard.
- `usuarios`, `profesores` y `salas` son comunes a todos los períodos (una persona o una sala es la misma cada semestre). Lo que cambia por período (profesor asignado, disponibilidad, sala del curso) está en los cursos del período.
- **Un dashboard por período**: al crear un dashboard se elige el período (por defecto, `PERIODO_ACTUAL`). La página de dashboards los filtra por período.
- **MAESTRO por período**: `APPSCRIPT_URL` es el del período actual; los demás se configuran en `MAESTROS_POR_PERIODO` (`202720=https://script.google.com/…/exec;…`). Las URL solo se configuran en Render, nunca desde la web, porque a esa URL se envía `APPSCRIPT_KEY`.
- **Editable** = período abierto **y** con MAESTRO configurado. Cargar Datos, ACTUALIZAR MAESTRO y aceptar avisos usan el MAESTRO del período del dashboard. Usar Respaldo no usa el MAESTRO: basta que el período esté abierto. Un período **cerrado** queda de solo lectura (el backend rechaza mover o borrar horas y pruebas).
- Los datos de antes de la migración 002 siguen en el período `anterior`, cerrado.

## Despliegue

1. **Apps Script (MAESTRO-DRIVE):** copia `api.gs`, `api_web.gs`, `api_web_horarios.gs` y `api_web_evaluaciones.gs` al proyecto que publica la API que usa Render. Después publica una **Nueva versión**: Implementar → Gestionar implementaciones → editar. Las acciones existentes (`maestro.listar`, `sheet.escribir`, `pruebas.fechas`) no cambian.
2. **Render:** apunta el servicio a este repositorio, o copia los cambios al repositorio original. Las variables de entorno son las mismas (`APPSCRIPT_URL`, `APPSCRIPT_KEY`, `PERIODO_ACTUAL`, base de datos…), más `MAESTROS_POR_PERIODO` si hay más de un período con MAESTRO. Las migraciones `003_maestro_web.sql` y `004_multi_periodo.sql` se aplican solas al iniciar. Si algún registro antiguo mezcla períodos, la 004 no falla: lo deja en el log como advertencia.
3. En cada dashboard, usa **Cargar Datos** para traer los horarios y evaluaciones del MAESTRO. La primera carga del período crea también el respaldo SQL.
4. En la planilla del MAESTRO deben existir las hojas de catálogo (CATALOGO PE2027, CATALOGO PE2026, CATALOGO OLD). Si falta alguna, para ese plan se usan los semestres de la hoja MAESTRO y se avisa al cargar.

Si la API `web.*` todavía no está publicada, Render sigue funcionando como antes. Los topes se revisan sin plan, y ACTUALIZAR MAESTRO mostrará el error de Apps Script.

## Pruebas

```bash
cd backend && npm test
```

Incluye pruebas de los topes por plan (`tests/conflict-utils.test.js`), de la sincronización (`tests/maestro-sync.logic.test.js`), de la revisión de avisos (`tests/maestro-revision.logic.test.js`) y de la configuración de períodos (`tests/periodo-utils.test.js`).

Si cambian las reglas de avisos en el plan B (`MAESTRO-DRIVE/respaldo-web/horarios/ProgramacionHorarios.html`), regenera la copia:

```bash
cd backend && python3 scripts/generar-avisos-plan-b.py /ruta/a/MAESTRO-DRIVE
```

## Pendiente de portar desde el plan B (Apps Script)

- Alerta **JORNADA** y **distribución 2+1 / 3-juntas** como avisos al arrastrar en la grilla (ya se muestran en el Resumen por curso).
- Buscador en todas las pestañas de la grilla, contador de horas sin programar y aviso de filas sin CURSO MANDANTE.
- Evaluaciones: **feriados parciales**, período de exámenes, TARDE solo lunes y jueves, y capacidad de salas especiales.

La rama `diseño` del repositorio original (mayo de 2026) es anterior a `main` y no se incorporó.
