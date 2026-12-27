"""Modelo de datos del Geoportal RPAS AMAYA.

Convierte las filas de la Google Sheet (respuestas del Form) en Features
GeoJSON limpias y publicables.

Reglas principales:
- Solo se publican los campos de la lista blanca PROPIEDADES_PUBLICAS.
  El correo para pedir los entregables es siempre CONTACTO_ENTREGABLES y se
  publica una vez, en los metadatos del GeoJSON. Las columnas de correo de la
  Sheet no se publican nunca.
- El centroide es el punto LONGITUD/LATITUD de la Sheet: ahí se abre la tabla
  de atributos. Vuelos repetidos comparten polígono y tienen centroides
  distintos. Solo si falta se calcula a partir del polígono.
- Cada misión recibe un `id` único y estable, derivado de la marca temporal
  del Form.
- Fechas en ISO 8601. Números como float/int o None.
- Geometría en EPSG:4326, orden [longitud, latitud], leída del WKT.
- Una fila se RECHAZA si no se puede publicar con garantías.
  Una fila con datos dudosos se publica y genera un AVISO.

Sin dependencias externas: solo biblioteca estándar.
"""

from __future__ import annotations

import hashlib
import math
import re
import unicodedata
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

ZONA = ZoneInfo("Europe/Madrid")
EPOCA_SHEETS = datetime(1899, 12, 30)  # día 0 de los números de serie de Google Sheets

# Andalucía con margen (incluye Ceuta/Gibraltar y el borde con Portugal).
BBOX_ANDALUCIA = {"lon_min": -7.7, "lon_max": -1.5, "lat_min": 35.8, "lat_max": 38.9}

VACIOS = {"", "-", "--", "---", "—", "n/a", "na", "n.a.", "s/d", "sd", "nd", "null", "none", "no aplica"}

# Cabecera de la Sheet (normalizada) -> nombre interno.
COLUMNAS = {
    "MARCA TEMPORAL": "marca_temporal",
    "NOMBRE DE LA MISION": "nombre",
    "FECHA": "fecha",
    "LOCALIDAD": "localidad",
    "DESCRIPCION": "descripcion",
    "TAXON": "taxon",
    "OPERADOR UAS": "operador",
    "DEPARTAMENTO": "departamento",
    "TIPO DE VUELO": "tipo_vuelo",
    "PILOTO": "piloto",
    "AERONAVE": "dron",
    "DRONE": "dron",
    "DRON": "dron",
    "SENSOR": "sensor",
    "ALTURA DE VUELO (M)": "altura",
    "GSD (CM/PX)": "gsd",
    "NUMERO DE IMAGENES": "n_imagenes",
    "LONGITUD": "longitud",
    "LATITUD": "latitud",
    "COORDENADAS POLIGONO": "wkt",
    "COORDENADAS POLIGONO (WKT)": "wkt",
    "EPSG DATUM": "epsg",
    "IMAGEN ORTOMOSAICO": "ortomosaico",
    "IMAGEN ORTOMOSAICO (ENLACE DRIVE)": "ortomosaico",
    "ZONA": "zona",
    "ENLACE PIX4D": "pix4d",
    "ENLACE PIX4D CLOUD": "pix4d",
    "PIX4D": "pix4d",
    "PIX4D CLOUD": "pix4d",
    "ALTURA MINIMA (M)": "altura_min",
    "ALTURA MAXIMA (M)": "altura_max",
    # Columnas privadas: se leen para no perderlas de vista, nunca se publican.
    "CONTACTO": "_privado_contacto",
    "DIRECCION DE CORREO ELECTRONICO": "_privado_correo",
}

OBLIGATORIAS = ("nombre", "fecha", "wkt")

# El operador UAS es siempre AMAYA: la pregunta se quitó del Form (decisión de Jesús, 16-dic-2026).
OPERADOR_POR_DEFECTO = "AMAYA"

# Dirección única para solicitar los entregables de cualquier vuelo (decisión de Jesús, 15-dic-2026).
CONTACTO_ENTREGABLES = "jesus.chaves.posadillo@juntadeandalucia.es"

