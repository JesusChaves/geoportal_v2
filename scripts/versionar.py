"""Añade ?v=<huella> a los CSS y JS que carga index.html.

Así el navegador descarga de nuevo un archivo solo cuando su contenido cambia
y nadie se queda con una versión antigua en caché. Es idempotente: si nada
cambia, index.html queda igual.

Uso: python scripts/versionar.py [carpeta_raiz]
"""
import hashlib
import re
import sys
from pathlib import Path

PAGINAS = {
    "index.html": ["vendor/leaflet/leaflet.css", "css/visor.css", "vendor/leaflet/leaflet.js",
                   "data/misiones.js", "js/visor.js"],
    "nueva-mision.html": ["vendor/leaflet/leaflet.css", "css/visor.css", "css/nueva-mision.css",
                          "vendor/leaflet/leaflet.js", "data/referencia/municipios.js", "data/misiones.js",
                          "js/geo-asistente.js",
                          "js/nueva-mision.js"],
}
RECURSOS = PAGINAS["index.html"]


def huella(ruta: Path) -> str:
    return hashlib.sha256(ruta.read_bytes()).hexdigest()[:10]


def versionar_pagina(raiz: Path, pagina: str, recursos: list[str]) -> bool:
    ruta = raiz / pagina
    html = original = ruta.read_text(encoding="utf-8")
    for rel in recursos:
        patron = re.compile(r'((?:href|src)=")' + re.escape(rel) + r'(?:\?v=[0-9a-f]+)?(")')
        if not patron.search(html):
            raise SystemExit(f"{pagina} no referencia {rel}")
        html = patron.sub(lambda m: f"{m.group(1)}{rel}?v={huella(raiz / rel)}{m.group(2)}", html)
    if html != original:
        ruta.write_text(html, encoding="utf-8")
        return True
    return False


def versionar(raiz: Path) -> bool:
    """Reescribe las páginas que existan. Devuelve True si alguna ha cambiado."""
    cambios = [versionar_pagina(raiz, p, r) for p, r in PAGINAS.items() if (raiz / p).exists()]
    return any(cambios)


if __name__ == "__main__":
    raiz = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    print("páginas actualizadas" if versionar(raiz) else "páginas sin cambios")
