/** Escena Three.js de la terminal: mapa estático, buses y selección con el puntero. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { dentro, distSegmento, Mapa, MODULOS, Punto, Sitio } from '../sim/red';
import { colorEmpresa, Simulacion } from '../sim/simulacion';
import { arboles, autos, FlotaBuses, postes } from './modelos';
import { adoquin, asfalto, cesped, cubierta, fachada, tierra } from './texturas';

export type Seleccion = { tipo: 'bus'; id: number } | { tipo: 'sitio'; id: number } | { tipo: 'via'; id: number } | null;
export type Vista = 'aerea' | 'planta' | 'calle' | 'privada';

const material = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...extra });

function forma(pts: Punto[]): THREE.Shape {
  return new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
}

function plano(pts: Punto[], mat: THREE.Material, y: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.ShapeGeometry(forma(pts)).rotateX(-Math.PI / 2), mat);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function bloque(pts: Punto[], alto: number, mat: THREE.Material | THREE.Material[], base = 0): THREE.Mesh {
  const g = new THREE.ExtrudeGeometry(forma(pts), { depth: alto, bevelEnabled: false }).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.y = base;
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Franja plana entre dos puntos, con extremos redondeados para tapar las uniones. */
function franja(a: Punto, b: Punto, ancho: number): THREE.BufferGeometry {
  const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
  const r = new THREE.PlaneGeometry(L, ancho).rotateX(-Math.PI / 2).rotateY(-Math.atan2(dz, dx));
  r.translate((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
  const c = new THREE.CircleGeometry(ancho / 2, 10).rotateX(-Math.PI / 2).translate(b[0], 0, b[1]);
  return mergeGeometries([r, c]);
}

function etiqueta(texto: string, color = '#ffffff', alto = 9): THREE.Sprite {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const fuente = '600 48px system-ui, sans-serif';
  ctx.font = fuente;
  c.width = Math.ceil(ctx.measureText(texto).width) + 40;
  c.height = 72;
  ctx.font = fuente;
  ctx.fillStyle = 'rgba(14,20,30,0.78)';
  ctx.roundRect(0, 0, c.width, c.height, 14);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(texto, 20, 38);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
  // Tamaño constante en pantalla: no crece al acercar la cámara.
  s.scale.set((alto * 0.0022 * c.width) / c.height, alto * 0.0022, 1);
  s.renderOrder = 10;
  return s;
}

export class Escena {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly escena = new THREE.Scene();
  private readonly camara = new THREE.PerspectiveCamera(42, 1, 1, 4000);
  private readonly controles: OrbitControls;
  private readonly sol = new THREE.DirectionalLight(0xfff2da, 2.4);
  private readonly cielo = new THREE.HemisphereLight(0xdfeaff, 0x55604a, 1.5);
  private readonly buses = new Map<number, THREE.Group>();
  private readonly vias: THREE.Mesh[] = [];
  private readonly marcas: THREE.Mesh[] = [];
  private readonly etiquetas = new THREE.Group();
  private readonly aro: THREE.Mesh;
  private readonly porterias = new Map<string, { sprite: THREE.Sprite; total: number }>();
  private readonly avisos: { sprite: THREE.Sprite; nacio: number; base: number }[] = [];
  private readonly trazo = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x35e0ff, depthTest: false }));
  private readonly rayo = new THREE.Raycaster();
  private readonly observador: ResizeObserver;
  private readonly matAsfalto = material(0xffffff, { map: asfalto('#585c63') });
  private readonly matCerrada = material(0xc4362c, { emissive: 0x5a0f0a });
  private readonly flota = new FlotaBuses();
  private readonly fachadas: THREE.MeshStandardMaterial[] = [];
  private readonly lamparas = material(0xd8d8d0, { emissive: 0xffd58a, emissiveIntensity: 0 });
  private readonly entorno: THREE.Texture;
  seleccion: Seleccion = null;
  seguir = false;

  constructor(private contenedor: HTMLElement, private sim: Simulacion, alElegir: (s: Seleccion) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.entorno = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.escena.environment = this.entorno;
    contenedor.appendChild(this.renderer.domElement);

    this.controles = new OrbitControls(this.camara, this.renderer.domElement);
    this.controles.enableDamping = true;
    this.controles.maxPolarAngle = Math.PI * 0.47;
    this.controles.minDistance = 40;
    this.controles.maxDistance = 1500;

    this.sol.position.set(-260, 420, 220);
    this.sol.castShadow = true;
    this.sol.shadow.mapSize.set(4096, 4096);
    Object.assign(this.sol.shadow.camera, { left: -460, right: 460, top: 460, bottom: -460, far: 1200 });
    this.sol.shadow.bias = -0.0004;
    this.sol.shadow.normalBias = 0.6;
    this.escena.add(this.sol, this.cielo, this.etiquetas, this.trazo);
    this.trazo.renderOrder = 9;
    this.trazo.frustumCulled = false;

    this.aro = new THREE.Mesh(
      new THREE.TorusGeometry(9, 0.6, 8, 40).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x35e0ff }),
    );
    this.aro.visible = false;
    this.escena.add(this.aro);

    this.construirMapa(sim.red.mapa);
    this.construirZona(sim.red.mapa);
    this.construirSitios(sim.sitios);
    this.modoNoche(false);
    this.vista('aerea');

    let inicio: [number, number] = [0, 0];
    this.renderer.domElement.addEventListener('pointerdown', (e) => (inicio = [e.clientX, e.clientY]));
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      if (e.button === 0 && Math.hypot(e.clientX - inicio[0], e.clientY - inicio[1]) < 5) alElegir(this.elegir(e));
    });
    this.observador = new ResizeObserver(() => this.ajustar());
    this.observador.observe(contenedor);
    this.ajustar();
  }

  private ajustar(): void {
    const { clientWidth: w, clientHeight: h } = this.contenedor;
    this.renderer.setSize(w, h);
    this.camara.aspect = w / Math.max(h, 1);
    this.camara.updateProjectionMatrix();
  }

  private construirMapa(m: Mapa): void {
    const pintado = (map: THREE.Texture, extra: THREE.MeshStandardMaterialParameters = {}) => material(0xffffff, { map, ...extra });
    const suelo = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), pintado(tierra()));
    const uv = suelo.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2400, uv.getY(i) * 2400);
    suelo.position.y = -0.2;
    suelo.receiveShadow = true;
    this.escena.add(suelo, plano(m.limite, pintado(asfalto('#77787a')), 0));
    const hierba = pintado(cesped()), parqueo = pintado(asfalto('#6b6e74')), plaza = pintado(adoquin());
    m.verdes.forEach((v) => this.escena.add(plano(v, hierba, 0.08)));
    m.parqueaderos.forEach((v) => this.escena.add(plano(v, parqueo, 0.12)));
    m.plazas.forEach((v) => this.escena.add(plano(v, plaza, 0.14)));

    const calle = pintado(asfalto('#44484e'));
    const anden = material(0x8f8c84);
    const rayas: THREE.BufferGeometry[] = [];
    const bordes: THREE.BufferGeometry[] = [];
    const agregar = (g: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
      const malla = new THREE.Mesh(g, mat);
      malla.position.y = y;
      malla.receiveShadow = true;
      this.escena.add(malla);
    };
    for (const c of m.calles) {
      const ancho = c.tipo.startsWith('secondary') ? 10 : 7;
      const tramos = c.pts.slice(1).map((p, i) => [c.pts[i], p] as const);
      bordes.push(...tramos.map(([a, b]) => franja(a, b, ancho + 3)));
      agregar(mergeGeometries(tramos.map(([a, b]) => franja(a, b, ancho))), calle, 0.18);
      for (const [a, b] of tramos) {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 2; s + 3 < L; s += 8) {
          const t = (s + 1.5) / L;
          rayas.push(new THREE.PlaneGeometry(3, 0.28).rotateX(-Math.PI / 2)
            .rotateY(-Math.atan2(b[1] - a[1], b[0] - a[0]))
            .translate(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t));
        }
      }
    }
    agregar(mergeGeometries(bordes), anden, 0.1);
    agregar(mergeGeometries(rayas), new THREE.MeshStandardMaterial({ color: 0xd9d4b8 }), 0.2);
    const agua = material(0x3c5a63, { roughness: 0.12, metalness: 0.5 });
    for (const c of m.canales) {
      agregar(mergeGeometries(c.slice(1).map((p, i) => franja(c[i], p, 24))), hierba, 0.05);
      agregar(mergeGeometries(c.slice(1).map((p, i) => franja(c[i], p, 13))), agua, 0.09);
    }

    m.tramos.forEach(([a, b, unico], i) => {
      const via = new THREE.Mesh(franja(m.nodos[a], m.nodos[b], unico ? 6.5 : 9), this.matAsfalto);
      via.position.y = 0.22 + (i % 5) * 0.004;
      via.receiveShadow = true;
      via.userData = { via: i };
      this.vias.push(via);
      this.escena.add(via);
      const A = m.nodos[a], B = m.nodos[b];
      if (unico && Math.hypot(B[0] - A[0], B[1] - A[1]) > 22) {
        const flecha = new THREE.Mesh(
          new THREE.ShapeGeometry(forma([[2.4, 0], [-0.8, -1.3], [-0.8, 1.3]])).rotateX(-Math.PI / 2),
          new THREE.MeshStandardMaterial({ color: 0xcfd2d4 }),
        );
        flecha.position.set((A[0] + B[0]) / 2, 0.3, (A[1] + B[1]) / 2);
        flecha.rotation.y = -Math.atan2(B[1] - A[1], B[0] - A[0]);
        this.escena.add(flecha);
      }
    });

    this.edificios(m);
    this.vegetacion(m);
    this.vehiculos(m);
    this.alumbrado(m);

    const poner = (t: THREE.Sprite, x: number, y: number, z: number) => {
      t.position.set(x, y, z);
      this.etiquetas.add(t);
    };
    const term = m.edificios.find((e) => e.tipo === 'terminal')!.pts;
    const cx = term.reduce((s, p) => s + p[0], 0) / term.length, cz = term.reduce((s, p) => s + p[1], 0) / term.length;
    poner(etiqueta('Terminal Salitre · Terminal de Transporte S.A.', '#ffffff', 13), cx, 42, cz);
    this.sim.red.entradas.forEach((n) => this.rotuloPorteria('ingreso', n, 0));
    this.sim.red.salidas.forEach((n) => this.rotuloPorteria('salida', n, 0));
  }

  private rotuloZona?: THREE.Sprite;
  private enZona = -1;

  private construirZona(m: Mapa): void {
    // La zona se distingue por un piso de concreto más cálido, sin contorno.
    const piso = material(0xffffff, { map: asfalto('#9a8b74') });
    this.escena.add(plano(m.privada, piso, 0.07));
    for (const v of m.servicios) {
      const t = etiqueta(v.nombre, '#f3e3c3', 8);
      t.position.set(v.pos[0], 15, v.pos[1]);
      this.etiquetas.add(t);
    }
  }

  private actualizarZona(): void {
    const total = this.sim.buses.filter((b) => b.privado).length;
    if (total === this.enZona) return;
    this.enZona = total;
    if (this.rotuloZona) this.quitar(this.rotuloZona);
    const s = etiqueta(`Zona privada · ${total} buses`, '#f3d69a', 12);
    const p = this.sim.red.mapa.servicios.find((v) => v.nombre === 'Parqueadero')!.pos;
    s.position.set(p[0], 34, p[1]);
    this.rotuloZona = s;
    this.etiquetas.add(s);
  }

  private rotuloPorteria(tipo: 'ingreso' | 'salida', nodo: number, total: number): void {
    const entra = tipo === 'ingreso';
    const s = etiqueta(entra ? `▲ Entrada  +${total}` : `▼ Salida  −${total}`, entra ? '#7dffa0' : '#ffb08a');
    const [x, z] = this.sim.red.mapa.nodos[nodo];
    s.position.set(x, entra ? 16 : 38, z);
    const clave = `${tipo}:${nodo}`;
    const previo = this.porterias.get(clave);
    if (previo) this.quitar(previo.sprite);
    this.porterias.set(clave, { sprite: s, total });
    this.etiquetas.add(s);
  }

  private quitar(s: THREE.Sprite): void {
    s.removeFromParent();
    s.material.map?.dispose();
    s.material.dispose();
  }

  /** Actualiza el total de cada portería y hace subir un +1 o −1 donde cruzó el bus. */
  private animarMovimientos(): void {
    const ahora = performance.now();
    for (const { tipo, nodo } of this.sim.movimientos.splice(0)) {
      this.rotuloPorteria(tipo, nodo, (this.porterias.get(`${tipo}:${nodo}`)?.total ?? 0) + 1);
      const entra = tipo === 'ingreso';
      const s = etiqueta(entra ? '+1' : '−1', entra ? '#7dffa0' : '#ffb08a', 14);
      const [x, z] = this.sim.red.mapa.nodos[nodo];
      s.position.set(x, 30, z);
      this.avisos.push({ sprite: s, nacio: ahora, base: entra ? 30 : 52 });
      this.escena.add(s);
    }
    for (let i = this.avisos.length - 1; i >= 0; i--) {
      const a = this.avisos[i], edad = (ahora - a.nacio) / 1600;
      if (edad >= 1) {
        this.quitar(a.sprite);
        this.avisos.splice(i, 1);
        continue;
      }
      a.sprite.position.y = a.base + edad * 35;
      a.sprite.material.opacity = 1 - edad * edad;
    }
  }

  private edificios(m: Mapa): void {
    const muro = (color: string) => {
      const f = fachada(color);
      const mat = new THREE.MeshStandardMaterial({ map: f.color, emissive: 0xffffff, emissiveMap: f.luces, emissiveIntensity: 0, roughness: 0.85 });
      this.fachadas.push(mat);
      return mat;
    };
    const teja = material(0xffffff, { map: cubierta('#80868f'), roughness: 0.75, metalness: 0.15 });
    const clara = material(0xffffff, { map: cubierta('#a9aaa6'), roughness: 0.75, metalness: 0.1 });
    const oscura = material(0xffffff, { map: cubierta('#656a72'), roughness: 0.75, metalness: 0.15 });
    const terraza = material(0xffffff, { map: cubierta('#9a9288') });
    const ocre = muro('#c2ab8f');
    const contexto = [muro('#a9654a'), muro('#c9c4ba'), muro('#9c5b43'), muro('#d2bfa2')];
    m.edificios.forEach((e, i) => {
      if (e.tipo === 'terminal') {
        this.escena.add(bloque(e.pts, 8, [teja, ocre]), bloque(e.pts, 0.7, oscura, 8));
        this.cubiertaTerminal(e.pts, 8.7, teja, oscura);
      } else if (e.tipo === 'interno') {
        this.escena.add(bloque(e.pts, 4.5, [i % 2 ? clara : teja, ocre]));
      } else {
        const alto = Math.min(e.niveles ? e.niveles * 3.4 : i % 3 ? 6.8 : 10.2, 34);
        this.escena.add(bloque(e.pts, alto, [e.niveles > 4 ? terraza : i % 2 ? teja : clara, contexto[i % 4]]));
      }
    });
  }

  /** Naves a dos aguas paralelas a cada fachada larga, como se ven en la foto aérea. */
  private cubiertaTerminal(poly: Punto[], y: number, teja: THREE.Material, oscura: THREE.Material): void {
    const naves: THREE.BufferGeometry[][] = [[], []];
    const equipos: THREE.BufferGeometry[] = [];
    const usados: Punto[] = [];
    const caballete = new THREE.CylinderGeometry(2.4, 2.4, 4, 3).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 0.55, 1);
    const lados = poly.map((a, i) => [a, poly[(i + 1) % poly.length]] as const)
      .sort(([a, b], [c, d]) => Math.hypot(d[0] - c[0], d[1] - c[1]) - Math.hypot(b[0] - a[0], b[1] - a[1]));
    let n = 3;
    for (const [a, b] of lados) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 22) continue;
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
      for (const adentro of [4.5, 11, 17.5])
        for (const lado of [1, -1])
          for (let s = 4; s < L - 3; s += 4) {
            const p: Punto = [a[0] + ux * s - uz * adentro * lado, a[1] + uz * s + ux * adentro * lado];
            const caben = [-2, 2].every((d) => [-2.4, 2.4].every((w) => dentro([p[0] + ux * d - uz * w, p[1] + uz * d + ux * w], poly)));
            if (!caben || usados.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3.6)) continue;
            usados.push(p);
            const ang = -Math.atan2(uz, ux);
            naves[adentro === 11 ? 1 : 0].push(caballete.clone().rotateY(ang).translate(p[0], y + 0.66, p[1]));
            if ((n = (n * 31) % 97) < 2) equipos.push(new THREE.BoxGeometry(2.2, 1.3, 1.6).rotateY(ang).translate(p[0], y + 2.3, p[1]));
          }
    }
    for (const [geos, mat] of [[naves[0], teja], [naves[1], oscura], [equipos, material(0xaeb2b6, { roughness: 0.6 })]] as const) {
      if (!geos.length) continue;
      const malla = new THREE.Mesh(mergeGeometries(geos), mat);
      malla.castShadow = malla.receiveShadow = true;
      this.escena.add(malla);
    }
  }

  private vegetacion(m: Mapa): void {
    const puntos: Punto[] = [];
    let n = 11;
    const azar = () => (n = (n * 16807) % 2147483647) / 2147483647;
    const libre = (p: Punto) =>
      !m.tramos.some(([a, b]) => distSegmento(p, m.nodos[a], m.nodos[b]) < 8) &&
      !m.calles.some((c) => c.pts.some((q, i) => i && distSegmento(p, c.pts[i - 1], q) < 7)) &&
      !this.sim.sitios.some((s) => Math.hypot(s.pos[0] - p[0], s.pos[1] - p[1]) < 8) &&
      !m.edificios.some((e) => dentro(p, e.pts)) &&
      !m.parqueaderos.some((v) => dentro(p, v));
    for (const v of m.verdes) {
      const xs = v.map((p) => p[0]), zs = v.map((p) => p[1]);
      const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, h = Math.max(...zs) - z0;
      for (let i = 0; i < Math.min((w * h) / 60, 260); i++) {
        const p: Punto = [x0 + azar() * w, z0 + azar() * h];
        if (dentro(p, v) && libre(p)) puntos.push(p);
      }
    }
    const enLinea = (l: Punto[], paso: number, lateral: number) =>
      l.slice(1).forEach((b, i) => {
        const a = l[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 0; s < L; s += paso) {
          const d = lateral + azar() * 4 - 2;
          const p: Punto = [a[0] + ((b[0] - a[0]) * s - (b[1] - a[1]) * d) / L, a[1] + ((b[1] - a[1]) * s + (b[0] - a[0]) * d) / L];
          if (libre(p)) puntos.push(p);
        }
      });
    m.hileras.forEach((l) => enLinea(l, 9, 0));
    m.canales.forEach((l) => [-18, -12, 12, 18].forEach((d) => enLinea(l, 7, d)));
    this.escena.add(arboles(puntos));
  }

  /** Taxis y particulares decorativos en los parqueaderos externos. */
  private vehiculos(m: Mapa): void {
    const colores = [0xe8e8e8, 0x2b2d31, 0x9ea3a8, 0x8a1f1f, 0x1f3f7a, 0xc9c9c4];
    const puestos: { p: Punto; rumbo: number; color: number }[] = [];
    let n = 41;
    const azar = () => (n = (n * 16807) % 2147483647) / 2147483647;
    m.parqueaderos.forEach((poly) => {
      const esquinas = poly.map((a, i) => [a, poly[(i + 1) % poly.length]] as const);
      const [a, b] = esquinas.reduce((x, y) => (Math.hypot(y[1][0] - y[0][0], y[1][1] - y[0][1]) > Math.hypot(x[1][0] - x[0][0], x[1][1] - x[0][1]) ? y : x));
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(ang), s = Math.sin(ang);
      const u = poly.map((p) => p[0] * c + p[1] * s), v = poly.map((p) => -p[0] * s + p[1] * c);
      const taxis = poly.reduce((t, p) => t + p[0], 0) / poly.length > 0;
      for (let y = Math.min(...v) + 3; y < Math.max(...v) - 2; y += 8)
        for (let x = Math.min(...u) + 2; x < Math.max(...u) - 1; x += taxis ? 5.2 : 3.1) {
          const p: Punto = [x * c - y * s, x * s + y * c];
          if (!dentro(p, poly) || azar() < (taxis ? 0.2 : 0.35)) continue;
          puestos.push({ p, rumbo: taxis ? ang : ang + Math.PI / 2, color: taxis ? 0xf4c316 : colores[Math.floor(azar() * colores.length)] });
        }
    });
    this.escena.add(autos(puestos));
  }

  private alumbrado(m: Mapa): void {
    const puntos: Punto[] = [];
    m.tramos.forEach(([a, b], i) => {
      const A = m.nodos[a], B = m.nodos[b], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (L < 30 || i % 2) return;
      const p: Punto = [(A[0] + B[0]) / 2 - ((B[1] - A[1]) / L) * 6, (A[1] + B[1]) / 2 + ((B[0] - A[0]) / L) * 6];
      if (!m.edificios.some((e) => dentro(p, e.pts))) puntos.push(p);
    });
    this.escena.add(postes(puntos, this.lamparas));
  }

  private construirSitios(sitios: Sitio[]): void {
    const patio = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, transparent: true, opacity: 0.16 });
    const mats = MODULOS.map((x) => new THREE.MeshStandardMaterial({ color: x.color, transparent: true, opacity: 0.3 }));
    const g = new THREE.PlaneGeometry(12.5, 3.6).rotateX(-Math.PI / 2);
    const tono = (color: number) => new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.32 });
    const privadas = { Lavaderos: tono(0x25c7d9), 'Cambio de aceite': tono(0xb06be0), Parqueadero: tono(0xff6a5c) };
    const lineas = mergeGeometries([1.85, -1.85].map((z) => new THREE.PlaneGeometry(12.5, 0.22).rotateX(-Math.PI / 2).translate(0, 0.02, z)));
    const pintura = new THREE.MeshStandardMaterial({ color: 0xd8d8d2 });
    for (const s of sitios) {
      const m = new THREE.Mesh(g, s.modulo < 0 ? patio : mats[s.modulo]);
      m.position.set(s.pos[0], 0.34, s.pos[1]);
      m.rotation.y = -s.rumbo;
      if (s.servicio) m.material = privadas[s.servicio];
      m.userData = { sitio: s.id };
      this.marcas.push(m);
      const borde = new THREE.Mesh(lineas, pintura);
      borde.position.copy(m.position);
      borde.rotation.y = m.rotation.y;
      this.escena.add(m, borde);
    }
    MODULOS.forEach((x, i) => {
      const l = sitios.filter((s) => s.modulo === i);
      if (!l.length) return;
      const t = etiqueta(`Módulo ${x.nombre}`, `#${x.color.toString(16).padStart(6, '0')}`, 10);
      t.position.set(l.reduce((s, p) => s + p.pos[0], 0) / l.length, 24, l.reduce((s, p) => s + p.pos[1], 0) / l.length);
      this.etiquetas.add(t);
    });
  }

  private elegir(e: PointerEvent): Seleccion {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.rayo.setFromCamera(
      new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1),
      this.camara,
    );
    const toca = this.rayo.intersectObjects([...this.buses.values(), ...this.marcas, ...this.vias], true)[0];
    const d = toca?.object.userData;
    if (!d) return null;
    if (d['bus'] !== undefined) return { tipo: 'bus', id: d['bus'] };
    if (d['sitio'] !== undefined) return { tipo: 'sitio', id: d['sitio'] };
    return { tipo: 'via', id: d['via'] };
  }

  vista(v: Vista): void {
    this.seguir = false;
    const pos: Record<Vista, [number, number, number]> = { aerea: [-390, 410, 390], planta: [-30, 820, 61], calle: [-270, 70, 190], privada: [-460, 490, 390] };
    this.camara.position.set(...pos[v]);
    if (v === 'privada') this.controles.target.set(-120, 0, 80);
    else this.controles.target.set(-30, 0, 60);
    this.controles.update();
  }

  modoNoche(noche: boolean): void {
    this.escena.background = new THREE.Color(noche ? 0x0b1120 : 0xb9cde0);
    this.escena.fog = new THREE.Fog(this.escena.background, 900, 2300);
    this.sol.intensity = noche ? 0.3 : 2.2;
    this.cielo.intensity = noche ? 0.4 : 0.55;
    this.escena.environmentIntensity = noche ? 0.08 : 0.22;
    this.flota.vidrio.emissive.set(noche ? 0x6b5530 : 0x000000);
    this.flota.faros.emissive.set(noche ? 0xfff0c0 : 0x000000);
    this.flota.stops.emissive.set(noche ? 0x8a0000 : 0x000000);
    this.lamparas.emissiveIntensity = noche ? 2 : 0;
    this.fachadas.forEach((f) => (f.emissiveIntensity = noche ? 0.9 : 0));
  }

  verEtiquetas(ver: boolean): void {
    this.etiquetas.visible = ver;
  }

  dibujar(): void {
    const vivos = new Set<number>();
    for (const b of this.sim.buses) {
      vivos.add(b.id);
      let g = this.buses.get(b.id);
      if (!g) {
        g = this.flota.crear(colorEmpresa(b.empresa), b.id, b.placa);
        this.buses.set(b.id, g);
        this.escena.add(g);
      }
      g.position.set(b.pos[0], 0.2, b.pos[1]);
      g.rotation.y = -b.rumbo;
    }
    for (const [id, g] of this.buses) {
      if (vivos.has(id)) continue;
      this.escena.remove(g);
      this.flota.liberar(g);
      this.buses.delete(id);
    }
    this.vias.forEach((v, i) => (v.material = this.sim.red.bloqueados.has(i) ? this.matCerrada : this.matAsfalto));
    this.animarMovimientos();
    this.actualizarZona();
    this.resaltar();
    this.controles.update();
    this.renderer.render(this.escena, this.camara);
  }

  private resaltar(): void {
    const s = this.seleccion;
    const bus = s?.tipo === 'bus' ? this.sim.buses.find((b) => b.id === s.id) : undefined;
    const sitio = s?.tipo === 'sitio' ? this.sim.sitios[s.id] : undefined;
    const p = bus?.pos ?? sitio?.pos;
    this.aro.visible = !!p;
    if (p) this.aro.position.set(p[0], 1, p[1]);
    this.trazo.visible = !!bus?.camino.length;
    if (bus?.camino.length)
      this.trazo.geometry.setFromPoints([bus.pos, ...bus.camino.map((c) => c.p)].map(([x, z]) => new THREE.Vector3(x, 3, z)));
    if (this.seguir && bus) {
      const meta = new THREE.Vector3(bus.pos[0], 0, bus.pos[1]);
      const delta = meta.sub(this.controles.target).multiplyScalar(0.08);
      this.controles.target.add(delta);
      this.camara.position.add(delta);
    }
  }

  destruir(): void {
    this.observador.disconnect();
    this.controles.dispose();
    this.entorno.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
