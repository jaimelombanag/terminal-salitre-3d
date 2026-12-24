/** Flujo de buses: entra → (patio) → dársena → aborda → sale. Sin dependencias de la escena. */
import { dentro, dist, Punto, Red, Servicio, Sitio } from './red';

export type Estado = 'a_patio' | 'en_patio' | 'a_darsena' | 'abordando' | 'saliendo';

export const ESTADOS: Record<Estado, string> = {
  a_patio: 'Hacia el patio',
  en_patio: 'En espera en patio',
  a_darsena: 'Hacia el abordaje',
  abordando: 'Abordando pasajeros',
  saliendo: 'Saliendo de la terminal',
};

/** Empresas y rutas reales (ver empresas/README.md). Cada ruta: empresa, destino, departamento, módulo. */
export interface Catalogo {
  empresas: string[];
  rutas: [number, string, string, number][];
}

/** Colores para distinguir empresas en la maqueta; no son sus colores corporativos. */
const PINTURAS = [0xd8452f, 0x1f8a5b, 0xe88a1a, 0x2d66c4, 0xf1f1ee, 0x8e44ad, 0x139a9a, 0xc2185b, 0x6d8b23, 0x8a5a3b, 0x34495e, 0xd4ac0d];
export const colorEmpresa = (i: number) => PINTURAS[i % PINTURAS.length];

/** Punto del recorrido; `nodo` marca los que son cruces de la red (sirven para recalcular). */
interface Paso {
  p: Punto;
  nodo?: number;
}

export interface Bus {
  id: number;
  placa: string;
  empresa: number;
  modulo: number;
  destino: string;
  pasajeros: number;
  estado: Estado;
  pos: Punto;
  rumbo: number;
  velocidad: number;
  camino: Paso[];
  sitio: Sitio | null;
  salida: number;
  espera: number;
  frenado: number;
  forzar: number;
  /** Presente mientras el bus está en la zona privada; `desde` es la hora simulada de ingreso. */
  privado: { servicio: Servicio; desde: number } | null;
}

/** Permanencia por servicio [mínimo, máximo] en minutos simulados (1 s de simulación = 1 min). Supuesto. */
const PERMANENCIA: Record<Servicio, [number, number]> = {
  Lavaderos: [45, 90],
  'Cambio de aceite': [30, 75],
  Parqueadero: [60, 240],
};

const VEL = 7; // m/s dentro de la terminal
const CARRIL = 2.2; // desplazamiento a la derecha en vías de doble sentido

/** Cruce de un bus por una portería. */
export interface Movimiento {
  tipo: 'ingreso' | 'salida';
  nodo: number;
}

export class Simulacion {
  readonly sitios: Sitio[];
  buses: Bus[] = [];
  llegadasPorMinuto = 12;
  maximo = 120;
  /** Parque automotor = inicial + ingresos - salidas. */
  inicial = 0;
  ingresos = 0;
  salidas = 0;
  /** Cruces pendientes de mostrar; quien los dibuja vacía la lista. */
  movimientos: Movimiento[] = [];
  private siguienteId = 1;
  private reloj = 0;
  /** Segundos de simulación transcurridos; para permanencias se leen como minutos. */
  tiempo = 0;

  constructor(readonly red: Red, readonly catalogo: Catalogo, private azar: () => number = Math.random) {
    this.sitios = red.generarSitios();
  }

  private elegir<T>(l: T[]): T {
    return l[Math.floor(this.azar() * l.length)];
  }

  private libre(tipo: Sitio['tipo'], modulo?: number): Sitio | undefined {
    const l = this.sitios.filter(
      (s) => s.tipo === tipo && s.bus === null && !this.red.bloqueados.has(s.tramo) && (modulo === undefined || s.modulo === modulo),
    );
    return l.length ? this.elegir(l) : undefined;
  }

  /** Bus con una ruta real al azar: pesa más la empresa con más destinos (no hay dato de frecuencias). */
  private nuevo(modulo?: number): Bus {
    const rutas = modulo === undefined ? this.catalogo.rutas : this.catalogo.rutas.filter((r) => r[3] === modulo);
    const [empresa, destino, departamento, m] = this.elegir(rutas);
    const L = () => 'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(this.azar() * 23)];
    return {
      id: this.siguienteId++,
      placa: `${L()}${L()}${L()}-${100 + Math.floor(this.azar() * 900)}`,
      empresa,
      modulo: m,
      destino: `${destino}, ${departamento}`,
      pasajeros: 0,
      estado: 'a_darsena',
      pos: [0, 0],
      rumbo: 0,
      velocidad: 0,
      camino: [],
      sitio: null,
      salida: -1,
      espera: 0,
      frenado: 0,
      forzar: 0,
      privado: null,
    };
  }

