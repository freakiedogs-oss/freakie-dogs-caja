// ─── 📊 Dashboard de flujo de caja (Pagos & CxP) ───────────────────────────
// Pedido de Jose (10-dic-2026): «un panorama claro de cuánto dinero hace falta o sobra por mes,
// reflejando la realidad y desglosando categorías». Todo sale de la BD:
//   fn_flujo_caja_mensual()  → 6 meses reales del BAC + mes en curso + 6 proyectados (por categoría)
//   fn_liquidez_dashboard()  → vencimientos de CxP por tramo
//   v_liquidez_movimientos   → salidas sin clasificar más grandes (se categorizan aquí mismo)
// 10-dic (2): separa OPERACIÓN (venta − costos) de FINANCIAMIENTO (préstamos que entran − repagos a
// socios, Kaeru/Kako, cuenta propia, bancos y tarjeta) y suma el efectivo que las sucursales gastan
// antes de depositar (entra como venta y sale como compra/planilla en efectivo).
import { useState, useEffect, useMemo } from 'react'
import { dbFin } from '../../supabaseFinanzas'
import InfoTip from '../ui/InfoTip'

// Paleta (tema oscuro): slots categóricos validados + status reservados para falta/sobra.
const C = {
  venta: '#338ced', otros: '#00a888', salidas: '#e76624', fin: '#a87bf0',
  bueno: '#0aac23', malo: '#dc3c3d', aviso: '#fbb315',
  ink: '#efefef', ink2: '#9c9c9c', grid: '#303030', surface: '#191919',
}

const ENT_OP = [
  ['tarjeta', 'Tarjeta (POS)'],
  ['efectivo', 'Efectivo depositado por sucursales'],
  ['efectivo_sucursal', 'Efectivo gastado en la sucursal antes de depositar'],
  ['peya', 'PedidosYa (deposita los viernes)'],
  ['transferencia', 'Transferencias y links de pago'],
]
const ENT_FIN = [
  ['fin_cuenta_propia', 'Del Agrícola (rotativo que regresa)'],
  ['fin_kaeru_kako', 'Préstamos de Kaeru / Kako'],
  ['fin_socios', 'Aportes de socios'],
  ['otro_ingreso', 'Otros (remesas, abonos)'],
]
const SAL_OP = [
  ['costo_comida', 'Costo de comida'],
  ['insumo_venta', 'Empaque e insumos'],
  ['compras_efectivo_suc', 'Compras en efectivo en sucursal'],
  ['planilla', 'Planilla (banco + efectivo)'],
  ['salario_socios', 'Salario de socios (Cesar y Francisco)'],
  ['costo_fijo', 'Alquileres y servicios'],
  ['gastos_operativos', 'Gastos operativos (gas, transporte, limpieza…)'],
  ['impuestos', 'Impuestos'],
  ['activo_fijo', 'Equipo e inversión'],
  ['local_olimpica', 'Local nuevo Olímpica'],
  ['sin_clasificar', 'Sin clasificar'],
]
const SAL_FIN = [
  ['repago_socios', 'Repago a socios'],
  ['repago_kaeru_kako', 'Repago a Kaeru / Kako'],
  ['traspaso_cuenta_propia', 'Al Agrícola (rotativo + cuota decreciente)'],
  ['prestamo_bancario', 'Cuotas de préstamos'],
  ['tarjeta_credito', 'Tarjeta de crédito'],
  ['gasto_financiero', 'Otros cargos financieros'],
]
// Lo que se puede asignar a una salida sin clasificar (fn_fin_tercero_categorizar)
const OPC_CATEGORIA = [
  ['costo_comida', 'Costo de comida'], ['insumo_venta', 'Empaque e insumos'], ['planilla', 'Planilla / empleado'],
  ['costo_fijo', 'Alquiler o servicio'], ['gastos_operativos', 'Gasto operativo'], ['gastos_logisticos', 'Transporte / logística'],
  ['limpieza', 'Limpieza / mantenimiento'], ['activo_fijo', 'Equipo e inversión'], ['impuestos_dgii', 'Impuestos'],
  ['socios', 'Repago a socio'], ['prestamo', 'Cuota de préstamo'],
]
const suma = (o, lista) => lista.reduce((a, [k]) => a + n0(o?.[k]), 0)
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const mesCorto = (ym) => { const [y, m] = ym.split('-'); return `${MES[+m - 1]} ${y.slice(2)}` }
const n0 = (v) => Number(v || 0)
const fmt = (n) => n == null ? '—' : `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`
const fmtK = (n) => n == null ? '—' : `${n < 0 ? '−' : ''}$${Math.abs(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K`
const fmtFecha = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: 'short' }) : '—'

