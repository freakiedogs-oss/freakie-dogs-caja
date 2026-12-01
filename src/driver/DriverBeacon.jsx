// ────────────────────────────────────────────────────────────────────
// Freakie Motorista — PWA del driver (Fase 5).
// Tabs: 📦 Pedidos (recoger/entregar) · 💵 Cobros · 🧾 Historial · 🙋 Reportes · 📊 Métricas.
// GPS: hay un botón grande "🟢 Compartir mi GPS" que el driver enciende
// al inicio del turno y apaga al final. Comparte ubicación constante
// (haya o no pedidos), sin notificaciones molestas mientras maneja.
// Se auto-enciende al recoger un pedido por si olvidan activarlo, pero
// NUNCA se auto-apaga (Cesar 20-ago-2026: modo turno completo).
// ────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState, useCallback } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { db } from '../supabase'
import UpdateGate from '../components/layout/UpdateGate'
import ReportesDriver from './reportes/ReportesDriver'

const KEY = 'freakie_driver_v1'
const TOKEN_KEY = 'freakie_driver_token'
const COOKIE_NAME = 'fd_driver_token'
const HEARTBEAT_MS = 15000

// Helpers de cookie con expiración 12h — respaldo si Chrome limpia localStorage.
function setCookie(name, value) {
  try {
    const exp = new Date(Date.now() + 12 * 60 * 60 * 1000).toUTCString()
    document.cookie = `${name}=${value}; expires=${exp}; path=/; SameSite=Lax; Secure`
  } catch { /* noop */ }
}
function getCookie(name) {
  try {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'))
    return m ? m[1] : null
  } catch { return null }
}
function delCookie(name) {
  try { document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/` } catch { /* noop */ }
}

// Notificación persistente del GPS — al tocarla enfoca la app driver.
// Mientras la notif esté visible, Android le da más prioridad al proceso Chrome
// y demora más en congelar el JS → el heartbeat GPS dura más en background.
async function mostrarNotifGPS(nombreDriver) {
  try {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return
    if (Notification.permission === 'default') {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') return
    }
    if (Notification.permission !== 'granted') return
    const reg = await navigator.serviceWorker.ready
    await reg.showNotification('🛵 Freakie GPS activo', {
      body: `${nombreDriver || 'Motorista'} · Tu ubicación se está compartiendo. Tocá para volver a la app.`,
      tag: 'freakie-gps',       // reemplaza notif previa, evita duplicados
      silent: true,             // sin sonido/vibración (no distrae al manejar)
      requireInteraction: true, // no se auto-cierra
      renotify: false,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
    })
  } catch { /* noop — notif es opcional */ }
}

async function cerrarNotifGPS() {
  try {
    if (!('serviceWorker' in navigator)) return
    const reg = await navigator.serviceWorker.ready
    const notifs = await reg.getNotifications({ tag: 'freakie-gps' })
    notifs.forEach(n => n.close())
  } catch { /* noop */ }
}
const fmt = (n) => `$${Number(n || 0).toFixed(2)}`
// En El Salvador las llamadas del delivery se hacen por WhatsApp. Normalizamos
// el número a formato internacional (503 + 8 dígitos) para abrir el chat.
const waHref = (tel) => {
  const d = String(tel || '').replace(/\D/g, '')
  if (d.length < 8) return null
  return `https://wa.me/${d.length === 8 ? '503' + d : d}`
}
const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
const fmtMes = (m) => { if (!m) return ''; const [y, mo] = m.split('-'); return `${MESES[+mo - 1]} ${y}` }

// ── Instalar en la pantalla de inicio ─────────────────────────────
// Android/Chrome deja abrir el diálogo del sistema (guardado en window.__instalar
// por driver.html). iPhone no tiene forma de pedirlo por código: ahí solo se
// pueden dar las instrucciones. Si ya está instalada, no se ofrece nada.
function useInstalar() {
  const yaInstalada = typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
  const esIOS = typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
     (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

  const [puedeAndroid, setPuedeAndroid] = useState(() => typeof window !== 'undefined' && !!window.__instalar)
  useEffect(() => {
    const avisar = () => setPuedeAndroid(true)
    window.addEventListener('freakie:instalable', avisar)
    return () => window.removeEventListener('freakie:instalable', avisar)
  }, [])

  const instalar = async () => {
    const ev = window.__instalar
    if (!ev) return
    ev.prompt()
    await ev.userChoice
    window.__instalar = null
    setPuedeAndroid(false)
  }

  return { yaInstalada, esIOS, puedeAndroid, instalar }
}

export default function DriverBeacon() {
  const [yo, setYo] = useState(() => { try { return JSON.parse(localStorage.getItem(KEY)) || null } catch { return null } })
  const [pin, setPin] = useState('')
  const [errPin, setErrPin] = useState('')
  const [entrando, setEntrando] = useState(false)
  const inst = useInstalar()
  const [tab, setTab] = useState('pedidos')
  const [pedidos, setPedidos] = useState([])
  const [cobros, setCobros] = useState([])   // entregas por cuadrar (día + pendientes)
  const [reportarViaje, setReportarViaje] = useState(null)   // viaje del Historial que se va a reportar
  const beacon = useBeacon(yo)
  const dispo = useDisponible(yo)
  const audioCtxRef = useRef(null)
  const prevPedIds = useRef(null)

  // Beep + vibración cuando cae un pedido nuevo. El audio se desbloquea al
  // Entrar (los navegadores móviles no dejan sonar sin un gesto previo).
  const beep = useCallback(() => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      const ctx = audioCtxRef.current || (audioCtxRef.current = new AC())
      if (ctx.state === 'suspended') ctx.resume()
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = 'sine'; g.gain.value = 0.18; o.connect(g); g.connect(ctx.destination)
      const t = ctx.currentTime
      o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(660, t + 0.15)
      o.start(t); o.stop(t + 0.32)
      navigator.vibrate?.([200, 80, 200])
    } catch { /* sin audio */ }
  }, [])

  const cargarPedidos = useCallback(async () => {
    if (!yo) return
    const [ped, cob] = await Promise.all([
      db.rpc('mis_pedidos_driver', { p_empleado_id: yo.id }),
      db.rpc('mis_entregas_driver', { p_empleado_id: yo.id }),
    ])
    const lista = ped.data || []
    const ids = lista.map(p => p.id)
    // Suena solo si aparece un pedido con id no visto (no en la primera carga)
    if (prevPedIds.current && ids.some(id => !prevPedIds.current.has(id))) beep()
    prevPedIds.current = new Set(ids)
    setPedidos(lista)
    setCobros(cob.data || [])
  }, [yo, beep])

  const pendientesCobro = cobros.filter(o => !o.cobrado).length

  // Sesión renovada desde Reportes (PIN). NO se cambia `yo` en memoria: de él
  // cuelgan el GPS y la disponibilidad, y no queremos reiniciarlos en plena ruta.
  // El token nuevo va en su propio estado y en el almacenamiento (para la próxima vez).
  const [tokenRep, setTokenRep] = useState(null)
  const guardarSesion = (data) => {
    setTokenRep(data.session_token || null)
    try { localStorage.setItem(KEY, JSON.stringify({ ...yo, session_token: data.session_token })) } catch { /* noop */ }
    if (data.session_token) {
      try { localStorage.setItem(TOKEN_KEY, data.session_token) } catch { /* noop */ }
      setCookie(COOKIE_NAME, data.session_token)
    }
  }

  useEffect(() => {
    if (!yo) return
    cargarPedidos()
    const t = setInterval(cargarPedidos, 20000)
    return () => clearInterval(t)
  }, [yo, cargarPedidos])

  // GPS: se auto-enciende cuando sale con un pedido (por si se les olvidó
  // activarlo al inicio del turno). NUNCA se auto-apaga: sigue encendido
  // hasta que el driver toque "Dejar de compartir" o cierre el turno.
  const enRuta = pedidos.some(p => p.estado === 'en_camino')
  useEffect(() => {
    if (enRuta && !beacon.activo) beacon.iniciar()
  }, [enRuta]) // eslint-disable-line react-hooks/exhaustive-deps

  // Al terminar el turno se apaga el GPS solo (evita que quede compartiendo
  // ubicación cuando el driver ya no está trabajando).
  useEffect(() => {
    if (!dispo.disponible && beacon.activo) beacon.detener()
  }, [dispo.disponible]) // eslint-disable-line react-hooks/exhaustive-deps

  const entrar = async () => {
    if (pin.length < 4 || entrando) return
    setEntrando(true); setErrPin('')
    try {
      const { data, error } = await db.rpc('driver_login', { p_pin: pin, p_user_agent: navigator.userAgent })
      if (error) throw error
      if (!data) { setErrPin('PIN incorrecto'); setPin(''); return }
      setPin('')          // que no quede escrito para el próximo que abra la app
      setYo(data)
      // Desbloquear el audio ahora que hay un gesto (para que el beep suene luego)
      try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) { audioCtxRef.current = audioCtxRef.current || new AC(); audioCtxRef.current.resume?.() } } catch { /* noop */ }
      // Sesión persistida en 3 lugares (fallback redundante):
      // 1) localStorage con datos completos (rápido)
      // 2) cookie con token (sobrevive limpieza de storage por Chrome)
      // 3) BD (source of truth, dura 12h)
      try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* noop */ }
      if (data.session_token) {
        try { localStorage.setItem(TOKEN_KEY, data.session_token) } catch { /* noop */ }
        setCookie(COOKIE_NAME, data.session_token)
      }
    } catch (e) {
      setErrPin(e.message || 'No se pudo entrar'); setPin('')
    } finally { setEntrando(false) }
  }

  // Auto-restaurar sesión al abrir la app: si no hay `yo` pero sí hay token
  // (en localStorage o cookie), validamos contra BD y restauramos sin pedir PIN.
  // Resuelve el problema de motoristas re-logueando en la calle tras perder storage.
  useEffect(() => {
    if (yo) return
    const token = (() => {
      try { return localStorage.getItem(TOKEN_KEY) || getCookie(COOKIE_NAME) } catch { return getCookie(COOKIE_NAME) }
    })()
    if (!token) return
    let vivo = true
    db.rpc('driver_validar_sesion', { p_token: token }).then(({ data }) => {
      if (!vivo || !data) return
      setYo(data)
      try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* noop */ }
      try { localStorage.setItem(TOKEN_KEY, data.session_token) } catch { /* noop */ }
      setCookie(COOKIE_NAME, data.session_token)
    })
    return () => { vivo = false }
  }, [yo])

  // Salir: confirmar antes (Fix B) — evita cierres accidentales que dejaban al
  // motorista en la calle sin poder re-marcar turno.
  const confirmarSalida = (e) => {
    if (!window.confirm('¿Seguro que querés cerrar sesión?\n\nVas a tener que meter tu PIN de nuevo para volver a entrar.')) {
      e.preventDefault()
      return
    }
    avisarSalida()
  }

  const avisarSalida = () => {
    // Limpieza total al salir voluntariamente: local + cookie + BD
    const token = (() => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } })() || getCookie(COOKIE_NAME)
    try { localStorage.removeItem(KEY) } catch { /* noop */ }
    try { localStorage.removeItem(TOKEN_KEY) } catch { /* noop */ }
    delCookie(COOKIE_NAME)
    if (token) db.rpc('driver_cerrar_sesion', { p_token: token }).catch(() => {})
    beacon.detener()
    if (yo) db.rpc('driver_disponible', { p_empleado_id: yo.id, p_activo: false }).catch(() => {})
  }

  if (!yo) {
    return (
      <UpdateGate>
      <div style={S.page}>
        <div style={S.card}>
          <div style={S.logo}>🛵</div>
          <h1 style={S.h1}>Freakie Motorista</h1>
          <p style={S.sub}>Entrá con tu PIN.</p>
          <div style={S.puntos}>
            {[0, 1, 2, 3, 4, 5].map(i => (
              <span key={i} style={{ ...S.punto, ...(i < pin.length ? S.puntoLleno : null) }} />
            ))}
          </div>
          {errPin && <div style={S.errPin}>⚠️ {errPin}</div>}
          <div style={S.teclado}>
            {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((d, i) => d === '' ? <span key={i} /> : (
              <button key={i} style={S.tecla}
                onClick={() => {
                  setErrPin('')
                  if (d === '⌫') setPin(p => p.slice(0, -1))
                  else setPin(p => (p + d).slice(0, 6))
                }}>{d}</button>
            ))}
          </div>
          <button style={{ ...S.entrarBtn, opacity: pin.length >= 4 && !entrando ? 1 : .45 }}
            disabled={pin.length < 4 || entrando} onClick={entrar}>
            {entrando ? 'Verificando…' : 'Entrar'}
          </button>

          {!inst.yaInstalada && (inst.puedeAndroid || inst.esIOS) && (
            <div style={S.instalar}>
              <div style={S.instalarTit}>📲 Tenela a mano</div>
              {inst.puedeAndroid ? (
                <>
                  <p style={S.instalarTxt}>Agregala a tu pantalla de inicio y abrila como una app, sin buscar el link.</p>
                  <button style={S.instalarBtn} onClick={inst.instalar}>Agregar a la pantalla de inicio</button>
                </>
              ) : (
                <p style={S.instalarTxt}>
                  En tu iPhone: tocá <b>Compartir</b> <span style={{ fontSize: 15 }}>􀈂</span> abajo en Safari,
                  bajá y elegí <b>“Agregar a inicio”</b>. Te queda como una app más.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      </UpdateGate>
    )
  }

  return (
    <div style={S.appPage}>
      <header style={S.header}>
        <span style={{ fontWeight: 800, color: '#E63946' }}>🛵 {yo.nombre.split(' ')[0]}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: beacon.activo ? '#4ade80' : '#666' }}>
            {beacon.activo ? '📡 En línea' : '○ Sin compartir'}
          </span>
          <a href="/manual-driver.html" target="_blank" rel="noopener" style={S.salirBtn}>📘 Manual</a>
          <a href="/driver?salir=1" onClick={confirmarSalida} style={S.salirBtn}>Salir</a>
        </span>
      </header>

      <main style={S.main}>
        {tab === 'pedidos'   && <Pedidos yo={yo} pedidos={pedidos} recargar={cargarPedidos} beacon={beacon} dispo={dispo} />}
        {tab === 'cobros'    && <Cobros cobros={cobros} />}
        {tab === 'historial' && <Historial yo={yo} onReportar={(v, tipo) => { setReportarViaje({ id: v.id, tipo }); setTab('reportes') }} />}
        {tab === 'reportes'  && <ReportesDriver yo={yo} token={tokenRep || tokenSesion(yo)} onSesion={guardarSesion} viajeInicial={reportarViaje} limpiarInicial={() => setReportarViaje(null)} />}
        {tab === 'metricas'  && <Metricas  yo={yo} />}
      </main>

      <nav style={S.nav}>
        {[['pedidos','📦','Pedidos'],['cobros','💵','Cobros'],['historial','🧾','Historial'],['reportes','🙋','Reportes'],['metricas','📊','Métricas']].map(([k, ic, et]) => {
          const n = k === 'pedidos' ? pedidos.length : k === 'cobros' ? pendientesCobro : 0;
          return (
            <button key={k} onClick={() => { setReportarViaje(null); setTab(k) }} style={{ ...S.navBtn, color: tab === k ? '#E63946' : '#888' }}>
              <div style={{ fontSize: 20, position: 'relative' }}>
                {ic}
                {n > 0 && <span style={S.badge}>{n}</span>}
              </div>{et}
            </button>
          );
        })}
      </nav>
    </div>
  )
}

// ── Beacon de ubicación (hook compartido) ───────────────────────────
// ── Disponibilidad ──────────────────────────────────────────────────
// Darse de alta NO comparte ubicación: solo le avisa a la central que está
// de turno. Un latido cada 5 min mantiene el alta viva (la central descarta
// a quien no dio señales en 30 min), y no cuesta batería ni datos apreciables.
const LATIDO_MS = 5 * 60 * 1000

function useDisponible(yo) {
  const [disponible, setDisponible] = useState(false)
  const [almorzando, setAlmorzando] = useState(false)
  const [info, setInfo] = useState(null)   // sucursal, distancia y atraso al marcarse
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const latidoRef = useRef(null)

  // Una sola lectura del GPS, no un rastreo: solo para comprobar que está en
  // la sucursal. Se pide desde el toque del botón, que es cuando el navegador
  // permite mostrar el pedido de permiso.
  const dondeEstoy = () => new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Tu teléfono no comparte ubicación.'))
    navigator.geolocation.getCurrentPosition(
      (pos) => res({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => rej(new Error(err.code === 1
        ? 'Necesitamos tu ubicación para marcarte de turno. Activala y volvé a intentar.'
        : 'No pudimos leer tu ubicación. Salí al aire libre y probá de nuevo.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 })
  })

  const marcar = useCallback(async (activo) => {
    if (!yo || ocupado) return
    setOcupado(true); setError('')
    try {
      let donde = null
      try { donde = await dondeEstoy() } catch (e) { if (activo) throw e }

      const { data, error: e } = await db.rpc('driver_disponible', {
        p_empleado_id: yo.id, p_nombre: yo.nombre, p_activo: activo,
        p_lat: donde?.lat ?? null, p_lng: donde?.lng ?? null,
      })
      if (e) throw e
      setDisponible(activo)
      setInfo(activo ? data : null)

      if (latidoRef.current) { clearInterval(latidoRef.current); latidoRef.current = null }
      if (activo) {
        // El latido mantiene el alta viva. No vuelve a pedir GPS: la sucursal
        // ya quedó comprobada al marcarse.
        latidoRef.current = setInterval(() => {
          db.rpc('driver_disponible', {
            p_empleado_id: yo.id, p_nombre: yo.nombre, p_activo: true,
            p_lat: donde?.lat ?? null, p_lng: donde?.lng ?? null,
          }).catch(() => {})
        }, LATIDO_MS)
      }
    } catch (e) { setError(e.message || 'No se pudo avisar a la central') }
    finally { setOcupado(false) }
  }, [yo, ocupado])

  // El turno vive en el servidor, no en esta pantalla: al abrir la app hay
  // que preguntarlo. Si no, recargar mostraba 'No estás de turno' aunque la
  // central lo estuviera viendo en línea.
  useEffect(() => {
    if (!yo) return
    let vivo = true
    db.rpc('driver_estado_turno', { p_empleado_id: yo.id }).then(({ data }) => {
      if (!vivo || !data?.disponible) return
      setDisponible(true)
      setAlmorzando(!!data?.almorzando)
      if (!latidoRef.current) {
        latidoRef.current = setInterval(() => {
          db.rpc('driver_disponible', { p_empleado_id: yo.id, p_nombre: yo.nombre, p_activo: true })
            .catch(() => {})
        }, LATIDO_MS)
      }
    })
    return () => { vivo = false }
  }, [yo])

  useEffect(() => () => { if (latidoRef.current) clearInterval(latidoRef.current) }, [])

  // Los navegadores móviles CONGELAN el setInterval del latido cuando la app
  // queda en segundo plano (pantalla bloqueada) → a los 30 min sin señal la
  // central da de baja el turno ("se desconecta después de un rato"). Al volver
  // a primer plano re-marcamos de una para recuperar el turno enseguida.
  useEffect(() => {
    if (!yo) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !disponible) return
      db.rpc('driver_disponible', { p_empleado_id: yo.id, p_nombre: yo.nombre, p_activo: true }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [yo, disponible])

  // Almuerzo: sigue de turno (asignable); Kari lo ve "Almorzando". Vuelve con el
  // botón o al empezar una ruta (ahí el server cierra el almuerzo solo).
  const almorzar = useCallback(async () => {
    if (!yo || ocupado) return
    setOcupado(true); setError('')
    try {
      const { error: e } = await db.rpc('driver_almorzar', { p_empleado_id: yo.id })
      if (e) throw e
      setAlmorzando(true)
    } catch (e) { setError(e.message || 'No se pudo marcar el almuerzo') }
    finally { setOcupado(false) }
  }, [yo, ocupado])

  const finAlmuerzo = useCallback(async () => {
    if (!yo || ocupado) return
    setOcupado(true); setError('')
    try {
      const { error: e } = await db.rpc('driver_fin_almuerzo', { p_empleado_id: yo.id })
      if (e) throw e
      setAlmorzando(false)
    } catch (e) { setError(e.message || 'No se pudo cerrar el almuerzo') }
    finally { setOcupado(false) }
  }, [yo, ocupado])

  return { disponible, almorzando, ocupado, error, info, marcar, almorzar, finAlmuerzo }
}

function useBeacon(yo) {
  const [activo, setActivo] = useState(false)
  const [auto, setAuto] = useState(false)
  const [ultima, setUltima] = useState(null)
  const [error, setError] = useState('')
  const watchRef = useRef(null); const hbRef = useRef(null)
  const posRef = useRef(null); const lastSentRef = useRef(0); const wakeRef = useRef(null)
  const nativeRef = useRef(false)
  const nativeGps = () => { try { return !!(window.AndroidPrinter && window.AndroidPrinter.hasLocationNative && window.AndroidPrinter.hasLocationNative()) } catch { return false } }

  const enviar = useCallback(async () => {
    const p = posRef.current
    if (!p || !yo) return
    const ahora = Date.now()
    if (ahora - lastSentRef.current < 4000) return
    lastSentRef.current = ahora
    try {
      await db.rpc('actualizar_ubicacion_driver', {
        p_empleado_id: yo.id, p_nombre: yo.nombre, p_lat: p.lat, p_lng: p.lng,
        p_rumbo: p.heading, p_exactitud: p.accuracy,
      })
    } catch { /* reintenta en el próximo heartbeat */ }
  }, [yo])

  const iniciar = useCallback((esAuto = true) => {
    if (nativeRef.current || watchRef.current != null) return
    // Persistir intención "quiero compartir GPS" para reanudar tras refresh de la app
    // (los motoristas refrescan seguido para ver nuevos pedidos y perdían el estado).
    try { if (!esAuto) localStorage.setItem('freakie_gps_manual', '1') } catch { /* noop */ }
    // Notificación persistente: ayuda a Android a mantener el proceso vivo más tiempo
    // cuando el motorista se va a Waze/Maps. Silenciosa, sin vibración.
    if (yo) mostrarNotifGPS(yo.nombre)
    // APK nativo (sabor driver → GPS en segundo plano, tipo 'delivery')
    if (nativeGps() && yo) {
      try {
        window.AndroidPrinter.startLocation(String(yo.id), yo.nombre || 'Motorista', 'delivery')
        nativeRef.current = true; setError(''); setActivo(true); setAuto(esAuto); return
      } catch { /* cae a web */ }
    }
    if (!navigator.geolocation) return
    setError(''); setActivo(true); setAuto(esAuto)
    try { if ('wakeLock' in navigator) navigator.wakeLock.request('screen').then(w => { wakeRef.current = w }).catch(() => {}) } catch { /* noop */ }
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, heading, accuracy } = pos.coords
        posRef.current = { lat, lng, heading: (heading != null && !Number.isNaN(heading)) ? heading : null, accuracy: accuracy ?? null }
        setUltima({ lat, lng, at: new Date() })
        setError('') // limpia error previo cuando llega lectura buena
        enviar()
      },
      (err) => {
        // Mensajes específicos por código de error W3C Geolocation.
        // Si ya hay una lectura previa (posRef.current) es glitch pasajero — no molestar.
        if (posRef.current) return
        let msg
        if (err.code === 1) msg = 'Permiso de ubicación denegado. Andá a Configuración → Apps → Chrome → Permisos → Ubicación → Permitir siempre.'
        else if (err.code === 2) msg = 'GPS no disponible. Activá la ubicación del celular (Configuración → Ubicación) o salí al aire libre.'
        else if (err.code === 3) msg = 'GPS tardó demasiado. Salí al aire libre y volvé a tocar el botón verde.'
        else msg = 'No se pudo leer el GPS. Verificá que la ubicación del celular esté activada.'
        setError(msg)
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 }
    )
    hbRef.current = setInterval(enviar, HEARTBEAT_MS)
  }, [enviar])

  const detener = useCallback(() => {
    // Limpia la intención persistida: al refrescar ya no auto-reanuda.
    try { localStorage.removeItem('freakie_gps_manual') } catch { /* noop */ }
    cerrarNotifGPS()
    if (nativeRef.current) { try { window.AndroidPrinter.stopLocation() } catch { /* noop */ } nativeRef.current = false }
    if (watchRef.current != null) { navigator.geolocation.clearWatch(watchRef.current); watchRef.current = null }
    if (hbRef.current != null) { clearInterval(hbRef.current); hbRef.current = null }
    if (wakeRef.current) { wakeRef.current.release().catch(() => {}); wakeRef.current = null }
    setActivo(false); setAuto(false)
    if (yo) db.rpc('desconectar_driver', { p_empleado_id: yo.id }).catch(() => {})
  }, [yo])

  // Al montar (o cambiar de usuario), si el motorista había pedido compartir GPS
  // manualmente antes del refresh, reanudamos automáticamente. El permiso GPS del
  // navegador ya quedó otorgado para el origen, así que no vuelve a preguntar.
  useEffect(() => {
    if (!yo) return
    try {
      if (localStorage.getItem('freakie_gps_manual') === '1' && !activo) {
        iniciar(false)
      }
    } catch { /* noop */ }
  }, [yo, activo, iniciar])

  // Al volver a la app desde Waze/Maps (visibilitychange → visible):
  // (a) re-adquirir Wake Lock (Android lo suelta al perder foco);
  // (b) forzar lectura fresca de GPS + heartbeat inmediato para reconectar.
  // Sin esto: al salir a Waze, el JS se congela → 15 min sin señal → Karina
  // ve al motorista como desconectado en el mapa aunque siga trabajando.
  useEffect(() => {
    if (!yo) return
    const alVolver = () => {
      if (document.visibilityState !== 'visible') return
      if (!activo) return
      try {
        if ('wakeLock' in navigator && !wakeRef.current) {
          navigator.wakeLock.request('screen').then(w => { wakeRef.current = w }).catch(() => {})
        }
      } catch { /* noop */ }
      if (navigator.geolocation && !nativeRef.current) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const { latitude: lat, longitude: lng, heading, accuracy } = pos.coords
            posRef.current = { lat, lng, heading: (heading != null && !Number.isNaN(heading)) ? heading : null, accuracy: accuracy ?? null }
            setUltima({ lat, lng, at: new Date() })
            lastSentRef.current = 0 // fuerza envío inmediato saltando el debounce 4s
            enviar()
          },
          () => { /* silencioso, el próximo heartbeat lo reintenta */ },
          { enableHighAccuracy: true, maximumAge: 30000, timeout: 10000 }
        )
      }
    }
    // Al salir de la app (visibilitychange → hidden), mandar heartbeat inmediato
    // con la última posición conocida — así el servidor tiene la posición más
    // reciente posible antes de que Android congele el JS en background.
    const alSalir = () => {
      if (document.visibilityState !== 'hidden') return
      if (!activo || !posRef.current || !yo) return
      const p = posRef.current
      // navigator.sendBeacon funciona incluso cuando la página está siendo pausada.
      try {
        const url = 'https://btboxlwfqcbrdfrlnwln.supabase.co/rest/v1/rpc/actualizar_ubicacion_driver'
        const anonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ0Ym94bHdmcWNicmRmcmxud2xuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM5NjcyMzQsImV4cCI6MjA4OTU0MzIzNH0.NpBQZgxbajgOVvw3FOwIUiOkgmh7rEuPQMRi0ZcFKe4'
        const blob = new Blob([JSON.stringify({
          p_empleado_id: yo.id, p_nombre: yo.nombre,
          p_lat: p.lat, p_lng: p.lng, p_rumbo: p.heading, p_exactitud: p.accuracy,
        })], { type: 'application/json' })
        // sendBeacon no permite headers custom, así que caemos a fetch keepalive.
        fetch(url, {
          method: 'POST', body: blob, keepalive: true,
          headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
        }).catch(() => {})
      } catch { /* noop */ }
    }
    document.addEventListener('visibilitychange', alVolver)
    document.addEventListener('visibilitychange', alSalir)
    return () => {
      document.removeEventListener('visibilitychange', alVolver)
      document.removeEventListener('visibilitychange', alSalir)
    }
  }, [yo, activo, enviar])

  useEffect(() => () => {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current)
    if (hbRef.current != null) clearInterval(hbRef.current)
    if (wakeRef.current) wakeRef.current.release().catch(() => {})
  }, [])

  return { activo, auto, ultima, error, iniciar, detener }
}

