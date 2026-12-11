// ============================================================================
// anexosF07.js — Anexos del F-07 (IVA mensual, DGII El Salvador) de Freakie Dogs
// ----------------------------------------------------------------------------
// FUENTE ÚNICA de la lógica: la importan la PWA (src/lib/reportesContabilidad.js,
// vía Vite) y la Edge Function `anexos-contador-mensual` (Deno). Por eso es JS
// puro: sin imports, sin `db`, sin DOM. Funciones puras: filas → CSV.
//
// Formato = el de los archivos que Ángel (contador) ya presentó con éxito:
//   • separador ';', SIN encabezado, CRLF al final de CADA línea (también la última)
//   • codificación windows-1252 (ANSI) — ver encodeCp1252()
//   • fecha d/mm/aaaa: día sin cero a la izquierda, mes con dos dígitos (5/12/2025)
//   • montos con punto y 2 decimales, sin separador de miles
//   • la última columna es el número de anexo
//
// Filas de entrada = salida de los RPC de la migración 20261211a:
//   cfDiario  ← contabilidad_f07_cf_diario(desde, hasta)
//   emitidos  ← contabilidad_f07_emitidos(desde, hasta)
//   compras   ← contabilidad_f07_compras(desde, hasta)
// Port de los generadores en Python que produjeron los anexos validados
// (gen_ventas.py / gen_compras.py).
// ============================================================================

export const EMISOR_F07 = {
  razon: 'FREAKIE DOGS, S.A. de C.V.',
  nit: '06140512231010',
  nrc: '3368168',
}
export const TASA_PAGO_A_CUENTA = 0.0175

// ── Formato ─────────────────────────────────────────────────────────────────
const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
export const r2 = (v) => {
  const n = num(v)
  // +Number.EPSILON evita 1.005 → 1.00; el `|| 0` elimina el -0
  return (Math.round((n + Math.sign(n) * Number.EPSILON) * 100) / 100) || 0
}
/** Monto con punto y 2 decimales, sin miles. */
export const f2 = (v) => r2(v).toFixed(2)

/** 'YYYY-MM-DD' (o timestamp) → 'd/mm/yyyy' (día sin cero, mes con dos dígitos). */
export function fechaF07(iso) {
  const s = String(iso || '').slice(0, 10)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return ''
  return `${Number(m[3])}/${m[2]}/${m[1]}`
}
/** Clave de orden por fecha a partir de 'd/mm/yyyy'. */
const ordFecha = (dmy) => {
  const [d, mo, y] = String(dmy).split('/').map(Number)
  return y * 10000 + mo * 100 + d
}
/** Quita guiones y espacios; mayúsculas (códigos de generación, números de control). */
export const sinGuiones = (s) => String(s ?? '').replace(/[-\s]/g, '').toUpperCase()
/** Texto libre seguro para el CSV: sin ';' ni saltos de línea (los espacios internos se respetan, como en lo ya presentado). */
export const textoF07 = (s) => String(s ?? '').replace(/;/g, ',').replace(/[\r\n\t]+/g, ' ').trim()

/** Filas → CSV con ';' y CRLF al final de cada línea. */
export function toCsvF07(rows) {
  return rows.map((r) => r.map((c) => String(c ?? '')).join(';') + '\r\n').join('')
}

// ── windows-1252 ─────────────────────────────────────────────────────────────
// 0x00–0x7F y 0xA0–0xFF coinciden con Unicode; 0x80–0x9F tienen esta tabla.
const CP1252_EXTRA = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
}
/** String → bytes windows-1252. Lo que no existe en la página se reemplaza por su letra base o '?'. */
export function encodeCp1252(str) {
  const s = String(str ?? '')
  const out = new Uint8Array(s.length * 2) // margen: un caracter compuesto puede expandirse
  let j = 0
  for (const ch of s) {
    let cp = ch.codePointAt(0)
    if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) { out[j++] = cp; continue }
    if (CP1252_EXTRA[cp] !== undefined) { out[j++] = CP1252_EXTRA[cp]; continue }
    // Caracter fuera de la página: probar sin diacríticos (p. ej. 'ő' → 'o')
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
    cp = base.codePointAt(0) ?? 0x3f
    out[j++] = base.length === 1 && (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) ? cp : 0x3f
  }
  return out.slice(0, j)
}

