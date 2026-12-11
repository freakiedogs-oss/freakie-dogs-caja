/**
 * Freakie — Mailer del contador (Google Apps Script, web app)
 * ─────────────────────────────────────────────────────────────────────────────
 * Lo usa la Edge Function `anexos-contador-mensual` para mandarle al contador
 * el ZIP con los anexos F-07 (IVA) del mes, desde la cuenta Gmail de Freakie.
 *
 * Es el MISMO mecanismo que ya usa Freakie para mandar los DTE a los clientes
 * (Apps Script + GmailApp), pero en un proyecto APARTE: el mailer de DTE
 * (docs/apps-script/envio-correos-dte.gs) es zona fiscal y no se toca.
 *
 * DESPLIEGUE (una vez, con la cuenta Gmail de Freakie):
 *   1) script.google.com → Nuevo proyecto "Freakie Mailer Contador" → pegá esto como Code.gs
 *   2) Configuración del proyecto → Propiedades de la secuencia de comandos →
 *        agregar SECRET = <valor largo y aleatorio>   (NO va en el código ni en el repo)
 *   3) Implementar → Nueva implementación → "Aplicación web"
 *        Ejecutar como: Yo   ·   Acceso: Cualquier usuario
 *   4) Autorizá Gmail
 *   5) En Supabase → Edge Functions → Secrets:
 *        CONTADOR_MAILER_URL    = URL /exec de la implementación
 *        CONTADOR_MAILER_SECRET = el mismo SECRET del paso 2
 *   ⚠️ Cambios de código solo aplican al publicar VERSIÓN NUEVA.
 *
 * Contrato: POST JSON
 *   { secret, to: string[], cc?: string[], subject, body,
 *     attachments?: [{ name, mimeType, base64 }] }
 * Respuesta: { ok: true } | { ok: false, error }
 */

const REMITENTE_NOMBRE = "Freakie Dogs ERP";
const MAX_DESTINATARIOS = 10;

function doPost(e) {
  try {
    const SECRET = PropertiesService.getScriptProperties().getProperty("SECRET");
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!SECRET || body.secret !== SECRET) return out({ ok: false, error: "unauthorized" });

    const to = limpiar(body.to);
    const cc = limpiar(body.cc);
    if (!to.length) return out({ ok: false, error: "falta 'to'" });
    if (to.length + cc.length > MAX_DESTINATARIOS) return out({ ok: false, error: "demasiados destinatarios" });
    const subject = String(body.subject || "").slice(0, 200);
    if (!subject) return out({ ok: false, error: "falta 'subject'" });

    const attachments = (body.attachments || []).map(function (a) {
      return Utilities.newBlob(Utilities.base64Decode(a.base64), a.mimeType || "application/octet-stream", a.name || "adjunto");
    });

    const opts = { name: REMITENTE_NOMBRE, attachments: attachments };
    if (cc.length) opts.cc = cc.join(",");
    GmailApp.sendEmail(to.join(","), subject, String(body.body || ""), opts);
    return out({ ok: true, adjuntos: attachments.map(function (b) { return b.getName(); }) });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function limpiar(lista) {
  return (Array.isArray(lista) ? lista : [])
    .map(function (s) { return String(s || "").trim().toLowerCase(); })
    .filter(function (s) { return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s); });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
