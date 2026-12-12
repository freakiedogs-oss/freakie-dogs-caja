// anexos-contador-mensual — arma los anexos del F-07 (IVA) de un mes y se los
// manda por correo al contador (11-dic-2026).
//
// QUIÉN LA LLAMA (siempre desde la base, nunca desde el navegador):
//   • pg_cron `contabilidad-anexos-f07-mensual` — día 5, 14:07 UTC (08:07 SV),
//     con el mes anterior → public.contabilidad_envio_mensual_cron()
//   • botón «Enviar al contador ahora» de Libros Contables → RPC
//     public.contabilidad_enviar_anexos(mes) (pasa por el gate de finanzas del proxy)
//   Ambos POSTean con el header x-contab-secret = app_secretos.contab_anexos_secret
//   (se genera en la base; no está en el repo ni en el bundle). Desplegar con
//   --no-verify-jwt: la autenticación es ese secreto.
//
// Body: { mes?: 'YYYY-MM', origen?: 'cron'|'manual', dry_run?: boolean }
//   mes por defecto = mes anterior en America/El_Salvador.
//   dry_run = genera y devuelve el resumen, sin mandar ni registrar.
//
// LÓGICA: la misma que la PWA. Los CSV salen de ../_shared/anexosF07.js (archivo
// único que también importa src/lib/reportesContabilidad.js) sobre los RPC
// contabilidad_f07_* (migración 20261211a). Solo LEE dte_service: no emite nada.
//
// CORREO (en este orden):
//   1) Apps Script mailer de Freakie (mismo mecanismo que ya manda los DTE a los
//      clientes desde la cuenta Gmail de Freakie, pero un script APARTE y genérico:
//      docs/apps-script/mailer-contador.gs). Secrets: CONTADOR_MAILER_URL (/exec)
//      y CONTADOR_MAILER_SECRET.
//   2) Si no está configurado: Resend (RESEND_API_KEY + RESEND_FROM).
// Destinatarios: public.contabilidad_config (nunca en el código).
// Cada intento queda en public.contabilidad_envios.
//
// DTEs SERFINSA DESDE DRIVE (12-dic-2026): no hay botón de subida. Los ZIP de DTEs de
// Serfinsa (CCF de comisión 03 y DCL 09 del anticipo 2 %) se dejan en la carpeta de Drive
// «Serfinsa DTEs Masivo». Antes de generar, esta función le pide al mismo Apps Script
// (acciones serfinsa_listar / serfinsa_leer / serfinsa_marcar) los archivos sin importar,
// los carga con el RPC contabilidad_importar_dtes (idempotente: lo repetido se salta) y
// marca el archivo en Drive. Corre en el envío del día 5 y en la pasada del día 4
// ({ solo_importar: true }, cron contabilidad-serfinsa-drive). Un error acá no frena el
// envío: queda como aviso en el correo.
//
// ESTADOS DE CUENTA (11-dic-2026): además de los 5 anexos, el ZIP lleva un XLSX por
// cuenta bancaria con movimientos en el mes (ESTADO_CUENTA_<BANCO>_<YYYYMM>.xlsx),
// desde el RPC contabilidad_estado_cuenta (migración 20261211b). Cuenta sin
// movimientos cargados → sin archivo y con aviso en el correo.
import { createClient } from "jsr:@supabase/supabase-js@2";
import JSZip from "npm:jszip@3.10.1";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import {
  encodeCp1252,
  generarAnexosF07,
  generarEstadosCuenta,
  mesAnteriorSV,
  rangoMesF07,
  xlsxPartes,
} from "../_shared/anexosF07.js";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

