import { describe, it, expect } from 'vitest';
import {
  BLOQUES_WEB, normHora, numeroDia, fechaISO, cohortesAEspecialidades,
  estadoHorasDesdeDatos, celdasHorasDesdeRegistros, calcularCambiosHoras, bloquesVacios,
  tokenPrueba, estadoPruebasDesdeDatos, celdasPruebasDesdeRegistros, calcularCambiosPruebas,
} from '../src/services/maestro-sync.logic.js';

describe('utilidades', () => {
  it('normaliza horas, días y fechas', () => {
    expect(normHora('08:30:00')).toBe('8:30');
    expect(normHora('10:30')).toBe('10:30');
    expect(numeroDia('Miércoles')).toBe(3);
    expect(fechaISO(new Date(2027, 2, 9))).toBe('2027-03-09');
    expect(fechaISO('2027-03-09T03:00:00.000Z')).toBe('2027-03-09');
  });

  it('no incluye el bloque 19:30-20:20, que no existe en el MAESTRO', () => {
    expect(BLOQUES_WEB.map((b) => b.inicio)).not.toContain('19:30');
    expect(BLOQUES_WEB).toHaveLength(11);
  });

  it('convierte cohortes por plan al formato de Render', () => {
    const r = cohortesAEspecialidades([
      { major: 'PLAN COMÚN', num: 2, suf: '' },
      { major: 'ICI', num: 6, suf: '', planes: ['PE2027'] },
      { major: 'IOC', num: 9, suf: 'E', planes: null },
    ]);
    expect(r).toEqual([
      { nombre: 'PLAN COMUN', semestre: '2' },
      { nombre: 'ICI', semestre: '6', planes: ['PE2027'] },
      { nombre: 'IOC', semestre: '9E' },
    ]);
  });
});

describe('horarios', () => {
  const datos = {
    courses: [{ codigo: 'ICI3301', seccion: '1', row: 12, sched: { 1: { CLAS: [0, 1], AYUD: [], LABT: [] }, 2: { CLAS: [], AYUD: [], LABT: [] }, 3: { CLAS: [], AYUD: [6], LABT: [] }, 4: { CLAS: [], AYUD: [], LABT: [] }, 5: { CLAS: [], AYUD: [], LABT: [] } } }],
  };
  // Como las guarda Render: un registro por bloque y por vista espejada
  const filas = (lunesInicio) => [
    ...['plan_comun', '5to_6to'].flatMap(() => [
      { codigo: 'ICI3301', seccion: '1', tipo_hora: 'CLASE', dia_semana: 'Lunes', hora_inicio: `${lunesInicio[0]}:00` },
      { codigo: 'ICI3301', seccion: '1', tipo_hora: 'CLASE', dia_semana: 'Lunes', hora_inicio: `${lunesInicio[1]}:00` },
    ]),
    { codigo: 'ICI3301', seccion: '1', tipo_hora: 'AYUDANTIA', dia_semana: 'Miércoles', hora_inicio: '14:30:00' },
  ];
  const maestro = estadoHorasDesdeDatos(datos);
  const base = celdasHorasDesdeRegistros(filas(['08:30', '09:30'])).celdas;
  const estado = new Map([...maestro].map(([k, v]) => [k, { maestro: v, base: base.get(k) || bloquesVacios() }]));
  const filasMaestro = new Map([['ICI3301|1', 12]]);

  it('sin movimientos no hay nada que enviar (los bloques espejados cuentan una vez)', () => {
    expect(calcularCambiosHoras({ actual: base, estado, filas: filasMaestro })).toEqual([]);
  });

  it('un movimiento envía solo la celda cambiada, con el original del MAESTRO', () => {
    const actual = celdasHorasDesdeRegistros(filas(['10:30', '11:30'])).celdas;
    expect(calcularCambiosHoras({ actual, estado, filas: filasMaestro })).toEqual([{
      courseId: '12', codigo: 'ICI3301', seccion: '1', dia: 1,
      bloques: { CLAS: [2, 3], AYUD: [], LABT: [] },
      original: { CLAS: [0, 1], AYUD: [], LABT: [] },
    }]);
  });

  it('avisa (y no envía) bloques que no existen en el MAESTRO', () => {
    const r = celdasHorasDesdeRegistros([{ codigo: 'X', seccion: '1', tipo_hora: 'CLASE', dia_semana: 'Lunes', hora_inicio: '19:30:00' }]);
    expect(r.celdas.size).toBe(0);
    expect(r.advertencias).toHaveLength(1);
  });
});

