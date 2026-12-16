"""Lanza las pruebas en Node de js/geo-asistente.js con fixtures generados al vuelo."""
import shutil
import subprocess
import zipfile
from fractions import Fraction
from pathlib import Path

import pytest
from PIL import Image

RAIZ = Path(__file__).resolve().parents[1]

KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name><![CDATA[Colonia E4]]></name><Polygon><outerBoundaryIs><LinearRing><coordinates>
-6.99091,37.224109,0 -6.995029,37.219803,0 -6.989965,37.216523,0 -6.986446,37.221239,0 -6.99091,37.224109,0
</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Balsa E2</name><Polygon><outerBoundaryIs><LinearRing><coordinates>
-6.99048,37.219052 -6.996446,37.211977 -6.993613,37.20914 -6.986189,37.208867 -6.99048,37.219052
</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Punto</name><Point><coordinates>-6.99,37.22</coordinates></Point></Placemark>
</Document></kml>"""


def dms(valor):
    valor = abs(valor)
    g = int(valor)
    m = int((valor - g) * 60)
    s = Fraction((valor - g - m / 60) * 3600).limit_denominator(1000000)
    return (Fraction(g), Fraction(m), s)


def fixtures(carpeta: Path):
    img = Image.new("RGB", (16, 16), (90, 120, 60))
    exif = Image.Exif()
    exif[0x8769] = {0x9003: "2025:05:05 10:11:12"}
    exif[0x8825] = {1: "N", 2: dms(37.2201234), 3: "W", 4: dms(-6.9903456)}
    img.save(carpeta / "foto_gps.jpg", exif=exif)
    img.save(carpeta / "foto_sin_gps.jpg")
    xmp = (b'<x:xmpmeta><rdf:Description drone-dji:GpsLatitude="37.1" '
           b'drone-dji:GpsLongtitude="-6.5"/></x:xmpmeta>')
    img.save(carpeta / "foto_xmp.jpg", xmp=xmp)
    (carpeta / "mision.kml").write_text(KML, encoding="utf-8")
    with zipfile.ZipFile(carpeta / "mision.kmz", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("files/leeme.txt", "x")
        z.writestr("doc.kml", KML)
    (carpeta / "no_zip.kmz").write_bytes(b"esto no es un zip" * 10)


@pytest.mark.skipif(shutil.which("node") is None, reason="sin Node")
def test_asistente_geo(tmp_path):
    fixtures(tmp_path)
    r = subprocess.run(["node", str(RAIZ / "tests/asistente_geo.js"), str(tmp_path)],
                       capture_output=True, text=True, timeout=60)
    print(r.stdout, r.stderr)
    assert r.returncode == 0, r.stdout + r.stderr
