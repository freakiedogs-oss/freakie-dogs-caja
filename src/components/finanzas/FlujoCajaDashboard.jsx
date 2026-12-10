// ─── 📊 Dashboard de flujo de caja (Pagos & CxP) ───────────────────────────
// Pedido de Jose (10-dic-2026): «un panorama claro de cuánto dinero hace falta o sobra por mes,
// reflejando la realidad y desglosando categorías». Todo sale de la BD:
//   fn_flujo_caja_mensual()  → 6 meses reales del BAC + mes en curso + 6 proyectados (por categoría)
//   fn_liquidez_dashboard()  → vencimientos de CxP por tramo
//   v_liquidez_movimientos   → salidas sin clasificar más grandes
import { useState, useEffect, useMemo } from 'react'
import { dbFin } from '../../supabaseFinanzas'
import InfoTip from '../ui/InfoTip'

// Paleta (tema oscuro): slots categóricos validados + status reservados para falta/sobra.
const C = {
  venta: '#338ced', otros: '#00a888', salidas: '#e76624',
  bueno: '#0aac23', malo: '#dc3c3d', aviso: '#fbb315',
  ink: '#efefef', ink2: '#9c9c9c', grid: '#303030', surface: '#191919',
}

const ENTRADAS = [
  ['tarjeta', 'Tarjeta (POS)'],
  ['efectivo', 'Efectivo depositado por sucursales'],
  ['peya', 'PedidosYa (deposita los viernes)'],
  ['transferencia', 'Transferencias y links de pago'],
]
const SALIDAS = [
  ['costo_comida', 'Costo de comida'],
  ['insumo_venta', 'Empaque e insumos'],
  ['planilla', 'Planilla'],
  ['costo_fijo', 'Alquileres y servicios'],
  ['gastos_operativos', 'Gastos operativos (gas, transporte…)'],
  ['gasto_financiero', 'Préstamos, tarjeta y traspasos a cuenta propia'],
  ['socios', 'Socios'],
  ['activo_fijo', 'Equipo e inversión'],
  ['impuestos', 'Impuestos'],
  ['sin_clasificar', 'Sin clasificar'],
]
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const mesCorto = (ym) => { const [y, m] = ym.split('-'); return `${MES[+m - 1]} ${y.slice(2)}` }
const n0 = (v) => Number(v || 0)
const fmt = (n) => n == null ? '—' : `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`
const fmtK = (n) => n == null ? '—' : `${n < 0 ? '−' : ''}$${Math.abs(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K`
const fmtFecha = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: 'short' }) : '—'

