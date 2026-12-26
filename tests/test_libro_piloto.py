"""Lanza en Node las pruebas de apps-script/libro_piloto.gs (Sheets y Drive simulados)."""
import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node no está instalado")
def test_libro_piloto():
    r = subprocess.run(["node", str(RAIZ / "tests" / "libro_piloto.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "TODO OK" in r.stdout
