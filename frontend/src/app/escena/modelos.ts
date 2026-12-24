/** Buses, vehículos y árboles. Las geometrías se comparten entre todas las copias. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Punto } from '../sim/red';

const std = (color: number, roughness = 0.6, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

function cajas(lista: [number, number, number, number, number, number][]): THREE.BufferGeometry {
  return mergeGeometries(lista.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)));
}

export class FlotaBuses {
  readonly vidrio = std(0x16222e, 0.08, 0.85);
  readonly faros = std(0xfff6d8, 0.3);
  readonly stops = std(0xb3201a, 0.4);
  private readonly blanco = std(0xe8e8e4, 0.45);
  private readonly negro = std(0x17181a, 0.85);
  private readonly rin = std(0xb9bdc2, 0.3, 0.8);
  private readonly pinturas = new Map<number, THREE.Material>();

  private readonly carroceria = new RoundedBoxGeometry(11.6, 2.75, 2.75, 3, 0.45).translate(0, 2.05, 0);
  private readonly ventanas = cajas([
    [8.9, 0.95, 2.8, -0.35, 2.55, 0],
    [0.12, 1.55, 2.3, 5.78, 2.3, 0],
    [0.12, 0.8, 2.1, -5.78, 2.65, 0],
    [1.0, 1.9, 2.8, 4.75, 1.9, 0],
  ]);
  private readonly parales = cajas([-3.3, -1.7, -0.1, 1.5, 3.1].map((x) => [0.16, 0.97, 2.83, x, 2.55, 0]));
  private readonly techo = mergeGeometries([
    new RoundedBoxGeometry(10.4, 0.22, 2.3, 2, 0.1).translate(-0.2, 3.5, 0),
    new RoundedBoxGeometry(3.2, 0.4, 1.7, 2, 0.15).translate(-1.6, 3.75, 0),
  ]);
  private readonly franja = cajas([[11.0, 0.28, 2.79, -0.1, 1.55, 0]]);
  private readonly bajos = cajas([
    [11.3, 0.45, 2.55, 0, 0.75, 0],
    [0.35, 0.5, 2.8, 5.75, 0.85, 0],
    [0.35, 0.5, 2.8, -5.75, 0.85, 0],
    [0.45, 0.35, 0.2, 5.6, 2.6, 1.62],
    [0.45, 0.35, 0.2, 5.6, 2.6, -1.62],
  ]);
  private readonly luzDelantera = cajas([[0.1, 0.28, 0.55, 5.82, 1.15, 0.85], [0.1, 0.28, 0.55, 5.82, 1.15, -0.85]]);
  private readonly luzTrasera = cajas([[0.1, 0.5, 0.3, -5.82, 1.25, 1.0], [0.1, 0.5, 0.3, -5.82, 1.25, -1.0]]);
  private readonly llantas = this.ruedas(0.62, 0.45);
  private readonly rines = this.ruedas(0.3, 0.5);

  private readonly rotuloTecho = new THREE.PlaneGeometry(4.8, 1.8).rotateX(-Math.PI / 2).translate(2.5, 3.64, 0);

  /** Placa legible desde arriba: fondo blanco y letras negras, como las de servicio público. */
  private placaTecho(placa: string): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#111';
    g.fillRect(0, 0, 256, 96);
    g.fillStyle = '#fff';
    g.fillRect(7, 7, 242, 82);
    g.fillStyle = '#111';
    g.font = '800 54px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(placa, 128, 52, 228);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return new THREE.Mesh(this.rotuloTecho, new THREE.MeshStandardMaterial({ map, roughness: 0.7 }));
  }

  /** Libera lo que es propio de un bus (la placa); el resto se comparte. */
  liberar(bus: THREE.Group): void {
    const m = bus.getObjectByName('placa') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    m.material.map?.dispose();
    m.material.dispose();
  }

  private ruedas(radio: number, ancho: number): THREE.BufferGeometry {
    const l: THREE.BufferGeometry[] = [];
    for (const x of [3.9, -2.9, -4.25])
      for (const z of [1.2, -1.2]) l.push(new THREE.CylinderGeometry(radio, radio, ancho, 14).rotateX(Math.PI / 2).translate(x, 0.62, z));
    return mergeGeometries(l);
  }

  crear(color: number, id: number, placa: string): THREE.Group {
    let pintura = this.pinturas.get(color);
    if (!pintura) this.pinturas.set(color, (pintura = std(color, 0.28, 0.35)));
    const acento = color === 0xf1f1ee ? std(0x1f8a5b) : this.blanco;
    const g = new THREE.Group();
    const piezas: [THREE.BufferGeometry, THREE.Material][] = [
      [this.carroceria, pintura], [this.ventanas, this.vidrio], [this.parales, this.negro], [this.techo, this.blanco],
      [this.franja, acento], [this.bajos, this.negro], [this.luzDelantera, this.faros], [this.luzTrasera, this.stops],
      [this.llantas, this.negro], [this.rines, this.rin],
    ];
    for (const [geo, mat] of piezas) {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = m.receiveShadow = true;
      m.userData = { bus: id };
      g.add(m);
    }
    const rotulo = this.placaTecho(placa);
    rotulo.name = 'placa';
    rotulo.userData = { bus: id };
    g.add(rotulo);
    return g;
  }
}

