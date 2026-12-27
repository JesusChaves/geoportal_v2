import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import modelo  # noqa: E402

CABECERA = [
    "Marca temporal", "NOMBRE DE LA MISION", "FECHA", "LOCALIDAD", "DESCRIPCION", "TAXON",
    "OPERADOR UAS", "DEPARTAMENTO", "TIPO DE VUELO", "PILOTO", "DRONE", "SENSOR",
    "ALTURA DE VUELO (m)", "GSD (cm/px)", "CONTACTO", "NUMERO DE IMAGENES ", "LONGITUD",
    "LATITUD", "COORDENADAS POLIGONO", "EPSG DATUM", "IMAGEN ORTOMOSAICO",
    "Dirección de correo electrónico",
]

WKT_CORDOBILLA = ("POLYGON ((-4.718217 37.356377, -4.715515 37.356275, -4.715171 37.35856, "
                  "-4.719246 37.360436, -4.723278 37.3574, -4.721906 37.356377, -4.718217 37.356377))")


def fila(**cambios):
    base = {
        "Marca temporal": "19/3/2025 20:06:32",
        "NOMBRE DE LA MISION": "20240201_CORDOBILLA",
        "FECHA": "1/2/2024",
        "LOCALIDAD": "Embalse Cordobilla",
        "DESCRIPCION": "Visita  por el dia de los humedales ",
        "TAXON": "Cormoranes",
        "OPERADOR UAS": "AMAYA",
        "DEPARTAMENTO": "IDi",
        "TIPO DE VUELO": "Fotogrametria e inspeccion",
        "PILOTO": "Piloto Prueba",
        "DRONE": "DJI Mavic 3 Enterprise",
        "SENSOR": "RGB",
        "ALTURA DE VUELO (m)": "80",
        "GSD (cm/px)": "2.15",
        "CONTACTO": "persona@example.org",
        "NUMERO DE IMAGENES ": "88",
        "LONGITUD": "-4.718731",
        "LATITUD": "37.357742",
        "COORDENADAS POLIGONO": WKT_CORDOBILLA,
        "EPSG DATUM": "4326",
        "IMAGEN ORTOMOSAICO": "https://drive.google.com/open?id=13Uwxi_C39DQwQ4psdlZ4vqn9Ob3GDEum",
        "Dirección de correo electrónico": "otra.persona@example.org",
    }
    base.update(cambios)
    return [base[c] for c in CABECERA]


def procesar(*filas):
    return modelo.procesar([CABECERA, *filas])


def test_fila_correcta_produce_feature_limpia():
    r = procesar(fila())
    assert r["rechazadas"] == [] and r["avisos"] == []
    f = r["features"][0]
    p = f["properties"]
    assert f["id"] == p["id"] == "m20250319T200632"
    assert p["fecha"] == "2024-02-01"
    assert p["registrado"] == "2025-03-19T20:06:32+01:00"
    assert p["descripcion"] == "Visita por el dia de los humedales"
    assert p["dron"] == "DJI Mavic 3 Enterprise"
    assert p["altura_m"] == 80 and p["gsd_cm_px"] == 2.15 and p["n_imagenes"] == 88
    assert p["imagen_url"] == "https://drive.google.com/file/d/13Uwxi_C39DQwQ4psdlZ4vqn9Ob3GDEum/view"
    assert p["miniatura_url"] == "https://lh3.googleusercontent.com/d/13Uwxi_C39DQwQ4psdlZ4vqn9Ob3GDEum=w480-rj"
    assert p["imagen_grande_url"] == "https://lh3.googleusercontent.com/d/13Uwxi_C39DQwQ4psdlZ4vqn9Ob3GDEum=w1600-rj"
    assert f["geometry"]["type"] == "Polygon"
    assert p["centroide"] == [-4.718731, 37.357742] and p["centroide_origen"] == "hoja"
    assert list(p) == list(modelo.PROPIEDADES_PUBLICAS)


