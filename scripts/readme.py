"""Genera README.md a partir de data/misiones.geojson.

Lo ejecuta la Action «Actualizar misiones» después de generar los datos.
La salida es determinista: si los datos no cambian, el README tampoco.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
VISOR = "https://jesuschaves.github.io/geoportal_v2/"
REPO = "https://github.com/JesusChaves/geoportal_v2"


def fecha_es(iso: str | None) -> str:
    if not iso:
        return "—"
    a, m, d = iso[:10].split("-")
    hora = f" {iso[11:16]}" if len(iso) > 15 else ""
    return f"{d}/{m}/{a}{hora}"


def num_es(x: float, dec: int = 1) -> str:
    return f"{x:,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def tabla(titulo_col: str, cuenta: Counter) -> list[str]:
    filas = [f"| {titulo_col} | Misiones |", "|---|---:|"]
    filas += [f"| {k} | {v} |" for k, v in sorted(cuenta.items(), key=lambda kv: (-kv[1], kv[0]))]
    return filas


def escapar(texto: str | None) -> str:
    return (texto or "—").replace("|", "\\|").replace("\n", " ")


def generar(geojson: dict) -> str:
    m = geojson.get("metadata", {})
    fs = [f["properties"] for f in geojson.get("features", [])]
    n = len(fs)
    fechas = sorted(p["fecha"] for p in fs)
    por_dep = Counter(p.get("departamento") or "Sin departamento" for p in fs)
    por_tipo = Counter(p.get("tipo_vuelo") or "Sin tipo" for p in fs)
    por_anio = Counter(p["fecha"][:4] for p in fs)
    area = sum(p.get("area_ha") or 0 for p in fs)
    recientes = sorted(fs, key=lambda p: (p["fecha"], p["nombre"]), reverse=True)[:5]

    l = [
        "<!-- Este archivo lo genera scripts/readme.py en cada actualización. No lo edites a mano. -->",
        "",
        "# Geoportal RPAs AMAYA",
        "",
        "Repositorio de misiones aéreas con dron del operador **AMAYA** (departamento IDi) en Andalucía.",
        "",
        f"**[Abrir el visor →]({VISOR})**",
        "",
        "| Misiones | Superficie volada (suma) | Periodo | Última actualización |",
        "|---:|---:|---|---|",
        f"| **{n}** | {num_es(area)} ha | {fecha_es(fechas[0]) if fechas else '—'} – {fecha_es(fechas[-1]) if fechas else '—'} | {fecha_es(m.get('actualizado'))} |",
        "",
        "## Cómo funciona",
        "",
        "```",
        "Piloto → Google Form → Google Sheet",
        "            │  (Apps Script: aviso inmediato a GitHub)",
        "            ▼",
        "GitHub Action «Actualizar misiones»  ← también cada hora y a mano",
        "  · lee la Sheet con una cuenta de servicio (solo lectura)",
        "  · valida cada fila (WKT, coordenadas en Andalucía, fechas, números)",
        "  · genera data/misiones.geojson, data/misiones.js y data/informe.json",
        "  · regenera este README · commit solo si algo cambia",
        "            ▼",
        "GitHub Pages → visor Leaflet (index.html)",
        "```",
        "",
        "Una misión nueva aparece en el visor en 1-2 minutos. Las filas con errores no se publican: el motivo queda en `data/informe.json` y en el resumen de cada ejecución de la Action.",
        "",
        "## Misiones",
        "",
        "### Últimas misiones",
        "",
        "| Fecha | Misión | Localidad |",
        "|---|---|---|",
    ]
    l += [f"| {fecha_es(p['fecha'])} | [{escapar(p['nombre'])}]({VISOR}#m={p['id']}) | {escapar(p.get('localidad'))} |"
          for p in recientes]
    l += ["", "### Por departamento", ""] + tabla("Departamento", por_dep)
    l += ["", "### Por tipo de vuelo", ""] + tabla("Tipo de vuelo", por_tipo)
    l += ["", "### Por año", "", "| Año | Misiones |", "|---|---:|"]
    l += [f"| {a} | {por_anio[a]} |" for a in sorted(por_anio, reverse=True)]
    l += [
        "",
        "## El visor",
        "",
        "- Mapas base: híbrido (ortofoto PNOA + nombres IGN, por defecto), OpenStreetMap, mapa base IGN y ortofoto PNOA. Necesitan internet.",
        "- Polígonos con borde y relleno suaves por departamento (cada uno con su color y tipo de trazo). Las misiones que cumplen un filtro o búsqueda se marcan en amarillo; la seleccionada, en amarillo con anillo en el centroide y ficha en el panel lateral.",
        "- La búsqueda también encuentra por municipio y provincia (calculados a partir del centroide con los límites municipales del IGN, CC-BY 4.0).",
        "- Búsqueda y filtros en cascada: Departamento › Fecha › Tipo de vuelo › Piloto › Localidad. Cada filtro solo ofrece los valores que quedan tras los anteriores, y el mapa se ajusta a las misiones filtradas.",
        "- Enlace directo a una misión: `index.html#m=<id>`.",
        "- Funciona también abriendo `index.html` en local (Leaflet incluido en `vendor/`, datos en `data/misiones.js`).",
        "",
        "## Cómo añadir una misión",
        "",
        "1. Abre el asistente **Nueva misión** (`nueva-mision.html`, botón «Registrar misión» del visor). "
        "Marca la zona volada de una de estas tres formas: dibujándola en el mapa, con una foto del dron y un radio, "
        "o con un archivo KML/KMZ. La foto y el archivo se leen en el navegador: no se suben a ningún sitio.",
        "2. Pulsa «Continuar en el formulario»: el Google Form se abre con el polígono (WKT), la LATITUD y la LONGITUD ya rellenos.",
        "3. Nombre de la misión: el mismo que la carpeta del vuelo en el repositorio del Operador. Si lleva una fecha AAAAMMDD (en cualquier posición), debe ser la del vuelo.",
        "4. Si un taxón, tipo de vuelo, departamento, piloto, aeronave, sensor o zona no está en la lista, escríbelo en «Otro»: quedará como opción para la próxima vez.",
        "5. Si rellenas el Form a mano, el polígono va en WKT, EPSG:4326, orden *longitud latitud*: "
        "`POLYGON ((-6.2 36.4, -6.1 36.4, -6.1 36.5, -6.2 36.4))`.",
        "",
        "> Cualquier respuesta válida se publica. Si haces una prueba, borra después su fila de la Sheet.",
        "",
        "## Estructura del repositorio",
        "",
        "```",
        "index.html                      Visor",
        "css/visor.css · js/visor.js     Estilo y lógica del visor",
        "vendor/leaflet/                 Leaflet 1.9.4 (local)",
        "images/                         Logos",
        "data/misiones.geojson           Misiones publicadas (generado)",
        "data/misiones.js                Las mismas misiones para abrir el visor sin servidor (generado)",
        "data/informe.json               Filas rechazadas y avisos (generado)",
        "data/referencia/                Límites municipales de Andalucía (IGN, CC-BY 4.0, vía es-atlas)",
        "scripts/modelo.py               Validación y limpieza de cada fila de la Sheet",
        "scripts/fuente_sheet.py         Lectura de la Sheet con la cuenta de servicio",
        "scripts/generar.py              Genera data/",
        "scripts/territorio.py           Municipio y provincia de cada misión",
        "scripts/readme.py               Genera este README",
        "scripts/informe_validacion.py   Informe de calidad de la Sheet (Action «Validar Sheet»)",
        "apps-script/formulario.gs       Script del Form: listas que crecen y aviso a GitHub",
        ".github/workflows/              Actions «Actualizar misiones» y «Validar Sheet»",
        "tests/                          Tests de datos (pytest) y del visor (Chrome)",
        "```",
        "",
        "## Mantenimiento",
        "",
        "- **Secreto `GCP_SA_KEY`** (GitHub → Settings → Secrets → Actions): clave de la cuenta de servicio con permiso de lectura sobre la Sheet.",
        "- **Token del Form** (`GITHUB_TOKEN` en Propiedades del script de Apps Script): permite el aviso inmediato. Al caducar, las misiones siguen publicándose con la ejecución horaria; crea otro token y sustitúyelo.",
        "- **Ejecutar a mano**: Actions → «Actualizar misiones» → *Run workflow*. La casilla «forzar» publica aunque desaparezcan más del 30 % de las misiones.",
        "- **Informe de calidad**: Actions → «Validar Sheet (informe)» → *Run workflow*.",
        "- **Pruebas**: `pip install -r requirements.txt && python -m pytest tests`.",
        "",
        "## Contacto",
        "",
        f"Para solicitar los entregables de un vuelo: {m.get('contacto', '—')}",
        "",
    ]
    return "\n".join(l)


def main() -> int:
    geojson = json.loads((RAIZ / "data/misiones.geojson").read_text(encoding="utf-8"))
    nuevo = generar(geojson)
    ruta = RAIZ / "README.md"
    if ruta.exists() and ruta.read_text(encoding="utf-8") == nuevo:
        print("README sin cambios")
        return 0
    ruta.write_text(nuevo, encoding="utf-8")
    print("README actualizado")
    return 0


if __name__ == "__main__":
    sys.exit(main())