PROPIEDADES_PUBLICAS = (
    "id", "nombre", "fecha", "registrado", "localidad", "descripcion", "taxon",
    "operador", "departamento", "tipo_vuelo", "piloto", "dron", "sensor",
    "altura_m", "altura_min_m", "altura_max_m", "altura_nota", "gsd_cm_px",
    "n_imagenes", "centroide", "centroide_origen", "area_ha",
    "imagen_url", "miniatura_url", "imagen_grande_url", "pix4d_url",
    # «zona» es la columna manual ZONA: scripts/zonas.py la sustituye por zona_id, zona_nombre y zona_n.
    "zona",
)

# Enlace público de Pix4D Cloud (sin login). Solo se acepta este dominio.
REGEX_PIX4D = re.compile(r"^https://cloud\.pix4d\.com/[^\s\"'<>]+$")


class ErrorFila(ValueError):
    """Motivo por el que una fila no se puede publicar."""


# ---------------------------------------------------------------- utilidades

def fecha_valida(aaaammdd):
    """True si «AAAAMMDD» es una fecha real."""
    try:
        date(int(aaaammdd[:4]), int(aaaammdd[4:6]), int(aaaammdd[6:]))
        return True
    except ValueError:
        return False


def normalizar_cabecera(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFKD", texto or "")
    sin_tildes = "".join(c for c in sin_tildes if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", sin_tildes).strip().upper()


def es_vacio(valor) -> bool:
    return valor is None or str(valor).strip().lower() in VACIOS


def texto(valor) -> str | None:
    if es_vacio(valor):
        return None
    limpio = re.sub(r"\s+", " ", str(valor)).strip()
    return limpio or None


def numero(valor) -> float | None:
    if es_vacio(valor):
        return None
    limpio = str(valor).strip().replace(",", ".")
    limpio = re.sub(r"\s*(m|cm/px|cm)$", "", limpio, flags=re.I)
    try:
        resultado = float(limpio)
    except ValueError:
        return None
    return resultado if math.isfinite(resultado) else None


def entero(valor) -> int | None:
    resultado = numero(valor)
    if resultado is None or resultado != int(resultado):
        return None
    return int(resultado)


def _desde_serie(valor) -> datetime | None:
    """Número de serie de Sheets (p. ej. 45735.84) -> datetime. None si no lo es."""
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    if not 1 < valor < 2_958_465:
        return None
    return EPOCA_SHEETS + timedelta(seconds=round(float(valor) * 86400))


def fecha_iso(valor) -> str:
    """'9/4/2025', '2025-04-09' o número de serie -> '2025-04-09'. Lanza ErrorFila si no es válida."""
    if es_vacio(valor):
        raise ErrorFila("FECHA vacía")
    serie = _desde_serie(valor)
    if serie:
        return serie.date().isoformat()
    s = str(valor).strip()
    for formato in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, formato).date().isoformat()
        except ValueError:
            continue
    raise ErrorFila(f"FECHA no reconocida: {s!r}")


def marca_iso(valor) -> str | None:
    """'19/3/2025 20:06:32' -> '2025-03-19T20:06:32+01:00' (hora de Madrid)."""
    if es_vacio(valor):
        return None
    serie = _desde_serie(valor)
    if serie:
        return serie.replace(tzinfo=ZONA).isoformat()
    s = str(valor).strip()
    for formato in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, formato).replace(tzinfo=ZONA).isoformat()
        except ValueError:
            continue
    return None


def altura(valor) -> dict:
    """Devuelve altura_m, altura_min_m, altura_max_m y altura_nota.

    '80' -> 80 · 'Variable (40-120 m)' -> min 40, max 120, nota 'Variable'.
    """
    vacio = {"altura_m": None, "altura_min_m": None, "altura_max_m": None, "altura_nota": None}
    if es_vacio(valor):
        return vacio
    unico = numero(valor)
    if unico is not None:
        return {**vacio, "altura_m": unico}
    s = str(valor).strip()
    rango = re.search(r"(\d+(?:[.,]\d+)?)\s*[-–a]\s*(\d+(?:[.,]\d+)?)", s)
    nota = re.sub(r"\(.*?\)", "", s).strip(" -") or None
    if rango:
        a, b = sorted(float(x.replace(",", ".")) for x in rango.groups())
        return {**vacio, "altura_min_m": a, "altura_max_m": b, "altura_nota": nota}
    return {**vacio, "altura_nota": texto(s)}