def test_no_publica_correos_de_la_sheet():
    salida = json.dumps(procesar(fila(), fila(**{"Marca temporal": "1/1/2025 0:00:00"})))
    assert "@" not in salida
    assert "contacto" not in salida.lower() and "correo" not in salida.lower()


def test_contacto_de_entregables_fijo():
    assert modelo.CONTACTO_ENTREGABLES == "jesus.chaves.posadillo@juntadeandalucia.es"


@pytest.mark.parametrize("minima,maxima,esperado", [
    ("40", "120", (None, 40, 120, "Variable")),
    ("120", "40", (None, 40, 120, "Variable")),
    ("80", "80", (80, None, None, None)),
    ("80", "", (80, None, None, None)),
    ("", "", (80, None, None, None)),
])
def test_columnas_nuevas_de_altura(minima, maxima, esperado):
    cab = CABECERA + ["ALTURA MINIMA (m)", "ALTURA MAXIMA (m)"]
    r = modelo.procesar([cab, fila() + [minima, maxima]])
    p = r["features"][0]["properties"]
    assert (p["altura_m"], p["altura_min_m"], p["altura_max_m"], p["altura_nota"]) == esperado


def test_vuelos_repetidos_mismo_poligono_distinto_centroide():
    a = fila(**{"Marca temporal": "1/1/2025 0:00:01"})
    b = fila(**{"Marca temporal": "1/1/2025 0:00:02", "LONGITUD": "-4.7200", "LATITUD": "37.3580"})
    fa, fb = procesar(a, b)["features"]
    assert fa["geometry"] == fb["geometry"]
    assert fa["properties"]["centroide"] != fb["properties"]["centroide"]


def test_centroide_sin_lat_lon_se_calcula():
    r = procesar(fila(LONGITUD="", LATITUD="-"))
    p = r["features"][0]["properties"]
    assert p["centroide_origen"] == "calculado"
    lon, lat = p["centroide"]
    assert -4.724 < lon < -4.715 and 37.356 < lat < 37.361
    assert any("se usa el centroide calculado" in a["aviso"] for a in r["avisos"])


def test_centroide_intercambiado_se_corrige():
    r = procesar(fila(LONGITUD="37.357742", LATITUD="-4.718731"))
    assert r["features"][0]["properties"]["centroide"] == [-4.718731, 37.357742]
    assert any("intercambiadas" in a["aviso"] for a in r["avisos"])


@pytest.mark.parametrize("vacio", ["-", "--", "N/A", "", "  ", "—"])
def test_vacios_numericos_son_null(vacio):
    p = procesar(fila(**{"ALTURA DE VUELO (m)": vacio, "GSD (cm/px)": vacio,
                         "NUMERO DE IMAGENES ": vacio}))["features"][0]["properties"]
    assert p["altura_m"] is None and p["gsd_cm_px"] is None and p["n_imagenes"] is None


@pytest.mark.parametrize("valor,esperado", [
    ("Variable (40-120)", (None, 40, 120, "Variable")),
    ("Variable (60-100 m)", (None, 60, 100, "Variable")),
    ("Variable", (None, None, None, "Variable")),
    ("80", (80, None, None, None)),
    ("80 m", (80, None, None, None)),
])
def test_altura(valor, esperado):
    a = modelo.altura(valor)
    assert (a["altura_m"], a["altura_min_m"], a["altura_max_m"], a["altura_nota"]) == esperado


def test_parentesis_sobrante_se_rechaza():
    r = procesar(fila(**{"COORDENADAS POLIGONO": WKT_CORDOBILLA + ")"}))
    assert r["features"] == []
    assert "sobrante" in r["rechazadas"][0]["motivo"]


def test_lat_lon_intercambiadas_se_rechaza():
    r = procesar(fila(**{"COORDENADAS POLIGONO": "POLYGON ((37.35 -4.71, 37.36 -4.71, 37.36 -4.72, 37.35 -4.71))"}))
    assert "orden lat lon" in r["rechazadas"][0]["motivo"]