// ── Anexo 2: Ventas a consumidor final (23 columnas) ────────────────────────
// Una fila por día y por fuente (QUANTO / POS). Gravadas CON IVA. La propina
// (totalNoGravado) NO es venta: queda fuera. Exportación (11) a zona franca/tasa 0
// va en el mismo anexo, tipo 11, monto en la columna R, una fila por día.
export function filasConsumidorFinal({ cfDiario = [], emitidos = [] }) {
  const rows = []
  for (const r of cfDiario) {
    const grav = num(r.gravada_con_iva), exe = num(r.exenta), ns = num(r.no_sujeta)
    rows.push([fechaF07(r.fecha), '4', '01', 'N/A', 'N/A', 'N/A', 'N/A', sinGuiones(r.cg_del), sinGuiones(r.cg_al), '',
      f2(exe), '0.00', f2(ns), f2(grav), '0.00', '0.00', '0.00', '0.00', '0.00', f2(grav + exe + ns), '01', '03', '2'])
  }
  const exp = new Map()
  for (const r of emitidos.filter((x) => x.tipo === '11')) {
    const k = String(r.fecha).slice(0, 10)
    if (!exp.has(k)) exp.set(k, [])
    exp.get(k).push(r)
  }
  for (const [fecha, docs] of exp) {
    docs.sort((a, b) => String(a.nc).localeCompare(String(b.nc)))
    const tot = docs.reduce((a, d) => a + num(d.gravada) + num(d.exenta) + num(d.no_sujeta), 0)
    rows.push([fechaF07(fecha), '4', '11', 'N/A', 'N/A', 'N/A', 'N/A', sinGuiones(docs[0].cg), sinGuiones(docs[docs.length - 1].cg), '',
      '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', f2(tot), '0.00', f2(tot), '01', '03', '2'])
  }
  return rows.sort((a, b) => ordFecha(a[0]) - ordFecha(b[0]) || a[2].localeCompare(b[2]) || a[7].localeCompare(b[7]))
}

// ── Anexo 1: Ventas a contribuyentes (20 columnas) — 03 CCF, 05 NC, 06 ND ────
// Identificación: NIT (14) del receptor; si no hay, NRC sin ceros a la izquierda.
export function filasContribuyentes({ emitidos = [] }) {
  const rows = emitidos
    .filter((r) => ['03', '05', '06'].includes(r.tipo))
    .map((r) => {
      const grav = num(r.gravada), exe = num(r.exenta), ns = num(r.no_sujeta), iva = num(r.iva)
      const ident = sinGuiones(r.receptor_nit) || sinGuiones(r.receptor_nrc).replace(/^0+/, '')
      return [fechaF07(r.fecha), '4', r.tipo, sinGuiones(r.nc), String(r.sello || '').trim(), sinGuiones(r.cg), sinGuiones(r.cg),
        ident, textoF07(r.receptor_nombre), f2(exe), f2(ns), f2(grav), f2(iva), '0.00', '0.00', f2(grav + exe + ns + iva),
        '', '01', '03', '1']
    })
  return rows.sort((a, b) => ordFecha(a[0]) - ordFecha(b[0]) || a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]))
}

// ── Anexo 3: Compras (21 columnas) — 03, 05, 06 ─────────────────────────────
// Q;R;S;T (clasificación Renta): la de contabilidad_clasificacion_proveedor si el
// NIT está; si no, 1;2;2;1 para gastos (bancos, telecom, energía, seguros, software…)
// y 1;1;2;5 para costo (comida/insumos). Q automático: 1 si hay gravadas, 2 si no.
export const GASTO_KW = ['BANCO', 'FINANCIER', 'SERFINSA', 'CLARO', 'TIGO', 'TELEMOVIL', 'CTE', 'AES', 'CAESS',
  'DELSUR', 'EEO', 'CLESA', 'ANDA', 'SEGURO', 'ASEGURADORA', 'N1CO', 'CREDOMATIC',
  'FONDO DE ACTIVIDADES', 'MINISTERIO', 'PUBLICIDAD', 'META ', 'GOOGLE', 'SOFTWARE']

export function clasificacionRenta(r) {
  const q = r.tipo_operacion || (num(r.gravada) > 0 ? '1' : '2')
  if (r.clasificacion && r.sector && r.tipo_costo_gasto) return [q, String(r.clasificacion), String(r.sector), String(r.tipo_costo_gasto)]
  const p = String(r.proveedor_nombre || '').toUpperCase()
  return GASTO_KW.some((k) => p.includes(k)) ? [q, '2', '2', '1'] : [q, '1', '2', '5']
}

