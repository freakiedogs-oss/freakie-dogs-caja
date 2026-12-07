// ─────────────────────────────────────────────────────────────────────────────
// Rifa PS5 + GTA 6 + Pantalla 65" (7-dic-2026, Cesar) · diseño UX v2 «Navidad + Freak City».
//   · Regla: pedido del menú web con productos > $10 (sin envío) = 1 cupón. El cupón se activa
//     cuando el cliente llena la «carta a Santa» en el seguimiento (src/tracking/RifaCarta.jsx).
//     La BD es la que decide (rifa_estado / rifa_enviar, fechas en _rifa_cfg()).
//   · En el menú la rifa vive en 3 lugares: banner (public/banners/rifa-ps5.html), franja pegada
//     a las pestañas cuando el banner ya no se ve, y una línea en el carrito. Nunca en productos.
//   · TemaFreakCity: modo noche automático 5:30 p. m.–5:00 a. m. (?tema=noche|dia para probar)
//     y pestañas neón (rosa de día, amarillo de noche) que parpadean como letrero al activarse.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'

export const RIFA = {
  hasta: Date.parse('2026-12-23T12:00:00-06:00'),   // igual que el cierre en _rifa_cfg()
  fechaRifa: Date.parse('2026-12-23T00:00:00-06:00'),
  minimo: 10,
}
export const rifaActiva = () => Date.now() < RIFA.hasta
const fmt = (n) => `$${Number(n).toFixed(2)}`

export function esNocheFC() {
  try {
    const q = new URLSearchParams(window.location.search).get('tema')
    if (q === 'noche') return true
    if (q === 'dia') return false
  } catch { /* noop */ }
  const sv = new Date(Date.now() - 6 * 3600 * 1000)          // El Salvador, UTC-6
  const min = sv.getUTCHours() * 60 + sv.getUTCMinutes()
  return min >= 17 * 60 + 30 || min < 5 * 60
}

