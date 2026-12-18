import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import zonas  # noqa: E402

RAIZ = Path(__file__).resolve().parents[1]


def cuadrado(x0, y0, lado=0.01):
    return {"type": "Polygon", "coordinates": [[[x0, y0], [x0 + lado, y0], [x0 + lado, y0 + lado],
                                                 [x0, y0 + lado], [x0, y0]]]}


def mision(i, geom, fecha="2025-01-01", zona=None, localidad=None):
    return {"type": "Feature", "geometry": geom,
            "properties": {"id": f"m{i}", "nombre": f"M{i}", "fecha": fecha,
                           "localidad": localidad or f"Lugar {i}", "zona": zona}}


def props(fs):
    return [(f["properties"]["zona_id"], f["properties"]["zona_nombre"], f["properties"]["zona_n"]) for f in fs]


def test_solape_mayor_del_50_agrupa_y_menor_no():
    fs = [mision(1, cuadrado(-5.0, 37.0), "2024-01-01", localidad="Embalse largo"),
          mision(2, cuadrado(-4.996, 37.0), "2025-01-01", localidad="Embalse"),   # 60 % de solape
          mision(3, cuadrado(-4.9875, 37.0))]                                       # 15 % con la 2
    zonas.agrupar(fs)
    p = props(fs)
    assert p[0] == p[1] == ("z-auto-m1", "Embalse", 2)
    assert p[2] == (None, None, None)
    assert all("zona" not in f["properties"] for f in fs)


def test_zona_manual_manda_aunque_no_se_solapen():
    fs = [mision(1, cuadrado(-5.0, 37.0), zona="Isla de la Liebre"),
          mision(2, cuadrado(-4.5, 37.5), zona=" isla de la  LIEBRE "),
          mision(3, cuadrado(-4.0, 37.2), zona="Isla de la Liebre")]
    zonas.agrupar(fs)
    assert set(props(fs)) == {("z-isla-de-la-liebre", "Isla de la Liebre", 3)}


def test_sin_zona_hereda_la_zona_manual_de_su_grupo():
    fs = [mision(1, cuadrado(-5.0, 37.0), zona="Cordobilla"), mision(2, cuadrado(-5.0, 37.0))]
    zonas.agrupar(fs)
    assert props(fs)[0] == props(fs)[1] == ("z-cordobilla", "Cordobilla", 2)


def test_zona_manual_distinta_separa_vuelos_solapados():
    fs = [mision(1, cuadrado(-5.0, 37.0), zona="A"), mision(2, cuadrado(-5.0, 37.0), zona="B"),
          mision(3, cuadrado(-5.0, 37.0)), mision(4, cuadrado(-5.0, 37.0))]
    zonas.agrupar(fs)
    p = props(fs)
    assert p[0] == (None, None, None) and p[1] == (None, None, None)
    assert p[2] == p[3] and p[2][2] == 2 and p[2][0].startswith("z-auto-")


def test_lista_vacia():
    zonas.agrupar([])


def test_datos_publicados_dan_zonas_recurrentes():
    # No depende de cuántas misiones haya (la Sheet crece): solo exige un mínimo y los casos conocidos.
    datos = json.loads((RAIZ / "data/misiones.geojson").read_text(encoding="utf-8"))
    fs = copy.deepcopy(datos["features"])
    for f in fs:
        f["properties"].pop("zona_id", None)
    zonas.agrupar(fs)
    recurrentes = [f for f in fs if f["properties"]["zona_id"]]
    assert len({f["properties"]["zona_id"] for f in recurrentes}) >= 6
    liebre = {f["properties"]["nombre"]: f["properties"]["zona_id"] for f in fs}
    assert liebre["20250409_ColoniaPLALEU-Liebre"] == liebre["20250505_Colonia_PLALEU_MDO"]
    assert liebre["20250409_ColoniaPLALEU-Liebre"] != liebre["20250409_Colonia-PHOROS"]
