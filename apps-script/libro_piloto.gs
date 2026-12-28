/**
 * Geoportal RPAS AMAYA · Libro de vuelo de cada piloto (formato Apéndice M rev. 2 de AESA).
 *
 * Lee la tabla DATOS (las respuestas del Form) y, para cada piloto:
 *   - crea o actualiza su libro (una Google Sheet) en la carpeta LB.CARPETA_ID, subcarpeta <Piloto>;
 *   - genera el PDF listo para imprimir (A4 apaisado, 14 operaciones por página, totales y firma).
 * Nada se comparte: compartes tú la subcarpeta de cada piloto (una vez; el PDF nuevo hereda el permiso).
 * Ejecútalo con la cuenta dto.idi.amaya: los libros quedan en su Drive y los correos salen de ella.
 *
 * Reglas (acordadas el 25 y 26-dic-2026):
 *   - El piloto del Form es el piloto al mando (PIC). Siempre VLOS y de día.
 *   - Horas: las que indica el piloto en HORAS DE VUELO. Si la celda está vacía, el script pone
 *     3 h (un vuelo ese día) o 2 h la primera y 1 h cada una de las siguientes (varios vuelos ese
 *     día). Esas celdas quedan en cursiva gris con la nota «Automático». Si las cambias a mano,
 *     el script respeta tu valor.
 *   - Salida a las 09:00 hora local (08:00 si el día suma más de 6 h). Las misiones del mismo día
 *     van seguidas. Nunca antes del orto ni después del ocaso: si no cabe, la salida se adelanta
 *     hasta el orto. Horas en UTC (hh:mm).
 *   - Aterrizajes: 2 por hora de vuelo, de día.
 *   - Aeronave → registro según la pestaña FLOTA. «DJI Mavic 3 Enterprise» es el UAS 09 si el
 *     departamento es de Cauces; si no, el UAS 07.
 *   - Avisos (celda de horas en rojo con nota + pestaña «Avisos libro»): no cabe entre orto y
 *     ocaso · varios vuelos el mismo día con horas automáticas · las fotos piden más tiempo
 *     (NUMERO DE IMAGENES × 2 s) · aeronave fuera de la flota · fila sin fecha, piloto o punto.
 *
 * Qué escribe en la tabla DATOS: solo la columna HORAS DE VUELO (celdas vacías o automáticas,
 * su nota y su color), la pestaña «Avisos libro» y la pestaña «FLOTA» (si no existe). Nada más.
 * Las notas de esa columna son del script: una nota escrita a mano en ella se sustituye.
 * Las pestañas nuevas van al final: el geoportal lee la primera y no publica nada de esto.
 *
 * Instalación (una vez):
 *   1. Añade al Form la pregunta HORAS DE VUELO (respuesta corta, número, no obligatoria).
 *   2. En el Editor de secuencias de comandos del Form: + → Secuencia de comandos → nombre
 *      «libro_piloto» → pega este archivo → guarda. No toques Código.gs.
 *   3. Comprueba LB.SHEET_ID (abajo): primero la copia de prueba; después, la tabla DATOS real.
 *   4. Ejecuta «instalarLibros» y acepta los permisos (Sheets, Drive y conexión externa para el PDF).
 *      Crea la pestaña FLOTA, el activador diario (03:00) y genera los libros.
 * Uso: «generarLibros» cuando quieras (también tras corregir horas). «revisarLibros» comprueba
 * la instalación y escribe el diagnóstico en el Registro de ejecución.
 *
 * Avisos por correo y corrección por el piloto:
 *   - En la pestaña PILOTOS (privada, la crea «instalarLibros») pones el nombre de cada piloto tal
 *     como sale en el Form y su correo oficial (@juntadeandalucia.es). Solo se escribe a esos correos.
 *   - Cada misión con aviso recibe una llave aleatoria y un enlace al Form «Corrección de horas»,
 *     ya relleno con la misión y la llave. El correo sale una vez por llave, solo al piloto.
 *   - El Form no pide iniciar sesión. Al enviar, el script comprueba que la llave existe, que es de
 *     esa misión y que no se ha usado. Si todo cuadra, cambia HORAS DE VUELO, anula la llave, apunta
 *     el cambio en «Correcciones libro» y rehace el libro. Si no, lo rechaza y lo apunta.
 *   - La llave no caduca: solo deja de valer cuando se usa. Las llaves se guardan cifradas (SHA-256)
 *     en las propiedades del script, nunca en la tabla.
 */

const LB = {
  // Copia de prueba. Cuando la prueba sea correcta, pon el id de la tabla DATOS real:
  // 1Vy5PuzBZwBlg4r4mIK98eX0_NfDpTTRVkxvXL_tVGuw
  SHEET_ID: '1Vy5PuzBZwBlg4r4mIK98eX0_NfDpTTRVkxvXL_tVGuw',   // tabla DATOS real
  PESTANA: 'Respuestas de formulario 1',
  PESTANA_FLOTA: 'FLOTA',
  PESTANA_AVISOS: 'Avisos libro',
  // Carpeta de los libros (04_Libros_Vuelo_Pilotos, de dto.idi.amaya). Debe tener el acceso general «Restringido».
  CARPETA_ID: '1WZGvsfYxAXkvdaxM0quhrTr8dTCG2jjh',
  OPERADOR: 'Operador UAS AMAYA',
  ZONA: 'Europe/Madrid',
  HORAS_UN_VUELO: 3,
  HORAS_PRIMERO: 2,
  HORAS_SIGUIENTES: 1,
  ATERRIZAJES_POR_HORA: 2,
  SEGUNDOS_POR_FOTO: 2,
  FILAS_POR_PAGINA: 14,
  LAT_DEFECTO: 37.39,   // Sevilla, solo si una fila no tiene punto (sale aviso)
  LON_DEFECTO: -5.99,
  ROJO: '#f4c7c3',
  GRIS: '#6b7280',
  NOTA_AUTO: 'Automático',
  // Avisos por correo y corrección con enlace de un solo uso (26-dic-2026).
  CORREOS: false,                      // false: no se envía ningún correo
  DOMINIO: '@juntadeandalucia.es',     // solo se escribe a cuentas oficiales
  PESTANA_PILOTOS: 'PILOTOS',
  PESTANA_CORRECCIONES: 'Correcciones libro',
  TITULO_FORM: 'Corrección de horas · Libro de vuelo AMAYA',
};

/** Flota del Operador UAS AMAYA (Ed. 00). Se copia a la pestaña FLOTA la primera vez. */
const LB_FLOTA_INICIAL = [
  ['UAS 01', 'Dronetools DRONEQUAD', 'QUA', 'DTQ160529', 'Multirrotor', 'Dronetool Quad'],
  ['UAS 02', 'Dronetools PASSER', 'PAS', '16088DTFWX001', 'Ala volante', 'Dronetools Passer'],
  ['UAS 03', 'DJI Mavic 2 Enterprise Dual', 'M2E', '298DG2N001BPR1', 'Multirrotor', 'DJI Mavic 2 Enterprise dual'],
  ['UAS 04', 'Dronetools CONDOR', 'CON1', '16089DTCO17023', 'Multirrotor', 'Dronetools Condor IDi'],
  ['UAS 05', 'DJI Phantom 4 RTK', 'PH4', '0V2DJ8MRA40380', 'Multirrotor', 'DJI Phantom 4 RTK'],
  ['UAS 06', 'Dronetools CONDOR', 'CON2', '16089DTCO17029', 'Multirrotor', 'Dronetools Condor UGC'],
  ['UAS 07', 'DJI Mavic 3 Enterprise', 'M3E', '1581F5FHB22A70020B7N', 'Multirrotor', 'DJI Mavic 3 Enterprise'],
  ['UAS 08', 'DJI Mavic 3 Thermal', 'M3T', '1581F5FJD22B80BUY22', 'Multirrotor', 'DJI Mavic 3 Thermal'],
  ['UAS 09', 'DJI Mavic 3 Enterprise', 'M3E', '1581F5FHD23AS00DV94F', 'Multirrotor', 'DJI Mavic 3 Enterprise · Cauces'],
  ['UAS 10', 'DJI Mavic 3 Multiespectral', 'M3M', '1581F5FKC253S00DVCDW', 'Multirrotor', 'DJI Mavic 3 Multiespectral'],
  ['UAS 11', 'DJI Matrice 4 Enterprise', 'M4E', '1581F7FVC251700C3V46', 'Multirrotor', 'DJI Matrice 4 Enterprise'],
  ['UAS 12', 'DJI Matrice 4 Thermal', 'M4T1', '1581F7K3C263X00DCHSU', 'Multirrotor', 'DJI Matrice 4 Thermal 01 | DJI Matrice 4 Thermal'],
  ['UAS 13', 'DJI Matrice 4 Thermal', 'M4T2', '1581F7K3C263X00DT3NS', 'Multirrotor', 'DJI Matrice 4 Thermal 02'],
];
const LB_CABECERA_FLOTA = ['ID', 'Fabricante y modelo', 'Acrónimo', 'S/N', 'Configuración', 'Nombre en el Form'];

