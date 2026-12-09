// ────────────────────────────────────────────────────────────────────
// 🙋 Revisión de un reporte de motorista (1-dic-2026, Jose)
// Lo usan la página del link de WhatsApp (/driver?aprobar=…) y la pantalla
// del ERP «Reportes de motoristas». Muestra qué pide el motorista, la
// evidencia (ruta GPS, km de Google, orden encontrada) y los botones
// Aprobar / Rechazar. Quien resuelve lo hace por RPC (onResolver).
// ────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export const fmt$ = (n) => `$${Number(n || 0).toFixed(2)}`
const km = (n) => (n == null ? '—' : `${Number(n).toFixed(1)} km`)

export const TIPO_EMOJI = { mandado: '📦', km: '📏', fuera_horario: '🌙', viaje_faltante: '⚠️', otro: '💬' }
export const ESTADO = {
  pendiente: { txt: '⏳ Pendiente', color: '#fbbf24' },
  aprobado:  { txt: '✅ Aprobado',  color: '#4ade80' },
  rechazado: { txt: '❌ Rechazado', color: '#f87171' },
  anulado:   { txt: '🚫 Anulado',   color: '#888' },
}

// Mapa de la ruta real del viaje: 🟢 sucursal · 🔵 rastro GPS · 🔴 cliente
export function MapaRuta({ ruta, alto = 230 }) {
  const el = useRef(null)
  useEffect(() => {
    if (!el.current || !ruta) return
    const map = L.map(el.current, { zoomControl: false, attributionControl: false })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map)
    const b = []
    const o = ruta.origen, d = ruta.destino, pts = ruta.puntos || []
    if (o?.lat != null) { L.circleMarker([o.lat, o.lng], { radius: 7, color: '#4ade80', fillOpacity: 1 }).addTo(map); b.push([o.lat, o.lng]) }
    if (d?.lat != null) { L.circleMarker([d.lat, d.lng], { radius: 7, color: '#e63946', fillOpacity: 1 }).addTo(map); b.push([d.lat, d.lng]) }
    if (pts.length >= 2) {
      const ll = pts.map(p => [p.lat, p.lng])
      L.polyline(ll, { color: '#33ccff', weight: 4 }).addTo(map); ll.forEach(x => b.push(x))
    } else if (b.length === 2) {
      L.polyline(b, { color: '#888', weight: 3, dashArray: '6 8' }).addTo(map)
    }
    if (b.length) map.fitBounds(b, { padding: [24, 24], maxZoom: 16 }); else map.setView([13.7, -89.2], 11)
    setTimeout(() => map.invalidateSize(), 120)
    return () => map.remove()
  }, [ruta])
  if (!ruta) return null
  return <div ref={el} style={{ height: alto, borderRadius: 10, overflow: 'hidden', background: '#222' }} />
}

function Fila({ k, v, color }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '3px 0' }}>
      <span style={{ color: '#999' }}>{k}</span><span style={{ fontWeight: 700, color: color || '#eee', textAlign: 'right' }}>{v}</span>
    </div>
  )
}

