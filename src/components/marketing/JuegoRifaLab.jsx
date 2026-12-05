// ─────────────────────────────────────────────────────────────────────────────
// 🧪 Lab · Freakie City (5-dic-2026, Cesar)
// Prototipo del juego de la rifa de la semana para probar la dinámica antes
// de ponerlo en la web. Solo lo ve Cesar (nav `users` en config.js).
// Los boletos son DE PRUEBA: nada se guarda en la BD; las partidas quedan
// solo en este navegador (localStorage) para comparar promedios.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo } from 'react'
import FreakieCity, { PERSONAJES_CITY, assetUrl } from '../../tracking/juegos/FreakieCity'

const LS = 'fd_lab_freakie_city'
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/El_Salvador' })

const leer = () => { try { return JSON.parse(localStorage.getItem(LS) || '[]') } catch { return [] } }
const guardar = (h) => { try { localStorage.setItem(LS, JSON.stringify(h.slice(-200))) } catch { /* sin storage */ } }

const neon = {
  fondo: 'linear-gradient(180deg,#2a0d4f 0%,#5b1a7a 45%,#c2357f 100%)',
  amarillo: '#ffd54a', rosa: '#ff5fb0', rojo: '#e63946',
}
const titulo = (size) => ({ fontStyle: 'italic', fontWeight: 900, fontSize: size, color: neon.amarillo, textShadow: '3px 3px 0 #b5121b, -1px -1px 0 #b5121b, 0 0 18px rgba(255,95,176,.6)', letterSpacing: 1, lineHeight: 1 })
const chip = (on) => ({ padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 800, cursor: 'pointer', border: `2px solid ${on ? neon.amarillo : 'rgba(255,255,255,.25)'}`, background: on ? 'rgba(255,213,74,.18)' : 'rgba(0,0,0,.25)', color: on ? neon.amarillo : '#ddd' })
const btn = (bg, fg = '#1a0b2e') => ({ width: '100%', padding: '14px 0', borderRadius: 14, border: '3px solid #1a0b2e', background: bg, color: fg, fontWeight: 900, fontSize: 18, fontStyle: 'italic', cursor: 'pointer', boxShadow: '0 4px 0 #1a0b2e' })