const CSS = `
/* ── pestañas neón (día y noche) ── */
.mp-tab.active{color:#e0127a !important;border-bottom-color:#ff3fb4 !important;text-shadow:0 0 6px rgba(255,63,180,.55),0 0 14px rgba(255,63,180,.35);animation:fc-flick .7s linear}
@keyframes fc-flick{0%{opacity:.15}12%{opacity:1}20%{opacity:.3}32%{opacity:1}44%{opacity:.45}56%,100%{opacity:1}}
/* ── franja de la rifa (pegada a las pestañas) ── */
.fc-franja{display:none;align-items:center;justify-content:space-between;gap:8px;height:40px;padding:0 12px;background:#140626;color:#fff;border-bottom:1px solid #ff3fb4;font-size:12.5px;font-weight:800;cursor:pointer}
.fc-franja.on{display:flex}
.fc-franja .t{font-style:italic;color:#ffd54a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fc-franja .t em{font-style:normal;color:#ffc2ee;margin-left:5px;font-weight:700}
.fc-franja .c{flex:none;font-variant-numeric:tabular-nums;color:#fff;background:rgba(63,224,255,.12);border:1.5px solid #3fe0ff;border-radius:8px;padding:3px 8px;box-shadow:0 0 8px rgba(63,224,255,.35)}
.fc-franja .c i{font-style:normal;color:#9feaff;font-size:10px;margin-left:1px}
/* ── línea de la rifa en el carrito ── */
.fc-rifa-linea{display:flex;align-items:center;gap:10px;border-radius:12px;padding:10px 12px;margin-bottom:10px;font-size:13.5px}
.fc-rifa-linea .tkt{flex:none;width:34px;height:24px;border-radius:5px}
.fc-rifa-linea.si{background:#140626;color:#fff;border:1px solid #ff3fb4;box-shadow:0 0 12px rgba(255,63,180,.25)}
.fc-rifa-linea.si .tkt{background:linear-gradient(135deg,#fff3b0,#ffd54a 40%,#f5a400);box-shadow:0 0 10px rgba(255,213,74,.7)}
.fc-rifa-linea.si b{color:#ffd54a}
.fc-rifa-linea.no{background:#f1f8f4;color:#145a40;border:1px solid #9fd3b8}
.fc-rifa-linea.no .tkt{border:2px dashed #2a9d6f}
.fc-rifa-linea small{display:block;font-size:11.5px;opacity:.85;margin-top:2px}
/* ── pedido confirmado ── */
.fc-conf{margin:4px 0 14px;border-radius:16px;background:radial-gradient(circle at 50% 0,#3b1270,#140626 75%);color:#fff;text-align:center;padding:18px 14px 16px;overflow:hidden}
.fc-conf .ok{font-style:italic;font-weight:900;font-size:22px;color:#ffd54a;text-shadow:2px 2px 0 #b5121b}
.fc-conf .cup{margin:14px auto 0;width:240px;height:86px;border-radius:12px;background:linear-gradient(135deg,#fff3b0,#ffd54a 35%,#f5a400 70%,#ffe680);color:#4a2200;border:2px solid #7a4a00;display:flex;flex-direction:column;justify-content:center;box-shadow:0 0 22px rgba(255,213,74,.55);animation:fc-cae .8s .3s cubic-bezier(.2,1.4,.4,1) both;position:relative;overflow:hidden}
.fc-conf .cup:after{content:'';position:absolute;top:0;bottom:0;width:40px;left:-60px;background:linear-gradient(100deg,transparent,rgba(255,255,255,.9),transparent);transform:skewX(-20deg);animation:fc-brillo 2.6s 1.3s ease-in-out infinite}
.fc-conf .cup small{font-size:10.5px;font-weight:900;letter-spacing:2.5px;color:#b5121b}.fc-conf .cup b{font-size:22px;font-weight:900}
@keyframes fc-cae{from{transform:translateY(-160px) rotate(-8deg);opacity:0}}
@keyframes fc-brillo{60%,100%{left:280px}}
.fc-conf p{font-size:13px;color:#e9dcff;margin-top:12px;line-height:1.4}
.fc-conf a{display:inline-block;margin-top:12px;background:#ff3fb4;color:#1a0b2e;font-weight:900;text-decoration:none;border-radius:999px;padding:12px 22px;min-height:44px}
/* ── modo noche Freak City ── */
body.fc-noche .mp-page{background:#0b0418 !important}
body.fc-noche .mp-container{background:#140626 !important;color:#eee6ff}
body.fc-noche .mp-header,body.fc-noche .mp-tabs-wrap{background:#140626 !important}
body.fc-noche .mp-header-nombre,body.fc-noche .mp-header-info,body.fc-noche .mp-info-row,body.fc-noche .mp-consumo-min{color:#e9dcff !important}
body.fc-noche .mp-tabs-wrap{border-bottom:1px solid #ff3fb4 !important;box-shadow:0 4px 18px rgba(255,63,180,.3)}
body.fc-noche .mp-tab{color:#a898cf !important}
body.fc-noche .mp-tab.active{color:#ffd54a !important;border-bottom-color:#ffd54a !important;text-shadow:0 0 6px #ffd54a,0 0 14px rgba(255,213,74,.6)}
body.fc-noche .mp-seccion-titulo{color:#ff5fd0 !important;text-shadow:0 0 10px rgba(255,63,180,.5)}
body.fc-noche .mp-seccion p{color:#b9a7d9 !important}
body.fc-noche .mp-card{background:transparent !important;border-color:rgba(155,139,191,.22) !important}
body.fc-noche .mp-card-nombre{color:#fff !important}
body.fc-noche .mp-card-descripcion{color:#b9a7d9 !important}
body.fc-noche .mp-card-precio{color:#ffd54a !important}
body.fc-noche .mp-card-personaliza{background:rgba(255,63,180,.15) !important;color:#ff8fd8 !important}
body.fc-noche .mp-card-foto{background:#fff !important;border-radius:12px;box-shadow:0 0 0 1px rgba(63,224,255,.35),0 0 14px rgba(63,224,255,.18)}
body.fc-noche .mp-seccion button:not(.mp-card){background:#1f0d3a !important;border:1px solid rgba(63,224,255,.35) !important;box-shadow:0 0 12px rgba(63,224,255,.15) !important}
body.fc-noche .mp-seccion button:not(.mp-card)>div:nth-child(1){background:#fff !important;border-radius:10px}
body.fc-noche .mp-seccion button:not(.mp-card) div{color:#fff !important}
body.fc-noche .mp-seccion button:not(.mp-card)>div:last-child{color:#ffd54a !important}
body.fc-noche .mp-footer{background:#0b0418 !important;color:#a898cf !important}
body.fc-noche .mp-carrito-fab{box-shadow:0 0 18px rgba(255,63,180,.55) !important}
body.fc-noche .fdn-cinta{background:#24113f !important;box-shadow:inset 0 0 0 2px #ff3fb4,0 0 14px rgba(255,63,180,.35) !important}
body.fc-noche .mp-container{border-image:repeating-linear-gradient(45deg,#ff3fb4 0 12px,#1a0a30 12px 24px) 10 !important}
@media (prefers-reduced-motion: reduce){.mp-tab.active,.fc-conf .cup,.fc-conf .cup:after{animation:none}}
`

