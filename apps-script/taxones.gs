/**
 * Geoportal RPAS AMAYA · Lista de taxones que crece sola.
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
 */

const TITULO_PREGUNTA = 'TAXON';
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
  const form = FormApp.getActiveForm();
  const item = preguntaTaxon_(form);
  const actuales = item.getChoices().map(function (c) { return c.getValue(); });
  fijarOpciones_(item, unir_(LISTA_INICIAL.concat(actuales)));
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'alEnviar'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('alEnviar').forForm(form).onFormSubmit().create();
  Logger.log('Instalado. Opciones: ' + item.getChoices().length);
}

/** Activador: añade a la lista el taxón escrito en «Otro:». */
function alEnviar(e) {
  const candado = LockService.getScriptLock();
  candado.waitLock(30000);
  try {
    const form = FormApp.getActiveForm();
    const item = preguntaTaxon_(form);
    const respuesta = e && e.response && e.response.getResponseForItem(item);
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

function preguntaTaxon_(form) {
  const items = form.getItems(FormApp.ItemType.MULTIPLE_CHOICE).filter(function (i) {
    return clave_(i.getTitle()) === clave_(TITULO_PREGUNTA);
  });
  if (items.length !== 1) {
    throw new Error('Debe haber exactamente una pregunta «' + TITULO_PREGUNTA +
      '» de tipo Opción múltiple. Encontradas: ' + items.length);
  }
  return items[0].asMultipleChoiceItem();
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
