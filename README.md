# PROGRAMACION-WEB-RENDER

Web de programación académica (horarios y evaluaciones) de Ingeniería UAndes, desplegada en Render.
Se basa en [CalendarioHorariosWeb](https://github.com/direccioncurricularing-maker/CalendarioHorariosWeb) (historial incluido) y se actualizó para usar **las mismas reglas** que las implementaciones de Apps Script del plan B (`MAESTRO-DRIVE/respaldo-web`).

- **Frontend:** React + Vite (`frontend/`). Las pantallas de **horarios** y **evaluaciones** son las mismas del plan B (ver "Pantallas del plan B").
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
| **Pantallas del plan B.** La grilla de horarios y el calendario de evaluaciones son las mismas pantallas de Apps Script del plan B, con todo lo que tienen: secciones del mismo curso juntas en una celda (Separar/Juntar), panel lateral por tipo con ayudantías agrupadas, soltar 1–3 bloques, celdas verde/amarillo/rojo al arrastrar, topes y avisos en la tarjeta, vista compacta, buscador con sugerencias, horas sin programar, aviso de filas sin CURSO MANDANTE, Resumen por curso con Revisión (avisos aceptados en AVISOS ACEPTADOS), feriados completos y parciales, período de exámenes, TARDE lunes y jueves, cupos de salas, etc. Cada movimiento se guarda en el dashboard. | `frontend/src/planb/*.generado.js`, `frontend/scripts/generar-pantallas-plan-b.py`, `components/PantallaPlanB.jsx`, `/api/pantallas` |
| **Múltiples períodos.** Cada período (202710, 202720…) tiene sus propios dashboards, cursos y MAESTRO. Todos los registros de la base llevan su período y la base impide mezclar períodos. | migración `004_multi_periodo.sql`, `periodos.service.js`, `/api/periodos` |

"Enviar Datos" y "Enviar Pruebas" se reemplazaron por ACTUALIZAR MAESTRO. Los endpoints antiguos (`enviar-sheets`) siguen en el backend, pero la interfaz ya no los usa.

## Cómo funciona la sincronización

Por cada dashboard y cada celda del MAESTRO se guarda (tablas `maestro_estado_horas` y `maestro_estado_pruebas`):

- **maestro:** lo que tenía el MAESTRO la última vez que quedaron iguales;
- **base:** lo que tenía el dashboard en ese momento.

**Cargar Datos** deja el dashboard igual al MAESTRO y sincronizado. **ACTUALIZAR MAESTRO** envía las celdas cuyo contenido actual difiere de *base* y usa *maestro* para detectar ediciones ajenas. Si un dashboard nunca se sincronizó, el botón avisa cuántas celdas va a escribir y pide confirmación.

Los bloques que se repiten en varias vistas del dashboard (plan común, 5to-6to, …) cuentan una sola vez. Un bloque que no existe en el MAESTRO (19:30-20:20) no se envía, y se informa como advertencia.

## Pantallas del plan B

Las pantallas de horarios y de evaluaciones **se generan** desde las de Apps Script del plan B (`MAESTRO-DRIVE/respaldo-web`), así que se ven y funcionan igual y no se vuelven a separar:

```bash
python3 frontend/scripts/generar-pantallas-plan-b.py /ruta/a/MAESTRO-DRIVE
```

Hay que volver a ejecutarlo cada vez que cambie una pantalla del plan B, y luego hacer commit de `frontend/src/planb/*.generado.js`. El script agrega un adaptador y aplica unos pocos parches verificados; si el plan B cambió de forma que un parche ya no aplica, se detiene con error en vez de generar algo roto.

Qué cambia respecto del plan B:

- **De dónde leen:** los datos de los cursos (cohortes por plan, horas requeridas, disponibilidad, salas, JORNADA, bloques de examen…) vienen del MAESTRO (`web.horarios.datos` / `web.evaluaciones.datos`). El horario y las evaluaciones son los del **dashboard**. Si el MAESTRO no responde, se usa la última lectura guardada (tabla `maestro_datos`) y la pantalla lo avisa.
- **Dónde guardan:** cada movimiento (agregar, mover, quitar, Deshacer) se guarda al instante en el dashboard (`/api/pantallas/:id/horarios/celdas` y `/evaluaciones/celdas`). Recargar no descarta nada.
- **✎ sin enviar:** se compara con lo que hay en el MAESTRO según el estado de sincronización del dashboard.
- **ACTUALIZAR MAESTRO** de cada pantalla usa el de Render (solo horario o solo evaluaciones; incluye respaldo SQL y LOG CAMBIOS). El botón de arriba de la página envía ambos.
- **Avisos aceptados:** se guardan en la hoja AVISOS ACEPTADOS del MAESTRO del período, igual que el plan B.
- **MAESTRO modificado por fuera** (a mano o desde el plan B): al abrir, la pantalla avisa qué celdas cambiaron desde la última "Cargar Datos" y, mientras el dashboard no refleje todo el MAESTRO, **no borra aceptaciones de avisos** (podrían ser válidas para el MAESTRO actual). ACTUALIZAR MAESTRO avisa de las celdas que choquen.
- **Período cerrado:** la pantalla queda de solo lectura (no permite mover ni marcar feriados ni aceptar avisos).
- **Verificación:** con los mismos datos, el plan B original y las pantallas de Render dan lo mismo en todas las pestañas, el Resumen por curso, los avisos (claves y huellas) y el análisis de cada bloque y evaluación.
- **Feriados:** por período, en la tabla `feriados_periodo` (en el plan B están en las propiedades del script). Los que había en `dashboards.feriados` pasaron a su período (migración 006).

## Cargar Datos, ACTUALIZAR MAESTRO y Usar Respaldo

El **MAESTRO es la fuente de verdad**; la base SQL guarda un respaldo de él por período.

| Botón | Qué hace |
|---|---|
| **Cargar Datos** | Lee el MAESTRO del período: actualiza los cursos, completa semestres por plan y LC, y deja el dashboard con los horarios y evaluaciones del MAESTRO (reemplaza lo que tenía; avisa si hay cambios sin enviar). Si el período aún no tiene respaldo SQL, lo crea con el contenido del MAESTRO. |
| **⬆ ACTUALIZAR MAESTRO** | Envía al MAESTRO las celdas cambiadas y, en paralelo, las guarda en el respaldo SQL del período (con usuario e id del envío de LOG CAMBIOS). |
| **Usar Respaldo** | Reconstruye el dashboard desde el respaldo SQL, **sin leer el MAESTRO** (sirve si el MAESTRO se dañó o Apps Script no responde). Si el respaldo difiere del MAESTRO, esas celdas quedan como cambios sin enviar y ACTUALIZAR MAESTRO puede reponerlas. |

- Solo se leen las filas **mandantes** (las no mandantes son copias de su LC). Toda evaluación del MAESTRO se guarda: si al curso le falta la prueba de ese tipo, se crea.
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
2. **Render:** apunta el servicio a este repositorio, o copia los cambios al repositorio original. Las variables de entorno son las mismas (`APPSCRIPT_URL`, `APPSCRIPT_KEY`, `PERIODO_ACTUAL`, base de datos…), más `MAESTROS_POR_PERIODO` si hay más de un período con MAESTRO. Las migraciones (`003` a `006`) se aplican solas al iniciar. Si algún registro antiguo mezcla períodos, la 004 no falla: lo deja en el log como advertencia.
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

## Pendiente

Nada pendiente del plan B: las pantallas son las mismas. Al cambiar una pantalla del plan B, regenerar (ver "Pantallas del plan B").

La rama `diseño` del repositorio original (mayo de 2026) es anterior a `main` y no se incorporó.