# Expresión regular para la validación de la pregunta del polígono en el Google Form
# (Validación de respuesta → Expresión regular → Coincide con). Exige POLYGON,
# al menos 4 vértices y el orden lon lat de Andalucía (lon -1…-7, lat 35…38).
REGEX_FORM_WKT = (
    r"^\s*POLYGON\s*\(\(\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?"
    r"(\s*,\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?){3,}\s*\)\)\s*$"
)

# Imágenes de relleno («IMG_no_disponible.png»): equivalen a no tener imagen.
IMAGENES_NO_DISPONIBLES = frozenset({"1Q-f6rUz2pnWMWo9gvt3uVDWaahokIfEE"})


def id_drive(url: str | None) -> str | None:
    m = re.match(r"https://drive\.google\.com/file/d/([A-Za-z0-9_-]+)/view$", url or "")
    return m.group(1) if m else None


def imagen_drive(url: str | None, ancho: int) -> str | None:
    """Enlace directo a la imagen, del ancho pedido, que un <img> puede mostrar
    (el archivo debe estar compartido como "Cualquier persona con el enlace").
    El sufijo -rj pide JPEG: pesa 4-5 veces menos que el PNG original."""
    i = id_drive(url)
    return f"https://lh3.googleusercontent.com/d/{i}=w{ancho}-rj" if i else None


def miniatura_drive(url: str | None) -> str | None:
    return imagen_drive(url, 480)


def url_pix4d(valor) -> str | None:
    """Devuelve el enlace de Pix4D Cloud limpio, o None si está vacío o no es de cloud.pix4d.com."""
    if es_vacio(valor):
        return None
    s = str(valor).strip()
    if s.lower().startswith("http://"):
        s = "https://" + s[7:]
    return s if REGEX_PIX4D.match(s) else None


def url_drive(valor) -> str | None:
    """Normaliza enlaces de Drive a https://drive.google.com/file/d/<id>/view."""
    if es_vacio(valor):
        return None
    s = str(valor).strip()
    if not s.lower().startswith(("http://", "https://")):
        return None
    m = re.search(r"(?:[?&]id=|/file/d/)([A-Za-z0-9_-]{10,})", s)
    if m and "drive.google.com" in s:
        return f"https://drive.google.com/file/d/{m.group(1)}/view"
    return s


# ----------------------------------------------------------------- geometría

_NUM = r"-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?"


def _anillo(texto_anillo: str, avisos: list[str]) -> list[list[float]]:
    puntos = []
    for par in texto_anillo.split(","):
        partes = par.split()
        if len(partes) < 2 or not all(re.fullmatch(_NUM, p) for p in partes[:2]):
            raise ErrorFila(f"WKT: coordenada no válida {par.strip()!r}")
        puntos.append([round(float(partes[0]), 7), round(float(partes[1]), 7)])
    if len(puntos) >= 3 and puntos[0] != puntos[-1]:
        puntos.append(list(puntos[0]))
        avisos.append("polígono sin cerrar: se ha cerrado automáticamente")
    if len(puntos) < 4:
        raise ErrorFila("WKT: el polígono necesita al menos 3 vértices distintos")
    return puntos


def _grupos(texto_wkt: str) -> list[str]:
    """Contenido de cada paréntesis de primer nivel."""
    grupos, nivel, inicio = [], 0, None
    for i, c in enumerate(texto_wkt):
        if c == "(":
            if nivel == 0:
                inicio = i + 1
            nivel += 1
        elif c == ")":
            nivel -= 1
            if nivel < 0:
                raise ErrorFila("WKT: paréntesis de cierre sobrante")
            if nivel == 0:
                grupos.append(texto_wkt[inicio:i])
    if nivel != 0:
        raise ErrorFila("WKT: falta cerrar un paréntesis")
    return grupos