function resumir(m) {
  const e = m.entradas || {}, s = m.salidas || {}
  const venta = suma(e, ENT_OP), salOp = suma(s, SAL_OP)
  const finIn = m.tipo === 'proyectado' ? 0 : suma(e, ENT_FIN), salFin = suma(s, SAL_FIN)
  return { ...m, venta, finIn, salOp, salFin, sal: salOp + salFin, netoOp: venta - salOp, netoFin: finIn - salFin,
           neto: venta - salOp + finIn - salFin }
}

function Kpi({ titulo, valor, sub, color = C.ink, tip }) {
  return (
    <div className="card" style={{ padding: 12 }}>
      <div style={{ fontSize: 11, color: C.ink2, fontWeight: 600 }}>{titulo}{tip && <InfoTip text={tip} />}</div>
      <div style={{ fontSize: 21, fontWeight: 800, color, marginTop: 2 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: C.ink2, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function Leyenda({ items }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11, color: C.ink2, marginBottom: 6 }}>
      {items.map(([c, l, dash]) => (
        <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          {dash
            ? <svg width="18" height="8"><line x1="0" y1="4" x2="18" y2="4" stroke={c} strokeWidth="2" strokeDasharray={dash === true ? '4 3' : undefined} /></svg>
            : <span style={{ width: 10, height: 10, borderRadius: 2, background: c, display: 'inline-block' }} />}
          {l}
        </span>
      ))}
    </div>
  )
}

// Escala y con ticks redondos
function escala(min, max, alto, pad = 0) {
  const paso = [5e3, 1e4, 2e4, 25e3, 5e4, 1e5, 2e5].find((p) => (max - min) / p <= 6) || 5e5
  const lo = Math.floor(min / paso) * paso, hi = Math.ceil(max / paso) * paso || paso
  const y = (v) => pad + (hi - v) / (hi - lo) * (alto - 2 * pad)
  const ticks = []; for (let v = lo; v <= hi + 1; v += paso) ticks.push(v)
  return { y, ticks }
}

function Tooltip({ tip }) {
  if (!tip) return null
  return (
    <div style={{ position: 'absolute', left: `${tip.x}%`, top: 8, transform: tip.x > 60 ? 'translateX(-100%)' : 'none',
      background: '#0b0b0b', border: '1px solid #444', borderRadius: 6, padding: '6px 9px', fontSize: 11, color: C.ink,
      pointerEvents: 'none', zIndex: 5, minWidth: 170, boxShadow: '0 4px 14px rgba(0,0,0,.5)' }}>
      <div style={{ fontWeight: 800, marginBottom: 3 }}>{tip.titulo}</div>
      {tip.filas.map(([l, v, c]) => (
        <div key={l} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ color: C.ink2 }}>{c && <span style={{ color: c }}>■ </span>}{l}</span><span style={{ fontWeight: 700 }}>{v}</span>
        </div>
      ))}
    </div>
  )
}

const W = 760, H = 250, IZQ = 52, DER = 8, ARR = 10, ABA = 26