export default function JuegoRifaLab({ user }) {
  const [pantalla, setPantalla] = useState('menu')
  const [personaje, setPersonaje] = useState('hotdog')
  const [ptsBoleto, setPtsBoleto] = useState(1000)
  const [maxDia, setMaxDia] = useState(3)
  const [sonido, setSonido] = useState(true)
  const [run, setRun] = useState(0)
  const [ultimo, setUltimo] = useState(null)
  const [hist, setHist] = useState(leer)

  const deHoy = hist.filter(h => h.dia === hoy())
  const boletosHoyCrudos = deHoy.reduce((s, h) => s + Math.floor(h.score / ptsBoleto), 0)
  const boletosHoy = maxDia ? Math.min(maxDia, boletosHoyCrudos) : boletosHoyCrudos

  const prom = useMemo(() => {
    if (!hist.length) return null
    const n = hist.length
    const s = hist.reduce((a, h) => ({ score: a.score + h.score, seg: a.seg + h.segundos, mon: a.mon + h.monedas }), { score: 0, seg: 0, mon: 0 })
    const conBoleto = hist.filter(h => h.score >= ptsBoleto).length
    return { n, score: Math.round(s.score / n), seg: Math.round(s.seg / n), mon: Math.round(s.mon / n), pctBoleto: Math.round(conBoleto / n * 100), mejor: Math.max(...hist.map(h => h.score)) }
  }, [hist, ptsBoleto])

  const jugar = () => { setUltimo(null); setRun(r => r + 1); setPantalla('juego') }
  const alTerminar = (st) => {
    const fila = { ...st, dia: hoy(), at: Date.now() }
    const nuevo = [...leer(), fila]
    guardar(nuevo); setHist(nuevo)
    setTimeout(() => { setUltimo(fila); setPantalla('fin') }, 900)
  }
  const borrar = () => { if (window.confirm('¿Borrar tus partidas de prueba de este navegador?')) { guardar([]); setHist([]) } }

  const ranking = [...hist].sort((a, b) => b.score - a.score).slice(0, 5)
  const nombrePj = (id) => PERSONAJES_CITY.find(p => p.id === id)?.nombre || id

  return (
    <div style={{ padding: 12, maxWidth: 460, margin: '0 auto', color: '#fff' }}>
      <div style={{ background: 'rgba(255,213,74,.12)', border: '1px dashed #ffd54a', color: '#ffd54a', borderRadius: 10, padding: '8px 12px', fontSize: 12, marginBottom: 10 }}>
        🧪 <b>Prototipo</b> · solo vos lo ves · los boletos son de prueba y no se guardan en el sistema.
      </div>

      {pantalla === 'menu' && (
        <div style={{ background: neon.fondo, borderRadius: 20, padding: 18, border: '3px solid #1a0b2e', boxShadow: '0 0 30px rgba(255,95,176,.35)' }}>
          <div style={{ textAlign: 'center', marginBottom: 4 }}><div style={titulo(44)}>FREAKIE</div><div style={{ ...titulo(44), color: '#fff' }}>CITY</div></div>
          <div style={{ textAlign: 'center', margin: '12px 0', fontWeight: 900, fontStyle: 'italic', background: '#1a0b2e', borderRadius: 8, padding: '6px 0', fontSize: 14 }}>SELECCIONÁ TU PERSONAJE</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
            {PERSONAJES_CITY.map(p => (
              <button key={p.id} onClick={() => setPersonaje(p.id)} style={{ padding: '14px 4px 8px', borderRadius: 14, cursor: 'pointer', background: personaje === p.id ? 'rgba(255,213,74,.15)' : 'rgba(0,0,0,.25)', border: `3px solid ${personaje === p.id ? neon.amarillo : 'rgba(255,255,255,.15)'}`, boxShadow: personaje === p.id ? '0 0 16px rgba(255,213,74,.6)' : 'none', color: '#fff' }}>
                <img src={assetUrl(p.id + '_run1')} alt={p.nombre} style={{ height: 78, maxWidth: '100%', objectFit: 'contain', filter: 'drop-shadow(0 3px 0 rgba(0,0,0,.35))' }} />
                <div style={{ marginTop: 8, fontWeight: 900, fontStyle: 'italic', fontSize: 13, background: neon.amarillo, color: '#1a0b2e', borderRadius: 6, padding: '2px 0' }}>{p.nombre.toUpperCase()}</div>
              </button>
            ))}
          </div>

          <div style={{ marginTop: 16 }}><button style={btn(neon.amarillo)} onClick={jugar}>JUGAR</button></div>

          <div style={{ marginTop: 14, background: 'rgba(0,0,0,.35)', borderRadius: 12, padding: 10, textAlign: 'center', fontSize: 13 }}>
            🎟 Cada <b style={{ color: neon.amarillo }}>{ptsBoleto.toLocaleString('en-US')} pts</b> = 1 boleto para la rifa
            <div style={{ fontSize: 12, color: '#ffd9ee', marginTop: 2 }}>PS5 + GTA 6 + Pantalla 65"</div>
            <div style={{ fontSize: 12, marginTop: 6 }}>Boletos de hoy: <b>{boletosHoy}</b>{maxDia ? ` / ${maxDia}` : ''}{maxDia && boletosHoyCrudos > maxDia ? ` (sin tope serían ${boletosHoyCrudos})` : ''}</div>
          </div>
        </div>
      )}

      {pantalla === 'juego' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <button onClick={() => setPantalla('menu')} style={{ background: 'none', border: '1px solid #444', color: '#bbb', borderRadius: 8, padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}>← Salir</button>
            <span style={{ fontSize: 11, color: '#888' }}>Espacio / ↑ también salta en compu</span>
          </div>
          <div style={{ height: 'min(76vh, 700px)', borderRadius: 18, border: '3px solid #1a0b2e', boxShadow: '0 0 30px rgba(255,95,176,.35)', overflow: 'hidden', background: '#2a0d4f' }}>
            <FreakieCity key={run} personaje={personaje} ptsBoleto={ptsBoleto} sonido={sonido} onGameOver={alTerminar} />
          </div>
        </div>
      )}

      {pantalla === 'fin' && ultimo && (
        <div style={{ background: neon.fondo, borderRadius: 20, padding: 18, border: '3px solid #1a0b2e', textAlign: 'center' }}>
          <div style={{ ...titulo(36), transform: 'rotate(-4deg)', margin: '6px 0 14px' }}>¡TE ATRAPARON!</div>
          <div style={{ fontSize: 13, opacity: 0.85 }}>Puntaje</div>
          <div style={{ fontSize: 44, fontWeight: 900 }}>{ultimo.score.toLocaleString('en-US')}</div>
          <div style={{ display: 'inline-block', marginTop: 6, background: neon.rojo, border: '2px solid #fff', borderRadius: 999, padding: '6px 16px', fontWeight: 900 }}>
            +{Math.floor(ultimo.score / ptsBoleto)} BOLETO{Math.floor(ultimo.score / ptsBoleto) === 1 ? '' : 'S'} 🎟
          </div>
          {Math.floor(ultimo.score / ptsBoleto) === 0 && (
            <div style={{ fontSize: 12, marginTop: 6, color: '#ffd9ee' }}>Te faltaron {(ptsBoleto - ultimo.score).toLocaleString('en-US')} pts para el primer boleto</div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6, marginTop: 14, fontSize: 12 }}>
            {[['⏱', `${ultimo.segundos}s`, 'duró'], ['🪙', ultimo.monedas, 'monedas'], ['💥', ultimo.choques, 'choques'], ['⭐', `${ultimo.estrellas}/5`, 'estrellas'], ['🦘', ultimo.saltos, 'saltos'], ['📈', ultimo.segundos ? Math.round(ultimo.score / ultimo.segundos * 60).toLocaleString('en-US') : 0, 'pts/min']].map(([i, v, l]) => (
              <div key={l} style={{ background: 'rgba(0,0,0,.3)', borderRadius: 10, padding: '8px 4px' }}><div>{i} <b style={{ fontSize: 15 }}>{v}</b></div><div style={{ opacity: 0.7 }}>{l}</div></div>
            ))}
          </div>

          <div style={{ marginTop: 14, background: 'rgba(0,0,0,.35)', borderRadius: 12, padding: 10, textAlign: 'left' }}>
            <div style={{ fontWeight: 900, fontStyle: 'italic', textAlign: 'center', marginBottom: 6, color: neon.amarillo }}>LOS MÁS BUSCADOS (tus pruebas)</div>
            {ranking.map((r, i) => (
              <div key={r.at} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 4px', background: r.at === ultimo.at ? 'rgba(255,213,74,.18)' : 'transparent', borderRadius: 6 }}>
                <span>{i + 1}. {nombrePj(r.personaje)}</span><b>{r.score.toLocaleString('en-US')}</b>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
            <button style={btn(neon.amarillo)} onClick={jugar}>JUGAR OTRA VEZ</button>
            <button style={btn('#fff')} onClick={() => setPantalla('menu')}>Cambiar personaje</button>
          </div>
        </div>
      )}

      {/* Panel de ajustes para calibrar la dinámica */}
      <div style={{ marginTop: 14, background: '#15121d', border: '1px solid #2a2438', borderRadius: 14, padding: 12, fontSize: 13 }}>
        <div style={{ fontWeight: 800, marginBottom: 8 }}>⚙️ Calibrar la dinámica</div>
        <div style={{ color: '#999', fontSize: 12, marginBottom: 4 }}>Puntos por boleto</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {[500, 1000, 1500, 2000].map(v => <button key={v} style={chip(ptsBoleto === v)} onClick={() => setPtsBoleto(v)}>{v.toLocaleString('en-US')}</button>)}
        </div>
        <div style={{ color: '#999', fontSize: 12, marginBottom: 4 }}>Máximo de boletos por día (por cliente)</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {[1, 3, 5, 0].map(v => <button key={v} style={chip(maxDia === v)} onClick={() => setMaxDia(v)}>{v ? v : 'Sin tope'}</button>)}
        </div>
        <button style={chip(sonido)} onClick={() => setSonido(s => !s)}>{sonido ? '🔊 Sonido' : '🔇 Sin sonido'}</button>

        {prom ? (
          <div style={{ marginTop: 12, borderTop: '1px solid #2a2438', paddingTop: 10, lineHeight: 1.7 }}>
            <div>Partidas jugadas: <b>{prom.n}</b> · mejor: <b>{prom.mejor.toLocaleString('en-US')}</b></div>
            <div>Promedio: <b>{prom.score.toLocaleString('en-US')} pts</b> en <b>{prom.seg}s</b> · {prom.mon} monedas</div>
            <div>Partidas que ganan ≥1 boleto: <b style={{ color: prom.pctBoleto >= 60 ? '#2dd4a8' : prom.pctBoleto >= 30 ? '#ffb020' : '#f87171' }}>{prom.pctBoleto}%</b></div>
            <button onClick={borrar} style={{ marginTop: 6, background: 'none', border: 'none', color: '#777', fontSize: 11, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>Borrar mis partidas de prueba</button>
          </div>
        ) : <div style={{ marginTop: 10, color: '#777', fontSize: 12 }}>Jugá un par de veces y acá vas a ver promedios para decidir cuántos puntos pedir por boleto.</div>}
      </div>
    </div>
  )
}
