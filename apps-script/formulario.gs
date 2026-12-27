/**
 * Geoportal RPAS AMAYA · Script del Form.
 *
 * 1) Listas que crecen solas: TAXON, TIPO DE VUELO, DEPARTAMENTO, PILOTO,
 *    DRONE y SENSOR. Cuando alguien escribe un valor nuevo en «Otro:», el
 *    script lo añade como opción para los siguientes registros. No duplica
 *    opciones que solo se diferencian en tildes, mayúsculas o espacios.
 * 2) Aviso inmediato a GitHub al recibir una respuesta (la misión aparece en
 *    el visor en 1-2 minutos, sin esperar a la ejecución horaria).
 *
 * Requisito: cada una de esas preguntas debe ser de tipo «Opción múltiple»
 * con la opción «Otro» activada. Los desplegables no admiten «Otro»: una
 * pregunta que siga siendo desplegable se ignora (lo indica «revisar»).
 *
 * Instalación (una sola vez, con la cuenta propietaria del Form):
 *   1. Form en modo edición → ⋮ (arriba a la derecha) → Editor de secuencias de comandos.
 *   2. Sustituye todo el código de Código.gs por este archivo y guarda.
 *   3. Ejecuta «instalar» y acepta los permisos.
 * Ejecutar «instalar» otra vez es seguro: no duplica el activador ni las opciones.
 *
 * Aviso a GitHub: el token va en Configuración del proyecto (⚙) →
 * Propiedades del script → GITHUB_TOKEN. Nunca en este código. Compruébalo
 * con «probarAvisoGitHub». Si falta o falla el token, la Action horaria
 * publica igualmente.
 *
 * Si algo no funciona, ejecuta «revisar» y mira el Registro de ejecución.
 */

const REPOSITORIO = 'JesusChaves/geoportal_v2';
const EVENTO = 'nueva-mision';
const NO_APLICA = 'No aplica';

/** Preguntas cuya lista de opciones crece con «Otro». */
const PREGUNTAS = [
  {
    titulo: 'TAXON',
    alFinal: NO_APLICA,
    inicial: [
      'Cormorán grande (Phalacrocorax carbo)',
      'Espátula común (Platalea leucorodia)',
      'Flamenco común (Phoenicopterus roseus)',
      'Garcera (colonia mixta de ardeidas)',
      'Garcera y cormorán grande (Phalacrocorax carbo)',
      'Garcilla cangrejera (Ardeola ralloides)',
      'Jabalí (Sus scrofa)',
      'Quebrantahuesos (Gypaetus barbatus)',
    ],
  },
  { titulo: 'TIPO DE VUELO' },
  { titulo: 'DEPARTAMENTO' },
  { titulo: 'PILOTO' },
  { titulo: 'AERONAVE', alias: ['DRONE'] },  // antes «DRONE» (renombrada el 16-dic-2026)
  { titulo: 'SENSOR' },
  // Zona recurrente (M3). No es obligatoria: si el piloto no elige ninguna, el geoportal agrupa
  // por solape de polígonos. «quitar» elimina opciones que ya no deben aparecer.
  { titulo: 'ZONA', quitar: ['Sin zona (agrupar automáticamente)'] },
];

/** Ordena las listas y crea el activador «al enviar». */
function instalar() {
  const form = formulario_();
  PREGUNTAS.forEach(function (p) {
    const item = pregunta_(form, p);
    if (!item) return;
    const actuales = item.asMultipleChoiceItem().getChoices().map(function (c) { return c.getValue(); });
    fijarOpciones_(item.asMultipleChoiceItem(), sinQuitadas_(p, unir_((p.inicial || []).concat(actuales))), p.alFinal);
    Logger.log(p.titulo + ': ' + item.asMultipleChoiceItem().getChoices().length + ' opciones');
  });
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'alEnviar'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('alEnviar').forForm(form).onFormSubmit().create();
  Logger.log('Instalado: activador «alEnviar» creado');
}

