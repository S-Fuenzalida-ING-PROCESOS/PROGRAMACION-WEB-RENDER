import pool from "../db/pool.js";
import { callAppScript } from "./appscript.service.js";
import {
	procesarMaestrosYCrearHorarios,
	obtenerHorariosProgramables,
	obtenerPruebasProgramables,
} from "./maestros.service.js";
import { reevaluarConflictosDashboard } from "./conflict-detector.service.js";
import { reevaluarConflictosPruebasDashboard } from "./conflict-detector-pruebas.service.js";
import { BLOQUES, DIAS } from "../constants/horarios.js";
import { normalizarTexto, calcularHorariosDestino } from "../utils/horario-utils.js";
import { leerRespaldo, infoRespaldo } from "./respaldo-maestro.service.js";
import { asegurarPruebaProgramable } from "./pantallas-plan-b.service.js";
import { esMandante, buscarColumna } from "./maestros-parser.service.js";

const DIAS_RESPALDO = DIAS;

const TIPO_POR_ALIAS = {
	CLAS: "CLASE",
	CLASE: "CLASE",
	AYUD: "AYUDANTIA",
	AYUDANTIA: "AYUDANTIA",
	LABTALLER: "LAB/TALLER",
	"LAB/TALLER": "LAB/TALLER",
	LAB: "LAB/TALLER",
	EXAM: "EXAMEN",
	EXAMEN: "EXAMEN",
	TARDE: "TARDE",
};

function normalizarClaveCurso(valor) {
	return normalizarTexto(valor).replace(/[^A-Z0-9]/g, "");
}

function normalizarHora(hora) {
	if (hora == null) return null;
	const texto = String(hora).trim();
	const m = texto.match(/^(\d{1,2}):(\d{2})$/);
	if (!m) return null;
	const horas = Number(m[1]);
	const minutos = Number(m[2]);
	if (Number.isNaN(horas) || Number.isNaN(minutos)) return null;
	if (horas < 0 || horas > 23 || minutos < 0 || minutos > 59) return null;
	return `${horas}:${String(minutos).padStart(2, "0")}`;
}

function horaAMinutos(hora) {
	const normalizada = normalizarHora(hora);
	if (!normalizada) return null;
	const [h, m] = normalizada.split(":").map(Number);
	return h * 60 + m;
}

function parsearRangoHorario(rango) {
	const texto = String(rango ?? "").trim();
	const m = texto.match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
	if (!m) return null;
	const inicio = normalizarHora(m[1]);
	const fin = normalizarHora(m[2]);
	if (!inicio || !fin) return null;
	if ((horaAMinutos(fin) ?? -1) <= (horaAMinutos(inicio) ?? -1)) return null;
	return { inicio, fin };
}

function mapearTipo(aliasTipo) {
	const clave = normalizarTexto(aliasTipo).replace(/\s+/g, "");
	return TIPO_POR_ALIAS[clave] || null;
}

function parsearEntradasCelda(valor, { requiereHorario = false } = {}) {
	if (valor == null) return [];
	const texto = String(valor).trim();
	if (!texto) return [];

	const partes = texto
		.split(/,|\n|;/)
		.map((x) => x.trim())
		.filter(Boolean);

	const entradas = [];
	for (const parte of partes) {
		const m = parte.match(/^([A-Za-zÀ-ÿ/]+)\s*(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})?$/);
		if (!m) continue;

		const tipo = mapearTipo(m[1]);
		if (!tipo) continue;

		const rango = m[2] ? parsearRangoHorario(m[2]) : null;
		if (requiereHorario && !rango) continue;

		entradas.push({
			tipo,
			horaInicio: rango?.inicio ?? null,
			horaFin: rango?.fin ?? null,
		});
	}

	return entradas;
}