  /** Llena parte de dársenas y patios para no arrancar con la terminal vacía. */
  poblar(): void {
    // En orden aleatorio para que el cupo se reparta entre todas las áreas.
    for (const s of [...this.sitios].sort(() => this.azar() - 0.5)) {
      if (this.azar() > (s.tipo === 'darsena' ? 0.5 : 0.6) || this.buses.length >= this.maximo - 14) continue;
      const b = this.nuevo(s.tipo === 'darsena' ? s.modulo : undefined);
      b.estado = s.tipo === 'darsena' ? 'abordando' : 'en_patio';
      b.espera = 5 + this.azar() * 90;
      b.pasajeros = s.tipo === 'darsena' ? Math.floor(this.azar() * 30) : 0;
      b.pos = [...s.pos];
      b.rumbo = s.rumbo;
      b.sitio = s;
      s.bus = b.id;
      if (s.servicio) {
        const total = this.duracion(s.servicio);
        b.espera = 1 + this.azar() * total;
        b.privado = { servicio: s.servicio, desde: b.espera - total };
      }
      this.buses.push(b);
    }
    this.inicial = this.buses.length;
  }

  private anotar(tipo: Movimiento['tipo'], nodo: number): void {
    if (tipo === 'ingreso') this.ingresos++;
    else this.salidas++;
    this.movimientos.push({ tipo, nodo });
    if (this.movimientos.length > 30) this.movimientos.shift();
  }

  private duracion(s: Servicio): number {
    const [min, max] = PERMANENCIA[s];
    return min + this.azar() * (max - min);
  }

  /** Marca la entrada y la salida de la zona privada. El tránsito de paso no cuenta. */
  private vigilarZona(b: Bus): void {
    const destino = b.sitio?.servicio;
    if (!b.privado) {
      if (destino && dentro(b.pos, this.red.mapa.privada)) b.privado = { servicio: destino, desde: this.tiempo };
    } else if (!destino && !dentro(b.pos, this.red.mapa.privada)) b.privado = null;
  }

  private pasos(nodos: number[]): Paso[] {
    return nodos.map((n) => ({ p: this.red.mapa.nodos[n], nodo: n }));
  }

  /** Recorrido desde un nodo hasta un sitio, entrando por el extremo de vía más conveniente. */
  private haciaSitio(desde: number, s: Sitio): Paso[] | null {
    const [a, b, unico] = this.red.mapa.tramos[s.tramo];
    let mejor: number[] | null = null;
    for (const n of unico ? [a] : [a, b]) {
      const r = this.red.ruta(desde, n);
      if (r && (!mejor || this.red.largo(r) < this.red.largo(mejor))) mejor = r;
    }
    return mejor && [...this.pasos(mejor), { p: s.via }, { p: s.pos }];
  }

  /** Recorrido de salida desde un nodo: la salida alcanzable más cercana. */
  private haciaSalida(desde: number): { camino: Paso[]; salida: number } | null {
    let mejor: { camino: Paso[]; salida: number; largo: number } | null = null;
    for (const s of this.red.salidas) {
      const r = this.red.ruta(desde, s);
      if (r && (!mejor || this.red.largo(r) < mejor.largo)) mejor = { camino: this.pasos(r), salida: s, largo: this.red.largo(r) };
    }
    return mejor;
  }

  /** Saca el bus de su sitio e inicia el recorrido hacia la salida o hacia una dársena. */
  private partir(b: Bus, hacia: Sitio | null): boolean {
    const s = b.sitio!;
    const [x, y, unico] = this.red.mapa.tramos[s.tramo];
    for (const n of unico ? [y] : [y, x]) {
      const r = hacia ? this.haciaSitio(n, hacia) : this.haciaSalida(n);
      if (!r) continue;
      const resto = Array.isArray(r) ? r : r.camino;
      b.camino = [{ p: s.via }, ...resto];
      if (!Array.isArray(r)) b.salida = r.salida;
      s.bus = null;
      b.sitio = hacia;
      if (hacia) hacia.bus = b.id;
      b.estado = hacia ? 'a_darsena' : 'saliendo';
      return true;
    }
    return false;
  }

  /** Ingresa un bus por una de las porterías. Devuelve null si no hay cupo o paso. */
  ingresar(): Bus | null {
    if (this.buses.length >= this.maximo) return null;
    const b = this.nuevo();
    const directo = this.azar() < 0.6 ? this.libre('darsena', b.modulo) : undefined;
    const sitio = directo ?? this.libre('patio') ?? this.libre('darsena', b.modulo);
    if (!sitio) return null;
    const entradas = [...this.red.entradas].sort(() => this.azar() - 0.5);
    for (const e of entradas) {
      const camino = this.haciaSitio(e, sitio);
      if (!camino) continue;
      const inicio = this.red.mapa.nodos[e];
      if (this.buses.some((o) => dist(o.pos, inicio) < 18)) continue;
      b.pos = [...inicio];
      b.camino = camino;
      b.sitio = sitio;
      sitio.bus = b.id;
      b.estado = sitio.tipo === 'patio' ? 'a_patio' : 'a_darsena';
      this.buses.push(b);
      this.anotar('ingreso', e);
      return b;
    }
    return null;
  }

  /** Adelanta la salida de un bus que está abordando o en patio. */
  despachar(b: Bus): void {
    if (b.estado === 'abordando' || b.estado === 'en_patio') b.espera = 0;
  }

