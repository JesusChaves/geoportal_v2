// Pruebas de js/geo-asistente.js. Uso: node tests/asistente_geo.js <carpeta_fixtures>
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../js/geo-asistente.js');

const dir = process.argv[2];
let fallos = 0;
function ok(cond, texto) { console.log((cond ? 'OK    ' : 'FALLO ') + texto); if (!cond) fallos++; }
function buf(nombre) { const b = fs.readFileSync(path.join(dir, nombre)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }

(async () => {
  // Cuadrado de 100 m x 100 m en Cordobilla
  const lat = 37.357, lon = -4.718, k = Math.cos(lat * Math.PI / 180);
  const dlon = 100 / (111320 * k), dlat = 100 / 110540;
  const cuad = [[lon, lat], [lon + dlon, lat], [lon + dlon, lat + dlat], [lon, lat + dlat]];
  ok(Math.abs(G.areaM2(cuad) - 10000) < 50, 'área de un cuadrado de 100 m ≈ 1 ha (' + G.areaM2(cuad).toFixed(0) + ' m²)');
  const c = G.centroide(cuad);
  ok(Math.abs(c[0] - (lon + dlon / 2)) < 1e-7 && Math.abs(c[1] - (lat + dlat / 2)) < 1e-7, 'centroide en el centro del cuadrado');
  const r = G.preparar(cuad);
  ok(r.ok && G.REGEX_FORM_WKT.test(r.wkt), 'WKT válido para la regex del Form: ' + r.wkt);
  ok(r.wkt.startsWith('POLYGON ((-4.718 37.357, ') && r.wkt.endsWith('-4.718 37.357))'), 'anillo cerrado y orden lon lat');
  ok(Math.abs(r.areaHa - 1) < 0.01 && r.vertices === 4, 'superficie 1 ha y 4 vértices');

  // Errores
  ok(!G.preparar(cuad.slice(0, 2)).ok, 'menos de 3 vértices: error');
  const fuera = cuad.map(p => [p[0] + 10, p[1]]);
  ok(G.preparar(fuera).errores.some(e => /Andalucía/.test(e)), 'fuera de Andalucía: error');
  const lazo = [cuad[0], cuad[2], cuad[1], cuad[3]];
  ok(G.seAutointersecta(lazo) && !G.preparar(lazo).ok, 'polígono en «8» (autointersección): error');
  ok(!G.seAutointersecta(cuad), 'cuadrado normal: sin autointersección');

  // Círculo (buffer de la foto)
  const circ = G.circulo(lon, lat, 50);
  const rc = G.preparar(circ, [lon, lat]);
  ok(rc.ok && Math.abs(rc.areaHa - Math.PI * 2500 / 10000) < 0.01, 'buffer de 50 m ≈ 0,785 ha (' + rc.areaHa.toFixed(3) + ')');
  ok(rc.lon === Number(lon.toFixed(6)) && rc.lat === Number(lat.toFixed(6)), 'el centroide del buffer es el punto de la foto');

  // Simplificación
  const muchos = G.circulo(lon, lat, 300, 1000);
  const rs = G.preparar(muchos);
  ok(rs.ok && rs.vertices <= G.MAX_VERTICES && rs.avisos.length === 1, 'polígono de 1000 vértices simplificado a ' + rs.vertices);
  ok(Math.abs(rs.areaHa - Math.PI * 90000 / 10000) / (Math.PI * 9) < 0.01, 'la simplificación conserva la superficie (<1 %)');

  // Enlace al Form
  const url = G.urlForm({ url: 'https://docs.google.com/forms/d/e/X/viewform', wkt: 'entry.1', lat: 'entry.2', lon: 'entry.3' }, r);
  const u = new URL(url);
  ok(u.searchParams.get('entry.1') === r.wkt && u.searchParams.get('entry.2') === r.lat.toFixed(6) &&
     u.searchParams.get('entry.3') === r.lon.toFixed(6) && u.searchParams.get('usp') === 'pp_url', 'enlace prellenado correcto');
  ok(G.urlForm({ url: 'https://x/viewform', wkt: 'entry.1', lat: 'entry.2', lon: 'entry.3' }, rs).length < 7000, 'enlace con 150 vértices cabe (< 7000 caracteres)');

  // Foto
  const gps = G.leerGpsFoto(buf('foto_gps.jpg'));
  ok(gps && Math.abs(gps.lat - 37.2201234) < 1e-5 && Math.abs(gps.lon - (-6.9903456)) < 1e-5, 'GPS de la foto (EXIF): ' + JSON.stringify(gps));
  ok(gps && gps.fecha === '2025-05-05', 'fecha de la foto');
  ok(G.leerGpsFoto(buf('foto_sin_gps.jpg')) === null, 'foto sin GPS: null');
  const xmp = G.leerGpsFoto(buf('foto_xmp.jpg'));
  ok(xmp && Math.abs(xmp.lat - 37.1) < 1e-9 && Math.abs(xmp.lon + 6.5) < 1e-9, 'GPS desde el XMP de DJI');

  // KML / KMZ
  const kml = fs.readFileSync(path.join(dir, 'mision.kml'), 'utf8');
  const pols = G.leerKml(kml);
  ok(pols.length === 2 && pols[0].nombre === 'Colonia E4' && pols[0].anillo.length === 4, 'KML con 2 polígonos: ' + pols.map(p => p.nombre).join(', '));
  ok(G.preparar(pols[0].anillo).ok, 'polígono del KML válido');
  const texto = await G.leerKmz(buf('mision.kmz'));
  ok(G.leerKml(texto).length === 2, 'KMZ comprimido: se lee su doc.kml');
  let error = null;
  try { await G.leerKmz(buf('no_zip.kmz')); } catch (e) { error = e.message; }
  ok(error && /ZIP/.test(error), 'KMZ no válido: error claro');

  console.log(fallos ? `\n${fallos} fallos` : '\nTODO OK');
  process.exit(fallos ? 1 : 0);
})();
