// ─────────────────────────────────────────────────────────────────────────────
// Carta a Santa de la rifa PS5 + GTA 6 + Pantalla 65" (7-dic-2026, Cesar).
// Aparece en el seguimiento si el pedido participa (web, productos > $10 sin envío, dentro de fechas).
// Nombre prellenado (editable), teléfono y sucursal fijos, DUI obligatorio → rifa_enviar → N° de cupón.
// Si el pedido no llegó a $10 se le recuerda que en el próximo participa. La BD decide (rifa_estado).
// Los cupones se imprimen desde rifa_cupones (4 por hoja) — ver memoria.md.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { db } from '../supabase'

const CSS = `
.rc{margin:14px 12px;border-radius:16px;background:#FAE8CA;border:2px solid #C8102E;position:relative;overflow:hidden;padding:22px 16px 20px;color:#14532d}
.rc:before,.rc:after{content:'';position:absolute;left:0;right:0;height:12px;background:repeating-linear-gradient(90deg,#C8102E 0 14px,#FAE8CA 14px 28px)}
.rc:before{top:0}.rc:after{bottom:0}
.rc .tit{display:block;width:64%;max-width:260px;margin-top:4px}
.rc .sello{position:absolute;right:10px;top:22px;width:86px;transform:rotate(8deg);animation:rc-mece 3s ease-in-out infinite}
@keyframes rc-mece{50%{transform:rotate(-3deg) scale(1.04)}}
.rc label{display:block;font-weight:800;font-size:13px;margin:12px 0 5px}
.rc input,.rc .ro{width:100%;height:48px;border-radius:12px;border:2px solid #14532d;background:#fffdf8;padding:0 12px;font-size:16px;font-family:inherit;color:#1a1416}
.rc .ro{display:flex;align-items:center;justify-content:space-between;background:#f1e2c6;color:#5a4a3a}
.rc .hint{font-size:11.5px;color:#7a5a3a;margin-top:4px}
.rc .err{background:#fde8e8;color:#9b1c1c;border-radius:10px;padding:8px 10px;font-size:13px;margin-top:10px}
.rc button{margin-top:16px;width:100%;height:52px;border:0;border-radius:14px;background:#C8102E;color:#fff;font-weight:900;font-size:16px;box-shadow:0 4px 0 #8a0b20;font-family:inherit;cursor:pointer}
.rc button:disabled{opacity:.6}
.rc .legal{font-size:11px;color:#7a5a3a;margin-top:10px;line-height:1.35}
.rc-ok{text-align:center}
.rc-ok .sobre{width:150px;height:96px;margin:6px auto 0;background:#fffdf8;border:3px solid #C8102E;border-radius:8px;position:relative;animation:rc-in .6s cubic-bezier(.2,1.4,.4,1)}
.rc-ok .sobre:before{content:'';position:absolute;left:0;right:0;top:0;height:52px;background:linear-gradient(to bottom right,transparent 49%,#C8102E 50%,transparent 53%),linear-gradient(to bottom left,transparent 49%,#C8102E 50%,transparent 53%)}
.rc-ok .sobre img{position:absolute;right:-20px;bottom:-16px;width:58px;animation:rc-sello .7s .4s cubic-bezier(.2,1.6,.4,1) both}
@keyframes rc-in{from{transform:translateY(30px) scale(.8);opacity:0}}
@keyframes rc-sello{from{transform:scale(2.6) rotate(-30deg);opacity:0}to{transform:rotate(-10deg)}}
.rc-ok .big{font-weight:900;font-size:20px;margin-top:18px}
.rc-ok .num{display:inline-block;margin:10px 0;background:#C8102E;color:#fff;font-weight:900;font-size:24px;padding:6px 18px;border-radius:10px;letter-spacing:2px}
.rc-ok p{font-size:13.5px;color:#5a4a3a;line-height:1.4}
.rc-no{margin:14px 12px;border-radius:14px;background:#fff;border:2px dashed #d9b48f;padding:12px;font-size:13.5px;color:#5a4a3a;display:flex;gap:10px;align-items:center}
.rc-no img{width:46px;flex:none}
@media (prefers-reduced-motion: reduce){.rc .sello,.rc-ok .sobre,.rc-ok .sobre img{animation:none}}
`
const fmt = (n) => `$${Number(n || 0).toFixed(2)}`

