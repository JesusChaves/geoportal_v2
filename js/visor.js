/* Geoportal RPAs AMAYA · visor de misiones
 *
 * Datos: primero data/misiones.geojson (lo regenera la Action «Actualizar
 * misiones»); si no se puede leer (p. ej. al abrir index.html con file://),
 * se usa window.MISIONES de data/misiones.js.
 * Todo el texto que viene de los datos se inserta con textContent.
 */
(function () {
  'use strict';

  var ANDALUCIA = [[35.9, -7.6], [38.8, -1.6]];
  // Colores suaves por departamento; el amarillo se reserva para lo filtrado y lo seleccionado.
  var COLORES = ['#8ec9de', '#eba383', '#bba6e6', '#e8a9c9', '#cbb593', '#d7d7d7', '#9fd3b8'];
  var COLORES_FIJOS = { IDi: '#8ec9de', UGC: '#eba383' };
  var TRAZOS = ['', '7 5', '2 5', '10 4 2 4'];
  var AMARILLO = '#ffd60a';
  var SIN_DEP = 'Sin departamento';

  var $ = function (id) { return document.getElementById(id); };
  var estado = { datos: null, filtradas: [], seleccion: null, porId: {} };

  // ------------------------------------------------------------------ mapa
  var mapa = L.map('mapa', { zoomControl: true, preferCanvas: false }).fitBounds(ANDALUCIA);
  var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  var ignBase = L.tileLayer('https://www.ign.es/wmts/ign-base?service=WMTS&request=GetTile&version=1.0.0' +
    '&Format=image/png&layer=IGNBaseTodo&style=default&tilematrixset=GoogleMapsCompatible' +
    '&TileMatrix={z}&TileRow={y}&TileCol={x}', {
    maxZoom: 20, attribution: 'Mapa base © <a href="https://www.ign.es">IGN</a>'
  });
  var pnoa = L.tileLayer('https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0' +
    '&Format=image/jpeg&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible' +
    '&TileMatrix={z}&TileRow={y}&TileCol={x}', {
    maxZoom: 20, attribution: 'Ortofoto PNOA © <a href="https://www.ign.es">IGN</a>'
  });
  var hibrido = L.layerGroup([
    L.tileLayer('https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0' +
      '&Format=image/jpeg&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible' +
      '&TileMatrix={z}&TileRow={y}&TileCol={x}', { maxZoom: 20, attribution: 'Ortofoto PNOA © <a href="https://www.ign.es">IGN</a>' }),
    L.tileLayer('https://www.ign.es/wmts/ign-base?service=WMTS&request=GetTile&version=1.0.0' +
      '&Format=image/png&layer=IGNBaseOrto&style=default&tilematrixset=GoogleMapsCompatible' +
      '&TileMatrix={z}&TileRow={y}&TileCol={x}', { maxZoom: 20, attribution: 'Rótulos © <a href="https://www.ign.es">IGN</a>' })
  ]);
  hibrido.addTo(mapa);
  L.control.layers({
    'OpenStreetMap': osm, 'Mapa base IGN': ignBase, 'Ortofoto PNOA (IGN)': pnoa, 'Híbrido: ortofoto + nombres (IGN)': hibrido
  }, null,
    { position: 'topright' }).addTo(mapa);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(mapa);

  mapa.createPane('poligonos').style.zIndex = 410;
  mapa.createPane('resalte').style.zIndex = 420;
  mapa.createPane('centroides').style.zIndex = 630;
  mapa.createPane('centroideSel').style.zIndex = 640;

  var capaPoligonos = L.layerGroup().addTo(mapa);
  var capaCentroides = L.layerGroup().addTo(mapa);
  var capaSeleccion = L.layerGroup().addTo(mapa);

  // ------------------------------------------------------------- utilidades
  function normalizar(t) {
    return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  function fechaCorta(iso) {
    if (!iso) return '';
    var p = iso.slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
  }
  function fechaHora(iso) {
    if (!iso) return '';
    return fechaCorta(iso) + (iso.length > 15 ? ' ' + iso.slice(11, 16) : '');
  }
  function numero(n, dec) {
    return n == null ? '' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: dec == null ? 2 : dec });
  }
  function dep(p) { return p.departamento || SIN_DEP; }
  var coloresDep = {};
  function colorDep(nombre) {
    if (!coloresDep[nombre]) {
      var usados = Object.keys(coloresDep).length;
      coloresDep[nombre] = COLORES_FIJOS[nombre] || COLORES[(usados + 2) % COLORES.length];
    }
    return coloresDep[nombre];
  }
  function el(etiqueta, clase, texto) {
    var e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    if (texto != null) e.textContent = texto;
    return e;
  }
  function esUrlSegura(u) { return /^https:\/\//i.test(u || ''); }

  // ----------------------------------------------------------------- datos
  function cargar() {
    var local = window.MISIONES;
    if (local && local.features) iniciar(local, 'local');
    if (!/^https?:$/.test(location.protocol) || !window.fetch) {
      if (!local) mostrarError('No se han encontrado los datos (data/misiones.js).');
      return;
    }
    fetch('data/misiones.geojson', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (remoto) {
        if (!remoto || !remoto.features) throw new Error('formato');
        var huellaLocal = local && local.metadata && local.metadata.huella;
        if (!estado.datos || remoto.metadata.huella !== huellaLocal) iniciar(remoto, 'remoto');
        else pintarEstado('remoto');
      })
      .catch(function () {
        if (!estado.datos) mostrarError('No se han podido cargar las misiones.');
      });
  }

  function mostrarError(texto) {
    var e = $('estado');
    e.textContent = texto;
    e.classList.add('error');
    $('lista').replaceChildren(el('li', 'vacio', texto));
  }

  function iniciar(datos, origen) {
    var idSel = estado.seleccion;
    estado.datos = datos;
    estado.porId = {};
    coloresDep = {};
    datos.features.slice().sort(function (a, b) {
      return a.properties.fecha < b.properties.fecha ? 1 : -1;
    }).forEach(function (f) { colorDep(dep(f.properties)); });
    datos.features.forEach(function (f) {
      var p = f.properties;
      p._busqueda = normalizar([p.nombre, p.localidad, p.municipio, p.provincia, p.descripcion, p.taxon, p.piloto, p.tipo_vuelo, p.dron].join(' '));
      estado.porId[p.id] = { f: f };
    });
    pintarLeyenda();
    pintarEstado(origen);
    aplicarFiltros(!idSel);
    var deHash = (location.hash.match(/^#m=([\w.-]+)$/) || [])[1];
    var objetivo = idSel || deHash;
    if (objetivo && estado.porId[objetivo]) seleccionar(objetivo, { centrar: !idSel, enfocar: false });
  }

  function pintarEstado(origen) {
    var m = estado.datos.metadata || {};
    var n = estado.datos.features.length;
    $('estado').textContent = n + ' misiones · actualizado ' + fechaHora(m.actualizado) +
      (origen === 'local' && /^https?:$/.test(location.protocol) ? ' · datos locales' : '');
    $('estado').classList.remove('error');
    $('pie-actualizado').textContent = 'Datos actualizados: ' + fechaHora(m.actualizado);
    var contacto = $('pie-contacto');
    if (m.contacto) {
      contacto.textContent = m.contacto;
      contacto.href = 'mailto:' + m.contacto;
    }
  }

  // ---------------------------------------------------------------- filtros
  // Jerarquía: Departamento > Fecha > Tipo de vuelo > Piloto > Localidad.
  // Cada desplegable solo ofrece los valores de las misiones que cumplen la
  // búsqueda y los filtros de nivel superior.
  var NIVELES = ['f-dep', 'fecha', 'f-tipo', 'f-piloto', 'f-localidad'];
  var SELECTS = NIVELES.filter(function (n) { return n !== 'fecha'; });

  function valorCampo(p, campo) { return campo === 'departamento' ? dep(p) : p[campo]; }

  function pasaBusqueda(p) {
    var texto = normalizar($('buscar').value.trim());
    return !texto || texto.split(/\s+/).every(function (t) { return p._busqueda.indexOf(t) >= 0; });
  }

  function pasaNivel(p, nivel) {
    if (nivel === 'fecha') {
      var desde = $('f-desde').value, hasta = $('f-hasta').value;
      return !(desde && p.fecha < desde) && !(hasta && p.fecha > hasta);
    }
    var sel = $(nivel);
    return !sel.value || valorCampo(p, sel.dataset.campo) === sel.value;
  }

  function hayFiltros() {
    return !!($('buscar').value.trim() || $('f-desde').value || $('f-hasta').value ||
      SELECTS.some(function (id) { return $(id).value; }));
  }

  /** Misiones que cumplen la búsqueda y los niveles anteriores a «hasta» (todos si se omite). */
  function cumplen(hasta) {
    var limite = hasta == null ? NIVELES.length : NIVELES.indexOf(hasta);
    return estado.datos.features.filter(function (f) {
      var p = f.properties;
      if (!pasaBusqueda(p)) return false;
      for (var i = 0; i < limite; i++) if (!pasaNivel(p, NIVELES[i])) return false;
      return true;
    });
  }

  /** Recalcula las opciones de cada nivel en orden. Si el valor elegido ya no
   *  existe con los filtros superiores, vuelve a «Todos». */
  function rellenarSelects() {
    NIVELES.forEach(function (nivel) {
      var base = cumplen(nivel);
      if (nivel === 'fecha') {
        var fechas = base.map(function (f) { return f.properties.fecha; }).sort();
        ['f-desde', 'f-hasta'].forEach(function (id) {
          $(id).min = fechas[0] || '';
          $(id).max = fechas[fechas.length - 1] || '';
        });
        return;
      }
      var sel = $(nivel), campo = sel.dataset.campo, previo = sel.value, cuenta = {};
      base.forEach(function (f) {
        var v = valorCampo(f.properties, campo);
        if (v) cuenta[v] = (cuenta[v] || 0) + 1;
      });
      var opciones = [el('option', null, 'Todos (' + base.length + ')')];
      opciones[0].value = '';
      Object.keys(cuenta).sort(function (a, b) { return a.localeCompare(b, 'es'); }).forEach(function (v) {
        var o = el('option', null, v + ' (' + cuenta[v] + ')');
        o.value = v;
        opciones.push(o);
      });
      sel.replaceChildren.apply(sel, opciones);
      sel.value = cuenta[previo] ? previo : '';
    });
  }

  // encuadrar: true al cargar y al cambiar un filtro; ajusta el mapa a las misiones visibles.
  function aplicarFiltros(encuadrar) {
    rellenarSelects();
    var fs = cumplen();
    fs.sort(function (a, b) {
      return a.properties.fecha === b.properties.fecha
        ? a.properties.nombre.localeCompare(b.properties.nombre, 'es')
        : (a.properties.fecha < b.properties.fecha ? 1 : -1);
    });
    estado.filtradas = fs;
    pintarCapas();
    pintarLista();
    $('contador').textContent = fs.length;
    $('contador-mini').textContent = fs.length + ' de ' + estado.datos.features.length;
    if (estado.seleccion && !fs.some(function (f) { return f.properties.id === estado.seleccion; })) cerrarFicha(false);
    if (encuadrar && fs.length) encuadrarVisibles();
  }

  function encuadrarVisibles() {
    var b = L.latLngBounds([]);
    estado.filtradas.forEach(function (f) {
      b.extend(L.geoJSON(f).getBounds());
      b.extend([f.properties.centroide[1], f.properties.centroide[0]]);
    });
    if (b.isValid()) mapa.fitBounds(b, { padding: [40, 40], maxZoom: 15 });
  }

  // ------------------------------------------------------------------ capas
  // Doble trazo: un contorno oscuro debajo y el color encima. Así el borde se
  // distingue tanto sobre ortofoto (campos verdes, agua) como sobre mapa claro.
  var OSCURO = '#0b0f14';
  function trazoDep(nombre) {
    return TRAZOS[Object.keys(coloresDep).sort().indexOf(nombre) % TRAZOS.length] || null;
  }
  function estiloCasco(atenuado) {
    return { pane: 'poligonos', color: OSCURO, weight: 4.5, opacity: atenuado ? 0.35 : 0.6, fill: false, interactive: false };
  }
  // Borde: color del departamento (amarillo si hay filtros activos) con trazo propio por departamento.
  // Relleno: color del departamento muy transparente, para no tapar la ortofoto.
  function estiloPoligono(p, atenuado) {
    var c = colorDep(dep(p)), filtrado = hayFiltros();
    return {
      pane: 'poligonos', color: filtrado ? AMARILLO : c, weight: filtrado ? 2.6 : 2.2, dashArray: trazoDep(dep(p)),
      opacity: atenuado ? 0.6 : 1, fillColor: c, fillOpacity: atenuado ? 0.05 : 0.14
    };
  }

  function pintarCapas() {
    capaPoligonos.clearLayers();
    capaCentroides.clearLayers();
    var haySel = !!estado.seleccion;
    estado.filtradas.forEach(function (f) {
      var p = f.properties, c = colorDep(dep(p)), atenuado = haySel && p.id !== estado.seleccion;
      L.geoJSON(f, { style: function () { return estiloCasco(atenuado); }, interactive: false }).addTo(capaPoligonos);
      var poli = L.geoJSON(f, { style: function () { return estiloPoligono(p, atenuado); } });
      poli.on('click', function () { seleccionar(p.id, { centrar: false }); });
      poli.bindTooltip(p.nombre, { sticky: true, className: 'etiqueta', direction: 'top' });
      poli.addTo(capaPoligonos);
      var latlng = [p.centroide[1], p.centroide[0]];
      var punto = L.circleMarker(latlng, {
        pane: 'centroides', radius: 6.5, color: hayFiltros() ? AMARILLO : OSCURO, weight: hayFiltros() ? 2.5 : 1.6,
        fillColor: c, fillOpacity: atenuado ? 0.5 : 1
      });
      punto.on('click', function () { seleccionar(p.id, { centrar: false }); });
      punto.bindTooltip(p.nombre + ' · ' + fechaCorta(p.fecha), { className: 'etiqueta', direction: 'top', offset: [0, -6] });
      punto.addTo(capaCentroides);
      estado.porId[p.id].poli = poli;
      estado.porId[p.id].punto = punto;
    });
    pintarSeleccion();
  }

  function pintarSeleccion() {
    capaSeleccion.clearLayers();
    var e = estado.porId[estado.seleccion];
    if (!e) return;
    var p = e.f.properties, latlng = [p.centroide[1], p.centroide[0]];
    // Selección: borde amarillo grueso sobre contorno oscuro, relleno amarillo suave y anillo en el centroide.
    L.geoJSON(e.f, { style: { pane: 'resalte', color: OSCURO, weight: 8, opacity: 0.75, fill: false }, interactive: false }).addTo(capaSeleccion);
    L.geoJSON(e.f, { style: { pane: 'resalte', color: AMARILLO, weight: 3.5, opacity: 1, fillColor: AMARILLO, fillOpacity: 0.22 }, interactive: false }).addTo(capaSeleccion);
    L.circleMarker(latlng, { pane: 'centroideSel', radius: 17, color: OSCURO, weight: 5, opacity: 0.75, fill: false, interactive: false }).addTo(capaSeleccion);
    L.circleMarker(latlng, { pane: 'centroideSel', radius: 17, color: AMARILLO, weight: 2.5, fill: false, className: 'anillo', interactive: false }).addTo(capaSeleccion);
    L.circleMarker(latlng, { pane: 'centroideSel', radius: 8, color: OSCURO, weight: 2.5, fillColor: AMARILLO, fillOpacity: 1, interactive: false }).addTo(capaSeleccion);
  }

  // ----------------------------------------------------------------- leyenda
  function pintarLeyenda() {
    var cuenta = {};
    estado.datos.features.forEach(function (f) { var d = dep(f.properties); cuenta[d] = (cuenta[d] || 0) + 1; });
    var items = Object.keys(cuenta).sort(function (a, b) { return a.localeCompare(b, 'es'); }).map(function (d) {
      var li = el('li', 'leyenda-item'), m = el('span', 'muestra');
      m.style.borderColor = colorDep(d);
      m.style.borderStyle = ['solid', 'dashed', 'dotted', 'double'][TRAZOS.indexOf(trazoDep(d) || '')] || 'solid';
      m.style.background = colorDep(d) + '40';
      li.append(m, el('span', null, d), el('span', 'num', String(cuenta[d])));
      return li;
    });
    var am = el('li', 'leyenda-item'), ma = el('span', 'muestra');
    ma.style.borderColor = AMARILLO;
    ma.style.background = AMARILLO + '40';
    am.append(ma, el('span', null, 'Filtrada o seleccionada'), el('span', 'num', ''));
    items.push(am);
    $('leyenda').replaceChildren.apply($('leyenda'), items);
  }

  // ------------------------------------------------------------------ lista
  function pintarLista() {
    var lista = $('lista');
    if (!estado.filtradas.length) {
      lista.replaceChildren(el('li', 'vacio', 'Ninguna misión cumple los filtros.'));
      return;
    }
    var items = estado.filtradas.map(function (f) {
      var p = f.properties, b = el('button', 'item');
      b.type = 'button';
      b.dataset.id = p.id;
      b.style.setProperty('--color', colorDep(dep(p)));
      if (p.id === estado.seleccion) b.setAttribute('aria-current', 'true');
      var meta = el('span', 'item-meta');
      meta.append(el('span', 'fecha', fechaCorta(p.fecha)), document.createTextNode(p.localidad ? ' · ' + p.localidad : ''));
      b.append(el('span', 'item-nombre', p.nombre), meta);
      b.addEventListener('click', function () {
        seleccionar(p.id, { centrar: true, enfocar: true });
        $('explorador').classList.remove('abierto');
        $('btn-explorador').setAttribute('aria-expanded', 'false');
      });
      var li = el('li');
      li.append(b);
      return li;
    });
    lista.replaceChildren.apply(lista, items);
  }

  // ------------------------------------------------------------------ ficha
  function seleccionar(id, opciones) {
    var e = estado.porId[id];
    if (!e) return;
    opciones = opciones || {};
    estado.seleccion = id;
    if (history.replaceState) history.replaceState(null, '', '#m=' + id);
    pintarFicha(e.f.properties);
    document.querySelector('.cuerpo').classList.add('con-ficha');
    $('ficha').hidden = false;
    pintarCapas();
    document.querySelectorAll('.item').forEach(function (b) {
      if (b.dataset.id === id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    setTimeout(function () {
      mapa.invalidateSize();
      if (opciones.centrar) centrar(id);
    }, 0);
    if (opciones.enfocar) $('ficha-nombre').focus();
  }

  function centrar(id) {
    var e = estado.porId[id];
    if (!e) return;
    var b = L.geoJSON(e.f).getBounds();
    var abajo = window.matchMedia('(max-width: 860px)').matches ? Math.round(window.innerHeight * 0.45) : 30;
    mapa.fitBounds(b, { paddingTopLeft: [30, 30], paddingBottomRight: [30, abajo], maxZoom: 17 });
  }

  function cerrarFicha(devolverFoco) {
    var id = estado.seleccion;
    estado.seleccion = null;
    $('ficha').hidden = true;
    document.querySelector('.cuerpo').classList.remove('con-ficha');
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    pintarCapas();
    document.querySelectorAll('.item[aria-current]').forEach(function (b) { b.removeAttribute('aria-current'); });
    setTimeout(function () { mapa.invalidateSize(); }, 0);
    if (devolverFoco) {
      var item = document.querySelector('.item[data-id="' + id + '"]');
      if (item) item.focus();
    }
  }

  function filaDato(dl, etiqueta, valor, mono) {
    if (valor == null || valor === '') return;
    var dd = el('dd', mono ? 'mono' : null, String(valor));
    dl.append(el('dt', null, etiqueta), dd);
  }

  function textoAltura(p) {
    if (p.altura_m != null) return numero(p.altura_m, 0) + ' m';
    if (p.altura_min_m != null) return (p.altura_nota ? p.altura_nota + ' · ' : '') + numero(p.altura_min_m, 0) + '–' + numero(p.altura_max_m, 0) + ' m';
    return p.altura_nota || '';
  }

  function pintarFicha(p) {
    var d = dep(p), m = el('span', 'muestra');
    m.style.borderColor = colorDep(d);
    m.style.background = colorDep(d) + '33';
    $('ficha-dep').replaceChildren(m, document.createTextNode(d));
    $('ficha-nombre').textContent = p.nombre;
    $('ficha-fecha').textContent = fechaCorta(p.fecha);
    $('ficha-desc').textContent = p.descripcion || '';

    var fig = $('ficha-figura'), img = $('ficha-img');
    fig.hidden = true;
    img.onload = function () { fig.hidden = false; };
    img.onerror = function () { fig.hidden = true; };
    img.alt = 'Captura del ortomosaico de ' + p.nombre;
    if (esUrlSegura(p.miniatura_url)) img.src = p.miniatura_url; else img.removeAttribute('src');

    var dl = $('ficha-datos');
    dl.replaceChildren();
    filaDato(dl, 'Localidad', p.localidad);
    filaDato(dl, 'Municipio', p.municipio ? p.municipio + (p.provincia ? ' (' + p.provincia + ')' : '') : null);
    filaDato(dl, 'Taxón', p.taxon);
    filaDato(dl, 'Tipo de vuelo', p.tipo_vuelo);
    filaDato(dl, 'Piloto', p.piloto);
    filaDato(dl, 'Operador', p.operador);
    filaDato(dl, 'Dron', p.dron);
    filaDato(dl, 'Sensor', p.sensor);
    filaDato(dl, 'Altura de vuelo', textoAltura(p));
    filaDato(dl, 'GSD', p.gsd_cm_px != null ? numero(p.gsd_cm_px) + ' cm/px' : null, true);
    filaDato(dl, 'Nº de imágenes', p.n_imagenes != null ? numero(p.n_imagenes, 0) : null, true);
    filaDato(dl, 'Superficie', p.area_ha != null ? numero(p.area_ha) + ' ha' : null, true);
    filaDato(dl, 'Centroide', numero(p.centroide[1], 6) + ', ' + numero(p.centroide[0], 6), true);
    filaDato(dl, 'Registrado', fechaHora(p.registrado), true);

    var drive = $('ficha-drive');
    drive.hidden = !esUrlSegura(p.imagen_url);
    if (!drive.hidden) drive.href = p.imagen_url;

    var contacto = (estado.datos.metadata || {}).contacto, sol = $('ficha-solicitar');
    sol.hidden = !contacto;
    if (contacto) {
      sol.href = 'mailto:' + contacto +
        '?subject=' + encodeURIComponent('Solicitud de entregables: ' + p.nombre) +
        '&body=' + encodeURIComponent('Hola,\n\nSolicito los entregables de la misión ' + p.nombre +
          ' (' + fechaCorta(p.fecha) + (p.localidad ? ', ' + p.localidad : '') + ').\n\nGracias.');
    }
    $('ficha').scrollTop = 0;
  }

  // ---------------------------------------------------------------- eventos
  var temporizador;
  $('buscar').addEventListener('input', function () {
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { aplicarFiltros(true); }, 300);
  });
  ['f-desde', 'f-hasta'].concat(SELECTS).forEach(function (id) {
    $(id).addEventListener('change', function () { aplicarFiltros(true); });
  });
  $('limpiar').addEventListener('click', function () {
    $('buscar').value = '';
    ['f-desde', 'f-hasta'].concat(SELECTS).forEach(function (id) { $(id).value = ''; });
    aplicarFiltros(true);
  });
  $('cerrar-ficha').addEventListener('click', function () { cerrarFicha(true); });
  $('ficha-zoom').addEventListener('click', function () { centrar(estado.seleccion); });
  $('btn-explorador').addEventListener('click', function () {
    var abierto = $('explorador').classList.toggle('abierto');
    this.setAttribute('aria-expanded', abierto ? 'true' : 'false');
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && estado.seleccion) cerrarFicha(true);
  });
  window.addEventListener('resize', function () { mapa.invalidateSize(); });

  cargar();
})();
