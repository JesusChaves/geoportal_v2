/* Geoportal RPAS AMAYA · Funciones geográficas del asistente «Nueva misión».
 *
 * Sin dependencias. Funciona en el navegador (window.GeoAsistente) y en Node
 * (module.exports) para poder probarlo. Coordenadas siempre [lon, lat] en EPSG:4326.
 */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.GeoAsistente = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Misma caja que scripts/modelo.py y compatible con la expresión regular del Form.
  var ANDALUCIA = { lonMin: -7.7, lonMax: -1.5, latMin: 35.8, latMax: 38.9 };
  var REGEX_FORM_WKT = /^\s*POLYGON\s*\(\(\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?(\s*,\s*-[1-7](\.\d+)?\s+3[5-8](\.\d+)?){3,}\s*\)\)\s*$/;
  var MAX_VERTICES = 150;
  var M_GRADO_LAT = 110540;
  var M_GRADO_LON = 111320;

  // ------------------------------------------------------------ utilidades
  function cerrar(anillo) {
    var a = anillo.slice();
    if (a.length && (a[0][0] !== a[a.length - 1][0] || a[0][1] !== a[a.length - 1][1])) a.push([a[0][0], a[0][1]]);
    return a;
  }
  function abierto(anillo) {
    var a = cerrar(anillo);
    return a.slice(0, -1);
  }
  /** Proyección local equirrectangular en metros (válida para polígonos pequeños). */
  function proyector(anillo) {
    var lat0 = anillo.reduce(function (s, p) { return s + p[1]; }, 0) / anillo.length;
    var lon0 = anillo.reduce(function (s, p) { return s + p[0]; }, 0) / anillo.length;
    var k = Math.cos(lat0 * Math.PI / 180);
    return {
      a: function (p) { return [(p[0] - lon0) * M_GRADO_LON * k, (p[1] - lat0) * M_GRADO_LAT]; },
      de: function (x) { return [x[0] / (M_GRADO_LON * k) + lon0, x[1] / M_GRADO_LAT + lat0]; }
    };
  }

  /** Área en m² (valor absoluto). */
  function areaM2(anillo) {
    var a = cerrar(anillo), pr = proyector(abierto(a)), s = 0;
    var m = a.map(pr.a);
    for (var i = 0; i < m.length - 1; i++) s += m[i][0] * m[i + 1][1] - m[i + 1][0] * m[i][1];
    return Math.abs(s) / 2;
  }

  /** Centroide de superficie [lon, lat]. */
  function centroide(anillo) {
    var a = cerrar(anillo), pr = proyector(abierto(a)), m = a.map(pr.a), s = 0, cx = 0, cy = 0;
    for (var i = 0; i < m.length - 1; i++) {
      var f = m[i][0] * m[i + 1][1] - m[i + 1][0] * m[i][1];
      s += f; cx += (m[i][0] + m[i + 1][0]) * f; cy += (m[i][1] + m[i + 1][1]) * f;
    }
    if (Math.abs(s) < 1e-9) {
      var b = abierto(a);
      return [b.reduce(function (t, p) { return t + p[0]; }, 0) / b.length, b.reduce(function (t, p) { return t + p[1]; }, 0) / b.length];
    }
    return pr.de([cx / (3 * s), cy / (3 * s)]);
  }

  function dentroDeAndalucia(lon, lat) {
    return lon >= ANDALUCIA.lonMin && lon <= ANDALUCIA.lonMax && lat >= ANDALUCIA.latMin && lat <= ANDALUCIA.latMax;
  }

  function orientacion(p, q, r) {
    var v = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
    return Math.abs(v) < 1e-15 ? 0 : (v > 0 ? 1 : 2);
  }
  function enSegmento(p, q, r) {
    return q[0] <= Math.max(p[0], r[0]) && q[0] >= Math.min(p[0], r[0]) && q[1] <= Math.max(p[1], r[1]) && q[1] >= Math.min(p[1], r[1]);
  }
  function cortan(p1, q1, p2, q2) {
    var o1 = orientacion(p1, q1, p2), o2 = orientacion(p1, q1, q2), o3 = orientacion(p2, q2, p1), o4 = orientacion(p2, q2, q1);
    if (o1 !== o2 && o3 !== o4) return true;
    return (o1 === 0 && enSegmento(p1, p2, q1)) || (o2 === 0 && enSegmento(p1, q2, q1)) ||
      (o3 === 0 && enSegmento(p2, p1, q2)) || (o4 === 0 && enSegmento(p2, q1, q2));
  }
  /** true si dos lados no contiguos del anillo se cruzan. */
  function seAutointersecta(anillo) {
    var a = cerrar(anillo), n = a.length - 1;
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        if (j === i + 1 || (i === 0 && j === n - 1)) continue;
        if (cortan(a[i], a[i + 1], a[j], a[j + 1])) return true;
      }
    }
    return false;
  }

  /** Douglas-Peucker en metros. */
  function douglas(puntos, tol) {
    if (puntos.length < 3) return puntos.slice();
    var max = 0, idx = 0, a = puntos[0], b = puntos[puntos.length - 1];
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    for (var i = 1; i < puntos.length - 1; i++) {
      var p = puntos[i], d;
      if (l2 === 0) d = Math.hypot(p[0] - a[0], p[1] - a[1]);
      else {
        var t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
        d = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
      }
      if (d > max) { max = d; idx = i; }
    }
    if (max <= tol) return [a, b];
    return douglas(puntos.slice(0, idx + 1), tol).slice(0, -1).concat(douglas(puntos.slice(idx), tol));
  }
  /** Reduce el anillo a como mucho «maximo» vértices (sin cerrar). */
  function simplificar(anillo, maximo) {
    maximo = maximo || MAX_VERTICES;
    var a = abierto(anillo);
    if (a.length <= maximo) return a;
    var pr = proyector(a), m = cerrar(a).map(pr.a), tol = 0.05, r = m;
    while (r.length - 1 > maximo && tol < 1e6) {
      r = douglas(m, tol);
      tol *= 1.5;
    }
    return r.slice(0, -1).map(pr.de);
  }

  function redondea(n) { return Number(n.toFixed(6)); }

  /** «POLYGON ((lon lat, …))» con 6 decimales y el anillo cerrado. */
  function aWkt(anillo) {
    return 'POLYGON ((' + cerrar(abierto(anillo)).map(function (p) {
      return redondea(p[0]) + ' ' + redondea(p[1]);
    }).join(', ') + '))';
  }

  /** Polígono circular de «radio» metros alrededor de [lon, lat]. */
  function circulo(lon, lat, radio, lados) {
    lados = lados || 48;
    var k = Math.cos(lat * Math.PI / 180), anillo = [];
    for (var i = 0; i < lados; i++) {
      var t = 2 * Math.PI * i / lados;
      anillo.push([lon + radio * Math.cos(t) / (M_GRADO_LON * k), lat + radio * Math.sin(t) / M_GRADO_LAT]);
    }
    return anillo;
  }

  /**
   * Prepara la geometría para el Form. Devuelve
   * { ok, errores[], avisos[], wkt, lon, lat, areaHa, vertices }.
   * «centro» (opcional): punto [lon, lat] que se usará como centroide (foto del dron).
   */
  function preparar(anillo, centro) {
    var errores = [], avisos = [], a = abierto(anillo || []);
    if (a.length < 3) return { ok: false, errores: ['El polígono necesita al menos 3 vértices.'], avisos: avisos };
    var original = a.length;
    a = simplificar(a, MAX_VERTICES);
    if (a.length < original) avisos.push('El polígono tenía ' + original + ' vértices. Se ha simplificado a ' + a.length + ' para que quepa en el Form.');
    if (!a.every(function (p) { return dentroDeAndalucia(p[0], p[1]); })) errores.push('El polígono se sale de Andalucía.');
    if (seAutointersecta(a)) errores.push('El polígono se cruza consigo mismo. Corrige el orden de los vértices.');
    var area = areaM2(a);
    if (area < 1) errores.push('El polígono no tiene superficie.');
    var c = centro || centroide(a);
    if (!dentroDeAndalucia(c[0], c[1])) errores.push('El centroide queda fuera de Andalucía.');
    var wkt = aWkt(a);
    if (!errores.length && !REGEX_FORM_WKT.test(wkt)) errores.push('El polígono no cumple el formato que exige el Form.');
    return {
      ok: !errores.length, errores: errores, avisos: avisos, wkt: wkt,
      lon: redondea(c[0]), lat: redondea(c[1]), areaHa: area / 10000, vertices: a.length
    };
  }

  /** Enlace al Form con el polígono y el centroide ya rellenos. */
  function urlForm(config, r) {
    var q = 'usp=pp_url' +
      '&' + config.wkt + '=' + encodeURIComponent(r.wkt) +
      '&' + config.lat + '=' + encodeURIComponent(r.lat.toFixed(6)) +
      '&' + config.lon + '=' + encodeURIComponent(r.lon.toFixed(6));
    return config.url + '?' + q;
  }

  // ------------------------------------------------------------- foto (EXIF)
  function racional(dv, off, le) { var d = dv.getUint32(off + 4, le); return d ? dv.getUint32(off, le) / d : 0; }

  /** GPS de una foto JPEG: { lon, lat, fecha } o null. Lee EXIF y, si falta, el XMP de DJI. */
  function leerGpsFoto(buffer) {
    var dv = new DataView(buffer);
    var r = null;
    try { r = gpsExif(dv); } catch (e) { r = null; }
    if (!r) r = gpsXmp(buffer);
    return r;
  }

  function gpsExif(dv) {
    if (dv.getUint16(0) !== 0xFFD8) return null;
    var off = 2;
    while (off + 4 < dv.byteLength) {
      var marca = dv.getUint16(off), largo = dv.getUint16(off + 2);
      if (marca === 0xFFE1 && dv.getUint32(off + 4) === 0x45786966) return tiff(dv, off + 10);
      if ((marca & 0xFF00) !== 0xFF00 || marca === 0xFFDA) break;
      off += 2 + largo;
    }
    return null;
  }

  function entradas(dv, base, ifd, le) {
    var n = dv.getUint16(base + ifd, le), out = {};
    for (var i = 0; i < n; i++) {
      var e = base + ifd + 2 + i * 12;
      out[dv.getUint16(e, le)] = { tipo: dv.getUint16(e + 2, le), n: dv.getUint32(e + 4, le), off: e + 8 };
    }
    return out;
  }
  function valorOff(dv, base, ent, le, tamano) {
    return ent.n * tamano > 4 ? base + dv.getUint32(ent.off, le) : ent.off;
  }
  function ascii(dv, base, ent, le) {
    var o = valorOff(dv, base, ent, le, 1), s = '';
    for (var i = 0; i < ent.n - 1; i++) s += String.fromCharCode(dv.getUint8(o + i));
    return s;
  }
  function grados(dv, base, ent, le) {
    var o = base + dv.getUint32(ent.off, le);
    return racional(dv, o, le) + racional(dv, o + 8, le) / 60 + racional(dv, o + 16, le) / 3600;
  }

  function tiff(dv, base) {
    var le = dv.getUint16(base) === 0x4949;
    if (dv.getUint16(base + 2, le) !== 42) return null;
    var ifd0 = entradas(dv, base, dv.getUint32(base + 4, le), le);
    var fecha = null;
    if (ifd0[0x8769]) {
      var ex = entradas(dv, base, dv.getUint32(ifd0[0x8769].off, le), le);
      if (ex[0x9003]) fecha = ascii(dv, base, ex[0x9003], le);
    }
    if (!ifd0[0x8825]) return null;
    var g = entradas(dv, base, dv.getUint32(ifd0[0x8825].off, le), le);
    if (!g[2] || !g[4]) return null;
    var lat = grados(dv, base, g[2], le), lon = grados(dv, base, g[4], le);
    if (g[1] && String.fromCharCode(dv.getUint8(g[1].off)) === 'S') lat = -lat;
    if (g[3] && String.fromCharCode(dv.getUint8(g[3].off)) === 'W') lon = -lon;
    if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return null;
    return { lon: lon, lat: lat, fecha: fechaExif(fecha) };
  }

  function fechaExif(s) {
    var m = /^(\d{4}):(\d{2}):(\d{2})/.exec(s || '');
    return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
  }

  function gpsXmp(buffer) {
    var trozo = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 262144)), s = '';
    for (var i = 0; i < trozo.length; i++) s += String.fromCharCode(trozo[i]);
    var lat = /GpsLatitude\s*=\s*"([-+]?\d+(?:\.\d+)?)"/.exec(s) || /<drone-dji:GpsLatitude>([-+]?\d+(?:\.\d+)?)</.exec(s);
    var lon = /GpsLong(?:i|ti)tude\s*=\s*"([-+]?\d+(?:\.\d+)?)"/.exec(s) || /<drone-dji:GpsLong(?:i|ti)tude>([-+]?\d+(?:\.\d+)?)</.exec(s);
    if (!lat || !lon) return null;
    var la = parseFloat(lat[1]), lo = parseFloat(lon[1]);
    return isFinite(la) && isFinite(lo) && !(la === 0 && lo === 0) ? { lon: lo, lat: la, fecha: null } : null;
  }

  // ------------------------------------------------------------- KML / KMZ
  function textoEntre(s, etiqueta) {
    var re = new RegExp('<(?:\\w+:)?' + etiqueta + '\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?' + etiqueta + '>', 'i');
    var m = re.exec(s);
    return m ? m[1] : null;
  }
  function todos(s, etiqueta) {
    var re = new RegExp('<(?:\\w+:)?' + etiqueta + '\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?' + etiqueta + '>', 'gi'), out = [], m;
    while ((m = re.exec(s))) out.push(m[1]);
    return out;
  }
  function coordenadas(texto) {
    return (texto || '').trim().split(/\s+/).map(function (t) {
      var p = t.split(',');
      return [parseFloat(p[0]), parseFloat(p[1])];
    }).filter(function (p) { return isFinite(p[0]) && isFinite(p[1]); });
  }
  function limpiaNombre(s) {
    return (s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim();
  }

  /** Polígonos de un KML: [{ nombre, anillo }]. También acepta líneas cerradas. */
  function leerKml(texto) {
    var marcas = todos(texto, 'Placemark');
    if (!marcas.length) marcas = [texto];
    var out = [];
    marcas.forEach(function (pm, i) {
      var nombre = limpiaNombre(textoEntre(pm, 'name')) || 'Elemento ' + (i + 1);
      todos(pm, 'Polygon').forEach(function (pol, j) {
        var exterior = textoEntre(pol, 'outerBoundaryIs') || pol;
        var anillo = coordenadas(textoEntre(exterior, 'coordinates'));
        if (anillo.length >= 3) out.push({ nombre: nombre + (j ? ' (' + (j + 1) + ')' : ''), anillo: abierto(anillo) });
      });
      todos(pm, 'LineString').concat(todos(pm, 'LinearRing')).forEach(function (lin) {
        var c = coordenadas(textoEntre(lin, 'coordinates'));
        if (c.length >= 4 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1] &&
            !todos(pm, 'Polygon').length) out.push({ nombre: nombre, anillo: abierto(c) });
      });
    });
    return out;
  }

  /** Extrae el primer .kml de un KMZ (ZIP). Devuelve una promesa con el texto. */
  function leerKmz(buffer) {
    var dv = new DataView(buffer), u8 = new Uint8Array(buffer);
    var fin = -1;
    for (var i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) return Promise.reject(new Error('El archivo KMZ no es un ZIP válido.'));
    var n = dv.getUint16(fin + 10, true), off = dv.getUint32(fin + 16, true), elegido = null;
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var metodo = dv.getUint16(off + 10, true), comprimido = dv.getUint32(off + 20, true);
      var lnom = dv.getUint16(off + 28, true), lext = dv.getUint16(off + 30, true), lcom = dv.getUint16(off + 32, true);
      var local = dv.getUint32(off + 42, true);
      var nombre = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + lnom));
      if (/\.kml$/i.test(nombre) && (!elegido || /^doc\.kml$/i.test(nombre))) {
        elegido = { metodo: metodo, comprimido: comprimido, local: local };
      }
      off += 46 + lnom + lext + lcom;
    }
    if (!elegido) return Promise.reject(new Error('El KMZ no contiene ningún archivo .kml.'));
    var l = elegido.local, inicio = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true);
    var datos = u8.subarray(inicio, inicio + elegido.comprimido);
    if (elegido.metodo === 0) return Promise.resolve(new TextDecoder().decode(datos));
    if (elegido.metodo !== 8) return Promise.reject(new Error('Compresión del KMZ no admitida.'));
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('Este navegador no puede abrir KMZ. Usa un KML.'));
    var flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(flujo).arrayBuffer().then(function (b) { return new TextDecoder().decode(b); });
  }

  return {
    ANDALUCIA: ANDALUCIA, REGEX_FORM_WKT: REGEX_FORM_WKT, MAX_VERTICES: MAX_VERTICES,
    cerrar: cerrar, abierto: abierto, areaM2: areaM2, centroide: centroide, dentroDeAndalucia: dentroDeAndalucia,
    seAutointersecta: seAutointersecta, simplificar: simplificar, aWkt: aWkt, circulo: circulo,
    preparar: preparar, urlForm: urlForm, leerGpsFoto: leerGpsFoto, leerKml: leerKml, leerKmz: leerKmz
  };
});