def test_fuera_de_andalucia_se_rechaza():
    r = procesar(fila(**{"COORDENADAS POLIGONO": "POLYGON ((-3.7 40.4, -3.6 40.4, -3.6 40.5, -3.7 40.4))"}))
    assert "fuera de Andalucía" in r["rechazadas"][0]["motivo"]


@pytest.mark.parametrize("wkt", ["", "POLYGON ((...))", "LINESTRING (-4.7 37.3, -4.6 37.3)",
                                 "POLYGON ((-4.7 37.3, -4.6 37.3))", "POLYGON ((-4.7 37.3, -4.6 37.3, -4.6 abc))",
                                 "POLYGON ((-4.7 37.3, -4.6 37.3, -4.5 37.3, -4.7 37.3))"])
def test_wkt_invalidos_se_rechazan(wkt):
    r = procesar(fila(**{"COORDENADAS POLIGONO": wkt}))
    assert r["features"] == [] and len(r["rechazadas"]) == 1


def test_poligono_sin_cerrar_se_cierra_con_aviso():
    r = procesar(fila(**{"COORDENADAS POLIGONO": "POLYGON ((-4.72 37.35, -4.71 37.35, -4.71 37.36))"}))
    anillo = r["features"][0]["geometry"]["coordinates"][0]
    assert anillo[0] == anillo[-1]
    assert "cerrado automáticamente" in r["avisos"][0]["aviso"]


def test_multipolygon():
    wkt = ("MULTIPOLYGON (((-4.72 37.35, -4.71 37.35, -4.71 37.36, -4.72 37.35)),"
           " ((-4.70 37.35, -4.69 37.35, -4.69 37.36, -4.70 37.35)))")
    f = procesar(fila(**{"COORDENADAS POLIGONO": wkt}))["features"][0]
    assert f["geometry"]["type"] == "MultiPolygon" and len(f["geometry"]["coordinates"]) == 2


def test_area_cuadrado_conocido():
    wkt = "POLYGON ((-5.00 37.00, -4.99 37.00, -4.99 37.01, -5.00 37.01, -5.00 37.00))"
    area = procesar(fila(**{"COORDENADAS POLIGONO": wkt}))["features"][0]["properties"]["area_ha"]
    assert 97 < area < 100  # ≈ 0,889 km × 1,106 km


def test_epsg_distinto_se_rechaza_y_vacio_es_4326():
    assert "no soportado" in procesar(fila(**{"EPSG DATUM": "25830"}))["rechazadas"][0]["motivo"]
    r = procesar(fila(**{"EPSG DATUM": ""}))
    assert r["avisos"] == [] and len(r["features"]) == 1


def test_aviso_fecha_distinta_del_nombre():
    r = procesar(fila(**{"NOMBRE DE LA MISION": "20250505_Don_Melendo", "FECHA": "24/4/2025"}))
    assert any("lleva la fecha 20250505" in a["aviso"] for a in r["avisos"])


def test_aviso_centroide_de_la_hoja_lejos_del_poligono():
    r = procesar(fila(**{"LATITUD": "37.107389"}))
    assert any("más de ~500 m del polígono" in a["aviso"] for a in r["avisos"])
    assert r["features"][0]["properties"]["centroide"] == [-4.718731, 37.107389]


def test_ids_unicos_con_nombres_y_marcas_repetidas():
    r = procesar(fila(), fila())
    ids = [f["id"] for f in r["features"]]
    assert len(set(ids)) == 2
    assert any("nombre repetido" in a["aviso"] for a in r["avisos"])


def test_id_sin_marca_temporal_es_estable():
    a = procesar(fila(**{"Marca temporal": ""}))["features"][0]["id"]
    b = procesar(fila(**{"Marca temporal": ""}))["features"][0]["id"]
    assert a == b and a.startswith("h")


def test_fecha_invalida_y_nombre_vacio_se_rechazan():
    assert "FECHA" in procesar(fila(FECHA="31/2/2025"))["rechazadas"][0]["motivo"]
    assert "NOMBRE" in procesar(fila(**{"NOMBRE DE LA MISION": " "}))["rechazadas"][0]["motivo"]