function GraficaEntradasSalidas({ meses }) {
  const [tip, setTip] = useState(null)
  const max = Math.max(...meses.map((m) => Math.max(m.venta + m.finIn, m.sal)))
  const { y, ticks } = escala(0, max, H - ABA, ARR)
  const banda = (W - IZQ - DER) / meses.length
  const bw = Math.min(18, banda * 0.32)
  const iProy = meses.findIndex((m) => m.tipo !== 'real')
  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Entradas y salidas del banco por mes">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={IZQ} x2={W - DER} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth="1" />
            <text x={IZQ - 6} y={y(t) + 3} fontSize="10" fill={C.ink2} textAnchor="end">{fmtK(t)}</text>
          </g>
        ))}
        {iProy >= 0 && (
          <g>
            <rect x={IZQ + banda * iProy} y={ARR} width={banda * (meses.length - iProy)} height={H - ABA - ARR} fill="#ffffff" opacity="0.03" />
            <text x={IZQ + banda * iProy + 4} y={ARR + 10} fontSize="10" fill={C.ink2}>Proyección →</text>
          </g>
        )}
        {meses.map((m, i) => {
          const cx = IZQ + banda * i + banda / 2
          const proy = m.tipo !== 'real'
          const op = m.tipo === 'proyectado' ? 0.45 : 1
          const yV = y(m.venta), yO = y(m.venta + m.finIn), yS = y(m.salOp), yF = y(m.sal), y0 = y(0)
          return (
            <g key={m.mes}
              onMouseEnter={() => setTip({ x: (cx / W) * 100, titulo: `${mesCorto(m.mes)}${m.tipo === 'en_curso' ? ' (real + resto proyectado)' : proy ? ' (proyectado)' : ''}`,
                filas: [['Venta (incl. efectivo gastado en sucursal)', fmt(m.venta), C.venta], ['Préstamos / traspasos recibidos', fmt(m.finIn), C.otros],
                  ['Costos de la operación', fmt(m.salOp), C.salidas], ['Repagos y cuotas', fmt(m.salFin), C.fin],
                  ['Resultado de la operación', fmt(m.netoOp)], ['Saldo fin de mes', fmt(m.saldo_fin)]] })}>
              <rect x={IZQ + banda * i} y={ARR} width={banda} height={H - ABA - ARR} fill="transparent" />
              <rect x={cx - bw - 1} y={yV} width={bw} height={Math.max(0, y0 - yV)} fill={C.venta} opacity={op} rx="2" />
              {m.finIn > 0 && <rect x={cx - bw - 1} y={yO} width={bw} height={Math.max(0, yV - yO - 2)} fill={C.otros} opacity={op} rx="2" />}
              <rect x={cx + 1} y={yS} width={bw} height={Math.max(0, y0 - yS)} fill={C.salidas} opacity={op} rx="2" />
              {m.salFin > 0 && <rect x={cx + 1} y={yF} width={bw} height={Math.max(0, yS - yF - 2)} fill={C.fin} opacity={op} rx="2" />}
              <text x={cx} y={H - 9} fontSize="10" fill={m.tipo === 'en_curso' ? C.ink : C.ink2} textAnchor="middle" fontWeight={m.tipo === 'en_curso' ? 700 : 400}>
                {mesCorto(m.mes)}
              </text>
            </g>
          )
        })}
        <line x1={IZQ} x2={W - DER} y1={y(0)} y2={y(0)} stroke="#555" />
      </svg>
      <Tooltip tip={tip} />
    </div>
  )
}