describe('evaluaciones', () => {
  const datos = {
    courses: [{ id: '12', codigo: 'ICI3301', seccion: '1' }],
    evals: [
      { courseId: '12', date: '2027-03-02', type: 'CLAS', token: 'CLAS 10:30-12:20' },
      { courseId: '12', date: '2027-03-02', type: 'OTRO', token: 'nota manual' },
    ],
  };
  const maestro = estadoPruebasDesdeDatos(datos);
  const fila = (fecha) => ({ codigo: 'ICI3301', seccion: '1', tipo_prueba: 'CLASE', fecha, hora_inicio: '10:30:00', hora_fin: '12:20:00' });

  it('arma los tokens del MAESTRO', () => {
    expect(tokenPrueba('EXAMEN', null, null)).toBe('EXAM');
    expect(tokenPrueba('LAB/TALLER', '08:30:00', '10:20:00')).toBe('LAB/TALLER 8:30-10:20');
    expect(maestro.get('ICI3301|1|2027-03-02')).toEqual(['CLAS 10:30-12:20']);
  });

  it('mover una evaluación de fecha cambia dos celdas', () => {
    const base = celdasPruebasDesdeRegistros([fila(new Date(2027, 2, 2))]).celdas;
    const estado = new Map([...maestro].map(([k, v]) => [k, { maestro: v, base: base.get(k) || [] }]));
    expect(calcularCambiosPruebas({ actual: base, estado, filas: new Map() })).toEqual([]);
    const actual = celdasPruebasDesdeRegistros([fila(new Date(2027, 2, 4))]).celdas;
    const cambios = calcularCambiosPruebas({ actual, estado, filas: new Map([['ICI3301|1', 12]]) });
    expect(cambios).toEqual([
      { courseId: '12', codigo: 'ICI3301', seccion: '1', date: '2027-03-02', tokens: [], original: ['CLAS 10:30-12:20'] },
      { courseId: '12', codigo: 'ICI3301', seccion: '1', date: '2027-03-04', tokens: ['CLAS 10:30-12:20'], original: [] },
    ]);
  });
});

describe('texto de celda para el respaldo SQL', () => {
  it('junta bloques consecutivos y ordena por hora', async () => {
    const { textoCeldaHoras, textoCeldaPruebas } = await import('../src/services/maestro-sync.logic.js');
    expect(textoCeldaHoras({ CLAS: [3, 2], AYUD: [6], LABT: [0, 1, 9] }))
      .toBe('LAB/TALLER 8:30-10:20, CLAS 10:30-12:20, AYUD 14:30-15:20, LAB/TALLER 17:30-18:20');
    expect(textoCeldaHoras({ CLAS: [], AYUD: [], LABT: [] })).toBe('');
    expect(textoCeldaPruebas(['CLAS 10:30-12:20', ' EXAM ', ''])).toBe('CLAS 10:30-12:20, EXAM');
  });
});

describe('tokens de evaluación', () => {
  it('reconoce tipo y horas', async () => {
    const { parsearToken, tokenPrueba } = await import('../src/services/maestro-sync.logic.js');
    expect(parsearToken('CLAS 10:30-12:20')).toEqual({ type: 'CLAS', inicio: '10:30', fin: '12:20' });
    expect(parsearToken('LAB/TALLER 08:30-09:20')).toEqual({ type: 'LABT', inicio: '8:30', fin: '9:20' });
    expect(parsearToken('TARDE')).toEqual({ type: 'TARDE', inicio: '', fin: '' });
    expect(parsearToken('EXAM 9:00-11:00')).toEqual({ type: 'EXAM', inicio: '9:00', fin: '11:00' });
    expect(parsearToken('Prueba recuperativa')).toBeNull();
    // ida y vuelta con el token que se envía al MAESTRO
    const p = parsearToken(tokenPrueba('LAB/TALLER', '14:30:00', '16:20:00'));
    expect(p).toEqual({ type: 'LABT', inicio: '14:30', fin: '16:20' });
  });
});
