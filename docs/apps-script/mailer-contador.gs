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
 *
 * DTEs SERFINSA DESDE DRIVE (12-dic-2026): la Edge Function también usa este script para
 * leer la carpeta de Drive donde se dejan los ZIP de DTEs de Serfinsa. Antes de mandar los
 * anexos (y el día anterior) los importa al ERP. No hay botón de subida: se dejan en la carpeta.
 *   { secret, action: "serfinsa_listar" }
 *       → { ok, archivos: [{ id, nombre, ruta, bytes }] }  ZIP/JSON todavía sin importar
 *   { secret, action: "serfinsa_leer", id }
 *       → { ok, docs: [DTE JSON sin firmaElectronica] }
 *   { secret, action: "serfinsa_marcar", id, nota }
 *       → marca el archivo como importado (descripción "ERP importado: …")
 * Carpeta: propiedad SERFINSA_FOLDER_ID (si falta, usa la de abajo). Requiere autorizar Drive
 * (al publicar la versión nueva, Apps Script pide el permiso).
 */

const SERFINSA_FOLDER_DEFAULT = "1n68pYHO9KkXkeNMWRTsycbFx0tMVPV28"; // "Serfinsa DTEs Masivo"
const MARCA_IMPORTADO = "ERP importado:";

const REMITENTE_NOMBRE = "Freakie Dogs ERP";
const MAX_DESTINATARIOS = 10;

function doPost(e) {
  try {
    const SECRET = PropertiesService.getScriptProperties().getProperty("SECRET");
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!SECRET || body.secret !== SECRET) return out({ ok: false, error: "unauthorized" });
    if (body.action === "serfinsa_listar") return out({ ok: true, archivos: serfinsaListar() });
    if (body.action === "serfinsa_leer") return out({ ok: true, docs: serfinsaLeer(String(body.id || "")) });
    if (body.action === "serfinsa_marcar") {
      const f = archivoDeCarpeta(String(body.id || ""));
      f.setDescription(MARCA_IMPORTADO + " " + new Date().toISOString() + " " + String(body.nota || "").slice(0, 300));
      return out({ ok: true });
    }
    if (body.action) return out({ ok: false, error: "acción desconocida" });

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

// ── DTEs Serfinsa en Drive ────────────────────────────────────────────────────
function carpetaSerfinsa() {
  const id = PropertiesService.getScriptProperties().getProperty("SERFINSA_FOLDER_ID") || SERFINSA_FOLDER_DEFAULT;
  return DriveApp.getFolderById(id);
}

/** Recorre la carpeta (y subcarpetas) y junta los .zip/.json sin la marca de importado. */
function serfinsaListar() {
  const res = [];
  (function recorrer(folder, ruta) {
    const files = folder.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      const n = f.getName().toLowerCase();
      if (!/\.(zip|json)$/.test(n)) continue;
      if (String(f.getDescription() || "").indexOf(MARCA_IMPORTADO) === 0) continue;
      res.push({ id: f.getId(), nombre: f.getName(), ruta: ruta, bytes: f.getSize() });
    }
    const subs = folder.getFolders();
    while (subs.hasNext()) { const sf = subs.next(); recorrer(sf, ruta + "/" + sf.getName()); }
  })(carpetaSerfinsa(), "");
  return res;
}

/** Solo se aceptan archivos que estén dentro de la carpeta de Serfinsa (no cualquier id de Drive). */
function archivoDeCarpeta(id) {
  const raiz = carpetaSerfinsa().getId();
  const f = DriveApp.getFileById(id);
  const pend = [];
  const ps = f.getParents();
  while (ps.hasNext()) pend.push(ps.next());
  for (let i = 0; i < pend.length && i < 50; i++) {
    if (pend[i].getId() === raiz) return f;
    const pp = pend[i].getParents();
    while (pp.hasNext()) pend.push(pp.next());
  }
  throw new Error("el archivo no está en la carpeta de Serfinsa");
}

function serfinsaLeer(id) {
  const f = archivoDeCarpeta(id);
  const blob = f.getBlob();
  const blobs = /\.zip$/i.test(f.getName()) ? Utilities.unzip(blob) : [blob];
  const docs = [];
  blobs.forEach(function (b) {
    if (!/\.json$/i.test(b.getName() || "")) return;
    let d;
    try { d = JSON.parse(b.getDataAsString("UTF-8")); } catch (e) { return; }
    (Array.isArray(d) ? d : [d]).forEach(function (x) {
      if (!x || !x.identificacion) return;
      delete x.firmaElectronica;   // pesa mucho y el ERP no la usa
      docs.push(x);
    });
  });
  return docs;
}

function limpiar(lista) {
  return (Array.isArray(lista) ? lista : [])
    .map(function (s) { return String(s || "").trim().toLowerCase(); })
    .filter(function (s) { return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s); });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
