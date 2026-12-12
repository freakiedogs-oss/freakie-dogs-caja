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
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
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
      // Clase (col. B): 4 = DTE (col. D = código de generación sin guiones); 2 = Formulario Único y
      // 1 = imprenta (col. D = número del documento, p. ej. los CCF en papel de La Constancia).
      const clase = ['1', '2', '4'].includes(String(r.clase ?? '')) ? String(r.clase) : '4'
      return [fechaF07(r.fecha), clase, r.tipo, sinGuiones(r.cg), identProveedor(r), textoF07(r.proveedor_nombre).slice(0, 200),
        f2(exe), '0.00', '0.00', f2(grav), '0.00', '0.00', '0.00', f2(r.iva), f2(exe + grav), '',
        ...clasificacionRenta(r), '3']
    })
  return rows.sort((a, b) => ordFecha(a[0]) - ordFecha(b[0]) || a[3].localeCompare(b[3]))
}

// ── Casilla 161: anticipo a cuenta 2 % tarjetas (anexo 6, 8 columnas) ────────
// Comprobantes de retención (07) y Documentos Contables de Liquidación (09) de los
// agentes. Serfinsa usa el 09: uno por sucursal y día (base = montoSujetoPercepcion,
// 2 % = ivaPercibido), que el RPC trae de public.compras_dcl.
export const TIPOS_ANTICIPO = ['07', '09']
export function filasCasilla161({ compras = [] }) {
  return comprasUnicas(compras)
    .filter((r) => TIPOS_ANTICIPO.includes(r.tipo))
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
    .map((r) => {
      // El portal valida percepción = 1 % del monto sujeto (tolera 1 centavo de redondeo). Si el
      // proveedor percibió sobre una base distinta a la gravada (p. ej. La Constancia sobre parte del
      // pedido), el monto sujeto es la base real: percepción ÷ 1 %.
      const g = num(r.gravada), p = num(r.percibido)
      const base = Math.abs(r2(g * 0.01) - p) >= 0.02 ? r2(p / 0.01) : g
      return [identProveedor(r), fechaF07(r.fecha), r.tipo, '-', correlativoControl(r.nc, sinGuiones(r.cg)),
        f2(base), f2(p), '', '8']
    })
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
    if (TIPOS_ANTICIPO.includes(r.tipo)) { s.anticipo_docs++; s.anticipo += num(r.iva_retenido); s.anticipo_sujeto += num(r.sujeto_retencion); continue }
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
    avisos.push('Casilla 161 vacía: no hay DCL (09) ni comprobantes de retención (07) de tarjetas para este mes. Si hubo anticipo 2 %, cargá los DTE de Serfinsa antes de presentar.')
  }
  const sinSello = compras.filter((c) => TIPOS_ANTICIPO.includes(c.tipo) && !c.sello).length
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

// ============================================================================
// ESTADOS DE CUENTA BANCARIOS del mes (para el contador) — 11-dic-2026
// ----------------------------------------------------------------------------
// Un XLSX por cuenta con movimientos en el mes: ESTADO_CUENTA_<BANCO>_<YYYYMM>.xlsx
// Columnas: Fecha | Referencia | Descripción | Débito | Crédito | Saldo, con fila de
// SALDO INICIAL arriba y SALDO FINAL abajo. Cuenta sin movimientos cargados → no hay
// archivo, va un aviso. Fuente: RPC contabilidad_estado_cuenta(desde, hasta)
// (migración 20261211b): una fila por movimiento (orden fecha, id) y, para la cuenta
// sin movimientos en el rango, UNA fila con fecha = null.
//
// El XLSX se arma a mano (OOXML mínimo, cadenas inline, sin sharedStrings) para que
// este archivo siga sin imports: xlsxPartes() devuelve { ruta: xml } y quien llama
// lo comprime con JSZip (la PWA y la Edge Function ya lo usan para el ZIP).
// ============================================================================

/** 'Banco Agrícola' → 'AGRICOLA', 'BAC' → 'BAC' (para el nombre del archivo). */
export function slugBanco(banco) {
  const s = String(banco || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\bBANCO\b/g, ' ').replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return s || 'BANCO'
}

