// ─────────────────────────────────────────────────────────────────────────────
// Enlace de cupones de la rifa (9-dic-2026, Cesar). Para clientes a los que no
// les dieron sus cupones (p. ej. en el restaurante): /track?rifa=<token>.
// Llenan UNA carta a Santa (nombre, teléfono, DUI) y reciben N cupones.
// Datos: rifa_enlace_estado / rifa_enlace_enviar (tabla rifa_enlaces).
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { db } from '../supabase'

const CSS = `
body{margin:0;background:#14532d;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.re-wrap{max-width:460px;margin:0 auto;padding:18px 12px 40px}
.re-logo{text-align:center;color:#FAE8CA;font-weight:900;font-size:20px;margin:6px 0 12px;letter-spacing:.5px}
.rc{border-radius:16px;background:#FAE8CA;border:2px solid #C8102E;position:relative;overflow:hidden;padding:22px 16px 20px;color:#14532d}
.rc:before,.rc:after{content:'';position:absolute;left:0;right:0;height:12px;background:repeating-linear-gradient(90deg,#C8102E 0 14px,#FAE8CA 14px 28px)}
.rc:before{top:0}.rc:after{bottom:0}
.rc .tit{display:block;width:64%;max-width:260px;margin-top:4px}
.rc .sello{position:absolute;right:10px;top:22px;width:86px;transform:rotate(8deg)}
.rc .cnt{display:inline-block;margin-top:10px;background:#C8102E;color:#fff;font-weight:900;font-size:14px;padding:6px 12px;border-radius:10px}
.rc label{display:block;font-weight:800;font-size:13px;margin:12px 0 5px}
.rc input{width:100%;box-sizing:border-box;height:48px;border-radius:12px;border:2px solid #14532d;background:#fffdf8;padding:0 12px;font-size:16px;font-family:inherit;color:#1a1416}
.rc .hint{font-size:11.5px;color:#7a5a3a;margin-top:4px}
.rc .err{background:#fde8e8;color:#9b1c1c;border-radius:10px;padding:8px 10px;font-size:13px;margin-top:10px}
.rc button{margin-top:16px;width:100%;height:52px;border:0;border-radius:14px;background:#C8102E;color:#fff;font-weight:900;font-size:16px;box-shadow:0 4px 0 #8a0b20;font-family:inherit;cursor:pointer}
.rc button:disabled{opacity:.6}
.rc .legal{font-size:11px;color:#7a5a3a;margin-top:10px;line-height:1.35}
.ok{text-align:center}
.ok .big{font-weight:900;font-size:20px;margin-top:8px}
.ok .nums{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:14px 0}
.ok .num{background:#C8102E;color:#fff;font-weight:900;font-size:18px;padding:6px 12px;border-radius:10px;letter-spacing:1px}
.ok p{font-size:13.5px;color:#5a4a3a;line-height:1.4}
`
const pad = (n) => String(n).padStart(4, '0')

export default function RifaEnlace({ token }) {
  const [e, setE] = useState(null)
  const [nombre, setNombre] = useState('')
  const [tel, setTel] = useState('')
  const [dui, setDui] = useState('')
  const [err, setErr] = useState('')
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    db.rpc('rifa_enlace_estado', { p_token: token }).then(({ data, error }) => {
      if (error) { setE({ valido: false }); return }
      setE(data || { valido: false })
    })
  }, [token])

  const ponDui = (v) => { const n = v.replace(/\D/g, '').slice(0, 9); setDui(n.length > 8 ? `${n.slice(0, 8)}-${n.slice(8)}` : n) }
  const enviar = async () => {
    setErr('')
    if (nombre.trim().length < 3) { setErr('Escribí tu nombre completo'); return }
    if (tel.replace(/\D/g, '').length < 8) { setErr('Escribí tu teléfono (8 dígitos)'); return }
    if (dui.replace(/\D/g, '').length !== 9) { setErr('El DUI tiene 9 números (00000000-0)'); return }
    setEnviando(true)
    const { data, error } = await db.rpc('rifa_enlace_enviar', { p_token: token, p_nombre: nombre.trim(), p_telefono: tel, p_dui: dui })
    setEnviando(false)
    if (error) { setErr(error.message || 'No se pudo enviar, intentá de nuevo'); return }
    setE({ ...e, numeros: data?.numeros || [], nombre: nombre.trim() })
  }

  return (
    <div className="re-wrap">
      <style>{CSS}</style>
      <div className="re-logo">🌭 FREAKIE DOGS</div>
      {!e ? <div style={{ color: '#FAE8CA', textAlign: 'center' }}>Cargando…</div>
      : !e.valido ? (
        <div className="rc"><div style={{ paddingTop: 10, fontWeight: 800 }}>Este enlace no es válido. Escribinos por WhatsApp y te ayudamos.</div></div>
      ) : e.numeros?.length ? (
        <div className="rc ok">
          <img src="/rifa/sello.webp" alt="" style={{ width: 90 }} />
          <div className="big">¡Tus cartas van rumbo al Polo Norte! 🎅</div>
          <div className="nums">{e.numeros.map(n => <span key={n} className="num">N° {pad(n)}</span>)}</div>
          <p>Ya estás participando con <b>{e.numeros.length} cupones</b> por el <b>PS5 + GTA 6</b> y la <b>Pantalla 65"</b>.<br />
            Rifa en vivo el <b>23 de diciembre</b> · ¡Mucha suerte, {(e.nombre || '').split(' ')[0]}! 🍀<br />
            <span style={{ fontSize: 12 }}>Tomale captura a esta pantalla 📸</span></p>
        </div>
      ) : !e.abierta ? (
        <div className="rc"><div style={{ paddingTop: 10, fontWeight: 800 }}>La rifa ya cerró. ¡Gracias por visitarnos!</div></div>
      ) : (
        <div className="rc">
          <img className="tit" src="/rifa/titulo.webp" alt="Querido Santa Claus, este año quiero un Play 5 para jugar GTA 6" />
          <img className="sello" src="/rifa/sello.webp" alt="" />
          <div className="cnt">🎟️ Tenés {e.cupones} cupones{e.sucursal ? ` · ${e.sucursal}` : ''}</div>
          <label>Nombre completo</label>
          <input value={nombre} onChange={ev => setNombre(ev.target.value)} autoComplete="name" />
          <label>Teléfono</label>
          <input value={tel} onChange={ev => setTel(ev.target.value.replace(/[^\d-]/g, '').slice(0, 9))} inputMode="tel" placeholder="7000-0000" autoComplete="tel" />
          <label>DUI</label>
          <input value={dui} onChange={ev => ponDui(ev.target.value)} inputMode="numeric" placeholder="00000000-0" />
          <div className="hint">Lo pedimos solo para entregarte el premio si ganás.</div>
          {err && <div className="err">{err}</div>}
          <button onClick={enviar} disabled={enviando}>{enviando ? 'Enviando…' : `✉️ Enviar mis ${e.cupones} cartas a Santa`}</button>
          <div className="legal">Rifa en vivo el 23 de diciembre. Tus datos se usan solo para esta rifa.</div>
        </div>
      )}
    </div>
  )
}