  /** Abre o cierra una vía y recalcula los recorridos en curso. */
  alternarVia(tramo: number): void {
    const c = this.red.bloqueados;
    if (!c.delete(tramo)) c.add(tramo);
    for (const b of this.buses) this.recalcular(b);
  }

  private recalcular(b: Bus): void {
    if (!b.camino.length) return;
    const i = b.camino.findIndex((p) => p.nodo !== undefined);
    if (i < 0) return;
    const desde = b.camino[i].nodo!;
    const hasta = b.camino.slice(0, i);
    if (b.estado === 'saliendo') {
      const r = this.haciaSalida(desde);
      if (r) (b.camino = [...hasta, ...r.camino]), (b.salida = r.salida);
    } else if (b.sitio) {
      const r = this.haciaSitio(desde, b.sitio);
      if (r) b.camino = [...hasta, ...r];
    }
  }

  private bloqueadoPorOtro(b: Bus, moviles: Bus[]): boolean {
    const hx = Math.cos(b.rumbo), hz = Math.sin(b.rumbo);
    return moviles.some((o) => {
      if (o === b) return false;
      const dx = o.pos[0] - b.pos[0], dz = o.pos[1] - b.pos[1];
      const adelante = dx * hx + dz * hz, lateral = Math.abs(dz * hx - dx * hz);
      return adelante > 0 && adelante < 17 && lateral < 2.8 && Math.cos(o.rumbo - b.rumbo) > 0.3;
    });
  }

  private mover(b: Bus, dt: number, moviles: Bus[]): void {
    b.forzar = Math.max(0, b.forzar - dt);
    if (!b.forzar && this.bloqueadoPorOtro(b, moviles)) {
      b.velocidad = 0;
      b.frenado += dt;
      if (b.frenado > 8) (b.forzar = 3), (b.frenado = 0);
      return;
    }
    b.frenado = 0;
    b.velocidad = b.camino.length <= 1 ? VEL * 0.5 : VEL;
    let avance = b.velocidad * dt;
    while (avance > 0 && b.camino.length) {
      const [destino, doble] = this.objetivo(b);
      const d = dist(b.pos, destino);
      if (d > 0.05) {
        const giro = Math.atan2(destino[1] - b.pos[1], destino[0] - b.pos[0]);
        const delta = Math.atan2(Math.sin(giro - b.rumbo), Math.cos(giro - b.rumbo));
        b.rumbo += delta * Math.min(1, doble ? dt * 8 : dt * 6);
      }
      if (d <= avance) {
        b.pos = [...destino];
        avance -= d;
        b.camino.shift();
      } else {
        b.pos = [b.pos[0] + ((destino[0] - b.pos[0]) / d) * avance, b.pos[1] + ((destino[1] - b.pos[1]) / d) * avance];
        avance = 0;
      }
    }
  }

  /** Siguiente punto a alcanzar, desplazado a la derecha si la vía es de doble sentido. */
  private objetivo(b: Bus): [Punto, boolean] {
    const paso = b.camino[0], sig = b.camino[1];
    if (paso.nodo === undefined || sig?.nodo === undefined) return [paso.p, false];
    const tramo = this.red.salidasDe[paso.nodo].find((s) => s.a === sig.nodo)?.tramo;
    if (tramo === undefined || this.red.mapa.tramos[tramo][2]) return [paso.p, false];
    const L = dist(paso.p, sig.p) || 1;
    return [[paso.p[0] - ((sig.p[1] - paso.p[1]) / L) * CARRIL, paso.p[1] + ((sig.p[0] - paso.p[0]) / L) * CARRIL], true];
  }

  avanzar(dt: number): void {
    this.tiempo += dt;
    this.reloj += dt * (this.llegadasPorMinuto / 60);
    while (this.reloj >= 1) {
      this.reloj -= 1;
      this.ingresar();
    }
    const moviles = this.buses.filter((b) => b.camino.length);
    for (const b of this.buses) {
      this.vigilarZona(b);
      if (b.camino.length) {
        this.mover(b, dt, moviles);
        if (b.camino.length) continue;
        if (b.estado === 'saliendo') continue;
        b.velocidad = 0;
        b.rumbo = b.sitio!.rumbo;
        const enPatio = b.sitio!.tipo === 'patio';
        b.estado = enPatio ? 'en_patio' : 'abordando';
        const servicio = b.sitio!.servicio;
        b.espera = servicio ? this.duracion(servicio) : enPatio ? 15 + this.azar() * 45 : 30 + this.azar() * 60;
        continue;
      }
      b.espera -= dt;
      if (b.estado === 'abordando' && this.azar() < dt * 0.6) b.pasajeros = Math.min(40, b.pasajeros + 1);
      if (b.espera > 0) continue;
      if (b.estado === 'abordando') this.partir(b, null);
      else if (b.estado === 'en_patio') {
        const d = this.libre('darsena', b.modulo);
        if (!d || !this.partir(b, d)) b.espera = 5;
      }
    }
    this.buses = this.buses.filter((b) => {
      const fuera = b.estado === 'saliendo' && !b.camino.length;
      if (fuera) this.anotar('salida', b.salida);
      return !fuera;
    });
  }
}
