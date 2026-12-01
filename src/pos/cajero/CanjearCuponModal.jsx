// ─────────────────────────────────────────────────────────────────────────────
// Caja · Canjear cupón de regalo (30-nov-2026, Cesar)
// La cajera escribe el código de 5 o busca por teléfono. El cupón se reserva al
// aplicarlo (ninguna otra sucursal ni la web lo puede usar) y queda ligado a la
// cuenta al cobrar (POSMain → cupon_regalo_confirmar). Se aplica como DESCUENTO
// de la cuenta (categoría promo, motivo «Cupón XXXXX»): es el mismo camino que
// ya usan los descuentos y el DTE (prorrateo en buildDteLineItems). No toca DTE.
//   · producto gratis → el producto tiene que estar en la cuenta; se descuenta su precio
//   · $ monto        → hasta el subtotal
//   · % porcentaje   → sobre el subtotal
//   · envío gratis   → solo en la web (la caja lo rechaza)
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { db } from '../../supabase'

const norm = (s) => String(s || '').trim().toLowerCase()
const fechaCorta = (s) => s ? new Date(s).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

// Cuánto vale el cupón en ESTA cuenta (null + motivo si no aplica)
export function valorCupon(cp, items, subtotal) {
  if (cp.tipo === 'monto') return { valor: Math.min(Number(cp.valor) || 0, subtotal) }
  if (cp.tipo === 'pct') return { valor: Math.round(subtotal * (Number(cp.valor) || 0)) / 100 }
  if (cp.tipo === 'producto') {
    const it = items.filter(i => !i.cortesia && norm(i.nombre) === norm(cp.producto))
      .sort((a, b) => b.precio - a.precio)[0]
    if (!it) return { valor: null, error: `Primero agregá 1 ${cp.producto} a la cuenta` }
    return { valor: Math.min(Number(it.precio) || 0, subtotal) }
  }
  return { valor: null, error: 'Este cupón es de envío gratis: se usa al pedir a domicilio en la web' }
}