def parsear_wkt(valor, avisos: list[str]) -> dict:
    if es_vacio(valor):
        raise ErrorFila("COORDENADAS POLIGONO vacío")
    s = re.sub(r"\s+", " ", str(valor)).strip()
    m = re.fullmatch(r"(MULTIPOLYGON|POLYGON)\s*(Z|M|ZM)?\s*(\(.*\))", s, flags=re.I)
    if not m:
        raise ErrorFila("WKT: debe empezar por POLYGON o MULTIPOLYGON")
    tipo, cuerpo = m.group(1).upper(), m.group(3)
    exterior = _grupos(cuerpo)
    if len(exterior) != 1 or cuerpo.strip()[-1] != ")":
        raise ErrorFila("WKT: estructura de paréntesis incorrecta")
    if tipo == "POLYGON":
        anillos = [_anillo(a, avisos) for a in _grupos(exterior[0])] or [_anillo(exterior[0], avisos)]
        geom = {"type": "Polygon", "coordinates": anillos}
        poligonos = [anillos]
    else:
        poligonos = []
        for p in _grupos(exterior[0]):
            poligonos.append([_anillo(a, avisos) for a in _grupos(p)])
        if not poligonos:
            raise ErrorFila("WKT: MULTIPOLYGON vacío")
        geom = {"type": "MultiPolygon", "coordinates": poligonos}
    _comprobar_coordenadas(poligonos)
    return geom


def _comprobar_coordenadas(poligonos) -> None:
    b = BBOX_ANDALUCIA
    for anillos in poligonos:
        for anillo in anillos:
            for lon, lat in anillo:
                if b["lat_min"] <= lon <= b["lat_max"] and b["lon_min"] <= lat <= b["lon_max"]:
                    raise ErrorFila("WKT: coordenadas en orden lat lon; deben ir lon lat")
                if not (b["lon_min"] <= lon <= b["lon_max"] and b["lat_min"] <= lat <= b["lat_max"]):
                    raise ErrorFila(f"WKT: punto fuera de Andalucía ({lon}, {lat})")


def _area_centroide_anillo(anillo):
    """Área (m²) y centroide de un anillo, proyección equirectangular local."""
    lat0 = math.radians(sum(p[1] for p in anillo) / len(anillo))
    kx, ky = 111_320 * math.cos(lat0), 110_574
    a = cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(anillo, anillo[1:]):
        cruz = x1 * y2 - x2 * y1
        a += cruz
        cx += (x1 + x2) * cruz
        cy += (y1 + y2) * cruz
    if a == 0:
        raise ErrorFila("WKT: polígono sin superficie (vértices alineados o repetidos)")
    a /= 2
    centro = [cx / (6 * a), cy / (6 * a)]
    return abs(a) * kx * ky, centro


def area_y_centroide(geom: dict) -> tuple[float, list[float]]:
    poligonos = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    total, mayor, centro = 0.0, -1.0, None
    for anillos in poligonos:
        area_ext, c = _area_centroide_anillo(anillos[0])
        area = area_ext - sum(_area_centroide_anillo(h)[0] for h in anillos[1:])
        total += area
        if area_ext > mayor:
            mayor, centro = area_ext, c
    return round(total / 10_000, 2), [round(centro[0], 6), round(centro[1], 6)]


def _bbox(geom: dict):
    poligonos = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    xs = [p[0] for a in poligonos for p in a[0]]
    ys = [p[1] for a in poligonos for p in a[0]]
    return min(xs), min(ys), max(xs), max(ys)


# ------------------------------------------------------------- filas -> GeoJSON

def punto_de_la_hoja(fila: dict, geom: dict, avisos: list[str]):
    """Centroide de la Sheet ([lon, lat], "hoja") o (None, None) si falta o no es válido."""
    lon, lat = numero(fila.get("longitud")), numero(fila.get("latitud"))
    if lon is None or lat is None:
        avisos.append("sin LONGITUD/LATITUD: se usa el centroide calculado del polígono")
        return None, None
    b = BBOX_ANDALUCIA
    if b["lat_min"] <= lon <= b["lat_max"] and b["lon_min"] <= lat <= b["lon_max"]:
        lon, lat = lat, lon
        avisos.append("LONGITUD y LATITUD estaban intercambiadas: se han corregido")
    if not (b["lon_min"] <= lon <= b["lon_max"] and b["lat_min"] <= lat <= b["lat_max"]):
        avisos.append("LONGITUD/LATITUD fuera de Andalucía: se usa el centroide calculado")
        return None, None
    x0, y0, x1, y1 = _bbox(geom)
    margen = 0.005  # ≈ 500 m
    if not (x0 - margen <= lon <= x1 + margen and y0 - margen <= lat <= y1 + margen):
        avisos.append("LONGITUD/LATITUD a más de ~500 m del polígono: revisar (se usan igualmente)")
    return [round(lon, 6), round(lat, 6)], "hoja"


