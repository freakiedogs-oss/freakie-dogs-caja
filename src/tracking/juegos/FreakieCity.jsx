// ────────────────────────────────────────────────────────────────────
// Freakie City — corredor vertical de un botón, tema "ciudad neón" para la
// rifa de la semana (5-dic-2026, Cesar). PROTOTIPO: por ahora solo se usa en
// el ERP (JuegoRifaLab) para probar la dinámica; no está en la pantalla de
// espera de los clientes.
//
// Dinámica:
//   · Tocá = saltar · tocá en el aire = doble salto (para los carros).
//   · Monedas = +10 × multiplicador de estrellas.
//   · Al subir de puntaje se prenden estrellas de "búsqueda" (más velocidad,
//     más puntos por moneda) y aparece el chef en scooter persiguiéndote.
//   · Cada choque acerca al chef; si te alcanza → "¡TE ATRAPARON!".
//   · Cada `ptsBoleto` puntos = 1 boleto (de prueba).
// Canvas puro, sin librerías ni imágenes externas.
// ────────────────────────────────────────────────────────────────────
import { useEffect, useRef } from 'react'

export const PERSONAJES_CITY = [
  { id: 'hotdog', nombre: 'Hot Dog', emoji: '🌭' },
  { id: 'burger', nombre: 'Burger', emoji: '🍔' },
  { id: 'papas', nombre: 'Papas', emoji: '🍟' },
]
export const ESTRELLAS_PTS = [200, 500, 900, 1400, 2000]