// Campana «pedido listo» (opción A elegida por Cesar): dos ding-dong.
// Solo para la PWA (iPhone); en el APK suena el servicio nativo.
let _audioCtx = null
// Salud del GPS (12-nov-2026, Cesar): franja roja con lo que falta para que la
// torre siempre vea al motorista. Dentro de la app nativa (v12+) lee el estado
// real del teléfono; desde el navegador recomienda instalar la app.
function SaludGps({ activo }) {
  const nativo = typeof window !== 'undefined' && !!window.AndroidPrinter?.estadoGps
  const [st, setSt] = useState(null)
  useEffect(() => {
    if (!nativo) return
    const leer = () => { try { setSt(JSON.parse(window.AndroidPrinter.estadoGps())) } catch { /* noop */ } }
    leer()
    const t = setInterval(leer, 10000)
    document.addEventListener('visibilitychange', leer)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', leer) }
  }, [nativo])

  const caja = (color, children) => (
    <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, fontSize: 13, lineHeight: 1.4,
                  background: color === 'rojo' ? '#3b0d0d' : '#3b2f0a', border: `1px solid ${color === 'rojo' ? '#ef4444' : '#f59e0b'}`,
                  color: color === 'rojo' ? '#fecaca' : '#fde68a' }}>{children}</div>
  )
  const boton = (txt, fn) => (
    <button onClick={fn} style={{ marginTop: 6, marginRight: 6, background: '#fff', color: '#111', border: 'none',
                                   borderRadius: 8, padding: '6px 10px', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>{txt}</button>
  )

  if (!nativo) {
    // App antigua o navegador: no hay forma de garantizar el GPS con pantalla apagada
    const esAppVieja = !!window.AndroidPrinter?.hasLocationNative
    return caja('ambar', <>
      <b>{esAppVieja ? 'Actualizá tu app Freakie Drivers' : 'Instalá la app Freakie Drivers'}</b><br />
      Desde el navegador el GPS se corta cuando bloqueás el celular o abrís Waze.
      <div><a href="/instalar-driver.html" style={{ color: '#fff', fontWeight: 800 }}>Descargar la app →</a></div>
    </>)
  }
  if (!st) return null
  const problemas = []
  if (!st.gps) problemas.push(['Tu ubicación está apagada', 'Activar ubicación', () => window.AndroidPrinter.abrirAjustesUbicacion()])
  if (!st.siempre) problemas.push(['Falta «Permitir todo el tiempo»', 'Dar permiso', () => window.AndroidPrinter.pedirPermisoSiempre()])
  if (!st.bateria) problemas.push(['El ahorro de batería puede cortar tu GPS', 'Quitar restricción', () => window.AndroidPrinter.pedirBateriaSinRestriccion()])
  if (activo && st.turno && st.latido_s > 90) problemas.push([`Tu GPS no responde hace ${Math.round(st.latido_s / 60)} min`, 'Inicio automático', () => window.AndroidPrinter.abrirInicioAutomatico()])
  if (!problemas.length) {
    return st.pendientes > 0
      ? caja('ambar', <>📶 Sin internet: {st.pendientes} ubicaciones guardadas, se mandan solas al volver la señal.</>)
      : null
  }
  return caja('rojo', <>
    <b>📍 La torre no te puede ver bien</b>
    {problemas.map(([txt, btn, fn]) => (
      <div key={txt} style={{ marginTop: 6 }}>• {txt}<br />{boton(btn, fn)}</div>
    ))}
  </>)
}

function campana() {
  try {
    _audioCtx = _audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    const ctx = _audioCtx
    ctx.resume?.()
    const tono = (f, t0, dur, vol) => {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = 'sine'; o.frequency.setValueAtTime(f, t0)
      g.gain.setValueAtTime(0.0001, t0)
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015)
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
      o.connect(g).connect(ctx.destination); o.start(t0); o.stop(t0 + dur + 0.05)
    }
    const t = ctx.currentTime + 0.05
    for (let r = 0; r < 2; r++) {
      const b = t + r * 0.9
      tono(1318, b, 0.7, 0.5); tono(2636, b, 0.4, 0.12); tono(1046, b + 0.35, 0.9, 0.45); tono(2092, b + 0.35, 0.5, 0.1)
    }
    navigator.vibrate?.([400, 200, 400, 200, 700])
  } catch { /* sin audio: queda la pantalla roja */ }
}

