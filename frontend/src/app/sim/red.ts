/** Red vial interna y sitios de parqueo. Coordenadas en metros: x = este, z = sur. */
export type Punto = [number, number];

export type Servicio = 'Lavaderos' | 'Cambio de aceite' | 'Parqueadero';

export interface Mapa {
  limite: Punto[];
  edificios: { tipo: 'terminal' | 'interno' | 'contexto'; niveles: number; nombre: string; pts: Punto[] }[];
  verdes: Punto[][];
  parqueaderos: Punto[][];
  calles: { tipo: string; pts: Punto[] }[];
  plazas: Punto[][];
  canales: Punto[][];
  hileras: Punto[][];
  /** Contorno de la zona privada (lavaderos, cambio de aceite, parqueadero). */
  privada: Punto[];
  servicios: { nombre: Servicio; pos: Punto }[];
  nodos: Punto[];
  tramos: [number, number, number][];
}

export interface Sitio {
  id: number;
  tipo: 'darsena' | 'patio';
  nombre: string;
  modulo: number;
  tramo: number;
  /** punto sobre el eje de la vía donde el bus la deja */
  via: Punto;
  pos: Punto;
  rumbo: number;
  bus: number | null;
  /** Solo en puestos de la zona privada. */
  servicio?: Servicio;
}

/** Módulos de salida, en el orden en que se reparten las dársenas de noroccidente a suroriente. */
export const MODULOS = [
  { nombre: '1 Amarillo · Sur', color: 0xe5b019, peso: 28 },
  { nombre: '2 Azul · Oriente y Occidente', color: 0x2f7fd6, peso: 30 },
  { nombre: '3 Rojo · Norte', color: 0xd9483b, peso: 24 },
  { nombre: '4 Verde · Intermunicipal', color: 0x2fa35a, peso: 9 },
];

export const dist = (a: Punto, b: Punto) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function distSegmento(p: Punto, a: Punto, b: Punto): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return dist(p, [a[0] + t * dx, a[1] + t * dz]);
}

export function dentro(p: Punto, poly: Punto[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, z1] = poly[i], [x2, z2] = poly[j];
    if (z1 > p[1] !== z2 > p[1] && p[0] < ((x2 - x1) * (p[1] - z1)) / (z2 - z1) + x1) r = !r;
  }
  return r;
}

const distPoligono = (p: Punto, poly: Punto[]) =>
  dentro(p, poly) ? 0 : Math.min(...poly.map((a, i) => distSegmento(p, a, poly[(i + 1) % poly.length])));

export class Red {
  readonly salidasDe: { a: number; tramo: number }[][];
  readonly bloqueados = new Set<number>();
  readonly entradas: number[];
  readonly salidas: number[];

  constructor(readonly mapa: Mapa) {
    this.salidasDe = mapa.nodos.map(() => []);
    const grado = mapa.nodos.map(() => 0);
    const llegan = mapa.nodos.map(() => 0);
    mapa.tramos.forEach(([a, b, unico], i) => {
      grado[a]++;
      grado[b]++;
      this.salidasDe[a].push({ a: b, tramo: i });
      llegan[b]++;
      if (!unico) {
        this.salidasDe[b].push({ a, tramo: i });
        llegan[a]++;
      }
    });
    // Accesos: extremos sueltos en el perímetro (se descartan los fondos de saco interiores).
    const perimetro = (n: number) =>
      mapa.limite.some((p, i) => distSegmento(mapa.nodos[n], p, mapa.limite[(i + 1) % mapa.limite.length]) < 14);
    const extremos = mapa.nodos.map((_, i) => i).filter((i) => grado[i] === 1 && perimetro(i));
    this.entradas = extremos.filter((i) => this.salidasDe[i].length > 0);
    this.salidas = extremos.filter((i) => llegan[i] > 0);
  }

