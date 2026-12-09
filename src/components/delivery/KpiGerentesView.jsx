/* ═══════════════════════════════════════════════════════════════════════
   KPIs de gerentes en delivery (8-dic-2026, Cesar)

   Bono = 1% de las ventas delivery de la tienda × tramo del puntaje
   (≥90 → 100% · 75-89 → 70% · 60-74 → 40% · <60 → 0).
   6 KPIs, solo lo que controla el gerente:
     cocina 25 · listo antes que el motorista 15 · exactitud 20 ·
     satisfacción 15 · disponibilidad 10 · tiempo total 15
   Si un KPI no llega a la muestra mínima, su peso se reparte entre los demás.
   Datos y metas: kpi_delivery_gerentes(desde, hasta) + tabla kpi_gerentes_metas.

   Panel del gerente (8-dic-2026): ve SOLO su tienda, cómo va en el mes, la
   proyección del bono, qué le falta en cada punto, la tendencia de las
   últimas 4 semanas y los pedidos que le bajaron puntos
   (kpi_delivery_detalle), para que no le agarre de sorpresa a fin de mes.
   Ejecutivo/admin ven el ranking de todas y pueden abrir cualquier tienda.
   ═══════════════════════════════════════════════════════════════════════ */
import { useCallback, useEffect, useState } from 'react'
import { db } from '../../supabase'

const SUPERVISAN = ['ejecutivo', 'admin', 'superadmin']
const C = {
  card: '#1a1a1c', card2: '#121214', line: '#2a2a2e', txt: '#f0f0f2', dim: '#8a8a92',
  ok: '#22c55e', warn: '#fbbf24', bad: '#f87171', acc: '#60a5fa',
}
const n1 = (v) => (v == null ? '—' : Math.round(Number(v) * 10) / 10)

// Cada punto: cómo se muestra el dato, la meta y cuánto falta (m = metas de la BD)
const KPIS = [
  { k: 'cocina', t: 'Tiempo de cocina', peso: 25, ic: '🔥',
    ayuda: 'Desde que pasa a cocina («PREPARÁ YA») hasta «listo». 1-3 productos 15 min · 4-6 18 · 7-9 22 · 10+ +1 min c/u',
    valor: (x) => `${n1(x.pct)}%`, meta: (m) => `${m.obj_cocina}%`,
    falta: (x, m) => x.pct == null ? null : x.pct >= m.obj_cocina ? null : `Te faltan ${n1(m.obj_cocina - x.pct)} puntos %` },
  { k: 'exactitud', t: 'Exactitud', peso: 20, ic: '✅',
    ayuda: 'Clientes que marcaron «Faltó algo» o «Mal preparado», por cada 100 pedidos',
    valor: (x) => `${n1(x.por_100)} / 100`, meta: (m) => `≤ ${m.obj_errores} / 100`,
    falta: (x, m) => x.por_100 == null ? null : x.por_100 <= m.obj_errores ? null : `${x.errores} ${x.errores === 1 ? 'error' : 'errores'} este periodo: revisá cada bolsa` },
  { k: 'listo', t: 'Listo antes que el motorista', peso: 15, ic: '🛵',
    ayuda: 'Cuando el motorista llega, ¿la bolsa ya estaba lista? (2 min de tolerancia)',
    valor: (x) => `${n1(x.pct)}%`, meta: (m) => `${m.obj_listo}%`,
    falta: (x, m) => x.pct == null ? null : x.pct >= m.obj_listo ? null : `Te faltan ${n1(m.obj_listo - x.pct)} puntos %` },
  { k: 'satisfaccion', t: 'Satisfacción', peso: 15, ic: '😀',
    ayuda: 'Caritas felices en la encuesta. No cuentan las malas que son solo por demora en ruta',
    valor: (x) => x.pct == null ? '—' : `${n1(x.pct)}%`, meta: (m) => `${m.obj_satisfaccion}%`,
    falta: (x, m) => x.calificaciones < m.min_calificaciones ? `Llevás ${x.calificaciones} de ${m.min_calificaciones} calificaciones para que cuente: pedile al cliente que califique`
      : x.pct >= m.obj_satisfaccion ? null : `Te faltan ${n1(m.obj_satisfaccion - x.pct)} puntos %` },
  { k: 'total', t: 'Tiempo total de entrega', peso: 15, ic: '⏱️',
    ayuda: 'Confirmado → entregado. Meta = cocina + 15 min + 4 min/km. No cuentan los que el motorista tardó >10 min en retirar',
    valor: (x) => `${n1(x.pct)}%`, meta: (m) => `${m.obj_total}%`,
    falta: (x, m) => x.pct == null ? null : x.pct >= m.obj_total ? null : `Te faltan ${n1(m.obj_total - x.pct)} puntos %: revisá horarios de motoristas` },
  { k: 'disponibilidad', t: 'Disponibilidad', peso: 10, ic: '📦',
    ayuda: 'Días con «Se acabó» de comida + días con cancelaciones por agotado. No cuentan bebidas ni «No llegó el despacho»',
    valor: (x) => `${x.dias_se_acabo + (x.cancel_agotado || 0)} días`, meta: () => '0 días',
    falta: (x) => (x.dias_se_acabo + (x.cancel_agotado || 0)) > 0 ? 'Cada día con «Se acabó» resta puntos' : null },
]