/**
 * @typedef {{cuenta_id:number, banco:string, alias:string, nombre:string, titulo:string, filas:number,
 *   saldo_inicial:number, saldo_final:number, total_debitos:number, total_creditos:number,
 *   cuadra:boolean, hoja:string, celdas:any[][]}} EstadoCuenta
 * @param {{mes:string, movimientos:any[]}} p  filas de contabilidad_estado_cuenta
 * @returns {{estados:EstadoCuenta[], avisos:string[]}}
 */
export function generarEstadosCuenta({ mes, movimientos = [] }) {
  const { desde, hasta } = rangoMesF07(mes)
  const ym = String(mes).replace('-', '')
  const cuentas = new Map()
  for (const r of movimientos) {
    const id = String(r.cuenta_id)
    if (!cuentas.has(id)) cuentas.set(id, { info: r, movs: [] })
    if (r.fecha) cuentas.get(id).movs.push(r)
  }
  const porSlug = new Map()
  for (const { info } of cuentas.values()) {
    const sl = slugBanco(info.banco)
    porSlug.set(sl, (porSlug.get(sl) || 0) + 1)
  }

  const estados = [], avisos = []
  for (const [id, { info, movs }] of [...cuentas.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const nombreCuenta = info.alias || info.banco || `Cuenta ${id}`
    if (movs.length === 0) {
      avisos.push(`${nombreCuenta}: sin movimientos cargados en el ERP para el mes; no se adjunta estado de cuenta.`)
      continue
    }
    movs.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || Number(a.tx_id) - Number(b.tx_id))
    const p0 = movs[0]
    const saldoInicial = r2(num(p0.balance) - num(p0.credito) + num(p0.debito))
    const saldoFinal = r2(movs[movs.length - 1].balance)
    let deb = 0, cred = 0, cortes = 0
    movs.forEach((m, i) => {
      deb += num(m.debito); cred += num(m.credito)
      if (i > 0 && Math.abs(num(movs[i - 1].balance) + num(m.credito) - num(m.debito) - num(m.balance)) > 0.005) cortes++
    })
    deb = r2(deb); cred = r2(cred)

    const sl = slugBanco(info.banco)
    const sufijo = porSlug.get(sl) > 1 ? `_${String(info.numero_cuenta || id).replace(/[^0-9A-Za-z]/g, '').slice(-4) || id}` : ''
    const nombre = `ESTADO_CUENTA_${sl}${sufijo}_${ym}.xlsx`

    const filas = [
      [{ v: `ESTADO DE CUENTA · ${info.banco || ''}${info.alias && info.alias !== info.banco ? ` · ${info.alias}` : ''}`, s: 'b' }],
      [`${EMISOR_F07.razon} · NIT 0614-051223-101-0 · NRC ${EMISOR_F07.nrc}`],
      [`Cuenta ${info.numero_cuenta || ''} (${info.moneda || 'USD'}) · Período ${fechaF07(desde)} al ${fechaF07(hasta)}`],
      ['Fuente: movimientos bancarios cargados en el ERP de Freakie Dogs (no sustituye al estado de cuenta oficial del banco).'],
      [],
      ['Fecha', 'Referencia', 'Descripción', 'Débito', 'Crédito', 'Saldo'].map((v) => ({ v, s: 'b' })),
      [{ d: desde }, '', { v: 'SALDO INICIAL', s: 'b' }, null, null, { n: saldoInicial, s: 'mb' }],
      ...movs.map((m) => [{ d: m.fecha }, String(m.referencia ?? ''), String(m.descripcion ?? ''),
        num(m.debito) ? { n: r2(m.debito) } : null, num(m.credito) ? { n: r2(m.credito) } : null, { n: r2(m.balance) }]),
      [{ d: hasta }, '', { v: 'SALDO FINAL', s: 'b' }, { n: deb, s: 'mb' }, { n: cred, s: 'mb' }, { n: saldoFinal, s: 'mb' }],
      [],
      [`${movs.length} movimiento(s) · Saldo inicial ${f2(saldoInicial)} + créditos ${f2(cred)} − débitos ${f2(deb)} = ${f2(saldoInicial + cred - deb)}`],
    ]

    const cuadra = Math.abs(saldoInicial + cred - deb - saldoFinal) <= 0.005 && cortes === 0
    if (!cuadra) avisos.push(`${nombreCuenta}: el saldo no encadena en ${cortes} movimiento(s) del mes (¿movimientos faltantes o duplicados?). Revisar antes de usarlo.`)
    if (info.saldo_previo != null && Math.abs(num(info.saldo_previo) - saldoInicial) > 0.005) {
      avisos.push(`${nombreCuenta}: el saldo inicial (${f2(saldoInicial)}) no coincide con el último saldo del mes anterior en el ERP (${f2(info.saldo_previo)}).`)
    }
    const ultima = String(movs[movs.length - 1].fecha).slice(0, 10)
    const dias = (Date.parse(hasta) - Date.parse(ultima)) / 86400000
    if (dias > 4) avisos.push(`${nombreCuenta}: movimientos cargados solo hasta el ${fechaF07(ultima)}; el estado de cuenta del mes puede estar incompleto.`)

    estados.push({
      cuenta_id: Number(id), banco: info.banco, alias: info.alias, nombre, titulo: `Estado de cuenta · ${nombreCuenta}`,
      filas: movs.length, saldo_inicial: saldoInicial, saldo_final: saldoFinal, total_debitos: deb, total_creditos: cred,
      cuadra, hoja: slugBanco(info.alias || info.banco).slice(0, 31), celdas: filas,
    })
  }
  return { estados, avisos }
}

