/**
 * Avisa al panel de Prime Club cuando cambia el sheet de llamadas.
 *
 * Se pega en el sheet: Extensiones → Apps Script. Pasos completos en docs/tiempo-real-ventas.md.
 *   1. Configuración del proyecto → Propiedades del script → HOOK_VENTAS_SECRET (el mismo de Vercel).
 *   2. Ejecutar `instalar` una vez y aceptar los permisos.
 *   3. Ejecutar `probar`: tiene que decir "Aviso aceptado".
 *
 * No manda datos del sheet: solo avisa que algo cambió. El secreto nunca se escribe en este código.
 */
const URL_AVISO = 'https://app.primeclubacademy.io/api/hooks/ventas';
const GID_LLAMADAS = 1202835348;   // pestaña "Llamadas" (SHEET_SETTER_GID en ingesta/tools/finanzas_excel.py)
const SILENCIO_MS = 8000;          // se avisa cuando pasan 8 s sin ediciones
const ESPERA_MAXIMA_MS = 45000;    // o a los 45 s, si alguien edita sin parar
const ESPERA_MUERTA_MS = 90000;    // una espera más vieja que esto se cayó: otra la reemplaza
const TOPE_PAUSA_MS = 90000;       // tras un 429: dos pausas así caben en los 6 minutos que da Google

/** Crea los triggers. Se puede ejecutar de nuevo: no los duplica. */
function instalar() {
  secreto_();
  desinstalar();
  const sheet = SpreadsheetApp.getActive();
  ScriptApp.newTrigger('alEditar').forSpreadsheet(sheet).onEdit().create();
  ScriptApp.newTrigger('alCambiar').forSpreadsheet(sheet).onChange().create();
  console.log('Listo. Ahora ejecuta "probar".');
}

/** Apaga los avisos. El panel sigue actualizándose con el reloj. */
function desinstalar() {
  ScriptApp.getProjectTriggers()
    .filter((t) => ['alEditar', 'alCambiar'].includes(t.getHandlerFunction()))
    .forEach((t) => ScriptApp.deleteTrigger(t));
  PropertiesService.getScriptProperties().deleteProperty('ESPERANDO');
}

/** Manda un aviso ahora mismo, para comprobar la configuración. */
function probar() {
  enviar_();
  console.log('Aviso aceptado. En GitHub → Actions aparece "Ventas · solo panel".');
}

/** Escribir o pegar en una celda. */
function alEditar(e) {
  if (e && e.range && e.range.getSheet().getSheetId() !== GID_LLAMADAS) return;
  avisarAlTerminar_();
}

/** Insertar o borrar filas, deshacer, ordenar. Las ediciones normales ya las ve `alEditar`. */
function alCambiar(e) {
  if (e && ['EDIT', 'FORMAT'].includes(e.changeType)) return;
  avisarAlTerminar_();
}

/**
 * Una ráfaga de ediciones produce un solo aviso, después de la última.
 *
 * La primera edición queda esperando; las siguientes solo anotan la hora y terminan. La que espera
 * baja su bandera ANTES de avisar y con el candado puesto: una edición que alcanzó a ver la bandera
 * ocurrió antes del aviso (queda incluida), y una que no la ve pasa a esperar ella y avisa después.
 */
function avisarAlTerminar_() {
  const props = PropertiesService.getScriptProperties();
  const inicio = Date.now();
  const meTocaEsperar = conCandado_(() => {
    props.setProperty('ULTIMA_EDICION', String(Date.now()));
    if (Date.now() - Number(props.getProperty('ESPERANDO') || 0) < ESPERA_MUERTA_MS) return false;
    props.setProperty('ESPERANDO', String(Date.now()));
    return true;
  });
  if (!meTocaEsperar) return;

  let falta = SILENCIO_MS;
  while (falta > 0) {
    Utilities.sleep(falta);
    try {
      falta = conCandado_(() => {
        const quieto = Date.now() - Number(props.getProperty('ULTIMA_EDICION') || 0);
        if (quieto < SILENCIO_MS && Date.now() - inicio < ESPERA_MAXIMA_MS) return SILENCIO_MS - quieto;
        props.deleteProperty('ESPERANDO');
        return 0;
      });
    } catch (err) {
      // Sin candado igual se avisa. Con la bandera puesta, las ediciones siguientes creerían que
      // alguien las espera y no avisaría nadie.
      props.deleteProperty('ESPERANDO');
      falta = 0;
    }
  }
  enviar_();
}

/** Hasta 3 intentos si el panel no responde o está ocupado. Con un 429 espera lo que pide el panel: su
 *  cuota es por minuto, y reintentar antes solo gasta los intentos. Si no se puede, falla: Google avisa
 *  por correo a quien instaló el script, y el reloj actualiza el panel igual en los minutos siguientes. */
function enviar_() {
  const opciones = { method: 'post', headers: { 'x-hook-secret': secreto_() }, muteHttpExceptions: true, followRedirects: false };
  let motivo = '', pausa = 0;
  for (let intento = 1; intento <= 3; intento++) {
    if (pausa) Utilities.sleep(pausa);
    pausa = (intento + 1) * 5000;
    try {
      const respuesta = UrlFetchApp.fetch(URL_AVISO, opciones);
      const estado = respuesta.getResponseCode();
      if (estado === 429) pausa = pausaPedida_(respuesta);
      if (estado === 202) return;
      if (estado === 401) throw new Error('SECRETO');
      motivo = 'respondió ' + estado;
    } catch (err) {
      if (err.message === 'SECRETO') throw new Error('El panel rechazó el aviso: HOOK_VENTAS_SECRET no es el mismo que en Vercel.');
      motivo = 'no respondió';
    }
  }
  throw new Error('No se pudo avisar al panel: ' + motivo + '. Revisa docs/tiempo-real-ventas.md.');
}

/** `retry-after` viene en segundos. Google no fija si el nombre llega con mayúsculas. */
function pausaPedida_(respuesta) {
  const cabeceras = respuesta.getHeaders();
  const clave = Object.keys(cabeceras).find((k) => k.toLowerCase() === 'retry-after');
  const segundos = Number(cabeceras[clave]);
  return Math.min(segundos > 0 ? segundos * 1000 : 60000, TOPE_PAUSA_MS);
}

function secreto_() {
  const s = PropertiesService.getScriptProperties().getProperty('HOOK_VENTAS_SECRET');
  if (!s) throw new Error('Falta HOOK_VENTAS_SECRET en Configuración del proyecto → Propiedades del script.');
  return s.trim();
}

function conCandado_(f) {
  const candado = LockService.getScriptLock();
  candado.waitLock(10000);
  try { return f(); } finally { candado.releaseLock(); }
}