// Fechas en hora de El Salvador
const hoySV = () => new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10)
const iso = (d) => d.toISOString().slice(0, 10)
const lunesDe = (isoDia) => { const h = new Date(isoDia + 'T12:00:00Z'); h.setUTCDate(h.getUTCDate() - ((h.getUTCDay() + 6) % 7)); return iso(h) }
const masDias = (isoDia, n) => { const d = new Date(isoDia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const RANGOS = {
  semana: () => [lunesDe(hoySV()), hoySV()],
  mes: () => { const h = hoySV(); return [h.slice(0, 8) + '01', h] },
  mes_pasado: () => { const h = new Date(hoySV().slice(0, 8) + '01T12:00:00Z'); h.setUTCDate(0); return [iso(h).slice(0, 8) + '01', iso(h)] },
}
const TRAMOS = [[90, 100], [75, 70], [60, 40], [0, 0]]
const colorPts = (p) => p == null ? C.dim : p >= 90 ? C.ok : p >= 75 ? '#a3e635' : p >= 60 ? C.warn : C.bad
const money = (n) => '$' + Number(n || 0).toFixed(2)

export default function KpiGerentesView({ user }) {
  const supervisa = SUPERVISAN.includes(user?.rol)
  const propia = user?.store_code && user.store_code !== 'CM001' ? user.store_code : ''
  const [rango, setRango] = useState('mes')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [abierta, setAbierta] = useState(null)   // store_code abierto (supervisor)

  const cargar = useCallback(async () => {
    const [d, h] = RANGOS[rango]()
    setData(null)
    const { data: r, error: e } = await db.rpc('kpi_delivery_gerentes', { p_desde: d, p_hasta: h })
    if (e) { setError(e.message); return }
    setError(''); setData(r)
  }, [rango])
  useEffect(() => { cargar() }, [cargar])

  const todas = data?.sucursales || []
  const mia = !supervisa ? todas.find(s => s.store_code === propia) : null

  return (
    <div style={{ padding: 14, color: C.txt, maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 18, fontWeight: 800 }}>🏆 {supervisa ? 'KPIs de delivery por sucursal' : 'Mi bono de delivery'}</div>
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

      {/* Gerente: solo su tienda */}
      {data && !supervisa && (
        !propia ? <div style={{ color: C.dim, padding: 30, textAlign: 'center' }}>Tu usuario no tiene sucursal asignada.</div>
        : !mia ? <div style={{ color: C.dim, padding: 30, textAlign: 'center' }}>Todavía no hay suficientes pedidos de delivery en este periodo.</div>
        : <PanelTienda s={mia} metas={data.metas} rango={rango} desde={data.desde} hasta={data.hasta} />
      )}

      {/* Supervisor: ranking; clic abre el mismo panel que ve el gerente */}
      {data && supervisa && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {todas.length === 0 && <div style={{ color: C.dim, padding: 30, textAlign: 'center' }}>Sin pedidos suficientes en este periodo.</div>}
          {todas.map((s, i) => {
            const open = abierta === s.store_code
            return (
              <div key={s.sucursal_id} style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, overflow: 'hidden' }}>
                <button onClick={() => setAbierta(open ? null : s.store_code)}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 12, background: 'none', border: 'none', color: C.txt, cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ fontSize: 13, color: C.dim, width: 18 }}>{i + 1}</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>{s.sucursal}</div>
                    <div style={{ fontSize: 11.5, color: C.dim }}>{s.pedidos} pedidos · {money(s.ventas)} vendidos</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 24, fontWeight: 900, color: colorPts(s.puntaje) }}>{s.puntaje ?? '—'}</div>
                    <div style={{ fontSize: 11, color: C.dim }}>bono {money(s.bono)} de {money(s.bono_max)}</div>
                  </div>
                  <span style={{ color: C.dim }}>{open ? '▾' : '▸'}</span>
                </button>
                {open && (
                  <div style={{ borderTop: `1px solid ${C.line}`, padding: 12 }}>
                    <PanelTienda s={s} metas={data.metas} rango={rango} desde={data.desde} hasta={data.hasta} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Panel de una tienda (lo que ve el gerente) ──────────────────────────
function PanelTienda({ s, metas, rango, desde, hasta }) {
  const m = metas || {}
  const [detalle, setDetalle] = useState(null)
  const [semanas, setSemanas] = useState(null)

  useEffect(() => {
    let vivo = true
    setDetalle(null)
    db.rpc('kpi_delivery_detalle', { p_store: s.store_code, p_desde: desde, p_hasta: hasta })
      .then(({ data }) => { if (vivo) setDetalle(data || {}) }, () => {})
    return () => { vivo = false }
  }, [s.store_code, desde, hasta])

  // Tendencia: puntaje de las últimas 4 semanas (lunes a domingo)
  useEffect(() => {
    let vivo = true
    const lun = lunesDe(hoySV())
    const rangos = [3, 2, 1, 0].map(k => [masDias(lun, -7 * k), k === 0 ? hoySV() : masDias(lun, -7 * k + 6)])
    Promise.all(rangos.map(([d, h]) => db.rpc('kpi_delivery_gerentes', { p_desde: d, p_hasta: h })))
      .then(rs => {
        if (!vivo) return
        setSemanas(rs.map((r, i) => {
          const x = (r.data?.sucursales || []).find(t => t.store_code === s.store_code)
          return { desde: rangos[i][0], puntaje: x?.puntaje ?? null, actual: i === 3 }
        }))
      }, () => {})
    return () => { vivo = false }
  }, [s.store_code])

  // Proyección del bono a fin de mes (solo «Este mes»)
  const hoy = hoySV()
  const diasMes = new Date(Date.UTC(+hoy.slice(0, 4), +hoy.slice(5, 7), 0)).getUTCDate()
  const diasPasados = +hoy.slice(8, 10)
  const factor = s.tramo / 100
  const ventasProy = rango === 'mes' && diasPasados > 0 ? s.ventas / diasPasados * diasMes : null
  const sig = TRAMOS.slice().reverse().find(([min]) => min > (s.puntaje ?? 0))

  return (
    <div>
      {/* Resumen */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginBottom: 10 }}>
        <Caja titulo={`${s.sucursal} · puntaje`}>
          <div style={{ fontSize: 40, fontWeight: 900, color: colorPts(s.puntaje), lineHeight: 1 }}>{s.puntaje ?? '—'}</div>
          <div style={{ fontSize: 12, color: C.dim, marginTop: 6 }}>
            Tramo: cobrás el <b style={{ color: C.txt }}>{s.tramo}%</b>
            {sig && <> · te faltan <b style={{ color: C.warn }}>{n1(sig[0] - s.puntaje)} pts</b> para cobrar el {sig[1]}%</>}
          </div>
        </Caja>
        <Caja titulo="Bono hasta hoy">
          <div style={{ fontSize: 30, fontWeight: 900, color: C.ok, lineHeight: 1 }}>{money(s.bono)}</div>
          <div style={{ fontSize: 12, color: C.dim, marginTop: 6 }}>de {money(s.bono_max)} posibles · {s.pedidos} pedidos · {money(s.ventas)} vendidos</div>
        </Caja>
        {ventasProy != null && (
          <Caja titulo="Si seguís así, a fin de mes">
            <div style={{ fontSize: 30, fontWeight: 900, color: C.acc, lineHeight: 1 }}>{money(ventasProy * 0.01 * factor)}</div>
            <div style={{ fontSize: 12, color: C.dim, marginTop: 6 }}>
              de {money(ventasProy * 0.01)} posibles (ventas proyectadas {money(ventasProy)})
              {factor < 1 && <> · con 100% serían <b style={{ color: C.txt }}>{money(ventasProy * 0.01)}</b></>}
            </div>
          </Caja>
        )}
      </div>

      {/* Tendencia 4 semanas */}
      <Caja titulo="Tus últimas 4 semanas">
        {!semanas ? <div style={{ fontSize: 12, color: C.dim }}>Cargando…</div> : (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, height: 90 }}>
            {semanas.map(w => (
              <div key={w.desde} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: colorPts(w.puntaje) }}>{w.puntaje ?? '—'}</span>
                <div style={{ width: '70%', height: Math.max(4, (w.puntaje || 0) * 0.55), background: colorPts(w.puntaje), borderRadius: 4, opacity: w.actual ? 1 : 0.65 }} />
                <span style={{ fontSize: 10.5, color: C.dim }}>{w.actual ? 'esta semana' : `sem. ${w.desde.slice(8, 10)}/${w.desde.slice(5, 7)}`}</span>
              </div>
            ))}
          </div>
        )}
      </Caja>

      {/* Los 6 puntos con semáforo y qué falta */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 8, margin: '10px 0' }}>
        {KPIS.map(k => {
          const x = s.kpis?.[k.k] || {}
          const cuenta = x.puntos != null
          const falta = k.falta(x, m)
          return (
            <div key={k.k} title={k.ayuda} style={{ background: C.card2, border: `1px solid ${C.line}`, borderRadius: 10, padding: '10px 12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>{k.ic}</span>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{k.t}</span>
                <span style={{ fontSize: 10.5, color: C.dim }}>{k.peso}%</span>
                <span style={{ marginLeft: 'auto', fontSize: 18, fontWeight: 900, color: colorPts(x.puntos) }}>{cuenta ? x.puntos : '—'}</span>
              </div>
              <div style={{ display: 'flex', gap: 14, marginTop: 6, fontSize: 12 }}>
                <span>Llevás <b>{k.valor(x)}</b></span>
                <span style={{ color: C.dim }}>Meta <b style={{ color: C.txt }}>{k.meta(m)}</b></span>
              </div>
              <div style={{ fontSize: 11.5, marginTop: 5, color: !cuenta ? C.dim : falta ? C.warn : C.ok }}>
                {!cuenta && !falta ? 'Muestra chica: todavía no cuenta' : falta || '✔ Vas cumpliendo'}
              </div>
            </div>
          )
        })}
      </div>

      {/* Lo que le bajó puntos */}
      <div style={{ fontSize: 14, fontWeight: 800, margin: '14px 0 8px' }}>🔎 Pedidos que te bajaron puntos</div>
      {!detalle ? <div style={{ fontSize: 12, color: C.dim }}>Cargando…</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 8 }}>
          <Lista titulo="🔥 Cocina fuera de tiempo" vacio="Ninguno 🎉" filas={detalle.cocina_tarde}
            fila={r => <><b>{r.orden}</b> · {r.hora} · {r.productos} prod. · <span style={{ color: C.bad }}>{r.minutos} min</span> (meta {r.meta})</>} />
          <Lista titulo="⏱️ Entregas tarde" vacio="Ninguna 🎉" filas={detalle.entrega_tarde}
            fila={r => <><b>{r.orden}</b> · {r.hora} · {r.km} km · <span style={{ color: C.bad }}>{r.minutos} min</span> (meta {r.meta}){r.motorista ? ` · ${r.motorista}` : ''}</>} />
          <Lista titulo="😞 Calificaciones malas" vacio="Ninguna 🎉" filas={detalle.calificaciones_malas}
            fila={r => <><b>{r.orden}</b> · {r.hora} · {r.nota === 1 ? '😞' : '😐'} {(r.motivos || []).join(', ')}{r.comentario ? <span style={{ color: C.dim }}> · “{r.comentario}”</span> : null}</>} />
          <Lista titulo="📦 Días con «Se acabó»" vacio="Ninguno 🎉" filas={detalle.dias_se_acabo}
            fila={r => <><b>{r.dia}</b> · <span style={{ color: C.dim }}>{r.productos}</span></>} />
        </div>
      )}

      {s.calidad_dato?.sin_uso_se_acabo && (
        <div style={{ marginTop: 10, fontSize: 11.5, color: C.warn }}>⚠️ No se usó el botón «Se acabó» en este periodo. Si algo se terminó, marcalo: cancelar después también cuenta.</div>
      )}
    </div>
  )
}

function Caja({ titulo, children }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
      <div style={{ fontSize: 11.5, color: C.dim, marginBottom: 6, fontWeight: 700 }}>{titulo}</div>
      {children}
    </div>
  )
}

function Lista({ titulo, filas, fila, vacio }) {
  const l = filas || []
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 6 }}>{titulo} <span style={{ color: C.dim, fontWeight: 400 }}>({l.length})</span></div>
      {l.length === 0 ? <div style={{ fontSize: 12, color: C.ok }}>{vacio}</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {l.map((r, i) => <div key={i} style={{ fontSize: 12, lineHeight: 1.35 }}>{fila(r)}</div>)}
        </div>
      )}
    </div>
  )
}
