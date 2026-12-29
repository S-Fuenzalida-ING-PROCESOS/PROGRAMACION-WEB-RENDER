import { describe, it, expect } from 'vitest';
import {
  normalizarCodigoPeriodo, urlAppScriptValida, parsearMaestrosPorPeriodo, maestrosConfigurados,
  urlMaestroPeriodo, evaluarPeriodoEditable,
} from '../src/utils/periodo-utils.js';

const URL_A = 'https://script.google.com/macros/s/AAA/exec';
const URL_B = 'https://script.google.com/macros/s/BBB/exec';

describe('periodo-utils', () => {
  it('valida códigos de período', () => {
    expect(normalizarCodigoPeriodo(' 202710 ')).toBe('202710');
    expect(normalizarCodigoPeriodo('2027-10 Otoño')).toBe('');
    expect(normalizarCodigoPeriodo('2027-10 Otono')).toBe('2027-10 Otono');
    expect(normalizarCodigoPeriodo("x';drop")).toBe('');
    expect(normalizarCodigoPeriodo('')).toBe('');
  });

  it('solo acepta URL https de Apps Script', () => {
    expect(urlAppScriptValida(URL_A)).toBe(true);
    expect(urlAppScriptValida('http://script.google.com/x')).toBe(false);
    expect(urlAppScriptValida('https://evil.com/script.google.com')).toBe(false);
    expect(urlAppScriptValida('nada')).toBe(false);
  });

  it('lee MAESTROS_POR_PERIODO como lista o JSON', () => {
    const a = parsearMaestrosPorPeriodo(`202720=${URL_A}; 202810=${URL_B};malo=http://x`);
    expect([...a.mapa.keys()]).toEqual(['202720', '202810']);
    expect(a.errores).toHaveLength(1);
    const b = parsearMaestrosPorPeriodo(JSON.stringify({ 202720: URL_A }));
    expect(b.mapa.get('202720')).toBe(URL_A);
    expect(parsearMaestrosPorPeriodo('{malo').errores).toHaveLength(1);
  });

  it('el período actual usa APPSCRIPT_URL y los demás MAESTROS_POR_PERIODO', () => {
    const env = { PERIODO_ACTUAL: '202710', APPSCRIPT_URL: URL_A, MAESTROS_POR_PERIODO: `202720=${URL_B}` };
    expect([...maestrosConfigurados(env).keys()].sort()).toEqual(['202710', '202720']);
    expect(urlMaestroPeriodo('202710', env)).toBe(URL_A);
    expect(urlMaestroPeriodo('202720', env)).toBe(URL_B);
    expect(urlMaestroPeriodo('202810', env)).toBeNull();
    expect(urlMaestroPeriodo(null, env)).toBe(URL_A);
  });

  it('un período es editable si está abierto y tiene MAESTRO', () => {
    const env = { PERIODO_ACTUAL: '202710', APPSCRIPT_URL: URL_A };
    expect(evaluarPeriodoEditable({ codigo: '202710', estado: 'abierto' }, env).editable).toBe(true);
    expect(evaluarPeriodoEditable({ codigo: '202710', estado: 'cerrado' }, env).motivo).toMatch(/cerrado/);
    expect(evaluarPeriodoEditable({ codigo: '202720', estado: 'abierto' }, env).motivo).toMatch(/MAESTRO/);
    expect(evaluarPeriodoEditable(null, env).editable).toBe(false);
  });
});
