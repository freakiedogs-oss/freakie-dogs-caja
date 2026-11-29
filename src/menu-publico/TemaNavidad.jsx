// ─────────────────────────────────────────────────────────────────────────────
// Tema navideño del menú de domicilios (28-nov-2026, Cesar).
// Se activa solo del 29 de noviembre al 6 de enero (hora de El Salvador).
// Para probarlo fuera de fecha: ?tema=navidad · para apagarlo: ?tema=no
//
// Decora el menú SIN tocar su estructura: borde de bastón de caramelo, luces
// (imagen Higgsfield), esferas que se mecen, gorro de Santa en el logo, cinta
// «¡Feliz Freakie Navidad!», guirnalda bajo las pestañas, nieve sobre cada
// tarjeta, nieve cayendo y el trineo de Santa cruzando cada ~25 s.
// El trineo es solo decorativo (sin premio, decisión de Cesar).
// Con «reducir movimiento» del teléfono: sin nieve que cae ni trineo.
// Imágenes en public/navidad/{trineo,luces,gorro}.webp.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect } from 'react'

export function temaNavidadActivo() {
  try {
    const q = new URLSearchParams(window.location.search).get('tema')
    if (q === 'navidad') return true
    if (q === 'no') return false
  } catch { /* noop */ }
  const sv = new Date(Date.now() - 6 * 3600 * 1000) // El Salvador, UTC-6 sin DST
  const m = sv.getUTCMonth() + 1, d = sv.getUTCDate()
  // 29-nov-2026: Cesar lo adelantó; corre del 29 de noviembre al 6 de enero
  return (m === 11 && d >= 29) || m === 12 || (m === 1 && d <= 6)
}

const CSS = `
.mp-page{background:#0e3b2c !important}
.mp-container{position:relative;border-top:10px solid transparent;border-image:repeating-linear-gradient(45deg,#e63946 0 12px,#fff 12px 24px) 10}
.fdn-luces{position:absolute;left:0;right:0;top:-6px;height:46px;z-index:20;pointer-events:none;
 background:url(/navidad/luces.webp) center top/auto 46px repeat-x;animation:fdn-brilla 1.6s ease-in-out infinite alternate}
@keyframes fdn-brilla{from{filter:brightness(.85) saturate(.9)}to{filter:brightness(1.15) saturate(1.2) drop-shadow(0 0 4px #ffd23f88)}}
.fdn-bolas{position:absolute;top:0;left:0;right:0;height:0;z-index:20;pointer-events:none}
.fdn-bola{position:absolute;top:0;transform-origin:top center;animation:fdn-mece 3s ease-in-out infinite alternate}
.fdn-bola:before{content:'';display:block;width:2px;height:var(--h);background:#c9a227;margin:0 auto}
.fdn-bola b{display:block;width:22px;height:22px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff8 0 3px,transparent 4px),var(--c);box-shadow:0 2px 4px #0004}
@keyframes fdn-mece{from{transform:rotate(-7deg)}to{transform:rotate(7deg)}}
.mp-header{position:relative;z-index:3}
.mp-logo{position:relative;overflow:visible !important}
.fdn-gorro{position:absolute;top:-38px;right:-26px;width:78px;height:78px;z-index:50;pointer-events:none;object-fit:contain}
.fdn-cinta{margin:10px 14px 2px;padding:9px 12px;border-radius:12px;background:#e63946;color:#fff;font-weight:800;font-size:14px;text-align:center;box-shadow:inset 0 0 0 2px #ffd23f}
.fdn-cinta small{display:block;font-weight:600;font-size:12px;color:#ffe9a6;margin-top:2px}
.mp-tabs-wrap{position:relative}
.mp-tabs-wrap:after{content:'';position:absolute;left:0;right:0;bottom:-9px;height:12px;pointer-events:none;z-index:4;
 background:radial-gradient(circle at 6px 2px,#e63946 2.5px,transparent 3px) 0 0/34px 12px,radial-gradient(circle at 22px 4px,#ffd23f 2.5px,transparent 3px) 0 0/34px 12px,repeating-linear-gradient(135deg,#1f7a4d 0 5px,#2a9d6f 5px 10px);
 -webkit-mask:radial-gradient(10px 7px at 50% 0,#000 98%,transparent) 0 0/17px 12px;mask:radial-gradient(10px 7px at 50% 0,#000 98%,transparent) 0 0/17px 12px}
.mp-tab.active{color:#e63946 !important;border-bottom-color:#1f8a5b !important}
.mp-seccion-titulo:before{content:'❄ ';color:#2a9d6f}
.mp-seccion > div > button,.mp-card{position:relative;overflow:hidden}
.mp-seccion > div > button:before,.mp-card:before{content:'';position:absolute;left:-2px;right:-2px;top:-2px;height:12px;z-index:2;pointer-events:none;
 background:#fff;-webkit-mask:radial-gradient(7px 6px at 50% 100%,transparent 98%,#000) 0 0/14px 11px;mask:radial-gradient(7px 6px at 50% 100%,transparent 98%,#000) 0 0/14px 11px;filter:drop-shadow(0 2px 1px rgba(90,130,170,.55))}
.fdn-nieve{position:fixed;inset:0;pointer-events:none;z-index:40}
.fdn-trineo{position:fixed;width:250px;z-index:45;pointer-events:none;left:var(--ini);animation:fdn-vuela 7s linear forwards}
.fdn-trineo img{width:250px;display:block;animation:fdn-flota 1s ease-in-out infinite alternate;filter:drop-shadow(0 4px 6px #0003)}
@keyframes fdn-vuela{to{left:var(--fin)}}@keyframes fdn-flota{to{transform:translateY(-10px)}}
@media (prefers-reduced-motion: reduce){.fdn-luces,.fdn-bola{animation:none}}
`