const LB_COLUMNAS = {
  marca: ['MARCA TEMPORAL'],
  nombre: ['NOMBRE DE LA MISION'],
  fecha: ['FECHA'],
  localidad: ['LOCALIDAD'],
  departamento: ['DEPARTAMENTO'],
  piloto: ['PILOTO'],
  aeronave: ['AERONAVE', 'DRONE', 'DRON'],
  fotos: ['NUMERO DE IMAGENES'],
  lat: ['LATITUD'],
  lon: ['LONGITUD'],
  horas: ['HORAS DE VUELO'],
};

// ===================================================================== entrada pública

/** Crea FLOTA y el activador diario, comprueba la instalación y genera los libros. */
function instalarLibros() {
  const ss = SpreadsheetApp.openById(LB.SHEET_ID);
  lbFlotaHoja_(ss);
  lbPilotosHoja_(ss);
  lbFormCorreccion_();
  const ya = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'generarLibros';
  });
  if (!ya) ScriptApp.newTrigger('generarLibros').timeBased().everyDays(1).atHour(3).inTimezone(LB.ZONA).create();
  revisarLibros();
  generarLibros();
}

/** Diagnóstico de la instalación (Registro de ejecución). */
function revisarLibros() {
  const ss = SpreadsheetApp.openById(LB.SHEET_ID);
  const hoja = ss.getSheetByName(LB.PESTANA);
  if (!hoja) throw new Error('No encuentro la pestaña «' + LB.PESTANA + '» en ' + ss.getName());
  const cab = hoja.getRange(1, 1, 1, hoja.getLastColumn()).getValues()[0];
  const ix = lbIndices_(cab);
  Object.keys(LB_COLUMNAS).forEach(function (k) {
    console.log((ix[k] === undefined ? '✗ falta ' : '✓ ') + LB_COLUMNAS[k][0]);
  });
  console.log('Tabla: ' + ss.getName() + (LB.SHEET_ID === '1Vy5PuzBZwBlg4r4mIK98eX0_NfDpTTRVkxvXL_tVGuw' ? ' (REAL)' : ' (prueba)'));
  console.log('Flota: ' + lbFlota_(ss).filas.length + ' aeronaves');
  const disparadores = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === 'generarLibros';
  }).length;
  console.log((disparadores ? '✓ ' : '✗ ') + 'activador diario de generarLibros: ' + disparadores);
  const correos = lbCorreosPilotos_(ss);
  console.log('Correos de pilotos válidos: ' + Object.keys(correos.validos).length +
    (correos.descartados.length ? ' · descartados (no son ' + LB.DOMINIO + '): ' + correos.descartados.join(', ') : ''));
  try {
    console.log('✓ Carpeta de libros: ' + lbCarpetaLibros_().getName() + ' (restringida)');
  } catch (err) {
    console.log('✗ ' + err.message);
  }
  console.log('Cuenta que ejecuta (dueña de los libros y remitente de los correos): ' + Session.getEffectiveUser().getEmail());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    console.log('Activador: ' + t.getHandlerFunction() + ' · ' + t.getEventType() + ' · origen ' + (t.getTriggerSourceId() || '-'));
  });
  const idForm = PropertiesService.getScriptProperties().getProperty('FORM_CORRECCION');
  console.log((idForm ? '✓ Form de corrección: ' + FormApp.openById(idForm).getPublishedUrl() : '✗ falta el Form de corrección') +
    ' · correos ' + (LB.CORREOS ? 'activados' : 'desactivados'));
}

/** Rellena las horas automáticas, escribe los avisos y genera los libros y sus PDF. */
function generarLibros() {
  const cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(30000)) throw new Error('Ya hay una generación de libros en marcha.');
  try {
    const raiz = lbCarpetaLibros_();  // primero: si la carpeta es pública, no se toca nada
    const ss = SpreadsheetApp.openById(LB.SHEET_ID);
    const hoja = ss.getSheetByName(LB.PESTANA);
    if (!hoja) throw new Error('No encuentro la pestaña «' + LB.PESTANA + '».');
    const flota = lbFlota_(ss);
    const nf = hoja.getLastRow() - 1;
    const nc = hoja.getLastColumn();
    const cab = hoja.getRange(1, 1, 1, nc).getValues()[0];
    const ix = lbIndices_(cab);
    if (ix.horas === undefined) {
      throw new Error('Falta la columna HORAS DE VUELO. Añade al Form la pregunta HORAS DE VUELO (respuesta corta, número, no obligatoria).');
    }
    ['nombre', 'fecha', 'piloto', 'aeronave'].forEach(function (k) {
      if (ix[k] === undefined) throw new Error('Falta la columna ' + LB_COLUMNAS[k][0]);
    });
    if (nf < 1) { lbEscribirAvisos_(ss, []); return; }
    const datos = hoja.getRange(2, 1, nf, nc).getValues();
    const celdas = hoja.getRange(2, ix.horas + 1, nf, 1);
    const notas = celdas.getNotes();

    const res = lbProcesar_(datos, notas, ix, flota);

    celdas.setValues(res.columna.valores);
    celdas.setNotes(res.columna.notas);
    celdas.setBackgrounds(res.columna.fondos);
    celdas.setFontStyles(res.columna.estilos);
    celdas.setFontColors(res.columna.colores);
    lbEscribirAvisos_(ss, res.avisos);
    SpreadsheetApp.flush();
    try {
      lbEnviarAvisos_(ss, res.misiones);
    } catch (err) {
      console.log('No se pudieron enviar los avisos por correo: ' + err.message);
    }

    Object.keys(res.porPiloto).sort().forEach(function (piloto) {
      lbLibroPiloto_(raiz, piloto, res.porPiloto[piloto]);
    });
    console.log('Libros: ' + Object.keys(res.porPiloto).length + ' · avisos: ' + res.avisos.length);
  } finally {
    cerrojo.releaseLock();
  }
}

// ===================================================================== reglas (puras)

/**
 * Calcula horas, horarios y avisos de todas las filas.
 * datos: filas sin cabecera; notas: notas de la columna HORAS DE VUELO ([[nota], …]).
 */
