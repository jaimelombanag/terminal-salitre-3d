# Terminal Salitre 3D

Prototipo interactivo de la Terminal de Transporte de Bogotá (Salitre) con flujo de buses simulado.
Solo front (Angular + Three.js); no tiene backend ni base de datos.

```bash
npm --prefix frontend start
```

Abre http://localhost:4321

- `scripts/preparar_empresas.py`: regenera `frontend/public/empresas.json` desde `empresas/`.
- `scripts/preparar_mapa.py`: regenera `frontend/public/terminal.json` desde OpenStreetMap.
- `frontend/src/app/sim/`: red vial, dársenas y simulación (con pruebas: `npx ng test`).
- `frontend/src/app/escena/`: escena 3D.

Datos reales: edificios, vías internas y sus sentidos (© colaboradores de OpenStreetMap, ODbL).
Reales también: empresas, destinos y módulo de cada una (consulta oficial de La Terminal, ver `empresas/`).
Supuestos: ubicación y cantidad de dársenas y patios, zona de cada módulo en el edificio, colores de los buses, placas,
qué ruta toca a cada bus, tiempos, frecuencia de llegada y alturas de los edificios.

Para publicarlo en la plataforma TL falta el andamiaje (`tl-app.yml`, CI, `.tl/`) y decidir si lleva backend.