function GraficaFaltaSobra({ meses }) {
  const [tip, setTip] = useState(null)
  const vals = meses.flatMap((m) => [m.netoOp, n0(m.saldo_fin), n0(m.saldo_fin_pagando_atraso ?? m.saldo_fin)])
  const { y, ticks } = escala(Math.min(0, ...vals), Math.max(0, ...vals), H - ABA, ARR)
  const banda = (W - IZQ - DER) / meses.length
  const bw = Math.min(26, banda * 0.5)
  const cxs = meses.map((_, i) => IZQ + banda * i + banda / 2)
  const linea = (key, desde) => meses.map((m, i) => (i < desde || m[key] == null) ? null : `${cxs[i]},${y(n0(m[key]))}`).filter(Boolean).join(' ')
  const iProy = meses.findIndex((m) => m.tipo !== 'real')
  const real = meses.map((m, i) => m.tipo === 'real' && m.saldo_fin != null ? `${cxs[i]},${y(n0(m.saldo_fin))}` : null).filter(Boolean)
  const ultimo = meses[meses.length - 1]
  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Falta o sobra por mes y saldo del banco">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={IZQ} x2={W - DER} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#555' : C.grid} strokeWidth="1" />
            <text x={IZQ - 6} y={y(t) + 3} fontSize="10" fill={C.ink2} textAnchor="end">{fmtK(t)}</text>
          </g>
        ))}
        {iProy >= 0 && <rect x={IZQ + banda * iProy} y={ARR} width={banda * (meses.length - iProy)} height={H - ABA - ARR} fill="#ffffff" opacity="0.03" />}
        {meses.map((m, i) => {
          const v = m.netoOp, top = y(Math.max(0, v)), h = Math.abs(y(v) - y(0))
          return (
            <g key={m.mes}
              onMouseEnter={() => setTip({ x: (cxs[i] / W) * 100, titulo: mesCorto(m.mes),
                filas: [[v < 0 ? 'Falta en la operación' : 'Sobra de la operación', fmt(v), v < 0 ? C.malo : C.bueno],
                  ['Financiamiento neto', fmt(m.netoFin)], ['Cambio en caja', fmt(m.neto)], ['Saldo fin de mes', fmt(m.saldo_fin), C.venta],
                  ...(m.saldo_fin_pagando_atraso != null ? [['Si además se paga la CxP vencida', fmt(m.saldo_fin_pagando_atraso), C.aviso]] : [])] })}>
              <rect x={IZQ + banda * i} y={ARR} width={banda} height={H - ABA - ARR} fill="transparent" />
              <rect x={cxs[i] - bw / 2} y={top} width={bw} height={Math.max(1, h)} rx="2"
                fill={v < 0 ? C.malo : C.bueno} opacity={m.tipo === 'proyectado' ? 0.45 : 0.85} />
              <text x={cxs[i]} y={H - 9} fontSize="10" fill={m.tipo === 'en_curso' ? C.ink : C.ink2} textAnchor="middle" fontWeight={m.tipo === 'en_curso' ? 700 : 400}>{mesCorto(m.mes)}</text>
            </g>
          )
        })}
        {real.length > 1 && <polyline points={real.join(' ')} fill="none" stroke={C.venta} strokeWidth="2" />}
        {iProy >= 0 && <polyline points={[real[real.length - 1], linea('saldo_fin', iProy)].filter(Boolean).join(' ')} fill="none" stroke={C.venta} strokeWidth="2" strokeDasharray="5 4" />}
        {iProy >= 0 && <polyline points={[real[real.length - 1], linea('saldo_fin_pagando_atraso', iProy)].filter(Boolean).join(' ')} fill="none" stroke={C.aviso} strokeWidth="2" strokeDasharray="5 4" />}
        {meses.map((m, i) => m.saldo_fin != null && <circle key={m.mes} cx={cxs[i]} cy={y(n0(m.saldo_fin))} r="3.5" fill={C.venta} stroke={C.surface} strokeWidth="2" pointerEvents="none" />)}
        {ultimo?.saldo_fin != null && (
          <text x={cxs[cxs.length - 1] - 6} y={y(n0(ultimo.saldo_fin)) - 8} fontSize="10" fill={C.ink} textAnchor="end">{fmtK(ultimo.saldo_fin)}</text>
        )}
        {ultimo?.saldo_fin_pagando_atraso != null && (
          <text x={cxs[cxs.length - 1] - 6} y={y(n0(ultimo.saldo_fin_pagando_atraso)) + 14} fontSize="10" fill={C.ink} textAnchor="end">{fmtK(ultimo.saldo_fin_pagando_atraso)}</text>
        )}
      </svg>
      <Tooltip tip={tip} />
    </div>
  )
}