function lbProcesar_(datos, notas, ix, flota) {
  const col = { valores: [], notas: [], fondos: [], estilos: [], colores: [] };
  const avisos = [];
  const misiones = [];
  const grupos = {};

  datos.forEach(function (fila, i) {
    const valorHoras = fila[ix.horas];
    const nota = String((notas[i] && notas[i][0]) || '');
    const manual = lbEsManual_(valorHoras, nota);
    const m = {
      fila: i + 2,
      clave: lbClaveMision_(ix.marca === undefined ? '' : fila[ix.marca], fila[ix.nombre]),
      nombre: lbTexto_(fila[ix.nombre]),
      fecha: lbFecha_(fila[ix.fecha]),
      lugar: ix.localidad === undefined ? '' : lbTexto_(fila[ix.localidad]),
      departamento: ix.departamento === undefined ? '' : lbTexto_(fila[ix.departamento]),
      piloto: lbTexto_(fila[ix.piloto]),
      aeronave: lbTexto_(fila[ix.aeronave]),
      fotos: ix.fotos === undefined ? null : lbNumero_(fila[ix.fotos]),
      lat: ix.lat === undefined ? null : lbNumero_(fila[ix.lat]),
      lon: ix.lon === undefined ? null : lbNumero_(fila[ix.lon]),
      horas: manual ? lbHoras_(valorHoras) : null,
      valorOriginal: valorHoras,
      notaOriginal: nota,
      manual: manual,
      avisos: [],
    };
    misiones.push(m);
    if (!m.nombre && !m.fecha && !m.piloto) return;  // fila vacía
    if (manual && m.horas === null) m.avisos.push('No entiendo las horas «' + valorHoras + '». Escribe un número (p. ej. 2,5)');
    if (!m.fecha) { m.avisos.push('Sin fecha válida: no entra en el libro'); return; }
    if (!m.piloto) { m.avisos.push('Sin piloto: no entra en ningún libro'); return; }
    if (!lbPuntoValido_(m.lat, m.lon)) {
      m.avisos.push('Sin LATITUD/LONGITUD válidas: orto y ocaso calculados para Sevilla');
      m.lat = LB.LAT_DEFECTO; m.lon = LB.LON_DEFECTO;
    }
    m.uas = lbUas_(m.aeronave, m.departamento, flota);
    if (!m.uas) m.avisos.push('Aeronave «' + m.aeronave + '» fuera de la pestaña FLOTA: el libro la deja sin registro');
    const clave = m.piloto + '|' + m.fecha.y + '-' + m.fecha.m + '-' + m.fecha.d;
    (grupos[clave] = grupos[clave] || []).push(m);
  });

  Object.keys(grupos).forEach(function (k) { lbPlanificarDia_(grupos[k]); });

  const porPiloto = {};
  misiones.forEach(function (m) {
    // Columna HORAS DE VUELO: valor, nota, color.
    let valor = m.valorOriginal, nota = '', estilo = 'normal', color = '#000000';
    if (m.planificada && !m.manual) {
      valor = m.horas;
      nota = LB.NOTA_AUTO + ': ' + lbNumeroTexto_(m.horas) + ' h (regla por defecto). Cámbialo si conoces las horas reales.';
      estilo = 'italic'; color = LB.GRIS;
    } else if (m.manual) {
      // Conserva la marca de quién corrigió con su enlace; los avisos se recalculan.
      const marca = m.notaOriginal.split('\n').filter(function (l) { return /^Corregido por /.test(l); });
      nota = marca.join('\n');
    } else if (!m.planificada) {
      valor = m.valorOriginal === undefined ? '' : m.valorOriginal;  // fila no válida: no se rellena
    }
    if (m.avisos.length) {
      nota = (nota ? nota + '\n' : '') + m.avisos.map(function (a) { return '⚠ ' + a; }).join('\n');
      m.avisos.forEach(function (a) {
        avisos.push([m.fecha ? lbFechaTexto_(m.fecha) : '', m.piloto, m.fila, m.nombre, m.horas === null ? '' : m.horas, a]);
      });
    }
    col.valores.push([valor]);
    col.notas.push([nota]);
    col.fondos.push([m.avisos.length ? LB.ROJO : null]);
    col.estilos.push([estilo]);
    col.colores.push([color]);
    if (m.planificada) (porPiloto[m.piloto] = porPiloto[m.piloto] || []).push(lbOperacion_(m, flota));
  });
  Object.keys(porPiloto).forEach(function (p) { porPiloto[p].sort(lbOrdenOperaciones_); });
  return { columna: col, avisos: avisos, porPiloto: porPiloto, misiones: misiones };
}

/** Manual si la celda tiene dato y no es un valor automático intacto. */
function lbEsManual_(valor, nota) {
  if (valor === '' || valor === null || valor === undefined) return false;
  const auto = nota.match(new RegExp('^' + LB.NOTA_AUTO + ': ([0-9]+(?:[.,][0-9]+)?) h'));
  if (!auto) return true;
  const h = lbHoras_(valor);
  return h === null || Math.abs(h - Number(auto[1].replace(',', '.'))) > 1e-9;
}

/** Horas, salida y llegada de los vuelos de un piloto en un día (en el orden de la tabla). */
function lbPlanificarDia_(grupo) {
  const n = grupo.length;
  const hayAuto = grupo.some(function (m) { return m.horas === null; });
  grupo.forEach(function (m, i) {
    m.auto = m.horas === null;
    if (m.horas === null) m.horas = n === 1 ? LB.HORAS_UN_VUELO : (i === 0 ? LB.HORAS_PRIMERO : LB.HORAS_SIGUIENTES);
  });
  const total = grupo.reduce(function (s, m) { return s + m.horas; }, 0);
  const f = grupo[0].fecha, p = grupo[0];
  const orto = lbRedondearMinuto_(lbSol_(f, p.lat, p.lon, true), 1);
  const ocaso = lbRedondearMinuto_(lbSol_(f, p.lat, p.lon, false), -1);
  const base = Date.UTC(f.y, f.m - 1, f.d, total > 6 ? 8 : 9) - lbDesfase_(f) * 3600000;
  const totalMs = Math.round(total * 3600000);
  let ini = Math.max(base, orto);
  if (ini + totalMs > ocaso) ini = Math.max(orto, ocaso - totalMs);
  if (totalMs > ocaso - orto) {
    grupo.forEach(function (m) {
      m.avisos.push('Las horas del día (' + lbNumeroTexto_(total) + ' h) no caben entre el orto (' + lbHoraLocal_(orto, f) +
        ') y el ocaso (' + lbHoraLocal_(ocaso, f) + '): corrige las horas');
    });
  }
  if (n > 1 && hayAuto) {
    grupo.forEach(function (m) {
      if (m.auto) m.avisos.push(n + ' vuelos el mismo día con horas por defecto: revisa las horas');
    });
  }
  let t = ini;
  grupo.forEach(function (m) {
    const fin = Math.min(t + Math.round(m.horas * 3600000), ocaso);
    m.salida = t; m.llegada = Math.max(fin, t); m.minutos = Math.round((m.llegada - t) / 60000);
    m.aterrizajes = Math.round(LB.ATERRIZAJES_POR_HORA * m.minutos / 60);
    m.recortada = m.minutos < Math.round(m.horas * 60);
    if (m.fotos && m.fotos > 0) {
      const minimo = Math.ceil(m.fotos * LB.SEGUNDOS_POR_FOTO / 60);
      if (minimo > m.horas * 60) {
        m.avisos.push(m.fotos + ' fotos piden al menos ' + lbDuracion_(minimo) + ' en el aire y hay ' +
          lbDuracion_(Math.round(m.horas * 60)) + ': corrige las horas');
      }
    }
    m.planificada = true;
    t = m.llegada;
  });
}

/** Fila del libro (columnas del Apéndice M) a partir de una misión planificada. */
function lbOperacion_(m, flota) {
  const a = m.uas ? flota.porId[m.uas] : null;
  const obs = [m.nombre];
  if (!a) obs.push('Registro pendiente (' + m.aeronave + ')');
  if (m.recortada) obs.push('Tiempo recortado al ocaso');
  return {
    orden: m.salida,
    fecha: lbFechaTexto_(m.fecha),
    lugar: m.lugar || m.nombre,
    salida: lbHoraUTC_(m.salida),
    llegada: lbHoraUTC_(m.llegada),
    rpas: a ? a.configuracion + ' · ' + a.modelo : m.aeronave,
    registro: a ? a.id + ' · ' + a.sn : '',
    minutos: m.minutos,
    diurnos: m.aterrizajes,
    nocturnos: 0,
    actividad: 'VLOS',
    funcion: 'PIC',
    observaciones: obs.join(' · '),
    origen: m.manual ? 'Piloto' : 'Automático',
  };
}

function lbOrdenOperaciones_(a, b) { return a.orden - b.orden; }

/** Páginas de FILAS_POR_PAGINA con totales de página, anteriores y acumulado. */
function lbPaginas_(ops) {
  const FUNCIONES = ['PIC', 'COPILOTO', 'SPIC', 'SP', 'INSTRUCTOR'];
  const cero = function () { return { minutos: 0, diurnos: 0, nocturnos: 0, funcion: [0, 0, 0, 0, 0] }; };
  const paginas = [];
  let antes = cero();
  for (let i = 0; i < Math.max(ops.length, 1); i += LB.FILAS_POR_PAGINA) {
    const filas = ops.slice(i, i + LB.FILAS_POR_PAGINA);
    const pag = cero();
    filas.forEach(function (o) {
      pag.minutos += o.minutos; pag.diurnos += o.diurnos; pag.nocturnos += o.nocturnos;
      const k = FUNCIONES.indexOf(o.funcion);
      pag.funcion[k < 0 ? 0 : k] += o.minutos;
    });
    const acum = {
      minutos: antes.minutos + pag.minutos, diurnos: antes.diurnos + pag.diurnos, nocturnos: antes.nocturnos + pag.nocturnos,
      funcion: antes.funcion.map(function (v, k) { return v + pag.funcion[k]; }),
    };
    paginas.push({ filas: filas, pagina: pag, anteriores: antes, acumulado: acum });
    antes = acum;
  }
  return paginas;
}

