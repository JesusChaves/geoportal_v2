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

RECURSOS = ["vendor/leaflet/leaflet.css", "css/visor.css", "vendor/leaflet/leaflet.js",
            "data/misiones.js", "js/visor.js"]


def huella(ruta: Path) -> str:
    return hashlib.sha256(ruta.read_bytes()).hexdigest()[:10]


def versionar(raiz: Path) -> bool:
    """Reescribe index.html. Devuelve True si ha cambiado."""
    indice = raiz / "index.html"
    html = original = indice.read_text(encoding="utf-8")
    for rel in RECURSOS:
        patron = re.compile(r'((?:href|src)=")' + re.escape(rel) + r'(?:\?v=[0-9a-f]+)?(")')
        if not patron.search(html):
            raise SystemExit(f"index.html no referencia {rel}")
        html = patron.sub(lambda m: f"{m.group(1)}{rel}?v={huella(raiz / rel)}{m.group(2)}", html)
    if html != original:
        indice.write_text(html, encoding="utf-8")
        return True
    return False


if __name__ == "__main__":
    raiz = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    print("index.html actualizado" if versionar(raiz) else "index.html sin cambios")
