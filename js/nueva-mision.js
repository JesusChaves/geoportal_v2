/* Geoportal RPAS AMAYA · Asistente «Nueva misión».
 * Prepara el polígono (WKT) y el centroide y abre el Google Form ya relleno.
 * Nada sale del navegador: la foto y el KML se leen en local.
 */
(function () {
  'use strict';

  var G = window.GeoAsistente;

  // Enlace prellenado del Google Form: identificadores de las preguntas
  // COORDENADAS POLIGONO, LATITUD y LONGITUD (sacados con «Obtener enlace prellenado», 16-dic-2026).
  var FORM = {
    url: 'https://docs.google.com/forms/d/e/1FAIpQLSdErEQPH6MEC7uCRH6zqHSIUwDJ7714wCRv8M_OtHq7YSHhRA/viewform',
    wkt: 'entry.84395220', lat: 'entry.1744089872', lon: 'entry.2091485230'
  };

  var AMARILLO = '#ffd60a', OSCURO = '#0b0f14';
  var ANDALUCIA = [[35.9, -7.6], [38.8, -1.6]];

  function $(id) { return document.getElementById(id); }
  function numero(n, dec) {
    return n.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  // ------------------------------------------------------------------ mapa
  var mapa = L.map('mapa', { zoomControl: true, doubleClickZoom: false }).fitBounds(ANDALUCIA);
  var wmts = function (capa, formato) {
    return 'https://www.ign.es/wmts/' + capa + '?service=WMTS&request=GetTile&version=1.0.0&Format=' + formato +
      '&style=default&tilematrixset=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}';
  };
  var hibrido = L.layerGroup([
    L.tileLayer(wmts('pnoa-ma', 'image/jpeg') + '&layer=OI.OrthoimageCoverage', { maxZoom: 20, attribution: 'Ortofoto PNOA © <a href="https://www.ign.es">IGN</a>' }),
    L.tileLayer(wmts('ign-base', 'image/png') + '&layer=IGNBaseOrto', { maxZoom: 20, attribution: 'Rótulos © <a href="https://www.ign.es">IGN</a>' })
  ]).addTo(mapa);
  var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  L.control.layers({ 'Híbrido: ortofoto + nombres (IGN)': hibrido, 'OpenStreetMap': osm }, null, { position: 'topright' }).addTo(mapa);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(mapa);

  // Misiones ya registradas, en gris, como referencia (p. ej. para repetir una zona).
  if (window.MISIONES && window.MISIONES.features) {
    L.geoJSON(window.MISIONES, {
      style: { color: '#ffffff', weight: 1.5, dashArray: '4 4', opacity: 0.9, fillOpacity: 0.05, fillColor: '#ffffff' },
      interactive: true,
      onEachFeature: function (f, capa) { capa.bindTooltip(f.properties.nombre, { sticky: true, className: 'etiqueta' }); }
    }).addTo(mapa);
  }

  var capaResultado = L.layerGroup().addTo(mapa);
  var capaEdicion = L.layerGroup().addTo(mapa);

  // ---------------------------------------------------------------- estado
  var estado = { metodo: 'dibujar', vertices: [], foto: null, kml: [], resultado: null };

  function mostrarError(texto) { $('m-error').textContent = texto || ''; }

  // ------------------------------------------------------------- resultado
  function pintarResultado(anillo, centro) {
    capaResultado.clearLayers();
    var r = anillo && anillo.length >= 3 ? G.preparar(anillo, centro) : null;
    estado.resultado = r && r.ok ? r : null;
    if (anillo && anillo.length >= 2) {
      var ll = anillo.map(function (p) { return [p[1], p[0]]; });
      L.polygon(ll, { color: OSCURO, weight: 5, opacity: 0.6, fill: false, interactive: false }).addTo(capaResultado);
      L.polygon(ll, { color: AMARILLO, weight: 2.5, fillColor: AMARILLO, fillOpacity: 0.15, interactive: false }).addTo(capaResultado);
    }
    if (r && r.lat != null) {
      L.circleMarker([r.lat, r.lon], { radius: 7, color: OSCURO, weight: 2, fillColor: AMARILLO, fillOpacity: 1, interactive: false }).addTo(capaResultado);
    }
    $('r-vertices').textContent = r && r.vertices ? String(r.vertices) : (anillo ? String(G.abierto(anillo).length) : '—');
    $('r-area').textContent = r && r.areaHa != null ? numero(r.areaHa, r.areaHa < 10 ? 2 : 1) + ' ha' : '—';
    $('r-lat').textContent = r && r.lat != null ? r.lat.toFixed(6) : '—';
    $('r-lon').textContent = r && r.lon != null ? r.lon.toFixed(6) : '—';
    $('r-wkt').value = r && r.wkt ? r.wkt : '';
    var avisos = [];
    if (r) {
      r.errores.forEach(function (t) { avisos.push(['error', t]); });
      r.avisos.forEach(function (t) { avisos.push(['aviso', t]); });
    } else if (anillo && anillo.length) {
      avisos.push(['aviso', 'Faltan vértices: el polígono necesita al menos 3.']);
    }
    $('r-avisos').replaceChildren.apply($('r-avisos'), avisos.map(function (a) {
      var li = document.createElement('li');
      li.className = a[0];
      li.textContent = a[1];
      return li;
    }));
    var ir = $('ir-form');
    if (estado.resultado) {
      ir.href = G.urlForm(FORM, estado.resultado);
      ir.removeAttribute('aria-disabled');
      $('copiar').disabled = false;
    } else {
      ir.removeAttribute('href');
      ir.setAttribute('aria-disabled', 'true');
      $('copiar').disabled = true;
    }
  }

  function encuadrar(anillo) {
    if (!anillo || !anillo.length) return;
    mapa.fitBounds(L.latLngBounds(anillo.map(function (p) { return [p[1], p[0]]; })), { padding: [60, 60], maxZoom: 18 });
  }

  // ---------------------------------------------------------------- dibujar
  var iconoVertice = L.divIcon({ className: 'vertice', iconSize: [14, 14] });

  function pintarDibujo() {
    capaEdicion.clearLayers();
    if (estado.metodo !== 'dibujar') return;
    estado.vertices.forEach(function (p, i) {
      var m = L.marker([p[1], p[0]], { icon: iconoVertice, draggable: true, keyboard: false, title: 'Vértice ' + (i + 1) });
      m.on('drag', function (e) {
        var ll = e.target.getLatLng();
        estado.vertices[i] = [ll.lng, ll.lat];
        pintarResultado(estado.vertices);
      });
      m.addTo(capaEdicion);
    });
    $('d-cuenta').textContent = estado.vertices.length + (estado.vertices.length === 1 ? ' vértice' : ' vértices');
    pintarResultado(estado.vertices.length ? estado.vertices : null);
  }

  mapa.on('click', function (e) {
    if (estado.metodo !== 'dibujar') return;
    estado.vertices.push([e.latlng.lng, e.latlng.lat]);
    pintarDibujo();
  });
  $('d-deshacer').addEventListener('click', function () { estado.vertices.pop(); pintarDibujo(); });
  $('d-borrar').addEventListener('click', function () { estado.vertices = []; pintarDibujo(); });

  // ------------------------------------------------------------------- foto
  function pintarFoto() {
    var f = estado.foto;
    if (!f) { pintarResultado(null); return; }
    var radio = Number($('f-radio').value);
    if (!(radio >= 5 && radio <= 5000)) {
      mostrarError('El radio debe estar entre 5 y 5000 metros.');
      pintarResultado(null);
      return;
    }
    mostrarError('');
    var anillo = G.circulo(f.lon, f.lat, radio);
    pintarResultado(anillo, [f.lon, f.lat]);
    return anillo;
  }

  $('f-foto').addEventListener('change', function () {
    var archivo = this.files && this.files[0];
    estado.foto = null;
    $('f-previa').hidden = true;
    mostrarError('');
    if (!archivo) { pintarResultado(null); return; }
    archivo.arrayBuffer().then(function (buffer) {
      var gps = G.leerGpsFoto(buffer);
      if (!gps) {
        mostrarError('La foto no tiene posición GPS. Usa otra foto del dron o dibuja el polígono.');
        pintarResultado(null);
        return;
      }
      estado.foto = gps;
      var url = URL.createObjectURL(archivo);
      $('f-img').onload = function () { URL.revokeObjectURL(url); };
      $('f-img').src = url;
      $('f-info').textContent = archivo.name + ' · ' + gps.lat.toFixed(6) + ', ' + gps.lon.toFixed(6) +
        (gps.fecha ? ' · ' + gps.fecha.split('-').reverse().join('/') : '');
      $('f-previa').hidden = false;
      encuadrar(pintarFoto());
    }).catch(function () {
      mostrarError('No se ha podido leer la foto.');
      pintarResultado(null);
    });
  });
  $('f-radio').addEventListener('input', function () { if (estado.foto) pintarFoto(); });
  $('f-radio').addEventListener('change', function () { if (estado.foto) encuadrar(pintarFoto()); });

  // -------------------------------------------------------------------- KML
  function pintarKml() {
    var i = Number($('k-poligono').value) || 0, p = estado.kml[i];
    if (!p) { pintarResultado(null); return; }
    pintarResultado(p.anillo);
    encuadrar(p.anillo);
  }

  $('k-archivo').addEventListener('change', function () {
    var archivo = this.files && this.files[0];
    estado.kml = [];
    $('k-eleccion').hidden = true;
    mostrarError('');
    if (!archivo) { pintarResultado(null); return; }
    var lectura = /\.kmz$/i.test(archivo.name)
      ? archivo.arrayBuffer().then(G.leerKmz)
      : archivo.text();
    lectura.then(function (texto) {
      var pols = G.leerKml(texto);
      if (!pols.length) {
        mostrarError('El archivo no contiene ningún polígono.');
        pintarResultado(null);
        return;
      }
      estado.kml = pols;
      var sel = $('k-poligono');
      sel.replaceChildren.apply(sel, pols.map(function (p, i) {
        var o = document.createElement('option');
        o.value = String(i);
        o.textContent = p.nombre + ' · ' + numero(G.areaM2(p.anillo) / 10000, 2) + ' ha';
        return o;
      }));
      $('k-eleccion').hidden = pols.length < 2;
      pintarKml();
    }).catch(function (e) {
      mostrarError(e && e.message ? e.message : 'No se ha podido leer el archivo.');
      pintarResultado(null);
    });
  });
  $('k-poligono').addEventListener('change', pintarKml);

  // ---------------------------------------------------------------- método
  var TITULOS = { dibujar: 'Dibuja el polígono', foto: 'Elige la foto y el radio', kml: 'Elige el archivo' };

  function cambiarMetodo(m) {
    estado.metodo = m;
    $('paso2-titulo').textContent = TITULOS[m];
    Array.prototype.forEach.call(document.querySelectorAll('.panel-metodo'), function (p) {
      p.hidden = p.dataset.metodo !== m;
    });
    $('mapa').classList.toggle('modo-dibujo', m === 'dibujar');
    mostrarError('');
    capaEdicion.clearLayers();
    if (m === 'dibujar') pintarDibujo();
    else if (m === 'foto') pintarFoto();
    else pintarKml();
  }
  Array.prototype.forEach.call(document.querySelectorAll('input[name=metodo]'), function (r) {
    r.addEventListener('change', function () { if (r.checked) cambiarMetodo(r.value); });
  });

  // ------------------------------------------------------------ ir a un lugar
  // Municipios (data/referencia/municipios.js, IGN) y misiones ya registradas. Sin servicios externos.
  function normal(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  var lugares = [];
  (window.MUNICIPIOS || []).forEach(function (m) {
    lugares.push({ etiqueta: m[0] + ' (' + m[1] + ')', clave: normal(m[0]), extra: normal(m[1]), caja: m[2], anillos: m[3] });
  });
  if (window.MISIONES && window.MISIONES.features) {
    window.MISIONES.features.forEach(function (f) {
      var p = f.properties, b = L.geoJSON(f).getBounds();
      lugares.push({ etiqueta: 'Misión · ' + p.nombre, clave: normal(p.nombre), extra: normal(p.localidad),
        caja: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], anillos: null });
    });
  }
  $('lugares').replaceChildren.apply($('lugares'), lugares.map(function (l) {
    var o = document.createElement('option');
    o.value = l.etiqueta;
    return o;
  }));
  var capaLugar = L.layerGroup().addTo(mapa);

  /** Mejor coincidencia: etiqueta exacta, nombre exacto, empieza por, contiene (también en provincia o localidad). */
  function buscarLugar(texto) {
    var q = normal(texto);
    if (!q) return null;
    var exacta = lugares.filter(function (l) { return normal(l.etiqueta) === q || l.clave === q; });
    if (exacta.length) return exacta[0];
    var empieza = lugares.filter(function (l) { return l.clave.indexOf(q) === 0; });
    if (empieza.length) return empieza.sort(function (a, b) { return a.clave.length - b.clave.length; })[0];
    var contiene = lugares.filter(function (l) { return l.clave.indexOf(q) >= 0 || l.extra.indexOf(q) >= 0; });
    return contiene.length ? contiene[0] : null;
  }

  function irALugar(l) {
    capaLugar.clearLayers();
    var caja = L.latLngBounds([l.caja[1], l.caja[0]], [l.caja[3], l.caja[2]]);
    if (l.anillos) {
      l.anillos.forEach(function (a) {
        L.polygon(a.map(function (p) { return [p[1], p[0]]; }), {
          color: '#0b0f14', weight: 2, dashArray: '6 6', fill: false, interactive: false
        }).addTo(capaLugar);
      });
    }
    mapa.fitBounds(caja, { padding: [30, 30], maxZoom: 17 });
    $('lugar-msg').textContent = l.etiqueta + (l.anillos ? ': término municipal marcado en discontinuo.' : '.');
  }

  $('lugar-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var l = buscarLugar($('lugar').value);
    if (l) irALugar(l);
    else $('lugar-msg').textContent = 'No encuentro «' + $('lugar').value.trim() + '». Prueba con el nombre de un municipio de Andalucía.';
  });
  // Al elegir una sugerencia de la lista, ir directamente.
  $('lugar').addEventListener('input', function (ev) {
    if (ev.inputType === 'insertReplacementText' || ev.inputType === undefined) {
      var v = normal($('lugar').value);
      var l = lugares.filter(function (x) { return normal(x.etiqueta) === v; })[0];
      if (l) irALugar(l);
    }
  });

  // ------------------------------------------------------------------ botones
  $('ir-form').addEventListener('click', function (e) {
    if (!estado.resultado) e.preventDefault();
  });
  $('copiar').addEventListener('click', function () {
    if (!estado.resultado) return;
    var boton = this, texto = estado.resultado.wkt;
    function hecho() { boton.textContent = 'Copiado'; setTimeout(function () { boton.textContent = 'Copiar polígono'; }, 1500); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(hecho, function () { $('r-wkt').select(); });
    } else {
      $('r-wkt').select();
    }
  });

  cambiarMetodo('dibujar');
})();