// Cobro de una parada aunque esté bloqueada: así prepara el vuelto antes.
function CobroLinea({ p }) {
  const efectivo = /efectivo/i.test(p.metodo_pago || 'efectivo')
  const caja = (bg, bd, col) => ({ background: bg, border: `1px solid ${bd}`, color: col, borderRadius: 8,
                                   padding: '5px 8px', fontSize: 12, marginTop: 6 })
  if (p.pagado_online) return <div style={caja('#0e2a17', '#1f5a33', '#86efac')}>💳 Ya pagado {p.metodo_pago === 'transferencia' ? 'por transferencia' : p.metodo_pago === 'link_pago' ? 'con link' : 'con tarjeta'} — no cobrés nada</div>
  if (efectivo && Number(p.paga_con) > 0) {
    return (
      <div style={caja('#2f2a10', '#5a4a12', '#fde68a')}>
        💵 Cobrar <b>{fmt(p.total)}</b> · paga con {fmt(p.paga_con)} → vuelto <b>{fmt(Math.max(0, p.paga_con - p.total))}</b>
      </div>
    )
  }
  return <div style={caja('#26221d', '#3a342e', '#d6cdc3')}>💵 Cobrar <b>{fmt(p.total)}</b> en {p.metodo_pago || 'efectivo'}</div>
}

