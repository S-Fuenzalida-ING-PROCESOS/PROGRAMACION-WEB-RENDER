import { describe, it, expect } from 'vitest';
import { revisar, avisosPorAceptar, aceptacionesDeCurso } from '../src/services/maestro-revision.logic.js';

const BLOQUES = ['8:30', '9:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:30', '17:30', '18:30']
  .map((i) => ({ inicio: i, fin: i.replace(/:30$/, ':20').replace(/^(\d+)/, (h) => String(Number(h) + 1)) }));
const vacio = () => ({ CLAS: [], AYUD: [], LABT: [] });
const sched = (dia, clas) => { const s = { 1: vacio(), 2: vacio(), 3: vacio(), 4: vacio(), 5: vacio() }; s[dia].CLAS = clas; return s; };
const curso = (id, codigo, sc) => ({
  id, row: Number(id), codigo, seccion: '1', titulo: `Curso ${codigo}`, area: '', lc: '',
  cohorts: [{ major: 'ICI', label: 'ICI', num: 5, suf: '', token: '5', planes: null }],
  req: { CLAS: 2, AYUD: 0, LABT: 0 }, sched: sc, salas: {}, disp: null,
  prof1: { rut: `R${id}`, nombre: `Prof ${id}` }, prof2: { rut: '', nombre: '' }, labtRuts: [], labtNombre: '', soloLab: false,
  distribucion: '', jornada: false, issues: [],
});
const datos = (revisiones = []) => ({
  bloques: BLOQUES, protegidos: {}, salasNoExclusivas: [], dispPorRut: {}, jornadaRuts: [], jornadaFranjas: [], revisiones,
  courses: [curso('10', 'ICI100', sched(1, [0, 1])), curso('11', 'ICI200', sched(1, [1, 2]))],
});
const celdas = (mapa) => new Map(Object.entries(mapa));

describe('maestro-revision.logic', () => {
  it('detecta el tope y el dashboard igual al MAESTRO', () => {
    const r = revisar(datos(), null);
    expect(r.igualAlMaestro).toBe(true);
    const c = r.cursos.find((x) => x.codigo === 'ICI100');
    expect(c.avisos.map((a) => a.clave)).toEqual(['TOPE|ICI200|1']);
    expect(c.hayError).toBe(true);
    expect(c.horario).toEqual([{ dia: 'Lun', texto: 'CLAS 8:30-10:20' }]);
    expect(r.kpis).toMatchObject({ secciones: 2, conError: 2 });
  });

  it('acepta con la huella del dashboard y la invalida si se mueven sus casillas', () => {
    const lista = avisosPorAceptar(datos(), null, 'ICI100|1');
    expect(lista).toHaveLength(1);
    const reg = { ...lista[0], fecha: 'hoy', usuario: 'Render: Seba' };
    const r = revisar(datos([reg]), null);
    expect(r.cursos.find((x) => x.codigo === 'ICI100').todoAceptado).toBe(true);
    expect(r.vencidas).toEqual([]);

    // Se mueve ICI200 en el dashboard (ya no topa): el MAESTRO sigue igual
    const dash = celdas({ 'ICI100|1|1': { CLAS: [0, 1], AYUD: [], LABT: [] }, 'ICI200|1|2': { CLAS: [1, 2], AYUD: [], LABT: [] } });
    const r2 = revisar(datos([reg]), dash);
    expect(r2.igualAlMaestro).toBe(false);
    expect(r2.cursos.find((x) => x.codigo === 'ICI100').avisos).toEqual([]);
    expect(r2.vencidas).toEqual([]); // no se limpia mientras haya cambios sin enviar
  });

  it('informa aceptaciones vencidas cuando el dashboard es igual al MAESTRO', () => {
    const reg = { curso: 'ICI100|1', clave: 'TOPE|ICI200|1', huella: 'otra', fecha: '', usuario: '' };
    const r = revisar(datos([reg]), null);
    expect(r.vencidas).toEqual([{ curso: 'ICI100|1', clave: 'TOPE|ICI200|1' }]);
    expect(aceptacionesDeCurso(datos([reg]), 'ICI100|1')).toEqual([{ curso: 'ICI100|1', clave: 'TOPE|ICI200|1' }]);
    expect(avisosPorAceptar(datos(), null, 'NO|1')).toBeNull();
  });
});