def mapear_cabeceras(cabecera: list[str]) -> dict[int, str]:
    """Índice de columna -> nombre interno. Si dos columnas acaban en el mismo
    nombre (p. ej. al recrear una pregunta del Form), se leen las dos."""
    indices = {}
    for i, nombre in enumerate(cabecera):
        clave = COLUMNAS.get(normalizar_cabecera(str(nombre)))
        if clave:
            indices[i] = clave
    faltan = [c for c in OBLIGATORIAS if c not in indices.values()]
    if faltan:
        raise ValueError(f"Faltan columnas obligatorias en la Sheet: {', '.join(faltan)}")
    return indices


def leer_fila(crudo: list, indices: dict[int, str]) -> dict:
    """Valores de una fila por nombre interno. Con columnas repetidas gana la
    primera que no esté vacía."""
    fila: dict = {}
    for i, clave in indices.items():
        valor = crudo[i] if i < len(crudo) else ""
        if clave not in fila or (str(fila[clave]).strip() == "" and str(valor).strip() != ""):
            fila[clave] = valor
    return fila


def generar_id(marca: str | None, nombre: str, fecha: str) -> str:
    if marca:
        return "m" + re.sub(r"[^0-9T]", "", marca[:19])
    return "h" + hashlib.sha1(f"{nombre}|{fecha}".encode()).hexdigest()[:12]


def fila_a_feature(fila: dict) -> tuple[dict, list[str]]:
    """Convierte una fila (dict nombre_interno -> valor). Lanza ErrorFila si se rechaza."""
    avisos: list[str] = []
    nombre = texto(fila.get("nombre"))
    if not nombre:
        raise ErrorFila("NOMBRE DE LA MISION vacío")
    fecha = fecha_iso(fila.get("fecha"))
    geom = parsear_wkt(fila.get("wkt"), avisos)

    epsg = texto(fila.get("epsg"))
    if epsg is not None and re.sub(r"\D", "", epsg) != "4326":
        raise ErrorFila(f"EPSG {epsg} no soportado: solo 4326")

    area_ha, calculado = area_y_centroide(geom)

    # El nombre es libre: debe coincidir con el de la carpeta del repositorio de vuelos.
    # Solo se avisa si lleva una fecha AAAAMMDD (en cualquier posición) y ninguna coincide con FECHA.
    fechas_nombre = [f for f in re.findall(r"(?<!\d)(20\d{6})(?!\d)", nombre) if fecha_valida(f)]
    if fechas_nombre and fecha.replace("-", "") not in fechas_nombre:
        avisos.append(f"el nombre lleva la fecha {fechas_nombre[0]} pero FECHA es {fecha}")
    if fecha > date.today().isoformat():
        avisos.append(f"FECHA en el futuro: {fecha}")

    centro, centroide_origen = punto_de_la_hoja(fila, geom, avisos)
    if centro is None:
        centro, centroide_origen = calculado, "calculado"

    alt = altura(fila.get("altura"))
    a_min, a_max = numero(fila.get("altura_min")), numero(fila.get("altura_max"))
    if a_min is not None or a_max is not None:
        # Columnas nuevas del Form. Si solo hay una, es una altura fija.
        if a_min is None:
            a_min = a_max
        if a_max is None:
            a_max = a_min
        a_min, a_max = sorted((a_min, a_max))
        if a_min == a_max:
            alt = {"altura_m": a_min, "altura_min_m": None, "altura_max_m": None, "altura_nota": None}
        else:
            alt = {"altura_m": None, "altura_min_m": a_min, "altura_max_m": a_max, "altura_nota": "Variable"}
    if alt["altura_m"] is None and alt["altura_min_m"] is None and not es_vacio(fila.get("altura")) and not alt["altura_nota"]:
        avisos.append(f"ALTURA no numérica: {fila.get('altura')!r}")
    for campo, valor in (("gsd", fila.get("gsd")), ("n_imagenes", fila.get("n_imagenes"))):
        if not es_vacio(valor) and numero(valor) is None:
            avisos.append(f"{campo.upper()} no numérico: {valor!r} (se deja vacío)")

    url = url_drive(fila.get("ortomosaico"))
    if not es_vacio(fila.get("ortomosaico")) and url is None:
        avisos.append("IMAGEN ORTOMOSAICO no es un enlace: se deja vacía")
    if id_drive(url) in IMAGENES_NO_DISPONIBLES:
        url = None

    pix4d = url_pix4d(fila.get("pix4d"))
    if not es_vacio(fila.get("pix4d")) and pix4d is None:
        avisos.append("ENLACE PIX4D no es un enlace de https://cloud.pix4d.com: se deja vacío")

    marca = marca_iso(fila.get("marca_temporal"))
    props = {
        "id": generar_id(marca, nombre, fecha),
        "nombre": nombre,
        "fecha": fecha,
        "registrado": marca,
        "localidad": texto(fila.get("localidad")),
        "descripcion": texto(fila.get("descripcion")),
        "taxon": texto(fila.get("taxon")),
        "operador": texto(fila.get("operador")) or OPERADOR_POR_DEFECTO,
        "departamento": texto(fila.get("departamento")),
        "tipo_vuelo": texto(fila.get("tipo_vuelo")),
        "piloto": texto(fila.get("piloto")),
        "dron": texto(fila.get("dron")),
        "sensor": texto(fila.get("sensor")),
        **alt,
        "gsd_cm_px": numero(fila.get("gsd")),
        "n_imagenes": entero(fila.get("n_imagenes")),
        "centroide": centro,
        "centroide_origen": centroide_origen,
        "area_ha": area_ha,
        "imagen_url": url,
        "miniatura_url": miniatura_drive(url),
        "imagen_grande_url": imagen_drive(url, 1600),
        "pix4d_url": pix4d,
        "zona": None if normalizar_cabecera(texto(fila.get("zona")) or "").startswith("SIN ZONA") else texto(fila.get("zona")),
    }
    props = {k: props[k] for k in PROPIEDADES_PUBLICAS}
    return {"type": "Feature", "id": props["id"], "geometry": geom, "properties": props}, avisos