// Mapa del viaje (2+ paradas): vos, la sucursal y las paradas numeradas en
// orden. La que toca va en amarillo; el resto en gris.
function MapaViaje({ paradas, actualId, yo, vuelto }) {
  const el = useRef(null)
  const map = useRef(null)
  const capa = useRef(null)
  const encuadrado = useRef('')
  const [gps, setGps] = useState(null)

  // En el APK la ubicación la manda el servicio nativo; acá la pedimos al
  // navegador solo para dibujar el punto «Vos».
  useEffect(() => {
    if (yo?.lat || !navigator.geolocation) return
    const id = navigator.geolocation.watchPosition(
      (pos) => setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {}, { enableHighAccuracy: true, maximumAge: 20000, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [yo?.lat])
  const yoPos = yo?.lat ? yo : gps

  useEffect(() => {
    if (map.current || !el.current) return
    const m = L.map(el.current, { zoomControl: false, attributionControl: false }).setView([13.7, -89.2], 12)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(m)
    capa.current = L.layerGroup().addTo(m)
    map.current = m
    setTimeout(() => m.invalidateSize(), 150)
    return () => { m.remove(); map.current = null }
  }, [])

  const clave = paradas.map(p => p.id + ':' + p.orden_entrega).join('|')
  useEffect(() => {
    const m = map.current
    if (!m) return
    capa.current.clearLayers()
    const pts = []
    const suc = paradas.find(p => p.sucursal_lat)
    if (suc) {
      L.marker([suc.sucursal_lat, suc.sucursal_lng], { icon: L.divIcon({ className: '', iconSize: [34, 18], iconAnchor: [17, 9],
        html: `<div style="background:#1e40af;color:#fff;font:700 10px/18px system-ui;border-radius:4px;text-align:center;border:1px solid #fff">${suc.store_code || '🏪'}</div>` }) })
        .addTo(capa.current)
      pts.push([suc.sucursal_lat, suc.sucursal_lng])
    }
    if (yoPos?.lat) {
      L.marker([yoPos.lat, yoPos.lng], { zIndexOffset: 1000, icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15],
        html: '<div style="font-size:24px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))">🛵</div>' }) }).addTo(capa.current)
    }
    const linea = [...(yoPos?.lat ? [[yoPos.lat, yoPos.lng]] : suc ? [[suc.sucursal_lat, suc.sucursal_lng]] : [])]
    paradas.forEach((p, i) => {
      const toca = p.id === actualId || (!actualId && i === 0)
      const v = vuelto(p)
      const etiqueta = p.pagado_online ? 'Pagado' : v > 0 ? `$${v.toFixed(2)} vuelto` : `Cobrar $${Number(p.total).toFixed(2)}`
      L.marker([p.cliente_lat, p.cliente_lng], { zIndexOffset: toca ? 900 : 500, icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
        html: `<div style="width:26px;height:26px;border-radius:50%;background:${toca ? '#FFD900' : '#3a342e'};color:${toca ? '#1a1200' : '#eee'};font:800 13px/26px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)">${p.orden_entrega ?? i + 1}</div>` }) })
        .bindTooltip(`${String(p.cliente_nombre || '').split(' ')[0]} · ${etiqueta}`, { permanent: true, direction: 'bottom', offset: [0, 12] })
        .addTo(capa.current)
      linea.push([p.cliente_lat, p.cliente_lng])
      pts.push([p.cliente_lat, p.cliente_lng])
    })
    if (linea.length > 1) L.polyline(linea, { color: '#E63946', weight: 3, dashArray: '6,7', opacity: .85 }).addTo(capa.current)
    if (yoPos?.lat) pts.push([yoPos.lat, yoPos.lng])
    // Encuadrar solo cuando cambian las paradas, no en cada lectura de GPS
    if (pts.length && encuadrado.current !== clave) {
      encuadrado.current = clave
      try { m.fitBounds(L.latLngBounds(pts).pad(0.25)) } catch { /* noop */ }
    }
  }, [clave, actualId, yoPos?.lat, yoPos?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 14, padding: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>🗺️ Mapa de tu viaje</div>
      <div ref={el} style={{ height: 260, borderRadius: 10, overflow: 'hidden', background: '#222' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#aaa', marginTop: 6 }}>
        <span>🛵 vos · 🟡 te toca · ⚫ después</span><span>{paradas.length} paradas</span>
      </div>
    </div>
  )
}

// ── 📦 Mis pedidos ──────────────────────────────────────────────────
function Pedidos({ yo, pedidos, recargar, beacon, dispo }) {
  const [ocupado, setOcupado] = useState(null)
  const [cambiarPago, setCambiarPago] = useState(null)
  const [devolviendo, setDevolviendo] = useState(null)
  const [confirmando, setConfirmando] = useState(null)   // evita marcar Entregado por accidente
  const [msg, setMsg] = useState('')

  // ── Alarma «pedido listo» (7-nov-2026) ──
  // En el APK suena el servicio nativo (aunque la app esté cerrada); acá se
  // muestra la pantalla roja cuando la app está abierta, y en la PWA (iPhone)
  // además suena la campana mientras la pantalla esté abierta.
  const [alarma, setAlarma] = useState(null)
  const hayPorRetirar = pedidos.some(x => ['preparando', 'lista'].includes(x.estado))
  useEffect(() => {
    if (!hayPorRetirar) { setAlarma(null); return }
    let vivo = true
    const revisar = async () => {
      const { data } = await db.rpc('driver_alarma_estado', { p_empleado_id: yo.id })
      if (vivo) setAlarma(data?.sonar ? data : null)
    }
    revisar()
    const t = setInterval(revisar, 15000)
    return () => { vivo = false; clearInterval(t) }
  }, [yo.id, hayPorRetirar])
  useEffect(() => {
    if (!alarma || window.AndroidPrinter?.hasLocationNative?.()) return
    campana()
    const t = setInterval(campana, 10000)
    return () => clearInterval(t)
  }, [alarma])
  const retirarListos = async () => {
    setOcupado('alarma')
    try {
      const { data, error } = await db.rpc('driver_recoger_listos', { p_empleado_id: yo.id })
      if (error) throw error
      setAlarma(null)
      if (!beacon.activo) beacon.iniciar()
      setMsg(`🚀 Saliste con ${data?.recogidos || 0} pedido${data?.recogidos === 1 ? '' : 's'}. Tu ruta ya está ordenada.`)
      await recargar()
    } catch (e) { setMsg('❌ ' + (e.message || 'No se pudo')) }
    finally { setOcupado(null) }
  }

  const recoger = async (p) => {
    setOcupado(p.id)
    try {
      await db.rpc('driver_marcar_recogido', { p_empleado_id: yo.id, p_delivery_id: p.id })
      if (!beacon.activo) beacon.iniciar()   // por si olvidaron activar el GPS al inicio del turno
      setMsg(`🚀 ¡En camino!${beacon.activo ? '' : ' Encendimos tu GPS automáticamente.'}`)
      await recargar()
    } catch (e) { setMsg('❌ ' + (e.message || 'No se pudo')) }
    finally { setOcupado(null) }
  }

  const MOTIVOS = [
    'Se me descompuso la moto',
    'No encontré la dirección',
    'El cliente no contesta',
    'El cliente ya no lo quiere',
    'Otro',
  ]

  const devolver = async (p, motivo) => {
    setOcupado(p.id)
    try {
      const { error } = await db.rpc('driver_devolver_pedido', {
        p_empleado_id: yo.id, p_delivery_id: p.id, p_motivo: motivo, p_detalle: null,
      })
      if (error) throw error
      setMsg(`↩️ ${p.numero_orden} devuelto a la sucursal. La central lo va a reasignar.`)
      setDevolviendo(null)
      await recargar()
    } catch (e) { setMsg('❌ ' + (e.message || 'No se pudo')) }
    finally { setOcupado(null) }
  }

  // «Llegué» (9-nov-2026): la página de seguimiento del cliente se pone en
  // amarillo «¡Tu motorista está afuera!». Sirve aunque el teléfono que dejó
  // el cliente esté mal: el aviso le llega por el link.
  // Confirmación con GPS (9-nov-2026): si al tocar «Entregado» el motorista
  // está a más de 300 m del cliente, se le pide confirmar en rojo. Hubo
  // entregas marcadas por error con el pedido todavía en la moto.
  const [distEnt, setDistEnt] = useState(null)   // { id, m, cargando }
  const pedirConfirmacion = (p) => {
    setConfirmando(p.id)
    if (!p.cliente_lat) { setDistEnt(null); return }
    setDistEnt({ id: p.id, m: null, cargando: true })
    const medir = (lat, lng) => {
      const R = 6371000, rad = (x) => x * Math.PI / 180
      const dLat = rad(p.cliente_lat - lat), dLng = rad(p.cliente_lng - lng)
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(p.cliente_lat)) * Math.sin(dLng / 2) ** 2
      setDistEnt({ id: p.id, m: Math.round(2 * R * Math.asin(Math.sqrt(h))), cargando: false })
    }
    const u = beacon.ultima
    if (u?.lat && u.at && Date.now() - new Date(u.at).getTime() < 60000) { medir(u.lat, u.lng); return }
    if (!navigator.geolocation) { setDistEnt(null); return }
    navigator.geolocation.getCurrentPosition(
      (pos) => medir(pos.coords.latitude, pos.coords.longitude),
      () => setDistEnt(null),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 7000 })
  }

  const llegue = async (p) => {
    setOcupado('llegue-' + p.id)
    try {
      const { error } = await db.rpc('driver_llegue', { p_empleado_id: yo.id, p_delivery_id: p.id })
      if (error) throw error
      setMsg(`📍 Le avisamos a ${String(p.cliente_nombre || 'el cliente').split(' ')[0]} que estás afuera.`)
      await recargar()
    } catch (e) { setMsg('❌ ' + (e.message || 'No se pudo')) }
    finally { setOcupado(null) }
  }

  const entregar = async (p, metodo) => {
    setOcupado(p.id)
    try {
      const { data, error } = await db.rpc('driver_marcar_entregado', {
        p_empleado_id: yo.id, p_delivery_id: p.id, p_metodo_cobrado: metodo,
      })
      if (error) throw error
      setMsg(`✅ Entregado · ${data.distancia_km} km · bono ${fmt(data.bono)}`)
      setCambiarPago(null)
      await recargar()
    } catch (e) { setMsg('❌ ' + (e.message || 'No se pudo')) }
    finally { setOcupado(null) }
  }

  // Darse de alta no comparte ubicación: solo le dice a la central que está de
  // turno. El GPS arranca solo, al marcar que salió con un pedido.
  const Disponibilidad = () => (
    <div style={{ ...S.dispo, borderColor: dispo.disponible ? '#2f5f3f' : '#3a2a2a' }}>
      <div style={S.dispoFila}>
        <span style={{ fontSize: 26 }}>{dispo.almorzando ? '🍽️' : dispo.disponible ? '🟢' : '⚪'}</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: dispo.almorzando ? '#fbbf24' : dispo.disponible ? '#4ade80' : '#f0f0f0' }}>
            {dispo.almorzando ? 'Almorzando' : dispo.disponible ? 'Estás de turno' : 'No estás de turno'}
          </div>
          <div style={{ fontSize: 12, color: '#888', marginTop: 2, lineHeight: 1.4 }}>
            {dispo.almorzando
              ? 'Seguís disponible — la central puede asignarte para que salgas al terminar.'
              : dispo.disponible
              ? (dispo.info?.sucursal
                  ? `Marcaste entrada en ${dispo.info.sucursal}. La central te puede asignar pedidos.`
                  : 'La central te puede asignar pedidos.')
              : 'Tenés que estar en tu sucursal para marcarte de turno.'}
          </div>
        </div>
      </div>

      <button onClick={() => dispo.marcar(!dispo.disponible)} disabled={dispo.ocupado}
        style={{ ...S.dispoBtn,
                 background: dispo.disponible ? 'none' : '#16a34a',
                 border: dispo.disponible ? '1px solid #444' : 'none',
                 color: dispo.disponible ? '#aaa' : '#fff',
                 opacity: dispo.ocupado ? .6 : 1 }}>
        {dispo.ocupado ? '📍 Verificando dónde estás…' : dispo.disponible ? 'Terminé mi turno' : '🟢 Estoy de turno'}
      </button>

      {/* Almuerzo: seguís de turno; al volver o al salir con un pedido se cierra solo */}
      {dispo.disponible && (
        dispo.almorzando ? (
          <button onClick={dispo.finAlmuerzo} disabled={dispo.ocupado}
            style={{ ...S.dispoBtn, marginTop: 8, background: '#b45309', border: 'none', color: '#fff' }}>
            🍽️ Terminé de almorzar
          </button>
        ) : (
          <button onClick={dispo.almorzar} disabled={dispo.ocupado}
            style={{ ...S.dispoBtn, marginTop: 8, background: 'none', border: '1px solid #b45309', color: '#fbbf24' }}>
            🍽️ Salir a almorzar
          </button>
        )
      )}

      {dispo.error && <div style={S.dispoErr}>⚠️ {dispo.error}</div>}

      {dispo.disponible && dispo.info?.minutos_tarde > 0 && (
        <div style={S.tarde}>
          ⏰ Marcaste {dispo.info.minutos_tarde} min después de tu hora de entrada.
        </div>
      )}

      {/* Botón grande de GPS constante: se enciende al inicio del turno y
          se apaga al final. Mientras esté activo, comparte ubicación cada
          15s haya o no pedidos, aunque la pestaña esté atrás (con Wake Lock
          Android suele mantenerla viva 30-60 min sin problemas). */}
      {dispo.disponible && (
        <button
          onClick={() => beacon.activo ? beacon.detener() : beacon.iniciar(false)}
          style={{ ...S.dispoBtn, marginTop: 10,
                   background: beacon.activo ? '#16a34a' : 'none',
                   border: beacon.activo ? 'none' : '1px solid #16a34a',
                   color: beacon.activo ? '#fff' : '#4ade80',
                   fontSize: 15, padding: '15px 0' }}>
          {beacon.activo ? '🔴 Dejar de compartir mi GPS' : '🟢 Compartir mi GPS'}
        </button>
      )}
      {beacon.error && dispo.disponible && (
        <div style={S.dispoErr}>⚠️ {beacon.error}</div>
      )}
      {dispo.disponible && <SaludGps activo={beacon.activo} />}

      <div style={S.dispoPie}>
        {beacon.activo
          ? '📡 Compartiendo tu ubicación. Podés usar Waze/Maps normalmente — dejá esta pestaña abierta atrás y seguirá enviando GPS todo el turno.'
          : dispo.disponible
            ? 'Tocá "Compartir mi GPS" al inicio del turno. Se queda encendido hasta que lo apagues, aunque estés en otras apps.'
            : 'Usamos tu ubicación una sola vez, para confirmar que estás en la sucursal.'}
      </div>
    </div>
  )

  if (pedidos.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Disponibilidad />
        <div style={{ textAlign: 'center', paddingTop: 14 }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>☕</div>
          <div style={S.dim}>No tenés pedidos asignados.<br />Te avisamos cuando la central te asigne uno.</div>
        </div>
        {msg && <div style={{ ...S.ok, marginTop: 4 }}>{msg}</div>}
      </div>
    )
  }

  const listos = pedidos.filter(x => x.estado === 'lista').length
  const rodando = pedidos.filter(x => x.estado === 'en_camino').length
  const cocinando = pedidos.filter(x => !['lista', 'en_camino'].includes(x.estado)).length

  // Orden de entrega (7-nov-2026): lo decide el sistema y el motorista lo
  // respeta. Solo se puede entregar la parada que toca; las demás quedan
  // bloqueadas hasta entregar la anterior. Si hay un problema, la central
  // puede cambiar el orden.
  const enRuta = pedidos
    .filter(x => x.estado === 'en_camino' && x.orden_entrega != null)
    .sort((a, b) => a.orden_entrega - b.orden_entrega)
  const actual = enRuta[0] || null
  const totalRuta = actual?.orden_total || enRuta.length
  const entregadasRuta = actual ? actual.orden_entrega - 1 : 0
  const rutaMaps = enRuta.filter(x => x.cliente_lat).length > 1
    ? (() => {
        const pts = enRuta.filter(x => x.cliente_lat).map(x => `${x.cliente_lat},${x.cliente_lng}`)
        const destino = pts.pop()
        return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${destino}&waypoints=${encodeURIComponent(pts.join('|'))}`
      })()
    : null
  const ord = (n) => `${n}°`
  // Viaje (9-nov-2026): cobros visibles en todas las paradas, cambio total a
  // llevar y mapa con las paradas cuando son 2 o más.
  const esEfectivo = (p) => /efectivo/i.test(p.metodo_pago || 'efectivo')
  const vuelto = (p) => (!p.pagado_online && esEfectivo(p) && Number(p.paga_con) > Number(p.total))
    ? Number(p.paga_con) - Number(p.total) : 0
  // Si ya va en camino, el viaje es solo lo que lleva: lo asignado en la
  // sucursal mientras tanto es el PRÓXIMO viaje (9-nov-2026, caso Gustavo).
  // Ruta fija (22-nov-2026, Cesar): antes de salir, la ruta son TODOS los pedidos
  // asignados, listos o en cocina. Se sale solo cuando están todos (lo valida el
  // servidor en _driver_salir) y el orden 1°, 2°… ya no cambia al salir.
  const enCocina = enRuta.length === 0 ? pedidos.filter(x => !['lista', 'en_camino'].includes(x.estado)) : []
  const puedeSalir = enRuta.length === 0 && listos > 0 && enCocina.length === 0
  const viaje = pedidos
    .filter(x => enRuta.length > 0 ? x.estado === 'en_camino' : x.estado !== 'en_camino')
    .sort((a, b) => (a.orden_entrega ?? 99) - (b.orden_entrega ?? 99))
  const cambioTotal = viaje.reduce((s, p) => s + vuelto(p), 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {alarma && (
        <div style={S.alarma}>
          <div style={S.alarmaIc}>!</div>
          <div style={{ fontSize: 26, fontWeight: 900 }}>
            {alarma.listos > 1 ? '¡Pedidos listos!' : '¡Pedido listo!'}
          </div>
          <div style={{ fontSize: 15, marginTop: 8, opacity: .92, lineHeight: 1.5 }}>
            {alarma.sucursal} · {alarma.listos} {alarma.listos === 1 ? 'pedido' : 'pedidos'}<br />
            {/* Nombre de cada bolsa a retirar (la alarma solo trae id y número;
                el nombre y el orden salen de los pedidos que ya tiene la app). */}
            {(alarma.pedidos || []).filter(a => a.estado === 'lista').map(a => {
              const p = pedidos.find(x => x.id === a.id) || a
              return (
                <span key={a.id || a.numero_orden} style={{ display: 'block', fontWeight: 800 }}>
                  {p.orden_entrega != null ? `${p.orden_entrega}° · ` : ''}{p.cliente_nombre || 'Cliente'} · {a.numero_orden}
                </span>
              )
            })}
            {alarma.min_espera > 0 ? `Esperando hace ${alarma.min_espera} min` : 'Recién salido de cocina'}
          </div>
          <button disabled={ocupado === 'alarma'} onClick={retirarListos} style={S.alarmaBtn}>
            {ocupado === 'alarma' ? 'Marcando…' : alarma.listos > 1 ? 'Ya los retiré · salgo' : 'Ya lo retiré · salgo'}
          </button>
          <div style={{ fontSize: 12, opacity: .75, marginTop: 10 }}>Al tocarlo se marcan en camino y se arma tu ruta 1°, 2°.</div>
        </div>
      )}
      <Disponibilidad />
      {msg && <div style={S.banner}>{msg}</div>}

      {pedidos.length > 1 && (
        <div style={S.resumen}>
          <div style={S.resumenT}>
            Tenés {pedidos.length} pedidos
          </div>
          <div style={S.resumenS}>
            {[rodando && `${rodando} en ruta`, listos && `${listos} por recoger`,
              cocinando && `${cocinando} todavía en cocina`].filter(Boolean).join(' · ')}
          </div>
          {enRuta.length === 0 && enCocina.length > 0 && listos > 0 && (
            <div style={{ fontSize: 12.5, color: '#fde68a', background: '#3b2a10', border: '1px solid #7a5a1c',
                          borderRadius: 8, padding: '7px 9px', marginTop: 8, lineHeight: 1.4 }}>
              ⏳ <b>Esperá:</b> tu ruta tiene {pedidos.length} pedidos y falta{enCocina.length > 1 ? 'n' : ''}{' '}
              <b>{enCocina.map(x => x.cliente_nombre || x.numero_orden).join(', ')}</b> (en cocina). Salís con todos cuando estén listos.
            </div>
          )}
          {enRuta.length === 0 && pedidos.length > 1 && listos > 0 && (
            <button disabled={!puedeSalir || ocupado === 'alarma'} onClick={retirarListos}
                    style={{ ...S.resumenBtn, ...(puedeSalir ? {} : { opacity: .45, cursor: 'not-allowed' }) }}>
              {ocupado === 'alarma' ? 'Marcando…'
                : puedeSalir ? `📦 Salgo con los ${pedidos.length}`
                : `📦 Salgo con los ${pedidos.length} · esperando ${enCocina.length}`}
            </button>
          )}
        </div>
      )}
      {enRuta.length > 0 && (
        <div style={S.rutaHead}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800 }}>🛵 Tu ruta · {totalRuta} {totalRuta === 1 ? 'entrega' : 'entregas'}</div>
            <div style={{ fontSize: 11.5, color: '#bdb3a8', marginTop: 2 }}>
              El orden lo pone el sistema. Entregá en este orden.
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            {entregadasRuta > 0 && <div style={{ fontSize: 12, color: '#4ade80', fontWeight: 700 }}>{entregadasRuta} de {totalRuta} ✓</div>}
            {cambioTotal > 0 && (
              <div style={{ fontSize: 11, color: '#bdb3a8', marginTop: 2 }}>
                Llevá en cambio<br /><b style={{ color: '#fde68a', fontSize: 14 }}>{fmt(cambioTotal)}</b>
              </div>
            )}
          </div>
        </div>
      )}
      {enRuta.length === 0 && cambioTotal > 0 && (
        <div style={{ ...S.rutaHead, justifyContent: 'center', color: '#fde68a', fontSize: 13 }}>
          💵 Antes de salir, llevá <b style={{ margin: '0 4px' }}>{fmt(cambioTotal)}</b> en cambio para tus pedidos
        </div>
      )}
      {pedidos.map(p => {
        const bloqueado = p.estado === 'en_camino' && actual && p.orden_entrega != null && p.id !== actual.id
        const esActual = actual && p.id === actual.id
        if (bloqueado) {
          const previo = enRuta[enRuta.findIndex(x => x.id === p.id) - 1]
          return (
            <div key={p.id} style={S.bloqueado}>
              <span style={S.bloqNum}>{ord(p.orden_entrega)}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* 14-nov-2026 (Cesar): el nombre se ve aunque la parada esté
                    bloqueada — al retirar en la sucursal las bolsas van rotuladas
                    con el nombre del cliente y el motorista tiene que saber cuáles
                    llevar. Solo se bloquea el botón de entregar, no la info. */}
                <div style={{ fontSize: 15, fontWeight: 800, color: '#f3ece4', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.cliente_nombre || 'Cliente'}
                </div>
                <div style={{ fontSize: 12.5, color: '#bdb3a8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                  {p.cliente_direccion || p.numero_orden}
                </div>
                <div style={{ fontSize: 11.5, color: '#8b807a', marginTop: 2 }}>
                  🔒 {p.numero_orden} · se habilita cuando entregués el {ord(previo?.orden_entrega ?? p.orden_entrega - 1)}
                </div>
                <CobroLinea p={p} />
              </div>
            </div>
          )
        }
        return (
        <div key={p.id} style={esActual ? S.pedidoActual : S.pedidoCard}>
          {esActual && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <span style={{ fontSize: 34, fontWeight: 900, lineHeight: 1, color: '#FFD900' }}>{ord(p.orden_entrega)}</span>
              <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: .5, color: '#FFD900' }}>AHORA · VAS A ENTREGAR ESTE</span>
            </div>
          )}
          {enRuta.length > 0 && ['lista', 'preparando'].includes(p.estado) && (
            <div style={{ fontSize: 12, fontWeight: 800, color: '#7cc8f5', background: '#0f2b3d', border: '1px solid #1e4a66',
                          borderRadius: 8, padding: '6px 9px', marginBottom: 8 }}>
              🔜 Próximo viaje — recogelo cuando regreses a la sucursal
            </div>
          )}
          {enRuta.length === 0 && p.estado !== 'en_camino' && p.orden_entrega != null && pedidos.length > 1 && (
            <div style={{ fontSize: 11.5, fontWeight: 800, color: '#FFD900', marginBottom: 6 }}>
              Va {ord(p.orden_entrega)} en tu ruta
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 800 }}>{p.numero_orden}</span>
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                           color: p.estado === 'en_camino' ? '#f97316'
                                : p.estado === 'lista' ? '#4ade80' : '#8b807a' }}>
              {p.estado === 'en_camino' ? '🚀 En camino'
                : p.estado === 'lista' ? '📦 Listo para recoger'
                : '⏳ Todavía en cocina'}
            </span>
          </div>
          <div style={{ fontSize: 15, marginTop: 6 }}>{p.cliente_nombre}</div>
          <div style={{ fontSize: 13, color: '#aaa', marginTop: 2 }}>{p.cliente_direccion}</div>
          <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>
            🏪 {p.sucursal} · {fmt(p.total)} · {p.metodo_pago}
            {p.pagado_online && <b style={{ color: '#4ade80' }}> · PAGADO</b>}
          </div>
          {/efectivo/i.test(p.metodo_pago || '') && p.paga_con > 0 && (
            <div style={{ fontSize: 13, color: '#fbbf24', fontWeight: 700, marginTop: 4 }}>
              💵 Paga con {fmt(p.paga_con)} → llevá cambio <b>{fmt(Math.max(0, p.paga_con - p.total))}</b>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            {waHref(p.cliente_telefono) && (
              <a href={waHref(p.cliente_telefono)} target="_blank" rel="noopener"
                 style={{ ...S.btnSm('#25D366'), textDecoration: 'none', color: '#04220f' }}>💬 WhatsApp</a>
            )}
            <a href={`tel:${p.cliente_telefono}`} style={{ ...S.btnSm('#333'), textDecoration: 'none' }}
               title="Llamada normal">📞</a>
            {/* Muchos clientes no dan permiso de ubicación y solo escriben la
                dirección. Antes ahí no salía ningún botón; ahora se busca por
                texto, que es lo que haría el motorista a mano. */}
            {(p.cliente_lat || p.cliente_direccion) && (
              <a href={p.cliente_lat
                    ? `https://waze.com/ul?ll=${p.cliente_lat},${p.cliente_lng}&navigate=yes`
                    : `https://waze.com/ul?q=${encodeURIComponent(
                        String(p.cliente_direccion).replace(/^\[[^\]]*\]\s*/, '') + ', El Salvador')}&navigate=yes`}
                 target="_blank" rel="noopener" style={{ ...S.btnSm('#33ccff'), textDecoration: 'none', color: '#04212b' }}>
                {p.cliente_lat ? '🧭 Waze' : '🧭 Waze (buscar)'}
              </a>
            )}
            {p.cliente_lat && (
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${p.cliente_lat},${p.cliente_lng}`}
                 target="_blank" rel="noopener" style={{ ...S.btnSm('#2563eb'), textDecoration: 'none' }}>
                🗺️ Maps
              </a>
            )}
            {!p.cliente_lat && (
              <span style={S.sinGps}>Sin ubicación exacta — confirmá por teléfono</span>
            )}
          </div>

          {p.estado !== 'lista' && p.estado !== 'en_camino' ? (
            <div style={S.esperando}>
              Este ya es tuyo. Te avisamos apenas cocina lo termine.
            </div>
          ) : p.estado === 'lista' ? (
            enRuta.length === 0 && enCocina.length > 0 ? (
              <div style={S.esperando}>
                ✅ Listo. Esperá a que salga{enCocina.length > 1 ? 'n' : ''} de cocina {enCocina.map(x => x.cliente_nombre || x.numero_orden).join(', ')} y salís con todos.
              </div>
            ) : (
              <button disabled={ocupado === p.id} onClick={() => recoger(p)} style={{ ...S.accion('#E63946'), marginTop: 10 }}>
                {ocupado === p.id ? '…' : enRuta.length === 0 && pedidos.length > 1 ? `📦 Ya los recogí — salgo con los ${pedidos.length}` : '📦 Ya lo recogí — salgo'}
              </button>
            )
          ) : (
            <div style={{ marginTop: 10 }}>
              {/* El método ya viene definido desde el pedido (y confirmado por
                  la central). El motorista solo entrega; corregirlo es la
                  excepción, no el paso obligatorio. */}
              {devolviendo === p.id ? (
                <>
                  <div style={{ fontSize: 12.5, color: '#f0f0f0', marginBottom: 3, fontWeight: 700 }}>
                    ¿Qué pasó?
                  </div>
                  <div style={{ fontSize: 11.5, color: '#8b807a', marginBottom: 9, lineHeight: 1.45 }}>
                    El pedido vuelve a la sucursal y la central se lo pasa a otro.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {MOTIVOS.map(m => (
                      <button key={m} disabled={ocupado === p.id} onClick={() => devolver(p, m)}
                              style={S.motivo}>{ocupado === p.id ? '…' : m}</button>
                    ))}
                  </div>
                  <button onClick={() => setDevolviendo(null)} style={S.linkChico}>Cancelar</button>
                </>
              ) : cambiarPago === p.id ? (
                <>
                  <div style={{ fontSize: 12, color: '#888', marginBottom: 6 }}>¿Con qué te pagó realmente?</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {[['efectivo','💵 Efectivo'],['tarjeta','💳 Tarjeta'],['transferencia','🏦 Transfer.']].map(([m, et]) => (
                      <button key={m} disabled={ocupado === p.id} onClick={() => entregar(p, m)} style={S.accion('#16a34a', true)}>
                        {ocupado === p.id ? '…' : et}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => setCambiarPago(null)} style={S.linkChico}>Cancelar</button>
                </>
              ) : confirmando === p.id ? (
                <>
                  {(() => {
                    const d = distEnt?.id === p.id ? distEnt : null
                    const lejos = d && d.m != null && d.m > 300
                    const dist = d?.m != null ? (d.m >= 1000 ? `${(d.m / 1000).toFixed(1)} km` : `${d.m} m`) : ''
                    return lejos ? (
                      <div style={{ background: '#3b1416', border: '2px solid #ef4444', borderRadius: 10, padding: '10px 11px', marginBottom: 9 }}>
                        <div style={{ fontSize: 14, fontWeight: 900, color: '#fecaca' }}>⚠️ Estás a {dist} de la dirección del cliente</div>
                        <div style={{ fontSize: 12.5, color: '#fecaca', marginTop: 4, lineHeight: 1.4 }}>
                          ¿Seguro que ya le entregaste <b>{p.numero_orden}</b> a {String(p.cliente_nombre || 'el cliente').split(' ')[0]}? Si todavía lo llevás, tocá «No, todavía no».
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 13, color: '#fbbf24', fontWeight: 700, marginBottom: 8 }}>
                        ¿Confirmás la entrega de {p.numero_orden}?
                        {d?.cargando && <span style={{ display: 'block', fontSize: 11.5, color: '#8b807a', fontWeight: 400, marginTop: 3 }}>📍 Revisando tu ubicación…</span>}
                        {d?.m != null && <span style={{ display: 'block', fontSize: 11.5, color: '#4ade80', fontWeight: 400, marginTop: 3 }}>📍 Estás en la dirección del cliente ({dist})</span>}
                      </div>
                    )
                  })()}
                  <button disabled={ocupado === p.id}
                          onClick={() => { setConfirmando(null); setDistEnt(null); entregar(p, p.metodo_pago || 'efectivo') }}
                          style={S.accion(distEnt?.id === p.id && distEnt.m > 300 ? '#b91c1c' : '#16a34a')}>
                    {ocupado === p.id ? '…' : distEnt?.id === p.id && distEnt.m > 300 ? 'Sí, ya se lo entregué' : '✅ Sí, entregado'}
                  </button>
                  <button onClick={() => { setConfirmando(null); setDistEnt(null) }} style={S.linkChico}>
                    {distEnt?.id === p.id && distEnt.m > 300 ? 'No, todavía no' : 'No, volver'}
                  </button>
                </>
              ) : (
                <>
                  {/* Pagado online: acá no se cobra nada. Decir "cobrar $X en
                      tarjeta" hacía que el motorista le pidiera plata a quien ya
                      había pagado. Se mira `cobrado`, no `metodo_pago`: quien
                      eligió tarjeta en el menú y después abandonó el cobro queda
                      etiquetado 'tarjeta' pero debiendo. */}
                  {p.pagado_online ? (
                    <div style={{ fontSize: 12.5, color: '#4ade80', fontWeight: 700, marginBottom: 8 }}>
                      💳 Ya pagado — <b>no cobrés nada</b>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12.5, color: '#aaa', marginBottom: 8 }}>
                      Cobrar <b style={{ color: '#f0f0f0' }}>{fmt(p.total)}</b> en <b style={{ color: '#f0f0f0' }}>{p.metodo_pago || 'efectivo'}</b>
                    </div>
                  )}
                  {p.llego_at ? (
                    <div style={{ fontSize: 12.5, color: '#fbbf24', fontWeight: 700, marginBottom: 8 }}>
                      📍 Le avisamos al cliente que llegaste ({new Date(p.llego_at).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' })})
                    </div>
                  ) : (
                    <button disabled={ocupado === 'llegue-' + p.id} onClick={() => llegue(p)}
                            style={{ ...S.accion('#b45309'), marginBottom: 8 }}>
                      {ocupado === 'llegue-' + p.id ? '…' : '📍 Llegué — avisar al cliente'}
                    </button>
                  )}
                  <button disabled={ocupado === p.id} onClick={() => pedirConfirmacion(p)}
                          style={S.accion('#16a34a')}>
                    {ocupado === p.id ? '…' : '✅ Entregado'}
                  </button>
                  <button onClick={() => setCambiarPago(p.id)} style={S.linkChico}>Me pagó de otra forma</button>
                  <button onClick={() => setDevolviendo(p.id)} style={S.linkChico}>↩️ No lo pude entregar</button>
                </>
              )}
            </div>
          )}
        </div>
        )
      })}
      {viaje.filter(x => x.cliente_lat).length >= 2 && (
        <MapaViaje paradas={viaje.filter(x => x.cliente_lat)} actualId={actual?.id} yo={beacon.ultima} vuelto={vuelto} />
      )}
      {rutaMaps && (
        <a href={rutaMaps} target="_blank" rel="noopener" style={S.rutaMaps}>
          🗺️ Ver ruta completa en orden (Google Maps)
        </a>
      )}
      <div style={{ fontSize: 11, color: '#555', textAlign: 'center', marginTop: 4 }}>
        Al entregar se registra tu viaje y suma a tu bono. Después liquidás en caja.
      </div>
    </div>
  )
}

// ── 💵 Cobros ───────────────────────────────────────────────────────
// Conciliación de dinero: lo mismo que ve la caja por cada entrega (cliente,
// monto, método) y su estado. Se marca ✅ Pagado solo cuando la cajera cierra
// la orden en caja, así el motorista sabe cuáles todavía debe cuadrar.
function CobroCard({ o }) {
  return (
    <div style={{ ...S.rowCard, alignItems: 'flex-start', gap: 10,
                  borderLeft: `3px solid ${o.cobrado ? '#4ade80' : '#fbbf24'}` }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{o.cliente_nombre || 'Cliente'}</div>
        <div style={{ fontSize: 12, color: '#aaa', marginTop: 1 }}>
          {o.numero_orden} · {o.metodo_pago || '—'}{o.store_code ? ` · ${o.store_code}` : ''}
        </div>
        <div style={{ fontSize: 11, color: '#666', marginTop: 1 }}>
          Entregado {o.entregado_at}{o.cobrado && o.cobrado_at ? ` · cerrado ${o.cobrado_at}` : ''}
        </div>
      </div>
      <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        <div style={{ fontWeight: 800, fontSize: 15 }}>{fmt(o.total)}</div>
        <div style={{ fontSize: 11, fontWeight: 800, color: o.cobrado ? '#4ade80' : '#fbbf24' }}>
          {o.cobrado ? '✅ Pagado' : '⏳ Pendiente'}
        </div>
      </div>
    </div>
  )
}

function Cobros({ cobros }) {
  const pendientes = cobros.filter(o => !o.cobrado)
  const pagadas    = cobros.filter(o => o.cobrado)
  const efectivoPend = pendientes
    .filter(o => /efectivo/i.test(o.metodo_pago || ''))
    .reduce((s, o) => s + Number(o.total || 0), 0)

  if (cobros.length === 0) {
    return <div style={{ ...S.dim, textAlign: 'center', paddingTop: 30 }}>
      No tenés entregas para cuadrar. Acá aparecen tus entregas del día y las que falten cerrar en caja.
    </div>
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Resumen: lo que falta cuadrar */}
      <div style={{ background: pendientes.length ? '#2a2410' : '#122a19',
                    border: `1px solid ${pendientes.length ? '#fbbf24' : '#4ade80'}`,
                    borderRadius: 12, padding: 12 }}>
        {pendientes.length ? (
          <>
            <div style={{ fontSize: 13, color: '#fbbf24', fontWeight: 800 }}>
              ⏳ {pendientes.length} entrega(s) sin cerrar en caja
            </div>
            <div style={{ fontSize: 12, color: '#ccc', marginTop: 3 }}>
              Efectivo por entregar: <b style={{ color: '#fff' }}>{fmt(efectivoPend)}</b>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 13, color: '#4ade80', fontWeight: 800 }}>✅ Todo cuadrado</div>
        )}
      </div>

      {pendientes.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>Pendientes de cerrar en caja</div>
          {pendientes.map(o => <CobroCard key={o.id} o={o} />)}
        </>
      )}

      {pagadas.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: '#888', marginTop: 8 }}>Pagadas hoy</div>
          {pagadas.map(o => <CobroCard key={o.id} o={o} />)}
        </>
      )}

      <div style={{ fontSize: 11, color: '#555', textAlign: 'center', marginTop: 6 }}>
        Cada entrega pasa a ✅ Pagado cuando la cajera cierra la orden en caja.
      </div>
    </div>
  )
}

// ── 🧾 Historial ────────────────────────────────────────────────────
// Token de sesión del motorista (lo guarda el login; respaldo en storage/cookie)
function tokenSesion(yo) {
  try { return yo?.session_token || localStorage.getItem(TOKEN_KEY) || getCookie(COOKIE_NAME) } catch { return yo?.session_token || getCookie(COOKIE_NAME) }
}

// Se puede reportar un viaje hasta 3 días después (lo valida también el servidor)
const reportable = (fecha) => fecha >= new Date(Date.now() - 6 * 3600e3 - 3 * 86400e3).toISOString().slice(0, 10)

function Historial({ yo, onReportar }) {
  const [viajes, setViajes] = useState(null)
  const [ruta, setRuta] = useState(null)   // viaje cuya ruta se está mostrando
  useEffect(() => { db.rpc('mis_viajes_driver', { p_empleado_id: yo.id }).then(({ data }) => setViajes(data || [])) }, [yo])
  if (viajes === null) return <div style={S.dim}>Cargando…</div>
  if (viajes.length === 0) return <div style={{ ...S.dim, textAlign: 'center', paddingTop: 30 }}>Todavía no tenés viajes este mes.</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12, color: '#888' }}>Este mes · {viajes.length} viaje(s)</div>
      {viajes.map(v => (
        <div key={v.id} style={S.rowCard}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {v.tipo === 'mandado' ? '📦 Mandado' : `🚗 Entrega${v.distancia_km ? ` · ${Number(v.distancia_km).toFixed(1)} km` : ''}`}
              {v.fuera_horario && <span style={{ color: '#f97316', fontSize: 11, marginLeft: 6 }}>fuera de horario</span>}
            </div>
            <div style={{ fontSize: 12, color: '#888' }}>{v.fecha}{v.descripcion ? ` · ${v.descripcion}` : ''}</div>
            {v.cliente && <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>👤 {v.cliente}{v.orden ? ` · ${v.orden}` : ''}</div>}
            {v.direccion && <div style={{ fontSize: 11.5, color: '#777', marginTop: 1 }}>📍 {String(v.direccion).replace(/^\[[^\]]*\]\s*/, '')}</div>}
            {(v.asignado || v.entregado) && (
              <div style={{ fontSize: 11, color: '#666', marginTop: 1 }}>
                🕐 {v.asignado ? `asignado ${v.asignado}` : ''}{v.asignado && v.entregado ? ' → ' : ''}{v.entregado ? `entregado ${v.entregado}` : ''}
              </div>
            )}
            {v.lat && (
              <div style={{ display: 'flex', gap: 12, marginTop: 4, alignItems: 'center' }}>
                <a href={`https://waze.com/ul?ll=${v.lat},${v.lng}&navigate=yes`} target="_blank" rel="noopener"
                   style={{ fontSize: 11, color: '#33ccff', textDecoration: 'none' }}>🧭 Waze</a>
                <button onClick={() => setRuta(v)}
                   style={{ fontSize: 11, color: '#a78bfa', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>🗺️ Ver ruta</button>
              </div>
            )}
            {v.tipo === 'entrega' && reportable(v.fecha) && (
              <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
                <button onClick={() => onReportar(v, 'km')}
                   style={{ fontSize: 11, color: '#fbbf24', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>📏 Km mal</button>
                {!v.fuera_horario && <button onClick={() => onReportar(v, 'fuera_horario')}
                   style={{ fontSize: 11, color: '#fbbf24', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>🌙 Fue fuera de horario</button>}
              </div>
            )}
          </div>
          <div style={{ fontWeight: 800, color: '#4ade80' }}>{fmt(v.tarifa)}</div>
        </div>
      ))}
      {ruta && <RutaModal yo={yo} viaje={ruta} onClose={() => setRuta(null)} />}
    </div>
  )
}

// ── 🗺️ Ruta real de un viaje ────────────────────────────────────────
// Mapa Leaflet + OpenStreetMap (sin API key). Dibuja el origen (sucursal),
// el destino (cliente) y el rastro GPS grabado durante la entrega. Si el
// viaje es anterior a que se activara la grabación, no hay rastro: se
// muestra una línea recta punteada origen→destino y se avisa.
function RutaModal({ yo, viaje, onClose }) {
  const mapEl = useRef(null); const mapRef = useRef(null)
  const [estado, setEstado] = useState('cargando') // cargando | ok | sin_rastro | error
  const [meta, setMeta] = useState(null)

  useEffect(() => {
    let cancel = false
    db.rpc('viaje_ruta_driver', { p_empleado_id: yo.id, p_viaje_id: viaje.id }).then(({ data, error }) => {
      if (cancel) return
      if (error || !data) { setEstado('error'); return }
      setMeta(data)
      const org = data.origen, dst = data.destino, pts = data.puntos || []
      if (!mapEl.current) return
      const map = L.map(mapEl.current, { zoomControl: true, attributionControl: false })
      mapRef.current = map
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map)
      const bounds = []
      if (org?.lat != null) {
        L.circleMarker([org.lat, org.lng], { radius: 8, color: '#4ade80', fillColor: '#4ade80', fillOpacity: 1, weight: 2 })
          .addTo(map).bindTooltip('🏪 ' + (org.nombre || 'Sucursal'))
        bounds.push([org.lat, org.lng])
      }
      if (dst?.lat != null) {
        L.circleMarker([dst.lat, dst.lng], { radius: 8, color: '#e63946', fillColor: '#e63946', fillOpacity: 1, weight: 2 })
          .addTo(map).bindTooltip('📍 ' + (dst.direccion || 'Cliente'))
        bounds.push([dst.lat, dst.lng])
      }
      if (pts.length >= 2) {
        const ll = pts.map(p => [p.lat, p.lng])
        L.polyline(ll, { color: '#33ccff', weight: 4, opacity: 0.9 }).addTo(map)
        ll.forEach(x => bounds.push(x))
        setEstado('ok')
      } else {
        if (org?.lat != null && dst?.lat != null) {
          L.polyline([[org.lat, org.lng], [dst.lat, dst.lng]], { color: '#888', weight: 3, dashArray: '6 8' }).addTo(map)
        }
        setEstado('sin_rastro')
      }
      if (bounds.length) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 })
      else map.setView([13.7, -89.2], 12)
      setTimeout(() => map.invalidateSize(), 120)
    })
    return () => { cancel = true; if (mapRef.current) { mapRef.current.remove(); mapRef.current = null } }
  }, [yo, viaje])

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.7)', zIndex: 1000,
            display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#161616', width: '100%', maxWidth: 520,
            borderRadius: '18px 18px 0 0', overflow: 'hidden', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid #2a2a2a' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>🗺️ Ruta del viaje</div>
            <div style={{ fontSize: 11.5, color: '#888' }}>
              {viaje.fecha}{meta?.orden ? ` · ${meta.orden}` : ''}
              {meta?.recogido ? ` · salió ${meta.recogido}` : ''}{meta?.entregado ? ` → entregó ${meta.entregado}` : ''}
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: '1px solid #333', color: '#aaa', borderRadius: 8, padding: '4px 10px', cursor: 'pointer' }}>✕</button>
        </div>
        <div ref={mapEl} style={{ height: '58vh', width: '100%', background: '#222' }} />
        <div style={{ padding: '10px 16px', fontSize: 11.5, color: '#888', borderTop: '1px solid #2a2a2a' }}>
          {estado === 'cargando' && 'Cargando ruta…'}
          {estado === 'error' && '❌ No se pudo cargar la ruta.'}
          {estado === 'ok' && <span>🟢 Sucursal · 🔵 recorrido real ({(meta?.puntos || []).length} puntos) · 🔴 cliente{meta?.distancia_km ? ` · ${Number(meta.distancia_km).toFixed(1)} km` : ''}</span>}
          {estado === 'sin_rastro' && '⚠️ Sin rastro GPS de este viaje (anterior a la grabación de rutas). La línea punteada es solo referencia sucursal→cliente.'}
        </div>
      </div>
    </div>
  )
}

