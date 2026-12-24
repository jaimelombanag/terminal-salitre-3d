#!/usr/bin/env python3
"""Convierte empresas/empresas_y_rutas_salitre.csv en frontend/public/empresas.json."""
import csv, json, re
from pathlib import Path

raiz = Path(__file__).resolve().parent.parent
empresas, rutas = [], set()
with open(raiz / 'empresas/empresas_y_rutas_salitre.csv', encoding='utf-8-sig') as f:
    for fila in csv.DictReader(f):
        nombre = fila['empresa'].split('(Autoboy')[0]          # nombre corto para la pantalla
        if nombre not in empresas:
            empresas.append(nombre)
        # "3 Rojo y 4 Verde" da una ruta en cada módulo; "Modulo Taquillas" no asigna ninguno.
        for modulo in re.findall(r'([1-4]) (?:Amarillo|Azul|Rojo|Verde)', fila['modulo']):
            rutas.add((empresas.index(nombre), fila['destino'], fila['departamento'], int(modulo) - 1))
destino = raiz / 'frontend/public/empresas.json'
destino.write_text(json.dumps({'empresas': empresas, 'rutas': sorted(rutas)}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(len(empresas), 'empresas,', len(rutas), 'rutas,', len({r[0] for r in rutas}), 'con módulo')
