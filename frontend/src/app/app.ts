import { afterNextRender, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Escena, Seleccion, Vista } from './escena/escena';
import { Mapa, MODULOS, Red } from './sim/red';
import { Catalogo, colorEmpresa, ESTADOS, Simulacion } from './sim/simulacion';

/** Minutos simulados en formato legible. */
const duracion = (min: number) => (min < 60 ? `${Math.floor(min)} min` : `${Math.floor(min / 60)} h ${Math.floor(min % 60)} min`);

interface Detalle {
  titulo: string;
  filas: [string, string][];
  accion?: string;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly lienzo = viewChild.required<ElementRef<HTMLElement>>('lienzo');
  private sim?: Simulacion;
  private escena?: Escena;
  private cuadro = 0;

  readonly modulos = MODULOS.map((m) => ({ nombre: m.nombre, color: `#${m.color.toString(16).padStart(6, '0')}` }));
  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly pausa = signal(false);
  readonly velocidad = signal(2);
  readonly llegadas = signal(12);
  readonly noche = signal(false);
  readonly etiquetas = signal(true);
  readonly siguiendo = signal(false);
  readonly paneles = signal(window.innerWidth > 760);
  readonly cifras = signal({ moviendo: 0, abordando: 0, patio: 0, ocupacion: 0, cerradas: 0 });
  readonly parque = signal({ actual: 0, cupo: 0, inicial: 0, ingresos: 0, salidas: 0 });
  readonly empresas = signal<{ nombre: string; color: string; cuantos: number }[]>([]);
  readonly detalle = signal<Detalle | null>(null);
  readonly pestana = signal<'salidas' | 'privada'>('salidas');
  readonly zona = signal<{ id: number; placa: string; empresa: string; servicio: string; tiempo: string }[]>([]);
  readonly porServicio = signal<{ nombre: string; cuantos: number }[]>([]);
  readonly salidas = signal<{ id: number; destino: string; empresa: string; placa: string; seg: number }[]>([]);

  constructor() {
    const fin = inject(DestroyRef);
    fin.onDestroy(() => {
      cancelAnimationFrame(this.cuadro);
      this.escena?.destruir();
    });
    afterNextRender(() => void this.iniciar());
  }

  private async iniciar(): Promise<void> {
    try {
      const r = await fetch('terminal.json');
      if (!r.ok) throw new Error(`terminal.json: ${r.status}`);
      const mapa = (await r.json()) as Mapa;
      const e = await fetch('empresas.json');
      if (!e.ok) throw new Error(`empresas.json: ${e.status}`);
      this.sim = new Simulacion(new Red(mapa), (await e.json()) as Catalogo);
      this.sim.poblar();
      this.escena = new Escena(this.lienzo().nativeElement, this.sim, (s) => this.elegir(s));
      this.estado.set('listo');
      this.bucle();
    } catch (e) {
      console.error('terminal: no se pudo iniciar el modelo', e);
      this.estado.set('error');
    }
  }

  private bucle(): void {
    let antes = performance.now(), refresco = 0;
    const paso = (ahora: number) => {
      let dt = Math.min((ahora - antes) / 1000, 0.1) * (this.pausa() ? 0 : this.velocidad());
      antes = ahora;
      for (; dt > 0; dt -= 0.1) this.sim!.avanzar(Math.min(dt, 0.1));
      this.escena!.dibujar();
      if (ahora - refresco > 250) {
        refresco = ahora;
        this.actualizar();
      }
      this.cuadro = requestAnimationFrame(paso);
    };
    this.cuadro = requestAnimationFrame(paso);
  }

  private actualizar(): void {
    const s = this.sim!;
    const cuenta = (e: string) => s.buses.filter((b) => b.estado === e).length;
    const darsenas = s.sitios.filter((x) => x.tipo === 'darsena');
    this.cifras.set({
      moviendo: s.buses.filter((b) => b.camino.length).length,
      abordando: cuenta('abordando'),
      patio: cuenta('en_patio'),
      ocupacion: Math.round((100 * darsenas.filter((x) => x.bus !== null).length) / darsenas.length),
      cerradas: s.red.bloqueados.size,
    });
    this.parque.set({ actual: s.buses.length, cupo: s.maximo, inicial: s.inicial, ingresos: s.ingresos, salidas: s.salidas });
    this.empresas.set(
      s.catalogo.empresas
        .map((nombre, i) => ({
          nombre,
          color: `#${colorEmpresa(i).toString(16).padStart(6, '0')}`,
          cuantos: s.buses.filter((b) => b.empresa === i).length,
        }))
        .filter((e) => e.cuantos)
        .sort((a, b) => b.cuantos - a.cuantos || a.nombre.localeCompare(b.nombre)),
    );
    const privados = s.buses.filter((b) => b.privado).sort((a, b) => a.privado!.desde - b.privado!.desde);
    this.zona.set(
      privados.map((b) => ({
        id: b.id,
        placa: b.placa,
        empresa: s.catalogo.empresas[b.empresa],
        servicio: b.privado!.servicio,
        tiempo: duracion(s.tiempo - b.privado!.desde),
      })),
    );
    this.porServicio.set(
      s.red.mapa.servicios.map((v) => ({ nombre: v.nombre, cuantos: privados.filter((b) => b.privado!.servicio === v.nombre).length })),
    );
    this.salidas.set(
      s.buses
        .filter((b) => b.estado === 'abordando')
        .sort((a, b) => a.espera - b.espera)
        .slice(0, 6)
        .map((b) => ({ id: b.id, destino: b.destino, placa: b.placa, empresa: s.catalogo.empresas[b.empresa], seg: Math.max(0, Math.ceil(b.espera)) })),
    );
    this.describir();
  }

