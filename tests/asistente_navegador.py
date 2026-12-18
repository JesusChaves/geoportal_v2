"""Prueba E2E del asistente «Nueva misión». Uso: python tests/asistente_navegador.py <raiz> <salida>"""
import json
import re
import sys
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_asistente_geo import fixtures  # noqa: E402

RAIZ = Path(sys.argv[1]).resolve()
SALIDA = Path(sys.argv[2]).resolve()
URL = "http://127.0.0.1:8765/nueva-mision.html"
REGEX_FORM = re.compile(r"^\s*POLYGON\s*\(\(\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?(\s*,\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?){3,}\s*\)\)\s*$")
ENTRADAS = {"wkt": "entry.84395220", "lat": "entry.1744089872", "lon": "entry.2091485230"}
fallos = []


def comprobar(cond, texto):
    print(("OK    " if cond else "FALLO ") + texto)
    if not cond:
        fallos.append(texto)


def parametros(pag):
    href = pag.locator("#ir-form").get_attribute("href")
    if not href:
        return None
    q = parse_qs(urlparse(href).query)
    return {k: q.get(v, [None])[0] for k, v in ENTRADAS.items()}, href


def errores(pag, lista):
    externos = re.compile(r"(openstreetmap|ign\.es)")
    pag.on("console", lambda m: lista.append(m.text) if m.type == "error" and not externos.search(str(m.location.get("url"))) else None)
    pag.on("pageerror", lambda e: lista.append(str(e)))


fx = Path(tempfile.mkdtemp())
fixtures(fx)