/** Diagnóstico: preguntas, tipos, opciones, activadores y token. */
function revisar() {
  const form = formulario_();
  Logger.log('Form: ' + form.getTitle() + ' (' + form.getId() + ')');
  PREGUNTAS.forEach(function (p) {
    const nombres = [p.titulo].concat(p.alias || []).map(clave_);
    const todas = form.getItems().filter(function (i) { return nombres.indexOf(clave_(i.getTitle())) >= 0; });
    if (!todas.length) return Logger.log('✗ ' + p.titulo + ': no existe en el Form');
    const item = pregunta_(form, p);
    if (!item) return Logger.log('✗ ' + p.titulo + ': es ' + todas[0].getType() + '; pásala a «Opción múltiple» con «Otro»');
    const mc = item.asMultipleChoiceItem();
    const ultimo = ultimaRespuesta_(form, item);
    Logger.log((mc.hasOtherOption() ? '✓ ' : '✗ ') + p.titulo + ' · «Otro» ' + (mc.hasOtherOption() ? 'activado' : 'DESACTIVADO') +
      ' · ' + mc.getChoices().length + ' opciones: ' + mc.getChoices().map(function (c) { return c.getValue(); }).join(' | ') +
      (ultimo ? ' · última respuesta: ' + ultimo : ''));
  });
  const act = ScriptApp.getProjectTriggers().map(function (t) {
    return t.getHandlerFunction() + ' · ' + t.getEventType() + ' · ' + t.getTriggerSourceId();
  });
  Logger.log('Activadores: ' + (act.length ? act.join(' ; ') : 'NINGUNO → ejecuta «instalar»'));
  Logger.log('GITHUB_TOKEN guardado: ' + (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') ? 'sí' : 'NO'));
}

/** Activador al enviar el Form: amplía las listas y avisa a GitHub. */
function alEnviar(e) {
  try {
    ampliarListas_(e);
  } finally {
    avisarGitHub_();
  }
}

/** Ejecútala a mano para comprobar el token. Debe registrar «GitHub respondió 204». */
function probarAvisoGitHub() {
  const codigo = avisarGitHub_();
  if (codigo !== 204) throw new Error('El aviso a GitHub no ha funcionado (código ' + codigo + '). Revisa el token.');
}

/** Añade a cada lista el valor de la última respuesta (por si el activador no la procesó). */
function procesarUltimaRespuesta() {
  const form = formulario_();
  const respuestas = form.getResponses();
  if (!respuestas.length) return Logger.log('El Form no tiene respuestas');
  ampliarListas_({ response: respuestas[respuestas.length - 1] });
  revisar();
}

/** Lanza la Action «Actualizar misiones» (repository_dispatch). Devuelve el código HTTP o 0. */
function avisarGitHub_() {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) {
    Logger.log('Sin GITHUB_TOKEN en Propiedades del script: no se avisa a GitHub (la Action horaria publicará la misión).');
    return 0;
  }
  try {
    const r = UrlFetchApp.fetch('https://api.github.com/repos/' + REPOSITORIO + '/dispatches', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: 'Bearer ' + token.trim(),
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      payload: JSON.stringify({ event_type: EVENTO }),
      muteHttpExceptions: true,
    });
    const codigo = r.getResponseCode();
    if (codigo === 204) {
      Logger.log('GitHub respondió 204: Action lanzada');
    } else if (codigo === 401) {
      Logger.log('GitHub respondió 401: token caducado o incorrecto');
    } else if (codigo === 403 || codigo === 404) {
      Logger.log('GitHub respondió ' + codigo + ': el token no tiene permiso «Contents: Read and write» sobre ' + REPOSITORIO);
    } else {
      Logger.log('GitHub respondió ' + codigo + ': ' + r.getContentText().slice(0, 300));
    }
    return codigo;
  } catch (err) {
    Logger.log('No se pudo contactar con GitHub: ' + err);
    return 0;
  }
}

/**
 * Añade a las listas del Form los valores que ya están en la tabla de respuestas y aún no son
 * opción (p. ej., misiones cargadas a mano en la Sheet). No quita ninguna opción ni duplica las que
 * solo cambian en tildes, mayúsculas, espacios o signos. Seguro de ejecutar varias veces.
 * Sin argumentos lee la Sheet de respuestas del Form; para probar desde otra hoja:
 * sincronizarListas('ID_DE_LA_HOJA', 'NOMBRE_DE_LA_PESTAÑA').
 */
