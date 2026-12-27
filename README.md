<!-- Este archivo lo genera scripts/readme.py en cada actualización. No lo edites a mano. -->

# Geoportal RPAs AMAYA

Repositorio de misiones aéreas con dron del operador **AMAYA** (departamento IDi) en Andalucía.

**[Abrir el visor →](https://jesuschaves.github.io/geoportal_v2/)**

| Misiones | Superficie volada (suma) | Periodo | Última actualización |
|---:|---:|---|---|
| **216** | 16.407,5 ha | 15/09/2022 – 10/12/2026 | 27/12/2026 23:52 |

## Cómo funciona

```
Piloto → Google Form → Google Sheet
            │  (Apps Script: aviso inmediato a GitHub)
            ▼
GitHub Action «Actualizar misiones»  ← también cada hora y a mano
  · lee la Sheet con una cuenta de servicio (solo lectura)
  · valida cada fila (WKT, coordenadas en Andalucía, fechas, números)
  · genera data/misiones.geojson, data/misiones.js y data/informe.json
  · regenera este README · commit solo si algo cambia
            ▼
GitHub Pages → visor Leaflet (index.html)
```

Una misión nueva aparece en el visor en 1-2 minutos. Las filas con errores no se publican: el motivo queda en `data/informe.json` y en el resumen de cada ejecución de la Action.

## Misiones

### Últimas misiones

| Fecha | Misión | Localidad |
|---|---|---|
| 10/12/2026 | [20261210](https://jesuschaves.github.io/geoportal_v2/#m=m20261224T002800) | Itálica |
| 22/10/2026 | [Presa de Rules](https://jesuschaves.github.io/geoportal_v2/#m=m20261223T144509) | Presa pantano de Rules |
| 20/10/2026 | [20261020_IR_Navas_B05](https://jesuschaves.github.io/geoportal_v2/#m=m20261215T103926) | Las Navas Berrocal |
| 09/07/2026 | [20260709_Conteo_Pollos_MDO](https://jesuschaves.github.io/geoportal_v2/#m=m20261223T153806) | Isla de la Liebre (Marismas del Odiel). Balsa E2, E3 y E4 |
| 30/06/2026 | [20260630_Conteo_Pollos_MDO](https://jesuschaves.github.io/geoportal_v2/#m=m20261223T153805) | Isla de la Liebre (Marismas del Odiel). Balsa E2, E3 y E4 |

### Por departamento

| Departamento | Misiones |
|---|---:|
| IDi | 158 |
| UGC | 48 |
| Cauces | 5 |
| Oficina Proyectos | 3 |
| Oficina Técnica | 2 |

### Por tipo de vuelo

| Tipo de vuelo | Misiones |
|---|---:|
| Fotogrametria | 122 |
| Fotogrametria e inspeccion | 79 |
| Inspeccion | 7 |
| Fotogrametria y audiovisual | 4 |
| Audiovisual | 1 |
| Demostrativo | 1 |
| Fotogrametria y 3D | 1 |
| Toma de muestras | 1 |

### Por año

| Año | Misiones |
|---|---:|
| 2026 | 29 |
| 2025 | 32 |
| 2024 | 27 |
| 2023 | 80 |
| 2022 | 48 |

## El visor

- Mapas base: híbrido (ortofoto PNOA + nombres IGN, por defecto), OpenStreetMap, mapa base IGN y ortofoto PNOA. Necesitan internet.
- Polígonos con borde y relleno suaves por departamento (cada uno con su color y tipo de trazo). Las misiones que cumplen un filtro o búsqueda se marcan en amarillo; la seleccionada, en amarillo con anillo en el centroide y ficha en el panel lateral.
- La búsqueda también encuentra por municipio y provincia (calculados a partir del centroide con los límites municipales del IGN, CC-BY 4.0).
- Búsqueda y filtros en cascada: Departamento › Fecha › Tipo de vuelo › Piloto › Localidad. Cada filtro solo ofrece los valores que quedan tras los anteriores, y el mapa se ajusta a las misiones filtradas.
- Enlace directo a una misión: `index.html#m=<id>`.
- Funciona también abriendo `index.html` en local (Leaflet incluido en `vendor/`, datos en `data/misiones.js`).

## Cómo añadir una misión

1. Abre el asistente **Nueva misión** (`nueva-mision.html`, botón «Registrar misión» del visor). Marca la zona volada de una de estas tres formas: dibujándola en el mapa, con una foto del dron y un radio, o con un archivo KML/KMZ. La foto y el archivo se leen en el navegador: no se suben a ningún sitio.
2. Pulsa «Continuar en el formulario»: el Google Form se abre con el polígono (WKT), la LATITUD y la LONGITUD ya rellenos.
3. Nombre de la misión: el mismo que la carpeta del vuelo en el repositorio del Operador. Si lleva una fecha AAAAMMDD (en cualquier posición), debe ser la del vuelo.
4. Si un taxón, tipo de vuelo, departamento, piloto, aeronave, sensor o zona no está en la lista, escríbelo en «Otro»: quedará como opción para la próxima vez.
5. Si rellenas el Form a mano, el polígono va en WKT, EPSG:4326, orden *longitud latitud*: `POLYGON ((-6.2 36.4, -6.1 36.4, -6.1 36.5, -6.2 36.4))`.

> Cualquier respuesta válida se publica. Si haces una prueba, borra después su fila de la Sheet.

## Estructura del repositorio

```
index.html                      Visor
css/visor.css · js/visor.js     Estilo y lógica del visor
vendor/leaflet/                 Leaflet 1.9.4 (local)
images/                         Logos
data/misiones.geojson           Misiones publicadas (generado)
data/misiones.js                Las mismas misiones para abrir el visor sin servidor (generado)
data/informe.json               Filas rechazadas y avisos (generado)
data/referencia/                Límites municipales de Andalucía (IGN, CC-BY 4.0, vía es-atlas)
scripts/modelo.py               Validación y limpieza de cada fila de la Sheet
scripts/fuente_sheet.py         Lectura de la Sheet con la cuenta de servicio
scripts/generar.py              Genera data/
scripts/territorio.py           Municipio y provincia de cada misión
scripts/readme.py               Genera este README
scripts/informe_validacion.py   Informe de calidad de la Sheet (Action «Validar Sheet»)
apps-script/formulario.gs       Script del Form: listas que crecen y aviso a GitHub
.github/workflows/              Actions «Actualizar misiones» y «Validar Sheet»
tests/                          Tests de datos (pytest) y del visor (Chrome)
```

## Mantenimiento

- **Secreto `GCP_SA_KEY`** (GitHub → Settings → Secrets → Actions): clave de la cuenta de servicio con permiso de lectura sobre la Sheet.
- **Token del Form** (`GITHUB_TOKEN` en Propiedades del script de Apps Script): permite el aviso inmediato. Al caducar, las misiones siguen publicándose con la ejecución horaria; crea otro token y sustitúyelo.
- **Ejecutar a mano**: Actions → «Actualizar misiones» → *Run workflow*. La casilla «forzar» publica aunque desaparezcan más del 30 % de las misiones.
- **Informe de calidad**: Actions → «Validar Sheet (informe)» → *Run workflow*.
- **Pruebas**: `pip install -r requirements.txt && python -m pytest tests`.

## Contacto

Para solicitar los entregables de un vuelo: jesus.chaves.posadillo@juntadeandalucia.es
