/** Texturas generadas en un canvas: no dependen de imágenes externas. Las UV del mapa están en metros. */
import * as THREE from 'three';

let semilla = 5;
const azar = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;

/** Textura repetible; `metros` es el tamaño real que cubre un mosaico. */
function textura(px: number, metros: [number, number], pintar: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const lienzo = document.createElement('canvas');
  lienzo.width = lienzo.height = px;
  pintar(lienzo.getContext('2d')!);
  const t = new THREE.CanvasTexture(lienzo);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metros[0], 1 / metros[1]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function grano(c: CanvasRenderingContext2D, base: string, tonos: string[], n: number, radio: number): void {
  const { width: w, height: h } = c.canvas;
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    c.fillStyle = tonos[Math.floor(azar() * tonos.length)];
    const r = 1 + azar() * radio;
    c.fillRect(azar() * w, azar() * h, r, r);
  }
}

export const asfalto = (base: string) =>
  textura(256, [18, 18], (c) => grano(c, base, ['#ffffff14', '#00000022', '#ffffff0a', '#00000014'], 5000, 2.5));

export const cesped = () => textura(256, [30, 30], (c) => grano(c, '#566f3c', ['#6d8a47', '#465c31', '#7a8c4e55', '#3c5229'], 4000, 6));

export const tierra = () => textura(512, [160, 160], (c) => grano(c, '#6f7067', ['#7b7a70', '#63645c', '#878277', '#57654855'], 3500, 14));

export const adoquin = () =>
  textura(256, [8, 8], (c) => {
    grano(c, '#b4877a', ['#c09486', '#a5786c', '#bd9a8c'], 1800, 8);
    c.strokeStyle = '#6e4b4355';
    for (let i = 0; i <= 256; i += 32) {
      c.strokeRect(i, -1, 0.5, 258);
      c.strokeRect(-1, i, 258, 0.5);
    }
  });

/** Teja metálica acanalada con manchas de uso. */
export const cubierta = (base: string) =>
  textura(256, [12, 12], (c) => {
    grano(c, base, ['#00000018', '#ffffff14'], 700, 9);
    for (let x = 0; x < 256; x += 16) {
      c.fillStyle = '#00000030';
      c.fillRect(x, 0, 3, 256);
      c.fillStyle = '#ffffff22';
      c.fillRect(x + 3, 0, 3, 256);
    }
  });

/** Un vano de fachada: muro, ventana y antepecho. Cubre 4 m de ancho por 3,4 m de piso. */
export function fachada(muro: string): { color: THREE.CanvasTexture; luces: THREE.CanvasTexture } {
  const vanos = (c: CanvasRenderingContext2D, pintar: (x: number, y: number, i: number) => void) => {
    for (let i = 0; i < 16; i++) pintar((i % 4) * 64, Math.floor(i / 4) * 64, i);
  };
  const color = textura(256, [16, 13.6], (c) => {
    grano(c, muro, ['#00000012', '#ffffff10'], 900, 4);
    vanos(c, (x, y) => {
      c.fillStyle = '#d9d6ce';
      c.fillRect(x + 8, y + 12, 48, 36);
      c.fillStyle = '#2d3e50';
      c.fillRect(x + 11, y + 15, 42, 30);
      c.fillStyle = '#ffffff30';
      c.fillRect(x + 11, y + 15, 20, 30);
      c.fillStyle = '#d9d6ce';
      c.fillRect(x + 31, y + 15, 2, 30);
    });
  });
  const luces = textura(256, [16, 13.6], (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 256, 256);
    vanos(c, (x, y) => {
      if (azar() < 0.45) {
        c.fillStyle = azar() < 0.7 ? '#ffcf7a' : '#cfe4ff';
        c.fillRect(x + 11, y + 15, 42, 30);
      }
    });
  });
  return { color, luces };
}