/** Monta el CSS y la clase de noche (se revisa cada minuto). */
export function TemaFreakCity() {
  useEffect(() => {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st)
    const aplicar = () => document.body.classList.toggle('fc-noche', esNocheFC())
    aplicar()
    const t = setInterval(aplicar, 60000)
    return () => { clearInterval(t); st.remove(); document.body.classList.remove('fc-noche') }
  }, [])
  return null
}

const p2 = (n) => String(n).padStart(2, '0')
function useCuenta() {
  const [ahora, setAhora] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setAhora(Date.now()), 30000); return () => clearInterval(t) }, [])
  const x = Math.max(0, Math.floor((RIFA.fechaRifa - ahora) / 1000))
  return { d: Math.floor(x / 86400), h: Math.floor(x % 86400 / 3600), m: Math.floor(x % 3600 / 60), fin: x === 0 }
}

/** Franja dentro de .mp-tabs-wrap: aparece cuando el banner ya no se ve. Tocar = subir al banner. */
export function RifaFranja() {
  const [on, setOn] = useState(false)
  const c = useCuenta()
  useEffect(() => {
    const hero = document.querySelector('.mp-hero')
    if (!hero || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver(([e]) => setOn(!e.isIntersecting), { threshold: 0 })
    io.observe(hero)
    return () => io.disconnect()
  }, [])
  if (!rifaActiva()) return null
  return (
    <div className={`fc-franja ${on ? 'on' : ''}`} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
      <span className="t">🎮 SE RIFA PS5 + GTA 6<em>+ 📺 65"</em></span>
      {c.fin ? <span className="c">¡Hoy! 🎉</span>
        : <span className="c">{c.d}<i>d</i> {p2(c.h)}<i>h</i> {p2(c.m)}<i>m</i></span>}
    </div>
  )
}

/** Línea en el carrito: ya gana cupón / cuánto le falta. `productos` = sin envío, con descuentos. */
export function RifaLineaCarrito({ productos }) {
  if (!rifaActiva()) return null
  const gana = productos > RIFA.minimo
  return gana ? (
    <div className="fc-rifa-linea si"><i className="tkt" /><div>🎟️ <b>¡Este pedido gana 1 cupón para la rifa!</b>
      <small>Después de pedir, llená tu carta a Santa en el seguimiento</small></div></div>
  ) : (
    <div className="fc-rifa-linea no"><i className="tkt" /><div>Te faltan <b>{fmt(RIFA.minimo + 0.01 - productos)}</b> para ganar 1 cupón 🎟️
      <small>Rifa PS5 + GTA 6 + Pantalla 65" · no cuenta el envío</small></div></div>
  )
}

/** Bloque en «¡Pedido enviado!»: celebra y lleva a la carta. */
export function RifaConfirmado({ productos, trackHref }) {
  if (!rifaActiva() || !(productos > RIFA.minimo)) return null
  return (
    <div className="fc-conf">
      <div className="ok">🎄 ¡Tu pedido participa en la rifa!</div>
      <div className="cup"><small>★ FREAK CITY · RIFA ★</small><b>1 CUPÓN 🎟️</b></div>
      <p>Para activarlo, llená tu <b>carta a Santa</b> en el seguimiento de tu pedido.<br />PS5 + GTA 6 + Pantalla 65" · rifa en vivo el 23 de diciembre</p>
      {trackHref && <a href={trackHref}>✉️ Llenar mi carta a Santa →</a>}
    </div>
  )
}