with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = nav.new_context(viewport={"width": 1440, "height": 900})
    ctx.route(re.compile(r"(openstreetmap|ign\.es)"), lambda r: r.abort())
    pag = ctx.new_page()
    errs = []
    errores(pag, errs)
    pag.goto(URL)
    pag.wait_for_timeout(500)
    comprobar(pag.locator("#ir-form").get_attribute("aria-disabled") == "true", "sin polígono, el botón del Form está desactivado")
    comprobar(pag.get_attribute(".titulo h1 a", "href") == "index.html", "el título del asistente enlaza al inicio del geoportal")

    # Ir a un lugar
    comprobar(pag.locator("#lugares option").count() > 785, "buscador con municipios y misiones")
    transf0 = pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform")
    pag.fill("#lugar", "antas")
    pag.press("#lugar", "Enter")
    pag.wait_for_timeout(700)
    comprobar("Antas (Almería)" in pag.inner_text("#lugar-msg"), "«antas» lleva a Antas (Almería): " + pag.inner_text("#lugar-msg"))
    comprobar(pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform") != transf0, "el mapa se acerca al municipio")
    comprobar(pag.locator(".leaflet-overlay-pane path[stroke-dasharray='6 6']").count() >= 1, "término municipal marcado en discontinuo")
    pag.fill("#lugar", "FUENTE DE PIEDRA")
    pag.press("#lugar", "Enter")
    pag.wait_for_timeout(500)
    comprobar("Fuente de Piedra (Málaga)" in pag.inner_text("#lugar-msg"), "mayúsculas y tildes no importan")
    nombre_m = next(f["properties"]["nombre"] for f in json.load(open(RAIZ / "data/misiones.geojson"))["features"])
    pag.fill("#lugar", nombre_m)
    pag.press("#lugar", "Enter")
    pag.wait_for_timeout(500)
    comprobar("Misión · " + nombre_m in pag.inner_text("#lugar-msg"), "también busca misiones registradas")
    pag.fill("#lugar", "xyzzy")
    pag.press("#lugar", "Enter")
    pag.wait_for_timeout(300)
    comprobar("No encuentro" in pag.inner_text("#lugar-msg"), "lugar inexistente: mensaje claro")
    pag.fill("#lugar", "antas")
    pag.press("#lugar", "Enter")
    pag.wait_for_timeout(700)
    pag.screenshot(path=str(SALIDA / "a0_lugar.png"))

    # Dibujar
    caja = pag.locator("#mapa").bounding_box()
    cx, cy = caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2
    for dx, dy in [(-40, -40), (40, -40), (40, 40), (-40, 40), (0, 80)]:
        pag.mouse.click(cx + dx, cy + dy)
        pag.wait_for_timeout(120)
    comprobar(pag.locator(".vertice").count() == 5, "5 vértices dibujados")
    pag.click("#d-deshacer")
    pag.wait_for_timeout(150)
    comprobar(pag.locator(".vertice").count() == 4 and "4 vértices" in pag.inner_text("#d-cuenta"), "quitar el último vértice")
    par, href = parametros(pag)
    comprobar(par is not None and href.startswith("https://docs.google.com/forms/d/e/1FAIpQLSdErEQPH6MEC7uCRH6zqHSIUwDJ7714wCRv8M_OtHq7YSHhRA/viewform?usp=pp_url"),
              "enlace al Form prellenado")
    comprobar(par and REGEX_FORM.match(par["wkt"] or ""), f"el WKT cumple la regex del Form ({(par or {}).get('wkt', '')[:50]}…)")
    comprobar(par and -7.7 < float(par["lon"]) < -1.5 and 35.8 < float(par["lat"]) < 38.9, f"centroide en Andalucía ({par and par['lat']}, {par and par['lon']})")
    comprobar(pag.locator("#r-wkt").input_value() == par["wkt"], "el WKT mostrado es el que va al Form")
    comprobar(pag.get_attribute("#ir-form", "target") == "_blank", "el Form se abre en pestaña nueva")
    pag.screenshot(path=str(SALIDA / "a1_dibujar.png"))
    # Arrastrar un vértice cambia el polígono
    v = pag.locator(".vertice").first.bounding_box()
    pag.mouse.move(v["x"] + 7, v["y"] + 7)
    pag.mouse.down()
    pag.mouse.move(v["x"] - 30, v["y"] - 30, steps=5)
    pag.mouse.up()
    pag.wait_for_timeout(200)
    comprobar(parametros(pag)[0]["wkt"] != par["wkt"], "arrastrar un vértice actualiza el polígono")
    # Polígono en «8»
    pag.click("#d-borrar")
    for dx, dy in [(-40, -40), (40, 40), (40, -40), (-40, 40)]:
        pag.mouse.click(cx + dx, cy + dy)
        pag.wait_for_timeout(120)
    comprobar(pag.locator("#ir-form").get_attribute("aria-disabled") == "true" and "se cruza" in pag.inner_text("#r-avisos"),
              "polígono que se cruza: aviso y botón desactivado")

    # Foto
    pag.check("input[name=metodo][value=foto]")
    pag.wait_for_timeout(150)
    comprobar(pag.locator(".vertice").count() == 0 and pag.locator("#ir-form").get_attribute("aria-disabled") == "true", "al cambiar de método se limpia el dibujo")
    pag.fill("#f-radio", "50")
    pag.set_input_files("#f-foto", str(fx / "foto_gps.jpg"))
    pag.wait_for_timeout(600)
    par, _ = parametros(pag)
    comprobar(par["lat"] == "37.220123" and par["lon"] == "-6.990346", f"centroide = posición de la foto ({par['lat']}, {par['lon']})")
    comprobar("0,78 ha" in pag.inner_text("#r-area"), "buffer de 50 m ≈ 0,78 ha (polígono de 48 lados): " + pag.inner_text("#r-area"))
    comprobar("05/05/2025" in pag.inner_text("#f-info"), "fecha de la foto: " + pag.inner_text("#f-info"))
    pag.fill("#f-radio", "200")
    pag.dispatch_event("#f-radio", "change")
    pag.wait_for_timeout(300)
    comprobar("12,5 ha" in pag.inner_text("#r-area"), "cambiar el radio recalcula: " + pag.inner_text("#r-area"))
    pag.screenshot(path=str(SALIDA / "a2_foto.png"))
    pag.set_input_files("#f-foto", str(fx / "foto_sin_gps.jpg"))
    pag.wait_for_timeout(400)
    comprobar("no tiene posición GPS" in pag.inner_text("#m-error") and pag.locator("#ir-form").get_attribute("aria-disabled") == "true",
              "foto sin GPS: mensaje claro")

    # KMZ
    pag.check("input[name=metodo][value=kml]")
    pag.set_input_files("#k-archivo", str(fx / "mision.kmz"))
    pag.wait_for_timeout(600)
    comprobar(pag.locator("#k-eleccion").is_visible() and pag.locator("#k-poligono option").count() == 2, "KMZ con 2 polígonos: se puede elegir")
    w1 = parametros(pag)[0]["wkt"]
    pag.select_option("#k-poligono", "1")
    pag.wait_for_timeout(300)
    w2 = parametros(pag)[0]["wkt"]
    comprobar(w1 != w2 and w2.startswith("POLYGON ((-6.99048 37.219052"), "elegir el segundo polígono del KMZ")
    pag.screenshot(path=str(SALIDA / "a3_kml.png"))
    pag.set_input_files("#k-archivo", str(fx / "no_zip.kmz"))
    pag.wait_for_timeout(400)
    comprobar("ZIP" in pag.inner_text("#m-error"), "KMZ no válido: mensaje claro")

    html = pag.content()
    comprobar(not re.findall(r"[\w.+-]+@[\w-]+\.[\w.]+", html), "sin correos en la página")
    comprobar(not errs, f"consola sin errores: {errs}")
    ctx.close()

    # Visor: enlace al asistente
    ctx = nav.new_context(viewport={"width": 1440, "height": 900})
    ctx.route(re.compile(r"(openstreetmap|ign\.es|googleusercontent|drive\.google)"), lambda r: r.abort())
    pag = ctx.new_page()
    pag.goto("http://127.0.0.1:8765/index.html")
    pag.wait_for_timeout(500)
    comprobar(pag.get_attribute("a.boton-cabecera-nueva", "href") == "nueva-mision.html", "el visor enlaza a «Registrar misión»")
    ctx.close()

    # Móvil
    ctx = nav.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    ctx.route(re.compile(r"(openstreetmap|ign\.es)"), lambda r: r.abort())
    pag = ctx.new_page()
    errs = []
    errores(pag, errs)
    pag.goto(URL)
    pag.wait_for_timeout(500)
    pag.screenshot(path=str(SALIDA / "a4_movil.png"), full_page=True)
    ancho = pag.evaluate("document.documentElement.scrollWidth")
    comprobar(ancho <= 390, f"móvil sin desbordamiento ({ancho}px)")
    comprobar(not errs, f"móvil: consola sin errores: {errs}")
    ctx.close()

    # file://
    ctx = nav.new_context()
    ctx.route(re.compile(r"(openstreetmap|ign\.es)"), lambda r: r.abort())
    pag = ctx.new_page()
    errs = []
    errores(pag, errs)
    pag.goto((RAIZ / "nueva-mision.html").as_uri())
    pag.wait_for_timeout(800)
    comprobar(not errs and pag.locator("#mapa .leaflet-pane").count() > 0, f"file://: funciona ({errs})")
    ctx.close()
    nav.close()

print("\nRESULTADO:", "APROBADO" if not fallos else f"{len(fallos)} fallos")
sys.exit(1 if fallos else 0)
