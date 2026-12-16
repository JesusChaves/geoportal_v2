import shutil
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from versionar import PAGINAS, RECURSOS, huella, versionar  # noqa: E402

RAIZ = Path(__file__).resolve().parents[1]


def copia(tmp_path):
    for rel in RECURSOS + ["index.html"]:
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(RAIZ / rel, tmp_path / rel)
    return tmp_path


def test_versiona_y_es_idempotente(tmp_path):
    r = copia(tmp_path)
    versionar(r)
    html = (r / "index.html").read_text()
    for rel in RECURSOS:
        assert f"{rel}?v={huella(r / rel)}" in html
    assert versionar(r) is False


def test_cambia_solo_si_cambia_el_archivo(tmp_path):
    r = copia(tmp_path)
    versionar(r)
    (r / "js/visor.js").write_text((r / "js/visor.js").read_text() + "\n// cambio\n")
    assert versionar(r) is True
    assert f"js/visor.js?v={huella(r / 'js/visor.js')}" in (r / "index.html").read_text()


def test_index_del_repo_esta_al_dia():
    html = (RAIZ / "index.html").read_text()
    for rel in RECURSOS:
        assert f"{rel}?v={huella(RAIZ / rel)}" in html, f"ejecuta scripts/versionar.py ({rel})"


def test_todas_las_paginas_del_repo_al_dia():
    for pagina, recursos in PAGINAS.items():
        html = (RAIZ / pagina).read_text()
        for rel in recursos:
            assert f"{rel}?v={huella(RAIZ / rel)}" in html, f"ejecuta scripts/versionar.py ({pagina}: {rel})"