def test_hoja_vacia_y_filas_en_blanco():
    assert modelo.procesar([])["features"] == []
    r = procesar(["" for _ in CABECERA], fila())
    assert r["total_filas"] == 1 and len(r["features"]) == 1


def test_fila_corta_no_rompe():
    r = procesar(fila()[:19])
    assert len(r["features"]) == 1


def test_falta_columna_obligatoria():
    with pytest.raises(ValueError, match="wkt"):
        modelo.procesar([[c for c in CABECERA if c != "COORDENADAS POLIGONO"]])


def test_misma_miniatura_en_varias_misiones_es_valido():
    url = "https://drive.google.com/file/d/1k8KD1uBii_-JQxu0EQWIEiTsNOd9LKo5/view?usp=drive_link"
    filas = [fila(**{"Marca temporal": f"1/1/2025 0:00:0{i}", "IMAGEN ORTOMOSAICO": url,
                     "NOMBRE DE LA MISION": f"20240201_M{i}"}) for i in range(3)]
    r = procesar(*filas)
    assert r["avisos"] == [] and len(r["features"]) == 3


def test_ortomosaico_no_enlace():
    r = procesar(fila(**{"IMAGEN ORTOMOSAICO": "pendiente"}))
    assert r["features"][0]["properties"]["imagen_url"] is None
    assert r["features"][0]["properties"]["miniatura_url"] is None
    assert any("no es un enlace" in a["aviso"] for a in r["avisos"])


def test_numeros_de_serie_de_sheets_dan_el_mismo_resultado():
    texto = procesar(fila())["features"][0]
    serie = procesar(fila(**{"Marca temporal": 45735 + 72392 / 86400, "FECHA": 45323,
                             "ALTURA DE VUELO (m)": 80, "GSD (cm/px)": 2.15,
                             "NUMERO DE IMAGENES ": 88, "LONGITUD": -4.718731,
                             "LATITUD": 37.357742, "EPSG DATUM": 4326}))["features"][0]
    assert serie == texto


@pytest.mark.parametrize("wkt,valido", [
    (WKT_CORDOBILLA, True),
    ("POLYGON((-6.2 36.4,-6.1 36.4,-6.1 36.5,-6.2 36.4))", True),
    ("POLYGON ((-2.741068 38.064514, -2.749223 38.055188, -2.738678 38.05093, -2.741068 38.064514)))", False),
    ("POLYGON ((37.35 -4.71, 37.36 -4.71, 37.36 -4.72, 37.35 -4.71))", False),
    ("POLYGON ((-4.7 37.3, -4.6 37.3, -4.7 37.3))", False),
    ("POLYGON ((...))", False),
    ("-4.7 37.3, -4.6 37.3, -4.6 37.4, -4.7 37.3", False),
])
def test_regex_del_form(wkt, valido):
    import re
    assert bool(re.search(modelo.REGEX_FORM_WKT, wkt)) is valido
    if valido:
        assert procesar(fila(**{"COORDENADAS POLIGONO": wkt}))["features"]


def test_pregunta_recreada_con_el_mismo_titulo():
    cab = CABECERA + ["TAXON"]
    viejo = fila(TAXON="Cormoranes") + [""]
    nuevo = fila(**{"Marca temporal": "2/1/2026 10:00:00", "TAXON": ""}) + ["Flamenco común (Phoenicopterus roseus)"]
    fs = modelo.procesar([cab, viejo, nuevo])["features"]
    assert [f["properties"]["taxon"] for f in fs] == ["Cormoranes", "Flamenco común (Phoenicopterus roseus)"]


def test_no_aplica_es_vacio():
    assert procesar(fila(TAXON="No aplica"))["features"][0]["properties"]["taxon"] is None


def test_nombre_libre_no_avisa():
    for nombre in ["Prueba test", "Zostera_Isla_Saltes_20240201", "Don_Melendo_20240201_vuelo2"]:
        r = procesar(fila(**{"NOMBRE DE LA MISION": nombre, "FECHA": "1/2/2024"}))
        assert len(r["features"]) == 1
        assert not any("nombre" in a["aviso"].lower() for a in r["avisos"]), (nombre, r["avisos"])