function copias(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, ubicar: (o: THREE.Object3D, i: number) => void): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.setScalar(1);
    ubicar(o, i);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  }
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Automóviles estacionados (o en fila, para los taxis). */
export function autos(puestos: { p: Punto; rumbo: number; color: number }[]): THREE.Object3D {
  const g = new THREE.Group();
  const lata = mergeGeometries([
    new RoundedBoxGeometry(4.3, 0.7, 1.9, 2, 0.25).translate(0, 0.75, 0),
    new RoundedBoxGeometry(2.1, 0.12, 1.7, 1, 0.05).translate(-0.3, 1.66, 0),
  ]);
  const cabina = new RoundedBoxGeometry(2.4, 0.65, 1.75, 2, 0.25).translate(-0.3, 1.3, 0);
  const ruedas = mergeGeometries(
    [1.4, -1.4].flatMap((x) => [0.85, -0.85].map((z) => new THREE.CylinderGeometry(0.38, 0.38, 0.3, 10).rotateX(Math.PI / 2).translate(x, 0.4, z))),
  );
  const ubicar = (o: THREE.Object3D, i: number) => {
    o.position.set(puestos[i].p[0], 0.1, puestos[i].p[1]);
    o.rotation.y = -puestos[i].rumbo;
  };
  const cuerpos = copias(lata, std(0xffffff, 0.3, 0.3), puestos.length, ubicar);
  const c = new THREE.Color();
  puestos.forEach((x, i) => cuerpos.setColorAt(i, c.set(x.color)));
  g.add(cuerpos, copias(cabina, std(0x1c2a38, 0.1, 0.8), puestos.length, ubicar), copias(ruedas, std(0x17181a, 0.9), puestos.length, ubicar));
  return g;
}

/** Árboles con tronco y copa de varios volúmenes, con variación de tamaño y tono. */
export function arboles(puntos: Punto[]): THREE.Object3D {
  let n = 23;
  const azar = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const tamano = puntos.map(() => 0.65 + azar() * 0.75);
  const giro = puntos.map(() => azar() * Math.PI * 2);
  const ubicar = (o: THREE.Object3D, i: number) => {
    o.position.set(puntos[i][0], 0, puntos[i][1]);
    o.rotation.y = giro[i];
    o.scale.setScalar(tamano[i]);
  };
  const copa = mergeGeometries(
    ([[0, 4.6, 0, 2.6], [1.5, 3.9, 0.6, 1.8], [-1.2, 3.8, -0.9, 1.9], [0.2, 5.8, -0.4, 1.6]] as const).map(([x, y, z, r]) =>
      new THREE.IcosahedronGeometry(r, 1).translate(x, y, z),
    ),
  );
  const follaje = copias(copa, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), puntos.length, ubicar);
  const tonos = [0x2f5a2c, 0x3f6d34, 0x55773a, 0x274a28, 0x62803f];
  const c = new THREE.Color();
  puntos.forEach((_, i) => follaje.setColorAt(i, c.set(tonos[Math.floor(azar() * tonos.length)])));
  const g = new THREE.Group();
  g.add(follaje, copias(new THREE.CylinderGeometry(0.25, 0.4, 3.4, 6).translate(0, 1.7, 0), std(0x5a4330, 1), puntos.length, ubicar));
  return g;
}

/** Postes de alumbrado; las luminarias comparten material para encenderlas de noche. */
export function postes(puntos: Punto[], luz: THREE.Material): THREE.Object3D {
  const ubicar = (o: THREE.Object3D, i: number) => o.position.set(puntos[i][0], 0, puntos[i][1]);
  const g = new THREE.Group();
  g.add(
    copias(new THREE.CylinderGeometry(0.14, 0.22, 10, 6).translate(0, 5, 0), std(0x555a60, 0.5, 0.6), puntos.length, ubicar),
    copias(new THREE.BoxGeometry(1.4, 0.3, 0.7).translate(0, 10.1, 0), luz, puntos.length, ubicar),
  );
  return g;
}