def procesar(valores: list[list[str]]) -> dict:
    """Procesa la Sheet completa (primera fila = cabecera).

    Devuelve {"features", "rechazadas", "avisos", "total_filas"}.
    Las filas se numeran como en la Sheet (la cabecera es la fila 1).
    """
    if not valores:
        return {"features": [], "rechazadas": [], "avisos": [], "total_filas": 0}
    indices = mapear_cabeceras(valores[0])
    features, rechazadas, avisos = [], [], []
    ids, nombres = {}, {}
    total = 0
    for n, crudo in enumerate(valores[1:], start=2):
        if not any(str(c).strip() for c in crudo):
            continue
        total += 1
        fila = leer_fila(crudo, indices)
        etiqueta = texto(fila.get("nombre")) or f"(fila {n} sin nombre)"
        try:
            feature, av = fila_a_feature(fila)
        except ErrorFila as e:
            rechazadas.append({"fila": n, "nombre": etiqueta, "motivo": str(e)})
            continue
        fid = feature["id"]
        if fid in ids:
            ids[fid] += 1
            fid = f"{fid}-{ids[fid]}"
            feature["id"] = feature["properties"]["id"] = fid
        else:
            ids[fid] = 1
        nombres.setdefault(etiqueta, []).append(n)
        for a in av:
            avisos.append({"fila": n, "nombre": etiqueta, "aviso": a})
        features.append(feature)
    for nombre, filas in nombres.items():
        if len(filas) > 1:
            for n in filas:
                avisos.append({"fila": n, "nombre": nombre, "aviso": f"nombre repetido en las filas {filas}"})
    features.sort(key=lambda f: (f["properties"]["fecha"], f["properties"]["nombre"]))
    avisos.sort(key=lambda a: a["fila"])
    return {"features": features, "rechazadas": rechazadas, "avisos": avisos, "total_filas": total}