// 7-dic-2026: el 42% de los que participaban no llenaba la carta (no bajaban
// hasta ella). Aviso arriba, bajo el estado del pedido, que lleva a la carta.
// Se esconde solo cuando la carta se envía (evento 'rifa-enviada').
const CSS_AVISO = `
.rc-aviso{display:flex;align-items:center;gap:10px;width:calc(100% - 24px);margin:10px 12px 0;padding:10px 12px;border:2px solid #C8102E;border-radius:14px;background:#FAE8CA;color:#14532d;font-family:inherit;text-align:left;cursor:pointer;animation:rc-late 2.4s ease-in-out infinite}
.rc-aviso img{width:42px;flex:none}
.rc-aviso b{display:block;font-size:14.5px;color:#C8102E}
.rc-aviso span{font-size:12.5px}
.rc-aviso i{margin-left:auto;font-style:normal;background:#C8102E;color:#fff;font-weight:900;font-size:12.5px;padding:7px 10px;border-radius:10px;white-space:nowrap}
@keyframes rc-late{50%{transform:scale(1.02)}}
@media (prefers-reduced-motion: reduce){.rc-aviso{animation:none}}
`
export function RifaAviso({ token, onIr }) {
  const [ver, setVer] = useState(false)
  useEffect(() => {
    if (!token) return
    let vivo = true
    db.rpc('rifa_estado', { p_token: token }).then(({ data }) => {
      if (vivo && data?.participa && !data?.numero) setVer(true)
    }, () => {})
    const ok = () => setVer(false)
    window.addEventListener('rifa-enviada', ok)
    return () => { vivo = false; window.removeEventListener('rifa-enviada', ok) }
  }, [token])
  if (!ver) return null
  return (<>
    <style>{CSS_AVISO}</style>
    <button className="rc-aviso" onClick={onIr}>
      <img src="/rifa/sello.webp" alt="" />
      <div><b>¡Tu pedido participa por el PS5! 🎮</b><span>Llená tu carta a Santa para recibir tu cupón</span></div>
      <i>Llenar ↓</i>
    </button>
  </>)
}

export default function RifaCarta({ token }) {
  const [e, setE] = useState(null)
  const [nombre, setNombre] = useState('')
  const [dui, setDui] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!token) return
    db.rpc('rifa_estado', { p_token: token }).then(({ data }) => {
      if (data) { setE(data); setNombre(data.nombre || '') }
    }, () => {})
  }, [token])

  if (!e) return null
  const st = <style>{CSS}</style>

  if (e.numero) {
    return (<>{st}
      <div className="rc rc-ok">
        <div className="sobre"><img src="/rifa/sello.webp" alt="" /></div>
        <div className="big">¡Tu carta va rumbo al Polo Norte! 🎅</div>
        <div className="num">CUPÓN N° {String(e.numero).padStart(4, '0')}</div>
        <p>Ya estás participando por el <b>PS5 + GTA 6</b> y la <b>Pantalla 65"</b>.<br />
          Rifa en vivo el <b>23 de diciembre</b> · ¡Mucha suerte, {(nombre || e.nombre || '').split(' ')[0]}! 🍀<br />
          <span style={{ fontSize: 12 }}>Tomale captura a esta pantalla 📸</span></p>
      </div>
    </>)
  }

  if (!e.participa) {
    if (e.motivo !== 'minimo') return null
    return (<>{st}
      <div className="rc-no"><img src="/rifa/sello.webp" alt="" />
        <div>Este pedido no llegó a los $10 para la rifa (te faltaron {fmt(e.falta)}).
          <b> En tu próximo pedido de más de $10 llenás tu carta a Santa</b> y participás por el PS5 🎮</div></div>
    </>)
  }

  const duiLimpio = dui.replace(/\D/g, '')
  const enviar = async () => {
    setErr('')
    if (nombre.trim().length < 3) { setErr('Escribí tu nombre completo'); return }
    if (duiLimpio.length !== 9) { setErr('El DUI tiene 9 números (00000000-0)'); return }
    setEnviando(true)
    const { data, error } = await db.rpc('rifa_enviar', { p_token: token, p_nombre: nombre.trim(), p_dui: duiLimpio })
    setEnviando(false)
    if (error) { setErr(error.message || 'No se pudo enviar, intentá de nuevo'); return }
    setE({ ...e, numero: data?.numero })
    try { window.dispatchEvent(new Event('rifa-enviada')) } catch { /* noop */ }
  }
  const ponDui = (v) => {
    const n = v.replace(/\D/g, '').slice(0, 9)
    setDui(n.length > 8 ? `${n.slice(0, 8)}-${n.slice(8)}` : n)
  }

  return (<>{st}
    <div className="rc">
      <img className="tit" src="/rifa/titulo.webp" alt="Querido Santa Claus, este año quiero un Play 5 para jugar GTA 6" />
      <img className="sello" src="/rifa/sello.webp" alt="" />
      <label>Nombre</label>
      <input value={nombre} onChange={ev => setNombre(ev.target.value)} autoComplete="name" />
      <label>Teléfono</label>
      <div className="ro">{e.telefono || '—'} <span>🔒</span></div>
      <label>DUI</label>
      <input value={dui} onChange={ev => ponDui(ev.target.value)} inputMode="numeric" placeholder="00000000-0" />
      <div className="hint">Lo pedimos solo para entregarte el premio si ganás.</div>
      <label>Sucursal</label>
      <div className="ro">{e.sucursal || '—'} <span>🔒</span></div>
      {err && <div className="err">{err}</div>}
      <button onClick={enviar} disabled={enviando}>{enviando ? 'Enviando…' : '✉️ Enviar mi carta a Santa'}</button>
      <div className="legal">1 cupón por pedido web mayor a $10 (sin contar envío). Rifa en vivo el 23 de diciembre. Tus datos se usan solo para esta rifa.</div>
    </div>
  </>)
}
