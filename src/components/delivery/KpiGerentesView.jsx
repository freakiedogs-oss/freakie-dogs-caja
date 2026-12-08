/* ═══════════════════════════════════════════════════════════════════════
   KPIs de gerentes en delivery (8-dic-2026, Cesar)

   Bono = 1% de las ventas delivery de la tienda × tramo del puntaje
   (≥90 → 100% · 75-89 → 70% · 60-74 → 40% · <60 → 0).
   6 KPIs, solo lo que controla el gerente:
     cocina 25 · listo antes que el motorista 15 · exactitud 20 ·
     satisfacción 15 · disponibilidad 10 · tiempo total 15
   Si un KPI no llega a la muestra mínima, su peso se reparte entre los demás.
   Datos y metas: kpi_delivery_gerentes(desde, hasta) + tabla kpi_gerentes_metas.
   El gerente ve solo su tienda; ejecutivo/admin ven todas.
   ═══════════════════════════════════════════════════════════════════════ */
import { useCallback, useEffect, useState } from 'react'
import { db } from '../../supabase'

const SUPERVISAN = ['ejecutivo', 'admin', 'superadmin']
const C = {
  card: '#1a1a1c', line: '#2a2a2e', txt: '#f0f0f2', dim: '#8a8a92',
  ok: '#22c55e', warn: '#fbbf24', bad: '#f87171', acc: '#60a5fa',
}
const KPIS = [
  { k: 'cocina', t: 'Tiempo de cocina', peso: 25, dato: (x) => `${x.pct ?? '—'}% en meta`, ayuda: 'Desde que pasa a cocina hasta «listo». Meta según tamaño: 1-3 u. 15 min · 4-6 u. 18 · 7-9 u. 22 · 10+ u. +1 min c/u' },
  { k: 'listo', t: 'Listo antes que el motorista', peso: 15, dato: (x) => `${x.pct ?? '—'}% (${x.n} ped.)`, ayuda: 'Cuando el motorista llega, ¿la bolsa ya estaba lista? (2 min de tolerancia)' },
  { k: 'exactitud', t: 'Exactitud', peso: 20, dato: (x) => `${x.por_100} errores / 100`, ayuda: 'Clientes que marcaron «Faltó algo» o «Mal preparado»' },
  { k: 'satisfaccion', t: 'Satisfacción', peso: 15, dato: (x) => `${x.pct ?? '—'}% 😀 (${x.calificaciones})`, ayuda: 'Calificaciones buenas; no cuentan las malas que son solo por demora en ruta' },
  { k: 'disponibilidad', t: 'Disponibilidad', peso: 10, dato: (x) => `${x.dias_se_acabo} días con «Se acabó»${x.cancel_agotado ? ` + ${x.cancel_agotado} cancel.` : ''}`, ayuda: 'Días con algún «Se acabó» de comida + días con cancelaciones por agotado. No cuentan bebidas ni «No llegó el despacho»' },
  { k: 'total', t: 'Tiempo total de entrega', peso: 15, dato: (x) => `${x.pct ?? '—'}% a tiempo`, ayuda: 'Confirmado → entregado. Meta = meta de cocina + 15 min + 4 min/km. Se excluyen los que el motorista tardó >10 min en retirar' },
]
const hoySV = () => new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10)
const iso = (d) => d.toISOString().slice(0, 10)
const RANGOS = {
  semana: () => { const h = new Date(hoySV() + 'T12:00:00Z'); const l = new Date(h); l.setUTCDate(h.getUTCDate() - ((h.getUTCDay() + 6) % 7)); return [iso(l), iso(h)] },
  mes: () => { const h = hoySV(); return [h.slice(0, 8) + '01', h] },
  mes_pasado: () => { const h = new Date(hoySV().slice(0, 8) + '01T12:00:00Z'); h.setUTCDate(0); return [iso(h).slice(0, 8) + '01', iso(h)] },
}
const colorPts = (p) => p == null ? C.dim : p >= 90 ? C.ok : p >= 75 ? '#a3e635' : p >= 60 ? C.warn : C.bad
const money = (n) => '$' + Number(n || 0).toFixed(2)