function resumir(m) {
  const e = m.entradas || {}, s = m.salidas || {}
  const venta = ENTRADAS.reduce((a, [k]) => a + n0(e[k]), 0)
  const otros = n0(e.otro_ingreso)
  const sal = Object.values(s).reduce((a, v) => a + n0(v), 0)
  return { ...m, venta, otros, sal, netoOp: venta - sal, neto: venta + otros - sal }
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
  const max = Math.max(...meses.map((m) => Math.max(m.venta + m.otros, m.sal)))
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
          const yV = y(m.venta), yO = y(m.venta + m.otros), yS = y(m.sal), y0 = y(0)
          return (
            <g key={m.mes}
              onMouseEnter={() => setTip({ x: (cx / W) * 100, titulo: `${mesCorto(m.mes)}${m.tipo === 'en_curso' ? ' (real + resto proyectado)' : proy ? ' (proyectado)' : ''}`,
                filas: [['Venta depositada', fmt(m.venta), C.venta], ['Otros ingresos', fmt(m.otros), C.otros], ['Salidas', fmt(m.sal), C.salidas],
                  ['Falta o sobra (sin otros)', fmt(m.netoOp)], ['Saldo fin de mes', fmt(m.saldo_fin)]] })}>
              <rect x={IZQ + banda * i} y={ARR} width={banda} height={H - ABA - ARR} fill="transparent" />
              <rect x={cx - bw - 1} y={yV} width={bw} height={Math.max(0, y0 - yV)} fill={C.venta} opacity={op} rx="2" />
              {m.otros > 0 && <rect x={cx - bw - 1} y={yO} width={bw} height={Math.max(0, yV - yO - 2)} fill={C.otros} opacity={op} rx="2" />}
              <rect x={cx + 1} y={yS} width={bw} height={Math.max(0, y0 - yS)} fill={C.salidas} opacity={op} rx="2"
                strokeDasharray={proy ? '3 2' : undefined} />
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
                filas: [[v < 0 ? 'Falta (venta − salidas)' : 'Sobra (venta − salidas)', fmt(v), v < 0 ? C.malo : C.bueno],
                  ['Otros ingresos', fmt(m.otros)], ['Saldo fin de mes', fmt(m.saldo_fin), C.venta],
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
  const sinVacias = SALIDAS.filter(([k]) => meses.some((m) => n0(m.salidas?.[k]) !== 0))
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
          {sep('ENTRADAS AL BANCO')}
          {ENTRADAS.map(([k, l]) => fila(l, (m) => n0(m.entradas?.[k])))}
          {fila('= Venta depositada', (m) => m.venta, { fontWeight: 800 })}
          {fila('Otros ingresos (Kaeru, socios, remesas)', (m) => m.tipo === 'proyectado' ? null : m.otros)}
          {sep('SALIDAS DEL BANCO')}
          {sinVacias.map(([k, l]) => fila(l, (m) => n0(m.salidas?.[k])))}
          {fila('= Total salidas', (m) => m.sal, { fontWeight: 800 })}
          {sep('RESULTADO')}
          {fila('Falta o sobra (venta − salidas)', (m) => m.netoOp, { fontWeight: 800, colorFn: signo })}
          {fila('Con otros ingresos', (m) => m.tipo === 'proyectado' ? null : m.neto, { colorFn: signo })}
          {fila('Saldo BAC fin de mes', (m) => m.saldo_fin, { fontWeight: 700 })}
          {fila('… pagando además la CxP vencida', (m) => m.saldo_fin_pagando_atraso ?? null, { colorFn: signo })}
          {sep('EFECTIVO EN SUCURSALES (no pasa por el banco)')}
          {fila('Venta en efectivo (cierres)', (m) => m.venta_efectivo ?? null)}
          {fila('Pagado en efectivo en la sucursal', (m) => m.gastos_sucursal_efectivo ?? null)}
          {fila('Venta total POS', (m) => m.venta_pos ?? null)}
        </tbody>
      </table>
    </div>
  )
}

export default function FlujoCajaDashboard() {
  const [d, setD] = useState(null)
  const [cxp, setCxp] = useState(null)
  const [sinClas, setSinClas] = useState([])
  const [error, setError] = useState(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const { data, error: e } = await dbFin.rpc('fn_flujo_caja_mensual')
      if (!vivo) return
      if (e) { setError(e.message); return }
      setD(data)
      const desde = data?.base?.desde ? `${data.base.desde}-01` : null
      const [liq, mov] = await Promise.all([
        dbFin.rpc('fn_liquidez_dashboard'),
        desde ? dbFin.from('v_liquidez_movimientos').select('contraparte, debito')
          .eq('categoria', 'sin_clasificar').eq('direccion', 'D').gte('fecha', desde).limit(3000) : Promise.resolve({ data: [] }),
      ])
      if (!vivo) return
      if (liq?.data?.cxp) setCxp(liq.data.cxp)
      const agg = {}
      for (const m of mov?.data || []) {
        const a = agg[m.contraparte] || (agg[m.contraparte] = { n: 0, monto: 0 })
        a.n += 1; a.monto += n0(m.debito)
      }
      setSinClas(Object.entries(agg).sort((a, b) => b[1].monto - a[1].monto).slice(0, 10))
    })()
    return () => { vivo = false }
  }, [])

  const meses = useMemo(() => (d?.meses || []).map(resumir), [d])

  if (error) return <div className="card" style={{ padding: 16, color: '#f87171' }}>No se pudo cargar el dashboard: {error}</div>
  if (!d) return <div className="card" style={{ padding: 16, color: '#888' }}>Calculando flujo de caja…</div>

  const { caja, base } = d
  const p = base.promedios || {}
  const ventaB = n0(base.venta_deposito_mes)
  const salB = SALIDAS.reduce((a, [k]) => a + n0(p[k]), 0)
  const faltaB = ventaB - salB
  const comida = n0(p.costo_comida) + n0(p.insumo_venta)
  const enCurso = meses.find((m) => m.tipo === 'en_curso')
  const ultimoReal = [...meses].reverse().find((m) => m.tipo === 'real')
  const ultimo = meses[meses.length - 1]
  const vencida = n0(d.cxp?.vencida)
  const rango = `${mesCorto(base.desde)} – ${mesCorto(base.hasta)}`

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, maxWidth: '100%' }}>
      {/* Respuesta corta */}
      <div className="card" style={{ padding: 14, borderLeft: `4px solid ${faltaB < 0 ? C.malo : C.bueno}` }}>
        <div style={{ fontSize: 15, fontWeight: 800 }}>
          {faltaB < 0
            ? <>Cada mes faltan <span style={{ color: '#f87171' }}>{fmt(-faltaB)}</span>: la venta que entra al banco no alcanza para todo lo que sale.</>
            : <>Cada mes sobran <span style={{ color: '#4ade80' }}>{fmt(faltaB)}</span> de la venta después de pagar todo.</>}
        </div>
        <div style={{ fontSize: 12, color: C.ink2, marginTop: 4, lineHeight: 1.5 }}>
          Promedio {rango}: entra {fmt(ventaB)} de venta y salen {fmt(salB)}. Ese hueco lo taparon {fmt(p.in_otro_ingreso)}/mes de otros ingresos
          (Kaeru, socios, remesas). Si sigue igual y no entra nada extra, a {mesCorto(ultimo.mes)} el banco estaría en {fmt(ultimo.saldo_fin)}
          {vencida > 0 && <>, y en {fmt(ultimo.saldo_fin_pagando_atraso)} si además se pone al día con los {fmt(vencida)} vencidos a proveedores</>}.
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        <Kpi titulo="🏦 Caja BAC hoy" valor={fmt(caja.saldo_bac)}
          sub={`Estado de cuenta al ${fmtFecha(caja.fecha_saldo)}${caja.dias_sin_actualizar > 1 ? ` · ⚠️ ${caja.dias_sin_actualizar} días sin actualizar` : ''}`}
          color={caja.dias_sin_actualizar > 2 ? '#fbbf24' : C.ink}
          tip="Último saldo del estado de cuenta BAC importado (cuenta principal)." />
        <Kpi titulo={faltaB < 0 ? '📉 Falta por mes' : '📈 Sobra por mes'} valor={fmt(Math.abs(faltaB))} color={faltaB < 0 ? '#f87171' : '#4ade80'}
          sub={`Venta depositada − salidas · ${rango}`}
          tip="Promedio de los 3 últimos meses completos: depósitos de venta (tarjeta, efectivo, PedidosYa, transferencias) menos todas las salidas del banco. No cuenta los otros ingresos." />
        <Kpi titulo="🤝 Otros ingresos por mes" valor={fmt(p.in_otro_ingreso)} sub="Kaeru, socios, remesas: lo que tapó el hueco"
          tip="Entradas al banco que no son venta. No se proyectan: la proyección muestra si la operación se sostiene sola." />
        <Kpi titulo="📋 CxP vencida" valor={fmt(vencida)} color={vencida > 0 ? '#f87171' : C.ink}
          sub={cxp ? `+ ${fmt(n0(cxp.vence_7) + n0(cxp.vence_8_14))} vence en 14 días` : 'facturas ya vencidas'}
          tip="Saldo de facturas de proveedores cuya fecha de pago (emisión + plazo de la regla del proveedor) ya pasó." />
        <Kpi titulo={`🔮 Saldo a ${mesCorto(ultimo.mes)}`} valor={fmt(ultimo.saldo_fin)} color={n0(ultimo.saldo_fin) < 0 ? '#f87171' : '#4ade80'}
          sub={`Proyectado, sin otros ingresos`}
          tip="Saldo BAC de hoy + lo que falta o sobra cada mes proyectado. Base: promedio de los 3 últimos meses (PeYa por viernes de cada mes)." />
        <Kpi titulo="🍔 Venta POS del mes" valor={fmt(enCurso?.venta_pos)} sub={`Proyectada · ${mesCorto(ultimoReal?.mes || base.hasta)} cerró ${fmt(ultimoReal?.venta_pos)}`}
          tip="Venta POS del mes en curso + promedio diario de los 3 últimos meses para los días que faltan." />
        <Kpi titulo="🥩 Comida + empaque por mes" valor={fmt(comida)}
          sub={ventaB ? `$${Math.round(comida / ventaB * 100)} de cada $100 que entran de venta` : ''}
          tip="Pagos del banco a proveedores de comida y empaque (promedio 3 meses). Categoría según BancoView, la cuenta del proveedor o la categoría de sus facturas." />
        <Kpi titulo="👥 Planilla por mes" valor={fmt(p.planilla)} sub={ventaB ? `$${Math.round(n0(p.planilla) / ventaB * 100)} de cada $100 de venta` : ''}
          tip="Pagos del banco a empleados y planilla (promedio 3 meses)." />
        <Kpi titulo="🏛️ Préstamos y banco por mes" valor={fmt(p.gasto_financiero)} sub="Cuotas, tarjeta, traspasos a cuenta propia"
          tip="Pagos de préstamos, tarjeta de crédito, comisiones y traspasos a la otra cuenta de Freakie Dogs (de donde se pagan cuotas)." />
        <Kpi titulo="💵 Pagado en efectivo en sucursales" valor={fmt(ultimoReal?.gastos_sucursal_efectivo)}
          sub={`${mesCorto(ultimoReal?.mes || base.hasta)} · sale de la venta en efectivo antes de depositar`}
          tip="Egresos declarados en los cierres de caja (gas, transporte, compras menores). No pasan por el banco: por eso el efectivo depositado es menor que la venta en efectivo." />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>💸 Entradas y salidas del banco por mes</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 6 }}>Estado de cuenta BAC real; los meses claros son proyección. Pasá el cursor por un mes para ver el detalle.</div>
        <Leyenda items={[[C.venta, 'Venta depositada'], [C.otros, 'Otros ingresos'], [C.salidas, 'Salidas']]} />
        <GraficaEntradasSalidas meses={meses} />
      </div>

      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>⚖️ Cuánto falta o sobra cada mes y saldo del banco</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 6 }}>
          Barras: venta depositada − salidas (sin otros ingresos). Línea: saldo BAC a fin de mes (real y proyectado).
        </div>
        <Leyenda items={[[C.bueno, 'Sobra'], [C.malo, 'Falta'], [C.venta, 'Saldo BAC', 'solid'], [C.aviso, 'Saldo pagando la CxP vencida', true]]} />
        <GraficaFaltaSobra meses={meses} />
      </div>

      <div className="card" style={{ padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>📒 Detalle por categoría</div>
        <div style={{ fontSize: 11, color: C.ink2, marginBottom: 8, lineHeight: 1.5 }}>
          Proyección = promedio {rango}. Tarjeta, efectivo y transferencias por día; PedidosYa {fmt(base.peya_por_viernes)} por viernes;
          comida, empaque y gastos operativos como % de la venta; planilla, alquileres, préstamos y socios fijos. Otros ingresos e inversiones no se proyectan.
          El mes en curso suma lo real hasta el {fmtFecha(caja.fecha_saldo)} y proyecta los días que faltan.
        </div>
        <TablaMeses meses={meses} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        {cxp && (
          <div className="card" style={{ padding: 14 }}>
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
        {sinClas.length > 0 && (
          <div className="card" style={{ padding: 14 }}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>❓ Salidas sin clasificar más grandes ({rango})</div>
            <div style={{ fontSize: 11, color: C.ink2, marginBottom: 8 }}>
              Cuentas destino sin categoría. Al registrarlas en cuentas de terceros (o clasificarlas en BancoView) pasan a su categoría.
            </div>
            {sinClas.map(([cp, a]) => (
              <div key={cp} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0', borderTop: '1px solid #262626' }}>
                <span style={{ color: '#ccc' }}>{cp} <span style={{ color: '#666' }}>· {a.n} mov.</span></span>
                <span style={{ fontWeight: 700 }}>{fmt(a.monto)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