def test_fecha_del_nombre_distinta_avisa_en_cualquier_posicion():
    r = procesar(fila(**{"NOMBRE DE LA MISION": "Zostera_Isla_Saltes_20240301", "FECHA": "1/2/2024"}))
    assert len(r["features"]) == 1
    assert any("lleva la fecha 20240301" in a["aviso"] for a in r["avisos"])


PIX4D = "https://cloud.pix4d.com/dataset/2226907/map?shareToken=a66d7663-2e72-4162-9ab5-5398808bf101"


def procesar_con_pix4d(valor, cabecera="ENLACE PIX4D"):
    return modelo.procesar([CABECERA + [cabecera], fila() + [valor]])


@pytest.mark.parametrize("cabecera", ["ENLACE PIX4D", "Enlace Pix4D Cloud", "PIX4D"])
def test_enlace_pix4d_se_publica(cabecera):
    r = procesar_con_pix4d(PIX4D, cabecera)
    assert r["avisos"] == []
    assert r["features"][0]["properties"]["pix4d_url"] == PIX4D


@pytest.mark.parametrize("valor", ["", "-", None])
def test_enlace_pix4d_vacio_es_null(valor):
    r = procesar_con_pix4d(valor)
    assert r["avisos"] == [] and r["features"][0]["properties"]["pix4d_url"] is None


@pytest.mark.parametrize("valor", ["https://ejemplo.com/cloud.pix4d.com/x", "javascript:alert(1)",
                                   "cloud.pix4d.com/dataset/1", "https://cloud.pix4d.com/a b"])
def test_enlace_pix4d_no_valido_avisa_y_no_publica(valor):
    r = procesar_con_pix4d(valor)
    assert r["features"][0]["properties"]["pix4d_url"] is None
    assert any("PIX4D" in a["aviso"] for a in r["avisos"])


def test_sin_columna_pix4d_sigue_funcionando():
    assert procesar(fila())["features"][0]["properties"]["pix4d_url"] is None


def test_imagen_de_relleno_no_disponible_equivale_a_sin_imagen():
    url = "https://drive.google.com/file/d/1Q-f6rUz2pnWMWo9gvt3uVDWaahokIfEE/view?usp=drive_link"
    r = procesar(fila(**{"IMAGEN ORTOMOSAICO": url}))
    p = r["features"][0]["properties"]
    assert r["avisos"] == []
    assert p["imagen_url"] is None and p["miniatura_url"] is None and p["imagen_grande_url"] is None


@pytest.mark.parametrize("valor,esperado", [("Isla de la Liebre", "Isla de la Liebre"), ("", None),
                                             ("Sin zona (agrupar automáticamente)", None)])
def test_columna_zona(valor, esperado):
    r = modelo.procesar([CABECERA + ["ZONA"], fila() + [valor]])
    assert r["features"][0]["properties"]["zona"] == esperado


@pytest.mark.parametrize("cabecera", ["DRONE", "AERONAVE", "Aeronave"])
def test_columna_aeronave_o_drone(cabecera):
    cab = [cabecera if c == "DRONE" else c for c in CABECERA]
    r = modelo.procesar([cab, fila()])
    assert r["features"][0]["properties"]["dron"] == "DJI Mavic 3 Enterprise"


@pytest.mark.parametrize("valor", ["", "-", None])
def test_operador_vacio_es_amaya(valor):
    r = procesar(fila(**{"OPERADOR UAS": valor}))
    assert r["features"][0]["properties"]["operador"] == "AMAYA"


def test_sin_columna_operador_es_amaya():
    cab = [c for c in CABECERA if c != "OPERADOR UAS"]
    f = [v for c, v in zip(CABECERA, fila()) if c != "OPERADOR UAS"]
    assert modelo.procesar([cab, f])["features"][0]["properties"]["operador"] == "AMAYA"