// ── 📊 Métricas ─────────────────────────────────────────────────────
function Metricas({ yo }) {
  const [m, setM] = useState(null)
  useEffect(() => { db.rpc('mis_metricas_driver', { p_empleado_id: yo.id }).then(({ data }) => setM(data || null)) }, [yo])
  if (!m) return <div style={S.dim}>Cargando…</div>
  return (
    <div>
      <div style={{ fontSize: 13, color: '#888', marginBottom: 12 }}>{fmtMes(m.mes)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Kpi label="Viajes" val={m.viajes} color="#60a5fa" />
        <Kpi label="Kilómetros" val={`${m.km_total} km`} color="#a78bfa" />
        <Kpi label="Bono generado" val={fmt(m.bono_total)} color="#4ade80" big />
        <Kpi label="Mandados" val={m.mandados} color="#fbbf24" />
      </div>
      {/* Desglose del bono por tipo de viaje — para que el driver corrobore de dónde sale */}
      <div style={{ fontSize: 12, color: '#888', margin: '18px 0 8px', fontWeight: 700 }}>De dónde sale tu bono</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(m.desglose || []).map(d => {
          const emoji = { normal: '🛵', larga: '🛣️', triple: '🚀', fuera: '🌙', mandado: '📦' }[d.key] || '•'
          const activo = d.cantidad > 0
          return (
            <div key={d.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: '10px 14px',
                    opacity: activo ? 1 : 0.5 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700 }}>{emoji} {d.label}</div>
                <div style={{ fontSize: 11, color: '#888', marginTop: 1 }}>{d.cantidad} × {fmt(d.tarifa)}</div>
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#4ade80' }}>{fmt(d.bono)}</div>
            </div>
          )
        })}
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 14px', borderTop: '1px solid #2a2a2a', marginTop: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 800 }}>TOTAL</span>
          <span style={{ fontSize: 18, fontWeight: 800, color: '#4ade80' }}>{fmt(m.bono_total)}</span>
        </div>
      </div>
      <div style={{ fontSize: 11, color: '#666', marginTop: 8 }}>
        Dobles = de {m.umbral_km} a {m.umbral_triple_km ?? 21} km · Triples = más de {m.umbral_triple_km ?? 21} km (por calle). El bono se confirma al cierre del mes por administración.
      </div>
    </div>
  )
}
function Kpi({ label, val, color, big }) {
  return (
    <div style={{ background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: 14, borderLeft: `3px solid ${color}`, gridColumn: big ? '1 / -1' : 'auto' }}>
      <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
      <div style={{ fontSize: big ? 28 : 22, fontWeight: 800, marginTop: 4, color }}>{val}</div>
    </div>
  )
}

