"""Genera data/referencia/municipios.js (window.MUNICIPIOS) para el buscador de lugares del asistente.

Lee data/referencia/municipios_andalucia.geojson (IGN, CC-BY 4.0) y guarda, por municipio:
[nombre, provincia, [oeste, sur, este, norte], contorno simplificado].
Es un .js y no un .json para que funcione también abriendo la página en local (file://).

Uso: python scripts/municipios_js.py
"""
import json
from pathlib import Path

from shapely.geometry import mapping, shape

RAIZ = Path(__file__).resolve().parents[1]
ORIGEN = RAIZ / "data/referencia/municipios_andalucia.geojson"
DESTINO = RAIZ / "data/referencia/municipios.js"


def anillos(geom):
    polis = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    return [[[round(x, 3), round(y, 3)] for x, y in p.exterior.coords] for p in polis]


def main():
    datos = json.loads(ORIGEN.read_text(encoding="utf-8"))
    filas = []
    for f in datos["features"]:
        p = f["properties"]
        g = shape(f["geometry"])
        s = g.simplify(0.004, preserve_topology=True)
        filas.append([p["municipio"], p["provincia"], [round(v, 4) for v in g.bounds], anillos(s)])
    filas.sort(key=lambda r: (r[0], r[1]))
    js = ("/* Municipios de Andalucía (IGN, CC-BY 4.0), contorno simplificado. Generado por scripts/municipios_js.py */\n"
          "window.MUNICIPIOS = " + json.dumps(filas, ensure_ascii=False, separators=(",", ":")) + ";\n")
    DESTINO.write_text(js, encoding="utf-8")
    print(f"{len(filas)} municipios · {len(js) // 1024} KB")


if __name__ == "__main__":
    main()