export default function CanjearCuponModal({ user, storeCode, items, subtotal, descuentoActual, onAplicar, onClose }) {
  const [modo, setModo] = useState('cod')
  const [txt, setTxt] = useState('')
  const [res, setRes] = useState(null)
  const [buscando, setBuscando] = useState(false)
  const [aplicando, setAplicando] = useState(false)
  const [err, setErr] = useState('')

  const limpio = modo === 'cod' ? txt.toUpperCase().replace(/[^A-Z0-9]/g, '') : txt.replace(/\D/g, '')
  const listo = modo === 'cod' ? limpio.length === 5 : limpio.length >= 8

  const buscar = async (valor) => {
    const v = valor ?? limpio
    if (!(modo === 'cod' ? v.length === 5 : v.length >= 8)) { setRes(null); return }
    setBuscando(true); setErr('')
    const { data, error } = await db.rpc('cupon_regalo_buscar', {
      p_quien: user.id, p_codigo: modo === 'cod' ? v : null, p_telefono: modo === 'tel' ? v : null,
    })
    setBuscando(false)
    if (error) { setErr(error.message); setRes(null); return }
    setRes(data || [])
  }

  const aplicar = async (cp) => {
    const { valor, error } = valorCupon(cp, items, subtotal)
    if (valor == null) { setErr(error); return }
    if (descuentoActual > 0 && !window.confirm(`La cuenta ya tiene un descuento de $${descuentoActual.toFixed(2)}. El cupón lo reemplaza. ¿Seguir?`)) return
    setAplicando(true); setErr('')
    const { data, error: e } = await db.rpc('cupon_regalo_reservar', { p_quien: user.id, p_id: cp.id, p_store_code: storeCode, p_valor: valor })
    setAplicando(false)
    if (e) { setErr(e.message); buscar(); return }
    onAplicar({ id: data.id, codigo: data.codigo, descripcion: data.descripcion, cliente: data.cliente, valor })
  }

  const cambiarModo = (m) => { setModo(m); setTxt(''); setRes(null); setErr('') }
  const tab = (on) => ({ flex: 1, padding: '8px 4px', borderRadius: 6, fontSize: 12, cursor: 'pointer',
    background: on ? '#f4a26122' : '#1a1a1a', border: `1px solid ${on ? '#f4a261' : '#2a2a32'}`, color: on ? '#f4a261' : '#888' })

  return (
    <div className="pos-modal-overlay" onClick={onClose}>
      <div className="pos-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <div className="pos-modal-title">🎟 Canjear cupón</div>
        <div style={{ color: '#8b8997', fontSize: 12, marginBottom: 12 }}>Escribí el código de 5 letras o buscá por teléfono · Subtotal ${subtotal.toFixed(2)}</div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
          <button style={tab(modo === 'cod')} onClick={() => cambiarModo('cod')}>Código</button>
          <button style={tab(modo === 'tel')} onClick={() => cambiarModo('tel')}>📱 Teléfono</button>
        </div>
        <label className="pos-payment-label">{modo === 'cod' ? 'Código' : 'Teléfono del cliente'}</label>
        <input
          className="pos-payment-input" autoFocus
          inputMode={modo === 'tel' ? 'tel' : 'text'}
          maxLength={modo === 'cod' ? 5 : 9}
          placeholder={modo === 'cod' ? '•••••' : '7123 4567'}
          value={txt}
          onChange={e => {
            const v = e.target.value; setTxt(v); setErr('')
            const l = modo === 'cod' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : v.replace(/\D/g, '')
            if (modo === 'cod' ? l.length === 5 : l.length === 8) buscar(l); else setRes(null)
          }}
          onKeyDown={e => { if (e.key === 'Enter' && listo) buscar() }}
          style={{ fontSize: 26, fontWeight: 800, letterSpacing: modo === 'cod' ? 6 : 2, textAlign: 'center', textTransform: 'uppercase', fontFamily: 'ui-monospace,Menlo,Consolas,monospace' }}
        />
        {buscando && <div style={{ fontSize: 12, color: '#8b8997', marginTop: 10, textAlign: 'center' }}>Buscando…</div>}

        {res && res.length === 0 && (
          <div style={{ background: '#1a0a0a', border: '1px solid #f8717155', color: '#f87171', borderRadius: 10, padding: 12, marginTop: 12, fontSize: 13 }}>
            ❌ {modo === 'cod' ? 'Ese código no existe' : 'Ese teléfono no tiene cupones'}
          </div>
        )}
        {res && res.map(cp => {
          const ok = cp.estado === 'vigente'
          const v = ok ? valorCupon(cp, items, subtotal) : null
          return (
            <div key={cp.id} style={{ borderRadius: 10, padding: 12, marginTop: 12, fontSize: 13,
              background: ok ? 'rgba(45,212,168,0.08)' : '#1a0a0a', border: `1px solid ${ok ? 'rgba(45,212,168,0.3)' : '#f8717155'}`, color: ok ? '#2dd4a8' : '#f87171' }}>
              <div style={{ fontWeight: 800 }}>{ok ? '✅' : '❌'} {cp.descripcion} <span style={{ fontFamily: 'ui-monospace,Menlo,Consolas,monospace', letterSpacing: 2 }}>· {cp.codigo}</span></div>
              <div style={{ color: '#8b8997', marginTop: 4, fontSize: 12 }}>
                {cp.cliente} · lo dio {cp.creado_por_nombre}{cp.creado_sucursal ? ` (${cp.creado_sucursal})` : ''} · {cp.motivo_categoria}
              </div>
              {cp.estado === 'usado' && <div style={{ marginTop: 4 }}>Ya se usó el {fechaCorta(cp.usado_at)} {cp.usado_canal === 'web' ? 'en la web' : ''}{cp.usado_sucursal ? ` en ${cp.usado_sucursal}` : ''}. No se puede volver a aplicar.</div>}
              {cp.estado === 'vencido' && <div style={{ marginTop: 4 }}>Venció: tenía 30 días.</div>}
              {cp.estado === 'anulado' && <div style={{ marginTop: 4 }}>Este cupón fue anulado.</div>}
              {ok && v?.valor == null && <div style={{ color: '#f4a261', marginTop: 6 }}>⚠️ {v?.error}</div>}
              {ok && v?.valor != null && (
                <button className="pos-confirmar-btn" style={{ marginTop: 10 }} disabled={aplicando} onClick={() => aplicar(cp)}>
                  {aplicando ? 'Aplicando…' : `Aplicar −$${v.valor.toFixed(2)} a la cuenta`}
                </button>
              )}
            </div>
          )
        })}
        {err && <div style={{ background: '#1a0a0a', color: '#f87171', borderRadius: 10, padding: 10, marginTop: 12, fontSize: 13 }}>{err}</div>}
        <button className="pos-cancelar-btn" style={{ marginTop: 12 }} onClick={onClose}>Cerrar</button>
      </div>
    </div>
  )
}