// ── XLSX mínimo (OOXML) ─────────────────────────────────────────────────────
// Celda: string | number | null | { v:string, s? } | { n:number, s? } | { d:'YYYY-MM-DD' }
// Estilos: 0 normal · 1 negrita · 2 monto #,##0.00 · 3 fecha dd/mm/yyyy · 4 monto en negrita
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // caracteres de control no válidos en XML 1.0
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
const colLetra = (i) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s }
const serialExcel = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  return m ? Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000) : null
}

/**
 * @param {{hoja?:string, celdas:any[][], anchos?:number[]}} p
 * @returns {Record<string,string>} ruta → contenido XML (insertar en este orden en el ZIP)
 */
export function xlsxPartes({ hoja = 'Hoja1', celdas = [], anchos = [12, 22, 60, 14, 14, 16] }) {
  const estilo = { b: 1, m: 2, mb: 4 }
  const filasXml = celdas.map((fila, ri) => {
    const cs = (fila || []).map((c, ci) => {
      const ref = `${colLetra(ci)}${ri + 1}`
      if (c === null || c === undefined || c === '') return ''
      if (typeof c === 'number') return Number.isFinite(c) ? `<c r="${ref}" s="2"><v>${c}</v></c>` : ''
      if (typeof c === 'string') return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(c)}</t></is></c>`
      if (c.d !== undefined) {
        const n = serialExcel(c.d)
        return n === null ? '' : `<c r="${ref}" s="3"><v>${n}</v></c>`
      }
      if (c.n !== undefined) return Number.isFinite(Number(c.n)) ? `<c r="${ref}" s="${estilo[c.s] ?? 2}"><v>${Number(c.n)}</v></c>` : ''
      return `<c r="${ref}" t="inlineStr"${c.s ? ` s="${estilo[c.s] ?? 0}"` : ''}><is><t xml:space="preserve">${xmlEsc(c.v ?? '')}</t></is></c>`
    }).join('')
    return `<row r="${ri + 1}">${cs}</row>`
  }).join('')
  const cols = anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')
  const nombreHoja = xmlEsc(String(hoja).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja1')
  return {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<sheets><sheet name="${nombreHoja}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '</Relationships>',
    'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>'
      + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="5">'
      + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
      + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
      + '<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'
      + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + '</styleSheet>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + `<cols>${cols}</cols><sheetData>${filasXml}</sheetData></worksheet>`,
  }
}