const comprasUnicas = (compras) => {
  const seen = new Set()
  return compras.filter((r) => {
    const k = sinGuiones(r.cg)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}
const identProveedor = (r) => sinGuiones(r.proveedor_nit) || sinGuiones(r.proveedor_nrc).replace(/^0+/, '')

export function filasCompras({ compras = [] }) {
  const rows = comprasUnicas(compras)
    .filter((r) => ['03', '05', '06'].includes(r.tipo))
    .map((r) => {
      const exe = num(r.exenta), grav = num(r.gravada)
      return [fechaF07(r.fecha), '4', r.tipo, sinGuiones(r.cg), identProveedor(r), textoF07(r.proveedor_nombre).slice(0, 200),
        f2(exe), '0.00', '0.00', f2(grav), '0.00', '0.00', '0.00', f2(r.iva), f2(exe + grav), '',
        ...clasificacionRenta(r), '3']
    })
  return rows.sort((a, b) => ordFecha(a[0]) - ordFecha(b[0]) || a[3].localeCompare(b[3]))
}

// ── Casilla 161: anticipo a cuenta 2 % tarjetas (anexo 6, 8 columnas) ────────
// Comprobantes de retención (07) recibidos de los agentes (emisores de tarjeta).
export function filasCasilla161({ compras = [] }) {
  return comprasUnicas(compras)
    .filter((r) => r.tipo === '07')
    .map((r) => [identProveedor(r), fechaF07(r.fecha), String(r.sello || '').trim(), sinGuiones(r.cg),
      f2(r.sujeto_retencion), f2(r.iva_retenido), '', '6'])
    .sort((a, b) => ordFecha(a[1]) - ordFecha(b[1]) || a[3].localeCompare(b[3]))
}

// ── Casilla 163: percepción 1 % (anexo 8, 9 columnas) ───────────────────────
// Serie '-' y N° = correlativo (último segmento numérico del número de control,
// como entero): así lo aceptó el portal en el anexo de Ángel.
export function correlativoControl(nc, fallback = '') {
  const ult = String(nc || '').split('-').pop()
  return /^\d+$/.test(ult || '') ? String(parseInt(ult, 10)) : fallback
}
export function filasCasilla163({ compras = [] }) {
  return comprasUnicas(compras)
    .filter((r) => ['03', '05', '06'].includes(r.tipo) && num(r.percibido) > 0)
    .map((r) => [identProveedor(r), fechaF07(r.fecha), r.tipo, '-', correlativoControl(r.nc, sinGuiones(r.cg)),
      f2(r.gravada), f2(r.percibido), '', '8'])
    .sort((a, b) => ordFecha(a[1]) - ordFecha(b[1]) || a[0].localeCompare(b[0]))
}

// ── Resumen mensual ─────────────────────────────────────────────────────────
// Débito = IVA de facturas (contenido) + IVA de CCF/ND − NC. Crédito = IVA de
// compras 03/06 − 05. Pago a cuenta = ventas sin IVA ni propina × 1.75 %.
export function resumenF07({ cfDiario = [], emitidos = [], compras = [] }) {
  const s = {
    cf_dias: 0, cf_docs: 0, cf_gravada_con_iva: 0, cf_iva: 0, cf_exenta: 0, cf_no_sujeta: 0, propina: 0,
    ccf_docs: 0, ccf_gravada: 0, ccf_iva: 0, ccf_exenta: 0, exportacion: 0,
    compras_docs: 0, compras_gravada: 0, compras_exenta: 0, credito: 0,
    percepcion: 0, percepcion_docs: 0, anticipo: 0, anticipo_docs: 0, anticipo_sujeto: 0,
  }
  for (const r of cfDiario) {
    s.cf_dias++; s.cf_docs += num(r.n)
    s.cf_gravada_con_iva += num(r.gravada_con_iva); s.cf_iva += num(r.iva)
    s.cf_exenta += num(r.exenta); s.cf_no_sujeta += num(r.no_sujeta); s.propina += num(r.propina)
  }
  for (const r of emitidos) {
    if (r.tipo === '11') { s.exportacion += num(r.gravada) + num(r.exenta) + num(r.no_sujeta); continue }
    if (!['03', '05', '06'].includes(r.tipo)) continue
    const sg = r.tipo === '05' ? -1 : 1
    s.ccf_docs++
    s.ccf_gravada += sg * num(r.gravada); s.ccf_iva += sg * num(r.iva); s.ccf_exenta += sg * (num(r.exenta) + num(r.no_sujeta))
  }
  for (const r of comprasUnicas(compras)) {
    if (r.tipo === '07') { s.anticipo_docs++; s.anticipo += num(r.iva_retenido); s.anticipo_sujeto += num(r.sujeto_retencion); continue }
    if (!['03', '05', '06'].includes(r.tipo)) continue
    const sg = r.tipo === '05' ? -1 : 1
    s.compras_docs++
    s.compras_gravada += sg * num(r.gravada); s.compras_exenta += sg * num(r.exenta); s.credito += sg * num(r.iva)
    if (num(r.percibido) > 0) { s.percepcion_docs++; s.percepcion += sg * num(r.percibido) }
  }
  const debito = s.cf_iva + s.ccf_iva
  const ventas_sin_iva = (s.cf_gravada_con_iva - s.cf_iva) + s.cf_exenta + s.cf_no_sujeta + s.ccf_gravada + s.ccf_exenta + s.exportacion
  const out = {}
  for (const [k, v] of Object.entries(s)) out[k] = k.endsWith('_docs') || k === 'cf_dias' ? v : r2(v)
  return {
    ...out,
    debito: r2(debito),
    credito: r2(s.credito),
    ventas_sin_iva_ni_propina: r2(ventas_sin_iva),
    pago_a_cuenta_base: r2(ventas_sin_iva),
    pago_a_cuenta: r2(ventas_sin_iva * TASA_PAGO_A_CUENTA),
    // Informativo: no considera remanente del mes anterior ni retenciones 1 % (casilla 162).
    impuesto_estimado: r2(debito - s.credito - s.percepcion - s.anticipo),
  }
}

// ── Todo junto ──────────────────────────────────────────────────────────────
/**
 * @param {{mes:string, cfDiario:any[], emitidos:any[], compras:any[]}} p  mes 'YYYY-MM'
 * @returns {{mes:string, archivos:{clave:string,nombre:string,titulo:string,anexo:string,filas:number,total:number,csv:string,rows:string[][]}[], resumen:object, avisos:string[]}}
 */
export function generarAnexosF07({ mes, cfDiario = [], emitidos = [], compras = [] }) {
  const ym = String(mes).replace('-', '')
  const sumCol = (rows, i) => r2(rows.reduce((a, r) => a + num(r[i]), 0))
  const defs = [
    { clave: 'consumidor_final', nombre: `ANEXO_CONSUMIDOR_FINAL_${ym}.csv`, titulo: 'Anexo 2 · Consumidor final', anexo: '2',
      rows: filasConsumidorFinal({ cfDiario, emitidos }), colTotal: 19 },
    { clave: 'contribuyentes', nombre: `ANEXO_CONTRIBUYENTES_${ym}.csv`, titulo: 'Anexo 1 · Contribuyentes (CCF/NC/ND)', anexo: '1',
      rows: filasContribuyentes({ emitidos }), colTotal: 15 },
    { clave: 'compras', nombre: `ANEXO_DE_COMPRAS_${ym}.csv`, titulo: 'Anexo 3 · Compras', anexo: '3',
      rows: filasCompras({ compras }), colTotal: 14 },
    { clave: 'casilla_161', nombre: `CASILLA_161_${ym}.csv`, titulo: 'Casilla 161 · Anticipo 2 % tarjetas', anexo: '6',
      rows: filasCasilla161({ compras }), colTotal: 5 },
    { clave: 'casilla_163', nombre: `CASILLA_163_${ym}.csv`, titulo: 'Casilla 163 · Percepción 1 %', anexo: '8',
      rows: filasCasilla163({ compras }), colTotal: 6 },
  ]
  const archivos = defs.map((d) => ({
    clave: d.clave, nombre: d.nombre, titulo: d.titulo, anexo: d.anexo,
    filas: d.rows.length, total: sumCol(d.rows, d.colTotal), rows: d.rows, csv: toCsvF07(d.rows),
  }))
  const avisos = []
  if (archivos[3].filas === 0) {
    avisos.push('Casilla 161 vacía: no hay comprobantes de retención (07) de tarjetas en compras_dte para este mes. Si hubo anticipo 2 %, cargalos antes de presentar.')
  }
  const sinSello = compras.filter((c) => c.tipo === '07' && !c.sello).length
  if (sinSello) avisos.push(`${sinSello} comprobante(s) de retención sin sello: la casilla 161 los lleva con el sello vacío.`)
  if (cfDiario.length === 0) avisos.push('No hay ventas a consumidor final en el mes (¿mes futuro o datos sin cargar?).')
  if (compras.length === 0) avisos.push('No hay compras con DTE recibidas en el mes.')
  return { mes, archivos, resumen: resumenF07({ cfDiario, emitidos, compras }), avisos }
}

/** Rango de un mes 'YYYY-MM' → { desde:'YYYY-MM-01', hasta:'YYYY-MM-último' }. */
export function rangoMesF07(mes) {
  const [y, m] = String(mes).split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mm = String(m).padStart(2, '0')
  return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-${String(last).padStart(2, '0')}` }
}

/** Mes anterior 'YYYY-MM' en hora de El Salvador (UTC-6 fijo, sin DST). */
export function mesAnteriorSV(now = new Date()) {
  const sv = new Date(now.getTime() - 6 * 3600 * 1000)
  let y = sv.getUTCFullYear(), m = sv.getUTCMonth() // 0-based → mes anterior en 1-based
  if (m === 0) { y -= 1; m = 12 }
  return `${y}-${String(m).padStart(2, '0')}`
}
