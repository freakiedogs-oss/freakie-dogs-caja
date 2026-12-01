// ────────────────────────────────────────────────────────────────────
// 🙋 Reportes de motoristas (ERP · Delivery) — 1-dic-2026, Jose
// Bandeja de quien aprueba: gerente de la sucursal del motorista (en
// Cafetalón, Jazmín), a quien se lo mandaron, y admin/ejecutivo/superadmin.
// Lo mismo se puede aprobar desde el link de WhatsApp; acá queda todo junto.
// Cada aprobador registra aquí su WhatsApp para que el motorista le escriba directo.
// ────────────────────────────────────────────────────────────────────
import { useCallback, useEffect, useState } from 'react'
import { db } from '../../supabase'
import ReporteRevision from '../../driver/reportes/ReporteRevision'

const FILTROS = [['pendiente', '⏳ Pendientes'], ['aprobado', '✅ Aprobados'], ['rechazado', '❌ Rechazados'], ['todos', 'Todos']]

export default function ReportesMotoristasView({ user }) {
  const [estado, setEstado] = useState('pendiente')
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(null)
  const [tel, setTel] = useState('')
  const [msg, setMsg] = useState('')

  const cargar = useCallback(async () => {
    const { data, error } = await db.rpc('reportes_motoristas_listar', { p_quien: user.id, p_estado: estado })
    if (error) { setErr(error.message); return }
    setErr(''); setD(data); setTel(t => t || (data?.mi_telefono || '').replace(/^503/, ''))
  }, [user.id, estado])

  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 60000)
    return () => clearInterval(t)
  }, [cargar])

  const resolver = (id) => async (accion, valor, comentario) => {
    setOcupado(id)
    const { error } = await db.rpc('reporte_motorista_resolver', {
      p_quien: user.id, p_id: id, p_accion: accion, p_valor: valor, p_comentario: comentario || null })
    setOcupado(null)
    if (error) { alert(error.message); return }
    flash(accion === 'aprobar' ? '✅ Aprobado, ya suma al bono' : '❌ Rechazado')
    cargar()
  }

  const guardarTel = async () => {
    const { data, error } = await db.rpc('reporte_aprobador_set_telefono', { p_quien: user.id, p_telefono: tel })
    if (error) { alert(error.message); return }
    flash(data?.telefono ? '📲 WhatsApp guardado' : 'WhatsApp borrado')
    cargar()
  }

  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 3000) }

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '16px 12px 40px', color: '#f0f0f0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>🙋 Reportes de motoristas</h2>
        <a href="/manual-aprobar-reportes.html" target="_blank" rel="noopener"
          style={{ fontSize: 12.5, color: '#bbb', border: '1px solid #333', borderRadius: 8, padding: '5px 10px', textDecoration: 'none' }}>📘 Manual</a>
      </div>
      <p style={{ margin: '0 0 14px', fontSize: 13, color: '#999', lineHeight: 1.5 }}>
        Mandados, km mal marcados, viajes fuera de horario o que no aparecieron. Lo que aprobás suma al bono del motorista al instante.
      </p>

      <div style={{ background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: 12, marginBottom: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>📲 Tu WhatsApp para recibir reportes</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <span style={{ alignSelf: 'center', color: '#888', fontSize: 14 }}>+503</span>
          <input value={tel} onChange={e => setTel(e.target.value.replace(/[^\d-]/g, ''))} placeholder="7XXX-XXXX" inputMode="tel"
            style={{ flex: 1, background: '#111', border: '1px solid #333', borderRadius: 10, padding: '9px 12px', color: '#f0f0f0', fontSize: 15 }} />
          <button onClick={guardarTel} style={{ background: '#25D366', color: '#062b12', border: 'none', borderRadius: 10, padding: '0 16px', fontWeight: 800, cursor: 'pointer' }}>Guardar</button>
        </div>
        <div style={{ fontSize: 11.5, color: '#777', marginTop: 6 }}>
          {d?.mi_telefono ? 'Los motoristas te escriben directo a este número.' : 'Sin número, el motorista tiene que buscar tu chat a mano en WhatsApp.'}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {FILTROS.map(([k, t]) => (
          <button key={k} onClick={() => { setEstado(k); setD(null) }}
            style={{ padding: '7px 12px', borderRadius: 20, border: '1px solid ' + (estado === k ? '#E63946' : '#333'),
                     background: estado === k ? '#E63946' : 'transparent', color: estado === k ? '#fff' : '#bbb',
                     fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            {t}{k === 'pendiente' && d?.pendientes ? ` (${d.pendientes})` : ''}
          </button>
        ))}
      </div>

      {msg && <div style={{ background: '#14321e', color: '#86efac', borderRadius: 10, padding: '9px 12px', marginBottom: 10, fontSize: 14 }}>{msg}</div>}
      {err && <div style={{ background: '#3b1414', color: '#fca5a5', borderRadius: 10, padding: '9px 12px', marginBottom: 10 }}>⚠️ {err}</div>}
      {!d && !err && <div style={{ color: '#888' }}>Cargando…</div>}
      {d && d.reportes.length === 0 && (
        <div style={{ color: '#888', textAlign: 'center', padding: 30 }}>
          {estado === 'pendiente' ? '🎉 No hay reportes pendientes.' : 'No hay reportes.'}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {d?.reportes.map(r => (
          <ReporteRevision key={r.id} r={r} ocupado={ocupado === r.id} onResolver={resolver(r.id)} />
        ))}
      </div>
    </div>
  )
}