const S = {
  page: { minHeight: '100vh', background: '#111', color: '#f0f0f0', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'system-ui, -apple-system, sans-serif' },
  appPage: { minHeight: '100vh', background: '#111', color: '#f0f0f0', display: 'flex', flexDirection: 'column', fontFamily: 'system-ui, -apple-system, sans-serif' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', borderBottom: '1px solid #2a2a2a' },
  main: { flex: 1, padding: 16, overflowY: 'auto', paddingBottom: 80 },
  nav: { position: 'fixed', bottom: 0, left: 0, right: 0, display: 'flex', background: '#161616', borderTop: '1px solid #2a2a2a' },
  navBtn: { flex: 1, background: 'none', border: 'none', padding: '10px 0 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer' },
  badge: { position: 'absolute', top: -4, right: -10, background: '#E63946', color: '#fff', fontSize: 10, fontWeight: 800, borderRadius: 999, padding: '1px 5px' },
  card: { background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 18, padding: '28px 22px', width: '100%', maxWidth: 380, textAlign: 'center' },
  pedidoCard: { background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 14, padding: 16 },
  // Alarma «pedido listo»
  alarma: { position: 'fixed', inset: 0, zIndex: 9999, background: '#7f1d1d', color: '#fff', display: 'flex',
            flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 24 },
  alarmaIc: { width: 84, height: 84, borderRadius: '50%', background: '#fff', color: '#7f1d1d', fontSize: 44,
              fontWeight: 900, lineHeight: '84px', marginBottom: 14 },
  alarmaBtn: { marginTop: 22, width: '100%', maxWidth: 360, background: '#16a34a', color: '#fff', border: 0,
               borderRadius: 16, padding: '17px 0', fontSize: 18, fontWeight: 900, cursor: 'pointer' },
  // Orden de entrega
  pedidoActual: { background: '#1f1b0c', border: '2px solid #FFD900', borderRadius: 14, padding: 16 },
  bloqueado: { display: 'flex', alignItems: 'center', gap: 11, background: '#161412', border: '1px dashed #3a342e',
               borderRadius: 12, padding: '11px 13px', opacity: .8 },
  bloqNum: { width: 38, height: 38, borderRadius: '50%', border: '2px solid #555', color: '#aaa', fontWeight: 900,
             fontSize: 15, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  rutaHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
              background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: '10px 13px' },
  rutaMaps: { display: 'block', textAlign: 'center', border: '1px solid #3a342e', color: '#cfc6bc', borderRadius: 12,
              padding: '11px 0', fontSize: 13, fontWeight: 700, textDecoration: 'none' },
  logo: { fontSize: 54, marginBottom: 6 },
  h1: { fontSize: 22, fontWeight: 800, margin: '0 0 6px', color: '#E63946' },
  sub: { fontSize: 14, color: '#aaa', margin: '0 0 16px' },
  // Entrada por PIN: teclado grande, pensado para usarse con una mano en la moto
  puntos: { display: 'flex', gap: 10, justifyContent: 'center', margin: '18px 0 6px' },
  punto: { width: 13, height: 13, borderRadius: '50%', border: '1.5px solid #444', display: 'inline-block' },
  puntoLleno: { background: '#e63946', borderColor: '#e63946' },
  errPin: { color: '#f87171', fontSize: 13, textAlign: 'center', margin: '6px 0' },
  teclado: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, margin: '14px 0' },
  tecla: { padding: '16px 0', borderRadius: 14, border: '1px solid #333', background: '#1e1e1e',
           color: '#f0f0f0', fontSize: 22, fontWeight: 600, cursor: 'pointer' },
  sinGps: { fontSize: 11.5, color: '#fbbf24', alignSelf: 'center' },
  motivo: { width: '100%', padding: '11px 12px', borderRadius: 10, textAlign: 'left',
            border: '1px solid #3a3230', background: '#1e1a19', color: '#e8e2df',
            fontSize: 13.5, fontWeight: 600, cursor: 'pointer' },
  resumenS: { fontSize: 12.5, color: '#a99f99', marginTop: 3 },
  esperando: { marginTop: 10, padding: '11px 12px', borderRadius: 10, background: '#1e1a19',
               border: '1px dashed #3a3230', color: '#8b807a', fontSize: 12.5,
               textAlign: 'center', lineHeight: 1.45 },
  resumen: { background: '#1c1512', border: '1px solid #3a2a22', borderRadius: 14, padding: '13px 14px' },
  resumenT: { fontSize: 14, fontWeight: 700, color: '#fbbf24' },
  resumenBtn: { width: '100%', marginTop: 10, padding: '12px 0', borderRadius: 12, border: 'none',
                background: '#E63946', color: '#fff', fontSize: 14.5, fontWeight: 800, cursor: 'pointer' },
  dispo: { padding: '14px', borderRadius: 14, background: '#161616', border: '1px solid #3a2a2a' },
  dispoFila: { display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 },
  dispoBtn: { width: '100%', padding: '13px 0', borderRadius: 12, fontSize: 14.5,
              fontWeight: 700, cursor: 'pointer' },
  tarde: { fontSize: 12, color: '#fbbf24', background: '#2a2416', border: '1px solid #4a3f1a',
           borderRadius: 9, padding: '8px 10px', marginTop: 8, lineHeight: 1.4 },
  dispoErr: { fontSize: 12, color: '#f87171', marginTop: 8 },
  dispoPie: { fontSize: 11.5, color: '#777', marginTop: 10, lineHeight: 1.45, textAlign: 'center' },
  instalar: { marginTop: 18, padding: '12px 14px', borderRadius: 14, background: '#161616',
              border: '1px solid #2a2a2a' },
  instalarTit: { fontSize: 13, fontWeight: 700, color: '#f0f0f0', marginBottom: 4 },
  instalarTxt: { fontSize: 12.5, color: '#999', lineHeight: 1.5, margin: '0 0 10px' },
  instalarBtn: { width: '100%', padding: '11px 0', borderRadius: 12, border: '1px solid #e63946',
                 background: 'none', color: '#e63946', fontSize: 13.5, fontWeight: 700, cursor: 'pointer' },
  entrarBtn: { width: '100%', padding: '14px 0', borderRadius: 14, border: 'none', background: '#e63946',
               color: '#fff', fontSize: 16, fontWeight: 700, cursor: 'pointer' },
  ok: { fontSize: 14, color: '#4ade80', fontWeight: 600 },
  dim: { fontSize: 13, color: '#888', margin: '8px 0', lineHeight: 1.5 },
  banner: { background: '#1e2a1e', border: '1px solid #2f5f3f', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#a7e8bd' },
  salirBtn: { background: 'none', border: '1px solid #333', color: '#aaa', fontSize: 12,
              fontWeight: 600, padding: '7px 12px', borderRadius: 9, cursor: 'pointer',
              flexShrink: 0, textDecoration: 'none', display: 'inline-block' },
  linkSm: { background: 'none', border: 'none', color: '#888', fontSize: 12, textDecoration: 'underline', cursor: 'pointer' },
  rowCard: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: '12px 14px' },
  btnSm: (bg) => ({ padding: '8px 12px', borderRadius: 8, background: bg, color: '#fff', border: 'none', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'inline-block' }),
  linkChico: { background: 'none', border: 'none', color: '#888', fontSize: 12, textDecoration: 'underline', cursor: 'pointer', marginTop: 8, padding: 0 },
  accion: (bg, chico) => ({ padding: chico ? '11px 12px' : '14px', borderRadius: 12, background: bg, color: '#fff', border: 'none', fontSize: chico ? 13 : 15, fontWeight: 800, cursor: 'pointer', width: chico ? 'auto' : '100%', flex: chico ? 1 : 'none' }),
}
