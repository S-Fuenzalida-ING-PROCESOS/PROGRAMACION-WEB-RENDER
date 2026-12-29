#!/usr/bin/env python3
"""
Genera backend/src/services/maestro-avisos.generado.js copiando TAL CUAL las
funciones que calculan topes y avisos en la implementación de Apps Script del
plan B (MAESTRO-DRIVE/respaldo-web/horarios/ProgramacionHorarios.html).

Así la web de Render y el plan B calculan las mismas claves y huellas de aviso
y comparten la hoja AVISOS ACEPTADOS del MAESTRO.

Uso:  python3 scripts/generar-avisos-plan-b.py /ruta/a/MAESTRO-DRIVE
Volver a ejecutarlo cada vez que cambien esas reglas en el plan B.
"""
import re
import sys
from pathlib import Path

CONSTANTES = ['PROTEGIDOS_GRUPOS', 'TIPOS', 'TIPO_NOMBRE', 'TIPO_CORTO', 'DIAS', 'DIAS_CORTO', 'PC']
FUNCIONES = [
    'norm', 'min', 'hora', 'bloque', 'bloqueTxt', 'cohortLabel', 'planesCorto', 'planesComunes', 'pk',
    'nombreCurso', 'clonar', 'firmaDia', 'gruposCurso', 'usados', 'cohorteComun', 'mismaLC', 'claveSala',
    'salaDe', 'docentes', 'interseccion', 'dispPara', 'disponible', 'textoDisp', 'protegido', 'calcularPlaced',
    'evaluarBloque', 'analizar', 'validarDistribucion', 'dispIdeal', 'rangos', 'fmtSlots', 'nombreDocente',
    'detalleJornada', 'claveRev', 'hashTxt', 'avisosCurso', 'textoAviso', 'huellaAviso', 'registroAviso',
    'avisoAceptado', 'claveAceptada', 'estadoCurso',
]


def extraer_funcion(src, nombre):
    m = re.search(r'^(?:async )?function ' + re.escape(nombre) + r'\(', src, re.M)
    if not m:
        raise SystemExit(f'No se encontró la función {nombre}')
    i = m.start()
    # comentario /** … */ inmediatamente anterior
    antes = src[:i].rstrip()
    if antes.endswith('*/'):
        j = antes.rfind('/**')
        if j >= 0 and src[j:i].count('\n\n') == 0:
            i = j
    # cuerpo: contar llaves desde la primera "{" después de la firma
    k = src.index('{', m.end())
    prof = 0
    p = k
    while True:
        ch = src[p]
        if ch == '{':
            prof += 1
        elif ch == '}':
            prof -= 1
            if prof == 0:
                break
        elif ch in '\'"`':
            q = ch
            p += 1
            while src[p] != q:
                if src[p] == '\\':
                    p += 1
                elif q == '`' and src[p] == '$' and src[p + 1] == '{':
                    # plantilla con ${…}: saltar el bloque interno
                    d = 0
                    while True:
                        if src[p] == '{':
                            d += 1
                        elif src[p] == '}':
                            d -= 1
                            if d == 0:
                                break
                        p += 1
                p += 1
        elif src.startswith('//', p):
            p = src.index('\n', p)
            continue
        elif src.startswith('/*', p):
            p = src.index('*/', p) + 1
        p += 1
    return src[i:p + 1]


def extraer_constante(src, nombre):
    m = re.search(r'^const ' + re.escape(nombre) + r' = .*?;$', src, re.M | re.S)
    if not m:
        raise SystemExit(f'No se encontró la constante {nombre}')
    return m.group(0)


def main():
    raiz = Path(sys.argv[1] if len(sys.argv) > 1 else '../maestro-drive')
    html = (raiz / 'respaldo-web/horarios/ProgramacionHorarios.html').read_text(encoding='utf-8').replace('\r\n', '\n')
    script = html[html.index('<script>') + len('<script>'):html.rindex('</script>')]
    partes = [extraer_constante(script, c) for c in CONSTANTES] + [extraer_funcion(script, f) for f in FUNCIONES]
    salida = f"""// ============================================================================
// ARCHIVO GENERADO por backend/scripts/generar-avisos-plan-b.py. NO EDITAR.
// Copia exacta de las reglas de topes y avisos de la implementación de Apps
// Script del plan B (MAESTRO-DRIVE/respaldo-web/horarios/ProgramacionHorarios.html),
// para que la web de Render calcule las mismas claves y huellas de aviso y
// comparta con el plan B la hoja AVISOS ACEPTADOS del MAESTRO.
// Usar desde maestro-revision.logic.js.
// ============================================================================

let S = null;
export function fijarEstado(estado) {{ S = estado; }}

{chr(10).join(partes)}

export {{
  {', '.join(CONSTANTES)},
  {', '.join(FUNCIONES)},
}};
"""
    destino = Path(__file__).resolve().parent.parent / 'src/services/maestro-avisos.generado.js'
    destino.write_text(salida, encoding='utf-8')
    print(f'Generado {destino} ({len(FUNCIONES)} funciones)')


if __name__ == '__main__':
    main()