  /** Dijkstra respetando sentidos y vías cerradas. Devuelve nodos, o null si no hay paso. */
  ruta(origen: number, destino: number): number[] | null {
    const d = new Map<number, number>([[origen, 0]]);
    const previo = new Map<number, number>();
    const pendientes = new Set<number>([origen]);
    while (pendientes.size) {
      let u = -1, mejor = Infinity;
      for (const n of pendientes) if (d.get(n)! < mejor) (u = n), (mejor = d.get(n)!);
      pendientes.delete(u);
      if (u === destino) {
        const r = [u];
        while (previo.has(r[0])) r.unshift(previo.get(r[0])!);
        return r;
      }
      for (const { a, tramo } of this.salidasDe[u]) {
        if (this.bloqueados.has(tramo)) continue;
        const nd = mejor + dist(this.mapa.nodos[u], this.mapa.nodos[a]);
        if (nd < (d.get(a) ?? Infinity)) {
          d.set(a, nd);
          previo.set(a, u);
          pendientes.add(a);
        }
      }
    }
    return null;
  }

  largo(r: number[]): number {
    return r.slice(1).reduce((s, n, i) => s + dist(this.mapa.nodos[r[i]], this.mapa.nodos[n]), 0);
  }

  generarSitios(): Sitio[] {
    const m = this.mapa;
    const terminal = m.edificios.find((e) => e.tipo === 'terminal')!.pts;
    const construcciones = m.edificios.filter((e) => e.tipo !== 'contexto').map((e) => e.pts);
    const sitios: Sitio[] = [];
    // Solo vías desde las que se puede entrar y volver a salir.
    const util = (a: number, b: number) =>
      this.entradas.some((e) => this.ruta(e, a)) && this.salidas.some((s) => this.ruta(b, s));

    for (const tipo of ['darsena', 'patio'] as const) {
      const paso = tipo === 'darsena' ? 7.5 : 5.8;
      const fondo = tipo === 'darsena' ? 8.5 : 9.5;
      const angulo = tipo === 'darsena' ? Math.PI / 4 : Math.PI / 3;
      m.tramos.forEach(([a, b, unico], tramo) => {
        if (!util(a, b)) return;
        const A = m.nodos[a], B = m.nodos[b], L = dist(A, B);
        const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L;
        for (let s = paso; s < L - paso / 2; s += paso) {
          const via: Punto = [A[0] + ux * s, A[1] + uz * s];
          for (const lado of unico ? [1, -1] : [1]) {
            const pos: Punto = [via[0] - uz * fondo * lado, via[1] + ux * fondo * lado];
            const aEdificio = distPoligono(pos, terminal);
            if (tipo === 'darsena' ? aEdificio > 24 : aEdificio < 40) continue;
            if (!dentro(pos, m.limite)) continue;
            if (construcciones.some((c) => distPoligono(pos, c) < 4)) continue;
            if (m.tramos.some(([c, d]) => distSegmento(pos, m.nodos[c], m.nodos[d]) < 6.5)) continue;
            if (sitios.some((o) => dist(o.pos, pos) < 5.6)) continue;
            sitios.push({
              id: sitios.length, tipo, nombre: '', modulo: -1, tramo, via, pos,
              rumbo: Math.atan2(uz, ux) + lado * angulo, bus: null,
            });
            break;
          }
        }
      });
    }
    // Reparto de dársenas por módulo según cuántas empresas tiene cada uno (la ubicación es un supuesto).
    const darsenas = sitios.filter((s) => s.tipo === 'darsena').sort((p, q) => p.pos[0] + p.pos[1] - q.pos[0] - q.pos[1]);
    const total = MODULOS.reduce((t, x) => t + x.peso, 0);
    darsenas.forEach((s, i) => {
      let acumulado = 0;
      s.modulo = MODULOS.findIndex((x) => (acumulado += x.peso) / total > i / darsenas.length);
      s.nombre = `Abordaje ${i + 1}`;
    });
    // Puestos de la zona privada: el servicio lo define la cercanía a lavaderos o al cambio de aceite.
    const cuenta = new Map<string, number>();
    for (const s of sitios.filter((x) => x.tipo === 'patio')) {
      if (dentro(s.pos, m.privada)) {
        const cerca = m.servicios
          .filter((v) => v.nombre !== 'Parqueadero' && dist(v.pos, s.pos) < 55)
          .sort((p, q) => dist(p.pos, s.pos) - dist(q.pos, s.pos))[0];
        s.servicio = cerca?.nombre ?? 'Parqueadero';
      }
      const clase = s.servicio ?? 'Patio';
      cuenta.set(clase, (cuenta.get(clase) ?? 0) + 1);
      s.nombre = `${clase} · puesto ${cuenta.get(clase)}`;
    }
    return sitios;
  }
}
