"""Agrupa en «zonas recurrentes» los vuelos hechos en el mismo sitio.

Regla (decisión de Jesús, 16-dic-2026):
- Automática: dos vuelos son de la misma zona si sus polígonos se solapan en
  al menos el 50 % del polígono más pequeño (y por transitividad).
- Manual: si la columna ZONA de la Sheet está rellena, manda ella. Las misiones
  sin ZONA que caen en un grupo automático con una única ZONA la heredan.
- Solo se publican zonas con 2 vuelos o más.

Añade a cada misión: zona_id, zona_nombre y zona_n (o null si no es recurrente).
"""
from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.validation import make_valid

SOLAPE_MINIMO = 0.5


def _metros(geom):
    """Proyección local equirrectangular: basta para comparar áreas de polígonos pequeños."""
    k = math.cos(math.radians(geom.centroid.y))

    def conv(coords):
        return [(x * 111320 * k, y * 110540) for x, y, *_ in coords]

    def poli(p):
        return Polygon(conv(p.exterior.coords), [conv(i.coords) for i in p.interiors])

    if geom.geom_type == "Polygon":
        return poli(geom)
    return MultiPolygon([poli(p) for p in geom.geoms])


def _slug(texto: str) -> str:
    t = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-") or "zona"


def _clave_manual(texto) -> str | None:
    if texto is None:
        return None
    t = " ".join(str(texto).split())
    return _slug(t) if t else None


def solape(a, b) -> float:
    """Fracción del polígono más pequeño que cubre la intersección (0–1)."""
    if not a.intersects(b):
        return 0.0
    menor = min(a.area, b.area)
    return a.intersection(b).area / menor if menor > 0 else 0.0


def agrupar(features: list[dict]) -> None:
    n = len(features)
    geoms = []
    for f in features:
        g = shape(f["geometry"])
        if not g.is_valid:
            g = make_valid(g)
        geoms.append(_metros(g) if g.geom_type in ("Polygon", "MultiPolygon") else g)

    padre = list(range(n))

    def raiz(i):
        while padre[i] != i:
            padre[i] = padre[padre[i]]
            i = padre[i]
        return i

    for i in range(n):
        for j in range(i + 1, n):
            if solape(geoms[i], geoms[j]) >= SOLAPE_MINIMO:
                padre[raiz(i)] = raiz(j)

    textos = [" ".join(str(f["properties"].pop("zona", None) or "").split()) for f in features]
    manual = [_clave_manual(t) for t in textos]
    grupos = defaultdict(list)
    for i in range(n):
        grupos[raiz(i)].append(i)

    clave_final = [None] * n
    for miembros in grupos.values():
        manuales = {manual[i] for i in miembros if manual[i]}
        sin_manual = [i for i in miembros if not manual[i]]
        heredada = next(iter(manuales)) if len(manuales) == 1 else None
        primera = min(sin_manual, key=lambda i: (features[i]["properties"]["fecha"], features[i]["properties"]["id"]),
                      default=None)
        for i in miembros:
            if manual[i]:
                clave_final[i] = "m:" + manual[i]
            elif heredada:
                clave_final[i] = "m:" + heredada
            else:
                clave_final[i] = "a:" + features[primera]["properties"]["id"]

    zonas = defaultdict(list)
    for i, clave in enumerate(clave_final):
        zonas[clave].append(i)

    for clave, miembros in zonas.items():
        props = [features[i]["properties"] for i in miembros]
        if len(miembros) < 2:
            zona_id = nombre = n_vuelos = None
        else:
            n_vuelos = len(miembros)
            zona_id = ("z-" if clave.startswith("m:") else "z-auto-") + _slug(clave[2:])
            if clave.startswith("m:"):
                # Nombre: la forma más escrita en la Sheet para esa zona.
                nombre = Counter(textos[i] for i in miembros if textos[i]).most_common(1)[0][0]
            else:
                # Nombre: la localidad más corta (suele ser la más clara).
                localidades = [p.get("localidad") for p in props if p.get("localidad")]
                nombre = min(localidades, key=len) if localidades else props[0]["nombre"]
        for p in props:
            p["zona_id"], p["zona_nombre"], p["zona_n"] = zona_id, nombre, n_vuelos