export default function KpiGerentesView({ user }) {
  const supervisa = SUPERVISAN.includes(user?.rol)
  const [rango, setRango] = useState('mes')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [abierta, setAbierta] = useState(null)

  const cargar = useCallback(async () => {
    const [d, h] = RANGOS[rango]()
    setData(null)
    const { data: r, error: e } = await db.rpc('kpi_delivery_gerentes', { p_desde: d, p_hasta: h })
    if (e) { setError(e.message); return }
    setError(''); setData(r)
  }, [rango])
  useEffect(() => { cargar() }, [cargar])

  // El gerente ve solo su tienda (misma regla que Resultados Delivery)
  const lista = (data?.sucursales || []).filter(s => supervisa || (user?.store_code && s.store_code === user.store_code))

  return (
    <div style={{ padding: 14, color: C.txt, maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 18, fontWeight: 800 }}>🏆 KPIs de delivery por sucursal</div>
          <div style={{ fontSize: 12, color: C.dim }}>Bono = 1% de lo vendido en delivery × tramo del puntaje · ≥90 cobra 100% · 75–89 → 70% · 60–74 → 40%</div>
        </div>
        {[['semana', 'Esta semana'], ['mes', 'Este mes'], ['mes_pasado', 'Mes pasado']].map(([k, t]) => (
          <button key={k} onClick={() => setRango(k)}
            style={{ padding: '7px 11px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700,
                     background: rango === k ? C.acc : '#242428', color: rango === k ? '#0b1220' : C.dim }}>{t}</button>
        ))}
      </div>

      {error && <div style={{ background: '#2e1311', color: C.bad, padding: 10, borderRadius: 8 }}>{error}</div>}
      {!data && !error && <div style={{ color: C.dim, padding: 30, textAlign: 'center' }}>Calculando…</div>}
      {data && lista.length === 0 && <div style={{ color: C.dim, padding: 30, textAlign: 'center' }}>Sin pedidos suficientes en este periodo.</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {lista.map((s, i) => {
          const open = abierta === s.sucursal_id || lista.length === 1
          const cd = s.calidad_dato || {}
          return (
            <div key={s.sucursal_id} style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, overflow: 'hidden' }}>
              <button onClick={() => setAbierta(open ? null : s.sucursal_id)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 12, background: 'none', border: 'none', color: C.txt, cursor: 'pointer', textAlign: 'left' }}>
                {supervisa && <span style={{ fontSize: 13, color: C.dim, width: 18 }}>{i + 1}</span>}
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{s.sucursal}</div>
                  <div style={{ fontSize: 11.5, color: C.dim }}>{s.pedidos} pedidos · {money(s.ventas)} vendidos</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 24, fontWeight: 900, color: colorPts(s.puntaje) }}>{s.puntaje ?? '—'}</div>
                  <div style={{ fontSize: 11, color: C.dim }}>bono {money(s.bono)} de {money(s.bono_max)}</div>
                </div>
              </button>
              {open && (
                <div style={{ borderTop: `1px solid ${C.line}`, padding: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
                    {KPIS.map(k => {
                      const x = s.kpis?.[k.k] || {}
                      return (
                        <div key={k.k} title={k.ayuda} style={{ background: '#121214', border: `1px solid ${C.line}`, borderLeft: `3px solid ${colorPts(x.puntos)}`, borderRadius: 8, padding: '8px 10px' }}>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                            <span style={{ fontSize: 12.5, fontWeight: 700 }}>{k.t}</span>
                            <span style={{ fontSize: 10.5, color: C.dim }}>{k.peso}%</span>
                            <span style={{ marginLeft: 'auto', fontSize: 17, fontWeight: 900, color: colorPts(x.puntos) }}>{x.puntos ?? '—'}</span>
                          </div>
                          <div style={{ fontSize: 12, color: C.dim, marginTop: 2 }}>
                            {x.puntos == null ? 'Muestra chica: no cuenta este periodo' : k.dato(x)}
                          </div>
                          <div style={{ fontSize: 10.5, color: '#6b6b73', marginTop: 4, lineHeight: 1.3 }}>{k.ayuda}</div>
                        </div>
                      )
                    })}
                  </div>
                  <div style={{ marginTop: 10, fontSize: 11, color: C.dim, lineHeight: 1.5 }}>
                    Calidad del dato: {cd.con_gps_pct}% de pedidos con GPS del motorista ·{' '}
                    {cd.con_paso_cocina_pct}% con hora de paso a cocina registrada ·{' '}
                    {cd.excluidos_retiro_pct}% excluidos del tiempo total (motorista tardó &gt;10 min en retirar)
                    {cd.sin_uso_se_acabo && <span style={{ color: C.warn }}> · ⚠️ No se usó el botón «Se acabó» en el periodo</span>}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