// ===================================================================== sol y horas

/** Orto (salida=true) u ocaso del día f en (lat, lon), en ms UTC. Algoritmo NOAA, cenit 90,833º. */
function lbSol_(f, lat, lon, salida) {
  const rad = Math.PI / 180;
  const n = Math.round((Date.UTC(f.y, f.m - 1, f.d) - Date.UTC(f.y, 0, 0)) / 86400000);
  const lng = lon / 15;
  const t = n + ((salida ? 6 : 18) - lng) / 24;
  const M = 0.9856 * t - 3.289;
  const L = lbMod_(M + 1.916 * Math.sin(M * rad) + 0.020 * Math.sin(2 * M * rad) + 282.634, 360);
  let RA = lbMod_(Math.atan(0.91764 * Math.tan(L * rad)) / rad, 360);
  RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
  const sd = 0.39782 * Math.sin(L * rad), cd = Math.cos(Math.asin(sd));
  const ch = (Math.cos(90.833 * rad) - sd * Math.sin(lat * rad)) / (cd * Math.cos(lat * rad));
  const H = (salida ? 360 - Math.acos(ch) / rad : Math.acos(ch) / rad) / 15;
  const ut = lbMod_(H + RA - 0.06571 * t - 6.622 - lng, 24);
  return Date.UTC(f.y, f.m - 1, f.d) + ut * 3600000;
}

/** Horas de diferencia de la hora oficial peninsular con UTC (+1 invierno, +2 verano, normas UE). */
function lbDesfase_(f) {
  const ultimoDomingo = function (mes) {  // mes 1-12
    const d = new Date(Date.UTC(f.y, mes, 0));
    return d.getUTCDate() - d.getUTCDay();
  };
  const t = Date.UTC(f.y, f.m - 1, f.d, 12);
  const inicio = Date.UTC(f.y, 2, ultimoDomingo(3), 1);
  const fin = Date.UTC(f.y, 9, ultimoDomingo(10), 1);
  return t >= inicio && t < fin ? 2 : 1;
}

function lbRedondearMinuto_(ms, sentido) {
  const m = ms / 60000;
  return (sentido > 0 ? Math.ceil(m - 1e-9) : Math.floor(m + 1e-9)) * 60000;
}

function lbMod_(a, b) { return ((a % b) + b) % b; }

// ===================================================================== lectura de valores

function lbIndices_(cabecera) {
  const ix = {};
  const norm = cabecera.map(lbNormal_);
  Object.keys(LB_COLUMNAS).forEach(function (k) {
    for (let j = 0; j < LB_COLUMNAS[k].length; j++) {
      const p = norm.indexOf(LB_COLUMNAS[k][j]);
      if (p >= 0) { ix[k] = p; break; }
    }
  });
  return ix;
}

function lbNormal_(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function lbTexto_(v) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim(); }

function lbNumero_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const t = lbTexto_(v).replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** Horas en decimal: 2 · 2,5 · 2.5 · 2:30 · 2 h · 2h30. null si no se entiende o no es positivo. */
function lbHoras_(v) {
  if (lbEsFecha_(v)) return null;
  if (typeof v === 'number') return v > 0 && v <= 24 ? v : null;
  const t = lbTexto_(v).toLowerCase().replace(/\s/g, '');
  let m = t.match(/^(\d+)(?::|h)(\d{1,2})(?:min|m)?$/);
  if (m && Number(m[2]) < 60) { const h = Number(m[1]) + Number(m[2]) / 60; return h > 0 && h <= 24 ? h : null; }
  m = t.match(/^(\d+(?:[.,]\d+)?)(?:h|horas?)?$/);
  if (m) { const h = Number(m[1].replace(',', '.')); return h > 0 && h <= 24 ? h : null; }
  return null;
}