const BW = 360            // ancho lógico: todo se dibuja en estas unidades
const GRAV = 0.62
const SALTO = -11.8
const SALTO2 = -10.4
const V0 = 6.0
const VMAX = 14

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const mezcla = (a, b, k) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',')})` }
const fmt = (n) => String(Math.floor(n)).padStart(4, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// Sprites generados con Higgsfield (5-dic-2026), recortados y comprimidos a webp
// en public/juegos/freakie-city/. Si alguno no carga, se dibuja la versión a mano.
const ASSETS = ['fondo_dia', 'fondo_noche', 'chef_1', 'chef_2', 'cono', 'basurero', 'hidrante', 'carro', 'moneda',
  'gaviota_1', 'gaviota_2', 'dron_1', 'dron_2',
  ...['hotdog', 'burger', 'papas'].flatMap(p => [p + '_run1', p + '_run2', p + '_jump'])]
export const assetUrl = (n, base = '/juegos/freakie-city/') => `${base}${n}.webp`

export default function FreakieCity({ personaje = 'hotdog', ptsBoleto = 1000, sonido = true, onGameOver, onScore, assetsBase = '/juegos/freakie-city/', piloto = false }) {
  const cv = useRef(null)

  useEffect(() => {
    const canvas = cv.current
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let W = BW, H = 640, S = 1, piso = 512, raf
    const resize = () => {
      const r = canvas.getBoundingClientRect()
      S = r.width / BW; W = BW; H = r.height / S
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr)
      ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0)
      piso = H * 0.80
      if (dog && dog.enSuelo) dog.y = piso
    }

    // ── Sonido (beeps WebAudio, se habilita con el primer toque) ──
    let ac = null
    const beep = (f, d = 0.08, tipo = 'square', vol = 0.04) => {
      if (!sonido) return
      try {
        ac = ac || new (window.AudioContext || window.webkitAudioContext)()
        const o = ac.createOscillator(), g = ac.createGain()
        o.type = tipo; o.frequency.value = f; g.gain.value = vol
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d)
        o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + d)
      } catch { /* sin audio */ }
    }

    // ── Sprites ──
    const IMG = {}
    ASSETS.forEach(n => { const i = new Image(); i.src = assetUrl(n, assetsBase); IMG[n] = i })
    const ok = (n) => { const i = IMG[n]; return i && i.complete && i.naturalWidth > 0 }
    const pjH = 76   // alto del personaje en unidades lógicas
    const pjDim = () => {
      const n = personaje + '_run1'
      return ok(n) ? [pjH * IMG[n].naturalWidth / IMG[n].naturalHeight, pjH] : null
    }

    // ── Escenario (se genera una vez) ──
    const edificios = []
    let ex = 0
    while (ex < 900) {
      const w = 38 + Math.random() * 48
      edificios.push({ x: ex, w, h: 55 + Math.random() * 115, tono: Math.random(), letrero: Math.random() < 0.22, sem: Math.random() * 100 })
      ex += w + 3
    }
    const SKY_W = ex
    const PALM_SEP = 170

    // ── Estado ──
    let dog, obs, monedas, flot, chispas, banner, estado, t, off, vel, score, nMonedas, choques, saltos
    let estrellas, gap, chefActivo, stumble, invuln, shake, prox, proxMon, boletos, tAtrapado, noche, avisado, tIni, sirena
    const reset = () => {
      dog = { x: 92, y: piso, vy: 0, enSuelo: true, saltos: 0 }
      obs = []; monedas = []; flot = []; chispas = []; banner = null
      estado = 'listo'; t = 0; off = 0; vel = V0; score = 0; nMonedas = 0; choques = 0; saltos = 0
      estrellas = 0; gap = 100; chefActivo = false; stumble = 0; invuln = 0; shake = 0
      prox = 70; proxMon = 40; boletos = 0; tAtrapado = 0; noche = 0; avisado = false; tIni = 0; sirena = 0
      onScore?.(0)
    }
    reset()
    resize()
    window.addEventListener('resize', resize)

    const mostrar = (txt, color = '#ffd54a', vida = 110) => { banner = { txt, color, vida, max: vida } }

    const saltar = () => {
      if (estado === 'listo') { estado = 'corriendo'; tIni = performance.now(); beep(523, 0.08); return }
      if (estado !== 'corriendo') return
      if (dog.enSuelo) { dog.vy = SALTO; dog.enSuelo = false; dog.saltos = 1; saltos++; beep(660, 0.06) }
      else if (dog.saltos === 1) { dog.vy = SALTO2; dog.saltos = 2; saltos++; beep(880, 0.06) }
    }

    // ── Generadores ──
    const TIPOS = [
      { t: 'cono', w: 24, h: 38, p: 0.36 },
      { t: 'basurero', w: 30, h: 42, p: 0.22 },
      { t: 'hidrante', w: 22, h: 32, p: 0.18 },
      { t: 'carro', w: 96, h: 40, p: 0.24 },
    ]
    // Obstáculos en el aire (6-dic-2026): gaviota alta (no saltés) y dron bajo (saltalo justo)
    const nuevoAereo = () => {
      const gav = Math.random() < 0.55
      const n = gav ? 'gaviota_1' : 'dron_1'
      const h = gav ? 34 : 30
      const w = ok(n) ? h * IMG[n].naturalWidth / IMG[n].naturalHeight : 44
      const base = gav ? 74 + Math.random() * 30 : 30 + Math.random() * 14   // altura del borde de abajo sobre el piso
      obs.push({ t: gav ? 'gaviota' : 'dron', aire: true, w, h, x: W + 30, y: piso + 6 - base - h, vx: gav ? 1.6 : 0.3, fase: Math.random() * 6 })
      return gav ? 10 : 18
    }
    const nuevoObs = () => {
      if (score > 80 && Math.random() < Math.min(0.45, 0.26 + estrellas * 0.05)) return nuevoAereo()
      let r = Math.random(), tipo = TIPOS[0]
      for (const k of TIPOS) { if (r < k.p) { tipo = k; break } r -= k.p }
      if (tipo.t === 'carro' && score < 150) tipo = TIPOS[0]
      const altos = { cono: 40, basurero: 46, hidrante: 38, carro: 44 }
      if (ok(tipo.t)) { const im = IMG[tipo.t]; tipo = { ...tipo, h: altos[tipo.t], w: altos[tipo.t] * im.naturalWidth / im.naturalHeight } }
      obs.push({ ...tipo, x: W + 30, color: ['#ffd54a', '#e63946', '#7ee3c1', '#ff8fd1'][Math.floor(Math.random() * 4)] })
      return tipo.t === 'carro' ? 28 : 0
    }
    const nuevasMonedas = () => {
      const patron = Math.random() < 0.5 ? 'linea' : 'arco'
      const n = patron === 'linea' ? 4 : 5
      for (let i = 0; i < n; i++) {
        const y = patron === 'linea' ? piso - 22 - (Math.random() < 0.3 ? 60 : 0) : piso - 24 - Math.sin((i / (n - 1)) * Math.PI) * 80
        monedas.push({ x: W + 30 + i * 30, y, r: 10, ok: false })
      }
    }

    // ── Dibujo: fondo ──
    const fondo = () => {
      if (ok('fondo_dia')) return fondoImg()
      const hor = H * 0.52
      const g = ctx.createLinearGradient(0, 0, 0, hor)
      g.addColorStop(0, mezcla('#ff4fa0', '#140a35', noche))
      g.addColorStop(0.6, mezcla('#ff8a5c', '#4a1a7a', noche))
      g.addColorStop(1, mezcla('#ffd07a', '#b0368f', noche))
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, hor + 1)

      // estrellitas del cielo de noche
      if (noche > 0.05) {
        ctx.fillStyle = `rgba(255,255,255,${0.7 * noche})`
        for (let i = 0; i < 26; i++) ctx.fillRect((i * 97 + 13) % W, (i * 53) % (hor * 0.6), 1.5, 1.5)
      }
      // sol que se esconde
      if (noche < 0.98) {
        ctx.save(); ctx.globalAlpha = 1 - noche
        const sy = hor - 18 + noche * 50
        const sg = ctx.createLinearGradient(0, sy - 46, 0, sy + 46)
        sg.addColorStop(0, '#fff3a0'); sg.addColorStop(1, '#ff5a7a')
        ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(W * 0.66, sy, 46, 0, 7); ctx.fill()
        ctx.restore()
      }

      // skyline (paralaje lento)
      const o = off * 0.12
      for (const b of edificios) {
        const x = (((b.x - o) % SKY_W) + SKY_W) % SKY_W - 90
        if (x > W || x + b.w < 0) continue
        const top = hor - b.h
        ctx.fillStyle = mezcla(b.tono < 0.5 ? '#7a3b8f' : '#8f3b74', b.tono < 0.5 ? '#2a1450' : '#3a1240', noche)
        ctx.fillRect(x, top, b.w, b.h)
        // ventanas
        for (let wy = top + 8; wy < hor - 8; wy += 11) {
          for (let wx = x + 5; wx < x + b.w - 6; wx += 9) {
            const on = ((wx * 7 + wy * 13 + b.sem) | 0) % 5 < 2
            ctx.fillStyle = on ? `rgba(255,220,120,${0.25 + 0.65 * noche})` : 'rgba(0,0,0,.18)'
            ctx.fillRect(wx, wy, 4, 5)
          }
        }
        if (b.letrero && b.w > 50) {
          ctx.save()
          ctx.font = '900 9px system-ui, sans-serif'; ctx.textAlign = 'center'
          ctx.shadowColor = '#ff3fb4'; ctx.shadowBlur = 8 * noche
          ctx.fillStyle = noche > 0.3 ? '#ff8fe0' : '#ffe1f4'
          ctx.fillText('FREAKIES', x + b.w / 2, top - 4)
          ctx.restore()
        }
      }

      // mar
      const mar = ctx.createLinearGradient(0, hor, 0, H * 0.62)
      mar.addColorStop(0, mezcla('#ff9fb0', '#5a2a8a', noche)); mar.addColorStop(1, mezcla('#3fb7c9', '#1a1650', noche))
      ctx.fillStyle = mar; ctx.fillRect(0, hor, W, H * 0.62 - hor)
      ctx.fillStyle = `rgba(255,255,255,${0.35 - 0.2 * noche})`
      for (let i = 0; i < 9; i++) {
        const x = ((i * 61 - off * 0.25) % (W + 40) + W + 40) % (W + 40) - 20
        ctx.fillRect(x, hor + 6 + (i % 4) * 9, 18 + (i % 3) * 8, 1.5)
      }
      // arena
      ctx.fillStyle = mezcla('#f6c78e', '#5b3a63', noche); ctx.fillRect(0, H * 0.62, W, H * 0.07)

      // palmeras (paralaje medio)
      const po = off * 0.55
      const n = Math.ceil(W / PALM_SEP) + 2
      for (let i = -1; i < n; i++) {
        const k = Math.floor(po / PALM_SEP) + i
        const x = k * PALM_SEP - po + ((k * 37) % 60)
        palmera(x, H * 0.70, 110 + ((k * 53) % 40))
      }

      // banqueta
      const bq = H * 0.70
      ctx.fillStyle = mezcla('#d98aa8', '#4a2250', noche); ctx.fillRect(0, bq, W, piso - bq + 6)
      ctx.strokeStyle = 'rgba(0,0,0,.12)'; ctx.lineWidth = 1
      for (let x = -((off) % 40); x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, bq); ctx.lineTo(x - 14, piso + 6); ctx.stroke() }
      // bordillo
      ctx.fillStyle = '#ffd54a'; ctx.fillRect(0, piso + 6, W, 5)
      // calle
      ctx.fillStyle = mezcla('#3a3148', '#17121f', noche); ctx.fillRect(0, piso + 11, W, H - piso - 11)
      ctx.fillStyle = 'rgba(255,213,74,.85)'
      const my = piso + 11 + (H - piso - 11) * 0.5
      for (let x = -((off * 1.15) % 60); x < W; x += 60) ctx.fillRect(x, my, 30, 4)
      // brillo neón en la calle de noche
      if (noche > 0.2) {
        ctx.fillStyle = `rgba(255,63,180,${0.12 * noche})`; ctx.fillRect(0, piso + 11, W, 14)
      }
    }

    const capa = (img, alpha, hb, o) => {
      const wb = hb * img.naturalWidth / img.naturalHeight
      ctx.save(); ctx.globalAlpha = alpha
      const i0 = Math.floor(o / wb)
      for (let i = i0; i * wb - o < W; i++) {
        const x = i * wb - o
        if (i % 2) { ctx.save(); ctx.translate(x + wb, 0); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, wb, hb); ctx.restore() }
        else ctx.drawImage(img, x, 0, wb, hb)
      }
      ctx.restore()
    }
    const fondoImg = () => {
      const bq = H * 0.70
      const hb = bq + 8
      const o = off * 0.18
      capa(IMG.fondo_dia, 1, hb, o)
      if (noche > 0.01 && ok('fondo_noche')) capa(IMG.fondo_noche, noche, hb, o)
      // banqueta con baldosas
      const g = ctx.createLinearGradient(0, bq, 0, piso + 6)
      g.addColorStop(0, mezcla('#f3a9c4', '#5a2a66', noche)); g.addColorStop(1, mezcla('#d97aa3', '#3d1a4d', noche))
      ctx.fillStyle = g; ctx.fillRect(0, bq, W, piso - bq + 6)
      ctx.fillStyle = mezcla('#ffffff', '#ff5fd0', noche); ctx.globalAlpha = 0.35 + 0.3 * noche; ctx.fillRect(0, bq, W, 3); ctx.globalAlpha = 1
      ctx.strokeStyle = 'rgba(0,0,0,.10)'; ctx.lineWidth = 1.2
      for (let x = -((off) % 46); x < W + 20; x += 46) { ctx.beginPath(); ctx.moveTo(x, bq + 3); ctx.lineTo(x - 18, piso + 6); ctx.stroke() }
      ctx.beginPath(); ctx.moveTo(0, (bq + piso) / 2 + 2); ctx.lineTo(W, (bq + piso) / 2 + 2); ctx.stroke()
      // bordillo
      ctx.fillStyle = '#ffd54a'; ctx.fillRect(0, piso + 6, W, 6)
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, piso + 12, W, 3)
      // calle
      const gc = ctx.createLinearGradient(0, piso + 12, 0, H)
      gc.addColorStop(0, mezcla('#4a3f5c', '#1d1628', noche)); gc.addColorStop(1, mezcla('#2c2438', '#0e0a16', noche))
      ctx.fillStyle = gc; ctx.fillRect(0, piso + 12, W, H - piso - 12)
      const my = piso + 12 + (H - piso - 12) * 0.45
      ctx.fillStyle = 'rgba(255,213,74,.9)'
      for (let x = -((off * 1.15) % 64); x < W; x += 64) { ctx.fillRect(x, my, 34, 5) }
      if (noche > 0.2) {
        const gn = ctx.createLinearGradient(0, piso + 12, 0, piso + 60)
        gn.addColorStop(0, `rgba(255,63,180,${0.28 * noche})`); gn.addColorStop(1, 'rgba(255,63,180,0)')
        ctx.fillStyle = gn; ctx.fillRect(0, piso + 12, W, 48)
      }
    }
    const sombra = (x, w) => {
      ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(x, piso + 5, w / 2, 4, 0, 0, 7); ctx.fill()
    }

    const palmera = (x, base, alto) => {
      ctx.save()
      ctx.strokeStyle = mezcla('#8a5a3a', '#2a1630', noche); ctx.lineWidth = 7; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(x, base); ctx.quadraticCurveTo(x + 18, base - alto * 0.5, x + 8, base - alto); ctx.stroke()
      ctx.strokeStyle = mezcla('#2f9e5a', '#123a3a', noche); ctx.lineWidth = 5
      const tx = x + 8, ty = base - alto
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI + (i / 5) * Math.PI + Math.sin(t * 0.03 + i) * 0.05
        ctx.beginPath(); ctx.moveTo(tx, ty)
        ctx.quadraticCurveTo(tx + Math.cos(a) * 26, ty + Math.sin(a) * 18 - 8, tx + Math.cos(a) * 44, ty + Math.sin(a) * 16 + 12)
        ctx.stroke()
      }
      ctx.restore()
    }

    // ── Dibujo: personajes ──
    const rr = (x, y, w, h, r) => {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r)
      ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath()
    }
    const piernas = (w, h) => {
      const fase = dog.enSuelo && estado === 'corriendo' ? Math.sin(t * 0.55) * 8 : 5
      ctx.strokeStyle = '#1b1b1b'; ctx.lineWidth = 3.6; ctx.lineCap = 'round'
      const l1 = [w * 0.34 - fase, h + 10], l2 = [w * 0.64 + fase, h + 10]
      ctx.beginPath(); ctx.moveTo(w * 0.34, h - 2); ctx.lineTo(...l1); ctx.moveTo(w * 0.64, h - 2); ctx.lineTo(...l2); ctx.stroke()
      // tenis
      ;[l1, l2].forEach(([lx, ly]) => {
        ctx.fillStyle = '#fff'; rr(lx - 4, ly - 2, 12, 6, 3); ctx.fill()
        ctx.fillStyle = '#e63946'; ctx.fillRect(lx - 1, ly - 2, 5, 2)
      })
    }
    const lentes = (x, y) => {
      ctx.fillStyle = '#111'; rr(x - 7, y - 3, 13, 7, 3); ctx.fill()
      ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x - 16, y - 1); ctx.stroke()
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x - 4, y - 2, 3, 2)
      ctx.strokeStyle = '#22140f'; ctx.lineWidth = 1.6
      ctx.beginPath(); ctx.arc(x - 1, y + 8, 3.5, 0.2, Math.PI - 0.4); ctx.stroke()
    }
    const hotdog = (w, h) => {
      piernas(w, h)
      ctx.fillStyle = '#e8b06b'; rr(-3, 6, w + 6, h - 6, 12); ctx.fill()
      ctx.fillStyle = '#d1503f'; rr(1, 0, w - 2, h - 12, 9); ctx.fill()
      ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.8; ctx.beginPath()
      for (let i = 0; i <= 5; i++) { const px = 6 + i * ((w - 14) / 5), py = 5 + (i % 2 ? 4 : 0); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py) }
      ctx.stroke()
      // cadena dorada
      ctx.strokeStyle = '#ffcf33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(w * 0.55, h - 10, 8, 0.2, Math.PI - 0.2); ctx.stroke()
      lentes(w - 12, 7)
    }
    const burger = (w, h) => {
      piernas(w, h)
      ctx.fillStyle = '#d99a52'; rr(0, h - 9, w, 9, 4); ctx.fill()
      ctx.fillStyle = '#7b4322'; rr(1, h - 16, w - 2, 8, 3); ctx.fill()
      ctx.fillStyle = '#f6c445'; ctx.fillRect(3, h - 18, w - 6, 3)
      ctx.fillStyle = '#5fb85f'; ctx.fillRect(1, h - 20, w - 2, 3)
      ctx.fillStyle = '#e8b06b'; ctx.beginPath(); ctx.moveTo(0, h - 20); ctx.quadraticCurveTo(w / 2, -6, w, h - 20); ctx.closePath(); ctx.fill()
      // gorra al revés
      ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.ellipse(w * 0.45, 4, w * 0.36, 7, 0, Math.PI, 0); ctx.fill()
      ctx.fillRect(w * 0.05, 1, 10, 4)
      lentes(w - 12, h - 26)
    }
    const papas = (w, h) => {
      piernas(w, h)
      ctx.fillStyle = '#f6c445'
      ;[0, 1, 2, 3, 4].forEach(i => { const px = 5 + i * ((w - 14) / 4), alto = 14 + (i % 2 ? 6 : 0); rr(px, -alto + 8, 5, alto, 2); ctx.fill() })
      ctx.fillStyle = '#e63946'; ctx.beginPath(); ctx.moveTo(1, 6); ctx.lineTo(w - 1, 6); ctx.lineTo(w - 5, h + 2); ctx.lineTo(5, h + 2); ctx.closePath(); ctx.fill()
      // pañoleta
      ctx.fillStyle = '#1b1b1b'; ctx.fillRect(1, 6, w - 2, 5)
      lentes(w - 12, 18)
    }
    const DIM = { hotdog: [56, 30], burger: [46, 38], papas: [42, 38] }
    const dibujarDog = () => {
      const pd = pjDim()
      if (pd) {
        const alt = Math.max(0, piso - dog.y)
        sombra(dog.x, pd[0] * Math.max(0.35, 0.8 - alt / 220))
        if (invuln > 0 && Math.floor(t / 4) % 2 === 0) return
        const fr = !dog.enSuelo ? 'jump' : estado === 'corriendo' ? (Math.floor(t / Math.max(4, 9 - vel * 0.35)) % 2 ? 'run2' : 'run1') : 'run1'
        const img = IMG[personaje + '_' + fr]
        const h = pjH * img.naturalHeight / IMG[personaje + '_run1'].naturalHeight
        const w = h * img.naturalWidth / img.naturalHeight
        const bob = dog.enSuelo && estado === 'corriendo' ? Math.abs(Math.sin(t * 0.3)) * -2.5 : 0
        ctx.save(); ctx.translate(dog.x, dog.y + 4 + bob)
        if (dog.saltos === 2 && !dog.enSuelo) { ctx.translate(0, -h / 2); ctx.rotate((t * 0.32) % (Math.PI * 2)); ctx.translate(0, h / 2) }
        ctx.drawImage(img, -w / 2, -h, w, h)
        ctx.restore()
        return
      }
      if (invuln > 0 && Math.floor(t / 4) % 2 === 0) return
      const [w, h] = DIM[personaje] || DIM.hotdog
      const bob = dog.enSuelo && estado === 'corriendo' ? Math.sin(t * 0.5) * 1.5 : 0
      ctx.save(); ctx.translate(dog.x - w / 2, dog.y - h - 10 + bob)
      if (!dog.enSuelo) { ctx.translate(w / 2, h / 2); ctx.rotate(dog.saltos === 2 ? (t * 0.35) % (Math.PI * 2) : -0.12); ctx.translate(-w / 2, -h / 2) }
      if (personaje === 'burger') burger(w, h); else if (personaje === 'papas') papas(w, h); else hotdog(w, h)
      ctx.restore()
    }

    const chef = (cx) => {
      if (ok('chef_1') && ok('chef_2')) {
        const img = Math.floor(t / 14) % 2 ? IMG.chef_2 : IMG.chef_1
        const h = 100 * img.naturalHeight / IMG.chef_1.naturalHeight
        const w = h * img.naturalWidth / img.naturalHeight
        const x = cx - 40, y = piso + 6 + Math.sin(t * 0.4) * 1.2
        sombra(cx - 10, 70)
        ctx.drawImage(img, x, y - h, w, h)
        // destello de la sirena
        const rojo = Math.floor(t / 7) % 2 === 0
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        const gx = x + w * 0.16, gy = y - h * 0.88
        const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, 34)
        g.addColorStop(0, rojo ? 'rgba(255,60,60,.85)' : 'rgba(60,120,255,.85)'); g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, 34, 0, 7); ctx.fill()
        ctx.restore()
        return
      }
      const y = piso + 2
      ctx.save()
      // sirena con luz
      const rojo = Math.floor(t / 8) % 2 === 0
      ctx.strokeStyle = '#555'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx - 30, y - 24); ctx.lineTo(cx - 30, y - 62); ctx.stroke()
      ctx.shadowColor = rojo ? '#ff2a2a' : '#2a6bff'; ctx.shadowBlur = 18
      ctx.fillStyle = rojo ? '#ff3b3b' : '#3b7bff'; ctx.beginPath(); ctx.arc(cx - 30, y - 66, 6, 0, 7); ctx.fill()
      ctx.shadowBlur = 0
      // scooter
      ctx.fillStyle = '#ff5fb0'; rr(cx - 36, y - 26, 64, 16, 7); ctx.fill()
      ctx.fillStyle = '#ff8fd1'; rr(cx + 14, y - 46, 12, 26, 5); ctx.fill()
      ctx.strokeStyle = '#333'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx + 22, y - 46); ctx.lineTo(cx + 30, y - 52); ctx.stroke()
      ctx.fillStyle = '#fff6b0'; ctx.beginPath(); ctx.arc(cx + 29, y - 40, 3.5, 0, 7); ctx.fill()
      ;[cx - 24, cx + 20].forEach(wx => {
        ctx.fillStyle = '#1b1b1b'; ctx.beginPath(); ctx.arc(wx, y - 8, 8, 0, 7); ctx.fill()
        ctx.fillStyle = '#aaa'; ctx.beginPath(); ctx.arc(wx, y - 8, 3, 0, 7); ctx.fill()
      })
      // chef
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(cx - 6, y - 44, 17, 19, 0, 0, 7); ctx.fill()
      ctx.fillStyle = '#e63946'; ctx.fillRect(cx - 16, y - 54, 20, 3)
      ctx.fillStyle = '#f1c27d'; ctx.beginPath(); ctx.arc(cx - 2, y - 70, 11, 0, 7); ctx.fill()
      // gorro
      ctx.fillStyle = '#fff'; ctx.fillRect(cx - 11, y - 84, 18, 8)
      ;[-8, 0, 7].forEach(dx => { ctx.beginPath(); ctx.arc(cx - 2 + dx, y - 88, 6, 0, 7); ctx.fill() })
      // cara enojada
      ctx.strokeStyle = '#3a2210'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(cx - 1, y - 76); ctx.lineTo(cx + 8, y - 73); ctx.stroke()
      ctx.fillStyle = '#3a2210'; ctx.beginPath(); ctx.arc(cx + 5, y - 71, 1.6, 0, 7); ctx.fill()
      ctx.fillStyle = '#5a3418'; ctx.beginPath(); ctx.ellipse(cx + 4, y - 64, 7, 3, 0, 0, 7); ctx.fill()
      // brazo con espátula
      const a = -0.9 + Math.sin(t * 0.25) * 0.5
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.lineCap = 'round'
      const hx = cx + 4 + Math.cos(a) * 18, hy = y - 52 + Math.sin(a) * 18
      ctx.beginPath(); ctx.moveTo(cx + 4, y - 50); ctx.lineTo(hx, hy); ctx.stroke()
      ctx.strokeStyle = '#777'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + Math.cos(a) * 14, hy + Math.sin(a) * 14); ctx.stroke()
      ctx.fillStyle = '#c9c9c9'; ctx.save(); ctx.translate(hx + Math.cos(a) * 18, hy + Math.sin(a) * 18); ctx.rotate(a); ctx.fillRect(-2, -6, 10, 12); ctx.restore()
      ctx.restore()
    }

    // ── Dibujo: obstáculos y monedas ──
    const dibujarObs = (o) => {
      if (o.aire) {
        const yy = o.y + Math.sin(t * 0.12 + o.fase) * 4
        const fr = o.t + (Math.floor(t / (o.t === 'gaviota' ? 9 : 4)) % 2 ? '_2' : '_1')
        ctx.fillStyle = 'rgba(0,0,0,.14)'; ctx.beginPath(); ctx.ellipse(o.x + o.w / 2, piso + 5, o.w * 0.3, 3, 0, 0, 7); ctx.fill()
        if (ok(fr)) ctx.drawImage(IMG[fr], o.x, yy, o.w, o.h)
        else {
          ctx.fillStyle = o.t === 'gaviota' ? '#f4f4f4' : '#222'
          ctx.beginPath(); ctx.ellipse(o.x + o.w / 2, yy + o.h / 2, o.w / 2, o.h / 3, 0, 0, 7); ctx.fill()
        }
        if (o.t === 'dron' && Math.floor(t / 10) % 2) { ctx.fillStyle = '#ff3b3b'; ctx.beginPath(); ctx.arc(o.x + o.w * 0.5, yy + o.h * 0.55, 2.5, 0, 7); ctx.fill() }
        return
      }
      if (ok(o.t)) {
        sombra(o.x + o.w / 2, o.w * 0.9)
        ctx.drawImage(IMG[o.t], o.x, piso + 7 - o.h, o.w, o.h)
        return
      }
      const y = piso + 6 - o.h
      if (o.t === 'cono') {
        ctx.fillStyle = '#ff6b2d'; ctx.beginPath(); ctx.moveTo(o.x + o.w / 2, y); ctx.lineTo(o.x + o.w, piso + 6); ctx.lineTo(o.x, piso + 6); ctx.closePath(); ctx.fill()
        ctx.fillStyle = '#fff'; ctx.fillRect(o.x + 5, y + o.h * 0.45, o.w - 10, 5)
        ctx.fillStyle = '#c94a1a'; ctx.fillRect(o.x - 3, piso + 2, o.w + 6, 4)
      } else if (o.t === 'basurero') {
        ctx.fillStyle = '#2f8f5a'; rr(o.x, y + 6, o.w, o.h - 6, 4); ctx.fill()
        ctx.fillStyle = '#257048'; rr(o.x - 2, y, o.w + 4, 8, 3); ctx.fill()
        ctx.strokeStyle = 'rgba(0,0,0,.2)'; ctx.lineWidth = 1.5
        for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(o.x + i * o.w / 4, y + 10); ctx.lineTo(o.x + i * o.w / 4, y + o.h - 4); ctx.stroke() }
      } else if (o.t === 'hidrante') {
        ctx.fillStyle = '#d62828'; rr(o.x + 3, y + 6, o.w - 6, o.h - 6, 4); ctx.fill()
        ctx.beginPath(); ctx.arc(o.x + o.w / 2, y + 7, o.w / 2 - 2, Math.PI, 0); ctx.fill()
        ctx.fillRect(o.x - 2, y + 14, o.w + 4, 6)
      } else {
        // carro
        ctx.fillStyle = o.color; rr(o.x, y + 14, o.w, o.h - 22, 8); ctx.fill()
        ctx.beginPath(); ctx.moveTo(o.x + 20, y + 15); ctx.lineTo(o.x + 32, y); ctx.lineTo(o.x + 66, y); ctx.lineTo(o.x + 80, y + 15); ctx.closePath(); ctx.fill()
        ctx.fillStyle = '#9fd8ff'; ctx.beginPath(); ctx.moveTo(o.x + 26, y + 14); ctx.lineTo(o.x + 35, y + 4); ctx.lineTo(o.x + 48, y + 4); ctx.lineTo(o.x + 48, y + 14); ctx.closePath(); ctx.fill()
        ctx.beginPath(); ctx.moveTo(o.x + 52, y + 14); ctx.lineTo(o.x + 52, y + 4); ctx.lineTo(o.x + 63, y + 4); ctx.lineTo(o.x + 73, y + 14); ctx.closePath(); ctx.fill()
        ctx.fillStyle = '#fff6b0'; ctx.fillRect(o.x + o.w - 6, y + 20, 5, 5)
        ;[o.x + 20, o.x + o.w - 20].forEach(wx => {
          ctx.fillStyle = '#1b1b1b'; ctx.beginPath(); ctx.arc(wx, piso, 9, 0, 7); ctx.fill()
          ctx.fillStyle = '#bbb'; ctx.beginPath(); ctx.arc(wx, piso, 3.5, 0, 7); ctx.fill()
        })
      }
    }
    const dibujarMoneda = (m) => {
      const esc = Math.abs(Math.cos(t * 0.08 + m.x * 0.05))
      if (ok('moneda')) {
        ctx.save(); ctx.translate(m.x, m.y); ctx.scale(0.3 + esc * 0.7, 1)
        ctx.shadowColor = '#ffd54a'; ctx.shadowBlur = 8 + 8 * noche
        ctx.drawImage(IMG.moneda, -13, -13, 26, 26)
        ctx.restore()
        return
      }
      ctx.save(); ctx.translate(m.x, m.y); ctx.scale(0.35 + esc * 0.65, 1)
      ctx.shadowColor = '#ffd54a'; ctx.shadowBlur = 6 + 6 * noche
      ctx.fillStyle = '#ffcf33'; ctx.beginPath(); ctx.arc(0, 0, m.r, 0, 7); ctx.fill()
      ctx.shadowBlur = 0
      ctx.strokeStyle = '#c78a00'; ctx.lineWidth = 2; ctx.stroke()
      // mini hot dog
      ctx.fillStyle = '#e8b06b'; rr(-6.5, -2, 13, 6, 3); ctx.fill()
      ctx.fillStyle = '#c0392b'; rr(-6, -4, 12, 4, 2); ctx.fill()
      ctx.restore()
    }

    // ── HUD ──
    const estrella = (x, y, r, llena) => {
      ctx.beginPath()
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad) }
      ctx.closePath(); ctx.fillStyle = llena ? '#ffd54a' : 'rgba(0,0,0,.55)'; ctx.fill()
      ctx.strokeStyle = llena ? '#7a5a00' : 'rgba(255,255,255,.5)'; ctx.lineWidth = 1.4; ctx.stroke()
    }
    const hud = () => {
      ctx.save()
      // logo
      ctx.font = 'italic 900 19px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'
      ctx.lineWidth = 5; ctx.strokeStyle = '#b5121b'
      ctx.strokeText('FREAKIE', 10, 28); ctx.fillStyle = '#fff'; ctx.fillText('FREAKIE', 10, 28)
      ctx.strokeText('CITY', 22, 47); ctx.fillStyle = '#ffd54a'; ctx.fillText('CITY', 22, 47)
      // puntaje
      ctx.textAlign = 'center'; ctx.font = '900 30px system-ui, sans-serif'
      ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(20,10,40,.85)'; ctx.strokeText(fmt(score), W / 2, 36)
      ctx.fillStyle = '#fff'; ctx.fillText(fmt(score), W / 2, 36)
      for (let i = 0; i < 5; i++) estrella(W / 2 - 44 + i * 22, 52, 9, i < estrellas)
      // boletos
      const txt = `🎟 BOLETOS x${boletos}`
      ctx.font = '900 12px system-ui, sans-serif'
      const bw = ctx.measureText(txt).width + 22
      ctx.fillStyle = '#e63946'; rr(W / 2 - bw / 2, 66, bw, 22, 11); ctx.fill()
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.fillStyle = '#fff'; ctx.fillText(txt, W / 2, 81)
      // próximo boleto
      const k = (score % ptsBoleto) / ptsBoleto
      ctx.fillStyle = 'rgba(0,0,0,.45)'; rr(W / 2 - 50, 92, 100, 5, 2.5); ctx.fill()
      ctx.fillStyle = '#ffd54a'; rr(W / 2 - 50, 92, Math.max(5, 100 * k), 5, 2.5); ctx.fill()
      // minimapa
      const mx = W - 34, my = 36
      ctx.save(); ctx.beginPath(); ctx.arc(mx, my, 25, 0, 7); ctx.fillStyle = '#26203a'; ctx.fill(); ctx.clip()
      ctx.strokeStyle = '#6b6290'; ctx.lineWidth = 3
      for (let i = -1; i < 5; i++) { const x = mx - 30 + i * 18 - ((off * 0.05) % 18); ctx.beginPath(); ctx.moveTo(x, my - 30); ctx.lineTo(x, my + 30); ctx.stroke() }
      ctx.beginPath(); ctx.moveTo(mx - 30, my + 3); ctx.lineTo(mx + 30, my + 3); ctx.stroke()
      ctx.fillStyle = '#3fb7c9'; ctx.fillRect(mx - 30, my + 14, 60, 14)
      if (chefActivo && gap < 95) { ctx.fillStyle = Math.floor(t / 8) % 2 ? '#ff3b3b' : '#3b7bff'; ctx.beginPath(); ctx.arc(mx - 6 - gap * 0.15, my + 3, 3, 0, 7); ctx.fill() }
      ctx.restore()
      ctx.fillStyle = '#ffd54a'; ctx.beginPath(); ctx.moveTo(mx + 6, my + 3); ctx.lineTo(mx - 4, my - 2); ctx.lineTo(mx - 4, my + 8); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(mx, my, 25, 0, 7); ctx.stroke()
      ctx.font = '800 8px system-ui'; ctx.fillStyle = '#fff'; ctx.fillText('N', mx, my - 27)
      // banner
      if (banner) {
        const k2 = banner.vida / banner.max
        const esc = k2 > 0.85 ? 1 + (k2 - 0.85) * 3 : 1
        ctx.globalAlpha = Math.min(1, k2 * 3)
        ctx.translate(W / 2, H * 0.30); ctx.scale(esc, esc)
        ctx.font = 'italic 900 26px system-ui, sans-serif'; ctx.textAlign = 'center'
        ctx.lineWidth = 7; ctx.strokeStyle = '#1a0b2e'; ctx.strokeText(banner.txt, 0, 0)
        ctx.fillStyle = banner.color; ctx.fillText(banner.txt, 0, 0)
        ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0); ctx.globalAlpha = 1
      }
      ctx.restore()
    }

    // ── Loop ──
    let last = performance.now()
    const loop = (now) => {
      const dt = Math.min(2.2, (now - last) / 16.667) || 1
      last = now
      t += dt

      // actualizar
      if (estado === 'corriendo') {
        // piloto automático (solo pruebas internas: prop `piloto`)
        if (piloto) {
          const sig = obs.filter(o => o.x + o.w > dog.x - 10).sort((p, q) => p.x - q.x)[0]
          if (sig) {
            const d = sig.x - dog.x
            if (!sig.aire && dog.enSuelo && d < vel * (sig.t === 'carro' ? 9 : 7) + 20) saltar()
            else if (!sig.aire && sig.t === 'carro' && dog.saltos === 1 && dog.vy > -2) saltar()
            else if (sig.aire && sig.t === 'dron' && dog.enSuelo && d < vel * 6 + 14) saltar()
          }
        }
        dog.vy += GRAV * dt; dog.y += dog.vy * dt
        if (dog.y >= piso) { dog.y = piso; dog.vy = 0; dog.enSuelo = true; dog.saltos = 0 }
        const v = vel * (stumble > 0 ? 0.55 : 1)
        off += v * dt
        if (stumble > 0) stumble -= dt
        if (invuln > 0) invuln -= dt

        prox -= dt
        if (prox <= 0) { const extra = nuevoObs(); prox = Math.max(36, 102 - vel * 4.4 + Math.random() * 50) + extra }
        proxMon -= dt
        if (proxMon <= 0) { nuevasMonedas(); proxMon = 120 + Math.random() * 90 }
        obs.forEach(o => { o.x -= (v + (o.vx || 0)) * dt }); obs = obs.filter(o => o.x + o.w > -20)
        monedas.forEach(m => { m.x -= v * dt }); monedas = monedas.filter(m => m.x > -20 && !m.ok)

        // colisiones
        const pd = pjDim()
        const [w, h] = pd ? [pd[0] * 0.62, pd[1] * 0.78] : (DIM[personaje] || DIM.hotdog)
        const bx = dog.x - w / 2 + 4, by = dog.y - h - 4, bw = w - 8, bh = h + 2
        // Un solo choque = te atrapan (6-dic-2026: antes aguantaba 2-3 choques y era muy fácil)
        for (const o of obs) {
          let golpe
          if (o.aire) {
            const yy = o.y + Math.sin(t * 0.12 + o.fase) * 4
            const mx = o.w * 0.18, my = o.h * 0.2
            golpe = bx < o.x + o.w - mx && bx + bw > o.x + mx && by < yy + o.h - my && by + bh > yy + my
          } else {
            const top = piso + 6 - o.h + (o.t === 'carro' ? 10 : 7)
            const mx = o.t === 'carro' ? 10 : o.w * 0.2
            golpe = bx < o.x + o.w - mx && bx + bw > o.x + mx && by + bh > top
          }
          if (golpe) {
            choques++
            chefActivo = true; gap = Math.min(gap, 60)
            shake = 12
            beep(110, 0.28, 'sawtooth', 0.07); beep(220, 0.5, 'square', 0.05)
            for (let i = 0; i < 18; i++) chispas.push({ x: dog.x, y: dog.y - 30, vx: (Math.random() - 0.5) * 7, vy: -Math.random() * 6, c: ['#ffd54a', '#ff6b74', '#fff'][i % 3], vida: 40 })
            estado = 'atrapado'; tAtrapado = 0
            break
          }
        }
        const cx = dog.x, cy = dog.y - h / 2 - 8
        for (const m of monedas) {
          if (!m.ok && Math.hypot(cx - m.x, cy - m.y) < m.r + 20) {
            m.ok = true; nMonedas++
            const pts = Math.round(10 * (1 + estrellas * 0.5))
            score += pts
            flot.push({ x: m.x, y: m.y, txt: '+' + pts, vida: 40 })
            for (let i = 0; i < 5; i++) chispas.push({ x: m.x, y: m.y, vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 3, c: '#ffe680', vida: 22 })
            beep(990 + estrellas * 60, 0.05, 'square', 0.025)
          }
        }

        score += 0.08 * dt * (v / V0)

        // estrellas / búsqueda
        const e = ESTRELLAS_PTS.filter(p => score >= p).length
        if (e > estrellas) {
          estrellas = e
          beep(440, 0.12); setTimeout(() => beep(660, 0.12), 110)
          if (!chefActivo) { chefActivo = true; gap = Math.min(gap, 72); mostrar('¡TE BUSCAN!', '#ff4d4d'); avisado = true }
          else mostrar(`★ NIVEL ${e} ★`, '#ffd54a', 80)
        }
        vel = Math.min(VMAX, V0 + estrellas * 1.0 + score * 0.0009)
        // el chef se va acercando con cada estrella (solo decorativo: el choque es lo que te elimina)
        if (chefActivo) gap += ((88 - estrellas * 7) - gap) * 0.01 * dt

        // boletos
        const b = Math.floor(score / ptsBoleto)
        if (b > boletos) {
          boletos = b; mostrar('+1 BOLETO 🎟', '#ffd54a', 120)
          beep(784, 0.1); setTimeout(() => beep(988, 0.1), 100); setTimeout(() => beep(1318, 0.18), 200)
        }

        // sirena suave
        if (chefActivo && gap < 85) { sirena -= dt; if (sirena <= 0) { beep(Math.floor(t / 30) % 2 ? 620 : 820, 0.12, 'triangle', 0.012); sirena = 30 } }
        if (Math.floor(t) % 6 === 0) onScore?.(Math.floor(score))
      } else if (estado === 'atrapado') {
        tAtrapado += dt
        gap = Math.max(-25, gap - 1.6 * dt)
        if (tAtrapado > 55) {
          estado = 'fin'
          onGameOver?.({
            score: Math.floor(score), boletos, monedas: nMonedas, choques, saltos, estrellas,
            segundos: Math.round((performance.now() - tIni) / 1000), personaje,
          })
        }
      } else if (estado === 'fin') tAtrapado += dt

      const nocheObj = estrellas >= 2 ? 1 : estrellas >= 1 ? 0.6 : 0
      noche += (nocheObj - noche) * 0.012 * dt

      // dibujar
      ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0)
      ctx.save()
      if (shake > 0) { ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake = Math.max(0, shake - 0.8 * dt) }
      fondo()
      obs.forEach(dibujarObs)
      monedas.forEach(dibujarMoneda)
      if (chefActivo) { const chx = dog.x - 10 - gap * 0.9; if (chx > -60) chef(chx) }
      dibujarDog()
      flot.forEach(f => { f.y -= 1 * dt; f.vida -= dt; ctx.globalAlpha = Math.max(0, Math.min(1, f.vida / 25)); ctx.font = '900 14px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffe680'; ctx.strokeStyle = '#1a0b2e'; ctx.lineWidth = 3; ctx.strokeText(f.txt, f.x, f.y); ctx.fillText(f.txt, f.x, f.y) })
      ctx.globalAlpha = 1; flot = flot.filter(f => f.vida > 0)
      chispas.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.3 * dt; p.vida -= dt; ctx.fillStyle = p.c; ctx.fillRect(p.x, p.y, 3, 3) })
      chispas = chispas.filter(p => p.vida > 0)
      ctx.restore()

      if (banner) { banner.vida -= dt; if (banner.vida <= 0) banner = null }
      hud()

      if (estado === 'listo') {
        ctx.fillStyle = 'rgba(15,5,30,.45)'; ctx.fillRect(0, 0, W, H)
        ctx.textAlign = 'center'; ctx.font = 'italic 900 28px system-ui'; ctx.lineWidth = 7; ctx.strokeStyle = '#1a0b2e'
        const pul = 1 + Math.sin(t * 0.12) * 0.05
        ctx.save(); ctx.translate(W / 2, H * 0.42); ctx.scale(pul, pul)
        ctx.strokeText('TOCÁ PARA ARRANCAR', 0, 0); ctx.fillStyle = '#ffd54a'; ctx.fillText('TOCÁ PARA ARRANCAR', 0, 0); ctx.restore()
        ctx.font = '700 13px system-ui'; ctx.fillStyle = '#fff'
        ctx.fillText('Tocá = saltar · Tocá en el aire = doble salto', W / 2, H * 0.42 + 30)
        ctx.fillText('Ojo con lo que vuela · Un choque y te atrapan', W / 2, H * 0.42 + 50)
      }
      if (estado === 'atrapado' || estado === 'fin') {
        ctx.fillStyle = `rgba(15,5,30,${Math.min(0.5, tAtrapado / 60)})`; ctx.fillRect(0, 0, W, H)
        if (tAtrapado > 15) {
          ctx.save(); ctx.translate(W / 2, H * 0.40); const e2 = Math.min(1, (tAtrapado - 15) / 10); ctx.scale(e2, e2); ctx.rotate(-0.08)
          ctx.font = 'italic 900 34px system-ui'; ctx.textAlign = 'center'; ctx.lineWidth = 9; ctx.strokeStyle = '#b5121b'
          ctx.strokeText('¡TE ATRAPARON!', 0, 0); ctx.fillStyle = '#ffd54a'; ctx.fillText('¡TE ATRAPARON!', 0, 0)
          ctx.restore()
        }
      }
      if (estado !== 'fin' || tAtrapado < 90) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    const tap = (e) => { e.preventDefault(); saltar() }
    canvas.addEventListener('pointerdown', tap)
    const tecla = (e) => { if (e.code === 'Space' || e.code === 'ArrowUp') { e.preventDefault(); saltar() } }
    window.addEventListener('keydown', tecla)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', tecla)
      canvas.removeEventListener('pointerdown', tap)
      try { ac?.close() } catch { /* nada */ }
    }
  }, [personaje, ptsBoleto, sonido, assetsBase, piloto]) // eslint-disable-line react-hooks/exhaustive-deps

  return <canvas ref={cv} style={{ display: 'block', width: '100%', height: '100%', touchAction: 'none', borderRadius: 18 }} onContextMenu={e => e.preventDefault()} />
}