function TablaMeses({ meses }) {
  const conDatos = (lista, lado) => lista.filter(([k]) => meses.some((m) => n0(m[lado]?.[k]) !== 0))
  const th = { padding: '5px 8px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }
  const td = { padding: '4px 8px', textAlign: 'right', whiteSpace: 'nowrap' }
  const col1 = { position: 'sticky', left: 0, background: '#161616', textAlign: 'left', padding: '4px 8px', minWidth: 150, maxWidth: 230, zIndex: 1 }
  const bg = (m) => m.tipo === 'proyectado' ? 'rgba(255,255,255,0.035)' : m.tipo === 'en_curso' ? 'rgba(51,140,237,0.08)' : undefined
  const fila = (label, f, est = {}) => (
    <tr key={label} style={{ borderTop: '1px solid #262626', ...est }}>
      <td style={{ ...col1, ...(est.fontWeight ? { fontWeight: est.fontWeight } : {}) }}>{label}</td>
      {meses.map((m) => { const v = f(m); return <td key={m.mes} style={{ ...td, background: bg(m), color: est.colorFn ? est.colorFn(v) : undefined }}>{v == null ? '—' : fmt(v)}</td> })}
    </tr>
  )
  const sep = (t) => <tr key={t}><td colSpan={meses.length + 1} style={{ ...col1, paddingTop: 10, color: C.ink2, fontSize: 10, fontWeight: 800, letterSpacing: '.05em' }}>{t}</td></tr>
  const signo = (v) => v == null ? undefined : v < 0 ? '#f87171' : '#4ade80'
  return (
    <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 11.5, width: '100%' }}>
        <thead>
          <tr style={{ color: C.ink2 }}>
            <th style={{ ...col1, fontWeight: 700 }}>Mes</th>
            {meses.map((m) => (
              <th key={m.mes} style={{ ...th, background: bg(m), color: m.tipo === 'en_curso' ? C.ink : C.ink2 }}>
                {mesCorto(m.mes)}<div style={{ fontSize: 9, fontWeight: 400 }}>{m.tipo === 'real' ? 'real' : m.tipo === 'en_curso' ? 'en curso' : 'proyectado'}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sep('OPERACIÓN · ENTRADAS')}
          {ENT_OP.map(([k, l]) => fila(l, (m) => n0(m.entradas?.[k])))}
          {fila('= Venta', (m) => m.venta, { fontWeight: 800 })}
          {sep('OPERACIÓN · SALIDAS')}
          {conDatos(SAL_OP, 'salidas').map(([k, l]) => fila(l, (m) => n0(m.salidas?.[k])))}
          {fila('= Costos de la operación', (m) => m.salOp, { fontWeight: 800 })}
          {fila('Resultado de la operación', (m) => m.netoOp, { fontWeight: 800, colorFn: signo })}
          {sep('FINANCIAMIENTO (préstamos y repagos)')}
          {conDatos(ENT_FIN, 'entradas').map(([k, l]) => fila('+ ' + l, (m) => m.tipo === 'proyectado' ? null : n0(m.entradas?.[k])))}
          {conDatos(SAL_FIN, 'salidas').map(([k, l]) => fila('− ' + l, (m) => n0(m.salidas?.[k])))}
          {fila('Financiamiento neto', (m) => m.netoFin, { fontWeight: 800, colorFn: signo })}
          {sep('CAJA')}
          {fila('Cambio en caja (operación + financiamiento)', (m) => m.neto, { fontWeight: 800, colorFn: signo })}
          {fila('Saldo BAC fin de mes', (m) => m.saldo_fin, { fontWeight: 700 })}
          {fila('… pagando además la CxP vencida', (m) => m.saldo_fin_pagando_atraso ?? null, { colorFn: signo })}
          {sep('EFECTIVO EN SUCURSALES (no pasa por el banco)')}
          {fila('Venta en efectivo (cierres)', (m) => m.venta_efectivo ?? null)}
          {fila('… de eso, gastado en la sucursal', (m) => m.gastos_sucursal_efectivo ?? null)}
          {fila('Venta total POS', (m) => m.venta_pos ?? null)}
        </tbody>
      </table>
    </div>
  )
}

function SinClasificar({ filas, rango, onCategorizar }) {
  const [estado, setEstado] = useState({})   // contraparte → 'guardando' | 'ok' | mensaje de error
  const guardar = async (cp, cat) => {
    if (!cat) return
    setEstado((e) => ({ ...e, [cp]: 'guardando' }))
    const { error } = await dbFin.rpc('fn_fin_tercero_categorizar', { p_contraparte: cp, p_categoria: cat })
    setEstado((e) => ({ ...e, [cp]: error ? error.message : 'ok' }))
    if (!error) onCategorizar()
  }
  return (
    <div className="card" style={{ padding: 14 }}>
      <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>🏷️ Salidas sin clasificar ({rango})</div>
      <div style={{ fontSize: 11, color: C.ink2, marginBottom: 8, lineHeight: 1.5 }}>
        Cuentas destino que no se pudieron deducir de facturas, planillas ni cuentas registradas. Elegí la categoría:
        queda guardada en cuentas de terceros y aplica a todos sus pagos, pasados y futuros.
      </div>
      {filas.map(([cp, a]) => {
        const st = estado[cp]
        return (
          <div key={cp} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '4px 0', borderTop: '1px solid #262626', flexWrap: 'wrap' }}>
            <span style={{ color: '#ccc', flex: '1 1 160px', minWidth: 0 }}>{cp} <span style={{ color: '#666' }}>· {a.n} pagos</span></span>
            <span style={{ fontWeight: 700, minWidth: 64, textAlign: 'right' }}>{fmt(a.monto)}</span>
            {st === 'ok'
              ? <span style={{ color: '#4ade80', fontSize: 11, minWidth: 150 }}>✓ guardado</span>
              : <select disabled={st === 'guardando'} defaultValue="" onChange={(e) => guardar(cp, e.target.value)}
                  style={{ fontSize: 11, padding: '3px 4px', background: '#111', color: C.ink, border: '1px solid #444', borderRadius: 4, minWidth: 150 }}>
                  <option value="">{st === 'guardando' ? 'Guardando…' : 'Categorizar…'}</option>
                  {OPC_CATEGORIA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>}
            {st && st !== 'ok' && st !== 'guardando' && <span style={{ color: '#f87171', fontSize: 11, flexBasis: '100%' }}>{st}</span>}
          </div>
        )
      })}
    </div>
  )
}

