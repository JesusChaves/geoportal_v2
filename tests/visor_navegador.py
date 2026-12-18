"""Prueba del visor con Chrome headless (http y file://, escritorio y móvil).

Uso: python -m http.server 8765 &  y  python tests/visor_navegador.py . capturas/
"""
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

RAIZ = Path(sys.argv[1]).resolve()
SALIDA = Path(sys.argv[2]).resolve()
SALIDA.mkdir(parents=True, exist_ok=True)
URL_HTTP = "http://127.0.0.1:8765/index.html"
datos = json.loads((RAIZ / "data/misiones.geojson").read_text(encoding="utf-8"))
N = len(datos["features"])
fallos = []


def comprobar(cond, texto):
    print(("OK   " if cond else "FALLO") + " " + texto)
    if not cond:
        fallos.append(texto)


def errores_consola(pagina, lista):
    externos = re.compile(r"(openstreetmap|ign\.es|drive\.google|googleusercontent)")
    pagina.on("console", lambda m: lista.append(m.text + " " + str(m.location.get("url")))
              if m.type == "error" and not externos.search(str(m.location.get("url"))) else None)
    pagina.on("pageerror", lambda e: lista.append(str(e)))


with sync_playwright() as p:
    nav = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])

    # --- Escritorio, http
    ctx = nav.new_context(viewport={"width": 1440, "height": 900})
    tesela = Path("/tmp/tesela_orto.png")
    ctx.route(re.compile(r"openstreetmap"), lambda r: r.abort())
    imagenes_pedidas = []
    def imagen_simulada(r):
        imagenes_pedidas.append(r.request.url)
        r.fulfill(path=str(tesela)) if tesela.exists() else r.abort()
    ctx.route(re.compile(r"(googleusercontent\.com/d/|drive\.google\.com/thumbnail)"), imagen_simulada)
    ctx.route(re.compile(r"ign\.es"), lambda r: r.fulfill(path=str(tesela)) if tesela.exists() and "IGNBaseOrto" not in r.request.url else r.abort())
    # Datos de prueba: la primera misión lleva enlace de Pix4D Cloud.
    PIX4D = "https://cloud.pix4d.com/dataset/2226907/map?shareToken=a66d7663-2e72-4162-9ab5-5398808bf101"
    sys.path.insert(0, str(RAIZ / "scripts"))
    import zonas as _zonas
    datos_prueba = json.loads(json.dumps(datos))
    if not any(f["properties"].get("zona_id") for f in datos_prueba["features"]):
        _zonas.agrupar(datos_prueba["features"])
    datos_prueba["features"][0]["properties"]["pix4d_url"] = PIX4D
    datos_prueba["metadata"]["huella"] = "prueba-pix4d"  # distinta de misiones.js: el visor usa la versión remota
    ctx.route(re.compile(r"data/misiones\.geojson"), lambda r: r.fulfill(status=200, content_type="application/geo+json",
                                                                          body=json.dumps(datos_prueba)))
    pag = ctx.new_page()
    errs = []
    errores_consola(pag, errs)
    pag.goto(URL_HTTP)
    pag.wait_for_function("document.querySelectorAll('.item').length > 0")
    plegadas = pag.evaluate("[...document.querySelectorAll('details.seccion')].map(d => d.open)")
    comprobar(not any(plegadas), f"al entrar, Filtros, Leyenda y Zonas están plegadas ({plegadas})")
    comprobar(pag.inner_text("#leyenda-titulo").strip().lower() == "leyenda", "la sección se titula «Leyenda»")
    pag.evaluate("document.querySelectorAll('details.seccion').forEach(d => d.open = true)")
    pag.wait_for_timeout(400)
    comprobar(pag.locator(".item").count() == N, f"lista con {N} misiones")
    comprobar(pag.locator(".leaflet-pane.leaflet-poligonos-pane path").count() == 2 * N, "un polígono (contorno + color) por misión")
    activo = pag.evaluate("[...document.querySelectorAll('.leaflet-control-layers-base label')].find(l => l.querySelector('input').checked).textContent.trim()")
    comprobar(activo.startswith("Híbrido"), f"mapa base por defecto: {activo}")
    comprobar(pag.locator(".leaflet-centroides-pane path").count() == N, "un centroide por misión")
    comprobar("misiones · actualizado" in pag.locator("#estado").inner_text(), "estado con fecha: " + pag.locator("#estado").inner_text())
    pag.screenshot(path=str(SALIDA / "1_escritorio.png"))

    # Selección desde la lista
    primero = datos["features"][0]["properties"]
    pag.locator(f'.item[data-id="{primero["id"]}"]').click()
    pag.wait_for_timeout(500)
    comprobar(not pag.locator("#ficha").is_hidden(), "la ficha se abre")
    comprobar(pag.locator("#ficha-nombre").inner_text() == primero["nombre"], "la ficha muestra la misión pulsada")
    comprobar(pag.locator(".leaflet-resalte-pane path").count() == 2, "polígono seleccionado resaltado (halo + contorno)")
    comprobar(pag.locator(".leaflet-centroideSel-pane path").count() == 3, "centroide seleccionado marcado (doble anillo + punto)")
    comprobar(pag.evaluate("location.hash") == "#m=" + primero["id"], "enlace directo #m=id")
    href = pag.locator("#ficha-solicitar").get_attribute("href")
    comprobar(href.startswith("mailto:jesus.chaves.posadillo@juntadeandalucia.es?subject="), "botón Solicitar entregables")
    pix = pag.locator("#ficha-pix4d")
    comprobar(pix.is_visible() and pix.get_attribute("href") == PIX4D and pix.get_attribute("target") == "_blank",
              "botón Pix4D visible con su enlace en la misión que lo tiene")
    pag.wait_for_timeout(300)
    con_imagen = bool(primero.get("imagen_url"))
    comprobar(pag.locator("#ficha-figura").is_visible() == con_imagen, f"miniatura visible si la misión tiene imagen ({con_imagen})")
    if con_imagen:
        # Imagen grande simulada (como las capturas reales de 1600 px) para probar el zoom.
        from PIL import Image as _Img
        grande = Path("/tmp/img_grande_prueba.jpg")
        if not grande.exists():
            _Img.new("RGB", (1600, 1000), (60, 110, 90)).save(grande, quality=70)
        pag.route(re.compile(r"googleusercontent\.com/d/.*=w(1600|4000)"), lambda r: (imagenes_pedidas.append(r.request.url), r.fulfill(path=str(grande))))
        pag.click("#ficha-miniatura")
        pag.wait_for_timeout(400)
        comprobar(pag.evaluate("document.getElementById('visor-imagen').open"), "la miniatura abre el visor de imagen")
        src = pag.locator("#vi-img").get_attribute("src") or ""
        comprobar("=w1600" in src or "sz=w1600" in src, f"el visor carga la imagen grande ({src})")
        comprobar(pag.locator("#vi-img").is_visible(), "imagen visible en el visor")
        pag.screenshot(path=str(SALIDA / "2b_visor_imagen.png"))
        comprobar("baja resolución" in pag.inner_text("#vi-nota"), "el visor avisa de que es una previsualización")
        sol = pag.get_attribute("#vi-solicitar", "href") or ""
        comprobar(sol.startswith("mailto:jesus.chaves.posadillo@juntadeandalucia.es?subject=Solicitud%20de%20imagen%20en%20m%C3%A1xima%20calidad"),
                  "enlace para solicitar la imagen en máxima calidad: " + sol[:80])
        comprobar("baja resolución" in pag.inner_text("#ficha-figura"), "la ficha indica que la miniatura es una previsualización")
        # Zoom del visor
        escala = lambda: pag.evaluate("(() => { const t = getComputedStyle(document.getElementById('vi-img')).transform; return t === 'none' ? 1 : new DOMMatrix(t).a; })()")
        pedidas = []
        pag.on("request", lambda r: pedidas.append(r.url))
        caja = pag.locator("#vi-img").bounding_box()
        cx, cy = caja["x"] + caja["width"] * 0.3, caja["y"] + caja["height"] * 0.3
        comprobar(pag.inner_text("#vi-nivel") == "100 %" and pag.locator("#vi-menos").is_disabled(), "visor: arranca ajustado al 100 %")
        pag.mouse.move(cx, cy)
        pag.mouse.wheel(0, -400)
        pag.wait_for_timeout(300)
        s1 = escala()
        comprobar(s1 > 1.5, f"rueda del ratón amplía la imagen (x{s1:.2f})")
        caja2 = pag.locator("#vi-img").bounding_box()
        fx = (cx - caja2["x"]) / caja2["width"]
        comprobar(abs(fx - 0.3) < 0.03, f"el zoom se centra en el puntero ({fx:.2f})")
        comprobar(any("=w4000" in u for u in pedidas), "al ampliar pide la imagen en alta resolución")
        antes = pag.locator("#vi-img").bounding_box()["x"]
        pag.mouse.move(cx, cy); pag.mouse.down(); pag.mouse.move(cx + 120, cy + 40, steps=6); pag.mouse.up()
        pag.wait_for_timeout(200)
        comprobar(abs(pag.locator("#vi-img").bounding_box()["x"] - antes - 120) < 3, "arrastrar mueve la imagen ampliada")
        pag.screenshot(path=str(SALIDA / "2c_visor_zoom.png"))
        pag.click("#vi-ajustar"); pag.wait_for_timeout(150)
        comprobar(escala() == 1 and pag.inner_text("#vi-nivel") == "100 %", "«Ajustar» vuelve al 100 %")
        pag.click("#vi-mas"); pag.click("#vi-mas"); pag.wait_for_timeout(150)
        comprobar(abs(escala() - 2.25) < 0.01 and pag.inner_text("#vi-nivel") == "225 %", "botón + amplía por pasos")
        pag.click("#vi-menos"); pag.wait_for_timeout(150)
        comprobar(abs(escala() - 1.5) < 0.01, "botón − reduce")
        pag.keyboard.press("0"); pag.wait_for_timeout(100)
        comprobar(escala() == 1, "tecla 0 ajusta")
        pag.keyboard.press("+"); pag.wait_for_timeout(100)
        comprobar(escala() > 1, "tecla + amplía")
        pag.keyboard.press("0")
        c = pag.locator("#vi-img").bounding_box()
        pag.mouse.dblclick(c["x"] + c["width"] / 2, c["y"] + c["height"] / 2); pag.wait_for_timeout(150)
        comprobar(abs(escala() - 2.5) < 0.01, "doble clic amplía")
        pag.mouse.dblclick(c["x"] + c["width"] / 2, c["y"] + c["height"] / 2); pag.wait_for_timeout(150)
        comprobar(escala() == 1, "segundo doble clic ajusta")
        for _ in range(12):
            pag.mouse.wheel(0, -500); pag.wait_for_timeout(40)
        comprobar(abs(escala() - 8) < 0.01, "zoom máximo x8")
        pag.keyboard.press("Escape"); pag.wait_for_timeout(200)
        pag.click("#ficha-miniatura"); pag.wait_for_timeout(400)
        comprobar(escala() == 1, "al reabrir, la imagen vuelve ajustada")
        pag.keyboard.press("Escape")
        pag.wait_for_timeout(300)
        comprobar(not pag.evaluate("document.getElementById('visor-imagen').open") and not pag.locator("#ficha").is_hidden(),
                  "Esc cierra el visor y la ficha sigue abierta")
        pag.click("#ficha-ver-imagen")
        pag.wait_for_timeout(300)
        comprobar(pag.evaluate("document.getElementById('visor-imagen').open"), "el botón «Ver imagen» abre el visor")
        pag.mouse.click(5, 5)
        pag.wait_for_timeout(300)
        comprobar(not pag.evaluate("document.getElementById('visor-imagen').open"), "clic fuera cierra el visor")
    comprobar(pag.locator("#ficha-drive").count() == 0, "ya no hay botón que lleve a Drive")
    pag.screenshot(path=str(SALIDA / "2_ficha.png"))
    pag.locator(".leaflet-control-layers").hover()
    pag.wait_for_timeout(200)
    comprobar("Híbrido" in pag.locator(".leaflet-control-layers").inner_text(), "mapa base híbrido disponible")

    # Clic en otro centroide del mapa
    otro = next(f["properties"] for f in datos["features"] if f["properties"]["id"] != primero["id"])
    pag.evaluate("""(id) => { }""", otro["id"])
    sin_pix4d = next(f["properties"] for f in datos_prueba["features"] if not f["properties"].get("pix4d_url"))
    pag.locator(f'.item[data-id="{sin_pix4d["id"]}"]').click()
    pag.wait_for_timeout(400)
    comprobar(pag.locator("#ficha-pix4d").is_hidden(), "sin enlace Pix4D no aparece el botón")
    sin = next((f["properties"] for f in datos["features"] if not f["properties"].get("imagen_url")), None)
    if sin:
        pag.locator(f'.item[data-id="{sin["id"]}"]').click()
        pag.wait_for_timeout(400)
        comprobar(pag.locator("#ficha-figura").is_hidden() and pag.locator("#ficha-ver-imagen").is_hidden(),
                  "sin imagen no hay miniatura ni botón «Ver imagen»")
    pag.keyboard.press("Escape")
    pag.wait_for_timeout(300)
    comprobar(pag.locator("#ficha").is_hidden(), "Esc cierra la ficha")

    # Búsqueda y filtros
    pag.fill("#buscar", "flamenco")
    pag.wait_for_timeout(400)
    n_fla = sum(1 for f in datos["features"] if "flamenco" in json.dumps(f["properties"], ensure_ascii=False).lower())
    comprobar(0 < pag.locator(".item").count() <= n_fla, f"búsqueda «flamenco»: {pag.locator('.item').count()} resultados")
    pag.click("#limpiar")
    pag.fill("#buscar", "huelva")
    pag.wait_for_timeout(500)
    n_hu = sum(1 for f in datos["features"] if f["properties"].get("provincia") == "Huelva")
    nombres = pag.locator(".item-nombre").all_inner_texts()
    comprobar("20250409_ColoniaPLALEU-Liebre" in nombres and len(nombres) >= n_hu,
              f"búsqueda «huelva» incluye toda la provincia ({len(nombres)} ≥ {n_hu})")
    trazo = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].map(p => p.getAttribute('stroke')).filter(c => c !== '#0b0f14')[0]")
    comprobar(trazo == "#ffd60a", f"con filtro activo los polígonos se marcan en amarillo ({trazo})")
    pag.click("#limpiar")
    pag.wait_for_timeout(300)
    trazos = set(pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].map(p => p.getAttribute('stroke'))"))
    comprobar("#ffd60a" not in trazos, f"sin filtros no hay amarillo ({trazos})")
    comprobar(pag.locator("#f-taxon").count() == 0, "sin filtro de taxón")
    primer_filtro = pag.locator(".filtros select, .filtros input").first.get_attribute("id")
    comprobar(primer_filtro == "f-dep", f"el primer filtro es Departamento ({primer_filtro})")
    zoom_antes = pag.evaluate("document.querySelector('.leaflet-proxy') && getComputedStyle(document.querySelector('.leaflet-proxy')).transform")
    pag.select_option("#f-localidad", index=1)
    pag.wait_for_timeout(300)
    pag.select_option("#f-dep", "UGC")
    pag.wait_for_timeout(700)
    locs_ugc = {f["properties"]["localidad"] for f in datos["features"] if f["properties"]["departamento"] == "UGC"}
    opciones = pag.eval_on_selector_all("#f-localidad option", "os => os.map(o => o.value).filter(Boolean)")
    comprobar(set(opciones) == locs_ugc, f"cascada: Localidad solo ofrece las de UGC ({opciones})")
    comprobar(pag.locator("#f-localidad").input_value() == "", "cascada: la localidad elegida que ya no aplica vuelve a «Todos»")
    n_t = sum(1 for f in datos["features"] if f["properties"]["departamento"] == "UGC")
    comprobar(pag.locator(".item").count() == n_t, f"filtro departamento UGC: {n_t}")
    zoom_despues = pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform")
    comprobar(zoom_antes != zoom_despues, "el mapa se ajusta a las misiones filtradas")
    pag.click("#limpiar")
    pag.fill("#f-desde", "2025-05-01")
    pag.fill("#f-hasta", "2025-05-31")
    pag.dispatch_event("#f-hasta", "change")
    pag.wait_for_timeout(300)
    n_f = sum(1 for f in datos["features"] if "2025-05-01" <= f["properties"]["fecha"] <= "2025-05-31")
    comprobar(pag.locator(".item").count() == n_f, f"filtro de fechas mayo 2025: {n_f}")
    comprobar(pag.locator("#leyenda li").count() >= 2, "leyenda con los departamentos")
    pag.click("#limpiar")
    pag.fill("#buscar", "zzzz-nada")
    pag.wait_for_timeout(700)
    comprobar("Ninguna misión" in pag.locator("#lista").inner_text(), "mensaje sin resultados")
    pag.click("#limpiar")

    # Zonas recurrentes
    zp = {}
    for f in datos_prueba["features"]:
        q = f["properties"]
        if q.get("zona_id"):
            zp.setdefault(q["zona_id"], []).append(q)
    comprobar(pag.locator("#zonas-lista .zona").count() == len(zp) > 0, f"sección de zonas recurrentes ({len(zp)})")
    mayor = max(zp.values(), key=len)
    pag.locator(f'#zonas-lista .zona[data-zona="{mayor[0]["zona_id"]}"]').click()
    pag.wait_for_timeout(500)
    comprobar(pag.locator(".item").count() == len(mayor), f"al pulsar una zona se ven solo sus {len(mayor)} vuelos")
    comprobar(pag.locator(f'#zonas-lista .zona[data-zona="{mayor[0]["zona_id"]}"]').get_attribute("aria-pressed") == "true", "zona activa marcada")
    pag.locator(".item").first.click()
    pag.wait_for_timeout(400)
    comprobar(pag.locator("#ficha-zona").is_visible() and pag.locator("#fz-linea li").count() == len(mayor),
              "la ficha muestra la línea de tiempo de la zona")
    comprobar("de media" in pag.locator("#fz-resumen").inner_text() or "mismo día" in pag.locator("#fz-resumen").inner_text(),
              "la ficha muestra la frecuencia: " + pag.locator("#fz-resumen").inner_text())
    pag.screenshot(path=str(SALIDA / "8_zona.png"))
    otro_vuelo = [q for q in sorted(mayor, key=lambda q: q["fecha"]) if q["id"] != pag.evaluate("location.hash").replace("#m=", "")][0]
    pag.locator("#fz-linea .hito", has_text=otro_vuelo["fecha"][8:10] + "/" + otro_vuelo["fecha"][5:7]).first.click()
    pag.wait_for_timeout(400)
    comprobar(pag.locator("#fz-linea .hito[aria-current=true]").count() == 1, "un hito de la línea de tiempo abre otro vuelo de la zona")
    pag.keyboard.press("Escape")
    pag.click("#limpiar")
    pag.wait_for_timeout(300)
    pag.check("#f-recurrentes")
    pag.wait_for_timeout(300)
    n_rec = sum(len(v) for v in zp.values())
    comprobar(pag.locator(".item").count() == n_rec, f"filtro «Solo zonas recurrentes»: {n_rec}")
    sin_zona = next(f["properties"] for f in datos_prueba["features"] if not f["properties"].get("zona_id"))
    pag.click("#limpiar")
    pag.wait_for_timeout(300)
    comprobar(not pag.is_checked("#f-recurrentes") and pag.locator(".item").count() == N, "Quitar filtros desactiva zona y casilla")
    pag.locator(f'.item[data-id="{sin_zona["id"]}"]').click()
    pag.wait_for_timeout(300)
    comprobar(pag.locator("#ficha-zona").is_hidden(), "una misión sin zona no muestra el bloque de zona")
    pag.keyboard.press("Escape")

    # Simbología por departamento
    pag.locator(".simbologia summary").click()
    deps = pag.eval_on_selector_all("#s-dep option", "os => os.map(o => o.value)")
    comprobar(len(deps) >= 2, f"panel de simbología con departamentos ({deps})")
    pag.select_option("#s-dep", "IDi")
    n_idi = sum(1 for f in datos["features"] if f["properties"]["departamento"] == "IDi")
    defecto = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#ffffff' && p.getAttribute('stroke-dasharray') && p.getAttribute('fill-opacity') === '0').length")
    comprobar(defecto == n_idi, f"IDi por defecto sobre imagen: blanco discontinuo sin relleno ({defecto})")
    colores_lista = set(pag.evaluate("[...document.querySelectorAll('.item')].map(i => i.style.getPropertyValue('--color'))"))
    comprobar("#ffffff" not in colores_lista, f"lista: ninguna barra blanca sobre el panel claro ({colores_lista})")
    vers = pag.evaluate("[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(e => e.getAttribute('src') || e.getAttribute('href'))")
    comprobar(all("?v=" in v for v in vers), f"CSS y JS versionados contra la caché ({vers})")
    pag.evaluate("""() => { const b = document.getElementById('s-borde'); b.value = '#ff00ff'; b.dispatchEvent(new Event('input')); }""")
    pag.select_option("#s-textura", "rayado")
    pag.fill("#s-opacidad", "30")
    pag.wait_for_timeout(300)
    n_idi = sum(1 for f in datos["features"] if f["properties"]["departamento"] == "IDi")
    blancos = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#ff00ff').length")
    comprobar(blancos == n_idi, f"simbología: borde magenta en las {n_idi} misiones IDi ({blancos})")
    rayado = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => (p.getAttribute('fill') || '').startsWith('url(#tx-imagen-idi')).length")
    comprobar(rayado == n_idi and pag.locator("#tx-imagen-idi line").count() == 1, f"simbología: textura rayada aplicada ({rayado})")
    pag.screenshot(path=str(SALIDA / "6_simbologia.png"))
    pag.reload()
    pag.wait_for_function("document.querySelectorAll('.item').length > 0")
    pag.evaluate("document.querySelectorAll('details.seccion').forEach(d => d.open = true)")
    pag.wait_for_timeout(400)
    blancos = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#ff00ff').length")
    comprobar(blancos == n_idi, "simbología: se conserva al recargar")
    pag.locator(".simbologia summary").click()
    pag.select_option("#s-dep", "IDi")
    pag.click("#s-restablecer")
    pag.wait_for_timeout(300)
    blancos = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#ff00ff').length")
    comprobar(blancos == 0, "simbología: Restablecer vuelve al estilo por defecto")
    # Pareja de estilos: imagen y mapa claro
    pag.select_option("#s-fondo", "claro")
    pag.evaluate("""() => { const b = document.getElementById('s-borde'); b.value = '#123456'; b.dispatchEvent(new Event('input')); }""")
    pag.wait_for_timeout(200)
    trazos = set(pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].map(p => p.getAttribute('stroke'))"))
    comprobar("#123456" not in trazos, "simbología: el estilo «claro» no se aplica sobre la ortofoto")
    comprobar("No se ve ahora" in pag.locator("#s-aviso-fondo").inner_text(), "simbología: aviso de estilo no visible")
    pag.locator(".leaflet-control-layers").hover()
    pag.locator(".leaflet-control-layers-base label", has_text="OpenStreetMap").click()
    pag.wait_for_timeout(400)
    n_idi_c = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#123456').length")
    comprobar(n_idi_c == n_idi, f"simbología: con OpenStreetMap se aplica el estilo «claro» ({n_idi_c})")
    comprobar(pag.locator("#s-fondo").input_value() == "claro", "simbología: el panel sigue al mapa base")
    pag.click("#s-restablecer")
    pag.wait_for_timeout(300)
    gris = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#2c2c2c' && p.getAttribute('stroke-dasharray') && p.getAttribute('fill-opacity') === '0').length")
    comprobar(gris == n_idi, f"IDi por defecto sobre mapa claro: gris antracita discontinuo sin relleno ({gris})")
    pag.locator(".leaflet-control-layers").hover()
    pag.locator(".leaflet-control-layers-base label", has_text="Híbrido").click()
    pag.wait_for_timeout(400)
    n_idi_c = pag.evaluate("[...document.querySelectorAll('.leaflet-poligonos-pane path')].filter(p => p.getAttribute('stroke') === '#123456').length")
    comprobar(n_idi_c == 0, "simbología: al volver al híbrido se recupera el estilo «imagen»")
    pag.evaluate("localStorage.clear()")

    # Secciones plegables y orden
    orden = pag.eval_on_selector_all("#explorador-contenido > details.seccion", "ds => ds.map(d => d.id)")
    comprobar(orden == ["sec-filtros", "sec-leyenda", "zonas"], f"orden de secciones: Filtros → Leyenda → Zonas ({orden})")
    pag.click("#sec-filtros > summary")
    pag.wait_for_timeout(200)
    comprobar(not pag.locator("#f-dep").is_visible(), "la sección Filtros se pliega")
    pag.reload()
    pag.wait_for_function("document.querySelectorAll('.item').length > 0")
    comprobar(not pag.evaluate("[...document.querySelectorAll('details.seccion')].some(d => d.open)"), "al recargar, todas las secciones vuelven plegadas")
    pag.click("#sec-filtros > summary")
    pag.wait_for_timeout(200)
    comprobar(pag.locator("#f-dep").is_visible() and pag.locator("#buscar").is_visible(), "se despliega otra vez; Buscar siempre visible")

    # Compartir
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin="http://127.0.0.1:8765")
    pag.locator(".item").first.click()
    pag.wait_for_timeout(400)
    pag.click("#ficha-compartir")
    pag.wait_for_timeout(300)
    copiado = pag.evaluate("navigator.clipboard.readText()")
    idsel = pag.evaluate("location.hash").replace("#m=", "")
    comprobar(copiado.endswith("#m=" + idsel) and copiado.startswith("http"), f"«Copiar enlace» copia la URL de la ficha ({copiado})")
    comprobar("Enlace copiado" in pag.inner_text("#ficha-aviso"), "aviso de enlace copiado")
    pag.keyboard.press("Escape")

    # Título = inicio
    pag.select_option("#f-dep", "IDi")
    pag.fill("#buscar", "huelva")
    pag.wait_for_timeout(600)
    pag.locator(".item").first.click()
    pag.wait_for_timeout(700)
    zoom_mision = pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform")
    pag.click("#ir-inicio")
    pag.wait_for_timeout(900)
    comprobar(pag.locator(".item").count() == N and pag.input_value("#f-dep") == "" and pag.input_value("#buscar") == "",
              "el título vuelve al inicio: sin filtros ni búsqueda")
    comprobar(pag.locator("#ficha").is_hidden() and pag.evaluate("location.hash") == "", "el título cierra la ficha y limpia el enlace")
    zoom_inicio = pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform")
    pag.click("#ir-inicio")
    pag.wait_for_timeout(900)
    def matriz(m):
        return [float(x) for x in re.findall(r"-?[\d.e+]+", m)]
    m1, m2 = matriz(zoom_inicio), matriz(pag.evaluate("getComputedStyle(document.querySelector('.leaflet-proxy')).transform"))
    comprobar(zoom_inicio != zoom_mision and m1[0] == m2[0] and all(abs(a - b) < 2 for a, b in zip(m1, m2)),
              "el título recentra el mapa en Andalucía (siempre la misma vista)")
    caja_t = pag.locator(".titulo h1").bounding_box()
    centro = caja_t["x"] + caja_t["width"] / 2
    comprobar(abs(centro - 720) < 30 and caja_t["height"] >= 26, f"título centrado y más grande (centro {centro:.0f}px)")
    pag.screenshot(path=str(SALIDA / "10_cabecera.png"), clip={"x": 0, "y": 0, "width": 1440, "height": 80})

    # Ayuda
    pag.click("#btn-ayuda")
    pag.wait_for_timeout(300)
    comprobar(pag.evaluate("document.getElementById('ayuda').open"), "el botón Ayuda abre la ventana")
    enlaces = pag.eval_on_selector_all(".ay-manuales a", "as => as.map(a => a.getAttribute('href'))")
    comprobar(len(enlaces) == 2 and all((RAIZ / e).exists() for e in enlaces), f"enlaces a los 2 manuales públicos ({enlaces})")
    comprobar(not (RAIZ / "docs/Manual_administrador_Geoportal_RPAS_AMAYA.pdf").exists() and "administrador" not in pag.content().lower(),
              "el manual del administrador no se publica")
    pag.screenshot(path=str(SALIDA / "9_ayuda.png"))
    pag.keyboard.press("Escape")
    pag.wait_for_timeout(300)
    comprobar(not pag.evaluate("document.getElementById('ayuda').open"), "Esc cierra la ayuda")

    # Privacidad: ningún correo salvo el de contacto en el DOM
    html = pag.content()
    correos = set(re.findall(r"[\w.+-]+@[\w-]+\.[\w.]+", html))
    comprobar(correos <= {"jesus.chaves.posadillo@juntadeandalucia.es"}, f"correos en la página: {correos}")
    comprobar(not errs, f"consola sin errores: {errs}")

    # Enlace directo
    pag2 = ctx.new_page()
    pag2.goto(URL_HTTP + "#m=" + otro["id"])
    pag2.wait_for_function("!document.getElementById('ficha').hidden")
    comprobar(pag2.locator("#ficha-nombre").inner_text() == otro["nombre"], "el enlace #m=id abre su ficha")
    ctx.close()

    # --- Móvil
    ctx = nav.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.route(re.compile(r"(openstreetmap|ign\.es|drive\.google|googleusercontent)"), lambda r: r.abort())
    pag = ctx.new_page()
    errs = []
    errores_consola(pag, errs)
    pag.goto(URL_HTTP)
    pag.wait_for_function("document.querySelectorAll('.item').length > 0")
    pag.wait_for_timeout(400)
    pag.screenshot(path=str(SALIDA / "3_movil.png"))
    comprobar(pag.locator("a.boton-cabecera-nueva").is_visible() and pag.locator("#btn-ayuda").is_visible(),
              "móvil: botones «Registrar misión» y «Ayuda» visibles")
    alto_mapa = pag.locator(".mapa-zona").bounding_box()["height"]
    comprobar(alto_mapa <= 0.5 * 844, f"móvil: el mapa no ocupa más de media pantalla ({alto_mapa:.0f}px)")
    comprobar(pag.locator("#buscar").is_visible() or pag.evaluate("document.documentElement.scrollHeight > innerHeight"),
              "móvil: el panel queda debajo del mapa y se llega desplazando")
    pag.screenshot(path=str(SALIDA / "4_movil_filtros.png"), full_page=True)
    pag.locator(".item").nth(2).click()
    pag.wait_for_timeout(600)
    comprobar(not pag.locator("#ficha").is_hidden(), "móvil: ficha abierta")
    pag.screenshot(path=str(SALIDA / "5_movil_ficha.png"))
    comprobar(not errs, f"móvil: consola sin errores: {errs}")
    ancho = pag.evaluate("document.documentElement.scrollWidth")
    comprobar(ancho <= 390, f"móvil: sin desbordamiento horizontal ({ancho}px)")
    ctx.close()

    # --- file://
    ctx = nav.new_context(viewport={"width": 1280, "height": 800})
    ctx.route(re.compile(r"(openstreetmap|ign\.es|drive\.google|googleusercontent)"), lambda r: r.abort())
    pag = ctx.new_page()
    errs = []
    errores_consola(pag, errs)
    pag.goto((RAIZ / "index.html").as_uri())
    pag.wait_for_timeout(1200)
    comprobar(pag.locator(".item").count() == N, "file://: carga las misiones desde misiones.js")
    comprobar(not errs, f"file://: consola sin errores: {errs}")
    ctx.close()
    nav.close()

print("\nRESULTADO:", "APROBADO" if not fallos else f"{len(fallos)} fallos")
sys.exit(1 if fallos else 0)