  elegir(sel: Seleccion): void {
    if (!this.escena) return;
    this.escena.seleccion = sel;
    this.escena.seguir = false;
    this.siguiendo.set(false);
    this.describir();
  }

  private describir(): void {
    const sel = this.escena?.seleccion, s = this.sim!;
    let d: Detalle | null = null;
    if (sel?.tipo === 'bus') {
      const b = s.buses.find((x) => x.id === sel.id);
      if (b) {
        d = {
          titulo: `Bus ${b.placa}`,
          filas: [
            ['Empresa', s.catalogo.empresas[b.empresa]],
            ['Destino', b.destino],
            ['Módulo', MODULOS[b.modulo].nombre],
            ['Estado', ESTADOS[b.estado]],
            ['Puesto', b.sitio?.nombre ?? '—'],
            ['Zona privada', b.privado ? `${b.privado.servicio}, hace ${duracion(s.tiempo - b.privado.desde)}` : 'No está'],
            ['Pasajeros', `${b.pasajeros} / 40`],
          ],
          accion: b.estado === 'abordando' || b.estado === 'en_patio' ? 'Despachar ahora' : undefined,
        };
      } else this.elegir(null);
    } else if (sel?.tipo === 'sitio') {
      const x = s.sitios[sel.id];
      const b = s.buses.find((o) => o.id === x.bus);
      d = {
        titulo: x.nombre,
        filas: [
          ['Módulo', x.servicio ? `Zona privada · ${x.servicio}` : x.modulo < 0 ? 'Patio de espera' : MODULOS[x.modulo].nombre],
          ['Ocupación', b ? `${b.placa} · ${ESTADOS[b.estado]}` : 'Libre'],
        ],
      };
    } else if (sel?.tipo === 'via') {
      const [, , unico] = s.red.mapa.tramos[sel.id];
      const cerrada = s.red.bloqueados.has(sel.id);
      d = {
        titulo: `Vía interna ${sel.id + 1}`,
        filas: [
          ['Sentido', unico ? 'Único' : 'Doble'],
          ['Estado', cerrada ? 'Cerrada' : 'Abierta'],
        ],
        accion: cerrada ? 'Reabrir vía' : 'Cerrar vía',
      };
    }
    this.detalle.set(d);
  }

  accion(): void {
    const sel = this.escena?.seleccion;
    if (sel?.tipo === 'via') this.sim!.alternarVia(sel.id);
    if (sel?.tipo === 'bus') {
      const b = this.sim!.buses.find((x) => x.id === sel.id);
      if (b) this.sim!.despachar(b);
    }
    this.actualizar();
  }

  seguir(): void {
    if (!this.escena) return;
    this.escena.seguir = !this.escena.seguir;
    this.siguiendo.set(this.escena.seguir);
  }

  ingresar(): void {
    const b = this.sim?.ingresar();
    if (b) this.elegir({ tipo: 'bus', id: b.id });
  }

  cambiarLlegadas(v: string): void {
    this.llegadas.set(Number(v));
    if (this.sim) this.sim.llegadasPorMinuto = Number(v);
  }

  abrir(p: 'salidas' | 'privada'): void {
    this.pestana.set(p);
    this.elegir(null);
    if (p === 'privada') this.vista('privada');
  }

  vista(v: Vista): void {
    this.siguiendo.set(false);
    this.escena?.vista(v);
  }

  alternarNoche(): void {
    this.noche.update((n) => !n);
    this.escena?.modoNoche(this.noche());
  }

  alternarEtiquetas(): void {
    this.etiquetas.update((n) => !n);
    this.escena?.verEtiquetas(this.etiquetas());
  }
}
