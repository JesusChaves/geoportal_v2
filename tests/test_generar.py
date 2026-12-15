import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import generar  # noqa: E402
from test_modelo import CABECERA, fila  # noqa: E402


def hoja(n=3, **cambios):
    filas = [fila(**{"Marca temporal": f"1/1/2025 0:00:{i:02d}", "NOMBRE DE LA MISION": f"20240201_M{i}",
                     **cambios}) for i in range(n)]
    return [CABECERA, *filas]


def test_primera_ejecucion_escribe_los_tres_archivos(tmp_path):
    r = generar.actualizar(hoja(), tmp_path, ahora="2026-12-15T12:00:00+01:00")
    assert r["cambiado"]
    g = json.loads((tmp_path / "misiones.geojson").read_text(encoding="utf-8"))
    assert g["type"] == "FeatureCollection" and g["metadata"]["n_misiones"] == 3
    assert g["metadata"]["contacto"] == "jesus.chaves.posadillo@juntadeandalucia.es"
    js = (tmp_path / "misiones.js").read_text(encoding="utf-8")
    assert js.splitlines()[1].startswith("window.MISIONES = {")
    assert json.loads(js.split("window.MISIONES = ", 1)[1].rstrip().rstrip(";")) == g
    inf = json.loads((tmp_path / "informe.json").read_text(encoding="utf-8"))
    assert inf["publicadas"] == 3 and inf["rechazadas"] == []


def test_sin_cambios_no_escribe(tmp_path):
    generar.actualizar(hoja(), tmp_path, ahora="2026-12-15T12:00:00+01:00")
    antes = (tmp_path / "misiones.geojson").stat().st_mtime_ns
    r = generar.actualizar(hoja(), tmp_path, ahora="2026-12-16T12:00:00+01:00")
    assert not r["cambiado"]
    assert (tmp_path / "misiones.geojson").stat().st_mtime_ns == antes
    assert "2026-12-15" in (tmp_path / "misiones.geojson").read_text(encoding="utf-8")


def test_un_cambio_en_la_sheet_reescribe(tmp_path):
    generar.actualizar(hoja(), tmp_path)
    r = generar.actualizar(hoja(LOCALIDAD="Otra"), tmp_path)
    assert r["cambiado"]


def test_sheet_vacia_o_sin_filas_validas_no_borra(tmp_path):
    generar.actualizar(hoja(), tmp_path)
    previo = (tmp_path / "misiones.geojson").read_text(encoding="utf-8")
    with pytest.raises(generar.Bloqueo, match="no tiene filas"):
        generar.actualizar([CABECERA], tmp_path)
    with pytest.raises(generar.Bloqueo, match="Ninguna fila"):
        generar.actualizar(hoja(**{"COORDENADAS POLIGONO": ""}), tmp_path)
    assert (tmp_path / "misiones.geojson").read_text(encoding="utf-8") == previo


def test_caida_brusca_bloquea_salvo_forzar(tmp_path):
    generar.actualizar(hoja(10), tmp_path)
    with pytest.raises(generar.Bloqueo, match="bajan de 10 a 5"):
        generar.actualizar(hoja(5), tmp_path)
    assert generar.actualizar(hoja(5), tmp_path, forzar=True)["cambiado"]
    assert generar.actualizar(hoja(4), tmp_path)["cambiado"]  # 5 -> 4: 20 %, permitido


def test_fila_rechazada_no_impide_publicar_las_demas(tmp_path):
    v = hoja(3)
    v.append(fila(**{"Marca temporal": "2/1/2025 0:00:00", "COORDENADAS POLIGONO": "POLYGON ((...))"}))
    r = generar.actualizar(v, tmp_path)
    assert r["informe"]["publicadas"] == 3 and len(r["informe"]["rechazadas"]) == 1


def test_js_no_puede_cerrar_un_script(tmp_path):
    generar.actualizar(hoja(DESCRIPCION="</script><script>alert(1)</script>"), tmp_path)
    js = (tmp_path / "misiones.js").read_text(encoding="utf-8")
    assert "</script>" not in js
    datos = json.loads(js.split("window.MISIONES = ", 1)[1].rstrip().rstrip(";"))
    assert datos["features"][0]["properties"]["descripcion"].startswith("</script>")


def test_archivos_publicados_sin_correos_de_la_sheet(tmp_path):
    generar.actualizar(hoja(), tmp_path)
    for nombre in ("misiones.geojson", "misiones.js", "informe.json"):
        texto = (tmp_path / nombre).read_text(encoding="utf-8")
        assert "persona@example.org" not in texto and "otra.persona@example.org" not in texto


def test_un_aviso_nuevo_actualiza_el_informe(tmp_path):
    generar.actualizar(hoja(), tmp_path)
    r = generar.actualizar(hoja(**{"NOMBRE DE LA MISION": "Prueba test"}), tmp_path)
    assert r["cambiado"] and r["informe"]["avisos"]


def test_anade_municipio_y_provincia(tmp_path):
    r = generar.actualizar(hoja(1), tmp_path)
    p = r["geojson"]["features"][0]["properties"]
    assert (p["municipio"], p["provincia"]) == ("Puente Genil", "Córdoba")
    claves = list(p)
    assert claves.index("municipio") == claves.index("localidad") + 1


def test_territorio_costa_y_fuera():
    import territorio
    # Isla de la Liebre (Marismas del Odiel)
    assert territorio.localizar(-6.98915, 37.21225)["provincia"] == "Huelva"
    # Madrid: fuera de Andalucía
    assert territorio.localizar(-3.70, 40.42) == {"municipio": None, "provincia": None}