export default function ReporteRevision({ r, onResolver, ocupado }) {
  const [accion, setAccion] = useState(null)   // 'aprobar' | 'rechazar'
  const [valor, setValor] = useState(r.km_reportado ?? '')
  const [coment, setComent] = useState('')
  const est = ESTADO[r.estado] || ESTADO.pendiente
  const v = r.viaje
  const o = r.orden_encontrada

  const confirmar = () => onResolver(accion, r.tipo === 'km' && accion === 'aprobar' ? Number(valor) : null, coment)

  return (
    <div style={{ background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 14, padding: 14, color: '#f0f0f0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{TIPO_EMOJI[r.tipo]} {r.tipo_label}</div>
          <div style={{ fontSize: 12.5, color: '#aaa', marginTop: 2 }}>🛵 {r.motorista} · {r.sucursal} · {r.fecha}</div>
          <div style={{ fontSize: 11.5, color: '#777' }}>Enviado {r.creado} a {r.aprobador}</div>
        </div>
        <span style={{ fontSize: 12, fontWeight: 800, color: est.color, whiteSpace: 'nowrap' }}>{est.txt}</span>
      </div>

      <div style={{ background: '#111', borderRadius: 10, padding: '10px 12px', margin: '10px 0', fontSize: 14, lineHeight: 1.45 }}>
        «{r.descripcion}»
      </div>

      {/* Evidencia según el tipo */}
      {r.tipo === 'km' && (
        <div style={{ marginBottom: 8 }}>
          <Fila k="Km que tiene el viaje (Google, por calle)" v={km(r.km_sistema)} />
          <Fila k="Km que reclama el motorista" v={km(r.km_reportado)} color="#fbbf24" />
          <Fila k="Km del rastro GPS (salida → entrega)" v={r.km_gps != null ? km(r.km_gps) : 'sin rastro'} color="#33ccff" />
          {v?.km_recta != null && <Fila k="Línea recta" v={km(v.km_recta)} />}
          <div style={{ fontSize: 11, color: '#777', marginTop: 2 }}>
            El rastro GPS puede quedar corto si al motorista se le cortó la señal. Revisá el mapa.
          </div>
        </div>
      )}
      {(r.tipo === 'km' || r.tipo === 'fuera_horario') && v && (
        <div style={{ marginBottom: 8 }}>
          <Fila k="Orden" v={`${v.orden || '—'}${v.cliente ? ' · ' + v.cliente : ''}`} />
          {v.entregado && <Fila k="Hora de entrega" v={v.entregado} color={r.tipo === 'fuera_horario' ? '#fbbf24' : undefined} />}
          {v.direccion && <div style={{ fontSize: 11.5, color: '#888', marginBottom: 4 }}>📍 {String(v.direccion).replace(/^\[[^\]]*\]\s*/, '')}</div>}
        </div>
      )}
      {r.ruta && <MapaRuta ruta={r.ruta} />}
      {r.tipo === 'viaje_faltante' && (
        <div style={{ marginBottom: 8 }}>
          <Fila k="Orden reportada" v={r.numero_orden || 'sin número (pedido de caja / WhatsApp)'} />
          {r.km_reportado != null && <Fila k="Km que reporta el motorista" v={km(r.km_reportado)} color="#fbbf24" />}
          {!r.numero_orden ? (
            <div style={{ color: '#aaa', fontSize: 12 }}>Al aprobarlo se crea el viaje con esos km. Revisá la descripción (cliente y lugar).</div>
          ) : o ? (
            <>
              <Fila k="Cliente" v={o.cliente || '—'} />
              <Fila k="Estado" v={o.estado} />
              <Fila k="Entregada" v={o.entregado || '—'} />
              <Fila k="Motorista asignado en el sistema" v={o.motorista || 'ninguno'} color={o.es_suyo ? '#4ade80' : '#fbbf24'} />
              <Fila k="Km por calle" v={km(o.km)} />
              {o.ya_tiene_viaje && <div style={{ color: '#f87171', fontSize: 12, fontWeight: 700 }}>⚠️ Esa orden ya tiene un viaje registrado: no se puede aprobar.</div>}
            </>
          ) : <div style={{ color: '#f87171', fontSize: 12.5, fontWeight: 700 }}>⚠️ No encontré esa orden en el sistema.</div>}
        </div>
      )}

      <div style={{ fontSize: 12, color: '#999', margin: '8px 0 0' }}>
        Bono del mes hasta hoy: <b style={{ color: '#4ade80' }}>{fmt$(r.bono_mes)}</b>
        {r.tipo === 'mandado' && <> · si aprobás suma <b style={{ color: '#4ade80' }}>{fmt$(r.tarifa_mandado)}</b></>}
        {r.tipo === 'otro' && <> · este reporte no cambia el bono</>}
      </div>

      {r.estado !== 'pendiente' && (
        <div style={{ marginTop: 10, fontSize: 12.5, color: '#bbb' }}>
          {r.estado === 'aprobado' ? 'Aprobado' : r.estado === 'rechazado' ? 'Rechazado' : 'Anulado'}
          {r.resuelto_por ? ` por ${r.resuelto_por}` : ''}{r.resuelto ? ` el ${r.resuelto}` : ''}
          {r.resuelto_via === 'whatsapp' ? ' (desde WhatsApp)' : ''}
          {r.valor_aprobado != null && ` · ${km(r.valor_aprobado)}`}
          {r.comentario && <div style={{ color: '#999' }}>«{r.comentario}»</div>}
        </div>
      )}

      {r.estado === 'pendiente' && onResolver && (
        <div style={{ marginTop: 12 }}>
          {!accion ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setAccion('aprobar')} style={btn('#16a34a')}>✅ Aprobar</button>
              <button onClick={() => setAccion('rechazar')} style={btn('#b91c1c')}>❌ Rechazar</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {accion === 'aprobar' && r.tipo === 'km' && (
                <label style={{ fontSize: 13, color: '#ccc' }}>Km que apruebo (podés poner otro número)
                  <input type="number" inputMode="decimal" step="0.1" value={valor} onChange={e => setValor(e.target.value)} style={inp} />
                </label>
              )}
              <textarea rows={2} value={coment} onChange={e => setComent(e.target.value)} style={inp}
                placeholder={accion === 'rechazar' ? '¿Por qué lo rechazás? (lo ve el motorista)' : 'Comentario (opcional)'} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button disabled={ocupado} onClick={confirmar}
                  style={btn(accion === 'aprobar' ? '#16a34a' : '#b91c1c', ocupado)}>
                  {ocupado ? 'Guardando…' : accion === 'aprobar' ? 'Confirmar aprobación' : 'Confirmar rechazo'}
                </button>
                <button onClick={() => setAccion(null)} style={btn('#333')}>Volver</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const btn = (bg, off) => ({ flex: 1, padding: '12px 10px', borderRadius: 10, border: 'none', background: bg, color: '#fff',
  fontWeight: 800, fontSize: 14, cursor: off ? 'default' : 'pointer', opacity: off ? 0.6 : 1 })
const inp = { width: '100%', marginTop: 4, background: '#111', border: '1px solid #333', borderRadius: 10, padding: '10px 12px',
  color: '#f0f0f0', fontSize: 15, boxSizing: 'border-box', fontFamily: 'inherit' }