export default function FlujoCajaDashboard() {
  const [d, setD] = useState(null)
  const [cxp, setCxp] = useState(null)
  const [sinClas, setSinClas] = useState([])
  const [error, setError] = useState(null)
  const [version, setVersion] = useState(0)
  const [pendiente, setPendiente] = useState(false)   // hay categorías nuevas sin recalcular

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const { data, error: e } = await dbFin.rpc('fn_flujo_caja_mensual')
      if (!vivo) return
      if (e) { setError(e.message); return }
      setD(data); setPendiente(false)
      const desde = data?.base?.desde ? `${data.base.desde}-01` : null
      const [liq, mov] = await Promise.all([
        dbFin.rpc('fn_liquidez_dashboard'),
        desde ? dbFin.from('v_liquidez_movimientos').select('contraparte, debito')
          .in('categoria', ['sin_clasificar', 'proveedor_sin_categoria']).eq('direccion', 'D').gte('fecha', desde).limit(3000)
          : Promise.resolve({ data: [] }),
      ])
      if (!vivo) return
      if (liq?.data?.cxp) setCxp(liq.data.cxp)
      const agg = {}
      for (const m of mov?.data || []) {
        const a = agg[m.contraparte] || (agg[m.contraparte] = { n: 0, monto: 0 })
        a.n += 1; a.monto += n0(m.debito)
      }
      setSinClas(Object.entries(agg).sort((a, b) => b[1].monto - a[1].monto).slice(0, 25))
    })()
    return () => { vivo = false }
  }, [version])

  const meses = useMemo(() => (d?.meses || []).map(resumir), [d])

  if (error) return <div className="card" style={{ padding: 16, color: '#f87171' }}>No se pudo cargar el dashboard: {error}</div>
  if (!d) return <div className="card" style={{ padding: 16, color: '#888' }}>Calculando flujo de caja…</div>

  const { caja, base } = d
  const p = base.promedios || {}
  const inP = (k) => n0(p['in_' + k])
  const ventaB = ENT_OP.reduce((a, [k]) => a + inP(k), 0)
  const salOpB = suma(p, SAL_OP)
  const opB = ventaB - salOpB
  const finInB = ENT_FIN.reduce((a, [k]) => a + inP(k), 0)
  const salFinB = suma(p, SAL_FIN)
  const finB = finInB - salFinB
  const comida = n0(p.costo_comida) + n0(p.insumo_venta)
  const enCurso = meses.find((m) => m.tipo === 'en_curso')
  const ultimoReal = [...meses].reverse().find((m) => m.tipo === 'real')
  const ultimo = meses[meses.length - 1]
  const vencida = n0(d.cxp?.vencida)
  const rango = `${mesCorto(base.desde)} – ${mesCorto(base.hasta)}`
  const repagos = n0(p.repago_socios) + n0(p.repago_kaeru_kako)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
      {/* Respuesta corta */}
      <div className="card" style={{ padding: 14, borderLeft: `4px solid ${opB < 0 ? C.malo : C.bueno}` }}>
        <div style={{ fontSize: 15, fontWeight: 800 }}>
          {opB >= 0
            ? <>La operación deja <span style={{ color: '#4ade80' }}>{fmt(opB)}</span> al mes; {finB < 0
                ? <>los repagos de préstamos y socios se llevan <span style={{ color: '#f87171' }}>{fmt(-finB)}</span> netos.</>
                : <>además entran {fmt(finB)} netos de financiamiento.</>}</>
            : <>A la operación le faltan <span style={{ color: '#f87171' }}>{fmt(-opB)}</span> al mes, antes de préstamos y repagos.</>}
        </div>
        <div style={{ fontSize: 12, color: C.ink2, marginTop: 4, lineHeight: 1.5 }}>
          Promedio {rango}: vende {fmt(ventaB)} (incluye {fmt(inP('efectivo_sucursal'))} en efectivo que la sucursal gasta antes de depositar)
          y la operación cuesta {fmt(salOpB)}. Por financiamiento entraron {fmt(finInB)} (rotativo Agrícola, Kaeru/Kako, socios) y salieron {fmt(salFinB)}
          ({fmt(repagos)} a socios y Kaeru/Kako, {fmt(p.traspaso_cuenta_propia)} al Agrícola —el rotativo regresa, la cuota del decreciente es ~{fmt(d.grupos?.cuota_agricola_mes ?? 3400)}—, {fmt(n0(p.prestamo_bancario) + n0(p.tarjeta_credito))} cuotas y tarjeta).
          {n0(p.sin_clasificar) > 0 && <> Todavía hay {fmt(p.sin_clasificar)}/mes sin clasificar dentro de los costos: categorizalos abajo.</>}
          {' '}Si sigue igual, a {mesCorto(ultimo.mes)} el banco estaría en {fmt(ultimo.saldo_fin)}
          {vencida > 0 && <>, y en {fmt(ultimo.saldo_fin_pagando_atraso)} si además se pone al día con los {fmt(vencida)} vencidos a proveedores</>}.
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        <Kpi titulo="🏦 Caja BAC hoy" valor={fmt(caja.saldo_bac)}
          sub={`Estado de cuenta al ${fmtFecha(caja.fecha_saldo)}${caja.dias_sin_actualizar > 1 ? ` · ⚠️ ${caja.dias_sin_actualizar} días sin actualizar` : ''}`}
          color={caja.dias_sin_actualizar > 2 ? '#fbbf24' : C.ink}
          tip="Último saldo del estado de cuenta BAC importado (cuenta principal)." />
        <Kpi titulo={opB < 0 ? '📉 Falta en la operación' : '📈 Sobra de la operación'} valor={fmt(Math.abs(opB))} color={opB < 0 ? '#f87171' : '#4ade80'}
          sub={`Venta − costos por mes · ${rango}`}
          tip="Venta (tarjeta, efectivo depositado, efectivo gastado en sucursal, PedidosYa, transferencias) menos costos de la operación: comida, empaque, planilla, alquileres, gastos operativos, compras en efectivo, inversión y lo sin clasificar. No incluye préstamos ni repagos." />
        <Kpi titulo="🔁 Financiamiento neto" valor={fmt(finB)} color={finB < 0 ? '#f87171' : '#4ade80'}
          sub={`Entra ${fmtK(finInB)} · sale ${fmtK(salFinB)} por mes`}
          tip="Préstamos y traspasos que entran (cuenta propia Agrícola, Kaeru/Kako, socios, remesas) menos repagos a socios y Kaeru/Kako, traspasos a cuenta propia, cuotas de préstamos y tarjeta de crédito." />
        <Kpi titulo="🤝 Repago a socios" valor={fmt(p.repago_socios)} sub="por mes · cuentas de socios/ejecutivos"
          tip="Transferencias a las cuentas personales de los socios que no son salario: abonos a deudas con socios. El salario de Cesar y Francisco va aparte, en la operación." />
        <Kpi titulo="📋 CxP vencida" valor={fmt(vencida)} color={vencida > 0 ? '#f87171' : C.ink}
          sub={cxp ? `+ ${fmt(n0(cxp.vence_7) + n0(cxp.vence_8_14))} vence en 14 días` : 'facturas ya vencidas'}
          tip="Saldo de facturas de proveedores cuya fecha de pago (emisión + plazo de la regla del proveedor) ya pasó." />
        <Kpi titulo={`🔮 Saldo a ${mesCorto(ultimo.mes)}`} valor={fmt(ultimo.saldo_fin)} color={n0(ultimo.saldo_fin) < 0 ? '#f87171' : '#4ade80'}
          sub="Proyectado, sin préstamos nuevos"
          tip="Saldo BAC de hoy + resultado de la operación − cuotas, tarjeta, repago a socios y la cuota del decreciente Agrícola. No proyecta préstamos nuevos, el rotativo (sale y regresa) ni el ida y vuelta con Kaeru/Kako." />
        <Kpi titulo="🍔 Venta POS del mes" valor={fmt(enCurso?.venta_pos)} sub={`Proyectada · ${mesCorto(ultimoReal?.mes || base.hasta)} cerró ${fmt(ultimoReal?.venta_pos)}`}
          tip="Venta POS del mes en curso + promedio diario de los 3 últimos meses para los días que faltan." />
        <Kpi titulo="🥩 Comida + empaque por mes" valor={fmt(comida)}
          sub={ventaB ? `$${Math.round(comida / ventaB * 100)} de cada $100 de venta` : ''}
          tip="Pagos del banco a proveedores de comida y empaque (promedio 3 meses). Categoría según BancoView, la cuenta del proveedor o la categoría de sus facturas." />
        <Kpi titulo="👥 Planilla por mes" valor={fmt(n0(p.planilla) + n0(p.salario_socios))}
          sub={`${ventaB ? `$${Math.round((n0(p.planilla) + n0(p.salario_socios)) / ventaB * 100)} de cada $100 de venta · ` : ''}socios ${fmt(p.salario_socios)}`}
          tip="Planilla del banco (cuentas de empleados, incluidas las que salen en las planillas cargadas) + salarios, propinas y eventuales pagados en efectivo en la sucursal." />
        <Kpi titulo="💵 Gastado en efectivo en sucursales" valor={fmt(inP('efectivo_sucursal'))}
          sub={`por mes · ${mesCorto(ultimoReal?.mes || base.hasta)}: ${fmt(ultimoReal?.gastos_sucursal_efectivo)}`}
          tip="Egresos declarados en los cierres de caja. Se pagan con la venta en efectivo antes de depositar: aparecen como venta y como salida (compras en efectivo o planilla)." />
        <Kpi titulo="🏷️ Sin clasificar" valor={fmt(p.sin_clasificar)} color={n0(p.sin_clasificar) > 0 ? '#fbbf24' : C.ink}
          sub="por mes · categorizalos abajo"
          tip="Pagos a cuentas que no se pudieron deducir. Se cuentan como costo de la operación hasta que se categoricen." />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>💸 Entradas y salidas por mes</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 6 }}>Estado de cuenta BAC + efectivo gastado en sucursales; los meses claros son proyección. Pasá el cursor por un mes para ver el detalle.</div>
        <Leyenda items={[[C.venta, 'Venta'], [C.otros, 'Préstamos / traspasos recibidos'], [C.salidas, 'Costos de la operación'], [C.fin, 'Repagos y cuotas']]} />
        <GraficaEntradasSalidas meses={meses} />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>⚖️ Resultado de la operación y saldo del banco</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 6 }}>
          Barras: venta − costos de la operación (sin préstamos ni repagos). Línea: saldo BAC a fin de mes (real y proyectado, ya con cuotas y repagos).
        </div>
        <Leyenda items={[[C.bueno, 'Sobra'], [C.malo, 'Falta'], [C.venta, 'Saldo BAC', 'solid'], [C.aviso, 'Saldo pagando la CxP vencida', true]]} />
        <GraficaFaltaSobra meses={meses} />
      </div>

      <div className="card" style={{ padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>📒 Detalle por categoría</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 8, lineHeight: 1.5 }}>
          Proyección = promedio {rango}. Tarjeta, efectivo y transferencias por día; PedidosYa {fmt(base.peya_por_viernes)} por viernes;
          comida, empaque, gastos operativos y compras en efectivo como % de la venta; planilla, salario de socios, alquileres, cuotas, tarjeta y repago a socios fijos;
          Agrícola = cuota del decreciente ({fmt(d.grupos?.cuota_agricola_mes ?? 3400)}/mes). No se proyectan préstamos nuevos, el rotativo, el ida y vuelta con Kaeru/Kako ni inversiones (equipo, local Olímpica).
          El mes en curso suma lo real hasta el {fmtFecha(caja.fecha_saldo)} y proyecta los días que faltan.
        </div>
        <TablaMeses meses={meses} />
      </div>

      {pendiente && (
        <div className="card" style={{ padding: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderLeft: `4px solid ${C.aviso}` }}>
          <span style={{ fontSize: 12 }}>Guardaste categorías nuevas. Recalculá para verlas en los números.</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setVersion((v) => v + 1)}>↻ Recalcular</button>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        {sinClas.length > 0 && <SinClasificar key={version} filas={sinClas} rango={rango} onCategorizar={() => setPendiente(true)} />}
        {cxp && (
          <div className="card" style={{ padding: 14, alignSelf: 'start' }}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>🗓️ Vencimientos de CxP</div>
            {[['Vencida', cxp.vencida], ['Próximos 7 días', cxp.vence_7], ['8 a 14 días', cxp.vence_8_14],
              ['15 a 30 días', cxp.vence_15_30], ['Más de 30 días', cxp.despues_30]].map(([l, v]) => (
              <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0', borderTop: '1px solid #262626' }}>
                <span>{l}</span><span style={{ fontWeight: 700 }}>{fmt(v)}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '5px 0 0', borderTop: '1px solid #444', fontWeight: 800 }}>
              <span>Total por pagar</span><span>{fmt(cxp.total)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