export default function TemaNavidad() {
  useEffect(() => {
    if (!temaNavidadActivo()) return
    const quieto = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const creados = []
    const poner = (el, padre, primero) => { primero ? padre.prepend(el) : padre.appendChild(el); creados.push(el); return el }
    let raf = 0, loop = 0, intento = 0, timer = 0, vivo = true

    const st = poner(Object.assign(document.createElement('style'), { textContent: CSS }), document.head)

    // El menú se arma después de cargar datos: se reintenta hasta encontrarlo
    const decorar = () => {
      const cont = document.querySelector('.mp-container')
      const logo = document.querySelector('.mp-logo')
      const info = document.querySelector('.mp-header-info')
      if (!cont || !logo || !info) { if (vivo && intento++ < 40) timer = setTimeout(decorar, 250); return }

      poner(Object.assign(document.createElement('div'), { className: 'fdn-luces' }), cont, true)
      const bolas = poner(Object.assign(document.createElement('div'), { className: 'fdn-bolas' }), cont, true)
      ;[['8%', '#e63946', '40px'], ['84%', '#ffd23f', '58px'], ['92%', '#2a9d6f', '34px']].forEach(([x, col, h]) => {
        const b = document.createElement('div'); b.className = 'fdn-bola'; b.style.left = x
        b.style.setProperty('--c', col); b.style.setProperty('--h', h); b.innerHTML = '<b></b>'; bolas.appendChild(b)
      })
      poner(Object.assign(document.createElement('img'), { className: 'fdn-gorro', src: '/navidad/gorro.webp', alt: '' }), logo)
      const cinta = Object.assign(document.createElement('div'), { className: 'fdn-cinta' })
      cinta.innerHTML = '🎄 ¡Feliz Freakie Navidad! 🎁<small>Tu antojo navideño, calientito hasta tu casa</small>'
      info.parentNode.insertBefore(cinta, info); creados.push(cinta)

      if (quieto) return

      // Nieve que cae (canvas fijo, no intercepta toques)
      const cv = poner(Object.assign(document.createElement('canvas'), { className: 'fdn-nieve' }), document.body)
      const x = cv.getContext('2d')
      const medir = () => { cv.width = window.innerWidth; cv.height = window.innerHeight }
      medir(); window.addEventListener('resize', medir)
      creados.push({ remove: () => window.removeEventListener('resize', medir) })
      const copos = Array.from({ length: 60 }, () => ({
        x: Math.random() * window.innerWidth, y: Math.random() * window.innerHeight,
        r: 1.5 + Math.random() * 3, v: 0.5 + Math.random() * 1.2, d: Math.random() * 6,
      }))
      const tick = (t) => {
        x.clearRect(0, 0, cv.width, cv.height)
        x.fillStyle = '#fff'; x.shadowColor = 'rgba(70,110,150,.7)'; x.shadowBlur = 3
        for (const f of copos) {
          f.y += f.v; f.x += Math.sin(t / 1000 + f.d) * 0.4
          if (f.y > cv.height) { f.y = -5; f.x = Math.random() * cv.width }
          x.beginPath(); x.arc(f.x, f.y, f.r, 0, 7); x.fill()
        }
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)

      // Trineo de Santa: cruza el menú de derecha a izquierda (solo decorativo)
      const trineo = () => {
        if (document.hidden || document.querySelector('.fdn-trineo')) return
        const r = cont.getBoundingClientRect()
        const t = document.createElement('div'); t.className = 'fdn-trineo'
        t.innerHTML = '<img src="/navidad/trineo.webp" alt="">'
        t.style.setProperty('--ini', `${r.right}px`); t.style.setProperty('--fin', `${r.left - 260}px`)
        t.style.top = `${110 + Math.random() * 260}px`
        document.body.appendChild(t); setTimeout(() => t.remove(), 7200)
      }
      timer = setTimeout(trineo, 3000)
      loop = setInterval(trineo, 25000)
    }
    decorar()

    return () => {
      vivo = false; clearTimeout(timer); clearInterval(loop); cancelAnimationFrame(raf)
      document.querySelectorAll('.fdn-trineo').forEach(e => e.remove())
      creados.forEach(e => e.remove()); st.remove()
    }
  }, [])
  return null
}