/** {y, m, d} desde una fecha de la Sheet (Date, «d/m/aaaa» o «aaaa-mm-dd»). */
function lbFecha_(v) {
  if (lbEsFecha_(v) && !isNaN(v.getTime())) {
    const s = Utilities.formatDate(v, LB.ZONA, 'yyyy-MM-dd').split('-');
    return { y: Number(s[0]), m: Number(s[1]), d: Number(s[2]) };
  }
  const t = lbTexto_(v);
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return lbFechaValida_(Number(m[3]), Number(m[2]), Number(m[1]));
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return lbFechaValida_(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

function lbEsFecha_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function lbFechaValida_(y, m, d) {
  const x = new Date(Date.UTC(y, m - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? { y: y, m: m, d: d } : null;
}

function lbPuntoValido_(lat, lon) {
  return lat !== null && lon !== null && lat > 35 && lat < 39.5 && lon > -8 && lon < -1;
}

// ===================================================================== flota

function lbFlotaHoja_(ss) {
  let h = ss.getSheetByName(LB.PESTANA_FLOTA);
  if (!h) {
    h = lbPestanaNueva_(ss, LB.PESTANA_FLOTA);
    h.getRange(1, 1, 1, LB_CABECERA_FLOTA.length).setValues([LB_CABECERA_FLOTA]).setFontWeight('bold');
    h.getRange(2, 1, LB_FLOTA_INICIAL.length, LB_CABECERA_FLOTA.length).setValues(LB_FLOTA_INICIAL);
    h.setFrozenRows(1);
    h.getRange(LB_FLOTA_INICIAL.length + 3, 1).setValue(
      'Columna F: nombres del Form que corresponden a cada aeronave, separados por «|». El «DJI Mavic 3 Enterprise» va al UAS 09 si el departamento es de Cauces.');
  }
  return h;
}

/** Flota desde la pestaña FLOTA (o la inicial si aún no existe). */
function lbFlota_(ss) {
  const h = ss ? ss.getSheetByName(LB.PESTANA_FLOTA) : null;
  const filas = h && h.getLastRow() > 1 ?
    h.getRange(2, 1, h.getLastRow() - 1, 6).getValues().filter(function (f) { return /^UAS \d+/.test(lbTexto_(f[0])); }) :
    LB_FLOTA_INICIAL;
  return lbIndiceFlota_(filas);
}

function lbIndiceFlota_(filas) {
  const porId = {}, porNombre = {};
  filas.forEach(function (f) {
    const a = { id: lbTexto_(f[0]), modelo: lbTexto_(f[1]), sn: lbTexto_(f[3]), configuracion: lbTexto_(f[4]) || 'Multirrotor' };
    porId[a.id] = a;
    lbTexto_(f[5]).split('|').forEach(function (nombre) {
      const k = lbNormal_(nombre);
      if (k && !porNombre[k]) porNombre[k] = a.id;
    });
  });
  return { filas: filas, porId: porId, porNombre: porNombre };
}

function lbUas_(aeronave, departamento, flota) {
  const k = lbNormal_(aeronave);
  if (!k) return null;
  if (k === 'DJI MAVIC 3 ENTERPRISE' && /CAUCE/.test(lbNormal_(departamento))) {
    return flota.porNombre['DJI MAVIC 3 ENTERPRISE · CAUCES'] || null;
  }
  return flota.porNombre[k] || null;
}

// ===================================================================== escritura

function lbEscribirAvisos_(ss, avisos) {
  let h = ss.getSheetByName(LB.PESTANA_AVISOS);
  if (!h) h = lbPestanaNueva_(ss, LB.PESTANA_AVISOS);
  h.clear();
  const ahora = Utilities.formatDate(new Date(), LB.ZONA, 'dd/MM/yyyy HH:mm');
  h.getRange(1, 1).setValue('Avisos del libro de piloto · ' + ahora + ' · corrige las horas en «' + LB.PESTANA +
    '» (columna HORAS DE VUELO) y ejecuta generarLibros').setFontWeight('bold');
  const cab = ['Fecha', 'Piloto', 'Fila', 'Misión', 'Horas', 'Aviso'];
  h.getRange(2, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#ececec');
  if (avisos.length) h.getRange(3, 1, avisos.length, cab.length).setValues(avisos);
  else h.getRange(3, 1).setValue('Sin avisos');
  h.setFrozenRows(2);
}

/** Pestaña nueva SIEMPRE al final: el geoportal publica la primera pestaña de la tabla DATOS. */
function lbPestanaNueva_(ss, nombre) {
  return ss.insertSheet(nombre, ss.getSheets().length);
}

function lbCarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

/** Carpeta de los libros. Se niega a usarla si cualquiera con el enlace puede abrirla. */
function lbCarpetaLibros_() {
  const c = DriveApp.getFolderById(LB.CARPETA_ID);
  const acceso = c.getSharingAccess();
  if (acceso === DriveApp.Access.ANYONE || acceso === DriveApp.Access.ANYONE_WITH_LINK) {
    throw new Error('La carpeta «' + c.getName() + '» es pública (' + acceso + '). Todo lo que hay dentro lo vería cualquiera con el enlace. ' +
      'Cámbiala a «Restringido» en Compartir → Acceso general y vuelve a ejecutar. No se ha creado ningún libro.');
  }
  return c;
}

/** Libro (Sheet) y PDF de un piloto dentro de su carpeta. */
function lbLibroPiloto_(raiz, piloto, opsAuto) {
  const carpeta = lbCarpeta_(raiz, piloto);
  const nombre = 'Libro de vuelo · ' + piloto;
  const it = carpeta.getFilesByName(nombre);
  let libro;
  if (it.hasNext()) libro = SpreadsheetApp.openById(it.next().getId());
  else {
    libro = SpreadsheetApp.create(nombre);
    DriveApp.getFileById(libro.getId()).moveTo(carpeta);
  }
  const ops = opsAuto.concat(lbOperacionesManuales_(libro)).sort(lbOrdenOperaciones_);
  lbHojaRegistro_(libro, opsAuto);
  const paginas = lbPaginas_(ops);
  // Imprimir y el PDF solo se rehacen si cambia el contenido (más rápido y sin llenar la papelera).
  const huella = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(paginas)));
  const props = PropertiesService.getScriptProperties();
  const claveHuella = 'PDF_' + lbNormal_(piloto).replace(/[^A-Z0-9]/g, '_');
  if (props.getProperty(claveHuella) === huella && carpeta.getFilesByName(nombre + '.pdf').hasNext() &&
      libro.getSheetByName('Imprimir')) return;
  const hojaImprimir = lbHoja_(libro, 'Imprimir', 2);
  hojaImprimir.clear();
  hojaImprimir.getRange(1, 1, hojaImprimir.getMaxRows(), hojaImprimir.getMaxColumns()).breakApart();
  const filasNecesarias = paginas.length * 23;
  if (hojaImprimir.getMaxRows() < filasNecesarias) {
    hojaImprimir.insertRowsAfter(hojaImprimir.getMaxRows(), filasNecesarias - hojaImprimir.getMaxRows());
  }
  paginas.forEach(function (p, k) { lbDibujarPagina_(hojaImprimir, 1 + k * 23, p, k + 1, paginas.length, piloto); });
  const sobrante = libro.getSheetByName('Hoja 1') || libro.getSheetByName('Sheet1');
  if (sobrante && libro.getSheets().length > 1) libro.deleteSheet(sobrante);
  SpreadsheetApp.flush();
  lbPdf_(carpeta, piloto, paginas, nombre);
  props.setProperty(claveHuella, huella);
}

function lbHoja_(libro, nombre, posicion) {
  return libro.getSheetByName(nombre) || libro.insertSheet(nombre, Math.min(posicion, libro.getSheets().length));
}

const LB_CAB_REGISTRO = ['Fecha', 'Lugar de operación', 'Salida (UTC)', 'Llegada (UTC)', 'RPAS', 'Registro', 'Tiempo de vuelo',
  'Aterrizajes día', 'Aterrizajes noche', 'Actividad', 'Función', 'Observaciones', 'Horas indicadas por'];

function lbHojaRegistro_(libro, ops) {
  const h = lbHoja_(libro, 'Registro', 0);
  h.clear();
  h.getRange(1, 1, 1, LB_CAB_REGISTRO.length).setValues([LB_CAB_REGISTRO]).setFontWeight('bold').setBackground('#ececec');
  h.setFrozenRows(1);
  if (ops.length) {
    h.getRange(2, 1, ops.length, LB_CAB_REGISTRO.length).setNumberFormat('@').setValues(ops.map(function (o) {
      return [o.fecha, o.lugar, o.salida, o.llegada, o.rpas, o.registro, lbDuracion_(o.minutos), String(o.diurnos),
        String(o.nocturnos), o.actividad, o.funcion, o.observaciones, o.origen];
    }));
  }
  h.getRange(ops.length + 3, 1).setValue('Esta pestaña se rehace sola desde la tabla DATOS. Para operaciones que no estén en el geoportal usa «Añadidas a mano».');
  const manual = libro.getSheetByName('Añadidas a mano') || libro.insertSheet('Añadidas a mano');
  if (manual.getLastRow() === 0) {
    manual.getRange(1, 1, 1, 12).setValues([['Fecha (dd/mm/aaaa)', 'Lugar de operación', 'Salida UTC (hh:mm)', 'Llegada UTC (hh:mm)',
      'RPAS', 'Registro', 'Tiempo (h:mm)', 'Aterrizajes día', 'Aterrizajes noche', 'Actividad (VLOS…)',
      'Función (PIC, COPILOTO, SPIC, SP, INSTRUCTOR)', 'Observaciones']]).setFontWeight('bold').setBackground('#ececec');
    manual.setFrozenRows(1);
    manual.getRange(2, 1, 999, 12).setNumberFormat('@');
  }
}

/** Filas que el piloto escribe a mano en «Añadidas a mano». El script nunca las borra. */
function lbOperacionesManuales_(libro) {
  const h = libro.getSheetByName('Añadidas a mano');
  if (!h || h.getLastRow() < 2) return [];
  return h.getRange(2, 1, h.getLastRow() - 1, 12).getDisplayValues().map(function (f) {
    const fecha = lbFecha_(f[0]);
    if (!fecha) return null;
    const min = lbMinutos_(f[6]);
    const sal = /^\d{1,2}:\d{2}$/.test(f[2]) ? f[2].padStart(5, '0') : '';
    return {
      orden: Date.UTC(fecha.y, fecha.m - 1, fecha.d) + (sal ? lbMinutos_(sal) * 60000 : 0),
      fecha: lbFechaTexto_(fecha), lugar: f[1], salida: sal, llegada: f[3], rpas: f[4], registro: f[5],
      minutos: min, diurnos: Number(f[7]) || 0, nocturnos: Number(f[8]) || 0, actividad: f[9] || 'VLOS',
      funcion: lbNormal_(f[10]) || 'PIC', observaciones: f[11], origen: 'A mano',
    };
  }).filter(function (o) { return o; });
}

function lbMinutos_(t) {
  const m = String(t || '').trim().match(/^(\d+):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

// ===================================================================== página AESA

const LB_ANCHOS = [72, 190, 46, 50, 140, 128, 52, 40, 40, 84, 50, 50, 52, 50, 62, 118];

/** Una página del libro (23 filas) a partir de la fila r0. */
function lbDibujarPagina_(h, r0, p, num, total, piloto) {
  LB_ANCHOS.forEach(function (w, i) { h.setColumnWidth(i + 1, w); });
  const R = function (fila, col, nf, nc) { return h.getRange(r0 + fila - 1, col, nf || 1, nc || 1); };
  const t = function (m) { return lbDuracion_(m); };
  const fuente = R(1, 1, 23, 16).setFontFamily('Arial').setFontSize(7).setVerticalAlignment('middle').setWrap(true);
  void fuente;
  R(1, 1, 1, 10).merge().setValue('LIBRO DE VUELO DEL PILOTO REMOTO · RPAS').setFontSize(12).setFontWeight('bold');
  R(1, 11, 1, 6).merge().setValue('Titular: ' + piloto + ' · Volumen 1').setHorizontalAlignment('right').setFontSize(9);
  R(2, 1, 1, 10).merge().setValue('Formato del Apéndice M (rev. 2) de AESA · ' + LB.OPERADOR).setFontColor('#333333');
  R(2, 11, 1, 6).merge().setValue('Página ' + num + ' de ' + total).setHorizontalAlignment('right').setFontSize(9);
  const cab = R(3, 1, 2, 16).setFontWeight('bold').setHorizontalAlignment('center').setBackground('#ececec').setFontSize(6.5);
  void cab;
  [[1, 'FECHA (dd/mm/aaaa)'], [2, 'LUGAR DE OPERACIÓN o desde / hacia'], [7, 'TIEMPO DE VUELO (hh:mm)'],
    [10, 'ACTIVIDAD Y CONDICIONES OPERACIONALES'], [16, 'OBSERVACIONES Y ANOTACIONES']].forEach(function (c) {
    R(3, c[0], 2, 1).merge().setValue(c[1]);
  });
  R(3, 3, 1, 2).merge().setValue('HORAS (UTC)');
  R(3, 5, 1, 2).merge().setValue('RPAS');
  R(3, 8, 1, 2).merge().setValue('ATERRIZAJES');
  R(3, 11, 1, 5).merge().setValue('FUNCIÓN DEL PILOTO · HORAS');
  R(4, 3, 1, 2).setValues([['SALIDA', 'LLEGADA']]);
  R(4, 5, 1, 2).setValues([['CATEGORÍA, MARCA, MODELO', 'REGISTRO']]);
  R(4, 8, 1, 2).setValues([['DÍA', 'NOCHE']]);
  R(4, 11, 1, 5).setValues([['PILOTO AL MANDO', 'COPILOTO', 'ALUMNO PILOTO AL MANDO', 'ALUMNO PILOTO', 'INSTRUCTOR /\nEXAMINADOR']]);
  const FUNCIONES = ['PIC', 'COPILOTO', 'SPIC', 'SP', 'INSTRUCTOR'];
  const filas = [];
  for (let i = 0; i < LB.FILAS_POR_PAGINA; i++) {
    const o = p.filas[i];
    if (!o) { filas.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']); continue; }
    const fn = ['', '', '', '', ''];
    const k = FUNCIONES.indexOf(o.funcion);
    fn[k < 0 ? 0 : k] = t(o.minutos);
    filas.push([o.fecha, o.lugar, o.salida, o.llegada, o.rpas, o.registro, t(o.minutos), String(o.diurnos), String(o.nocturnos),
      o.actividad].concat(fn, [o.observaciones]));
  }
  R(5, 1, LB.FILAS_POR_PAGINA, 16).setNumberFormat('@').setValues(filas);
  R(5, 3, LB.FILAS_POR_PAGINA, 2).setHorizontalAlignment('center');
  R(5, 7, LB.FILAS_POR_PAGINA, 3).setHorizontalAlignment('right');
  R(5, 10, LB.FILAS_POR_PAGINA, 1).setHorizontalAlignment('center');
  R(5, 11, LB.FILAS_POR_PAGINA, 5).setHorizontalAlignment('right');
  R(5, 5, LB.FILAS_POR_PAGINA, 2).setFontSize(6);
  R(5, 16, LB.FILAS_POR_PAGINA, 1).setFontSize(6);
  [['TOTAL DE ESTA PÁGINA', p.pagina], ['TOTAL DESDE PÁGINAS ANTERIORES', p.anteriores], ['TOTAL ACUMULADO', p.acumulado]].forEach(function (x, j) {
    const f = 5 + LB.FILAS_POR_PAGINA + j;
    R(f, 1, 1, 6).merge().setValue(x[0]).setHorizontalAlignment('right');
    R(f, 7, 1, 3).setNumberFormat('@').setValues([[t(x[1].minutos), String(x[1].diurnos), String(x[1].nocturnos)]]).setHorizontalAlignment('right');
    R(f, 11, 1, 5).setNumberFormat('@').setValues([x[1].funcion.map(t)]).setHorizontalAlignment('right');
    R(f, 1, 1, 16).setFontWeight('bold').setBackground('#f6f6f6');
    R(f, 10).setBackground('#dddddd');
    R(f, 16).setBackground('#dddddd');
  });
  const pie = 5 + LB.FILAS_POR_PAGINA + 3;
  R(pie, 1, 1, 10).merge().setValue('Actividad: VLOS visual · EVLOS visual extendido · BVLOS más allá del alcance visual · N nocturno · ' +
    'EU entorno urbano · EAC espacio aéreo controlado · FIZ zona de información de vuelo · EV entrenamiento en vuelo · ' +
    'ES entrenador sintético. Funciones: SPIC alumno piloto al mando · SP alumno piloto. Horas en UTC (hh:mm).').setFontSize(6);
  R(pie, 11, 1, 6).merge().setValue('Certifico que todo lo anotado es verdad\n\nFirma del piloto: ______________________')
    .setHorizontalAlignment('center').setFontSize(7.5);
  R(3, 1, 2 + LB.FILAS_POR_PAGINA + 3, 16).setBorder(true, true, true, true, true, true, '#333333', SpreadsheetApp.BorderStyle.SOLID);
  h.setRowHeight(r0, 26);
  h.setRowHeights(r0 + 2, 2, 30);
  h.setRowHeights(r0 + 4, LB.FILAS_POR_PAGINA, 30);
  h.setRowHeights(r0 + 4 + LB.FILAS_POR_PAGINA, 3, 20);
  h.setRowHeight(pie + r0 - 1, 52);
  if (r0 + 22 <= h.getMaxRows()) h.setRowHeight(r0 + 22, 14);
}

/** PDF del libro: una hoja temporal por página, exportada en A4 apaisado, ajustada al ancho. */
function lbPdf_(carpeta, piloto, paginas, nombre) {
  const tmp = SpreadsheetApp.create('tmp · ' + nombre);
  try {
    const primera = tmp.getSheets()[0];
    paginas.forEach(function (p, k) {
      const h = k === 0 ? primera.setName('Pág. 1') : tmp.insertSheet('Pág. ' + (k + 1));
      lbDibujarPagina_(h, 1, p, k + 1, paginas.length, piloto);
      const sobraF = h.getMaxRows() - 22, sobraC = h.getMaxColumns() - 16;
      if (sobraF > 0) h.deleteRows(23, sobraF);
      if (sobraC > 0) h.deleteColumns(17, sobraC);
    });
    SpreadsheetApp.flush();
    const url = 'https://docs.google.com/spreadsheets/d/' + tmp.getId() + '/export?format=pdf&size=A4&portrait=false' +
      '&fitw=true&gridlines=false&printtitle=false&sheetnames=false&pagenum=UNDEFINED&fzr=false' +
      '&top_margin=0.35&bottom_margin=0.3&left_margin=0.35&right_margin=0.35&horizontal_alignment=CENTER&vertical_alignment=TOP';
    const resp = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw new Error('No se pudo exportar el PDF de ' + piloto + ': HTTP ' + resp.getResponseCode());
    const nombrePdf = nombre + '.pdf';
    const viejos = carpeta.getFilesByName(nombrePdf);
    while (viejos.hasNext()) viejos.next().setTrashed(true);
    carpeta.createFile(resp.getBlob().setName(nombrePdf));
  } finally {
    DriveApp.getFileById(tmp.getId()).setTrashed(true);
  }
}

// ===================================================================== avisos por correo

/** Identificador estable de una misión: marca temporal + nombre. */
function lbClaveMision_(marca, nombre) {
  const m = lbEsFecha_(marca) ? Utilities.formatDate(marca, LB.ZONA, 'yyyyMMddHHmmss') : lbTexto_(marca);
  return m + '|' + lbNormal_(nombre);
}

function lbPilotosHoja_(ss) {
  let h = ss.getSheetByName(LB.PESTANA_PILOTOS);
  if (!h) {
    h = lbPestanaNueva_(ss, LB.PESTANA_PILOTOS);
    h.getRange(1, 1, 1, 3).setValues([['PILOTO (como en el Form)', 'CORREO OFICIAL (' + LB.DOMINIO + ')', 'AVISOS POR CORREO (Sí/No)']])
      .setFontWeight('bold');
    h.setFrozenRows(1);
  }
  return h;
}

/** {validos: {clave piloto → correo}, descartados: [nombres]} desde la pestaña PILOTOS. */
function lbCorreosPilotos_(ss) {
  const h = ss.getSheetByName(LB.PESTANA_PILOTOS);
  const out = { validos: {}, descartados: [] };
  if (!h || h.getLastRow() < 2) return out;
  h.getRange(2, 1, h.getLastRow() - 1, 3).getValues().forEach(function (f) {
    const piloto = lbTexto_(f[0]), correo = lbTexto_(f[1]).toLowerCase(), si = !/^no$/i.test(lbTexto_(f[2]));
    if (!piloto || !si) return;
    const dominio = LB.DOMINIO.toLowerCase();
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(correo) && correo.slice(-dominio.length) === dominio) out.validos[lbNormal_(piloto)] = correo;
    else out.descartados.push(piloto);
  });
  return out;
}

/** Crea una vez el Form de corrección y su activador. Devuelve el Form. */
function lbFormCorreccion_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FORM_CORRECCION');
  if (id) {
    try { return FormApp.openById(id); } catch (e) { console.log('El Form de corrección guardado no existe: se crea otro'); }
  }
  const form = FormApp.create(LB.TITULO_FORM);
  form.setDescription('Corrige aquí las horas de vuelo de una misión. Usa el enlace del correo: la misión y la llave ya vienen ' +
    'rellenas y no deben cambiarse. Cada enlace sirve una sola vez.');
  form.setCollectEmail(false);
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(false);
  form.setConfirmationMessage('Recibido. En unos minutos te llega un correo: «horas corregidas» si el enlace era válido, o «enlace ya usado» si ya se había usado.');
  form.addTextItem().setTitle('MISIÓN').setHelpText('No la cambies.').setRequired(true);
  form.addTextItem().setTitle('LLAVE').setHelpText('No la cambies.').setRequired(true);
  form.addTextItem().setTitle('HORAS DE VUELO').setHelpText('Horas reales de vuelo de esta misión. Ej.: 2,5').setRequired(true)
    .setValidation(FormApp.createTextValidation().requireNumberBetween(0.1, 24)
      .setHelpText('Escribe un número entre 0,1 y 24').build());
  form.addParagraphTextItem().setTitle('COMENTARIO').setRequired(false);
  props.setProperty('FORM_CORRECCION', form.getId());
  lbActivadorCorreccion_(form);
  return form;
}

/** Deja exactamente un activador «lbAlCorregir» enlazado al Form de corrección. */
function lbActivadorCorreccion_(form) {
  const propios = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'lbAlCorregir'; });
  const buenos = propios.filter(function (t) { return t.getTriggerSourceId() === form.getId(); });
  propios.forEach(function (t, i) { if (t.getTriggerSourceId() !== form.getId() || t !== buenos[0]) ScriptApp.deleteTrigger(t); });
  if (!buenos.length) {
    ScriptApp.newTrigger('lbAlCorregir').forForm(form).onFormSubmit().create();
    console.log('Activador de correcciones creado para el Form ' + form.getId());
  }
}

/**
 * Comprueba el activador de correcciones y aplica las respuestas del Form de corrección que aún no
 * se han procesado (por ejemplo, si el activador no saltó). Se puede ejecutar a mano las veces que haga falta.
 */
function procesarCorrecciones() {
  const form = lbFormCorreccion_();
  lbActivadorCorreccion_(form);
  const props = PropertiesService.getScriptProperties();
  const respuestas = form.getResponses();
  let nuevas = 0, aplicadas = 0;
  respuestas.forEach(function (resp) {
    if (props.getProperty('RESP_' + resp.getId())) return;
    nuevas++;
    if (lbProcesarRespuesta_(resp).ok) aplicadas++;
  });
  console.log('Respuestas en el Form de corrección: ' + respuestas.length + ' · sin procesar: ' + nuevas + ' · aplicadas ahora: ' + aplicadas);
  if (aplicadas) generarLibros();
}

function lbHash_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(texto)).map(function (b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

function lbLlaveNueva_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }

/** Un correo por piloto con las misiones que tienen aviso y aún no tienen llave pendiente. */
function lbEnviarAvisos_(ss, misiones) {
  if (!LB.CORREOS) return;
  const correos = lbCorreosPilotos_(ss).validos;
  const props = PropertiesService.getScriptProperties();
  const form = lbFormCorreccion_();
  const items = form.getItems();
  const item = function (t) { return items.filter(function (x) { return x.getTitle() === t; })[0].asTextItem(); };
  const porPiloto = {};
  misiones.forEach(function (m) {
    if (!m.avisos.length || !m.planificada || !m.nombre) return;
    const correo = correos[lbNormal_(m.piloto)];
    if (!correo) return;
    const claveProp = 'MISION_' + lbHash_(m.clave).slice(0, 40);
    if (props.getProperty(claveProp)) return;  // ya tiene un enlace sin usar
    const llave = lbLlaveNueva_();
    const url = form.createResponse()
      .withItemResponse(item('MISIÓN').createResponse(m.nombre))
      .withItemResponse(item('LLAVE').createResponse(llave))
      .toPrefilledUrl();
    props.setProperty('LLAVE_' + lbHash_(llave), JSON.stringify({ clave: m.clave, nombre: m.nombre, piloto: m.piloto, creada: Date.now() }));
    props.setProperty(claveProp, lbHash_(llave));
    (porPiloto[correo] = porPiloto[correo] || { piloto: m.piloto, filas: [] }).filas.push({ m: m, url: url });
  });
  Object.keys(porPiloto).forEach(function (correo) {
    const p = porPiloto[correo];
    const e = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    const filas = p.filas.map(function (x) {
      return '<tr><td style="padding:6px;border-bottom:1px solid #ddd">' + e(lbFechaTexto_(x.m.fecha)) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #ddd">' + e(x.m.nombre) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #ddd;text-align:right">' + e(lbNumeroTexto_(x.m.horas)) + ' h' + (x.m.manual ? '' : ' (por defecto)') + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #ddd">' + x.m.avisos.map(e).join('<br>') + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #ddd"><a href="' + e(x.url) + '">Corregir horas</a></td></tr>';
    }).join('');
    const html = '<p>Hola, ' + e(p.piloto) + ':</p><p>Tu libro de vuelo tiene ' + p.filas.length +
      (p.filas.length === 1 ? ' misión' : ' misiones') + ' con un aviso sobre las horas. Indica las horas reales con el enlace de cada una.</p>' +
      '<table style="border-collapse:collapse;font:14px Arial,sans-serif"><tr style="background:#eee"><th style="padding:6px;text-align:left">Fecha</th>' +
      '<th style="padding:6px;text-align:left">Misión</th><th style="padding:6px">Horas</th><th style="padding:6px;text-align:left">Aviso</th><th></th></tr>' +
      filas + '</table><p style="color:#555;font-size:12px">Cada enlace es personal y sirve una sola vez. No lo reenvíes. ' +
      'Si la corrección se acepta, te llegará una confirmación.<br>Geoportal RPAS AMAYA · libro de vuelo del piloto</p>';
    MailApp.sendEmail({ to: correo, subject: 'Libro de vuelo: ' + p.filas.length + ' misiones por revisar', htmlBody: html, name: 'Geoportal RPAS AMAYA' });
    lbRegistrarCorreo_(ss, p.piloto, correo, 'Aviso: ' + p.filas.length + ' misiones con enlace');
    console.log('Correo de avisos enviado a ' + correo + ' (' + p.filas.length + ' misiones)');
  });
}

/** MailApp no guarda copia en «Enviados»: cada envío queda en la pestaña «Correos libro». */
function lbRegistrarCorreo_(ss, piloto, correo, que) {
  let h = ss.getSheetByName('Correos libro');
  if (!h) {
    h = lbPestanaNueva_(ss, 'Correos libro');
    h.getRange(1, 1, 1, 4).setValues([['Fecha', 'Piloto', 'Correo', 'Contenido']]).setFontWeight('bold');
    h.setFrozenRows(1);
  }
  h.appendRow([Utilities.formatDate(new Date(), LB.ZONA, 'dd/MM/yyyy HH:mm'), piloto, correo, que]);
}

/** Comprueba el envío: cupo diario, enlaces pendientes y un correo de prueba sin enlaces a cada piloto de PILOTOS. */
function diagnosticarCorreo() {
  const ss = SpreadsheetApp.openById(LB.SHEET_ID);
  const props = PropertiesService.getScriptProperties().getProperties();
  const pendientes = Object.keys(props).filter(function (k) { return /^LLAVE_/.test(k); }).length;
  console.log('Cuenta que envía: ' + Session.getEffectiveUser().getEmail());
  console.log('Correos que quedan hoy: ' + MailApp.getRemainingDailyQuota());
  console.log('Enlaces de corrección pendientes (ya enviados, sin usar): ' + pendientes);
  const correos = lbCorreosPilotos_(ss).validos;
  Object.keys(correos).forEach(function (k) {
    MailApp.sendEmail({ to: correos[k], subject: 'Prueba · Libro de vuelo AMAYA', name: 'Geoportal RPAS AMAYA',
      body: 'Correo de prueba del libro de vuelo del Geoportal RPAS AMAYA. Si lo recibes, los avisos te pueden llegar.' });
    lbRegistrarCorreo_(ss, k, correos[k], 'Prueba sin enlaces');
    console.log('Prueba enviada a ' + correos[k]);
  });
}

/** Anula todos los enlaces pendientes y vuelve a enviar los avisos con enlaces nuevos. */
function reenviarAvisos() {
  const props = PropertiesService.getScriptProperties();
  let n = 0;
  Object.keys(props.getProperties()).forEach(function (k) {
    if (/^(LLAVE_|MISION_)/.test(k)) { props.deleteProperty(k); if (/^LLAVE_/.test(k)) n++; }
  });
  console.log('Enlaces anulados: ' + n);
  generarLibros();
}

/** Activador del Form de corrección. */
function lbAlCorregir(e) {
  const res = lbProcesarRespuesta_(e.response);
  if (res.ok) {
    try { generarLibros(); } catch (err) { console.log('Corrección guardada; el libro se rehará en la próxima ejecución: ' + err.message); }
  }
}

/** Aplica una respuesta del Form de corrección una sola vez (la marca como procesada). */
function lbProcesarRespuesta_(resp) {
  const props = PropertiesService.getScriptProperties();
  const id = resp.getId();
  if (id && props.getProperty('RESP_' + id)) return { ok: false, mensaje: 'Respuesta ya procesada' };
  const r = {};
  resp.getItemResponses().forEach(function (ir) { r[ir.getItem().getTitle()] = ir.getResponse(); });
  const res = lbAplicarCorreccion_(lbTexto_(r['MISIÓN']), lbTexto_(r['LLAVE']), r['HORAS DE VUELO'], lbTexto_(r['COMENTARIO']));
  if (id) props.setProperty('RESP_' + id, res.ok ? 'aplicada' : 'rechazada');
  console.log(res.mensaje);
  return res;
}

/** Comprueba la llave y, si cuadra, escribe las horas. {ok, mensaje}. */
function lbAplicarCorreccion_(nombre, llave, horasTexto, comentario) {
  const cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(60000)) return { ok: false, mensaje: 'Ocupado: inténtalo de nuevo' };
  try {
    const ss = SpreadsheetApp.openById(LB.SHEET_ID);
    const props = PropertiesService.getScriptProperties();
    const registrar = function (piloto, antes, despues, resultado) {
      let h = ss.getSheetByName(LB.PESTANA_CORRECCIONES);
      if (!h) {
        h = lbPestanaNueva_(ss, LB.PESTANA_CORRECCIONES);
        h.getRange(1, 1, 1, 7).setValues([['Fecha', 'Piloto', 'Misión', 'Horas antes', 'Horas nuevas', 'Comentario', 'Resultado']]).setFontWeight('bold');
        h.setFrozenRows(1);
      }
      h.appendRow([Utilities.formatDate(new Date(), LB.ZONA, 'dd/MM/yyyy HH:mm'), piloto, nombre, antes, despues, comentario, resultado]);
    };
    const datosLlave = props.getProperty('LLAVE_' + lbHash_(llave));
    if (!llave || !datosLlave) {
      const usada = llave ? props.getProperty('USADA_' + lbHash_(llave)) : null;
      if (usada) {
        const u = JSON.parse(usada);
        registrar(u.piloto, '', horasTexto, 'Rechazada: enlace ya usado el ' + u.fecha);
        const c = lbCorreosPilotos_(ss).validos[lbNormal_(u.piloto)];
        if (c && LB.CORREOS) {
          MailApp.sendEmail({ to: c, subject: 'Libro de vuelo: enlace ya usado · ' + u.nombre, name: 'Geoportal RPAS AMAYA',
            body: 'Hola, ' + u.piloto + ':\n\nEl enlace para corregir «' + u.nombre + '» ya se usó el ' + u.fecha + ' y no se ha aplicado ningún cambio. ' +
              'Si hay que corregir otra vez, pídelo al responsable de operaciones.\n\nGeoportal RPAS AMAYA' });
        }
        return { ok: false, mensaje: 'Enlace ya usado' };
      }
      registrar('', '', horasTexto, 'Rechazada: llave no válida');
      return { ok: false, mensaje: 'Llave no válida' };
    }
    const info = JSON.parse(datosLlave);
    if (lbNormal_(info.nombre) !== lbNormal_(nombre)) {
      registrar(info.piloto, '', horasTexto, 'Rechazada: la misión no corresponde a la llave');
      return { ok: false, mensaje: 'La misión no corresponde a la llave' };
    }
    const horas = lbHoras_(horasTexto);
    if (horas === null) { registrar(info.piloto, '', horasTexto, 'Rechazada: horas no válidas (la llave sigue valiendo)'); return { ok: false, mensaje: 'Horas no válidas' }; }
    const hoja = ss.getSheetByName(LB.PESTANA);
    const nc = hoja.getLastColumn(), nf = hoja.getLastRow() - 1;
    const ix = lbIndices_(hoja.getRange(1, 1, 1, nc).getValues()[0]);
    const datos = hoja.getRange(2, 1, nf, nc).getValues();
    const filas = [];
    datos.forEach(function (f, i) {
      if (lbClaveMision_(ix.marca === undefined ? '' : f[ix.marca], f[ix.nombre]) === info.clave) filas.push(i + 2);
    });
    if (filas.length !== 1) {
      registrar(info.piloto, '', horasTexto, 'Rechazada: la misión no se encuentra en la tabla (' + filas.length + ' coincidencias)');
      return { ok: false, mensaje: 'Misión no encontrada' };
    }
    const celda = hoja.getRange(filas[0], ix.horas + 1);
    const antes = celda.getValue();
    celda.setValue(horas)
      .setNote('Corregido por ' + info.piloto + ' con su enlace el ' + Utilities.formatDate(new Date(), LB.ZONA, 'dd/MM/yyyy HH:mm') + '.')
      .setFontStyle('normal').setFontColor('#000000').setBackground(null);
    props.deleteProperty('LLAVE_' + lbHash_(llave));
    props.setProperty('USADA_' + lbHash_(llave), JSON.stringify({ piloto: info.piloto, nombre: info.nombre,
      fecha: Utilities.formatDate(new Date(), LB.ZONA, 'dd/MM/yyyy HH:mm') }));
    props.deleteProperty('MISION_' + lbHash_(info.clave).slice(0, 40));
    registrar(info.piloto, antes, horas, 'Aplicada');
    const correo = lbCorreosPilotos_(ss).validos[lbNormal_(info.piloto)];
    if (correo && LB.CORREOS) {
      MailApp.sendEmail({ to: correo, subject: 'Libro de vuelo: horas corregidas · ' + nombre, name: 'Geoportal RPAS AMAYA',
        body: 'Hola, ' + info.piloto + ':\n\nHemos cambiado las horas de vuelo de «' + nombre + '» a ' + lbNumeroTexto_(horas) +
          ' h. Tu libro se actualiza en unos minutos.\n\nGeoportal RPAS AMAYA' });
    }
    return { ok: true, mensaje: 'Aplicada: ' + nombre + ' → ' + horas + ' h' };
  } finally {
    cerrojo.releaseLock();
  }
}

// ===================================================================== formato

function lbDuracion_(min) { return Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0'); }

function lbHoraUTC_(ms) {
  const d = new Date(ms);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}

function lbHoraLocal_(ms, f) { return lbHoraUTC_(ms + lbDesfase_(f) * 3600000) + ' hora local'; }

function lbFechaTexto_(f) { return String(f.d).padStart(2, '0') + '/' + String(f.m).padStart(2, '0') + '/' + f.y; }

function lbNumeroTexto_(n) { return String(Math.round(n * 100) / 100).replace('.', ','); }
