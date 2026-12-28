/* Pruebas de apps-script/libro_piloto.gs en Node, con Google Sheets y Drive simulados.
 * Uso: node tests/libro_piloto.js [datos.json]   (datos.json: valores de la tabla DATOS, cabecera incluida)
 * Sin argumento usa una tabla sintética. Sale con código 1 si falla alguna comprobación. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let fallos = 0;
function ok(cond, texto) {
  console.log((cond ? 'OK    ' : 'FALLO ') + texto);
  if (!cond) fallos++;
}

// ------------------------------------------------------------------ simulación de Apps Script
function crearEntorno() {
  const registro = { pdf: 0, archivos: [], creados: [], papelera: 0, disparadores: [] };
  let siguienteId = 1;
  const libros = {};

  function Hoja(nombre, libro) {
    this.nombre = nombre; this.libro = libro;
    this.celdas = {};  // 'f,c' → {v, nota, fondo, estilo, color}
    this.maxFilas = 1000; this.maxCols = 26;
  }
  Hoja.prototype.celda = function (f, c) { const k = f + ',' + c; return this.celdas[k] || (this.celdas[k] = { v: '', nota: '' }); };
  Hoja.prototype.getName = function () { return this.nombre; };
  Hoja.prototype.setName = function (n) { this.nombre = n; return this; };
  Hoja.prototype.getLastRow = function () {
    let m = 0; Object.keys(this.celdas).forEach(k => { const [f] = k.split(',').map(Number); if (this.celdas[k].v !== '' && f > m) m = f; }); return m;
  };
  Hoja.prototype.getLastColumn = function () {
    let m = 0; Object.keys(this.celdas).forEach(k => { const c = Number(k.split(',')[1]); if (this.celdas[k].v !== '' && c > m) m = c; }); return m;
  };
  Hoja.prototype.getMaxRows = function () { return this.maxFilas; };
  Hoja.prototype.getMaxColumns = function () { return this.maxCols; };
  Hoja.prototype.insertRowsAfter = function (_, n) { this.maxFilas += n; return this; };
  Hoja.prototype.deleteRows = function (_, n) { this.maxFilas -= n; return this; };
  Hoja.prototype.deleteColumns = function (_, n) { this.maxCols -= n; return this; };
  Hoja.prototype.clear = function () { this.celdas = {}; return this; };
  Hoja.prototype.getRange = function (f, c, nf, nc) { return new Rango(this, f, c, nf || 1, nc || 1); };
  Hoja.prototype.appendRow = function (fila) { const r = this.getLastRow() + 1; fila.forEach((v, j) => { this.celda(r, j + 1).v = v; }); return this; };
  ['setFrozenRows', 'setColumnWidth', 'setRowHeight', 'setRowHeights'].forEach(m => { Hoja.prototype[m] = function () { return this; }; });

  function Rango(h, f, c, nf, nc) {
    if (f < 1 || c < 1 || nf < 1 || nc < 1) throw new Error('Rango no válido ' + [f, c, nf, nc]);
    if (f + nf - 1 > h.maxFilas) throw new Error('Rango fuera de la hoja: fila ' + (f + nf - 1) + ' > ' + h.maxFilas);
    this.h = h; this.f = f; this.c = c; this.nf = nf; this.nc = nc;
  }
  const leer = campo => function () {
    const out = [];
    for (let i = 0; i < this.nf; i++) { const fila = []; for (let j = 0; j < this.nc; j++) { const x = this.h.celdas[(this.f + i) + ',' + (this.c + j)]; fila.push(x && x[campo] !== undefined ? x[campo] : (campo === 'v' || campo === 'nota' ? '' : null)); } out.push(fila); }
    return out;
  };
  const escribir = campo => function (m) {
    if (m.length !== this.nf || m.some(r => r.length !== this.nc)) throw new Error('Tamaño distinto en ' + campo + ': ' + m.length + 'x' + (m[0] || []).length + ' en ' + this.nf + 'x' + this.nc);
    for (let i = 0; i < this.nf; i++) for (let j = 0; j < this.nc; j++) this.h.celda(this.f + i, this.c + j)[campo] = m[i][j];
    registro.escrituras = registro.escrituras || [];
    registro.escrituras.push({ hoja: this.h.nombre, libro: this.h.libro.nombre, f: this.f, c: this.c, nf: this.nf, nc: this.nc, campo });
    return this;
  };
  Rango.prototype.getValues = leer('v');
  Rango.prototype.getDisplayValues = function () { return leer('v').call(this).map(r => r.map(v => (v instanceof Date ? v.toISOString() : String(v)))); };
  Rango.prototype.getNotes = leer('nota');
  Rango.prototype.setValues = escribir('v');
  Rango.prototype.setNotes = escribir('nota');
  Rango.prototype.setBackgrounds = escribir('fondo');
  Rango.prototype.setFontStyles = escribir('estilo');
  Rango.prototype.setFontColors = escribir('color');
  Rango.prototype.setValue = function (v) { this.h.celda(this.f, this.c).v = v; return this; };
  Rango.prototype.getValue = function () { return this.h.celda(this.f, this.c).v; };
  Rango.prototype.setNote = function (v) { this.h.celda(this.f, this.c).nota = v; return this; };
  Rango.prototype.setFontStyle = function (v) { this.h.celda(this.f, this.c).estilo = v; return this; };
  ['merge', 'breakApart', 'setFontWeight', 'setBackground', 'setFontSize', 'setFontFamily', 'setFontColor', 'setHorizontalAlignment',
    'setVerticalAlignment', 'setWrap', 'setNumberFormat', 'setBorder'].forEach(m => { Rango.prototype[m] = function () { return this; }; });

  function Libro(nombre, id) { this.nombre = nombre; this.id = id; this.hojas = [new Hoja('Hoja 1', this)]; }
  Libro.prototype.getId = function () { return this.id; };
  Libro.prototype.getName = function () { return this.nombre; };
  Libro.prototype.getSheets = function () { return this.hojas.slice(); };
  Libro.prototype.getSheetByName = function (n) { return this.hojas.find(h => h.nombre === n) || null; };
  Libro.prototype.insertSheet = function (n, pos) {
    if (this.getSheetByName(n)) throw new Error('Ya existe la hoja ' + n);
    const h = new Hoja(n, this); this.hojas.splice(pos === undefined ? 0 : pos, 0, h); return h;
  };
  Libro.prototype.deleteSheet = function (h) { this.hojas = this.hojas.filter(x => x !== h); };

  function Archivo(nombre, carpeta, tipo) { this.nombre = nombre; this.carpeta = carpeta; this.tipo = tipo; this.id = 'f' + (siguienteId++); this.borrado = false; }
  Archivo.prototype.getId = function () { return this.id; };
  Archivo.prototype.getName = function () { return this.nombre; };
  Archivo.prototype.setTrashed = function (b) { this.borrado = b; if (b) registro.papelera++; return this; };
  Archivo.prototype.moveTo = function (c) { this.carpeta = c; return this; };
  function Iter(lista) { this.l = lista; this.i = 0; }
  Iter.prototype.hasNext = function () { return this.i < this.l.length; };
  Iter.prototype.next = function () { return this.l[this.i++]; };
  function Carpeta(nombre, padre) { this.nombre = nombre; this.padre = padre; this.acceso = 'PRIVATE'; }
  Carpeta.prototype.getName = function () { return this.nombre; };
  Carpeta.prototype.getSharingAccess = function () { return this.acceso; };
  const carpetas = [];
  Carpeta.prototype.getFoldersByName = function (n) { return new Iter(carpetas.filter(c => c.padre === this && c.nombre === n)); };
  Carpeta.prototype.createFolder = function (n) { const c = new Carpeta(n, this); carpetas.push(c); return c; };
  Carpeta.prototype.getFilesByName = function (n) { return new Iter(registro.archivos.filter(a => a.carpeta === this && a.nombre === n && !a.borrado)); };
  Carpeta.prototype.createFile = function (blob) { const a = new Archivo(blob.nombre, this, 'pdf'); registro.archivos.push(a); return a; };
  const raiz = new Carpeta('Mi unidad', null);

  const props = {};
  registro.correos = []; registro.props = props;
  const formularios = {};
  function Item(tipo) { this.tipo = tipo; this.titulo = ''; }
  ['setHelpText', 'setRequired', 'setValidation'].forEach(m => { Item.prototype[m] = function () { return this; }; });
  Item.prototype.setTitle = function (t) { this.titulo = t; return this; };
  Item.prototype.getTitle = function () { return this.titulo; };
  Item.prototype.asTextItem = function () { return this; };
  Item.prototype.createResponse = function (v) { return { item: this, v }; };
  function Form(t) { this.id = 'form' + (siguienteId++); this.titulo = t; this.items = []; }
  ['setDescription', 'setCollectEmail', 'setAllowResponseEdits', 'setShowLinkToRespondAgain', 'setConfirmationMessage'].forEach(m => { Form.prototype[m] = function () { return this; }; });
  Form.prototype.getId = function () { return this.id; };
  Form.prototype.getItems = function () { return this.items.slice(); };
  Form.prototype.getPublishedUrl = function () { return 'https://docs.google.com/forms/d/' + this.id + '/viewform'; };
  Form.prototype.addTextItem = function () { const i = new Item('texto'); this.items.push(i); return i; };
  Form.prototype.addParagraphTextItem = function () { const i = new Item('parrafo'); this.items.push(i); return i; };
  Form.prototype.getResponses = function () { return (this.respuestas || []).slice(); };
  Form.prototype.createResponse = function () {
    const rs = [], self = this;
    return { withItemResponse(r) { rs.push(r); return this; }, toPrefilledUrl() { return self.getPublishedUrl() + '?' + rs.map(r => encodeURIComponent(r.item.titulo) + '=' + encodeURIComponent(r.v)).join('&'); } };
  };
  const contexto = {
    console: { log: () => {} },
    Utilities: {
      formatDate: (d, zona, fmt) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          .formatToParts(d).map(x => [x.type, x.value]));
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
      },
      DigestAlgorithm: { MD5: 'md5', SHA_256: 'sha256' },
      computeDigest: (alg, t) => Array.from(require('crypto').createHash(alg).update(t).digest()).map(b => (b > 127 ? b - 256 : b)),
      getUuid: () => require('crypto').randomUUID(),
      base64Encode: b => Buffer.from(b.map(x => (x + 256) % 256)).toString('base64'),
    },
    SpreadsheetApp: {
      BorderStyle: { SOLID: 'solid' },
      openById: id => { if (!libros[id]) throw new Error('No existe la hoja ' + id); return libros[id]; },
      create: n => { const l = new Libro(n, 's' + (siguienteId++)); libros[l.id] = l; const a = new Archivo(n, raiz, 'sheet'); a.id = l.id; registro.archivos.push(a); registro.creados.push(n); return l; },
      flush: () => {},
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'dto.idi.amaya@gmail.com' }) },
    DriveApp: {
      Access: { ANYONE: 'ANYONE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      getFolderById: id => { if (id !== '1WZGvsfYxAXkvdaxM0quhrTr8dTCG2jjh') throw new Error('Carpeta inexistente ' + id); return raiz; },
      getRootFolder: () => raiz,
      getFileById: id => registro.archivos.find(a => a.id === id),
    },
    ScriptApp: {
      getOAuthToken: () => 'token-de-prueba',
      getProjectTriggers: () => registro.disparadores.map(d => ({ getHandlerFunction: () => d.h, getTriggerSourceId: () => d.origen || null, getEventType: () => d.tipo, _d: d })),
      deleteTrigger: t => { registro.disparadores = registro.disparadores.filter(d => d !== t._d); },
      newTrigger: h => { const d = { h, tipo: 'CLOCK' }; const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, inTimezone: () => b,
        forForm: f => { d.origen = typeof f === 'string' ? f : f.getId(); d.tipo = 'ON_FORM_SUBMIT'; return b; }, onFormSubmit: () => b, create: () => registro.disparadores.push(d) }; return b; },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
    FormApp: {
      create: t => { const f = new Form(t); formularios[f.id] = f; registro.formularios = (registro.formularios || 0) + 1; return f; },
      openById: id => { if (!formularios[id]) throw new Error('No existe'); return formularios[id]; },
      createTextValidation: () => { const v = { requireNumberBetween: () => v, setHelpText: () => v, build: () => ({}) }; return v; },
    },
    MailApp: { sendEmail: o => { registro.correos.push(o); }, getRemainingDailyQuota: () => 99 },
    UrlFetchApp: {
      fetch: (url, opc) => {
        registro.pdf++;
        registro.ultimaUrl = url; registro.ultimaCabecera = opc.headers.Authorization;
        return { getResponseCode: () => 200, getBlob: () => ({ setName(n) { this.nombre = n; return this; } }) };
      },
    },
  };
  vm.createContext(contexto);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'libro_piloto.gs'), 'utf8'), contexto);
  return { ctx: contexto, registro, libros, Libro, Hoja, raiz, carpetas, crearTabla(valores, id) {
    const l = new Libro('DATOS', id); l.hojas[0].nombre = 'Respuestas de formulario 1'; libros[id] = l;
    valores.forEach((fila, i) => fila.forEach((v, j) => { l.hojas[0].celda(i + 1, j + 1).v = v; }));
    return l;
  } };
}

// ------------------------------------------------------------------ pruebas de reglas
const E = crearEntorno();
const G = E.ctx;
const vm2 = code => vm.runInContext(code, G);
const hl = (ms, f) => G.lbHoraUTC_(ms + G.lbDesfase_(f) * 3600000);

const sevilla = [37.39, -5.99];
let f = { y: 2026, m: 12, d: 21 };
const ortoD = hl(G.lbSol_(f, ...sevilla, true), f), ocasoD = hl(G.lbSol_(f, ...sevilla, false), f);
ok(Math.abs(G.lbMinutos_(ortoD) - G.lbMinutos_('08:34')) <= 2 && Math.abs(G.lbMinutos_(ocasoD) - G.lbMinutos_('18:09')) <= 2, 'Sevilla 21-dic orto ' + ortoD + ' ocaso ' + ocasoD + ' (efemérides 08:34 / 18:09)');
f = { y: 2026, m: 6, d: 21 };
const ortoJ = hl(G.lbSol_(f, ...sevilla, true), f), ocasoJ = hl(G.lbSol_(f, ...sevilla, false), f);
ok(Math.abs(G.lbMinutos_(ortoJ) - G.lbMinutos_('07:03')) <= 2 && Math.abs(G.lbMinutos_(ocasoJ) - G.lbMinutos_('21:48')) <= 2, 'Sevilla 21-jun orto ' + ortoJ + ' ocaso ' + ocasoJ + ' (efemérides 07:03 / 21:48)');
ok(G.lbDesfase_({ y: 2026, m: 3, d: 28 }) === 1 && G.lbDesfase_({ y: 2026, m: 3, d: 29 }) === 2 &&
  G.lbDesfase_({ y: 2026, m: 10, d: 24 }) === 2 && G.lbDesfase_({ y: 2026, m: 10, d: 25 }) === 1, 'cambio de hora 29-mar y 25-oct de 2026');
const H = G.lbHoras_;
ok(H(2) === 2 && H('2,5') === 2.5 && H('2.5') === 2.5 && H('2:30') === 2.5 && H('2h') === 2 && H('2h30') === 2.5 && H('3 horas') === 3,
  'horas: 2 · 2,5 · 2.5 · 2:30 · 2h · 2h30 · 3 horas');
ok(H('') === null && H('mucho') === null && H(0) === null && H(30) === null && H('-1') === null, 'horas no válidas → null');
ok(G.lbEsManual_(3, 'Automático: 3 h (regla por defecto)') === false && G.lbEsManual_(2, 'Automático: 3 h (regla por defecto)') === true &&
  G.lbEsManual_(2.5, '') === true && G.lbEsManual_('', 'Automático: 3 h') === false && G.lbEsManual_(1, 'Automático: 1 h\n⚠ aviso') === false,
  'automático intacto frente a corregido a mano');

const fd = G.lbFecha_(new Date('2025-05-04T22:30:00Z'));
ok(fd.y === 2025 && fd.m === 5 && fd.d === 5 && G.lbFecha_('31/02/2025') === null && G.lbFecha_('2025-05-05').d === 5, 'fechas: Date de la Sheet (hora de Madrid), d/m/aaaa no válida, ISO');
const flota = G.lbIndiceFlota_(vm2('LB_FLOTA_INICIAL'));
ok(G.lbUas_('DJI Mavic 3 Enterprise', 'Cauces y riberas', flota) === 'UAS 09' && G.lbUas_('DJI Mavic 3 Enterprise', 'IDi', flota) === 'UAS 07',
  'Mavic 3 Enterprise: Cauces → UAS 09, resto → UAS 07');
ok(G.lbUas_('Dronetools Condor IDi', '', flota) === 'UAS 04' && G.lbUas_('Dronetools Condor UGC', '', flota) === 'UAS 06' &&
  G.lbUas_('DJI Matrice 4 Thermal', '', flota) === 'UAS 12' && G.lbUas_('DJI Matrice 4 Thermal 02', '', flota) === 'UAS 13' &&
  G.lbUas_('Dronetool Quad', '', flota) === 'UAS 01' && G.lbUas_('DJI Matrice 5T', '', flota) === null, 'Condor, Matrice 4T, Quad y Matrice 5T');

function mision(o) { return Object.assign({ fecha: { y: 2025, m: 5, d: 5 }, lat: 37.22, lon: -6.99, horas: null, fotos: null, avisos: [] }, o); }
let g = [mision({})];
G.lbPlanificarDia_(g);
ok(g[0].horas === 3 && G.lbHoraUTC_(g[0].salida) === '07:00' && G.lbHoraUTC_(g[0].llegada) === '10:00' && g[0].aterrizajes === 6 && !g[0].avisos.length,
  'un vuelo de mayo sin horas: 3 h, 09:00 local = 07:00 UTC, 6 aterrizajes, sin avisos');
g = [mision({}), mision({}), mision({})];
G.lbPlanificarDia_(g);
ok(g.map(m => m.horas).join() === '2,1,1' && g.map(m => G.lbHoraUTC_(m.salida) + '-' + G.lbHoraUTC_(m.llegada)).join(' ') === '07:00-09:00 09:00-10:00 10:00-11:00',
  'tres vuelos sin horas: 2 h + 1 h + 1 h, seguidos');
ok(g.every(m => m.avisos.some(a => /3 vuelos el mismo día/.test(a))), 'aviso de varios vuelos el mismo día');
g = [mision({ horas: 2 }), mision({ horas: 1.5 })];
G.lbPlanificarDia_(g);
ok(g.every(m => !m.avisos.length), 'varios vuelos con horas del piloto: sin aviso');
g = [mision({ fecha: { y: 2025, m: 12, d: 18 }, lat: 37.39, lon: -5.99, horas: 7 })];
G.lbPlanificarDia_(g);
const ortoDic = G.lbRedondearMinuto_(G.lbSol_(g[0].fecha, 37.39, -5.99, true), 1);
ok(g[0].salida === ortoDic && g[0].minutos === 420 && !g[0].avisos.length, '7 h en diciembre: base 08:00 antes del orto → sale en el orto (' + G.lbHoraUTC_(g[0].salida) + ' UTC)');
g = [mision({ fecha: { y: 2025, m: 12, d: 18 }, lat: 37.39, lon: -5.99, horas: 11 })];
G.lbPlanificarDia_(g);
ok(g[0].recortada && g[0].avisos.some(a => /no caben entre el orto/.test(a)), '11 h en diciembre: aviso de que no cabe y tiempo recortado');
g = [mision({ fecha: { y: 2025, m: 6, d: 20 }, horas: 8 })];
G.lbPlanificarDia_(g);
ok(G.lbHoraUTC_(g[0].salida) === '06:00' && G.lbHoraUTC_(g[0].llegada) === '14:00' && g[0].aterrizajes === 16, '8 h en junio: 08:00 local = 06:00 UTC, 16 aterrizajes');
g = [mision({ horas: 1, fotos: 3000 })];
G.lbPlanificarDia_(g);
ok(g[0].avisos.some(a => /3000 fotos piden al menos 1:40/.test(a)), '3000 fotos en 1 h: aviso (mínimo 1:40)');
g = [mision({ fotos: 1300 })];
G.lbPlanificarDia_(g);
ok(!g[0].avisos.length, '1300 fotos en 3 h: sin aviso');
g = [mision({ horas: 0.5 })];
G.lbPlanificarDia_(g);
ok(g[0].aterrizajes === 1 && g[0].minutos === 30, '0,5 h: 1 aterrizaje');

const ops = Array.from({ length: 30 }, (_, i) => ({ orden: i, minutos: 60, diurnos: 2, nocturnos: 0, funcion: 'PIC' }));
const pags = G.lbPaginas_(ops);
ok(pags.length === 3 && pags[2].filas.length === 2 && pags[1].anteriores.minutos === 840 && pags[2].acumulado.minutos === 1800 &&
  pags[2].acumulado.diurnos === 60 && pags[2].acumulado.funcion[0] === 1800, '30 operaciones: 3 páginas y totales acumulados');
ok(G.lbPaginas_([]).length === 1, 'libro vacío: una página en blanco');

// ------------------------------------------------------------------ prueba completa
const archivo = process.argv[2];
let valores;
if (archivo) {
  valores = JSON.parse(fs.readFileSync(archivo, 'utf8'));
} else {
  const cab = ['Marca temporal', 'NOMBRE DE LA MISION', 'FECHA', 'LOCALIDAD', 'DESCRIPCION', 'DEPARTAMENTO', 'PILOTO', 'AERONAVE',
    'NUMERO DE IMAGENES ', 'LONGITUD', 'LATITUD', 'Dirección de correo electrónico', 'HORAS DE VUELO'];
  valores = [cab,
    ['1/5/2025 10:00:00', '20250505_A', '5/5/2025', 'Isla de la Liebre', 'x', 'IDi', 'Piloto Uno', 'DJI Mavic 3 Enterprise', 900, -6.99, 37.22, 'a@b.c', ''],
    ['1/5/2025 10:01:00', '20250505_B', '5/5/2025', 'Isla de Enmedio', 'x', 'IDi', 'Piloto Uno', 'DJI Mavic 3 Enterprise', 1200, -6.98, 37.21, 'a@b.c', ''],
    ['2/5/2025 10:00:00', '20250506_C', '6/5/2025', 'Río Guadalfeo', 'x', 'Cauces', 'Piloto Uno', 'DJI Mavic 3 Enterprise', '', -3.5, 36.8, 'a@b.c', 2.5],
    ['3/5/2025 10:00:00', '20250507_D', '7/5/2025', 'Antas', 'x', 'IDi', 'Piloto Dos', 'DJI Matrice 5T', 4000, -1.8, 37.2, 'a@b.c', '1'],
    ['3/5/2025 10:00:00', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['4/5/2025 10:00:00', '20250508_E', 'mal', 'Huelva', 'x', 'IDi', 'Piloto Dos', 'DJI Phantom 4 RTK', '', -6.9, 37.2, 'a@b.c', ''],
  ];
}
const ID = 'datos-prueba';
const tabla = E.crearTabla(valores, ID);
vm2("LB.SHEET_ID = '" + ID + "'");
// Las pruebas cubren el envío de correos aunque el script se publique con LB.CORREOS = false.
const correosPublicado = vm2('LB.CORREOS');
vm2('LB.CORREOS = true');
const nf = valores.length - 1;
const ixHoras = valores[0].map(G.lbNormal_).indexOf('HORAS DE VUELO') + 1;
const antes = JSON.stringify(valores);
E.raiz.acceso = 'ANYONE_WITH_LINK';
let errorPublica = '';
try { G.generarLibros(); } catch (err) { errorPublica = err.message; }
ok(/es pública/.test(errorPublica) && E.registro.creados.filter(n => /^Libro/.test(n)).length === 0 && !(E.registro.escrituras || []).length && !E.registro.correos.length, 'carpeta pública: se niega antes de escribir, crear libros o enviar correos');
E.raiz.acceso = 'PRIVATE';
G.instalarLibros();
const hojaDatos = tabla.getSheetByName('Respuestas de formulario 1');
const esc = E.registro.escrituras.filter(w => w.libro === 'DATOS' && w.hoja === 'Respuestas de formulario 1');
ok(esc.length > 0 && esc.every(w => w.c === ixHoras && w.nc === 1 && w.f === 2 && w.nf === nf), 'en la tabla DATOS solo se escribe la columna HORAS DE VUELO');
const otras = [];
for (let i = 0; i < valores.length; i++) for (let j = 0; j < valores[0].length; j++) {
  if (j + 1 === ixHoras) continue;
  if (hojaDatos.celda(i + 1, j + 1).v !== valores[i][j]) otras.push([i + 1, j + 1]);
}
ok(otras.length === 0 && JSON.stringify(valores) === antes, 'ninguna otra celda de DATOS cambia');
ok(tabla.getSheetByName('FLOTA') && tabla.getSheetByName('Avisos libro') && tabla.hojas[0].nombre === 'Respuestas de formulario 1', 'crea FLOTA y Avisos libro al final: la primera pestaña sigue siendo la de respuestas');
ok(E.registro.disparadores.filter(d => d.h === 'generarLibros').length === 1, 'activador diario creado una vez');

const horas = hojaDatos.getRange(2, ixHoras, nf, 1).getValues().map(r => r[0]);
const notasH = hojaDatos.getRange(2, ixHoras, nf, 1).getNotes().map(r => r[0]);
const manuales = valores.slice(1).map((r, i) => r[ixHoras - 1] !== '' && r[ixHoras - 1] !== null);
ok(manuales.every((m, i) => !m || horas[i] === valores[i + 1][ixHoras - 1]), 'no cambia ninguna hora puesta por el piloto');
if (!archivo) {
  ok(horas[0] === 2 && horas[1] === 1 && /^Automático: 2 h/.test(notasH[0]) && /^Automático: 1 h/.test(notasH[1]), 'dos vuelos del 5-may sin horas: 2 h y 1 h automáticas');
  ok(/2 vuelos el mismo día/.test(notasH[0]), 'nota con aviso de varios vuelos');
  ok(/4000 fotos/.test(notasH[3]) && /fuera de la pestaña FLOTA/.test(notasH[3]), 'Matrice 5T con 4000 fotos en 1 h: dos avisos');
  ok(horas[4] === '' && notasH[4] === '', 'fila vacía: no se toca');
  ok(horas[5] === '' && /Sin fecha válida/.test(notasH[5]), 'fila con fecha mala: aviso y sin horas');
  const libroUno = Object.values(E.libros).find(l => l.nombre === 'Libro de vuelo · Piloto Uno');
  const reg = libroUno.getSheetByName('Registro');
  ok(reg.celda(2, 1).v === '05/05/2025' && reg.celda(2, 3).v === '07:00' && reg.celda(3, 3).v === '09:00' && reg.celda(4, 6).v.startsWith('UAS 09'),
    'libro de Piloto Uno: horarios seguidos y Cauces → UAS 09');
  ok(libroUno.getSheetByName('Imprimir') && libroUno.getSheetByName('Añadidas a mano') && !libroUno.getSheetByName('Hoja 1'), 'pestañas Registro, Imprimir y Añadidas a mano');
  ok(!JSON.stringify(Object.values(libroUno.hojas.map(h => Object.values(h.celdas).map(c => c.v)))).includes('a@b.c'), 'el libro no lleva correos');
  // Fila añadida a mano por el piloto: entra en el libro y sobrevive a la siguiente ejecución.
  const man = libroUno.getSheetByName('Añadidas a mano');
  [['01/04/2025', 'Prácticas', '08:00', '09:00', 'Multirrotor · DJI Mavic 3 Enterprise', 'UAS 07', '1:00', '2', '0', 'VLOS', 'PIC', 'Entrenamiento']]
    .forEach((r, i) => r.forEach((v, j) => { man.celda(2 + i, j + 1).v = v; }));
  // El piloto corrige una hora automática a mano.
  hojaDatos.celda(2, ixHoras).v = 1.5;
  const pdfAntes = E.registro.pdf;
  G.generarLibros();
  const notas2 = hojaDatos.getRange(2, ixHoras, nf, 1).getNotes().map(r => r[0]);
  ok(hojaDatos.celda(2, ixHoras).v === 1.5 && !/^Automático/.test(notas2[0]), 'hora corregida a mano: se respeta y pierde la marca automática');
  ok(hojaDatos.celda(3, ixHoras).v === 1 && /^Automático/.test(notas2[1]), 'la otra sigue automática');
  const imp = libroUno.getSheetByName('Imprimir');
  ok(imp.celda(5, 2).v === 'Prácticas' && man.celda(2, 2).v === 'Prácticas', 'la fila a mano entra en el libro y no se borra');
  ok(E.registro.pdf === pdfAntes + 1, 'solo se rehace el PDF del libro que cambia');
  G.generarLibros();
  ok(E.registro.pdf === pdfAntes + 1, 'sin cambios: no se rehace ningún PDF');
}
if (!archivo) {
  ok(tabla.getSheetByName('PILOTOS') && E.registro.formularios === 1 && E.registro.disparadores.filter(d => d.h === 'lbAlCorregir' && d.origen).length === 1, 'crea PILOTOS, el Form de corrección y su activador enlazado a él');
  ok(tabla.hojas[0].nombre === 'Respuestas de formulario 1', 'todas las pestañas nuevas quedan detrás de la de respuestas');
  ok(E.registro.correos.length === 0, 'sin correos en PILOTOS: no se envía nada');
  const hp = tabla.getSheetByName('PILOTOS');
  [['Piloto Uno', 'uno.piloto@juntadeandalucia.es', 'Sí'], ['Piloto Dos', 'dos@gmail.com', '']].forEach((r, i) => r.forEach((v, j) => { hp.celda(2 + i, j + 1).v = v; }));
  G.generarLibros();
  const c1 = E.registro.correos;
  ok(c1.length === 1 && c1[0].to === 'uno.piloto@juntadeandalucia.es', 'un correo, solo a la cuenta oficial (la @gmail.com se descarta)');
  const enlaces = [...c1[0].htmlBody.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
  ok(enlaces.length === 1 && /20250505_B/.test(c1[0].htmlBody) && !/20250505_A/.test(c1[0].htmlBody), 'solo la misión que sigue automática lleva enlace (la corregida a mano no)');
  const q = new URL(enlaces[0]).searchParams;
  const llave = q.get('LLAVE');
  ok(/^[0-9a-f]{64}$/.test(llave) && q.get('MISIÓN') === '20250505_B', 'enlace relleno con misión y llave de 64 caracteres');
  ok(!JSON.stringify(E.registro.props).includes(llave), 'la llave no se guarda en claro');
  G.generarLibros();
  ok(E.registro.correos.length === 1, 'segunda ejecución: no repite el correo');
  let nResp = 0;
  const respuesta = (mision, ll, horas) => {
    const id = 'resp' + (++nResp);
    const r = { getId: () => id, getItemResponses: () => [['MISIÓN', mision], ['LLAVE', ll], ['HORAS DE VUELO', horas], ['COMENTARIO', '']]
      .map(([t, v]) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => v })) };
    const f = vm2("FormApp.openById(PropertiesService.getScriptProperties().getProperty('FORM_CORRECCION'))");
    (f.respuestas = f.respuestas || []).push(r);
    return r;
  };
  const enviar = (mision, ll, horas) => G.lbAlCorregir({ response: respuesta(mision, ll, horas) });
  const log = () => { const h = tabla.getSheetByName('Correcciones libro'); return h ? h.getRange(2, 7, h.getLastRow() - 1, 1).getValues().map(r => r[0]) : []; };
  enviar('20250505_B', 'f'.repeat(64), '2');
  ok(/llave no válida/.test(log().pop()) && hojaDatos.celda(3, ixHoras).v === 1, 'llave inventada: rechazada, no cambia nada');
  enviar('20250506_C', llave, '2');
  ok(/no corresponde/.test(log().pop()) && hojaDatos.celda(4, ixHoras).v === 2.5, 'misión cambiada en el enlace: rechazada');
  enviar('20250505_B', llave, 'mucho');
  ok(/horas no válidas/.test(log().pop()), 'horas no válidas: rechazada');
  enviar('20250505_B', llave, '0,75');
  ok(log().pop() === 'Aplicada' && hojaDatos.celda(3, ixHoras).v === 0.75 && /^Corregido por Piloto Uno/.test(hojaDatos.celda(3, ixHoras).nota), 'llave buena: aplica 0,75 h y anota quién corrigió');
  ok(E.registro.correos.some(c => /horas corregidas/.test(c.subject) && c.to === 'uno.piloto@juntadeandalucia.es'), 'correo de confirmación al piloto');
  enviar('20250505_B', llave, '3');
  ok(/enlace ya usado/.test(log().pop()) && hojaDatos.celda(3, ixHoras).v === 0.75, 'la misma llave otra vez: rechazada (un solo uso)');
  ok(/enlace ya usado/.test(E.registro.correos[E.registro.correos.length - 1].subject), 'correo al piloto: el enlace ya se usó');
  const libroUno2 = Object.values(E.libros).find(l => l.nombre === 'Libro de vuelo · Piloto Uno');
  ok(libroUno2.getSheetByName('Registro').celda(3, 7).v === '0:45', 'el libro se rehace con la corrección (0:45)');
  ok(!hojaDatos.getRange(2, ixHoras, 2, 1).getNotes().some(r => /mismo día/.test(r[0])), 'con las dos horas puestas a mano, desaparece el aviso de varios vuelos');
  const hc = tabla.getSheetByName('Correos libro');
  ok(hc && hc.getLastRow() >= 2 && /Aviso: 1 misiones/.test(hc.celda(2, 4).v), 'cada envío queda en la pestaña Correos libro');
  const nCorreos = E.registro.correos.length;
  G.diagnosticarCorreo();
  ok(E.registro.correos.length === nCorreos + 1 && !/href/.test(E.registro.correos[nCorreos].body || '') && E.registro.correos[nCorreos].to === 'uno.piloto@juntadeandalucia.es',
    'diagnosticarCorreo: un correo de prueba sin enlaces a cada piloto');
  // 20250505_B vuelve a automático: nuevo aviso con enlace nuevo; reenviarAvisos anula ese enlace y manda otro.
  hojaDatos.celda(3, ixHoras).v = ''; hojaDatos.celda(3, ixHoras).nota = '';
  G.generarLibros();
  const llaveDe = c => new URL([...c.htmlBody.matchAll(/href="([^"]+)"/g)][0][1].replace(/&amp;/g, '&')).searchParams.get('LLAVE');
  const avisosUno = () => E.registro.correos.filter(c => c.htmlBody && c.to === 'uno.piloto@juntadeandalucia.es');
  const l1 = llaveDe(avisosUno().pop());
  G.reenviarAvisos();
  const l2 = llaveDe(avisosUno().pop());
  ok(l1 !== l2 && avisosUno().length === 3, 'reenviarAvisos: manda un enlace nuevo');
  enviar('20250505_B', l1, '2');
  ok(/llave no válida/.test(log().pop()), 'reenviarAvisos: el enlace anterior deja de valer');
  // Si el activador no salta, procesarCorrecciones aplica las respuestas pendientes y lo vuelve a crear.
  vm2("ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'lbAlCorregir'; }).forEach(function (t) { ScriptApp.deleteTrigger(t); })");
  const pendiente = respuesta('20250505_B', l2, '2,25');  // enviada sin activador: nadie la procesa
  ok(hojaDatos.celda(3, ixHoras).v !== 2.25, 'sin activador, la respuesta queda pendiente');
  G.procesarCorrecciones();
  ok(hojaDatos.celda(3, ixHoras).v === 2.25 && E.registro.disparadores.filter(d => d.h === 'lbAlCorregir').length === 1, 'procesarCorrecciones: aplica la pendiente y recrea el activador');
  G.procesarCorrecciones();
  ok(log().filter(x => x === 'Aplicada').length === 2, 'procesarCorrecciones no repite respuestas ya procesadas');
  void pendiente;

}
const pdfs = E.registro.archivos.filter(a => a.tipo === 'pdf' && !a.borrado);
const pilotos = new Set(valores.slice(1).map(r => String(r[valores[0].indexOf('PILOTO')] || '').trim()).filter(Boolean));
ok(pdfs.length === pilotos.size, 'un PDF por piloto: ' + pdfs.length + ' de ' + pilotos.size);
ok(/format=pdf/.test(E.registro.ultimaUrl) && /portrait=false/.test(E.registro.ultimaUrl) && /size=A4/.test(E.registro.ultimaUrl), 'PDF en A4 apaisado');
ok(E.registro.archivos.filter(a => /^tmp · /.test(a.nombre)).every(a => a.borrado), 'las hojas temporales acaban en la papelera');
const avisos = tabla.getSheetByName('Avisos libro');
const nAvisos = avisos.getLastRow() - 2;
console.log('INFO  avisos: ' + nAvisos + ' · libros: ' + E.registro.creados.filter(n => /^Libro/.test(n)).length);
if (archivo) {
  const filasAv = avisos.getRange(3, 1, Math.max(nAvisos, 1), 6).getValues();
  const motivo = {};
  filasAv.forEach(r => { const k = String(r[5]).replace(/\d+/g, 'N').replace(/«[^»]*»/g, '«…»').slice(0, 70); motivo[k] = (motivo[k] || 0) + 1; });
  console.log('INFO  ' + JSON.stringify(motivo, null, 1));
}
// El script se publica apuntando a la tabla real con los correos apagados (primera ejecución sin avisos).
ok(correosPublicado === false, 'el script publicado no envía correos (LB.CORREOS = false)');
console.log(fallos ? fallos + ' FALLOS' : 'TODO OK');
process.exit(fallos ? 1 : 0);
