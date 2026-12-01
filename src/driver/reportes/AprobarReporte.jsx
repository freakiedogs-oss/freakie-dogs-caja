// ────────────────────────────────────────────────────────────────────
// Página del link de WhatsApp: /driver?aprobar=<link_token>
// El motorista manda el link desde SU teléfono, así que el link solo no
// alcanza para aprobar: el jefe mete su PIN (el servidor valida que tenga
// permiso sobre ese reporte y bloquea el link tras 6 PIN malos).
// ────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { db } from '../../supabase'
import ReporteRevision from './ReporteRevision'

export default function AprobarReporte({ link }) {
  const [pin, setPin] = useState('')
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [hecho, setHecho] = useState(null)

  const abrir = async () => {
    if (pin.length < 4 || ocupado) return
    setOcupado(true); setErr('')
    const { data, error } = await db.rpc('reporte_link_abrir', { p_link: link, p_pin: pin })
    setOcupado(false)
    if (error) { setErr(error.message); setPin(''); return }
    setR(data)
  }

  const resolver = async (accion, valor, comentario) => {
    setOcupado(true); setErr('')
    const { data, error } = await db.rpc('reporte_link_resolver', {
      p_link: link, p_pin: pin, p_accion: accion, p_valor: valor, p_comentario: comentario || null })
    setOcupado(false)
    if (error) { setErr(error.message); return }
    setHecho(data); setR(x => ({ ...x, ...data }))
  }

  return (
    <div style={S.page}>
      <div style={{ width: '100%', maxWidth: 480 }}>
        <div style={{ textAlign: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: 34 }}>🙋</div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>Reporte de motorista</div>
          {r?.yo && <div style={{ fontSize: 12.5, color: '#888' }}>Revisando como {r.yo}</div>}
        </div>

        {!r && (
          <div style={S.card}>
            <p style={{ fontSize: 14, color: '#bbb', marginTop: 0 }}>Ingresá <b>tu PIN del ERP</b> para ver y aprobar el reporte.</p>
            <input type="password" inputMode="numeric" autoFocus value={pin} placeholder="PIN"
              onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              onKeyDown={e => e.key === 'Enter' && abrir()} style={S.pin} />
            <button onClick={abrir} disabled={pin.length < 4 || ocupado} style={{ ...S.btn, opacity: pin.length >= 4 && !ocupado ? 1 : 0.5 }}>
              {ocupado ? 'Verificando…' : 'Ver reporte'}
            </button>
          </div>
        )}

        {err && <div style={S.err}>⚠️ {err}</div>}

        {r && <ReporteRevision r={r} ocupado={ocupado} onResolver={hecho ? null : resolver} />}

        {hecho && (
          <div style={{ ...S.card, marginTop: 12, textAlign: 'center' }}>
            <div style={{ fontSize: 30 }}>{hecho.estado === 'aprobado' ? '✅' : '❌'}</div>
            <div style={{ fontWeight: 800 }}>{hecho.estado === 'aprobado' ? 'Aprobado. Ya suma al bono del motorista.' : 'Rechazado.'}</div>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 4 }}>El motorista lo ve en su app (pestaña Reportes). Ya podés cerrar esta página.</div>
          </div>
        )}
      </div>
    </div>
  )
}

const S = {
  page: { minHeight: '100vh', background: '#111', color: '#f0f0f0', padding: '22px 16px', display: 'flex', justifyContent: 'center',
          fontFamily: 'system-ui, -apple-system, sans-serif' },
  card: { background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 14, padding: 16 },
  pin: { width: '100%', boxSizing: 'border-box', background: '#111', border: '1px solid #333', borderRadius: 10, padding: '12px 14px',
         color: '#f0f0f0', fontSize: 22, textAlign: 'center', letterSpacing: 6 },
  btn: { width: '100%', marginTop: 12, padding: 13, borderRadius: 10, border: 'none', background: '#E63946', color: '#fff',
         fontSize: 15, fontWeight: 800, cursor: 'pointer' },
  err: { background: '#3b1414', color: '#fca5a5', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, margin: '12px 0' },
}
