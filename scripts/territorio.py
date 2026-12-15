"""Municipio y provincia de cada misión a partir de su centroide.

Usa data/referencia/municipios_andalucia.geojson (785 municipios; límites del
IGN, licencia CC-BY 4.0, vía es-atlas). Sin dependencias externas.
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

RUTA = Path(__file__).resolve().parents[1] / "data" / "referencia" / "municipios_andalucia.geojson"
DISTANCIA_MAXIMA_KM = 3.0  # para puntos en la costa o en láminas de agua fuera de los límites


def _anillos(geom: dict):
    poligonos = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return poligonos


def _dentro_anillo(x: float, y: float, anillo) -> bool:
    dentro = False
    j = len(anillo) - 1
    for i in range(len(anillo)):
        xi, yi = anillo[i][0], anillo[i][1]
        xj, yj = anillo[j][0], anillo[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            dentro = not dentro
        j = i
    return dentro


def _dentro(x: float, y: float, geom: dict) -> bool:
    for poligono in _anillos(geom):
        if _dentro_anillo(x, y, poligono[0]) and not any(_dentro_anillo(x, y, h) for h in poligono[1:]):
            return True
    return False


def _km(x1: float, y1: float, x2: float, y2: float) -> float:
    kx = 111.32 * math.cos(math.radians((y1 + y2) / 2))
    return math.hypot((x2 - x1) * kx, (y2 - y1) * 110.57)


def _distancia_segmento(x, y, a, b) -> float:
    kx = 111.32 * math.cos(math.radians(y))
    ax, ay, bx, by, px, py = a[0] * kx, a[1] * 110.57, b[0] * kx, b[1] * 110.57, x * kx, y * 110.57
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


@lru_cache(maxsize=1)
def municipios() -> list[tuple[dict, dict, tuple]]:
    datos = json.loads(RUTA.read_text(encoding="utf-8"))
    salida = []
    for f in datos["features"]:
        xs = [p[0] for pol in _anillos(f["geometry"]) for p in pol[0]]
        ys = [p[1] for pol in _anillos(f["geometry"]) for p in pol[0]]
        salida.append((f["properties"], f["geometry"], (min(xs), min(ys), max(xs), max(ys))))
    return salida


def localizar(lon: float, lat: float) -> dict:
    """{"municipio", "provincia"} del punto; None en ambos si está fuera de Andalucía."""
    margen = DISTANCIA_MAXIMA_KM / 100
    cercano, mejor = None, DISTANCIA_MAXIMA_KM
    for props, geom, (x0, y0, x1, y1) in municipios():
        if x0 <= lon <= x1 and y0 <= lat <= y1 and _dentro(lon, lat, geom):
            return {"municipio": props["municipio"], "provincia": props["provincia"]}
        if x0 - margen <= lon <= x1 + margen and y0 - margen <= lat <= y1 + margen:
            for poligono in _anillos(geom):
                anillo = poligono[0]
                for a, b in zip(anillo, anillo[1:]):
                    d = _distancia_segmento(lon, lat, a, b)
                    if d < mejor:
                        mejor, cercano = d, props
    if cercano:
        return {"municipio": cercano["municipio"], "provincia": cercano["provincia"]}
    return {"municipio": None, "provincia": None}