const usd = (v: number) =>
  "$" + (Number(v) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// Cliente sin tipos generados de la base: `any` evita que el rpc() genérico rechace nombres/args.
// deno-lint-ignore no-explicit-any
type Sb = any;

async function rpcPaginado(sb: Sb, fn: string, args: Record<string, unknown>) {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.rpc(fn, args).range(from, from + 999);
    if (error) throw new Error(`${fn}: ${error.message}`);
    const rows = (data ?? []) as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

type Adjunto = { name: string; mimeType: string; base64: string };

/** Partes OOXML (xlsxPartes) → bytes del .xlsx. */
async function xlsxBytes(partes: Record<string, string>) {
  const z = new JSZip();
  for (const [ruta, xml] of Object.entries(partes)) z.file(ruta, xml);
  return await z.generateAsync({ type: "uint8array", compression: "DEFLATE" }) as Uint8Array;
}

async function enviarCorreo(p: { to: string[]; cc: string[]; subject: string; body: string; adjuntos: Adjunto[] }) {
  const gasUrl = Deno.env.get("CONTADOR_MAILER_URL");
  const gasSecret = Deno.env.get("CONTADOR_MAILER_SECRET");
  if (gasUrl && gasSecret) {
    const r = await fetch(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: gasSecret, to: p.to, cc: p.cc, subject: p.subject, body: p.body, attachments: p.adjuntos }),
      redirect: "follow",
    });
    const txt = await r.text();
    let res: { ok?: boolean; error?: string } = {};
    try { res = JSON.parse(txt); } catch { /* Apps Script devolvió HTML (error de despliegue) */ }
    if (!r.ok || !res.ok) throw new Error(`Apps Script: ${res.error ?? `HTTP ${r.status} ${txt.slice(0, 160)}`}`);
    return "apps_script";
  }
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("RESEND_FROM");
  if (key && from) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        from, to: p.to, cc: p.cc.length ? p.cc : undefined, subject: p.subject, text: p.body,
        attachments: p.adjuntos.map((a) => ({ filename: a.name, content: a.base64 })),
      }),
    });
    if (!r.ok) throw new Error(`Resend: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return "resend";
  }
  throw new Error("No hay canal de correo configurado (CONTADOR_MAILER_URL/SECRET o RESEND_API_KEY/FROM)");
}

async function gasPost(payload: Record<string, unknown>) {
  const gasUrl = Deno.env.get("CONTADOR_MAILER_URL");
  const gasSecret = Deno.env.get("CONTADOR_MAILER_SECRET");
  if (!gasUrl || !gasSecret) throw new Error("Apps Script no configurado (CONTADOR_MAILER_URL/SECRET)");
  const r = await fetch(gasUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: gasSecret, ...payload }),
    redirect: "follow",
  });
  const txt = await r.text();
  // deno-lint-ignore no-explicit-any
  let res: any = {};
  try { res = JSON.parse(txt); } catch { /* HTML = error de despliegue */ }
  if (!r.ok || !res.ok) throw new Error(`Apps Script ${payload.action}: ${res.error ?? `HTTP ${r.status} ${txt.slice(0, 160)}`}`);
  return res;
}

type ImportSerfinsa = { archivos: number; docs: number; nuevos: Record<string, number>; avisos: string[] };

/** Importa al ERP los ZIP de Serfinsa que haya en la carpeta de Drive y todavía no se importaron. */
async function importarSerfinsaDrive(sb: Sb): Promise<ImportSerfinsa> {
  const out: ImportSerfinsa = { archivos: 0, docs: 0, nuevos: {}, avisos: [] };
  const { archivos } = await gasPost({ action: "serfinsa_listar" });
  for (const a of (archivos ?? []) as { id: string; nombre: string; ruta: string }[]) {
    try {
      const { docs } = await gasPost({ action: "serfinsa_leer", id: a.id });
      const lista = (docs ?? []) as unknown[];
      const tot: Record<string, number> = {};
      let rechazados = 0;
      for (let i = 0; i < lista.length; i += 100) {
        const { data, error } = await sb.rpc("contabilidad_importar_dtes", { p_docs: lista.slice(i, i + 100) });
        if (error) throw new Error(error.message);
        for (const [k, v] of Object.entries((data ?? {}) as Record<string, unknown>)) {
          if (k === "rechazados") rechazados += Array.isArray(v) ? v.length : 0;
          else if (typeof v === "number") tot[k] = (tot[k] ?? 0) + v;
        }
      }
      for (const [k, v] of Object.entries(tot)) out.nuevos[k] = (out.nuevos[k] ?? 0) + v;
      out.archivos++; out.docs += lista.length;
      if (rechazados) out.avisos.push(`Serfinsa ${a.ruta}/${a.nombre}: ${rechazados} DTE rechazado(s) (receptor, ambiente o sin sello).`);
      await gasPost({ action: "serfinsa_marcar", id: a.id, nota: `${lista.length} DTE · ${JSON.stringify(tot)}` });
    } catch (e) {
      out.avisos.push(`Serfinsa ${a.ruta}/${a.nombre}: no se pudo importar (${String((e as Error)?.message ?? e).slice(0, 200)}).`);
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "solo POST" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: sec } = await sb.from("app_secretos").select("valor").eq("clave", "contab_anexos_secret").maybeSingle();
  if (!sec?.valor || req.headers.get("x-contab-secret") !== sec.valor) return json({ ok: false, error: "no autorizado" }, 401);

  let body: { mes?: string; origen?: string; dry_run?: boolean; solo_importar?: boolean; importar?: boolean } = {};
  try { body = await req.json(); } catch { /* vacío */ }
  const mes = body.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.mes) ? body.mes : mesAnteriorSV();
  const origen = body.origen === "manual" ? "manual" : "cron";

  const registrar = async (fila: Record<string, unknown>) => {
    if (body.dry_run) return;
    const { error } = await sb.from("contabilidad_envios").insert({ periodo: mes, origen, ...fila });
    if (error) console.error("contabilidad_envios:", error.message);
  };

  // 1) DTEs de Serfinsa que estén en la carpeta de Drive (no en dry_run, salvo importar:true).
  let serf: ImportSerfinsa | null = null;
  if (!body.dry_run || body.importar) {
    try { serf = await importarSerfinsaDrive(sb); }
    catch (e) { serf = { archivos: 0, docs: 0, nuevos: {}, avisos: [`No se pudo leer la carpeta de Serfinsa en Drive: ${String((e as Error)?.message ?? e).slice(0, 200)}`] }; }
  }
  if (body.solo_importar) return json({ ok: true, mes, serfinsa: serf });

  let destinatarios: string[] = [];
  try {
    const { data: cfg, error: eCfg } = await sb.from("contabilidad_config").select("destinatarios, cc, activo").eq("id", 1).maybeSingle();
    if (eCfg) throw new Error(`contabilidad_config: ${eCfg.message}`);
    destinatarios = (cfg?.destinatarios ?? []).filter(Boolean);
    const cc: string[] = (cfg?.cc ?? []).filter(Boolean);
    if (!body.dry_run && destinatarios.length === 0) throw new Error("No hay destinatarios en contabilidad_config");

    const { desde, hasta } = rangoMesF07(mes);
    const args = { p_desde: desde, p_hasta: hasta };
    const [cfDiario, emitidos, compras, movimientos] = await Promise.all([
      rpcPaginado(sb, "contabilidad_f07_cf_diario", args),
      rpcPaginado(sb, "contabilidad_f07_emitidos", args),
      rpcPaginado(sb, "contabilidad_f07_compras", args),
      rpcPaginado(sb, "contabilidad_estado_cuenta", args),
    ]);
    const g = generarAnexosF07({ mes, cfDiario, emitidos, compras });
    const s = g.resumen as Record<string, number>;
    const ec = generarEstadosCuenta({ mes, movimientos });
    const avisos = [...g.avisos, ...ec.avisos, ...(serf?.avisos ?? [])];
    const estados = ec.estados.map((e) => ({
      nombre: e.nombre, cuenta: e.alias || e.banco, filas: e.filas, saldo_inicial: e.saldo_inicial,
      saldo_final: e.saldo_final, total_debitos: e.total_debitos, total_creditos: e.total_creditos, cuadra: e.cuadra,
    }));

    if (body.dry_run) {
      return json({ ok: true, dry_run: true, mes, resumen: s, avisos, serfinsa: serf,
        archivos: g.archivos.map((a) => ({ nombre: a.nombre, filas: a.filas, total: a.total })), estados_cuenta: estados });
    }

    // ZIP con los 5 CSV en windows-1252 (los vacíos también van: el contador ve que se revisó)
    // + un XLSX por cuenta bancaria con movimientos en el mes.
    const zip = new JSZip();
    for (const a of g.archivos) zip.file(a.nombre, encodeCp1252(a.csv));
    for (const e of ec.estados) zip.file(e.nombre, await xlsxBytes(xlsxPartes({ hoja: e.hoja, celdas: e.celdas })));
    const zipBytes: Uint8Array = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const ym = mes.replace("-", "");
    const zipName = `ANEXOS_F07_FREAKIE_${ym}.zip`;

    const [y, m] = mes.split("-").map(Number);
    const periodoTxt = `${MESES[m - 1]} ${y}`;
    const lineas = [
      `Hola,`,
      ``,
      `Adjunto los anexos del F-07 (IVA) de FREAKIE DOGS, S.A. de C.V. (NIT 0614-051223-101-0, NRC 3368168) correspondientes a ${periodoTxt}, generados por el ERP, y los estados de cuenta bancarios del mes.`,
      `Formato de carga DGII: CSV separado por ';', sin encabezado, ANSI (windows-1252).`,
      ``,
      `Archivos:`,
      ...g.archivos.map((a) => `  - ${a.nombre}: ${a.filas} fila(s), total ${usd(a.total)}`),
      ``,
      `Estados de cuenta bancarios del mes (Excel, desde los movimientos cargados en el ERP):`,
      ...(estados.length
        ? estados.map((e) => `  - ${e.nombre} (${e.cuenta}): ${e.filas} movimiento(s), saldo inicial ${usd(e.saldo_inicial)}, débitos ${usd(e.total_debitos)}, créditos ${usd(e.total_creditos)}, saldo final ${usd(e.saldo_final)}`)
        : [`  - Ninguna cuenta tiene movimientos cargados para el mes.`]),
      ...ec.avisos.map((t) => `  - ${t}`),
      ...(serf && serf.archivos ? [``, `DTEs de Serfinsa importados desde Drive en esta corrida: ${serf.archivos} archivo(s), ${serf.docs} DTE.`] : []),
      ...(serf?.avisos.length ? serf.avisos.map((t) => `  - ${t}`) : []),
      ``,
      `Resumen del mes:`,
      `  - Ventas sin IVA ni propina: ${usd(s.ventas_sin_iva_ni_propina)} (propina excluida: ${usd(s.propina)})`,
      `  - Débito fiscal: ${usd(s.debito)}`,
      `  - Crédito fiscal (compras): ${usd(s.credito)}`,
      `  - Percepción 1 % (casilla 163): ${usd(s.percepcion)}`,
      `  - Anticipo 2 % tarjetas (casilla 161): ${usd(s.anticipo)}`,
      `  - Pago a cuenta 1.75 %: base ${usd(s.pago_a_cuenta_base)} → ${usd(s.pago_a_cuenta)}`,
      `  - Impuesto estimado (débito − crédito − percepción − anticipo, sin remanente): ${usd(s.impuesto_estimado)}`,
      ...(g.avisos.length ? [``, `Avisos (anexos):`, ...g.avisos.map((t) => `  - ${t}`)] : []),
      ``,
      `Correo automático del ERP de Freakie Dogs (${origen === "cron" ? "envío mensual programado" : "envío manual desde Libros Contables"}).`,
    ];

    const canal = await enviarCorreo({
      to: destinatarios,
      cc,
      subject: `Freakie Dogs — Anexos F-07 IVA y estados de cuenta ${periodoTxt}`,
      body: lineas.join("\n"),
      adjuntos: [{ name: zipName, mimeType: "application/zip", base64: encodeBase64(zipBytes) }],
    });

    const archivos = [
      ...g.archivos.map((a) => ({ nombre: a.nombre, filas: a.filas, total: a.total })),
      ...estados.map((e) => ({ nombre: e.nombre, filas: e.filas, total: e.saldo_final })),
    ];
    await registrar({ canal, destinatarios: [...destinatarios, ...cc], archivos, resumen: { ...s, avisos, estados_cuenta: estados }, ok: true });
    return json({ ok: true, mes, canal, archivos, resumen: s, avisos, estados_cuenta: estados, serfinsa: serf });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 1000);
    await registrar({ destinatarios, ok: false, error: msg });
    return json({ ok: false, mes, error: msg }, 500);
  }
});