function expandirRangoABloques(horaInicio, horaFin) {
	const ini = horaAMinutos(horaInicio);
	const fin = horaAMinutos(horaFin);
	if (ini == null || fin == null || fin <= ini) return [];

	return BLOQUES.filter((b) => {
		const bIni = horaAMinutos(b.inicio);
		const bFin = horaAMinutos(b.fin);
		return bIni != null && bFin != null && bIni >= ini && bFin <= fin;
	});
}

function formatearFechaISO(date) {
	const yyyy = date.getFullYear();
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${yyyy}-${mm}-${dd}`;
}

function parsearFechaCabecera(cabecera) {
	const raw = String(cabecera ?? "").trim();
	if (!raw) return null;

	let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
	if (m) {
		const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
		return Number.isNaN(date.getTime()) ? null : formatearFechaISO(date);
	}

	m = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
	if (m) {
		const date = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
		return Number.isNaN(date.getTime()) ? null : formatearFechaISO(date);
	}

	if (!/[/-]|GMT|UTC|T\d{2}:\d{2}/i.test(raw)) {
		return null;
	}

	const date = new Date(raw);
	if (Number.isNaN(date.getTime())) return null;
	return formatearFechaISO(date);
}

function obtenerCampoPorAlias(fila, aliases) {
	for (const alias of aliases) {
		if (Object.prototype.hasOwnProperty.call(fila, alias)) {
			return fila[alias];
		}
	}

	const aliasesNormalizados = aliases.map((a) => normalizarTexto(a));
	for (const [key, value] of Object.entries(fila)) {
		const keyNormalizado = normalizarTexto(key);
		if (aliasesNormalizados.includes(keyNormalizado)) {
			return value;
		}
	}

	return undefined;
}

function obtenerClaveCursoFila(fila) {
	const llave = obtenerCampoPorAlias(fila, [
		"LLAVE Código- sec ",
		"LLAVE CÓDIGO- SEC",
		"LLAVE CODIGO- SEC",
		"LLAVE",
	]);

	if (llave != null && String(llave).trim() !== "") {
		return normalizarClaveCurso(llave);
	}

	const codigo = obtenerCampoPorAlias(fila, ["CODIGO", "CÓDIGO"]);
	const seccion = obtenerCampoPorAlias(fila, ["SECCIONES", "SECCION", "SECCIÓN"]);
	if (codigo == null || seccion == null) return null;
	return normalizarClaveCurso(`${codigo}${seccion}`);
}

function obtenerHorarioPreferente(especialidadesSemestres) {
	const objetivos = calcularHorariosDestino(especialidadesSemestres);
	return objetivos[0] || "plan_comun";
}

function extraerEntradasHorasDesdeMaestro(maestrosData) {
	const raw = [];

	for (const fila of maestrosData) {
		// Solo filas mandantes: las no mandantes son copias de su LC (igual que el plan B)
		if (!esMandante(buscarColumna(fila, "MANDANTE", "MANDA"))) continue;
		const claveCurso = obtenerClaveCursoFila(fila);
		if (!claveCurso) continue;

		for (const dia of DIAS_RESPALDO) {
			const diaSinAcento = dia
				.normalize("NFD")
				.replace(/[\u0300-\u036f]/g, "");

			const valorDia = obtenerCampoPorAlias(fila, [dia, diaSinAcento, dia.toUpperCase(), diaSinAcento.toUpperCase()]);
			const entradas = parsearEntradasCelda(valorDia, { requiereHorario: true });

			for (const entrada of entradas) {
				raw.push({
					claveCurso,
					dia,
					tipo: entrada.tipo,
					horaInicio: entrada.horaInicio,
					horaFin: entrada.horaFin,
				});
			}
		}
	}

	return raw;
}

function extraerEntradasPruebasDesdeMaestro(maestrosData) {
	const raw = [];

	for (const fila of maestrosData) {
		// Solo filas mandantes: las no mandantes son copias de su LC (igual que el plan B)
		if (!esMandante(buscarColumna(fila, "MANDANTE", "MANDA"))) continue;
		const claveCurso = obtenerClaveCursoFila(fila);
		if (!claveCurso) continue;
		const codigoFila = String(obtenerCampoPorAlias(fila, ["CODIGO", "CÓDIGO"]) ?? "").trim();
		const seccionFila = String(obtenerCampoPorAlias(fila, ["SECCIONES", "SECCION", "SECCIÓN"]) ?? "").trim();

		for (const [cabecera, valor] of Object.entries(fila)) {
			const fecha = parsearFechaCabecera(cabecera);
			if (!fecha) continue;

			const entradas = parsearEntradasCelda(valor, { requiereHorario: false });
			for (const entrada of entradas) {
				raw.push({
					claveCurso,
					codigo: codigoFila,
					seccion: seccionFila,
					fecha,
					tipo: entrada.tipo,
					horaInicio: entrada.horaInicio,
					horaFin: entrada.horaFin,
				});
			}
		}
	}

	return raw;
}

function construirIndiceHorasProgramables(horasProgramables) {
	const indice = new Map();

	for (const hp of horasProgramables) {
		const clave = normalizarClaveCurso(`${hp.codigo}${hp.seccion}`);
		const tipo = normalizarTexto(hp.tipo_hora);
		if (!indice.has(clave)) indice.set(clave, new Map());
		const porTipo = indice.get(clave);
		if (!porTipo.has(tipo)) porTipo.set(tipo, []);

		porTipo.get(tipo).push({
			...hp,
			horarioPreferente: obtenerHorarioPreferente(hp.especialidades_semestres),
			horariosObjetivo: calcularHorariosDestino(hp.especialidades_semestres),
		});
	}

	return indice;
}

function construirIndicePruebasProgramables(pruebasProgramables) {
	const indice = new Map();

	for (const pp of pruebasProgramables) {
		const clave = normalizarClaveCurso(`${pp.codigo}${pp.seccion}`);
		const tipo = normalizarTexto(pp.tipo_prueba);
		if (!indice.has(clave)) indice.set(clave, new Map());
		const porTipo = indice.get(clave);
		if (!porTipo.has(tipo)) porTipo.set(tipo, []);
		porTipo.get(tipo).push(pp);
	}

	return indice;
}

function mapearHorasARegistros(rawHoras, indiceHoras) {
	const registros = [];
	const advertencias = [];
	const seen = new Set();

	for (const entrada of rawHoras) {
		const porClave = indiceHoras.get(entrada.claveCurso);
		const candidatos = porClave?.get(normalizarTexto(entrada.tipo)) || [];
		if (candidatos.length === 0) {
			advertencias.push(`Hora ignorada: no existe horas_programables para ${entrada.claveCurso} (${entrada.tipo})`);
			continue;
		}

		const programable = candidatos[0];
		const bloques = expandirRangoABloques(entrada.horaInicio, entrada.horaFin);
		// Sin semestre conocido no hay vista destino: se usa la preferente y se
		// avisa, en vez de perder la hora sin decir nada.
		const destinos = programable.horariosObjetivo?.length ? programable.horariosObjetivo : [programable.horarioPreferente];
		if (!programable.horariosObjetivo?.length) {
			advertencias.push(`${entrada.claveCurso}: sin carrera/semestre conocido; se muestra en "${programable.horarioPreferente}".`);
		}

		if (bloques.length === 0) {
			advertencias.push(
				`Hora ignorada: rango ${entrada.horaInicio}-${entrada.horaFin} no coincide con bloques válidos (${entrada.claveCurso}, ${entrada.tipo}, ${entrada.dia})`
			);
			continue;
		}

		for (const bloque of bloques) {
			for (const horario of destinos) {
				const key = `${programable.id}|${entrada.dia}|${bloque.inicio}|${bloque.fin}|${horario}`;
				if (seen.has(key)) continue;
				seen.add(key);

				registros.push({
					horaProgramableId: programable.id,
					diaSemana: entrada.dia,
					horaInicio: bloque.inicio,
					horaFin: bloque.fin,
					horario,
				});
			}
		}
	}

	return { registros, advertencias };
}

function mapearPruebasARegistros(rawPruebas, indicePruebas) {
	const registros = [];
	const advertencias = [];
	const seen = new Set();

	for (const entrada of rawPruebas) {
		const porClave = indicePruebas.get(entrada.claveCurso);
		const candidatos = porClave?.get(normalizarTexto(entrada.tipo)) || [];
		if (candidatos.length === 0) {
			advertencias.push(`Prueba ignorada: no existe pruebas_programables para ${entrada.claveCurso} (${entrada.tipo})`);
			continue;
		}

		const programable = candidatos[0];
		const key = `${programable.id}|${entrada.fecha}|${entrada.horaInicio || ""}|${entrada.horaFin || ""}`;
		if (seen.has(key)) continue;
		seen.add(key);

		registros.push({
			pruebaProgramableId: programable.id,
			fecha: entrada.fecha,
			horaInicio: entrada.horaInicio,
			horaFin: entrada.horaFin,
		});
	}

	return { registros, advertencias };
}

/**
 * Reemplaza horas y evaluaciones del dashboard en una sola transacción, con
 * inserciones por lotes.
 */
export async function reemplazarRegistrosDashboard(dashboardId, registrosHoras, registrosPruebas) {
	const LOTE = 400;
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query(`DELETE FROM pruebas_registradas WHERE dashboard_id = $1`, [dashboardId]);
		await client.query(`DELETE FROM horas_registradas WHERE dashboard_id = $1`, [dashboardId]);
		for (let i = 0; i < registrosHoras.length; i += LOTE) {
			const valores = [dashboardId];
			const tuplas = registrosHoras.slice(i, i + LOTE).map((r) => {
				valores.push(r.horaProgramableId, r.diaSemana, r.horaInicio, r.horaFin, r.horario);
				const n = valores.length;
				return `($${n - 4}, $1, $${n - 3}, $${n - 2}, $${n - 1}, $${n}, (SELECT periodo FROM dashboards WHERE id = $1))`;
			});
			await client.query(
				`INSERT INTO horas_registradas (hora_programable_id, dashboard_id, dia_semana, hora_inicio, hora_fin, horario, periodo)
				 VALUES ${tuplas.join(", ")}`,
				valores
			);
		}
		for (let i = 0; i < registrosPruebas.length; i += LOTE) {
			const valores = [dashboardId];
			const tuplas = registrosPruebas.slice(i, i + LOTE).map((r) => {
				valores.push(r.pruebaProgramableId, r.fecha, r.horaInicio || null, r.horaFin || null);
				const n = valores.length;
				return `($${n - 3}, $1, $${n - 2}, $${n - 1}, $${n}, (SELECT periodo FROM dashboards WHERE id = $1))`;
			});
			await client.query(
				`INSERT INTO pruebas_registradas (prueba_programable_id, dashboard_id, fecha, hora_inicio, hora_fin, periodo)
				 VALUES ${tuplas.join(", ")}`,
				valores
			);
		}
		await client.query("COMMIT");
	} catch (err) {
		await client.query("ROLLBACK").catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}

async function obtenerMaestrosDesdeAppScript(periodo) {
	// Cada período lee su propio MAESTRO (utils/periodo-utils.js)
	const resultString = await callAppScript("maestro.listar", {}, { periodo });

	let maestrosData;
	try {
		maestrosData = JSON.parse(resultString);
	} catch (error) {
		throw new Error(`No se pudo parsear la respuesta de maestro.listar: ${error.message}`);
	}

	if (!Array.isArray(maestrosData)) {
		throw new Error("La respuesta de maestro.listar no es un array");
	}

	return maestrosData;
}

/**
 * Reemplaza las horas y pruebas del dashboard por las entradas dadas
 * (rawHoras / rawPruebas, mismo formato que se extrae de las celdas del
 * MAESTRO) y recalcula conflictos. Usa los cursos ya cargados del período.
 */
async function restaurarDashboard(id, periodo, rawHoras, rawPruebas) {
	// 1) Mapeo de horas a los cursos del período
	const horasProgramablesResult = await pool.query(
		`SELECT id, codigo, seccion, tipo_hora, especialidades_semestres
		 FROM horas_programables
		 WHERE periodo = $1`,
		[periodo]
	);
	const indiceHoras = construirIndiceHorasProgramables(horasProgramablesResult.rows);
	const { registros: registrosHoras, advertencias: advertenciasHoras } = mapearHorasARegistros(rawHoras, indiceHoras);

	// 2) El MAESTRO es la fuente de verdad: toda evaluación que tenga se guarda.
	//    Si al curso le falta la prueba programable de ese tipo, se crea (antes
	//    se perdían en silencio). Ya no se regenera el calendario de pruebas
	//    aquí, porque borraba evaluaciones que el MAESTRO sí tiene.
	const faltantes = new Map();
	for (const e of rawPruebas) {
		if (!e.codigo || !e.seccion) continue;
		const tipo = normalizarTexto(e.tipo);
		faltantes.set(`${e.codigo}|${e.seccion}|${tipo}`, { codigo: e.codigo, seccion: e.seccion, tipo });
	}
	for (const f of faltantes.values()) {
		await asegurarPruebaProgramable(periodo, f.codigo, f.seccion, f.tipo);
	}
	const pruebasProgramablesResult = await pool.query(
		`SELECT id, codigo, seccion, tipo_prueba
		 FROM pruebas_programables
		 WHERE periodo = $1`,
		[periodo]
	);
	const indicePruebas = construirIndicePruebasProgramables(pruebasProgramablesResult.rows);
	const { registros: registrosPruebas, advertencias: advertenciasPruebas } = mapearPruebasARegistros(
		rawPruebas,
		indicePruebas
	);

	// 3) Todo preparado: se reemplaza el contenido del dashboard en UNA
	//    transacción (si algo falla, el dashboard queda como estaba)
	await reemplazarRegistrosDashboard(id, registrosHoras, registrosPruebas);
	const horasRestauradas = registrosHoras.length;
	const pruebasRestauradas = registrosPruebas.length;
	const resultadoCalendario = null;

	// 4) Recalcular conflictos
	const conflictosHoras = await reevaluarConflictosDashboard(id);
	const conflictosPruebas = await reevaluarConflictosPruebasDashboard(id);

	const horarios = await obtenerHorariosProgramables(periodo);
	const pruebas = await obtenerPruebasProgramables(periodo);

	return {
		horasRestauradas,
		pruebasRestauradas,
		pruebasCalendarioCreadas: resultadoCalendario?.pruebasCreadas?.length || 0,
		pruebasCalendarioEliminadas: resultadoCalendario?.eliminadas?.length || 0,
		conflictosHoras: conflictosHoras?.horasConConflictos || 0,
		conflictosPruebas: conflictosPruebas?.pruebasConConflictos || 0,
		advertencias: [...advertenciasHoras, ...advertenciasPruebas],
		horarios,
		pruebas,
	};
}

async function periodoDeDashboardId(dashboardId) {
	const id = Number(dashboardId);
	if (!Number.isInteger(id) || id <= 0) {
		throw new Error("dashboardId inválido");
	}
	const dashResult = await pool.query(
		`SELECT periodo FROM dashboards WHERE id = $1`,
		[id]
	);
	if (dashResult.rows.length === 0) {
		throw new Error("Dashboard no encontrado");
	}
	return { id, periodo: dashResult.rows[0].periodo };
}

/**
 * CARGAR DATOS: lee el MAESTRO del período (fuente de verdad), actualiza los
 * cursos del período y deja el dashboard con los horarios y evaluaciones que
 * tiene el MAESTRO.
 */
export async function cargarDashboardDesdeMaestro(dashboardId, { antesDeRestaurar = null } = {}) {
	const { id, periodo } = await periodoDeDashboardId(dashboardId);

	// 1) Leer MAESTRO desde App Script
	const maestrosData = await obtenerMaestrosDesdeAppScript(periodo);

	// 2) Extraer horarios y evaluaciones de las celdas (antes de mutar BD)
	const rawHoras = extraerEntradasHorasDesdeMaestro(maestrosData);
	const rawPruebas = extraerEntradasPruebasDesdeMaestro(maestrosData);

	// 3) Actualizar/crear los cursos del período
	const horariosCreados = await procesarMaestrosYCrearHorarios(maestrosData, periodo);

	// 4) Antes de ubicar las horas: completar los cursos (semestres por plan de
	//    estudio, LC). Sin eso, los cursos sin semestre en la hoja MAESTRO no
	//    tienen vista donde mostrarse.
	const previo = antesDeRestaurar ? await antesDeRestaurar(periodo) : null;

	// 5) Dejar el dashboard igual al MAESTRO
	const r = await restaurarDashboard(id, periodo, rawHoras, rawPruebas);
	return {
		...r,
		previo,
		maestrosProcesados: maestrosData.length,
		horariosProgramablesProcesados: horariosCreados.creados ?? 0,
		desactivados: horariosCreados.detalleDesactivados || [],
	};
}

/** Compatibilidad: nombre anterior de cargarDashboardDesdeMaestro. */
export const usarRespaldoDesdeHoja = cargarDashboardDesdeMaestro;

/**
 * USAR RESPALDO: reconstruye el dashboard desde el respaldo SQL del período
 * (lo último que la web dejó escrito en el MAESTRO), SIN leer el MAESTRO.
 * Usa los cursos del período ya cargados en la base.
 */
export async function usarRespaldoSQL(dashboardId) {
	const { id, periodo } = await periodoDeDashboardId(dashboardId);

	const cursos = await pool.query(
		`SELECT count(*)::int AS n FROM horas_programables WHERE periodo = $1`,
		[periodo]
	);
	if (!cursos.rows[0]?.n) {
		throw Object.assign(new Error(`El período "${periodo}" no tiene cursos cargados en la base. Usa "Cargar Datos" al menos una vez.`), { status: 400 });
	}

	const respaldo = await leerRespaldo(periodo);
	if (!respaldo.horas.length && !respaldo.pruebas.length) {
		throw Object.assign(new Error(`No hay respaldo guardado para el período "${periodo}". Se crea con la primera "Cargar Datos" y se actualiza con cada ACTUALIZAR MAESTRO.`), { status: 400 });
	}

	const rawHoras = [];
	for (const h of respaldo.horas) {
		const dia = DIAS_RESPALDO[Number(h.dia) - 1];
		if (!dia) continue;
		const claveCurso = normalizarClaveCurso(`${h.codigo}${h.seccion}`);
		for (const e of parsearEntradasCelda(h.texto, { requiereHorario: true })) {
			rawHoras.push({ claveCurso, dia, tipo: e.tipo, horaInicio: e.horaInicio, horaFin: e.horaFin });
		}
	}
	const rawPruebas = [];
	for (const p of respaldo.pruebas) {
		const claveCurso = normalizarClaveCurso(`${p.codigo}${p.seccion}`);
		for (const e of parsearEntradasCelda(p.texto, { requiereHorario: false })) {
			rawPruebas.push({ claveCurso, codigo: p.codigo, seccion: p.seccion, fecha: p.fecha, tipo: e.tipo, horaInicio: e.horaInicio, horaFin: e.horaFin });
		}
	}

	const r = await restaurarDashboard(id, periodo, rawHoras, rawPruebas);
	return { ...r, advertencias: [...new Set(r.advertencias)], respaldo: await infoRespaldo(periodo) };
}
