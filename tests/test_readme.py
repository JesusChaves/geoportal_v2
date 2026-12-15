import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import readme  # noqa: E402


def mision(i, fecha, dep="IDi", tipo="Inspeccion"):
    return {"type": "Feature", "properties": {
        "id": f"m{i}", "nombre": f"{fecha.replace('-', '')}_M|{i}", "fecha": fecha, "localidad": "Lugar",
        "departamento": dep, "tipo_vuelo": tipo, "area_ha": 1234.5}}


def test_readme_con_estadisticas_y_enlaces():
    g = {"metadata": {"actualizado": "2026-12-15T11:49:25+01:00", "contacto": "c@ejemplo.es"},
         "features": [mision(1, "2024-02-01"), mision(2, "2025-05-05", "UGC", "Fotogrametria"), mision(3, "2026-10-20")]}
    t = readme.generar(g)
    assert "| **3** | 3.703,5 ha | 01/02/2024 – 20/10/2026 | 15/12/2026 11:49 |" in t
    assert "#m=m3" in t and "20261020_M\\|3" in t
    assert "| UGC | 1 |" in t and "| 2026 | 1 |" in t
    assert "c@ejemplo.es" in t
    assert "docs.google.com/forms" not in t


def test_readme_determinista():
    g = {"metadata": {}, "features": [mision(1, "2024-02-01")]}
    assert readme.generar(g) == readme.generar(json.loads(json.dumps(g)))


def test_readme_sin_misiones():
    assert "| **0** |" in readme.generar({"metadata": {}, "features": []})