function sincronizarListas(idHoja, pestana) {
  const form = formulario_();
  const ss = SpreadsheetApp.openById(idHoja || form.getDestinationId());
  const hoja = pestana ? ss.getSheetByName(pestana) : ss.getSheets()[0];
  if (!hoja) throw new Error('No encuentro la pestaña «' + pestana + '»');
  const valores = hoja.getDataRange().getValues();
  const cabecera = valores[0].map(clave_);
  PREGUNTAS.forEach(function (p) {
    const item = pregunta_(form, p);
    if (!item) { Logger.log(p.titulo + ': no es de opción múltiple, se salta'); return; }
    const titulos = [p.titulo].concat(p.alias || []).map(clave_);
    const col = cabecera.findIndex(function (c) { return titulos.indexOf(c) >= 0; });
    if (col < 0) { Logger.log(p.titulo + ': no hay columna en la tabla'); return; }
    const mc = item.asMultipleChoiceItem();
    const actuales = mc.getChoices().map(function (c) { return c.getValue(); });
    const claves = actuales.map(clave_);
    const nuevos = unir_(valores.slice(1).map(function (f) { return String(f[col] || '').replace(/[\s,;.]+$/, ''); }))
      .filter(function (v) { return claves.indexOf(clave_(v)) < 0; });
    const fuera = (p.quitar || []).map(clave_);
    const anadir = nuevos.filter(function (v) { return fuera.indexOf(clave_(v)) < 0; });
    if (!anadir.length) { Logger.log(p.titulo + ': sin opciones nuevas'); return; }
    fijarOpciones_(mc, sinQuitadas_(p, unir_(actuales.concat(anadir))), p.alFinal);
    Logger.log(p.titulo + ': ' + anadir.length + ' opciones nuevas: ' + anadir.join(' | '));
  });
}

/** Para cada pregunta, si la respuesta no está entre las opciones, la añade. */
function ampliarListas_(e) {
  if (!e || !e.response) return;
  const candado = LockService.getScriptLock();
  candado.waitLock(30000);
  try {
    const form = formulario_();
    PREGUNTAS.forEach(function (p) {
      try {
        const item = pregunta_(form, p);
        if (!item) return;
        const respuesta = e.response.getResponseForItem(item);
        if (!respuesta) return;
        const valor = limpiar_(respuesta.getResponse());
        if (!valor) return;
        const mc = item.asMultipleChoiceItem();
        const actuales = mc.getChoices().map(function (c) { return c.getValue(); });
        if (actuales.some(function (v) { return clave_(v) === clave_(valor); })) return;
        fijarOpciones_(mc, sinQuitadas_(p, unir_(actuales.concat([valor]))), p.alFinal);
        Logger.log(p.titulo + ': nueva opción «' + valor + '»');
      } catch (err) {
        Logger.log(p.titulo + ': ' + err);
      }
    });
  } finally {
    candado.releaseLock();
  }
}

/** El Form, tanto si el script está dentro del Form como en la Sheet de respuestas. */
function formulario_() {
  const delForm = FormApp.getActiveForm();
  if (delForm) return delForm;
  const hoja = SpreadsheetApp.getActiveSpreadsheet();
  const url = hoja && hoja.getFormUrl();
  if (!url) throw new Error('No encuentro el Form: abre este script desde el Form (⋮ → Editor de secuencias de comandos).');
  return FormApp.openByUrl(url);
}

/** La pregunta como Item genérico (lo que acepta getResponseForItem), o null si
 *  no existe o no es de opción múltiple. */
function pregunta_(form, p) {
  const items = form.getItems(FormApp.ItemType.MULTIPLE_CHOICE).filter(function (i) {
    const t = clave_(i.getTitle());
    return t === clave_(p.titulo) || (p.alias || []).some(function (a) { return t === clave_(a); });
  });
  return items.length ? items[0] : null;
}

function ultimaRespuesta_(form, item) {
  const respuestas = form.getResponses();
  if (!respuestas.length) return '';
  const x = respuestas[respuestas.length - 1].getResponseForItem(item);
  return x ? limpiar_(x.getResponse()) : '';
}

/** Quita de la lista las opciones marcadas en «quitar». */
function sinQuitadas_(p, lista) {
  const fuera = (p.quitar || []).map(clave_);
  return lista.filter(function (v) { return fuera.indexOf(clave_(v)) < 0; });
}

/** Ordena alfabéticamente, deja «alFinal» (si hay) en último lugar y mantiene «Otro:». */
function fijarOpciones_(mc, lista, alFinal) {
  const ordenada = lista
    .filter(function (v) { return !alFinal || clave_(v) !== clave_(alFinal); })
    .sort(function (a, b) { return a.localeCompare(b, 'es', { sensitivity: 'base' }); })
    .concat(alFinal ? [alFinal] : []);
  mc.setChoiceValues(ordenada);
  mc.showOtherOption(true);
}

function unir_(valores) {
  const vistas = {};
  return valores.map(limpiar_).filter(function (v) {
    if (!v || vistas[clave_(v)]) return false;
    vistas[clave_(v)] = true;
    return true;
  });
}

function limpiar_(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function clave_(texto) {
  return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}
