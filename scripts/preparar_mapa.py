#!/usr/bin/env python3
"""Convierte datos de OpenStreetMap (ODbL) en frontend/public/terminal.json.

Uso: python3 scripts/preparar_mapa.py [osm.json]
Sin argumento, consulta la API Overpass. Coordenadas: metros (x=este, z=sur) desde el centroide.
"""
import json, math, sys, urllib.parse, urllib.request
from pathlib import Path

LAT0, LON0 = 4.653922, -74.114611
ESTACION = 1324736700   # límite de la Terminal Salitre en OSM
EDIFICIO = 24508948     # edificio principal

# Zona privada: contorno trazado sobre una vista satelital (norte arriba), en píxeles de esa imagen.
# Se pasa a metros con dos puntos de control (cubiertas de lavado y bahía de taxis).
ZONA_PX = [(380,100),(420,125),(425,170),(400,215),(350,270),(300,340),(270,390),(268,425),(290,465),(330,500),
           (385,520),(430,550),(450,600),(445,650),(435,700),(445,745),(480,800),(530,840),(600,870),(650,910),
           (680,960),(682,1030),(670,1070),(640,1080),(590,1075),(530,1045),(470,1015),(400,990),(360,955),
           (330,900),(270,820),(200,720),(130,610),(90,540),(75,470),(75,400),(95,330),(140,260),(200,190),
           (260,130),(320,100)]
SERVICIOS_PX = {'Lavaderos': (470, 865), 'Cambio de aceite': (545, 930), 'Parqueadero': (270, 640)}


def de_imagen(p):
    return (round((362 + (p[0] - 292) * 0.8316 - 800) / 2, 2), round((553 + (p[1] - 142) * 0.8316 - 800) / 2, 2))


def descargar():
    q = f'[out:json][timeout:60];(way(around:450,{LAT0},{LON0}););out geom;'
    req = urllib.request.Request('https://overpass-api.de/api/interpreter',
                                 data=urllib.parse.urlencode({'data': q}).encode(),
                                 headers={'User-Agent': 'generic-map-client/1.0'})
    return json.load(urllib.request.urlopen(req, timeout=90))


def xz(p):
    return (round((p['lon'] - LON0) * 111320 * math.cos(math.radians(LAT0)), 2),
            round((LAT0 - p['lat']) * 110574, 2))


def dentro(pt, poly):
    x, z = pt
    r = False
    for (x1, z1), (x2, z2) in zip(poly, poly[1:] + poly[:1]):
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
            r = not r
    return r


def dist_seg(p, a, b):
    ax, az = a
    dx, dz = b[0] - ax, b[1] - az
    t = max(0, min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / ((dx * dx + dz * dz) or 1)))
    return math.hypot(p[0] - ax - t * dx, p[1] - az - t * dz)


data = json.load(open(sys.argv[1])) if len(sys.argv) > 1 else descargar()
ways = [e for e in data['elements'] if e['type'] == 'way' and e.get('geometry')]
limite = next([xz(p) for p in w['geometry']] for w in ways if w['id'] == ESTACION)


def cerca_limite(p):
    return dentro(p, limite) or min(dist_seg(p, a, b) for a, b in zip(limite, limite[1:])) < 14


out = {'limite': limite, 'edificios': [], 'verdes': [], 'parqueaderos': [], 'calles': [],
       'nodos': [], 'tramos': [],
       'plazas': [], 'canales': [], 'hileras': [],
       'privada': [de_imagen(p) for p in ZONA_PX],
       'servicios': [{'nombre': n, 'pos': de_imagen(p)} for n, p in SERVICIOS_PX.items()]}
idx = {}


def nodo(p):
    if p not in idx:
        idx[p] = len(out['nodos'])
        out['nodos'].append(p)
    return idx[p]


for w in ways:
    t = w.get('tags', {})
    pts = [xz(p) for p in w['geometry']]
    if 'building' in t:
        tipo = 'terminal' if w['id'] == EDIFICIO else ('interno' if dentro(pts[0], limite) else 'contexto')
        niveles = int(float(t.get('building:levels', 0) or 0))
        out['edificios'].append({'tipo': tipo, 'niveles': niveles, 'nombre': t.get('name', ''), 'pts': pts})
    elif t.get('landuse') in ('grass', 'forest') or t.get('leisure') == 'park':
        out['verdes'].append(pts)
    elif t.get('highway') == 'pedestrian' and t.get('area') == 'yes':
        out['plazas'].append(pts)
    elif t.get('waterway') == 'canal':
        out['canales'].append(pts)
    elif t.get('natural') == 'tree_row':
        out['hileras'].append(pts)
    elif t.get('amenity') == 'parking':
        out['parqueaderos'].append(pts)
    elif 'highway' in t:
        hw = t['highway']
        interna = hw == 'service' and all(cerca_limite(p) for p in pts) and t.get('service') != 'parking_aisle'
        if interna:
            sentido = t.get('oneway')
            if sentido == '-1':
                pts, sentido = pts[::-1], 'yes'
            for a, b in zip(pts, pts[1:]):
                out['tramos'].append([nodo(a), nodo(b), 1 if sentido == 'yes' else 0])
        elif hw not in ('footway', 'cycleway', 'pedestrian'):
            out['calles'].append({'tipo': hw, 'pts': pts})

destino = Path(__file__).resolve().parent.parent / 'frontend/public/terminal.json'
destino.write_text(json.dumps(out, separators=(',', ':')))

# Resumen de conectividad de la red interna
ady = {i: [] for i in range(len(out['nodos']))}
for a, b, uno in out['tramos']:
    ady[a].append(b)
    if not uno:
        ady[b].append(a)


def alcanza(o, g):
    v, p = {o}, [o]
    while p:
        for n in g[p.pop()]:
            if n not in v:
                v.add(n)
                p.append(n)
    return v


inv = {i: [] for i in ady}
for a, l in ady.items():
    for b in l:
        inv[b].append(a)
resto, comps = set(ady), []
while resto:
    n = next(iter(resto))
    c = alcanza(n, ady) & alcanza(n, inv)
    comps.append(c)
    resto -= c
comps.sort(key=len, reverse=True)
print('nodos', len(ady), 'tramos', len(out['tramos']), 'componentes', [len(c) for c in comps[:8]])
grado = {i: 0 for i in ady}
for a, b, _ in out['tramos']:
    grado[a] += 1
    grado[b] += 1
for i in ady:
    if grado[i] == 1:
        print('extremo', i, out['nodos'][i], 'sale' if ady[i] else '', 'entra' if inv[i] else '')
