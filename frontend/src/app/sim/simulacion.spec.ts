import catalogoJson from '../../../public/empresas.json';
import mapaJson from '../../../public/terminal.json';
import { Mapa, Red } from './red';
import { Catalogo, Simulacion } from './simulacion';

const mapa = mapaJson as unknown as Mapa;
const catalogo = catalogoJson as unknown as Catalogo;

function azarFijo() {
  let n = 7;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}

describe('flujo de buses', () => {
  it('genera porterías, dársenas y patios', () => {
    const sim = new Simulacion(new Red(mapa), catalogo, azarFijo());
    expect(sim.red.entradas.length).toBeGreaterThan(0);
    expect(sim.red.salidas.length).toBeGreaterThan(0);
    expect(sim.sitios.filter((s) => s.tipo === 'darsena').length).toBeGreaterThan(20);
    expect(sim.sitios.filter((s) => s.tipo === 'patio').length).toBeGreaterThan(20);
  });

  it('despacha buses sin superar el cupo ni duplicar sitios', { timeout: 30000 }, () => {
    const sim = new Simulacion(new Red(mapa), catalogo, azarFijo());
    sim.poblar();
    for (let i = 0; i < 12000; i++) sim.avanzar(0.1);
    expect(sim.salidas).toBeGreaterThan(40);
    expect(sim.buses.length).toBeLessThanOrEqual(sim.maximo);
    expect(sim.ingresos).toBeGreaterThan(0);
    expect(sim.inicial + sim.ingresos - sim.salidas).toBe(sim.buses.length);
    const ocupados = sim.sitios.filter((s) => s.bus !== null);
    expect(new Set(ocupados.map((s) => s.bus)).size).toBe(ocupados.length);
  });

  it('sigue operando con una vía cerrada', () => {
    const sim = new Simulacion(new Red(mapa), catalogo, azarFijo());
    sim.poblar();
    sim.alternarVia(sim.sitios[0].tramo);
    for (let i = 0; i < 6000; i++) sim.avanzar(0.1);
    expect(sim.salidas).toBeGreaterThan(10);
  });

  it('registra qué buses están en la zona privada y hace cuánto', () => {
    const sim = new Simulacion(new Red(mapa), catalogo, azarFijo());
    for (const servicio of ['Lavaderos', 'Cambio de aceite', 'Parqueadero'])
      expect(sim.sitios.filter((s) => s.servicio === servicio).length).toBeGreaterThan(3);
    sim.poblar();
    const antes = sim.buses.filter((b) => b.privado);
    expect(antes.length).toBeGreaterThan(5);
    for (let i = 0; i < 6000; i++) sim.avanzar(0.1);
    for (const b of sim.buses) {
      if (b.estado === 'en_patio' && b.sitio?.servicio) expect(b.privado).not.toBeNull();
      if (b.privado) expect(sim.tiempo - b.privado.desde).toBeGreaterThanOrEqual(0);
    }
  });

  it('asigna a cada bus una ruta real de su empresa y módulo', () => {
    const sim = new Simulacion(new Red(mapa), catalogo, azarFijo());
    expect(catalogo.empresas.length).toBe(68);
    sim.poblar();
    for (const b of sim.buses) {
      expect(catalogo.rutas.some((r) => r[0] === b.empresa && r[3] === b.modulo && b.destino === `${r[1]}, ${r[2]}`)).toBe(true);
      if (b.estado === 'abordando') expect(b.modulo).toBe(b.sitio!.modulo);
    }
  });
});
