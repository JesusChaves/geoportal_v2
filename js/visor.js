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
  var AMARILLO = '#ffd60a';
  var SIN_DEP = 'Sin departamento';

  var $ = function (id) { return document.getElementById(id); };
  var estado = { datos: null, filtradas: [], seleccion: null, porId: {}, zonas: {}, zona: null };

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
  // Grupo de fondo: la simbología de cada departamento tiene dos versiones,
  // una para fondos de imagen (ortofoto, híbrido) y otra para mapas claros.
  var FONDOS = { imagen: 'Imagen (ortofoto, híbrido)', claro: 'Mapa claro (OSM, IGN)' };
  var fondoActivo = 'imagen';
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
    if (!vistaLeida) { vistaLeida = true; leerVista(); }
    indexarZonas();
    if (estado.zona && !estado.zonas[estado.zona]) estado.zona = null;
    pintarLeyenda();
    rellenarPanelSimb();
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

  function pasaZona(p) {
    if (estado.zona) return p.zona_id === estado.zona;
    return !$('f-recurrentes').checked || !!p.zona_id;
  }

  // ------------------------------------------------------ vista en la URL
  // Los filtros viajan en la dirección (?q=zostera&desde=2023-01-01…) para
  // poder compartir una vista filtrada. La misión abierta sigue en #m=id.
  var PARAMS = { q: 'buscar', dep: 'f-dep', desde: 'f-desde', hasta: 'f-hasta', tipo: 'f-tipo',
    piloto: 'f-piloto', loc: 'f-localidad' };
  var vistaLeida = false;

  function leerVista() {
    var u;
    try { u = new URLSearchParams(location.search); } catch (e) { return; }
    Object.keys(PARAMS).forEach(function (k) {
      var v = (u.get(k) || '').trim(), campo = $(PARAMS[k]);
      if (!v) return;
      if (/^(desde|hasta)$/.test(k) && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
      if (campo.tagName === 'SELECT') {
        // Opción provisional: rellenarSelects la conserva si existe en los datos.
        var o = el('option', null, v);
        o.value = v;
        campo.replaceChildren(o);
      }
      campo.value = v;
    });
    if (u.get('zona')) estado.zona = u.get('zona');
    if (u.get('rec') === '1') $('f-recurrentes').checked = true;
    var abiertos = Object.keys(PARAMS).some(function (k) { return k !== 'q' && u.get(k); }) || u.get('rec') === '1';
    if (abiertos) $('sec-filtros').open = true;
  }

  function consultaVista() {
    var partes = [];
    Object.keys(PARAMS).forEach(function (k) {
      var v = $(PARAMS[k]).value.trim();
      if (v) partes.push(k + '=' + encodeURIComponent(v));
    });
    if (estado.zona) partes.push('zona=' + encodeURIComponent(estado.zona));
    if ($('f-recurrentes').checked && !estado.zona) partes.push('rec=1');
    return partes.length ? '?' + partes.join('&') : '';
  }

  function guardarVista() {
    if (!history.replaceState) return;
    try { history.replaceState(null, '', location.pathname + consultaVista() + location.hash); } catch (e) { /* file:// en algunos navegadores */ }
  }

  function hayFiltros() {
    return !!($('buscar').value.trim() || $('f-desde').value || $('f-hasta').value ||
      estado.zona || $('f-recurrentes').checked ||
      SELECTS.some(function (id) { return $(id).value; }));
  }

  /** Misiones que cumplen la búsqueda y los niveles anteriores a «hasta» (todos si se omite). */
  function cumplen(hasta) {
    var limite = hasta == null ? NIVELES.length : NIVELES.indexOf(hasta);
    return estado.datos.features.filter(function (f) {
      var p = f.properties;
      if (!pasaBusqueda(p) || !pasaZona(p)) return false;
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
    pintarZonas();
    pintarCapas();
    pintarLista();
    $('contador').textContent = fs.length;
    $('contador-mini').textContent = fs.length + ' de ' + estado.datos.features.length;
    if (estado.seleccion && !fs.some(function (f) { return f.properties.id === estado.seleccion; })) cerrarFicha(false);
    if (encuadrar && fs.length) encuadrarVisibles();
    guardarVista();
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
  // Doble trazo: un contorno oscuro debajo y el borde encima, para que se vea
  // sobre ortofoto (campos verdes, agua) y sobre mapa claro.
  var OSCURO = '#0b0f14';
  var CLAVE_SIMB = 'geoportal-amaya-simbologia-v2';
  var DISCONTINUOS = { continuo: null, discontinuo: '7 5', punteado: '1 5' };
  var TEXTURAS = { liso: 'Relleno liso', rayado: 'Rayado diagonal', horizontal: 'Rayado horizontal',
    cuadricula: 'Cuadrícula', puntos: 'Puntos', ninguno: 'Sin relleno' };

  function trazoDep(nombre) {
    var orden = ['continuo', 'discontinuo', 'punteado'];
    return orden[Object.keys(coloresDep).sort().indexOf(nombre) % orden.length] || 'continuo';
  }

  // ------------------------------------------------------------- simbología
  // Cada usuario puede cambiar la simbología de cada departamento. Se guarda
  // solo en su navegador (localStorage); si no está disponible, dura la sesión.
  var simbGuardada = (function () {
    var g = {};
    try { g = JSON.parse(localStorage.getItem(CLAVE_SIMB) || '{}') || {}; } catch (e) { g = {}; }
    Object.keys(FONDOS).forEach(function (k) { if (!g[k] || typeof g[k] !== 'object') g[k] = {}; });
    return g;
  })();
  function guardarSimb() {
    try { localStorage.setItem(CLAVE_SIMB, JSON.stringify(simbGuardada)); } catch (e) { /* sin almacenamiento: solo esta sesión */ }
  }
  /** Oscurece un color #rrggbb (f entre 0 y 1) para que destaque sobre mapa claro. */
  function oscurecer(hex, f) {
    var n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return '#' + [r, g, b].map(function (v) { return ('0' + Math.round(v * (1 - f)).toString(16)).slice(-2); }).join('');
  }
  function colorDefecto(d, fondo) {
    return fondo === 'claro' ? oscurecer(colorDep(d), 0.4) : colorDep(d);
  }
  // Estilos por defecto elegidos para departamentos concretos (sobrescriben el estilo genérico).
  var DEFECTOS = {
    imagen: { IDi: { borde: '#1002cf', relleno: '#1002cf', opacidad: 100, textura: 'rayado', grosor: 3.6, trazo: 'discontinuo' } },
    claro: { IDi: { borde: '#2c2c2c', relleno: '#2c2c2c', opacidad: 0, textura: 'ninguno', grosor: 2.4, trazo: 'discontinuo' } }
  };
  function simbDefecto(d, fondo) {
    var c = colorDefecto(d, fondo);
    return Object.assign({ borde: c, relleno: c, opacidad: fondo === 'claro' ? 18 : 14, textura: 'liso', grosor: 2.2, trazo: trazoDep(d) },
      DEFECTOS[fondo][d] || {});
  }
  function simb(d, fondo) {
    fondo = fondo || fondoActivo;
    var s = Object.assign(simbDefecto(d, fondo), simbGuardada[fondo][d] || {});
    if (!TEXTURAS[s.textura]) s.textura = 'liso';
    if (!(s.trazo in DISCONTINUOS)) s.trazo = 'continuo';
    s.opacidad = Math.max(0, Math.min(100, Number(s.opacidad) || 0));
    s.grosor = Math.max(1, Math.min(5, Number(s.grosor) || 2.2));
    if (!/^#[0-9a-f]{6}$/i.test(s.borde)) s.borde = colorDefecto(d, fondo);
    if (!/^#[0-9a-f]{6}$/i.test(s.relleno)) s.relleno = colorDefecto(d, fondo);
    return s;
  }
  function alfa(hex, a) {
    return hex + ('0' + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16)).slice(-2);
  }
  function idTextura(d) { return 'tx-' + fondoActivo + '-' + normalizar(d).replace(/[^a-z0-9]/g, '-'); }

  /** Crea o actualiza el <pattern> SVG de la textura del departamento. */
  function patronTextura(d, s) {
    var NS = 'http://www.w3.org/2000/svg', defs = document.getElementById('texturas-defs');
    var id = idTextura(d), viejo = document.getElementById(id), firma = [s.textura, s.relleno, s.opacidad].join('|');
    if (viejo && viejo.getAttribute('data-firma') === firma) return 'url(#' + id + ')';
    if (viejo) viejo.remove();
    var pat = document.createElementNS(NS, 'pattern');
    pat.setAttribute('id', id);
    pat.setAttribute('patternUnits', 'userSpaceOnUse');
    pat.setAttribute('width', '8');
    pat.setAttribute('height', '8');
    pat.setAttribute('data-firma', firma);
    if (s.textura === 'rayado') pat.setAttribute('patternTransform', 'rotate(45)');
    // Las líneas ocupan poca superficie: se refuerza su opacidad para que se vean.
    var op = String(Math.min(1, 0.35 + s.opacidad / 100));
    function linea(x1, y1, x2, y2) {
      var l = document.createElementNS(NS, 'line');
      [['x1', x1], ['y1', y1], ['x2', x2], ['y2', y2], ['stroke', s.relleno], ['stroke-width', '2'], ['stroke-opacity', op]]
        .forEach(function (a) { l.setAttribute(a[0], a[1]); });
      pat.appendChild(l);
    }
    if (s.textura === 'rayado') linea(0, 0, 0, 8);
    if (s.textura === 'horizontal') linea(0, 4, 8, 4);
    if (s.textura === 'cuadricula') { linea(0, 4, 8, 4); linea(4, 0, 4, 8); }
    if (s.textura === 'puntos') {
      var c = document.createElementNS(NS, 'circle');
      [['cx', 4], ['cy', 4], ['r', 1.7], ['fill', s.relleno], ['fill-opacity', op]].forEach(function (a) { c.setAttribute(a[0], a[1]); });
      pat.appendChild(c);
    }
    defs.appendChild(pat);
    return 'url(#' + id + ')';
  }

  /** Fondo CSS equivalente para las muestras de la leyenda y del panel. */
  function fondoMuestra(s) {
    var c = alfa(s.relleno, Math.min(1, 0.35 + s.opacidad / 100));
    switch (s.textura) {
      case 'liso': return alfa(s.relleno, Math.max(0.12, s.opacidad / 100));
      case 'rayado': return 'repeating-linear-gradient(45deg,' + c + ' 0 2px,transparent 2px 6px)';
      case 'horizontal': return 'repeating-linear-gradient(0deg,' + c + ' 0 2px,transparent 2px 6px)';
      case 'cuadricula': return 'repeating-linear-gradient(0deg,' + c + ' 0 1.5px,transparent 1.5px 6px),repeating-linear-gradient(90deg,' + c + ' 0 1.5px,transparent 1.5px 6px)';
      case 'puntos': return 'radial-gradient(' + c + ' 1.3px,transparent 1.6px) 0 0/5px 5px';
      default: return 'transparent';
    }
  }
  function pintarMuestra(m, s) {
    m.style.borderColor = s.borde;
    m.style.borderStyle = { continuo: 'solid', discontinuo: 'dashed', punteado: 'dotted' }[s.trazo];
    m.style.background = fondoMuestra(s);
  }

  function estiloCasco(atenuado) {
    return { pane: 'poligonos', color: OSCURO, weight: 4.5, opacity: atenuado ? 0.35 : 0.6, fill: false, interactive: false };
  }
  // Borde y relleno según la simbología del departamento. El amarillo queda
  // reservado: borde de las misiones filtradas y misión seleccionada.
  function estiloPoligono(p, atenuado) {
    var d = dep(p), s = simb(d), filtrado = hayFiltros(), relleno, opRelleno;
    if (s.textura === 'liso') { relleno = s.relleno; opRelleno = s.opacidad / 100; }
    else if (s.textura === 'ninguno') { relleno = s.relleno; opRelleno = 0; }
    else { relleno = patronTextura(d, s); opRelleno = 1; }
    return {
      pane: 'poligonos', color: filtrado ? AMARILLO : s.borde, weight: s.grosor + (filtrado ? 0.4 : 0),
      dashArray: DISCONTINUOS[s.trazo], lineCap: 'round', opacity: atenuado ? 0.6 : 1,
      fillColor: relleno, fillOpacity: atenuado ? opRelleno * 0.35 : opRelleno
    };
  }

  function pintarCapas() {
    capaPoligonos.clearLayers();
    capaCentroides.clearLayers();
    var haySel = !!estado.seleccion;
    estado.filtradas.forEach(function (f) {
      var p = f.properties, c = simb(dep(p)).borde, atenuado = haySel && p.id !== estado.seleccion;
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
  function departamentos() {
    var cuenta = {};
    estado.datos.features.forEach(function (f) { var d = dep(f.properties); cuenta[d] = (cuenta[d] || 0) + 1; });
    return cuenta;
  }

  function pintarLeyenda() {
    var cuenta = departamentos();
    var items = Object.keys(cuenta).sort(function (a, b) { return a.localeCompare(b, 'es'); }).map(function (d) {
      var li = el('li', 'leyenda-item'), m = el('span', 'muestra');
      pintarMuestra(m, simb(d));
      li.append(m, el('span', null, d), el('span', 'num', String(cuenta[d])));
      return li;
    });
    var am = el('li', 'leyenda-item'), ma = el('span', 'muestra');
    ma.style.borderColor = AMARILLO;
    ma.style.background = alfa(AMARILLO, 0.25);
    am.append(ma, el('span', null, 'Filtrada o seleccionada'), el('span', 'num', ''));
    items.push(am);
    $('leyenda').replaceChildren.apply($('leyenda'), items);
  }

  // --------------------------------------------------- panel de simbología
  function rellenarPanelSimb() {
    var sel = $('s-dep'), previo = sel.value, deps = Object.keys(departamentos()).sort(function (a, b) { return a.localeCompare(b, 'es'); });
    sel.replaceChildren.apply(sel, deps.map(function (d) { var o = el('option', null, d); o.value = d; return o; }));
    sel.value = deps.indexOf(previo) >= 0 ? previo : deps[0] || '';
    var fo = $('s-fondo');
    if (!fo.options.length) {
      Object.keys(FONDOS).forEach(function (k) { var o = el('option', null, FONDOS[k]); o.value = k; fo.appendChild(o); });
      fo.value = fondoActivo;
    }
    var tex = $('s-textura');
    if (!tex.options.length) {
      Object.keys(TEXTURAS).forEach(function (k) { var o = el('option', null, TEXTURAS[k]); o.value = k; tex.appendChild(o); });
    }
    mostrarSimb();
  }

  function mostrarSimb() {
    var d = $('s-dep').value, fondo = $('s-fondo').value || fondoActivo;
    if (!d) return;
    var s = simb(d, fondo);
    $('s-aviso-fondo').textContent = fondo === fondoActivo ? 'Se ve ahora en el mapa.'
      : 'No se ve ahora: el mapa base activo es de tipo «' + FONDOS[fondoActivo] + '».';
    $('s-borde').value = s.borde;
    $('s-relleno').value = s.relleno;
    $('s-opacidad').value = s.opacidad;
    $('s-opacidad-valor').textContent = Math.round(s.opacidad) + ' %';
    $('s-textura').value = s.textura;
    $('s-grosor').value = s.grosor;
    $('s-grosor-valor').textContent = String(s.grosor).replace('.', ',') + ' px';
    $('s-trazo').value = s.trazo;
    pintarMuestra($('s-muestra'), s);
  }

  function cambiarSimb() {
    var d = $('s-dep').value, fondo = $('s-fondo').value || fondoActivo;
    if (!d) return;
    simbGuardada[fondo][d] = {
      borde: $('s-borde').value, relleno: $('s-relleno').value, opacidad: Number($('s-opacidad').value),
      textura: $('s-textura').value, grosor: Number($('s-grosor').value), trazo: $('s-trazo').value
    };
    guardarSimb();
    aplicarSimb();
  }

  function aplicarSimb() {
    mostrarSimb();
    pintarLeyenda();
    pintarCapas();
    pintarLista();
    if (estado.seleccion) pintarFicha(estado.porId[estado.seleccion].f.properties);
  }

  // ------------------------------------------------------ zonas recurrentes
  // Las zonas las calcula scripts/zonas.py (solape de polígonos o columna ZONA).
  function indexarZonas() {
    estado.zonas = {};
    estado.datos.features.forEach(function (f) {
      var p = f.properties;
      if (!p.zona_id) return;
      var z = estado.zonas[p.zona_id] || (estado.zonas[p.zona_id] = { id: p.zona_id, nombre: p.zona_nombre || 'Zona', vuelos: [] });
      z.vuelos.push(p);
    });
    Object.keys(estado.zonas).forEach(function (k) {
      estado.zonas[k].vuelos.sort(function (a, b) {
        return a.fecha === b.fecha ? a.nombre.localeCompare(b.nombre, 'es') : (a.fecha < b.fecha ? -1 : 1);
      });
    });
  }

  function diasEntre(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

  /** «un vuelo cada 3,4 meses de media», a partir de las fechas distintas de la zona. */
  function textoFrecuencia(vuelos) {
    var fechas = vuelos.map(function (p) { return p.fecha; }).filter(function (f, i, a) { return a.indexOf(f) === i; });
    if (fechas.length < 2) return 'todos los vuelos el mismo día';
    var media = diasEntre(fechas[0], fechas[fechas.length - 1]) / (fechas.length - 1);
    if (media < 60) return 'un vuelo cada ' + numero(media, 0) + ' días de media';
    if (media < 730) return 'un vuelo cada ' + numero(media / 30.44, 1) + ' meses de media';
    return 'un vuelo cada ' + numero(media / 365.25, 1) + ' años de media';
  }

  function mesAnio(iso) { return iso.slice(5, 7) + '/' + iso.slice(0, 4); }

  function zonasOrdenadas() {
    return Object.keys(estado.zonas).map(function (k) { return estado.zonas[k]; }).sort(function (a, b) {
      return b.vuelos.length - a.vuelos.length || a.nombre.localeCompare(b.nombre, 'es');
    });
  }

  function pintarZonas() {
    var zs = zonasOrdenadas();
    $('zonas').hidden = !zs.length;
    $('f-recurrentes').closest('label').hidden = !zs.length;
    $('zonas-n').textContent = zs.length;
    $('zonas-lista').replaceChildren.apply($('zonas-lista'), zs.map(function (z) {
      var li = el('li'), b = el('button', 'zona');
      var v = z.vuelos, primera = v[0].fecha, ultima = v[v.length - 1].fecha;
      b.type = 'button';
      b.dataset.zona = z.id;
      b.setAttribute('aria-pressed', String(estado.zona === z.id));
      b.append(el('span', 'zona-nombre', z.nombre),
        el('span', 'zona-meta', v.length + ' vuelos · ' + (primera === ultima ? mesAnio(primera) : mesAnio(primera) + ' – ' + mesAnio(ultima))));
      b.addEventListener('click', function () { elegirZona(estado.zona === z.id ? null : z.id, true); });
      li.appendChild(b);
      return li;
    }));
  }

  function elegirZona(id, encuadrar) {
    estado.zona = id;
    aplicarFiltros(encuadrar);
  }

  function pintarFichaZona(p) {
    var z = p.zona_id && estado.zonas[p.zona_id], caja = $('ficha-zona');
    caja.hidden = !z;
    if (!z) return;
    var v = z.vuelos;
    $('fz-titulo').textContent = 'Zona recurrente · ' + v.length + ' vuelos';
    $('fz-resumen').textContent = z.nombre + '. Del ' + fechaCorta(v[0].fecha) + ' al ' +
      fechaCorta(v[v.length - 1].fecha) + ': ' + textoFrecuencia(v) + '.';
    $('fz-linea').replaceChildren.apply($('fz-linea'), v.map(function (q) {
      var li = el('li'), b = el('button', 'hito');
      b.type = 'button';
      b.title = q.nombre;
      b.append(el('span', 'hito-fecha', fechaCorta(q.fecha)), el('span', 'hito-nombre', q.nombre));
      if (q.id === p.id) { b.setAttribute('aria-current', 'true'); li.classList.add('actual'); }
      b.addEventListener('click', function () {
        if (!estado.filtradas.some(function (f) { return f.properties.id === q.id; })) elegirZona(z.id, false);
        seleccionar(q.id, { centrar: true });
      });
      li.appendChild(b);
      return li;
    }));
    $('fz-filtrar').hidden = estado.zona === z.id;
  }

  // ------------------------------------------------------- imagen de la misión
  /** Id de Drive de la imagen de la misión, o null. */
  function idDrive(p) {
    var m = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)\/view$/.exec(p.imagen_url || '');
    return m ? m[1] : null;
  }
  /** Imagen de Drive en JPEG (-rj): pesa 4-5 veces menos que el PNG original. */
  function urlLh3(id, ancho) { return 'https://lh3.googleusercontent.com/d/' + id + '=w' + ancho + '-rj'; }
  /** Direcciones para mostrar la imagen, de la preferida a la de reserva. */
  function fuentesImagen(p, ancho) {
    var id = idDrive(p), lista = [];
    if (!id) return lista;
    if (ancho > 480 && esUrlSegura(p.imagen_grande_url)) lista.push(p.imagen_grande_url);
    if (ancho <= 480 && esUrlSegura(p.miniatura_url)) lista.push(p.miniatura_url);
    lista.push(urlLh3(id, ancho));
    lista.push('https://drive.google.com/thumbnail?id=' + id + '&sz=w' + ancho);
    return lista.filter(function (u, i) { return lista.indexOf(u) === i; });
  }
  /** Descarga en segundo plano la imagen grande para que «Ampliar» la abra al momento. */
  function precargar(url) {
    if (!url) return;
    var previa = new Image();
    previa.referrerPolicy = 'no-referrer';
    previa.src = url;
  }
  /** Prueba las fuentes en orden hasta que una carga. */
  function cargarImagen(img, fuentes, alCargar, alFallar) {
    var i = 0, turno = {};
    img._turno = turno;
    function siguiente() {
      if (img._turno !== turno) return;
      if (i >= fuentes.length) { img.removeAttribute('src'); if (alFallar) alFallar(); return; }
      img.src = fuentes[i++];
    }
    img.onload = function () { if (img._turno === turno && alCargar) alCargar(); };
    img.onerror = siguiente;
    siguiente();
  }

  // Zoom del visor: rueda, pellizco, doble clic, botones y teclado (+, −, 0, flechas).
  // Al ampliar se carga la imagen de Drive a más resolución sin mover la vista.
  var ZOOM_MAX = 8;
  var zoom = { s: 1, x: 0, y: 0, punteros: {}, pellizco: null, arrastre: null, alta: null };
  var cuerpo = $('vi-cuerpo');
  function zoomAplicar() {
    var img = $('vi-img'), r = cuerpo.getBoundingClientRect();
    var mx = Math.max(0, (img.offsetWidth * zoom.s - r.width) / 2), my = Math.max(0, (img.offsetHeight * zoom.s - r.height) / 2);
    zoom.x = Math.min(mx, Math.max(-mx, zoom.x));
    zoom.y = Math.min(my, Math.max(-my, zoom.y));
    img.style.transform = zoom.s === 1 ? '' : 'translate(' + zoom.x + 'px,' + zoom.y + 'px) scale(' + zoom.s + ')';
    cuerpo.classList.toggle('ampliada', zoom.s > 1);
    $('vi-nivel').textContent = Math.round(zoom.s * 100) + ' %';
    ['vi-menos', 'vi-mas'].forEach(function (id) {
      var b = $(id), off = id === 'vi-menos' ? zoom.s <= 1 : zoom.s >= ZOOM_MAX;
      if (off && document.activeElement === b) cuerpo.focus();  // un botón desactivado pierde el foco
      b.disabled = off;
    });
    if (zoom.s >= 1.5) zoomAltaResolucion();
  }
  /** Multiplica la escala por f manteniendo fijo el punto de pantalla (cx, cy); sin punto, el centro. */
  function zoomEn(f, cx, cy) {
    var r = cuerpo.getBoundingClientRect(), ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    var px = (cx == null ? ox : cx) - ox, py = (cy == null ? oy : cy) - oy;
    var s2 = Math.min(ZOOM_MAX, Math.max(1, zoom.s * f)), k = s2 / zoom.s;
    zoom.x = px - (px - zoom.x) * k;
    zoom.y = py - (py - zoom.y) * k;
    zoom.s = s2;
    zoomAplicar();
  }
  function zoomReiniciar() {
    zoom.s = 1; zoom.x = 0; zoom.y = 0; zoom.punteros = {}; zoom.pellizco = null; zoom.arrastre = null;
    cuerpo.classList.remove('arrastrando');
    zoomAplicar();
  }
  /** Fija el tamaño en pantalla de la imagen para que cambiar a alta resolución no la mueva. */
  function zoomFijarTamano() {
    var img = $('vi-img');
    img.style.width = ''; img.style.height = '';
    if (img.hidden || !img.naturalWidth) return;
    img.style.width = img.offsetWidth + 'px';
    img.style.height = img.offsetHeight + 'px';
  }
  function zoomAltaResolucion() {
    var e = estado.porId[estado.seleccion], img = $('vi-img');
    if (!e || zoom.alta !== null) return;
    var id = idDrive(e.f.properties);
    if (!id) return;
    var url = urlLh3(id, 4000), turno = img._turno, previa = new Image();
    zoom.alta = url;
    previa.referrerPolicy = 'no-referrer';
    previa.onload = function () {
      if (img._turno === turno && dialogo.open && previa.naturalWidth > img.naturalWidth) { img.onload = null; img.onerror = null; img.src = url; }
    };
    previa.src = url;
  }
  cuerpo.addEventListener('wheel', function (ev) {
    if ($('vi-img').hidden) return;
    ev.preventDefault();
    var d = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
    zoomEn(Math.exp(-d * 0.0018), ev.clientX, ev.clientY);
  }, { passive: false });
  cuerpo.addEventListener('dblclick', function (ev) {
    if ($('vi-img').hidden) return;
    if (zoom.s > 1) zoomReiniciar(); else zoomEn(2.5, ev.clientX, ev.clientY);
  });
  cuerpo.addEventListener('pointerdown', function (ev) {
    if ($('vi-img').hidden || ev.button > 0) return;
    zoom.punteros[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    try { cuerpo.setPointerCapture(ev.pointerId); } catch (e) { /* puntero ya liberado */ }
    var ids = Object.keys(zoom.punteros);
    if (ids.length === 2) {
      var a = zoom.punteros[ids[0]], b = zoom.punteros[ids[1]];
      zoom.pellizco = Math.hypot(a.x - b.x, a.y - b.y);
      zoom.arrastre = null;
    } else if (ids.length === 1) {
      zoom.arrastre = { x: ev.clientX, y: ev.clientY };
    }
  });
  cuerpo.addEventListener('pointermove', function (ev) {
    var p = zoom.punteros[ev.pointerId];
    if (!p) return;
    p.x = ev.clientX; p.y = ev.clientY;
    var ids = Object.keys(zoom.punteros);
    if (ids.length === 2 && zoom.pellizco) {
      var a = zoom.punteros[ids[0]], b = zoom.punteros[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 0) zoomEn(d / zoom.pellizco, (a.x + b.x) / 2, (a.y + b.y) / 2);
      zoom.pellizco = d;
    } else if (zoom.arrastre && zoom.s > 1) {
      zoom.x += ev.clientX - zoom.arrastre.x;
      zoom.y += ev.clientY - zoom.arrastre.y;
      zoom.arrastre = { x: ev.clientX, y: ev.clientY };
      cuerpo.classList.add('arrastrando');
      zoomAplicar();
    }
  });
  function soltarPuntero(ev) {
    delete zoom.punteros[ev.pointerId];
    var ids = Object.keys(zoom.punteros);
    zoom.pellizco = null;
    zoom.arrastre = ids.length === 1 ? { x: zoom.punteros[ids[0]].x, y: zoom.punteros[ids[0]].y } : null;
    cuerpo.classList.remove('arrastrando');
  }
  cuerpo.addEventListener('pointerup', soltarPuntero);
  cuerpo.addEventListener('pointercancel', soltarPuntero);
  $('vi-mas').addEventListener('click', function () { zoomEn(1.5); });
  $('vi-menos').addEventListener('click', function () { zoomEn(1 / 1.5); });
  $('vi-ajustar').addEventListener('click', zoomReiniciar);
  window.addEventListener('resize', function () { if (dialogo.open) { zoomFijarTamano(); zoomReiniciar(); } });

  var dialogo = $('visor-imagen'), origenFoco = null;
  document.addEventListener('keydown', function (ev) {
    if (!dialogo.open || $('vi-img').hidden || (ev.target.closest && ev.target.closest('a'))) return;
    var paso = 60;
    if (ev.key === '+' || ev.key === '=') zoomEn(1.5);
    else if (ev.key === '-' || ev.key === '_') zoomEn(1 / 1.5);
    else if (ev.key === '0') zoomReiniciar();
    else if (zoom.s > 1 && ev.key === 'ArrowLeft') { zoom.x += paso; zoomAplicar(); }
    else if (zoom.s > 1 && ev.key === 'ArrowRight') { zoom.x -= paso; zoomAplicar(); }
    else if (zoom.s > 1 && ev.key === 'ArrowUp') { zoom.y += paso; zoomAplicar(); }
    else if (zoom.s > 1 && ev.key === 'ArrowDown') { zoom.y -= paso; zoomAplicar(); }
    else return;
    ev.preventDefault();
  });
  function abrirImagen() {
    var e = estado.porId[estado.seleccion];
    if (!e) return;
    var p = e.f.properties, img = $('vi-img'), est = $('vi-estado');
    origenFoco = document.activeElement;
    $('vi-titulo').textContent = p.nombre + ' · ' + fechaCorta(p.fecha);
    img.alt = 'Captura del ortomosaico de ' + p.nombre;
    img.hidden = true;
    img.style.width = ''; img.style.height = '';
    zoom.alta = null;
    zoomReiniciar();
    est.textContent = 'Cargando imagen…';
    $('vi-original').href = p.imagen_url;
    cargarImagen(img, fuentesImagen(p, 1600).concat(fuentesImagen(p, 480)),
      function () { img.hidden = false; est.textContent = ''; zoomFijarTamano(); zoomReiniciar(); },
      function () { est.textContent = 'No se ha podido cargar la imagen. Comprueba que está compartida como «Cualquier persona con el enlace».'; });
    if (dialogo.showModal) dialogo.showModal(); else dialogo.setAttribute('open', '');
    $('vi-cerrar').focus();
  }
  function cerrarImagen() {
    if (!dialogo.open) return;
    if (dialogo.close) dialogo.close(); else dialogo.removeAttribute('open');
  }
  dialogo.addEventListener('close', function () {
    $('vi-img')._turno = null;
    if (origenFoco && origenFoco.focus) origenFoco.focus();
  });
  dialogo.addEventListener('click', function (ev) { if (ev.target === dialogo) cerrarImagen(); });
  $('vi-cerrar').addEventListener('click', cerrarImagen);
  $('ficha-miniatura').addEventListener('click', abrirImagen);

  // Filtros, Leyenda y Zonas recurrentes empiezan siempre plegadas (index.html, sin «open»).

  // ------------------------------------------------------- compartir misión
  function enlaceMision(id) {
    return location.href.split('#')[0] + '#m=' + encodeURIComponent(id);
  }
  function copiarTexto(texto) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(texto);
    return new Promise(function (ok, mal) {
      var t = document.createElement('textarea');
      t.value = texto;
      t.setAttribute('readonly', '');
      t.style.position = 'absolute';
      t.style.left = '-9999px';
      document.body.appendChild(t);
      t.select();
      var hecho = false;
      try { hecho = document.execCommand('copy'); } catch (e) { hecho = false; }
      t.remove();
      if (hecho) ok(); else mal(new Error('copiar'));
    });
  }
  var temporizadorAviso = null;
  function avisoFicha(texto) {
    $('ficha-aviso').textContent = texto;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () { $('ficha-aviso').textContent = ''; }, 4000);
  }
  $('ficha-compartir').addEventListener('click', function () {
    var e = estado.porId[estado.seleccion];
    if (!e) return;
    var url = enlaceMision(e.f.properties.id);
    copiarTexto(url).then(function () {
      avisoFicha('Enlace copiado. Pégalo en un correo o mensaje para compartir esta ficha.');
    }, function () {
      avisoFicha('No se ha podido copiar. Enlace: ' + url);
    });
  });

  var temporizadorVista = null;
  $('compartir-vista').addEventListener('click', function () {
    var url = location.href.split('#')[0].split('?')[0] + consultaVista();
    var aviso = $('aviso-vista');
    var n = estado.filtradas ? estado.filtradas.length : 0;
    copiarTexto(url).then(function () {
      aviso.textContent = 'Enlace copiado: abre el visor con estos filtros (' + n + (n === 1 ? ' misión' : ' misiones') + ').';
    }, function () {
      aviso.textContent = 'No se ha podido copiar. Enlace: ' + url;
    });
    clearTimeout(temporizadorVista);
    temporizadorVista = setTimeout(function () { aviso.textContent = ''; }, 6000);
  });

  // ------------------------------------------------------------------ ayuda
  var ayuda = $('ayuda'), focoAyuda = null;
  $('btn-ayuda').addEventListener('click', function () {
    focoAyuda = document.activeElement;
    if (ayuda.showModal) ayuda.showModal(); else ayuda.setAttribute('open', '');
    $('ay-cerrar').focus();
  });
  $('ay-cerrar').addEventListener('click', function () { if (ayuda.close) ayuda.close(); else ayuda.removeAttribute('open'); });
  ayuda.addEventListener('click', function (ev) { if (ev.target === ayuda && ayuda.close) ayuda.close(); });
  ayuda.addEventListener('close', function () { if (focoAyuda && focoAyuda.focus) focoAyuda.focus(); });
  $('ficha-ver-imagen').addEventListener('click', abrirImagen);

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
      // La lista está sobre fondo claro: usa siempre el estilo «Mapa claro» del departamento.
      b.style.setProperty('--color', simb(dep(p), 'claro').borde);
      if (p.id === estado.seleccion) b.setAttribute('aria-current', 'true');
      var meta = el('span', 'item-meta');
      meta.append(el('span', 'fecha', fechaCorta(p.fecha)), document.createTextNode(p.localidad ? ' · ' + p.localidad : ''));
      b.append(el('span', 'item-nombre', p.nombre), meta);
      b.addEventListener('click', function () {
        seleccionar(p.id, { centrar: true, enfocar: true });
        // Móvil: el mapa está arriba; se sube para ver la misión elegida.
        if (window.matchMedia && window.matchMedia('(max-width: 860px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' });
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
    $('ficha-aviso').textContent = '';
    var d = dep(p), m = el('span', 'muestra');
    pintarMuestra(m, simb(d, 'claro'));
    $('ficha-dep').replaceChildren(m, document.createTextNode(d));
    $('ficha-nombre').textContent = p.nombre;
    $('ficha-fecha').textContent = fechaCorta(p.fecha);
    $('ficha-desc').textContent = p.descripcion || '';
    pintarFichaZona(p);

    var fig = $('ficha-figura'), img = $('ficha-img');
    fig.hidden = true;
    img.alt = 'Captura del ortomosaico de ' + p.nombre;
    cargarImagen(img, fuentesImagen(p, 480), function () { fig.hidden = false; precargar(fuentesImagen(p, 1600)[0]); }, function () { fig.hidden = true; });

    var dl = $('ficha-datos');
    dl.replaceChildren();
    filaDato(dl, 'Localidad', p.localidad);
    filaDato(dl, 'Municipio', p.municipio ? p.municipio + (p.provincia ? ' (' + p.provincia + ')' : '') : null);
    filaDato(dl, 'Taxón', p.taxon);
    filaDato(dl, 'Tipo de vuelo', p.tipo_vuelo);
    filaDato(dl, 'Piloto', p.piloto);
    filaDato(dl, 'Operador', p.operador);
    filaDato(dl, 'Aeronave', p.dron);
    filaDato(dl, 'Sensor', p.sensor);
    filaDato(dl, 'Altura de vuelo', textoAltura(p));
    filaDato(dl, 'GSD', p.gsd_cm_px != null ? numero(p.gsd_cm_px) + ' cm/px' : null, true);
    filaDato(dl, 'Nº de imágenes', p.n_imagenes != null ? numero(p.n_imagenes, 0) : null, true);
    filaDato(dl, 'Superficie', p.area_ha != null ? numero(p.area_ha) + ' ha' : null, true);
    filaDato(dl, 'Centroide', numero(p.centroide[1], 6) + ', ' + numero(p.centroide[0], 6), true);
    filaDato(dl, 'Registrado', fechaHora(p.registrado), true);

    $('ficha-ver-imagen').hidden = !fuentesImagen(p, 480).length;

    var pix4d = $('ficha-pix4d');
    pix4d.hidden = !(esUrlSegura(p.pix4d_url) && /^https:\/\/cloud\.pix4d\.com\//.test(p.pix4d_url));
    if (pix4d.hidden) pix4d.removeAttribute('href'); else pix4d.href = p.pix4d_url;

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
  $('f-recurrentes').addEventListener('change', function () { aplicarFiltros(true); });
  $('fz-filtrar').addEventListener('click', function () {
    var e = estado.porId[estado.seleccion];
    if (e && e.f.properties.zona_id) elegirZona(e.f.properties.zona_id, true);
  });
  // Título de la cabecera: vuelve al inicio (toda Andalucía, sin filtros ni selección).
  function irAInicio() {
    estado.zona = null;
    $('f-recurrentes').checked = false;
    $('buscar').value = '';
    ['f-desde', 'f-hasta'].concat(SELECTS).forEach(function (id) { $(id).value = ''; });
    if (dialogo.open && dialogo.close) dialogo.close();
    if (ayuda.open && ayuda.close) ayuda.close();
    if (estado.seleccion) cerrarFicha(false);
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    aplicarFiltros(false);
    window.scrollTo(0, 0);
    // Tras cerrar la ficha el mapa cambia de ancho: se encuadra cuando ya tiene su tamaño final.
    setTimeout(function () { mapa.invalidateSize(); mapa.fitBounds(ANDALUCIA); }, 0);
  }
  $('ir-inicio').addEventListener('click', function (ev) {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1) return;  // abrir en pestaña nueva: comportamiento normal
    ev.preventDefault();
    irAInicio();
  });

  $('limpiar').addEventListener('click', function () {
    estado.zona = null;
    $('f-recurrentes').checked = false;
    $('buscar').value = '';
    ['f-desde', 'f-hasta'].concat(SELECTS).forEach(function (id) { $(id).value = ''; });
    aplicarFiltros(true);
  });
  $('s-dep').addEventListener('change', mostrarSimb);
  $('s-fondo').addEventListener('change', mostrarSimb);
  // Al cambiar de mapa base se aplica la simbología de su grupo y el panel pasa a editarla.
  mapa.on('baselayerchange', function (e) {
    var nuevo = (e.layer === pnoa || e.layer === hibrido) ? 'imagen' : 'claro';
    if (nuevo === fondoActivo) return;
    fondoActivo = nuevo;
    $('s-fondo').value = nuevo;
    if (estado.datos) aplicarSimb();
  });
  ['s-borde', 's-relleno', 's-opacidad', 's-textura', 's-grosor', 's-trazo'].forEach(function (id) {
    $(id).addEventListener('input', cambiarSimb);
    $(id).addEventListener('change', cambiarSimb);
  });
  $('s-restablecer').addEventListener('click', function () {
    delete simbGuardada[$('s-fondo').value || fondoActivo][$('s-dep').value];
    guardarSimb();
    aplicarSimb();
  });
  $('cerrar-ficha').addEventListener('click', function () { cerrarFicha(true); });
  $('ficha-zoom').addEventListener('click', function () { centrar(estado.seleccion); });
  $('btn-explorador').addEventListener('click', function () {
    var abierto = $('explorador').classList.toggle('abierto');
    this.setAttribute('aria-expanded', abierto ? 'true' : 'false');
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && (dialogo.open || ayuda.open)) return;  // el diálogo se cierra solo; la ficha sigue abierta
    if (ev.key === 'Escape' && estado.seleccion) cerrarFicha(true);
  });
  window.addEventListener('resize', function () { mapa.invalidateSize(); });

  cargar();
})();
