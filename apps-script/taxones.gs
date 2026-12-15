/**
 * Geoportal RPAS AMAYA · Script del Form.
 *
 * 1) Lista de taxones que crece sola.
 * 2) Aviso inmediato a GitHub al recibir una respuesta (la misión aparece en
 *    el visor en 1-2 minutos, sin esperar a la ejecución horaria).
 *
 * La pregunta TAXON del Form es de tipo "Opción múltiple" con la opción "Otro:".
 * Cuando alguien escribe un taxón nuevo en "Otro:", este script lo añade a la
 * lista para los siguientes registros. No duplica opciones que solo se
 * diferencian en tildes, mayúsculas o espacios.
 *
 * Instalación (una sola vez, con la cuenta propietaria del Form):
 *   1. Form en modo edición → ⋮ (arriba a la derecha) → Editor de secuencias de comandos.
 *   2. Borra lo que haya en Código.gs, pega este archivo y guarda.
 *   3. En la barra superior elige la función «instalar» y pulsa Ejecutar.
 *   4. Acepta los permisos (Google avisa de «app no verificada»: es tu propio script).
 * Ejecutar «instalar» otra vez es seguro: no duplica el activador ni las opciones.
 *
 * Aviso a GitHub: guarda el token en Configuración del proyecto (⚙) →
 * Propiedades del script → GITHUB_TOKEN. Nunca en este código. Después ejecuta
 * «probarAvisoGitHub». Si falta o falla el token, la Action horaria sigue
 * publicando igualmente.
 *
 * Si algo no funciona, ejecuta «revisar» y mira el Registro de ejecución.
 * Funciona tanto si el script está en el Form como si está en la Sheet de respuestas.
 */

const TITULO_PREGUNTA = 'TAXON';
const REPOSITORIO = 'JesusChaves/geoportal_v2';
const EVENTO = 'nueva-mision';
const NO_APLICA = 'No aplica';
const LISTA_INICIAL = [
  'Cormorán grande (Phalacrocorax carbo)',
  'Espátula común (Platalea leucorodia)',
  'Flamenco común (Phoenicopterus roseus)',
  'Garcera (colonia mixta de ardeidas)',
  'Garcera y cormorán grande (Phalacrocorax carbo)',
  'Garcilla cangrejera (Ardeola ralloides)',
  'Quebrantahuesos (Gypaetus barbatus)',
  NO_APLICA,
];

/** Fija la lista inicial y crea el activador «al enviar». */
function instalar() {
  const form = formulario_();
  const item = preguntaTaxon_(form);
  const actuales = item.getChoices().map(function (c) { return c.getValue(); });
  fijarOpciones_(item, unir_(LISTA_INICIAL.concat(actuales)));
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'alEnviar'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('alEnviar').forForm(form).onFormSubmit().create();
  Logger.log('Instalado. Opciones: ' + item.getChoices().length + ' → ' +
    item.getChoices().map(function (c) { return c.getValue(); }).join(' | '));
}

/** Diagnóstico: dónde está el script, qué pregunta encuentra y qué activadores hay. */
function revisar() {
  const form = formulario_();
  Logger.log('Form: ' + form.getTitle() + ' (' + form.getId() + ')');
  const todas = form.getItems().filter(function (i) { return clave_(i.getTitle()) === clave_(TITULO_PREGUNTA); });
  Logger.log('Preguntas «' + TITULO_PREGUNTA + '»: ' + todas.map(function (i) { return i.getType(); }).join(', '));
  const item = preguntaTaxon_(form);
  Logger.log('«Otro» activado: ' + item.hasOtherOption());
  Logger.log('Opciones (' + item.getChoices().length + '): ' +
    item.getChoices().map(function (c) { return c.getValue(); }).join(' | '));
  Logger.log('Taxón de la última respuesta: ' + (ultimoTaxon_(form, item) || '(ninguno)'));
  const act = ScriptApp.getProjectTriggers().map(function (t) {
    return t.getHandlerFunction() + ' · ' + t.getEventType() + ' · ' + t.getTriggerSourceId();
  });
  Logger.log('Activadores: ' + (act.length ? act.join(' ; ') : 'NINGUNO → ejecuta «instalar»'));
  Logger.log('GITHUB_TOKEN guardado: ' + (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') ? 'sí' : 'NO'));
}

/** Activador al enviar el Form: actualiza la lista de taxones y avisa a GitHub. */
function alEnviar(e) {
  try {
    actualizarTaxones_(e);
  } finally {
    avisarGitHub_();
  }
}

/** Ejecútala a mano para comprobar el token. Debe registrar «GitHub respondió 204». */
function probarAvisoGitHub() {
  const codigo = avisarGitHub_();
  if (codigo !== 204) throw new Error('El aviso a GitHub no ha funcionado (código ' + codigo + '). Revisa el token.');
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

/** Añade a la lista el taxón escrito en «Otro:». */
function actualizarTaxones_(e) {
  const candado = LockService.getScriptLock();
  candado.waitLock(30000);
  try {
    const form = formulario_();
    const item = preguntaTaxon_(form);
    const respuesta = e && e.response && e.response.getResponseForItem(itemTaxon_(form));
    if (!respuesta) return;
    const valor = limpiar_(respuesta.getResponse());
    if (!valor) return;
    const actuales = item.getChoices().map(function (c) { return c.getValue(); });
    if (actuales.some(function (v) { return clave_(v) === clave_(valor); })) return;
    fijarOpciones_(item, unir_(actuales.concat([valor])));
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

/** Añade a la lista el taxón de la última respuesta (por si el activador no la procesó).
 *  No recorre respuestas antiguas: guardan los textos previos a la limpieza. */
function procesarUltimaRespuesta() {
  const form = formulario_();
  const respuestas = form.getResponses();
  if (!respuestas.length) return Logger.log('El Form no tiene respuestas');
  actualizarTaxones_({ response: respuestas[respuestas.length - 1] });
  Logger.log('Opciones: ' + preguntaTaxon_(form).getChoices().map(function (c) { return c.getValue(); }).join(' | '));
}

function ultimoTaxon_(form, item) {
  const respuestas = form.getResponses();
  if (!respuestas.length) return '';
  const x = respuestas[respuestas.length - 1].getResponseForItem(itemTaxon_(form));
  return x ? limpiar_(x.getResponse()) : '';
}

/** La pregunta TAXON como Item genérico (es lo que acepta getResponseForItem). */
function itemTaxon_(form) {
  const items = form.getItems(FormApp.ItemType.MULTIPLE_CHOICE).filter(function (i) {
    return clave_(i.getTitle()) === clave_(TITULO_PREGUNTA);
  });
  if (items.length !== 1) {
    throw new Error('Debe haber exactamente una pregunta «' + TITULO_PREGUNTA +
      '» de tipo Opción múltiple. Encontradas: ' + items.length);
  }
  return items[0];
}

/** La pregunta TAXON como MultipleChoiceItem (para leer y cambiar opciones). */
function preguntaTaxon_(form) {
  return itemTaxon_(form).asMultipleChoiceItem();
}

/** Ordena alfabéticamente con «No aplica» al final y mantiene «Otro:». */
function fijarOpciones_(item, lista) {
  const ordenada = lista
    .filter(function (v) { return clave_(v) !== clave_(NO_APLICA); })
    .sort(function (a, b) { return a.localeCompare(b, 'es', { sensitivity: 'base' }); })
    .concat([NO_APLICA]);
  item.setChoiceValues(ordenada);
  item.showOtherOption(true);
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
