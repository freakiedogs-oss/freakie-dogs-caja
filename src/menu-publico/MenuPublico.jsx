// ────────────────────────────────────────────────────────────────────
// Menú Público — Freakie Dogs (reemplazo de BuhoPay)
// Entry: /menu (menu.html). El menú se lee EN VIVO del POS
// (RPC menu_publico_delivery → canal delivery_propio, con modificadores),
// así los precios y opciones son los mismos que cobra la caja.
// ────────────────────────────────────────────────────────────────────
import { useState, useEffect, useMemo, useCallback, useRef, Fragment, Suspense, lazy } from 'react'
import { db } from '../supabase'
import { URL_DELIVERY } from '../config'
import { NEGOCIO, BANNERS } from './catalogoBuho'
import TemaNavidad from './TemaNavidad'
import { TemaFreakCity, RifaFranja, RifaLineaCarrito, RifaConfirmado, esNocheFC } from './Rifa'

// Leaflet pesa ~150 KB y solo lo necesita el ~30% de clientes cuyo GPS falla.
// Cargarlo aparte mantiene liviano el menú, que es lo primero que ve la gente.
const MapaUbicacion = lazy(() => import('./MapaUbicacion'))

// Igual que el mapa: el formulario de tarjeta solo lo necesita quien paga con
// tarjeta, y no tiene por qué pesar en la primera carga del menú.
const BloquePago = lazy(() => import('./PagoTarjeta'))

const fmt = (n) => `$${Number(n).toFixed(2)}`

// Los celulares y fijos de El Salvador son 8 dígitos y empiezan con 2, 6 o 7.
// Antes solo se validaba el largo, y entró un pedido con "50372699" — el
// cliente escribió el código de país, se cortó a 8 dígitos y quedó un número
// inexistente. El pedido llegó igual porque traía GPS, pero no había cómo llamar.
const TEL_VALIDO = /^[267]\d{7}$/

// Emoji decorativo por categoría (el POS no guarda emoji)
const EMOJI_CAT = {
  combos: '🌭🍟🥤', 'freakie burger': '🍔', individuales: '🌭',
  'fries & sides': '🍟', bebidas: '🥤', cervezas: '🍺', extras: '⭐',
}
const emojiDe = (nombre) => EMOJI_CAT[(nombre || '').toLowerCase()] || ''

// Cómo desbloquear la ubicación según el teléfono. En iPhone, si Localización
// está en "Nunca" para el navegador, el sistema NO vuelve a preguntar: el modal
// de permiso no aparece nunca, así que hablar del "candado" no sirve.
function comoPermitirUbicacion() {
  const ua = navigator.userAgent || ''
  const esIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const esAndroid = /Android/.test(ua)
  if (esIOS) return {
    titulo: 'Activá la ubicación en tu iPhone',
    pasos: ['Abrí Ajustes', 'Privacidad y seguridad → Localización', 'Elegí tu navegador (Safari o Chrome)',
            'Marcá “Preguntar la próxima vez” o “Al usar la app”', 'Volvé acá y tocá Reintentar'],
  }
  if (esAndroid) return {
    titulo: 'Activá la ubicación en tu Android',
    pasos: ['Abrí Ajustes', 'Aplicaciones → tu navegador (Chrome)', 'Permisos → Ubicación',
            'Elegí “Permitir solo mientras se usa la app”', 'Volvé acá y tocá Reintentar'],
  }
  return {
    titulo: 'Activá la ubicación en tu navegador',
    pasos: ['Tocá el candado 🔒 junto a la dirección web', 'Buscá Ubicación', 'Elegí Permitir', 'Tocá Reintentar'],
  }
}

// ── Perfil del cliente recurrente ──────────────────────────────────
// Se guarda SOLO en este dispositivo (localStorage), no en el servidor:
// así el cliente que ya pidió no rellena todo otra vez, y NO abrimos un
// hueco de privacidad (una búsqueda por teléfono desde el menú público
// —rol anon— dejaría que cualquiera obtenga nombre+dirección ajenos).
// El perfil server-side para la CRM de Karina se lee por el canal
// autenticado de la torre de control (Fase 0-B).
const PERFIL_KEY = 'freakie_cliente_v1'
function leerPerfil() {
  try { return JSON.parse(localStorage.getItem(PERFIL_KEY)) || {} } catch { return {} }
}
function guardarPerfil(p) {
  try { localStorage.setItem(PERFIL_KEY, JSON.stringify(p)) } catch { /* modo incógnito / storage lleno */ }
}

// Número de día (0=domingo) en hora de El Salvador (UTC-6, sin DST). Sólo se
// usa en el fallback local; la fuente primaria es la BD (ver horarioHoy).
function diaHoySV() {
  return new Date(Date.now() - 6 * 3600 * 1000).getUTCDay()
}

// Horario de HOY. Fuente PRIMARIA: BD en vivo (RPC menu_publico_horario, el
// mismo dato que edita el Panel Delivery, agregado sobre las sucursales con
// delivery y calculado en hora de El Salvador). Si la BD no responde, cae al
// horario de respaldo quemado en NEGOCIO.horarios (catalogoBuho.js).
function horarioHoy(bd) {
  if (bd && bd.hoy) {
    const h = bd.hoy
    return { dia: bd.dia, horario: h.abierto ? `${h.apertura} - ${h.cierre}` : 'Cerrado' }
  }
  const dias = ['domingo','lunes','martes','miercoles','jueves','viernes','sabado']
  const dia = diaHoySV()
  return { dia, horario: NEGOCIO.horarios[dias[dia]] || 'Cerrado' }
}

function abiertoAhora(bd) {
  // Con dato de BD, el servidor ya resolvió "abierto ahora" (hora SV real).
  if (bd) return !!bd.abierto_ahora
  // Fallback local sobre el horario de respaldo.
  const { horario } = horarioHoy(null)
  if (!horario || horario === 'Cerrado') return false
  const m = horario.match(/^(\d{2}):(\d{2}).*?(\d{2}):(\d{2})$/)
  if (!m) return false
  const d = new Date(Date.now() - 6 * 3600 * 1000)
  const nowMin = d.getUTCHours() * 60 + d.getUTCMinutes()
  const from = +m[1] * 60 + +m[2]
  const to   = +m[3] * 60 + +m[4]
  return nowMin >= from && nowMin < to
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENTE PRINCIPAL
// ═══════════════════════════════════════════════════════════════════
export default function MenuPublico() {
  const [menu, setMenu] = useState([])          // [{id,nombre,orden,items:[{...,grupos}]}]
  const [reglas, setReglas] = useState(null)    // {minimo, gratis_desde} del servidor
  const [cargando, setCargando] = useState(true)
  const [errorCarga, setErrorCarga] = useState(false)
  const [categoriaActiva, setCategoriaActiva] = useState('')
  const [carrito, setCarrito] = useState([])
  const [productoModal, setProductoModal] = useState(null)
  const [qtyModal, setQtyModal] = useState(1)   // al pasar de hot dog suelto a combo se conserva la cantidad
  const [reglasChoque, setReglasChoque] = useState([])   // [{a, b, item}]
  const [carritoAbierto, setCarritoAbierto] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [pedidoOk, setPedidoOk] = useState(null)  // respuesta de crear_pedido_delivery + nombre
  const [toast, setToast] = useState(null)
  const [showTop, setShowTop] = useState(false)
  const [horarioBD, setHorarioBD] = useState(null)   // horario en vivo del Panel Delivery
  const [misPedidos, setMisPedidos] = useState(null) // {activos, pasados} del teléfono guardado
  const [misPedidosOpen, setMisPedidosOpen] = useState(false)
  const [sugerenciaOculta, setSugerenciaOculta] = useState(false)
  // Ticket promedio (9-nov-2026, Cesar): «Los más pedidos» viene del servidor
  // (unidades vendidas por la app, 30 días). `reemplazo` = la línea que se
  // reemplaza al aceptar «¿Son dos? Pasate al Burger Duo»; `volverAlCarrito`
  // reabre el carrito después de armar una sugerencia que tiene opciones.
  const [masPedidos, setMasPedidos] = useState([])
  const [extrasFav, setExtrasFav] = useState({})        // {opcionId: veces}
  const [cupon, setCupon] = useState(null)               // cupón de regreso activo {monto, minimo, vence_at, dias}
  const [reemplazo, setReemplazo] = useState(null)       // {lineaId, quitar}
  const [volverAlCarrito, setVolverAlCarrito] = useState(false)
  const [origenModal, setOrigenModal] = useState('menu')  // de qué sección se abrió el producto
  // ── Productos apagados por sucursal (el "86" del día) ──
  // El menú es uno solo para las seis tiendas, pero cada tienda puede
  // quedarse sin algo. `bloqueos` es {sucursal_id: [menu_item_id,...]}.
  // La gracia es que la app NO sabe de qué tienda va a salir el pedido
  // hasta que el cliente marca su ubicación en el checkout: hasta ese
  // momento se muestra todo, y en cuanto se sabe la sucursal se apagan
  // los que no hay. El servidor vuelve a revisar al crear el pedido.
  const [bloqueos, setBloqueos] = useState({})
  const [sucRuteada, setSucRuteada] = useState(null)   // {id, nombre}
  const seccionesRef = useRef({})
  const abierto = abiertoAhora(horarioBD)

  // Horario del storefront en vivo desde la BD (mismo dato que el Panel Delivery).
  // Si falla, horarioHoy/abiertoAhora caen al horario de respaldo quemado.
  useEffect(() => {
    db.rpc('menu_publico_horario')
      .then(({ data }) => data && setHorarioBD(data))
      .catch(() => {})
  }, [])

  // Reglas de pedido mínimo / envío gratis (para avisar desde el carrito)
  useEffect(() => {
    db.rpc('calcular_costo_envio', { p_distancia_km: 0, p_subtotal: 0 })
      .then(({ data }) => data && setReglas({ minimo: Number(data.minimo), gratisDesde: Number(data.gratis_desde) }))
      .catch(() => {})
  }, [])

  // Cargar el menú en vivo del POS (canal delivery_propio)
  useEffect(() => {
    let vivo = true
    db.rpc('menu_publico_delivery')
      .then(({ data, error }) => {
        if (!vivo) return
        if (error) { setErrorCarga(true); return }
        const cats = (data || []).filter(c => (c.items || []).length > 0)
        setMenu(cats)
        if (cats[0]) setCategoriaActiva(cats[0].id)
      })
      .catch(() => vivo && setErrorCarga(true))
      .finally(() => vivo && setCargando(false))
    return () => { vivo = false }
  }, [])

  useEffect(() => {
    db.rpc('menu_mas_pedidos', { p_dias: 30, p_limite: 8 })
      .then(({ data }) => Array.isArray(data) && setMasPedidos(data))
      .catch(() => {})
    // «⭐ El favorito»: veces que se eligió cada extra con precio (30 días).
    db.rpc('menu_extras_favoritos', { p_dias: 30 })
      .then(({ data }) => data && typeof data === 'object' && setExtrasFav(data))
      .catch(() => {})
  }, [])

  // Choques declarados desde el ERP (pestaña «Delivery» de Admin Menú). Son
  // pares de opciones que no pueden ir juntas — antes esto vivía en el código
  // y había que esperar a que alguien lo tocara; ahora es dato y lo declara
  // quien ve el problema. Se releen junto con los bloqueos.
  useEffect(() => {
    let vivo = true
    db.rpc('menu_publico_reglas')
      .then(({ data }) => { if (vivo && Array.isArray(data)) setReglasChoque(data) })
      .catch(() => {})
    return () => { vivo = false }
  }, [])

  // Se relee cada minuto: si a Santa Tecla se le acaba el queso frito
  // mientras alguien arma el carrito, se entera sin recargar la página.
  useEffect(() => {
    let vivo = true
    const leer = () => db.rpc('menu_publico_bloqueos')
      .then(({ data }) => { if (vivo && data) setBloqueos(data) })
      .catch(() => {})
    leer()
    const id = setInterval(leer, 60000)
    return () => { vivo = false; clearInterval(id) }
  }, [])

  // Lo apagado en la tienda que le toca a este cliente. Son tres mapas
  // porque el mismo producto se puede pedir de tres formas distintas, y
  // cada una se arregla distinto:
  //   items → el producto suelto            → se cambia la línea entera
  //   comps → metido adentro de un combo    → se cambia esa parte del combo
  //   mods  → como extra / "cambio por"     → se cambia ese extra
  // El valor de cada llave es con qué se puede reemplazar (puede venir
  // vacío: entonces solo queda quitarlo).
  const bloq = useMemo(
    () => (sucRuteada?.id && bloqueos[sucRuteada.id]) || { items: {}, comps: {}, mods: {} },
    [bloqueos, sucRuteada])

  // Índice del menú por id, para poder mirar los componentes de un combo
  // que ya está en el carrito.
  const menuPorId = useMemo(() => {
    const m = {}
    for (const cat of menu) for (const it of (cat.items || [])) m[it.id] = it
    return m
  }, [menu])

  // Todo lo que le falta a una línea del carrito, con sus opciones de cambio.
  const problemasDe = useCallback((it) => {
    const out = []
    const yaCambiado = (id) => (it.cambiosCombo || []).some(x => x.de === id)

    if (bloq.items[it.id] && !it.cambioDe) {
      out.push({ tipo: 'producto', deId: it.id, deNombre: it.nombre,
                 opciones: bloq.items[it.id] || [] })
    }
    for (const comp of (menuPorId[it.id]?.componentes || [])) {
      if (bloq.comps[comp.item_id] && !yaCambiado(comp.item_id)) {
        out.push({ tipo: 'combo', deId: comp.item_id, deNombre: comp.nombre,
                   opciones: bloq.comps[comp.item_id] || [] })
      }
    }
    for (const m of (it.mods || [])) {
      if (bloq.mods[m.id]) {
        out.push({ tipo: 'extra', deId: m.id, deNombre: m.nombre,
                   opciones: bloq.mods[m.id] || [] })
      }
    }
    return out
  }, [bloq, menuPorId])

  const lineasConProblema = useMemo(
    () => carrito.map(i => ({ linea: i, problemas: problemasDe(i) }))
                 .filter(x => x.problemas.length > 0),
    [carrito, problemasDe])

  // Aceptar un cambio. El precio nunca sube: si el reemplazo vale más, se
  // deja el que el cliente ya tenía en el carrito (la casa pone la
  // diferencia). El servidor revalida esto mismo al crear el pedido.
  const aplicarCambio = (lineaId, prob, op) => {
    setCarrito(prev => prev.map(it => {
      if (it.lineaId !== lineaId) return it
      if (prob.tipo === 'producto') {
        return { ...it, id: op.id, nombre: op.nombre,
                 precio: Math.min(Number(it.precio) || 0, Number(op.precio) || 0),
                 cambioDe: prob.deId, cambioDeNombre: prob.deNombre }
      }
      if (prob.tipo === 'combo') {
        return { ...it, cambiosCombo: [...(it.cambiosCombo || []),
                 { de: prob.deId, a: op.id, deNombre: prob.deNombre, aNombre: op.nombre }] }
      }
      const viejo = (it.mods || []).find(m => m.id === prob.deId)
      const precio = Math.min(Number(viejo?.precio_extra) || 0, Number(op.precio_extra) || 0)
      return {
        ...it,
        mods: (it.mods || []).map(m => m.id === prob.deId
          ? { ...m, id: op.id, nombre: op.nombre, precio_extra: precio } : m),
        modsCambio: { ...(it.modsCambio || {}), [op.id]: prob.deId },
        precioMods: (it.mods || []).reduce((sum, m) =>
          sum + (m.id === prob.deId ? precio : (Number(m.precio_extra) || 0)), 0)
          + (it.comps || []).reduce((t, cp) => t + (cp.mods || []).reduce(
              (u, m) => u + (Number(m.precio_extra) || 0), 0) * (Number(cp.cantidad) || 1), 0),
      }
    }))
    setToast(`Listo, va ${op.nombre}`)
  }

  const quitarLinea = (lineaId) => {
    setCarrito(prev => prev.filter(i => i.lineaId !== lineaId))
    setToast('Listo, lo quitamos de tu pedido')
  }

  // Toast (auto-hide 2s)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2000)
    return () => clearTimeout(t)
  }, [toast])

  // Scroll → botón "arriba" + categoría activa
  useEffect(() => {
    const onScroll = () => {
      setShowTop(window.scrollY > 400)
      // Detectar categoría visible
      const viewport = window.scrollY + 200
      for (const cat of menu) {
        const el = seccionesRef.current[cat.id]
        if (el && el.offsetTop <= viewport) setCategoriaActiva(cat.id)
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [menu])

  const totalCarrito = useMemo(
    () => carrito.reduce((s, it) => s + (it.precio + (it.precioMods || 0)) * it.qty, 0),
    [carrito]
  )
  const cantidadCarrito = carrito.reduce((s, it) => s + it.qty, 0)

  // `origen` = de dónde salió el producto (menu | mas_pedidos | para_compartir |
  // sugerencia_carrito | oferta_duo | repetir) y `agrandadoVia` = cómo se aceptó
  // el agrandado (boton | pregunta). Viajan al pedido para medir cada sección.
  const agregarAlCarrito = (producto, qty = 1, nota = '', mods = [], comps = [], origen = 'menu', agrandadoVia = null) => {
    // Los extras de un componente se cobran por cada unidad que lleva el combo.
    const precioMods = mods.reduce((s, m) => s + (Number(m.precio_extra) || 0), 0)
      + comps.reduce((s, c) => s + (c.mods || []).reduce(
          (t, m) => t + (Number(m.precio_extra) || 0), 0) * (Number(c.cantidad) || 1), 0)
    setCarrito(prev => {
      // Mismo producto sin nota ni mods → suma qty
      if (!nota && mods.length === 0 && comps.length === 0) {
        const idx = prev.findIndex(i => i.id === producto.id && !i.nota && (i.origen || 'menu') === origen
          && (!i.mods || i.mods.length === 0) && (!i.comps || i.comps.length === 0))
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = { ...next[idx], qty: next[idx].qty + qty }
          return next
        }
      }
      return [...prev, {
        lineaId: Date.now() + Math.random(),
        id: producto.id, nombre: producto.nombre, precio: Number(producto.precio),
        precioMods, qty, nota, mods, comps, origen, agrandadoVia,
      }]
    })
    setToast('Producto añadido')
  }

  // ── Ticket promedio (9-nov-2026, Cesar) ──────────────────────────────
  // Datos de 30 días: 66% de los pedidos web llevan UN producto y el ticket
  // mediano es $14.99. Por eso: «Los más pedidos» y «Para compartir» arriba,
  // sugerencias de un toque en el carrito y «¿Son dos? Pasate al Burger Duo».
  // Los nombres de abajo son de productos del Menú Delivery; si uno no está
  // visible o está agotado, simplemente no se muestra.
  const PARA_COMPARTIR = ['Burger Box', 'Combpleto', 'Freakie Family']
  // «¿Lo hacés combo?» (23-nov-2026): producto suelto → su combo. Por nombre, igual que las filas destacadas.
  const COMBO_DE_SUELTO = { 'Freakie Dog': 'Combo Freakie Dog', 'Chilli Dog': 'Combo Chilli Dog' }
  const SUGERIDOS_CARRITO = ['Queso Frito', 'Mini Fancys', 'Freakie Dog']   // el postre se suma acá cuando tenga foto
  const porNombre = useMemo(() => {
    const m = {}
    for (const c of menu) for (const it of (c.items || [])) if (!m[it.nombre]) m[it.nombre] = it
    return m
  }, [menu])
  const conOpciones = (p) => (p.grupos || []).length > 0
    || (p.componentes || []).some(c => (c.grupos || []).length > 0)
  const abrirProducto = (prod, origen = 'menu') => {
    const ops = bloq.items[prod.id]
    if (ops) {
      setToast(ops.length
        ? `Hoy no hay ${prod.nombre} en ${sucRuteada?.nombre || 'tu zona'} — probá ${ops.map(o => o.nombre).join(' o ')}`
        : `Hoy no hay ${prod.nombre} en ${sucRuteada?.nombre || 'tu zona'} 😔`)
      return false
    }
    setOrigenModal(origen)
    setProductoModal(prod)
    return true
  }
  const filaMasPedidos = masPedidos.map(n => porNombre[n]).filter(p => p && !bloq.items[p.id]).slice(0, 4)
  const filaCompartir = PARA_COMPARTIR.map(n => porNombre[n]).filter(Boolean)
  const tieneFancy = carrito.some(l => /fanc/i.test(l.nombre))
  const sugerencias = SUGERIDOS_CARRITO.map(n => porNombre[n])
    .filter(p => p && !bloq.items[p.id] && !carrito.some(l => l.id === p.id)
      && !(tieneFancy && /fanc/i.test(p.nombre)))
  const agregarSugerencia = (prod) => {
    if (!conOpciones(prod)) { agregarAlCarrito(prod, 1, '', [], [], 'sugerencia_carrito'); return }
    setCarritoAbierto(false)
    if (abrirProducto(prod, 'sugerencia_carrito')) setVolverAlCarrito(true)
    else setCarritoAbierto(true)
  }
  // «¿Son dos?»: Freakie Burger → Burger Duo (2 hamburguesas + 2 papas + 2 bebidas).
  const duo = porNombre['Burger Duo']
  const fbUnidades = carrito.filter(l => l.nombre === 'Freakie Burger').reduce((s, l) => s + l.qty, 0)
  const fbPrecio = Number(porNombre['Freakie Burger']?.precio) || 0
  const ofertaDuo = duo && !bloq.items[duo.id] && fbUnidades >= 1 && fbPrecio > 0
    && !carrito.some(l => l.nombre === 'Burger Duo')
    ? { quitar: Math.min(2, fbUnidades), duoPrecio: Number(duo.precio), fbPrecio } : null
  const aceptarDuo = () => {
    if (!ofertaDuo) return
    setCarritoAbierto(false)
    if (abrirProducto(duo, 'oferta_duo')) setReemplazo({ nombre: 'Freakie Burger', quitar: ofertaDuo.quitar })
    else setCarritoAbierto(true)
  }
  const quitarUnidades = (nombre, n) => setCarrito(prev => {
    let falta = n
    return prev.map(l => {
      if (falta <= 0 || l.nombre !== nombre) return l
      const q = Math.min(falta, l.qty); falta -= q
      return l.qty - q > 0 ? { ...l, qty: l.qty - q } : null
    }).filter(Boolean)
  })

  const scrollACategoria = (catId) => {
    const el = seccionesRef.current[catId]
    if (el) window.scrollTo({ top: el.offsetTop - 60, behavior: 'smooth' })
  }

  // ── Mis pedidos: el cliente se identifica por el teléfono guardado en el
  // dispositivo (perfil). Trae pedido activo (→ tracking) + últimos entregados
  // (→ volver a pedir). Se recarga al completar un pedido nuevo.
  // Cupón de regreso (10-nov-2026): el del teléfono guardado en este dispositivo.
  useEffect(() => {
    const tel = leerPerfil().telefono
    if (!tel) return
    db.rpc('cupon_activo', { p_telefono: tel })
      .then(({ data }) => setCupon(data && Number(data.monto) > 0 ? data : null))
      .catch(() => {})
  }, [pedidoOk])

  // Regalo de bienvenida (17-nov-2026): Queso Frito gratis en el 2º pedido.
  // Sin teléfono guardado igual se consulta: trae el programa (precio, mínimo)
  // para el aviso «¿Es tu primer pedido?».
  const [regalo, setRegalo] = useState(null)
  useEffect(() => {
    db.rpc('regalo_estado', { p_telefono: leerPerfil().telefono || '' })
      .then(({ data }) => setRegalo(data && data.programa ? data : null))
      .catch(() => {})
  }, [pedidoOk])

  useEffect(() => {
    const tel = leerPerfil().telefono
    if (!tel) return
    db.rpc('mis_pedidos_delivery', { p_telefono: tel })
      .then(({ data }) => data && setMisPedidos(data))
      .catch(() => {})
  }, [pedidoOk])

  // Reconstruye el carrito desde un pedido viejo, contra el MENÚ ACTUAL:
  // precios vigentes, modificadores re-matcheados por id, y lo que ya no
  // existe se omite (avisando cuántos).
  const volverAPedir = (pedido) => {
    const porId = {}
    for (const cat of menu) for (const it of (cat.items || [])) porId[it.id] = it
    const nuevo = []; let fuera = 0
    for (const it of (pedido.items || [])) {
      if (it.origen === 'regalo') continue   // el regalo de bienvenida no se repite
      const prod = porId[it.menu_item_id]
      if (!prod) { fuera += Number(it.cantidad) || 1; continue }
      // Las opciones pueden estar en los grupos del ítem o en los de cada componente del combo.
      const gruposTodos = [
        ...(prod.grupos || []),
        ...(prod.componentes || []).flatMap(c => c.grupos || []),
      ]
      const modsActuales = []
      for (const m of (it.modificadores || [])) {
        for (const g of gruposTodos) {
          const op = (g.opciones || []).find(o => o.id === m.id)
          if (op) { modsActuales.push(op); break }
        }
      }
      const precioMods = modsActuales.reduce((s, m) => s + (Number(m.precio_extra) || 0), 0)
      nuevo.push({
        lineaId: Date.now() + Math.random(),
        id: prod.id, nombre: prod.nombre, precio: Number(prod.precio),
        precioMods, qty: Number(it.cantidad) || 1, nota: it.nota || '', mods: modsActuales, origen: 'repetir',
      })
    }
    if (!nuevo.length) { setToast('Ese pedido ya no está disponible en el menú'); return }
    setCarrito(nuevo)
    setMisPedidosOpen(false)
    setSugerenciaOculta(true)
    setCarritoAbierto(true)
    setToast(fuera ? `Cargado — ${fuera} producto(s) ya no disponibles` : '¡Pedido cargado! Revisalo y confirmá')
  }

  const resumenPedido = (p) => (p.items || []).map(i => `${i.cantidad}x ${i.nombre}`).join(', ')

  return (
    <div className="mp-page">
      <TemaNavidad />
      <TemaFreakCity />
      <div className="mp-container">

        {/* HERO BANNER */}
        <HeroBanner />

        {/* LOGO + INFO NEGOCIO */}
        <HeaderNegocio horarioBD={horarioBD} />

        {/* PEDIDO SIN PAGAR: va primero porque es lo único que pide acción del
            cliente. El pedido existe pero está invisible para la cocina hasta
            que pague, así que en vez de dejarlo perdido se le ofrece volver.
            La RPC solo devuelve los que todavía se pueden pagar (menos de 3 h). */}
        {misPedidos?.pendientes?.length > 0 && (
          <a href={`${URL_DELIVERY}/track?t=${misPedidos.pendientes[0].tracking_token}`}
             style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '10px 0', padding: '12px 14px', borderRadius: 12, background: '#2a1a0d', border: '1px solid #b45309', color: '#fde8c8', textDecoration: 'none', fontSize: 14 }}>
            <span style={{ fontSize: 22 }}>💳</span>
            <span style={{ flex: 1 }}><b>Te falta pagar un pedido</b> ({misPedidos.pendientes[0].numero_orden} · {fmt(misPedidos.pendientes[0].total)})<br />
              <span style={{ fontSize: 12, opacity: .85 }}>Tocá para terminar de pagarlo</span></span>
            <span style={{ fontSize: 18 }}>→</span>
          </a>
        )}

        {/* MIS PEDIDOS: pedido activo → seguir en vivo; si no, sugerencia de repetir */}
        {misPedidos?.activos?.length > 0 && (
          <a href={`${URL_DELIVERY}/track?t=${misPedidos.activos[0].tracking_token}`}
             style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '10px 0', padding: '12px 14px', borderRadius: 12, background: '#0d2818', border: '1px solid #2d6a4f', color: '#d8f3dc', textDecoration: 'none', fontSize: 14 }}>
            <span style={{ fontSize: 22 }}>🛵</span>
            <span style={{ flex: 1 }}><b>Tenés un pedido en curso</b> ({misPedidos.activos[0].numero_orden})<br />
              <span style={{ fontSize: 12, opacity: .8 }}>Tocá para seguirlo en vivo</span></span>
            <span style={{ fontSize: 18 }}>→</span>
          </a>
        )}
        {!misPedidos?.activos?.length && misPedidos?.pasados?.length > 0 && !sugerenciaOculta && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '10px 0', padding: '12px 14px', borderRadius: 12, background: '#221a0d', border: '1px solid #6a512d', color: '#f3ead8', fontSize: 14 }}>
            <span style={{ fontSize: 22 }}>🍔</span>
            <span style={{ flex: 1, minWidth: 0 }}><b>¿Repetimos?</b><br />
              <span style={{ fontSize: 12, opacity: .85, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resumenPedido(misPedidos.pasados[0])} · {fmt(misPedidos.pasados[0].total)}</span></span>
            <button onClick={() => volverAPedir(misPedidos.pasados[0])}
              style={{ background: '#e63946', color: '#fff', border: 'none', borderRadius: 9, padding: '8px 12px', fontWeight: 800, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>Volver a pedir</button>
            <button onClick={() => setSugerenciaOculta(true)} aria-label="Cerrar"
              style={{ background: 'none', border: 'none', color: '#8a7d66', fontSize: 16, cursor: 'pointer', padding: 4 }}>✕</button>
          </div>
        )}
        {(misPedidos?.activos?.length > 0 || misPedidos?.pasados?.length > 0) && (
          <button onClick={() => setMisPedidosOpen(true)}
            style={{ display: 'block', margin: '0 0 6px', background: 'none', border: 'none', color: '#b8b2a7', fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}>
            🧾 Mis pedidos
          </button>
        )}

        {/* TABS CATEGORIAS (sticky) */}
        {menu.length > 0 && (
          <div className="mp-tabs-wrap">
            <RifaFranja />
            <div className="mp-tabs">
              {menu.map(cat => (
                <button
                  key={cat.id}
                  className={`mp-tab ${categoriaActiva === cat.id ? 'active' : ''}`}
                  onClick={() => scrollACategoria(cat.id)}
                >
                  {cat.nombre} {emojiDe(cat.nombre)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ESTADOS DE CARGA */}
        {cargando && (
          <div className="mp-cargando">
            <div className="mp-spinner" /> Cargando el menú…
          </div>
        )}
        {errorCarga && !cargando && (
          <div className="mp-cargando">😕 No pudimos cargar el menú. Recargá la página o intentá en un momento.</div>
        )}

        {/* REGALO DE BIENVENIDA: arriba de todo */}
        {regalo?.regalo && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 16px 0', padding: '12px 14px', borderRadius: 12,
                        background: '#FCEBEB', border: '1.5px solid #E63946', color: '#501313' }}>
            {regalo.regalo.imagen_url
              ? <img src={regalo.regalo.imagen_url} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: 'cover', flex: 'none' }} />
              : <span style={{ fontSize: 30 }}>🎁</span>}
            <span style={{ flex: 1, fontSize: 14, lineHeight: 1.35 }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: '#E63946', letterSpacing: .4 }}>TU REGALO DE BIENVENIDA</span><br />
              <b>{(leerPerfil().nombre || '').split(' ')[0] ? `${(leerPerfil().nombre || '').split(' ')[0]}, tenés` : 'Tenés'} un {regalo.regalo.nombre} gratis 🧀</b><br />
              <span style={{ fontSize: 12 }}>
                Se agrega solo a tu pedido desde {fmt(regalo.regalo.minimo)} · {Number(regalo.regalo.dias) <= 1 ? 'vence hoy' : `vence en ${regalo.regalo.dias} días`}
              </span>
            </span>
          </div>
        )}

        {/* CUPÓN DE REGRESO: recordatorio arriba del menú */}
        {cupon && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '12px 16px 0', padding: '12px 14px', borderRadius: 12,
                        background: '#FAEEDA', border: '1px solid #EF9F27', color: '#633806', fontSize: 14 }}>
            <span style={{ fontSize: 24 }}>🎁</span>
            <span style={{ flex: 1 }}>
              <b>Tenés {fmt(cupon.monto)} de descuento</b><br />
              <span style={{ fontSize: 12 }}>
                En pedidos de $20 o más · {Number(cupon.dias) <= 1 ? 'vence hoy' : `vence en ${cupon.dias} días`}
              </span>
            </span>
          </div>
        )}

        {/* TICKET PROMEDIO: lo más pedido y lo de compartir, arriba de todo */}
        {filaMasPedidos.length >= 3 && (
          <FilaDestacada titulo="Los más pedidos en delivery 🔥" sub="Lo que más piden nuestros clientes"
                         items={filaMasPedidos} ranking onPick={p => abrirProducto(p, 'mas_pedidos')} />
        )}
        {filaCompartir.length >= 2 && (
          <FilaDestacada titulo="Para compartir 🍔🌭" sub="Para la familia o los cuates"
                         items={filaCompartir} onPick={p => abrirProducto(p, 'para_compartir')} />
        )}

        {/* SECCIONES POR CATEGORIA */}
        {menu.map(cat => (
          <section
            key={cat.id}
            ref={el => { if (el) seccionesRef.current[cat.id] = el }}
            className="mp-seccion"
          >
            <h2 className="mp-seccion-titulo">{cat.nombre} {emojiDe(cat.nombre)}</h2>
            <div className="mp-productos">
              {(cat.items || []).map(prod => (
                <ProductoCard
                  key={prod.id}
                  producto={prod}
                  agotado={!!bloq.items[prod.id]}
                  dondeAgotado={sucRuteada?.nombre}
                  onClick={() => abrirProducto(prod)}
                />
              ))}
            </div>
          </section>
        ))}

        <div style={{ height: cantidadCarrito > 0 ? 80 : 40 }} />
      </div>

      {/* BOTÓN ARRIBA */}
      {showTop && (
        <button
          className="mp-btn-arriba"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Ir arriba"
        >
          ↑
        </button>
      )}

      {/* CARRITO FLOTANTE BOTTOM */}
      {cantidadCarrito > 0 && !carritoAbierto && !checkoutOpen && (
        <button className="mp-carrito-fab" onClick={() => setCarritoAbierto(true)}>
          <span className="mp-carrito-count">{cantidadCarrito}</span>
          <span className="mp-carrito-label">Ver mi pedido</span>
          <span className="mp-carrito-total">{fmt(totalCarrito)}</span>
        </button>
      )}

      {/* MODAL PRODUCTO */}
      {productoModal && (
        <ProductoModal
          key={productoModal.id}
          producto={productoModal}
          qtyInicial={qtyModal}
          ofertaCombo={(() => {
            // Hot dog suelto → su combo (Cesar, 23-nov-2026). Solo si el combo existe,
            // está visible y no está agotado en la zona, y no es un reemplazo desde el carrito.
            const combo = COMBO_DE_SUELTO[productoModal.nombre] && porNombre[COMBO_DE_SUELTO[productoModal.nombre]]
            return combo && !bloq.items[combo.id] && !reemplazo ? combo : null
          })()}
          onCambiarA={(combo, q) => { setQtyModal(q || 1); setOrigenModal('oferta_combo'); setProductoModal(combo) }}
          onClose={() => {
            setProductoModal(null); setQtyModal(1)
            if (volverAlCarrito || reemplazo) { setCarritoAbierto(true); setVolverAlCarrito(false); setReemplazo(null) }
          }}
          onAgregar={(qty, nota, mods, comps, agrandadoVia) => {
            agregarAlCarrito(productoModal, qty, nota, mods, comps, origenModal, agrandadoVia || null)
            setProductoModal(null); setQtyModal(1)
            if (reemplazo) quitarUnidades(reemplazo.nombre, reemplazo.quitar)
            if (volverAlCarrito || reemplazo) { setCarritoAbierto(true); setVolverAlCarrito(false); setReemplazo(null) }
          }}
          abierto={abierto}
          reglasChoque={reglasChoque}
          extrasFav={extrasFav}
        />
      )}

      {/* CARRITO DRAWER */}
      {carritoAbierto && (
        <CarritoDrawer
          items={carrito}
          total={totalCarrito}
          reglas={reglas}
          problemasDe={problemasDe}
          dondeAgotado={sucRuteada?.nombre}
          onCambiar={aplicarCambio}
          onQuitarLinea={quitarLinea}
          sugerencias={sugerencias}
          onSugerencia={agregarSugerencia}
          cupon={cupon}
          regalo={regalo}
          regaloBloqueado={!!(regalo?.item_id && bloq.items[regalo.item_id])}
          ofertaDuo={ofertaDuo}
          onAceptarDuo={aceptarDuo}
          onClose={() => setCarritoAbierto(false)}
          onUpdate={setCarrito}
          onCheckout={() => { setCarritoAbierto(false); setCheckoutOpen(true) }}
        />
      )}

      {/* CHECKOUT DRAWER */}
      {checkoutOpen && (
        <Checkout
          items={carrito}
          total={totalCarrito}
          lineasConProblema={lineasConProblema}
          dondeAgotado={sucRuteada?.nombre}
          onCambiar={aplicarCambio}
          onQuitarLinea={quitarLinea}
          onSucursal={setSucRuteada}
          regaloBloqueado={!!(regalo?.item_id && bloq.items[regalo.item_id])}
          onClose={() => setCheckoutOpen(false)}
          onEnviado={(datos) => {
            setCarrito([])
            setCheckoutOpen(false)
            setPedidoOk(datos)
          }}
        />
      )}

      {/* CONFIRMACIÓN POST-PEDIDO
          Solo se monta con el pedido YA VIVO: pagado con tarjeta o confirmado
          como efectivo. Antes salía también tras abandonar el cobro, y el
          botón de WhatsApp mandaba al cliente a escribirle a Karina por un
          pedido que ella no podía ver. */}
      {pedidoOk && (
        <PedidoEnviado datos={pedidoOk} onClose={() => setPedidoOk(null)} />
      )}

      {/* TOAST */}
      {misPedidosOpen && (
        <MisPedidosModal
          datos={misPedidos}
          onClose={() => setMisPedidosOpen(false)}
          onVolverAPedir={volverAPedir}
        />
      )}

      {toast && <div className="mp-toast">{toast}</div>}

      {/* BANNER CERRADO (si aplica) */}
      {!abierto && (
        <div className="mp-cerrado-banner">
          <div className="mp-cerrado-icon">🏪</div>
          <div>
            <div className="mp-cerrado-titulo">Estamos fuera de horario</div>
            <div className="mp-cerrado-sub">Podés dejar tu pedido igual — lo atendemos al abrir.</div>
          </div>
        </div>
      )}

      {/* FOOTER */}
      <footer className="mp-footer">
        <a href="/privacy.html" target="_blank" rel="noopener">Política de Privacidad</a>
        <span> · </span>
        <a href="/terms.html" target="_blank" rel="noopener">Términos de Servicio</a>
      </footer>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════
// SUBCOMPONENTES
// ═══════════════════════════════════════════════════════════════════

// ── Mis pedidos: activo (→ tracking en vivo) + entregados (→ volver a pedir) ──
function MisPedidosModal({ datos, onClose, onVolverAPedir }) {
  const activos = datos?.activos || []
  const pasados = datos?.pasados || []
  const fecha = (iso) => {
    try {
      return new Date(iso).toLocaleDateString('es-SV', { day: 'numeric', month: 'short', timeZone: 'America/El_Salvador' })
    } catch { return '' }
  }
  const ESTADOS = { recibida: '💰 Por confirmar', preparando: '👨‍🍳 En cocina', lista: '✅ Lista', en_camino: '🛵 En camino' }
  const resumen = (p) => (p.items || []).map(i => `${i.cantidad}x ${i.nombre}`).join(', ')
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', zIndex: 300, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#191512', borderRadius: '16px 16px 0 0', width: '100%', maxWidth: 560, maxHeight: '80vh', overflowY: 'auto', padding: '18px 16px 26px' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontWeight: 800, fontSize: 17, color: '#f3ead8', flex: 1 }}>🧾 Mis pedidos</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#8a7d66', fontSize: 20, cursor: 'pointer' }}>✕</button>
        </div>

        {activos.length > 0 && (
          <>
            <div style={{ fontSize: 12, color: '#8a7d66', fontWeight: 700, textTransform: 'uppercase', margin: '4px 0 6px' }}>En curso</div>
            {activos.map(p => (
              <a key={p.numero_orden} href={`${URL_DELIVERY}/track?t=${p.tracking_token}`}
                 style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px', borderRadius: 12, background: '#0d2818', border: '1px solid #2d6a4f', color: '#d8f3dc', textDecoration: 'none', marginBottom: 8, fontSize: 14 }}>
                <span style={{ flex: 1 }}><b>{p.numero_orden}</b> · {fmt(p.total)}<br />
                  <span style={{ fontSize: 12, opacity: .85 }}>{ESTADOS[p.estado] || p.estado} — tocá para seguirlo en vivo</span></span>
                <span style={{ fontSize: 18 }}>🛵→</span>
              </a>
            ))}
          </>
        )}

        {pasados.length > 0 && (
          <>
            <div style={{ fontSize: 12, color: '#8a7d66', fontWeight: 700, textTransform: 'uppercase', margin: '10px 0 6px' }}>Pedí de nuevo</div>
            {pasados.map((p, i) => (
              <div key={`${p.numero_orden}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px', borderRadius: 12, background: '#221e19', border: '1px solid #3a332a', marginBottom: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: '#f3ead8', fontWeight: 700 }}>{fecha(p.created_at)} · {fmt(p.total)}</div>
                  <div style={{ fontSize: 12, color: '#b8b2a7', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resumen(p)}</div>
                </div>
                <button onClick={() => onVolverAPedir(p)}
                  style={{ background: '#e63946', color: '#fff', border: 'none', borderRadius: 9, padding: '8px 12px', fontWeight: 800, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  Volver a pedir
                </button>
              </div>
            ))}
          </>
        )}

        {activos.length === 0 && pasados.length === 0 && (
          <div style={{ color: '#8a7d66', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>Todavía no tenés pedidos con este teléfono.</div>
        )}
      </div>
    </div>
  )
}

function HeroBanner() {
  // Banners con vigencia opcional (`desde` / `hasta`, ISO con zona): los vencidos no se muestran.
  const lista = useMemo(() => {
    const ahora = Date.now()
    return BANNERS.filter(b => (!b.desde || ahora >= Date.parse(b.desde)) && (!b.hasta || ahora < Date.parse(b.hasta)))
  }, [])
  const [idx, setIdx] = useState(0)
  useEffect(() => {
    const alMensaje = (e) => {
      if (e.data?.tipo !== 'rifa-banner') return
      document.querySelector('.mp-tabs-wrap')?.scrollIntoView({ behavior: 'smooth' })
    }
    window.addEventListener('message', alMensaje)
    return () => window.removeEventListener('message', alMensaje)
  }, [])
  // Auto-slide: 4 s por banner, o lo que diga `ms` (los animados se quedan más)
  useEffect(() => {
    if (lista.length <= 1) return
    const t = setTimeout(() => setIdx(i => (i + 1) % lista.length), lista[idx]?.ms || 4000)
    return () => clearTimeout(t)
  }, [idx])

  return (
    <div className="mp-hero">
      <div className="mp-hero-slider">
        {lista.map((b, i) => b.html ? (
          // Banner animado en HTML (rifa PS5): iframe con su propia cuenta regresiva
          <iframe
            key={b.id}
            title={b.titulo || 'Banner'}
            className={`mp-hero-slide ${i === idx ? 'active' : ''}`}
            src={`${b.html}${esNocheFC() ? '?noche=1' : ''}`}
            style={{ border: 0, width: '100%', height: '100%', display: 'block' }}
            loading="eager"
          />
        ) : (
          <div
            key={b.id}
            className={`mp-hero-slide ${i === idx ? 'active' : ''}`}
            style={{ backgroundImage: `url("${b.imagen}")` }}
          />
        ))}
      </div>
      {lista.length > 1 && (
        <div className="mp-hero-dots">
          {lista.map((b, i) => (
            <button
              key={b.id}
              className={`mp-hero-dot ${i === idx ? 'active' : ''}`}
              onClick={() => setIdx(i)}
              aria-label={`Banner ${i + 1}`}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function HeaderNegocio({ horarioBD }) {
  const { dia, horario } = horarioHoy(horarioBD)
  const nombresDia = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado']
  const hoy = nombresDia[dia]

  return (
    <div className="mp-header">
      <div className="mp-logo">
        <img src="/icon-512.png" alt="Freakie Dogs" className="mp-logo-img" />
      </div>
      <div className="mp-header-nombre">🎮 Mientras esperás, hacé correr al hot dog y ganate un combo</div>
      <div className="mp-header-info">
        <div className="mp-info-row">🕐 <span>{hoy}: {horario}</span></div>
        <div className="mp-info-row">$ Moneda: United State Dollar</div>
      </div>
      <div className="mp-consumo-min">
        Consumo mínimo de {fmt(NEGOCIO.consumoMinimo)} para envíos a domicilio
      </div>
    </div>
  )
}

// ── "Hoy no hay X — ¿te lo cambiamos por Y?" ────────────────────────
// Sale cuando la app ya sabe de qué tienda va a salir el pedido. Antes de
// esto no se puede saber: el cliente arma el carrito y recién marca su
// ubicación en el checkout.
//
// El cambio lo propuso la torre, no lo inventa la app, y nunca sube el
// precio: si el reemplazo vale más, la diferencia la pone la casa.
function AvisoCambio({ problemas, dondeAgotado, onCambiar, onQuitar }) {
  if (!problemas?.length) return null
  return (
    <div className="mp-agotado-aviso">
      {problemas.map((p, i) => (
        <div key={`${p.tipo}-${p.deId}`} style={{ marginTop: i ? 10 : 0 }}>
          <div>
            😔 Hoy no hay <b>{p.deNombre}</b>
            {dondeAgotado ? <> en <b>{dondeAgotado}</b></> : null}
            {p.tipo === 'combo' ? ', que viene adentro de este combo' : ''}
            {p.tipo === 'extra' ? ', que pediste de extra' : ''}.
          </div>
          {p.opciones.length > 0 ? (
            <>
              <div style={{ fontSize: 12.5, marginTop: 5 }}>
                Te lo cambiamos sin costo por:
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {p.opciones.map(op => (
                  <button key={op.id} className="mp-agotado-op"
                          onClick={() => onCambiar(p, op)}>
                    {op.nombre}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div style={{ fontSize: 12.5, marginTop: 5 }}>
              No tenemos con qué cambiarlo hoy.
            </div>
          )}
        </div>
      ))}
      <button className="mp-agotado-quitar" onClick={onQuitar}>
        Mejor quitalo de mi pedido
      </button>
    </div>
  )
}

// Fila horizontal de productos destacados («Los más pedidos», «Para compartir»).
// `ranking` numera #1, #2… porque el orden viene de las ventas reales.
function FilaDestacada({ titulo, sub, items, ranking = false, onPick }) {
  return (
    <section className="mp-seccion" style={{ paddingBottom: 4 }}>
      <h2 className="mp-seccion-titulo" style={{ marginBottom: 2 }}>{titulo}</h2>
      {sub && <div style={{ fontSize: 12, color: '#888', marginBottom: 10 }}>{sub}</div>}
      <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6, scrollSnapType: 'x mandatory' }}>
        {items.map((p, i) => (
          <button key={p.id} type="button" onClick={() => onPick(p)}
                  style={{ flex: '0 0 138px', scrollSnapAlign: 'start', textAlign: 'left', background: '#fff',
                           border: '1px solid #eee', borderRadius: 12, padding: 8, cursor: 'pointer', fontFamily: 'inherit',
                           position: 'relative' }}>
            {ranking && (
              <span style={{ position: 'absolute', top: 6, left: 6, zIndex: 1, background: '#E63946', color: '#fff',
                             fontSize: 11, fontWeight: 800, padding: '2px 7px', borderRadius: 8 }}>#{i + 1}</span>
            )}
            <div style={{ height: 92, borderRadius: 9, background: '#f5f5f5', overflow: 'hidden',
                          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {p.imagen_url
                ? <img src={p.imagen_url} alt={p.nombre} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <span style={{ fontSize: 30, opacity: .35 }}>🍔</span>}
            </div>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#1a1a1a', marginTop: 7, lineHeight: 1.25 }}>{p.nombre}</div>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#E63946', marginTop: 2 }}>{fmt(p.precio)}</div>
          </button>
        ))}
      </div>
    </section>
  )
}

function ProductoCard({ producto, onClick, agotado = false, dondeAgotado }) {
  const tieneOpciones = (producto.grupos || []).length > 0
    || (producto.componentes || []).some(c => (c.grupos || []).length > 0)
  return (
    <button className={`mp-card${agotado ? ' mp-card-agotado' : ''}`} onClick={onClick}>
      {agotado && (
        <div className="mp-card-cinta">
          Hoy no hay{dondeAgotado ? ` en ${dondeAgotado}` : ''}
        </div>
      )}
      <div className="mp-card-info">
        <div className="mp-card-nombre">{producto.nombre}</div>
        {producto.descripcion && (
          <div className="mp-card-descripcion">{producto.descripcion}</div>
        )}
        <div className="mp-card-precio-row">
          <span className="mp-card-precio">{fmt(producto.precio)}</span>
          {tieneOpciones && <span className="mp-card-personaliza">Personalizable</span>}
        </div>
      </div>
      <div className="mp-card-foto">
        {producto.imagen_url ? (
          <img src={producto.imagen_url} alt={producto.nombre} loading="lazy" />
        ) : (
          <div className="mp-card-foto-placeholder">🌭</div>
        )}
      </div>
    </button>
  )
}

function ProductoModal({ producto, onClose, onAgregar, abierto, reglasChoque = [], extrasFav = {}, ofertaCombo = null, onCambiarA = null, qtyInicial = 1 }) {
  const [qty, setQty] = useState(qtyInicial)
  // «¿Lo hacés combo?» (Cesar, 23-nov-2026): al añadir un hot dog suelto que
  // tiene su combo, se ofrece UNA vez pasar al combo (papas + bebida).
  const [ofertaVista, setOfertaVista] = useState(false)
  const [nota, setNota] = useState('')
  // sel: { [grupoId]: [ {id,nombre,precio_extra}, ... ] }
  const [sel, setSel] = useState({})
  const [intento, setIntento] = useState(false)
  // Acordeón: un grupo abierto a la vez. Arrancan TODOS cerrados — con combos
  // de varios hot dogs la lista se hacía larguísima y la gente se perdía
  // scroleando sin saber qué le faltaba.
  const [grupoAbierto, setGrupoAbierto] = useState(null)

  // Un combo puede traer sus opciones en dos formatos y hay que soportar los dos:
  //  · producto.grupos      → opciones del ítem (formato original)
  //  · producto.componentes → un bloque de opciones por cada parte del combo (2 hamburguesas,
  //    2 papas, 2 bebidas), cada una personalizable por separado.
  // Se aplanan a una sola lista con id compuesto "idx:grupoId" para que el resto de la lógica
  // (selección, mínimos, faltantes, precio) siga funcionando igual.
  // Orden por combo (Cesar, 9-nov-2026): producto → papas → bebida. La bebida
  // viene colgada del hot dog / hamburguesa y las papas son otro componente;
  // se emparejan en orden (1.er producto con bebida ↔ 1.as papas con
  // «Agrandado»), y las papas se muestran entre el producto y su bebida. Así
  // la persona ve el agrandado ANTES de escoger bebida. `pareja` dice a qué
  // bebida le toca el agrandado marcado en cada papas.
  const armado = useMemo(() => {
    const base = (producto.grupos || []).map(g => ({ ...g, _seccion: null }))
    const comps = producto.componentes || []
    const repes = {}
    comps.forEach(c => { repes[c.nombre] = (repes[c.nombre] || 0) + 1 })
    const vistos = {}
    const titulos = comps.map(c => {
      vistos[c.nombre] = (vistos[c.nombre] || 0) + 1
      return repes[c.nombre] > 1 ? `${c.nombre} ${vistos[c.nombre]}` : c.nombre
    })
    const esDeBebida = (g) => /bebida/i.test(g?.nombre || '')
    const conBebida = comps.map((c, i) => (c.grupos || []).some(g => esDeBebida(g) && !/agrandado|cambio/i.test(g.nombre)) ? i : -1).filter(i => i >= 0)
    const conAgrandado = comps.map((c, i) => (c.grupos || []).some(g => !esDeBebida(g) &&
      (g.opciones || []).some(o => /agrandado/i.test(o?.nombre || ''))) ? i : -1).filter(i => i >= 0 && !conBebida.includes(i))
    const pareja = {}       // papasIdx -> productoIdx
    const papasDe = {}      // productoIdx -> papasIdx
    conBebida.forEach((pi, k) => { if (conAgrandado[k] != null) { pareja[conAgrandado[k]] = pi; papasDe[pi] = conAgrandado[k] } })
    const mapear = (i, seccion) => (comps[i].grupos || []).map(g => ({ ...g, id: `${i}:${g.id}`, _seccion: seccion }))
    const deComponentes = []
    comps.forEach((c, i) => {
      if (pareja[i] != null) return   // ya salió junto a su producto
      if (papasDe[i] == null) { deComponentes.push(...mapear(i, titulos[i])); return }
      const propios = mapear(i, titulos[i])
      deComponentes.push(...propios.filter(g => !esDeBebida(g)))
      deComponentes.push(...mapear(papasDe[i], titulos[i]))
      deComponentes.push(...propios.filter(g => esDeBebida(g)))
    })
    return { lista: [...base, ...deComponentes], pareja }
  }, [producto])
  const grupos = armado.lista

  const esUnico = (g) => (g.max === 1) || g.tipo === 'unico' || g.tipo === 'single'
  const minDe = (g) => g.obligatorio ? Math.max(1, Number(g.min) || 0) : (Number(g.min) || 0)

  /* ── Bebida del combo: un solo menú, y nunca vidrio ────────────────────
     Cada bebida del combo trae DOS grupos: "Bebida" (las 3 gratis) y "Bebida
     Agrandado" (las de $1.75). Acá se mostraban los dos sueltos, así que el
     cliente podía elegir en ambos y se comandaban las dos — 26 bebidas de más
     entre el 31-ago y el 3-sep, y en el Burger Duo el KDS veía 3 donde van 2.
     La caja ya resolvía esto en ComboModal; esta pantalla nunca tuvo la regla.

     A diferencia del POS, acá el agrandado se resuelve POR COMPONENTE: en un
     Burger Duo se puede agrandar una bebida y dejar la otra normal.

     El vidrio no se ofrece nunca: esta pantalla es solo domicilio y el vidrio
     no sale de la sucursal. Las demás de $1.75 (lata) sí se ofrecen. */
  const claveComp = (g) => { const m = /^(\d+):/.exec(String(g.id)); return m ? m[1] : 'base' }
  const esGrupoAgrandado = (g) => /agrandado/i.test(g?.nombre || '')
  const esOpcionAgrandado = (op) => /agrandado/i.test(op?.nombre || '')
  // «Cambio de bebida» (+$0.50, 9-nov-2026, Cesar): misma lógica que el
  // agrandado. Al marcarlo en la bebida de un componente, ese grupo deja de
  // ofrecer las 3 incluidas y aparece «Cambio de Bebida» (latas, tés, Kinley,
  // sin costo: el $0.50 ya va en la opción), obligatorio.
  const esGrupoCambio = (g) => /^cambio de bebida$/i.test(String(g?.nombre || '').trim())
  const esOpcionCambio = (op) => /^cambio de bebida$/i.test(String(op?.nombre || '').trim())
  const esGrupoBebida = (g) => /bebida/i.test(g?.nombre || '') && !esGrupoAgrandado(g) && !esGrupoCambio(g)
  const esVidrio = (op) => /vidrio/i.test(op?.nombre || '')

  // Qué componentes quedaron agrandados. Hay dos vías vivas y ambas valen: la
  // opción "Agrandado Papa y Bebida" dentro del propio grupo de bebida, y
  // "Agrandado Combo" en las papas. Los agrandados marcados fuera de una bebida
  // se reparten en orden entre las bebidas que no tengan el suyo, para que
  // marcar uno en las papas no agrande las dos del Duo.
  const compsAgrandados = useMemo(() => {
    const bebidas = []
    grupos.forEach(g => { if (esGrupoBebida(g) && !bebidas.includes(claveComp(g))) bebidas.push(claveComp(g)) })
    const propios = new Set()
    let externos = 0
    grupos.forEach(g => {
      if (esGrupoAgrandado(g)) return
      const marcados = (sel[g.id] || []).filter(esOpcionAgrandado).length
      if (!marcados) return
      if (esGrupoBebida(g)) propios.add(claveComp(g))
      else if (armado.pareja[claveComp(g)] != null) propios.add(String(armado.pareja[claveComp(g)]))
      else externos += marcados
    })
    const restantes = bebidas.filter(c => !propios.has(c)).slice(0, externos)
    return new Set([...propios, ...restantes])
  }, [grupos, sel])

  const tieneGrupoAgrandado = (comp) => grupos.some(g => esGrupoAgrandado(g) && claveComp(g) === comp)
  // Al agrandar, el grupo de bebida normal deja de ofrecer bebidas — pero sigue
  // mostrando su propia opción de agrandado, o quien la marcó no podría soltarla.
  const soloAgrandado = (g) =>
    esGrupoBebida(g) && compsAgrandados.has(claveComp(g)) && tieneGrupoAgrandado(claveComp(g))

  // Componentes con «Cambio de bebida» marcado (y no agrandados: el agrandado manda).
  const compsCambio = useMemo(() => {
    const s = new Set()
    grupos.forEach(g => {
      if (esGrupoBebida(g) && (sel[g.id] || []).some(esOpcionCambio) && !compsAgrandados.has(claveComp(g))) s.add(claveComp(g))
    })
    return s
  }, [grupos, sel, compsAgrandados])
  // Los sabores del cambio se dibujan DENTRO del grupo «Bebida», debajo de la
  // opción «Cambio de bebida» (Cesar, 9-nov: como grupo aparte quedaba cerrado
  // más abajo y la gente no encontraba dónde escoger el sabor). El grupo sigue
  // existiendo para validar, cobrar y comandar; solo no se dibuja suelto.
  const grupoCambioDe = (g) => grupos.find(x => esGrupoCambio(x) && claveComp(x) === claveComp(g)) || null
  const grupoBebidaDe = (g) => grupos.find(x => esGrupoBebida(x) && claveComp(x) === claveComp(g)) || null
  const padreDe = (gid) => {
    const g = grupos.find(x => x.id === gid)
    return g && esGrupoCambio(g) ? (grupoBebidaDe(g)?.id ?? gid) : gid
  }

  /* ── Choques declarados desde el ERP ───────────────────────────────────
     Un par de opciones que no pueden ir juntas. Al elegir una, la otra deja
     de ofrecerse; al soltarla, vuelve. Se bloquea solo la que NO está
     elegida, para que dos opciones ya marcadas no se tapen entre sí y el
     cliente quede sin poder soltar ninguna.
     Las reglas sin `item` valen en todo el menú; las demás, solo en el suyo. */
  const bloqueadosPorRegla = useMemo(() => {
    const relevantes = (reglasChoque || []).filter(r => !r.item || r.item === producto.id)
    if (relevantes.length === 0) return new Set()
    const elegidas = new Set(Object.values(sel).flat().map(o => o.id))
    const bloq = new Set()
    for (const r of relevantes) {
      if (elegidas.has(r.a) && !elegidas.has(r.b)) bloq.add(r.b)
      if (elegidas.has(r.b) && !elegidas.has(r.a)) bloq.add(r.a)
    }
    return bloq
  }, [reglasChoque, producto.id, sel])

  const opcionesVisibles = (g) => {
    let ops = g.opciones || []
    if (soloAgrandado(g)) ops = ops.filter(esOpcionAgrandado)
    return ops.filter(op => !esVidrio(op) && !bloqueadosPorRegla.has(op.id))
  }
  const grupoOculto = (g) =>
    (esGrupoAgrandado(g) && !compsAgrandados.has(claveComp(g))) ||
    (esGrupoCambio(g) && !compsCambio.has(claveComp(g))) ||
    opcionesVisibles(g).length === 0

  // Lo que se ve, se exige y se cobra. Un grupo oculto no bloquea el botón ni
  // aporta precio, y una selección que dejó de ser visible (se agrandó después
  // de elegir) no viaja a la comanda.
  const gruposVisibles = useMemo(() => grupos.filter(g => !grupoOculto(g)), [grupos, sel])
  const idsVisibles = useMemo(() => {
    const m = new Map()
    gruposVisibles.forEach(g => m.set(g.id, new Set(opcionesVisibles(g).map(o => o.id))))
    return m
  }, [gruposVisibles, sel])
  // Cuántas opciones VÁLIDAS tiene elegidas el grupo. Si el cliente eligió una
  // bebida y después agrandó desde las papas, esa selección dejó de valer y el
  // grupo tiene que volver a pedirse — con `sel[g.id].length` a secas se daba
  // por completo y el pedido salía sin bebida.
  const cuentaDe = (g) => (sel[g.id] || []).filter(o => idsVisibles.get(g.id)?.has(o.id)).length
  // El grupo del agrandado solo se muestra cuando hay un agrandado marcado, y
  // en ese caso elegir el sabor es obligatorio: es la bebida que reemplaza a la
  // incluida, y sin ella no se descuenta ningún insumo.
  const minEfectivo = (g) => (esGrupoAgrandado(g) || esGrupoCambio(g)) ? Math.max(1, minDe(g)) : minDe(g)

  // El siguiente grupo al que conviene llevar a la persona: el primero que
  // todavía no cumple su mínimo.
  const siguientePendiente = (desdeId) => {
    const i = gruposVisibles.findIndex(g => g.id === desdeId)
    const resto = [...gruposVisibles.slice(i + 1), ...gruposVisibles.slice(0, Math.max(0, i))]
    const id = resto.find(g => cuentaDe(g) < minEfectivo(g))?.id ?? null
    return id ? padreDe(id) : null
  }

  // «Con Todo» / «Sin Nada» (9-nov-2026, Cesar): al elegir uno se desmarcan y
  // bloquean los complementos gratis del grupo (ketchup, mayonesa, cebolla…),
  // porque ya están incluidos o no van. Los extras con precio (jalapeños,
  // tocino, costra de queso) se pueden seguir agregando.
  const esTodoNada = (op) => /^(con todo|sin nada)$/i.test(String(op?.nombre || '').trim())
  const esBaseGratis = (op) => !(Number(op?.precio_extra) > 0) && !esTodoNada(op)
  const todoNadaDe = (g) => (sel[g.id] || []).find(esTodoNada) || null

  const toggle = (g, op) => {
    setSel(prev => {
      const actual = prev[g.id] || []
      const ya = actual.some(x => x.id === op.id)
      let next
      if (esUnico(g)) {
        next = ya ? [] : [op]
      } else if (ya) {
        next = actual.filter(x => x.id !== op.id)
      } else if (esTodoNada(op)) {
        next = [...actual.filter(x => !esBaseGratis(x) && !esTodoNada(x)), op]
      } else {
        if (esBaseGratis(op) && actual.some(esTodoNada)) return prev  // bloqueado por Con Todo / Sin Nada
        if (g.max && actual.length >= g.max) return prev  // tope alcanzado
        next = [...actual, op]
      }
      return { ...prev, [g.id]: next }
    })
    // En los de una sola opción ya no hay nada más que hacer ahí: se cierra y
    // se abre el siguiente que falte, para no obligar a buscarlo scroleando.
    // Al tocar «Cambio de bebida» el grupo se queda abierto: falta el sabor.
    // Al escoger el sabor se cierra la bebida y se abre lo siguiente.
    const yaElegida = (sel[g.id] || []).some(x => x.id === op.id)
    if (esOpcionCambio(op) && !yaElegida) return
    if (esUnico(g)) {
      const propio = padreDe(g.id)
      setTimeout(() => setGrupoAbierto(a => (a === propio ? siguientePendiente(g.id) : a)), 180)
    }
  }

  // Botón «Agrandar papa y bebida». Al prenderlo se abre la «Bebida premium»
  // de su combo; al apagarlo se borra la premium elegida, para que no quede
  // nada a medias (vuelve a pedir la bebida normal).
  const alternarAgrandado = (g, op, on) => {
    const comp = armado.pareja[claveComp(g)] != null ? String(armado.pareja[claveComp(g)]) : null
    const premium = comp != null ? grupos.find(x => esGrupoAgrandado(x) && claveComp(x) === comp) : null
    // Bebida normal, cambio y premium de ese combo arrancan de cero en cada
    // cambio: nada elegido antes reaparece solo (ni se cobra) al quitar el agrandado.
    const deBebida = comp != null ? grupos.filter(x => claveComp(x) === comp &&
      (esGrupoBebida(x) || esGrupoCambio(x) || esGrupoAgrandado(x))) : []
    setSel(prev => {
      const actual = prev[g.id] || []
      const next = { ...prev, [g.id]: on ? actual.filter(x => x.id !== op.id) : [...actual, op] }
      deBebida.forEach(x => { next[x.id] = [] })
      return next
    })
    if (!on && premium) setTimeout(() => setGrupoAbierto(premium.id), 120)
  }

  // Los grupos que vienen de un componente tienen id "indice:grupoId"; se recupera el índice
  // para saber a qué unidad del combo pertenece cada opción elegida.
  const modsPlanos = useMemo(
    () => Object.entries(sel).flatMap(([grupoId, ops]) => {
      // Solo lo que sigue visible: la bebida elegida antes de agrandar no debe
      // viajar a la comanda ni cobrarse, igual que hace el POS.
      const visibles = idsVisibles.get(grupoId)
      if (!visibles) return []
      const m = /^(\d+):(.+)$/.exec(grupoId)
      const compIdx = m ? Number(m[1]) : null
      return ops.filter(o => visibles.has(o.id)).map(o => ({
        id: o.id, nombre: o.nombre, precio_extra: Number(o.precio_extra) || 0,
        grupoId: m ? m[2] : grupoId, compIdx,
      }))
    }),
    [sel, idsVisibles]
  )
  const extrasUnidad = modsPlanos.reduce((s, m) => s + m.precio_extra, 0)
  const precioTotal = (Number(producto.precio) + extrasUnidad) * qty

  const faltantes = gruposVisibles.filter(g => cuentaDe(g) < minEfectivo(g))

  // Upsell del agrandado (Cesar, 9-nov-2026): si el combo trae papas con
  // «Agrandar papa y bebida» y ninguna está agrandada, al tocar «Añadir» se
  // pregunta UNA vez «¿Agrandamos tu combo?». «Sí» agranda todos y lleva a
  // escoger la bebida premium; «No, gracias» agrega normal y no vuelve a preguntar.
  const [upsell, setUpsell] = useState(null)        // null | 'abierto' | 'visto'
  const agrandables = gruposVisibles
    .filter(g => !esGrupoBebida(g) && !esGrupoAgrandado(g) && !esGrupoCambio(g))
    .map(g => ({ g, op: opcionesVisibles(g).find(esOpcionAgrandado) }))
    .filter(x => x.op)
  const sinAgrandar = agrandables.filter(({ g, op }) => !(sel[g.id] || []).some(o => o.id === op.id))
  const precioAgrandado = agrandables[0] ? Number(agrandables[0].op.precio_extra) || 0 : 0

  const aceptarUpsell = () => {
    setUpsell('aceptado')
    const comps = new Set(sinAgrandar.map(({ g }) =>
      armado.pareja[claveComp(g)] != null ? String(armado.pareja[claveComp(g)]) : null).filter(Boolean))
    setSel(prev => {
      const next = { ...prev }
      sinAgrandar.forEach(({ g, op }) => { next[g.id] = [...(prev[g.id] || []), op] })
      grupos.forEach(x => {
        if (comps.has(claveComp(x)) && (esGrupoBebida(x) || esGrupoCambio(x) || esGrupoAgrandado(x))) next[x.id] = []
      })
      return next
    })
    const primera = grupos.find(x => esGrupoAgrandado(x) && comps.has(claveComp(x)))
    setIntento(false)
    if (primera) setTimeout(() => setGrupoAbierto(primera.id), 120)
  }

  const confirmar = (saltarUpsell = false) => {
    if (faltantes.length > 0) {
      setIntento(true)
      setGrupoAbierto(padreDe(faltantes[0].id))   // llevarlo a lo que falta, no dejarlo buscando
      return
    }
    if (!saltarUpsell && upsell == null && sinAgrandar.length > 0 && sinAgrandar.length === agrandables.length) {
      setUpsell('abierto')
      return
    }
    if (!saltarUpsell && ofertaCombo && onCambiarA && !ofertaVista) {
      setOfertaVista('abierta')
      return
    }
    // Se separan: las opciones del ítem van en `mods`; las de cada unidad del combo viajan
    // agrupadas por componente. Si se mandaran en los dos lados, el servidor cobraría doble.
    const comps = (producto.componentes || []).map((c, i) => ({
      item_id: c.item_id,
      nombre: c.nombre,
      cantidad: Number(c.cantidad) || 1,
      mods: modsPlanos.filter(m => m.compIdx === i),
    })).filter(c => c.mods.length > 0)
    // Cómo se aceptó el agrandado: desde la pregunta al añadir o tocando el botón.
    const algunoAgrandado = agrandables.some(({ g, op }) => (sel[g.id] || []).some(o => o.id === op.id))
    const agrandadoVia = !algunoAgrandado ? null : upsell === 'aceptado' ? 'pregunta' : 'boton'
    onAgregar(qty, nota, modsPlanos.filter(m => m.compIdx == null), comps, agrandadoVia)
  }

  return (
    <div className="mp-modal-overlay" onClick={onClose}>
      <div className="mp-modal" onClick={e => e.stopPropagation()}>
        <button className="mp-modal-close" onClick={onClose}>×</button>

        <div className="mp-modal-hero">
          {producto.imagen_url ? (
            <img src={producto.imagen_url} alt={producto.nombre} />
          ) : (
            <div className="mp-modal-hero-placeholder">🌭</div>
          )}
        </div>

        <div className="mp-modal-body">
          <h2 className="mp-modal-nombre">{producto.nombre}</h2>
          {producto.descripcion && (
            <p className="mp-modal-descripcion">{producto.descripcion}</p>
          )}
          <div className="mp-modal-precio">{fmt(producto.precio)}</div>

          {/* GRUPOS DE MODIFICADORES */}
          {gruposVisibles.map((g, gi) => {
            if (esGrupoCambio(g)) return null   // se dibuja dentro de su «Bebida»
            // Sabores del cambio, si este grupo de bebida lo tiene marcado.
            const gc = esGrupoBebida(g) && compsCambio.has(claveComp(g)) ? grupoCambioDe(g) : null
            const gcVisible = gc && gruposVisibles.some(x => x.id === gc.id) ? gc : null
            const saborCambio = gcVisible ? (sel[gcVisible.id] || []).find(o => idsVisibles.get(gcVisible.id)?.has(o.id)) : null
            const faltaSabor = !!gcVisible && !saborCambio
            const cuenta = cuentaDe(g)
            const incompleto = intento && (cuenta < minEfectivo(g) || faltaSabor)
            const listo = cuenta >= minEfectivo(g) && cuenta > 0 && !faltaSabor
            const estaAbierto = grupoAbierto === g.id
            const elegidas = (sel[g.id] || []).filter(o => idsVisibles.get(g.id)?.has(o.id)).map(o => o.nombre).join(', ')
              + (gcVisible ? (saborCambio ? ` · ${saborCambio.nombre}` : ' · falta el sabor') : '')
            // Encabezado al empezar cada parte del combo ("Hamburguesa 1", "Bebida 2"), para
            // que se entienda a cuál de las unidades pertenecen las opciones de abajo.
            const abreSeccion = g._seccion && (gi === 0 || gruposVisibles[gi - 1]._seccion !== g._seccion)
            // El agrandado ($1.25) sale como botón propio debajo de las salsas,
            // no escondido entre ketchup y mayonesa.
            const opAgrandado = !esGrupoBebida(g) && !esGrupoAgrandado(g)
              ? opcionesVisibles(g).find(esOpcionAgrandado) : null
            const agrandadoOn = opAgrandado && (sel[g.id] || []).some(x => x.id === opAgrandado.id)
            const esPremium = esGrupoAgrandado(g)
            return (
              <Fragment key={g.id}>
              {abreSeccion && <div className="mp-comp-seccion">{g._seccion}</div>}
              <div className={`mp-grupo ${incompleto ? 'error' : ''} ${estaAbierto ? 'abierto' : ''}`}>
                <button type="button" className="mp-grupo-head"
                        aria-expanded={estaAbierto}
                        onClick={() => setGrupoAbierto(a => (a === g.id ? null : g.id))}>
                  <span className="mp-grupo-check" aria-hidden="true">
                    {listo ? '✓' : minEfectivo(g) > 0 ? '' : '+'}
                  </span>
                  <span className="mp-grupo-textos">
                    <span className="mp-grupo-nombre">
                      {esPremium ? 'Bebida premium' : g.nombre}
                      {esPremium && (
                        <span style={{ fontSize: 11, fontWeight: 600, background: '#EAF3DE', color: '#27500A',
                                       padding: '2px 7px', borderRadius: 8, marginLeft: 6, whiteSpace: 'nowrap' }}>
                          incluida en el agrandado
                        </span>
                      )}
                    </span>
                    {/* Cerrado, el resumen dice qué se eligió o qué falta: así no
                        hay que abrir cada grupo para revisar el pedido. */}
                    <span className="mp-grupo-resumen">
                      {elegidas
                        ? elegidas
                        : minEfectivo(g) > 0
                          ? `Elegí ${minEfectivo(g)}`
                          : g.max > 1 ? `Opcional · hasta ${g.max}` : 'Opcional'}
                    </span>
                  </span>
                  <span className="mp-grupo-flecha" aria-hidden="true">{estaAbierto ? '▲' : '▼'}</span>
                </button>
                <div className="mp-opciones" hidden={!estaAbierto}>
                  {opcionesVisibles(g).filter(op => op !== opAgrandado).map((op, _i, lista) => {
                    // «⭐ El favorito» / «⭐ Popular»: los 2 extras con precio más
                    // elegidos de ESTE grupo en 30 días (datos reales, ≥20 veces).
                    const ranking = lista
                      .filter(o => Number(o.precio_extra) > 0 && !esOpcionAgrandado(o) && !esOpcionCambio(o) && Number(extrasFav[o.id]) >= 20)
                      .sort((a, b) => Number(extrasFav[b.id]) - Number(extrasFav[a.id]))
                    const medalla = ranking[0]?.id === op.id ? '⭐ El favorito'
                      : ranking[1]?.id === op.id ? '⭐ Popular' : null
                    const activa = (sel[g.id] || []).some(x => x.id === op.id)
                    const tn = !esUnico(g) && todoNadaDe(g)
                    const bloqueada = !activa && tn && esBaseGratis(op)
                    const sabores = activa && esOpcionCambio(op) && gcVisible ? (
                      <div style={{ margin: '6px 0 4px 14px', paddingLeft: 10, borderLeft: '2px solid #F09595' }}>
                        <div style={{ fontSize: 12, color: faltaSabor && intento ? '#b42318' : '#6b5a48', marginBottom: 6 }}>
                          Elegí el sabor
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          {opcionesVisibles(gcVisible).map(s => {
                            const on = saborCambio?.id === s.id
                            return (
                              <button key={s.id} type="button" onClick={() => toggle(gcVisible, s)}
                                      style={{ padding: '8px 10px', borderRadius: 10, fontSize: 13, textAlign: 'left', cursor: 'pointer',
                                               fontFamily: 'inherit', background: on ? '#fdecec' : '#fff',
                                               border: on ? '1.5px solid #E24B4A' : '1px solid #e5ddd3',
                                               color: on ? '#A32D2D' : 'inherit', fontWeight: on ? 600 : 400 }}>
                                {s.nombre}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : null
                    return (
                      <Fragment key={op.id}>
                      <button
                        key={op.id}
                        type="button"
                        disabled={bloqueada}
                        className={`mp-opcion ${activa ? 'active' : ''} ${esUnico(g) ? 'radio' : 'check'}`}
                        style={bloqueada ? { opacity: .45, cursor: 'not-allowed' } : undefined}
                        onClick={() => toggle(g, op)}
                      >
                        <span className="mp-opcion-nombre">
                          {op.nombre}
                          {medalla && (
                            <span style={{ fontSize: 11, fontWeight: 700, background: '#FAEEDA', color: '#633806',
                                           padding: '1px 7px', borderRadius: 7, marginLeft: 6, whiteSpace: 'nowrap' }}>
                              {medalla}
                            </span>
                          )}
                          {op.descripcion && (
                            <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: '#6b5a48', marginTop: 2, lineHeight: 1.35 }}>
                              {op.descripcion}
                            </span>
                          )}
                        </span>
                        {bloqueada && (
                          <span style={{ fontSize: 11.5, color: '#6b5a48' }}>
                            {/sin nada/i.test(tn.nombre) ? 'No lleva' : 'Incluido'}
                          </span>
                        )}
                        {Number(op.precio_extra) > 0 && (
                          <span className="mp-opcion-extra">+{fmt(op.precio_extra)}</span>
                        )}
                      </button>
                      {sabores}
                      </Fragment>
                    )
                  })}
                </div>
                {incompleto && (
                  <div className="mp-grupo-error">
                    {cuenta < minEfectivo(g) ? `Elegí al menos ${minEfectivo(g)}` : 'Elegí el sabor del cambio de bebida'}
                  </div>
                )}
              </div>
              {opAgrandado && (
                <button type="button" onClick={() => alternarAgrandado(g, opAgrandado, agrandadoOn)}
                        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                                 margin: '14px 0 10px', padding: '13px 12px 11px', borderRadius: 12, cursor: 'pointer',
                                 fontFamily: 'inherit', background: '#FAEEDA', color: '#633806',
                                 border: agrandadoOn ? '2px solid #BA7517' : '1.5px solid #EF9F27' }}>
                  <span style={{ position: 'absolute', top: -10, right: 10, background: '#BA7517', color: '#fff',
                                 fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 8 }}>
                    {agrandadoOn ? '✓ Agrandado' : '⭐ Recomendado'}
                  </span>
                  <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: 5, flex: 'none',
                                                    border: agrandadoOn ? '6px solid #BA7517' : '1.5px solid #BA7517', background: '#fff' }} />
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'block', fontWeight: 800, fontSize: 15 }}>Agrandá tu combo</span>
                    <span style={{ display: 'block', fontSize: 12 }}>Papa grande + Coca lata, Coca Zero, Té Lipton o Kinley</span>
                  </span>
                  <span style={{ fontWeight: 800, fontSize: 14, whiteSpace: 'nowrap' }}>solo +{fmt(opAgrandado.precio_extra)}</span>
                </button>
              )}
              </Fragment>
            )
          })}

          {/* NOTA */}
          <div className="mp-modal-nota-wrap">
            <label className="mp-modal-label">Notas para la cocina (opcional)</label>
            <textarea
              className="mp-modal-nota"
              placeholder="Sin cebolla, extra picante, etc."
              value={nota}
              onChange={e => setNota(e.target.value)}
              rows={2}
              maxLength={200}
            />
          </div>

          {/* CANTIDAD + AGREGAR */}
          <div className="mp-modal-footer">
            <div className="mp-qty">
              <button className="mp-qty-btn" onClick={() => setQty(q => Math.max(1, q - 1))} disabled={qty <= 1}>−</button>
              <span className="mp-qty-num">{qty}</span>
              <button className="mp-qty-btn" onClick={() => setQty(q => q + 1)}>+</button>
            </div>
            <button
              className="mp-btn-agregar"
              onClick={() => confirmar()}
            >
              {`Añadir · ${fmt(precioTotal)}`}
            </button>
          </div>
        </div>
        {upsell === 'abierto' && (
          <HojaAgrandar
            n={sinAgrandar.length}
            extra={precioAgrandado * sinAgrandar.length * qty}
            registro={{ oferta: 'agrandar', producto: producto, unidades: sinAgrandar.length, cantidad: qty,
              extra: precioAgrandado * sinAgrandar.length * qty }}
            onSi={aceptarUpsell}
            onNo={() => { setUpsell('visto'); confirmar(true) }}
          />
        )}
        {ofertaVista === 'abierta' && ofertaCombo && (
          <HojaOferta
            titulo="¿Lo hacés combo? 🍟🥤"
            texto="Con papas y bebida sale mejor."
            imagen={ofertaCombo.imagen_url}
            etiqueta="MÁS PEDIDO"
            nombre={ofertaCombo.nombre}
            detalle={ofertaCombo.descripcion}
            extra={(Number(ofertaCombo.precio) - Number(producto.precio)) * qty}
            si={`Sí, hacelo combo · ${fmt(Number(ofertaCombo.precio) * qty)}`}
            no={`No, solo ${qty > 1 ? 'los' : 'el'} ${producto.nombre}`}
            registro={{ oferta: 'combo', producto: producto, unidades: 1, cantidad: qty,
              extra: (Number(ofertaCombo.precio) - Number(producto.precio)) * qty }}
            onSi={() => onCambiarA(ofertaCombo, qty)}
            onNo={() => { setOfertaVista('visto'); confirmar(true) }}
          />
        )}
      </div>
    </div>
  )
}

// ── Registro de las hojas de oferta (23-nov-2026) ─────────────────
// Guarda cuándo se muestra cada hoja y qué responde el cliente, para medir la
// tasa real de aceptación (vista v_menu_ofertas_tasa). Nunca bloquea al cliente.
function sesionOfertas() {
  try {
    let id = sessionStorage.getItem('fd_ofertas_sesion')
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('fd_ofertas_sesion', id) }
    return id
  } catch { return null }
}
function registrarOferta(registro, evento) {
  if (!registro) return
  try {
    db.rpc('menu_oferta_evento', {
      p_sesion: sesionOfertas(), p_oferta: registro.oferta, p_evento: evento,
      p_producto_id: registro.producto?.id || null, p_producto_nombre: registro.producto?.nombre || null,
      p_unidades: registro.unidades ?? null, p_cantidad: registro.cantidad ?? null,
      p_extra: Math.round(Number(registro.extra || 0) * 100) / 100,
    }).then(() => {}, () => {})
  } catch { /* sin registro no pasa nada */ }
}
// Envuelve las respuestas: registra 'mostrada' una vez y luego 'si' / 'no'.
function useRegistroOferta(registro, onSi, onNo) {
  const contestada = useRef(false)
  useEffect(() => { registrarOferta(registro, 'mostrada') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const si = () => { if (!contestada.current) { contestada.current = true; registrarOferta(registro, 'si') } onSi && onSi() }
  const no = () => { if (!contestada.current) { contestada.current = true; registrarOferta(registro, 'no') } onNo && onNo() }
  return [si, no]
}

// ── «¿Lo agrandamos?» con fotos reales (Cesar, 24-nov-2026) ─────────
// Antes → después: papa + Coca 300 ml  →  doble papa + Coca lata.
// Imágenes recortadas sin fondo en /public/ofertas (agr-*.webp).
const AGR_CSS = `
.agr-velo{position:fixed;inset:0;background:rgba(17,12,8,.5);z-index:5000;display:flex;align-items:flex-end;justify-content:center}
.agr-sh{background:#fff;width:min(520px,100%);border-radius:24px 24px 0 0;padding:10px 20px 22px;box-sizing:border-box;box-shadow:0 -6px 20px rgba(0,0,0,.2)}
.agr-grab{width:36px;height:4px;border-radius:2px;background:#E2DED8;margin:0 auto 16px}
.agr-sh h3{margin:0;font-size:22px;line-height:1.2;font-weight:800;letter-spacing:-.4px;color:#1A1410}
.agr-sh p{margin:4px 0 16px;font-size:14px;color:#7A6F66}
.agr-cmp,.agr-cap{display:grid;grid-template-columns:1fr 1.75fr;gap:10px;position:relative}
.agr-t{position:relative;height:128px;border-radius:18px;background:#F5F2EE;display:flex;align-items:flex-end;justify-content:center;padding:0 12px 14px;overflow:hidden}
.agr-t.up{background:#FFF3EF;box-shadow:inset 0 0 0 1.5px #E24B4A}
.agr-t img{display:block;filter:drop-shadow(0 5px 5px rgba(60,30,10,.16))}
.agr-a .pa{height:44px;margin-right:4px}.agr-a .bo{height:80px}
.agr-b .pa1{height:50px;position:relative;z-index:1}.agr-b .pa2{height:50px;margin-left:-26px;transform:translateY(-6px)}.agr-b .la{height:90px;margin-left:8px;position:relative;z-index:2}
.agr-cap{margin-top:8px}
.agr-cap div{font-size:12.5px;line-height:1.3;color:#1A1410;font-weight:600}
.agr-cap span{display:block;font-size:10.5px;letter-spacing:.6px;text-transform:uppercase;color:#A39A92;font-weight:700;margin-bottom:1px}
.agr-cap .r span{color:#E24B4A}
.agr-arr{position:absolute;left:calc((100% - 10px) * 0.3636 + 5px - 14px);top:50px;width:28px;height:28px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.14);display:grid;place-items:center;z-index:2}
.agr-x2{position:absolute;top:10px;left:10px;font-size:11px;font-weight:800;color:#7A6F66;background:#fff;border-radius:999px;padding:2px 7px}
.up .agr-x2{color:#E24B4A}
.agr-cta{margin-top:18px;width:100%;height:54px;border:0;border-radius:16px;background:#E24B4A;color:#fff;font-family:inherit;font-size:16px;font-weight:700;line-height:1;display:flex;align-items:center;justify-content:space-between;padding:0 18px;cursor:pointer}
.agr-cta b{font-weight:800;letter-spacing:-.2px}
.agr-no{display:block;width:100%;margin-top:6px;height:40px;border:0;background:none;color:#7A6F66;font-family:inherit;font-size:14px;font-weight:500;cursor:pointer}
.agr-b img{opacity:0;animation:agrIn .5s cubic-bezier(.2,.8,.2,1) forwards}
.agr-b .pa2{animation-delay:.25s}.agr-b .pa1{animation-delay:.38s}.agr-b .la{animation-delay:.5s}
.agr-arr svg{animation:agrNudge .6s ease .1s both}
@keyframes agrIn{from{opacity:0;translate:0 10px}to{opacity:1;translate:0 0}}
@keyframes agrNudge{0%{transform:translateX(-4px);opacity:0}100%{transform:none;opacity:1}}
`
function HojaAgrandar({ n = 1, extra, registro, onSi: onSiProp, onNo: onNoProp }) {
  const [onSi, onNo] = useRegistroOferta(registro, onSiProp, onNoProp)
  const x2 = n > 1 ? <span className="agr-x2">×{n}</span> : null
  return (
    <div className="agr-velo" onClick={onNo}>
      <style>{AGR_CSS}</style>
      <div className="agr-sh" onClick={e => e.stopPropagation()}>
        <div className="agr-grab" />
        <h3>¿Lo agrandamos?</h3>
        <p>{n > 1 ? `Doble papa y lata fría para los ${n} combos.` : 'Te lo dejamos con el doble de papa y lata fría.'}</p>
        <div className="agr-cmp">
          <div className="agr-t agr-a">{x2}
            <img className="pa" src="/ofertas/agr-papas.webp" alt="Papa" />
            <img className="bo" src="/ofertas/agr-botella.webp" alt="Coca 300 ml" />
          </div>
          <div className="agr-arr">
            <svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 7h9M7.5 3l4 4-4 4" fill="none" stroke="#E24B4A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <div className="agr-t agr-b up">{x2}
            <img className="pa1" src="/ofertas/agr-papas.webp" alt="Papa" />
            <img className="pa2" src="/ofertas/agr-papas.webp" alt="" />
            <img className="la" src="/ofertas/agr-lata.webp" alt="Coca lata" />
          </div>
        </div>
        <div className="agr-cap">
          <div><span>Tu combo</span>Papa · Coca 300 ml</div>
          <div className="r"><span>Agrandado</span>Doble papa · Coca lata</div>
        </div>
        <button type="button" className="agr-cta" onClick={onSi}><span>Agrandar</span><b>+ {fmt(extra)}</b></button>
        <button type="button" className="agr-no" onClick={onNo}>No, gracias</button>
      </div>
    </div>
  )
}

// ── Hoja de oferta al añadir (agrandar / hacer combo) ───────────────
// Sube desde abajo justo cuando el cliente ya decidió. Un toque para aceptar,
// otro para seguir igual; tocar afuera cuenta como «no».
function HojaOferta({ titulo, texto, imagen, etiqueta, nombre, detalle, extra, si, no, registro, onSi: onSiProp, onNo: onNoProp }) {
  const [onSi, onNo] = useRegistroOferta(registro, onSiProp, onNoProp)
  return (
    <div onClick={onNo}
         style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 5000,
                  display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()}
           style={{ background: '#fff', width: 'min(520px, 100%)', borderRadius: '20px 20px 0 0',
                    padding: '18px 16px 22px', boxSizing: 'border-box', boxShadow: '0 -6px 20px rgba(0,0,0,.2)' }}>
        <div style={{ fontSize: 19, fontWeight: 800, color: '#1f1a16' }}>{titulo}</div>
        <div style={{ fontSize: 13.5, color: '#6b5a48', margin: '4px 0 12px', lineHeight: 1.4 }}>{texto}</div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', border: '2px solid #E24B4A', borderRadius: 14,
                      padding: 10, background: '#fff5f5' }}>
          {imagen
            ? <img src={imagen} alt="" style={{ width: 76, height: 76, objectFit: 'cover', borderRadius: 10, flex: '0 0 76px' }} />
            : <div style={{ width: 76, height: 76, borderRadius: 10, background: '#f3f3f3', display: 'grid', placeItems: 'center', fontSize: 30 }}>🍟</div>}
          <div style={{ minWidth: 0 }}>
            {etiqueta && <span style={{ display: 'inline-block', background: '#E24B4A', color: '#fff', fontSize: 10.5, fontWeight: 800,
                                        borderRadius: 999, padding: '2px 8px', marginBottom: 4 }}>{etiqueta}</span>}
            <div style={{ fontWeight: 800, fontSize: 14.5, color: '#1f1a16' }}>{nombre}</div>
            {detalle && <div style={{ fontSize: 12, color: '#6b5a48', marginTop: 2 }}>{detalle}</div>}
            <div style={{ fontSize: 22, fontWeight: 900, color: '#E24B4A', marginTop: 4 }}>+ {fmt(extra)}</div>
          </div>
        </div>
        <button type="button" onClick={onSi}
                style={{ width: '100%', padding: 14, marginTop: 12, border: 'none', borderRadius: 14, background: '#E24B4A',
                         color: '#fff', fontWeight: 800, fontSize: 16, cursor: 'pointer', fontFamily: 'inherit' }}>
          {si}
        </button>
        <button type="button" onClick={onNo}
                style={{ width: '100%', padding: 10, marginTop: 4, border: 'none', background: 'none',
                         color: '#6b5a48', fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
          {no}
        </button>
      </div>
    </div>
  )
}

// ── Desglose de lo elegido en un combo ──────────────────────────────
// Cuando el combo se arma por componentes (3 hot dogs, 3 papas, 3 bebidas), lo que el cliente
// eligió NO está en `mods` sino dentro de cada componente. Si no se pinta, el carrito muestra
// solo el nombre del combo y el cliente no puede verificar su orden.
// Numera igual que el modal de armado: "Hot Dog 1", "Hot Dog 2"… solo si el nombre se repite.
function numerarComponentes(comps = []) {
  const repes = {}
  comps.forEach(c => { repes[c.nombre] = (repes[c.nombre] || 0) + 1 })
  const vistos = {}
  return comps.map(c => {
    vistos[c.nombre] = (vistos[c.nombre] || 0) + 1
    return { ...c, titulo: repes[c.nombre] > 1 ? `${c.nombre} ${vistos[c.nombre]}` : c.nombre }
  })
}

function DetalleComponentes({ comps }) {
  const lista = numerarComponentes(comps).filter(c => (c.mods || []).length > 0)
  if (lista.length === 0) return null
  return (
    <>
      {lista.map((c, i) => (
        <div key={i} className="mp-linea-comp">
          <div className="mp-linea-comp-titulo">{c.titulo}</div>
          {(c.mods || []).map((m, j) => (
            <div key={j} className="mp-linea-mod">
              + {m.nombre}{Number(m.precio_extra) > 0 ? ` (${fmt(m.precio_extra)})` : ''}
            </div>
          ))}
        </div>
      ))}
    </>
  )
}

// Mismo desglose en texto plano, para el mensaje de WhatsApp.
function lineaPedidoTexto(it) {
  const partes = [`• ${it.qty}x ${it.nombre}`]
  if (it.nota) partes.push(`   📝 ${it.nota}`)
  for (const m of (it.mods || [])) partes.push(`   + ${m.nombre}`)
  for (const c of numerarComponentes(it.comps || [])) {
    if (!(c.mods || []).length) continue
    partes.push(`   ${c.titulo}: ${c.mods.map(m => m.nombre).join(', ')}`)
  }
  return partes.join('\n')
}

function CarritoDrawer({ items, total, onClose, onUpdate, onCheckout, reglas,
                        problemasDe = () => [], dondeAgotado,
                        onCambiar = () => {}, onQuitarLinea = () => {},
                        sugerencias = [], onSugerencia = () => {},
                        ofertaDuo = null, onAceptarDuo = () => {}, cupon = null,
                        regalo = null, regaloBloqueado = false }) {
  // Cupón de regreso: se aplica desde $19.99 («$20» en los textos, así el Burger Box cuenta).
  const MINIMO_CUPON = 19.99
  // Regalo de bienvenida: Queso Frito gratis desde el mínimo. No se combina con
  // el cupón de $2 (que queda guardado). El servidor lo agrega y descuenta igual.
  const reg = regalo?.regalo || null
  const regaloAplica = !!reg && !regaloBloqueado && total >= Number(reg.minimo || 7.99)
  const cuponAplica = !regaloAplica && !!cupon && total >= Number(cupon.minimo || MINIMO_CUPON)
  const descCupon = cuponAplica ? Number(cupon.monto) || 0 : 0
  const totalNeto = Math.max(0, total - descCupon)
  const problemas = items.map(i => ({ linea: i, p: problemasDe(i) })).filter(x => x.p.length)
  const hayAgotados = problemas.length > 0
  const faltaMinimo = reglas ? Math.max(0, reglas.minimo - total) : 0
  const faltaGratis = reglas ? Math.max(0, reglas.gratisDesde - total) : 0
  const removeLinea = (lineaId) => {
    onUpdate(items.filter(i => i.lineaId !== lineaId))
  }
  const updateQty = (lineaId, delta) => {
    onUpdate(items.map(i => {
      if (i.lineaId !== lineaId) return i
      const nueva = Math.max(0, i.qty + delta)
      return nueva === 0 ? null : { ...i, qty: nueva }
    }).filter(Boolean))
  }

  return (
    <div className="mp-drawer-overlay" onClick={onClose}>
      <div className="mp-drawer" onClick={e => e.stopPropagation()}>
        <div className="mp-drawer-header">
          <button className="mp-drawer-close" onClick={onClose}>×</button>
          <h2>Mi Pedido</h2>
        </div>

        <div className="mp-drawer-body">
          {items.length === 0 ? (
            <div className="mp-drawer-vacio">
              Tu carrito está vacío
            </div>
          ) : (
            items.map(it => (
              <div key={it.lineaId}
                   className={`mp-linea${problemasDe(it).length ? ' mp-linea-agotada' : ''}`}>
                <div className="mp-linea-info">
                  <div className="mp-linea-nombre">{it.nombre}</div>
                  {it.cambioDeNombre && (
                    <div className="mp-linea-cambio">
                      ↪ en vez de {it.cambioDeNombre}
                    </div>
                  )}
                  {(it.cambiosCombo || []).map(x => (
                    <div key={x.de} className="mp-linea-cambio">
                      ↪ {x.aNombre} en vez de {x.deNombre}
                    </div>
                  ))}
                  {problemasDe(it).length > 0 && (
                    <div className="mp-linea-agotada-nota">
                      😔 Falta algo{dondeAgotado ? ` en ${dondeAgotado}` : ''}
                    </div>
                  )}
                  {it.nota && <div className="mp-linea-nota">📝 {it.nota}</div>}
                  {it.mods && it.mods.map((m, i) => (
                    <div key={i} className="mp-linea-mod">
                      + {m.nombre}{Number(m.precio_extra) > 0 ? ` (${fmt(m.precio_extra)})` : ''}
                    </div>
                  ))}
                  <DetalleComponentes comps={it.comps} />
                  <div className="mp-linea-precio">{fmt((it.precio + (it.precioMods || 0)) * it.qty)}</div>
                </div>
                <div className="mp-linea-controles">
                  <button className="mp-qty-btn" onClick={() => updateQty(it.lineaId, -1)}>−</button>
                  <span className="mp-qty-num">{it.qty}</span>
                  <button className="mp-qty-btn" onClick={() => updateQty(it.lineaId, +1)}>+</button>
                  <button className="mp-linea-del" onClick={() => removeLinea(it.lineaId)}>🗑️</button>
                </div>
              </div>
            ))
          )}

          {/* Regalo de bienvenida: la línea gratis (o cuánto falta para usarlo) */}
          {items.length > 0 && reg && (regaloAplica ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1.5px solid #E63946', background: '#FCEBEB',
                          borderRadius: 12, padding: 10, margin: '12px 0 4px', color: '#501313' }}>
              {reg.imagen_url
                ? <img src={reg.imagen_url} alt="" style={{ width: 46, height: 46, borderRadius: 8, objectFit: 'cover', flex: 'none' }} />
                : <span style={{ fontSize: 26 }}>🧀</span>}
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: 14 }}>{reg.nombre}</div>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#E63946', letterSpacing: .3 }}>🎁 TU REGALO DE BIENVENIDA</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: '#999', textDecoration: 'line-through' }}>{fmt(reg.valor)}</div>
                <div style={{ fontWeight: 900, color: '#1D9E75', fontSize: 15 }}>GRATIS</div>
              </div>
            </div>
          ) : regaloBloqueado ? (
            <div style={{ background: '#FAEEDA', border: '1px solid #EF9F27', borderRadius: 12, padding: '10px 12px', margin: '12px 0 4px', color: '#633806', fontSize: 13 }}>
              😔 Hoy se nos terminó el {reg.nombre}{dondeAgotado ? ` en ${dondeAgotado}` : ''}. Tu regalo te queda guardado para otro pedido 🎁
            </div>
          ) : (
            <div style={{ background: '#FCEBEB', border: '1px dashed #E63946', borderRadius: 12, padding: '10px 12px', margin: '12px 0 4px', color: '#501313', fontSize: 13.5 }}>
              Agregá <b>{fmt(Math.max(0, Number(reg.minimo) - total))}</b> más y tu <b>{reg.nombre}</b> va <b>gratis</b> 🎁
            </div>
          ))}

          {/* Primer pedido: le contamos del regalo que viene */}
          {items.length > 0 && !reg && regalo?.programa && regalo.primera_vez !== false && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#FCEBEB', border: '1px solid #F09595',
                          borderRadius: 12, padding: 10, margin: '12px 0 4px', color: '#501313' }}>
              {regalo.imagen_url
                ? <img src={regalo.imagen_url} alt="" style={{ width: 46, height: 46, borderRadius: 8, objectFit: 'cover', flex: 'none' }} />
                : <span style={{ fontSize: 26 }}>🎁</span>}
              <div style={{ fontSize: 13, lineHeight: 1.4 }}>
                🎁 <b>{regalo.primera_vez ? '¡Es tu primer pedido!' : '¿Es tu primer pedido?'}</b> Te regalamos un <b>{regalo.nombre}</b> para tu próxima compra
                <div style={{ fontSize: 11.5, opacity: .85, marginTop: 2 }}>
                  Te llega al entregar este pedido · válido {regalo.dias_validez} días en pedidos desde {fmt(regalo.minimo)}
                </div>
              </div>
            </div>
          )}

          {/* «¿Son dos?» → Burger Duo */}
          {items.length > 0 && ofertaDuo && (
            <div style={{ background: '#FAEEDA', border: '1px solid #EF9F27', borderRadius: 12, padding: 12, margin: '14px 0 4px', color: '#633806' }}>
              <div style={{ fontWeight: 800, fontSize: 14 }}>
                {ofertaDuo.quitar >= 2 ? 'Llevás 2 Freakie Burger: mejor el Burger Duo' : '¿Son dos? Pasate al Burger Duo'}
              </div>
              <div style={{ fontSize: 12.5, margin: '3px 0 9px', lineHeight: 1.4 }}>
                2 hamburguesas + 2 papas + 2 bebidas por {fmt(ofertaDuo.duoPrecio)}
                {ofertaDuo.quitar >= 2 && 2 * ofertaDuo.fbPrecio > ofertaDuo.duoPrecio
                  ? ` (2 Freakie Burger cuestan ${fmt(2 * ofertaDuo.fbPrecio)})` : ''}.
              </div>
              <button type="button" onClick={onAceptarDuo}
                      style={{ border: '1.5px solid #BA7517', background: '#fff', color: '#633806', borderRadius: 9,
                               padding: '7px 12px', fontWeight: 800, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>
                {(() => {
                  const dif = ofertaDuo.duoPrecio - ofertaDuo.quitar * ofertaDuo.fbPrecio
                  return dif > 0 ? `Cambiar al Burger Duo · +${fmt(dif)}`
                    : dif < 0 ? `Cambiar al Burger Duo · ahorrás ${fmt(-dif)}` : 'Cambiar al Burger Duo'
                })()}
              </button>
            </div>
          )}

          {/* «¿Le sumás algo?»: sugerencias de un toque */}
          {items.length > 0 && sugerencias.length > 0 && (
            <div style={{ margin: '16px 0 4px' }}>
              <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 6 }}>¿Le sumás algo?</div>
              {sugerencias.map(p => (
                <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid #eee',
                                         borderRadius: 12, padding: 8, marginTop: 6 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 8, background: '#f5f5f5', overflow: 'hidden', flex: 'none',
                                display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {p.imagen_url ? <img src={p.imagen_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '🍟'}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{p.nombre}</div>
                    <div style={{ fontSize: 13, color: '#E63946', fontWeight: 700 }}>{fmt(p.precio)}</div>
                  </div>
                  <button type="button" onClick={() => onSugerencia(p)} aria-label={`Agregar ${p.nombre}`}
                          style={{ border: '1.5px solid #E63946', color: '#E63946', background: '#fff', borderRadius: 9,
                                   padding: '6px 12px', fontWeight: 800, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
                    + Agregar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="mp-drawer-footer">
            {faltaMinimo > 0 && (
              <div className="mp-falta-minimo">
                Te faltan <b>{fmt(faltaMinimo)}</b> para el pedido mínimo de {fmt(reglas.minimo)} 🛵
              </div>
            )}
            {faltaMinimo === 0 && faltaGratis > 0 && (
              <div className="mp-falta-gratis">
                Agregá <b>{fmt(faltaGratis)}</b> más y el envío te sale <b>gratis</b> 🚀
              </div>
            )}
            {/* Cupón de regreso: ganarlo (barra) o usarlo (descuento) */}
            {faltaMinimo === 0 && !cupon && (() => {
              const falta = Math.max(0, MINIMO_CUPON - total)
              return falta > 0 ? (
                <div style={{ background: '#FAEEDA', border: '1px solid #EF9F27', borderRadius: 12, padding: '10px 12px', marginBottom: 10, color: '#633806' }}>
                  <div style={{ fontSize: 13.5 }}>Pedí <b>{fmt(falta)}</b> más y ganás <b>$2 de descuento</b> en tu próxima compra 🎁</div>
                  <div style={{ height: 8, borderRadius: 6, background: '#fff', overflow: 'hidden', marginTop: 8 }}>
                    <div style={{ width: `${Math.min(100, total / MINIMO_CUPON * 100)}%`, height: '100%', background: '#E63946' }} />
                  </div>
                  <div style={{ fontSize: 11.5, marginTop: 5, opacity: .85 }}>Tenés 21 días para usarlo · válido en pedidos de $20 o más</div>
                </div>
              ) : (
                <div style={{ background: '#EAF3DE', border: '1px solid #97C459', borderRadius: 12, padding: '10px 12px', marginBottom: 10, color: '#27500A' }}>
                  <div style={{ fontSize: 13.5 }}>🎉 <b>¡Listo!</b> Con este pedido ganás <b>$2 de descuento</b> para tu próxima compra</div>
                  <div style={{ fontSize: 11.5, marginTop: 5, opacity: .85 }}>Te llega al entregar tu pedido · tenés 21 días para usarlo en pedidos de $20 o más</div>
                </div>
              )
            })()}
            {faltaMinimo === 0 && cupon && regaloAplica && (
              <div style={{ fontSize: 12, color: '#633806', background: '#FAEEDA', borderRadius: 10, padding: '7px 10px', marginBottom: 8 }}>
                Tus {fmt(cupon.monto)} de descuento no se combinan con el regalo: te quedan guardados para otra compra 🎁
              </div>
            )}
            {faltaMinimo === 0 && cupon && !regaloAplica && (cuponAplica ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#EAF3DE', border: '1px solid #97C459',
                              borderRadius: 12, padding: '10px 12px', marginBottom: 10, color: '#27500A', fontSize: 14 }}>
                  <span>🎁 <b>Cupón aplicado</b><br />
                    <span style={{ fontSize: 11.5 }}>{fmt(descCupon)} de descuento · {Number(cupon.dias) <= 1 ? 'vence hoy' : `vence en ${cupon.dias} días`}</span></span>
                  <b>−{fmt(descCupon)}</b>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#888', marginBottom: 4 }}>
                  <span>Subtotal</span><span>{fmt(total)}</span>
                </div>
              </>
            ) : (
              <div style={{ background: '#FAEEDA', border: '1px solid #EF9F27', borderRadius: 12, padding: '10px 12px', marginBottom: 10, color: '#633806', fontSize: 13.5 }}>
                Te faltan <b>{fmt(Math.max(0, Number(cupon.minimo || MINIMO_CUPON) - total))}</b> para usar tus <b>{fmt(cupon.monto)}</b> de descuento 🎁
                <div style={{ fontSize: 11.5, marginTop: 4, opacity: .85 }}>
                  Válido en pedidos de $20 o más · {Number(cupon.dias) <= 1 ? 'vence hoy' : `vence en ${cupon.dias} días`}
                </div>
              </div>
            ))}
            <RifaLineaCarrito productos={totalNeto} />
            <div className="mp-drawer-total">
              <span>Total</span>
              <span className="mp-drawer-total-num">{fmt(totalNeto)}</span>
            </div>
            {regaloAplica && (
              <div style={{ textAlign: 'right', fontSize: 12.5, color: '#1D9E75', fontWeight: 700, marginTop: -4, marginBottom: 8 }}>
                Te estás ahorrando {fmt(reg.valor)} 🧀
              </div>
            )}
            {problemas.map(({ linea, p }) => (
              <AvisoCambio key={linea.lineaId} problemas={p} dondeAgotado={dondeAgotado}
                           onCambiar={(prob, op) => onCambiar(linea.lineaId, prob, op)}
                           onQuitar={() => onQuitarLinea(linea.lineaId)} />
            ))}
            <button className="mp-btn-checkout" onClick={onCheckout}
                    disabled={faltaMinimo > 0 || hayAgotados}>
              {hayAgotados ? 'Elegí el cambio para seguir'
                : faltaMinimo > 0 ? `Mínimo ${fmt(reglas.minimo)} para pedir`
                : 'Continuar al pedido →'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Confirmación post-pedido ────────────────────────────────────────
// El chat de WhatsApp lo inicia EL CLIENTE hacia nuestro número
// (config_delivery.whatsapp_pedidos): abrir nosotros conversaciones
// nuevas con el mismo texto + link es lo que WhatsApp castiga con
// bloqueos. Con el cliente iniciando, la torre solo responde dentro
// de un chat existente. El link de tracking va acá en pantalla para
// que el seguimiento no dependa de WhatsApp.
function PedidoEnviado({ datos, onClose }) {
  const waNum = String(datos.whatsapp || '').replace(/\D/g, '')
  const items = datos.items || []
  // Pagado con tarjeta: el botón de WhatsApp se queda (sirve para consultar),
  // pero deja de pedir que coordine el pago — ya no hay nada que coordinar.
  const pagado = !!datos.pagado
  // Resumen del pedido para el mensaje de WhatsApp: el cliente manda qué pidió, no solo el número.
  // Incluye el desglose por componente: con los combos armados por partes, el detalle de lo que
  // el cliente eligió vive ahí, no en `mods`. Sin esto el mensaje solo decía "1x Combo Trío".
  const resumen = items.map(lineaPedidoTexto).join('\n')
  const waMsg = pagado
    ? `¡Hola! Soy ${datos.nombre || 'cliente'} 🌭 Ya pagué con tarjeta mi pedido ${datos.numero_orden}`
      + (datos.direccion ? `\n📍 ${datos.direccion}` : '')
    : `¡Hola! Soy ${datos.nombre || 'cliente'} 🌭 Confirmo mi pedido ${datos.numero_orden}`
    + (resumen ? `:\n${resumen}` : '')
    + (datos.total ? `\nTotal: ${fmt(datos.total)}` : '')
    + (datos.direccion ? `\n📍 ${datos.direccion}` : '')
  const trackHref = datos.tracking_token ? `${URL_DELIVERY}/track?t=${datos.tracking_token}` : null
  // 6-nov-2026 (Cesar): el cliente ve con cuánto dijo que paga y su cambio, para que note si se
  // equivocó al escribirlo; y el link de seguimiento va DENTRO del WhatsApp que él nos manda
  // (el chat lo inicia el cliente, así que no hay riesgo de bloqueo por mandar links).
  const efectivo = !pagado && (datos.metodoPago || 'efectivo') === 'efectivo'
  const pagaCon = Number(datos.pagaCon) || 0
  const cambio = pagaCon && datos.total ? Math.max(0, pagaCon - Number(datos.total)) : null
  const lineaPago = !efectivo ? null
    : pagaCon ? `💵 Pago en efectivo con ${fmt(pagaCon)}${cambio != null ? ` · cambio: ${fmt(cambio)}` : ''}`
    : '💵 Pago en efectivo al recibir'
  const waTexto = waMsg
    + (lineaPago ? `\n${lineaPago}` : '')
    + (trackHref ? `\n\n🛵 Aquí puedo darle seguimiento a mi pedido: ${trackHref}` : '')
  const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent(waTexto)}` : null

  return (
    <div className="mp-drawer-overlay" onClick={onClose}>
      <div className="mp-drawer mp-enviado" onClick={e => e.stopPropagation()}>
        <div className="mp-drawer-header">
          <button className="mp-drawer-close" onClick={onClose}>×</button>
          <h2>{pagado ? '¡Pedido pagado! 🌭' : '¡Pedido enviado! 🌭'}</h2>
        </div>
        <div className="mp-drawer-body">
          <div className="mp-enviado-num">
            Tu pedido es el <b>{datos.numero_orden}</b>
            {datos.total ? <> · <b>{fmt(datos.total)}</b></> : null}
          </div>

          <RifaConfirmado trackHref={trackHref}
            productos={Number(datos.total || 0) - (datos.tipo !== 'recoger' ? Number(datos.costoEnvio || 0) : 0)} />

          {lineaPago && (
            <div className="mp-enviado-pagado" style={{ background: '#fff7e0', color: '#7a5a00', borderColor: '#f0d58a' }}>
              {lineaPago}
              {pagaCon && cambio != null && pagaCon < Number(datos.total) && (
                <div style={{ fontSize: 12, marginTop: 4, color: '#b3202c' }}>
                  Ojo: el monto es menor que el total. Si te equivocaste, avisanos por WhatsApp.
                </div>
              )}
            </div>
          )}

          {pagado && (
            <div className="mp-enviado-pagado">
              ✅ Pagado con {datos.pago?.marca || 'tarjeta'}
              {datos.pago?.last4 ? ` ····${datos.pago.last4}` : ''}
              {datos.pago?.comandado === false
                ? ' · te asignamos tienda y te avisamos'
                : ' · ya está en cocina'}
            </div>
          )}

          {/* Detalle de lo que pidió: antes solo se mostraba el número y el total, y el cliente
              no tenía forma de verificar que su orden hubiera quedado bien. */}
          {items.length > 0 && (
            <div className="mp-enviado-detalle">
              {items.map((it, i) => (
                <div key={it.lineaId || i} className="mp-linea">
                  <div className="mp-linea-info">
                    <div className="mp-linea-nombre">{it.qty}x {it.nombre}</div>
                    {it.nota && <div className="mp-linea-nota">📝 {it.nota}</div>}
                    {(it.mods || []).map((m, j) => (
                      <div key={j} className="mp-linea-mod">
                        + {m.nombre}{Number(m.precio_extra) > 0 ? ` (${fmt(m.precio_extra)})` : ''}
                      </div>
                    ))}
                    <DetalleComponentes comps={it.comps} />
                    <div className="mp-linea-precio">{fmt((it.precio + (it.precioMods || 0)) * it.qty)}</div>
                  </div>
                </div>
              ))}
              {datos.subtotal != null && (
                <div className="mp-enviado-totales">
                  <div><span>Subtotal</span><span>{fmt(datos.subtotal)}</span></div>
                  {datos.tipo !== 'recoger' && datos.costoEnvio != null && (
                    <div><span>Envío</span><span>{fmt(datos.costoEnvio)}</span></div>
                  )}
                  {datos.total != null && (
                    <div className="mp-enviado-total-final"><span>Total</span><span>{fmt(datos.total)}</span></div>
                  )}
                </div>
              )}
              {datos.direccion && datos.tipo !== 'recoger' && (
                <div className="mp-enviado-dir">📍 {datos.direccion}</div>
              )}
            </div>
          )}

          {waHref ? (
            <>
              <a className="mp-enviado-wa" href={waHref} target="_blank" rel="noreferrer">
                {pagado ? '📲 Escribinos por WhatsApp' : '📲 Confirmar mi pedido por WhatsApp'}
              </a>
              <div className="mp-enviado-ayuda">
                {pagado
                  ? <>No hace falta que escribas: tu pago ya entró. Usá este botón
                      solo si querés avisarnos algo. Guardanos como <b>Freakie Dogs</b> 💾</>
                  : <>Escribinos vos con este botón: así te contestamos en el mismo chat
                      para coordinar el pago y avisarte de tu pedido. En ese mensaje va el
                      link para seguir tu pedido en vivo. Guardanos como
                      <b> Freakie Dogs</b> 💾</>}
              </div>
            </>
          ) : (
            <div className="mp-enviado-ayuda">
              {pagado
                ? 'Tu pago ya entró. Te avisamos cuando salga tu pedido 🛵'
                : 'Te contactaremos pronto para coordinar el pago 📞'}
            </div>
          )}

          {/* Con WhatsApp el seguimiento viaja en el mensaje; el botón aparte solo
              queda si no hay número configurado (respaldo). */}
          {trackHref && !waHref && (
            <a className="mp-enviado-track" href={trackHref} target="_blank" rel="noreferrer">
              🛵 Seguir mi pedido en vivo
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

// Botones de la hoja «¿Este es tu número?»
const HT = {
  si: { display: 'block', width: '100%', marginTop: 16, background: '#E63946', color: '#fff', border: 0, borderRadius: 14,
        padding: 15, fontSize: 16, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' },
  no: { display: 'block', width: '100%', marginTop: 8, background: 'none', color: '#555', border: '1.5px solid #ddd',
        borderRadius: 14, padding: 12, fontSize: 14.5, cursor: 'pointer', fontFamily: 'inherit' },
}

// Franjas de 15 min para programar: hoy y mañana, dentro del horario del
// delivery (BD) y desde 1 hora después de ahora. Hora de El Salvador (UTC-6).
function franjasProgramables(semana) {
  if (!Array.isArray(semana)) return []
  const ahoraSV = new Date(Date.now() - 6 * 3600 * 1000)          // reloj SV en campos UTC
  const minimo = Date.now() + 60 * 60000                         // mínimo 1 hora (Cesar)
  const out = []
  for (let k = 0; k < 2; k++) {
    const base = new Date(Date.UTC(ahoraSV.getUTCFullYear(), ahoraSV.getUTCMonth(), ahoraSV.getUTCDate() + k))
    const dia = semana.find(d => d.dia === base.getUTCDay())
    const slots = []
    if (dia?.abierto && dia.apertura && dia.cierre) {
      const [ah, am] = dia.apertura.split(':').map(Number)
      const [ch, cm] = dia.cierre.split(':').map(Number)
      const ini = ah * 60 + am + 30, fin = (ch * 60 + cm) - 15
      for (let m = Math.ceil(ini / 15) * 15; m <= fin; m += 15) {
        const utc = base.getTime() + (m + 6 * 60) * 60000              // SV → UTC
        if (utc < minimo) continue
        const h = Math.floor(m / 60) % 24, mm = m % 60
        slots.push({ iso: new Date(utc).toISOString(),
                     txt: `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h >= 12 ? 'p. m.' : 'a. m.'}` })
      }
    }
    out.push({ etiqueta: k === 0 ? 'Hoy' : 'Mañana', slots })
  }
  return out
}

function Checkout({ items, total, onClose, onEnviado,
                   lineasConProblema = [], dondeAgotado,
                   onCambiar = () => {}, onQuitarLinea = () => {},
                   onSucursal = () => {}, regaloBloqueado = false }) {
  const perfil = useMemo(leerPerfil, [])
  const clienteConocido = !!(perfil.nombre || perfil.telefono)
  const [tipo, setTipo] = useState('delivery') // 'delivery' | 'pickup'
  const [nombre, setNombre] = useState(perfil.nombre || '')
  const [telefono, setTelefono] = useState(perfil.telefono || '')
  const [direccion, setDireccion] = useState(perfil.direccion || '')
  const [zona, setZona] = useState(perfil.zona || '')
  const [notas, setNotas] = useState('')
  const [metodoPago, setMetodoPago] = useState('efectivo')
  const [pagaCon, setPagaCon] = useState('')   // billete con que paga (para el vuelto)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')
  // Ubicación / ruteo de sucursal (Fase 2)
  const [geoEstado, setGeoEstado] = useState('idle') // idle|buscando|ok|denegado|error
  const [ubic, setUbic] = useState(null)             // {lat,lng}
  const [ruteo, setRuteo] = useState(null)           // resultado de sucursal_mas_cercana
  // De dónde salió la ubicación: 'gps' (el dispositivo la entregó) o 'mapa'
  // (el cliente arrastró el pin). Viaja al pedido para que despacho sepa
  // cuánto confiar en el punto.
  const [origenUbic, setOrigenUbic] = useState(null)
  const [verMapa, setVerMapa] = useState(false)

  // Ubicación en dos intentos: primero por red/wifi (rápido y funciona
  // dentro de centros comerciales), y si falla se reintenta con el GPS
  // fino. Con un solo intento de alta precisión el navegador cortaba a
  // los 10 s en interiores y el cliente veía "no pudimos leer tu ubicación".
  // Guarda el punto y rutea la sucursal más cercana. Lo usan tanto el GPS
  // del navegador como el pin del mapa manual.
  const fijarUbicacion = async ({ lat, lng }, origen) => {
    setUbic({ lat, lng })
    setOrigenUbic(origen)
    try {
      const { data } = await db.rpc('sucursal_mas_cercana', { p_lat: lat, p_lng: lng })
      setRuteo(data || null)
      // Recién acá la app sabe de qué tienda sale el pedido, y recién acá
      // puede apagar lo que esa tienda no tiene. Fuera de cobertura no se
      // asigna sucursal (la rutea Karina a mano), así que no se filtra nada.
      onSucursal(data?.en_cobertura
        ? { id: data.sucursal_id, nombre: data.nombre }
        : null)
    } catch { setRuteo(null); onSucursal(null) }
    setGeoEstado('ok')
    setVerMapa(false)
  }

  const usarMiUbicacion = () => {
    if (!navigator.geolocation) { setGeoEstado('sin_soporte'); return }
    setGeoEstado('buscando')

    const ok = async (pos) => {
      const lat = pos.coords.latitude, lng = pos.coords.longitude
      await fijarUbicacion({ lat, lng }, 'gps')
    }

    const falla = (err) => {
      // 1 = permiso denegado · 2 = sin señal · 3 = se agotó el tiempo
      if (err?.code === 1) setGeoEstado('denegado')
      else if (err?.code === 2) setGeoEstado('sin_senal')
      else setGeoEstado('lento')
    }

    // Intento 1: rápido, por red (no exige GPS fino)
    navigator.geolocation.getCurrentPosition(ok,
      () => {
        // Intento 2: GPS fino, con más paciencia
        navigator.geolocation.getCurrentPosition(ok, falla,
          { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 })
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 })
  }

  // Tiendas donde se puede recoger (pickup)
  const [tiendas, setTiendas] = useState([])
  const [tiendaSel, setTiendaSel] = useState('')
  useEffect(() => {
    if (tipo !== 'pickup' || tiendas.length) return
    db.rpc('sucursales_pickup').then(({ data }) => setTiendas(data || [])).catch(() => {})
  }, [tipo]) // eslint-disable-line react-hooks/exhaustive-deps

  // Si viene a recoger, la tienda no hay que adivinarla: la eligió él.
  useEffect(() => {
    if (tipo !== 'pickup') return
    const t = tiendas.find(x => x.id === tiendaSel)
    onSucursal(t ? { id: t.id, nombre: t.nombre } : null)
  }, [tipo, tiendaSel, tiendas]) // eslint-disable-line react-hooks/exhaustive-deps

  // Costo de envío según distancia a la sucursal ruteada (parametrizable en la torre)
  const [envio, setEnvio] = useState(null)
  useEffect(() => {
    if (tipo !== 'delivery') { setEnvio(null); return }
    let vivo = true
    db.rpc('calcular_costo_envio', { p_distancia_km: ruteo?.distancia_km ?? 0, p_subtotal: total })
      .then(({ data }) => { if (vivo) setEnvio(data || null) })
      .catch(() => {})
    return () => { vivo = false }
  }, [tipo, total, ruteo?.distancia_km])

  // ── ¿Este cliente puede pagar la tarjeta EN LÍNEA? ─────────────────
  // Se pregunta apenas el teléfono está completo, antes de crear el pedido.
  //
  // Ojo con lo que decide: NO decide si se ofrece "💳 Tarjeta" —esa opción
  // existía desde antes y significa "quiero pagar con tarjeta", con la torre
  // coordinando el cobro por WhatsApp—. Decide si además se le abre el cobro
  // en línea. Así, para quien está fuera del piloto todo queda exactamente
  // como hoy, en vez de perder una opción que ya tenía.
  //
  // Si la consulta falla se asume que sí: el servidor vuelve a frenar en
  // `pagar`, así que equivocarse acá cuesta un drawer de más, no un cobro.
  const [cobroEnLinea, setCobroEnLinea] = useState(true)
  useEffect(() => {
    const tel = telefono.trim()
    if (!TEL_VALIDO.test(tel)) return
    let vivo = true
    fetch('/api/n1co/tarjetas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telefono: tel }),
    })
      .then(r => r.json())
      .then(r => { if (vivo) setCobroEnLinea(r?.habilitado !== false) })
      .catch(() => {})
    return () => { vivo = false }
  }, [telefono])

  // ── Confirmación del número (9-nov-2026) ──
  // Un dígito equivocado deja al motorista esperando sin forma de llamar. A los
  // números que nunca recibieron un pedido se les muestra en grande antes de
  // enviar; los que ya recibieron uno pasan directo (telefono_verificado).
  const [telVerif, setTelVerif] = useState(null)      // null = no sé todavía
  const [telOk, setTelOk] = useState('')              // número que el cliente confirmó
  const [hojaTel, setHojaTel] = useState(null)        // null | 'ver' | 'corregir'
  const [telNuevo, setTelNuevo] = useState('')
  const [seguirEnvio, setSeguirEnvio] = useState(false)
  const [notaTel, setNotaTel] = useState('')
  useEffect(() => {
    const tel = telefono.trim()
    setTelVerif(null)
    if (!TEL_VALIDO.test(tel)) return
    let vivo = true
    db.rpc('telefono_verificado', { p_telefono: tel })
      .then(({ data, error: e }) => { if (vivo) setTelVerif(e ? null : data === true) })
    return () => { vivo = false }
  }, [telefono])
  const faltaConfirmarTel = () => telVerif === false && telOk !== telefono.trim()
  const abrirHojaTel = (continuar) => { setNotaTel(''); setTelNuevo(''); setSeguirEnvio(continuar); setHojaTel('ver') }
  const telBonito = (t) => String(t || '').replace(/^(\d{4})(\d{4})$/, '$1-$2')

  const costoEnvio = tipo === 'delivery' ? Number(envio?.costo ?? 0) : 0
  // Cupón de regreso del teléfono que se está usando (el servidor lo vuelve a
  // validar y decide; esto es solo para mostrar el total correcto y cobrar con
  // tarjeta el mismo monto).
  const [cuponCk, setCuponCk] = useState(null)
  const telDigitos = telefono.replace(/\D/g, '')
  useEffect(() => {
    if (telDigitos.length < 8) { setCuponCk(null); return }
    let vivo = true
    const t = setTimeout(() => {
      db.rpc('cupon_activo', { p_telefono: telDigitos })
        .then(({ data }) => vivo && setCuponCk(data && Number(data.monto) > 0 ? data : null))
        .catch(() => {})
    }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [telDigitos])
  // Cupón de regalo (30-nov-2026): lo da un gerente/RRHH con código de 5. Aparece
  // solo con el teléfono del cliente o escribiendo el código. Gana a los demás
  // beneficios (cupón $2, Queso Frito, Esperá y ahorrá quedan guardados).
  const [regalosTel, setRegalosTel] = useState([])
  const [regaloSel, setRegaloSel] = useState(null)
  const [codRegalo, setCodRegalo] = useState('')
  const [codRegaloMsg, setCodRegaloMsg] = useState('')
  const [verCodRegalo, setVerCodRegalo] = useState(false)
  useEffect(() => {
    if (telDigitos.length < 8) { setRegalosTel([]); return }
    let vivo = true
    const t = setTimeout(() => {
      db.rpc('cupon_regalo_web', { p_telefono: telDigitos, p_codigo: null })
        .then(({ data }) => vivo && setRegalosTel(Array.isArray(data) ? data : []))
        .catch(() => {})
    }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [telDigitos])
  const aplicarCodRegalo = async () => {
    const cod = codRegalo.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (cod.length !== 5) { setCodRegaloMsg('El código tiene 5 letras o números'); return }
    const { data } = await db.rpc('cupon_regalo_web', { p_telefono: null, p_codigo: cod })
    if (!data?.length) { setCodRegaloMsg('Ese código no existe, ya se usó o venció'); return }
    setCodRegaloMsg(''); setRegaloSel(data[0]); setVerCodRegalo(false)
  }
  const normNom = (s) => String(s || '').trim().toLowerCase()
  const lineaRegalo = regaloSel?.tipo === 'producto'
    ? items.filter(i => normNom(i.nombre) === normNom(regaloSel.producto)).sort((a, b) => b.precio - a.precio)[0] : null
  const descRegalo = !regaloSel ? 0
    : regaloSel.tipo === 'producto' ? (lineaRegalo ? Math.min(Number(lineaRegalo.precio) || 0, total) : 0)
    : regaloSel.tipo === 'monto' ? Math.min(Number(regaloSel.valor) || 0, total)
    : regaloSel.tipo === 'pct' ? Math.round(total * (Number(regaloSel.valor) || 0)) / 100
    : 0
  const regaloEnvio = regaloSel?.tipo === 'envio' && tipo === 'delivery'
  // El regalo «no aplica todavía» (falta el producto, o es envío y es para recoger)
  const regaloPendiente = !!regaloSel && ((regaloSel.tipo === 'producto' && !lineaRegalo) || (regaloSel.tipo === 'envio' && tipo !== 'delivery'))

  // Regalo de bienvenida del teléfono que se está usando (el servidor decide).
  const [regaloCk, setRegaloCk] = useState(null)
  useEffect(() => {
    if (telDigitos.length < 8) { setRegaloCk(null); return }
    let vivo = true
    const t = setTimeout(() => {
      db.rpc('regalo_estado', { p_telefono: telDigitos })
        .then(({ data }) => vivo && setRegaloCk(data?.regalo || null))
        .catch(() => {})
    }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [telDigitos])
  const regaloAplicaCk = !regaloSel && !!regaloCk && !regaloBloqueado && total >= Number(regaloCk.minimo || 7.99)
  // «Esperá y ahorrá» (16-nov-2026, Cesar): solo aparece cuando la sucursal
  // que le toca está saturada. 10% con tope; no se combina con el cupón (el
  // cupón queda guardado). El servidor revalida todo y decide el monto.
  const [espEst, setEspEst] = useState(null)
  const [espera, setEspera] = useState(false)
  // Pedido programado (17-nov-2026): hoy o mañana, en franjas de 15 min dentro
  // del horario del delivery y con al menos 1 hora de anticipación.
  const [programar, setProgramar] = useState(false)
  const [progSlot, setProgSlot] = useState('')
  const [progDia, setProgDia] = useState(0)
  // Recoger en tienda (19-nov-2026): «llego en 20/30/45/60 min». 0 = lo antes posible.
  const [llegaEn, setLlegaEn] = useState(0)
  const [semanaHor, setSemanaHor] = useState(null)
  useEffect(() => {
    db.rpc('menu_publico_horario').then(({ data }) => setSemanaHor(data?.semana || null)).catch(() => {})
  }, [])
  const slotsProg = useMemo(() => franjasProgramables(semanaHor), [semanaHor])
  useEffect(() => {
    if (tipo !== 'delivery' || !ubic?.lat || !ubic?.lng) { setEspEst(null); return }
    let vivo = true
    const consultar = () => db.rpc('delivery_espera_estado', { p_lat: ubic.lat, p_lng: ubic.lng, p_telefono: telDigitos || null })
      .then(({ data }) => { if (vivo) setEspEst(data && data.mostrar ? data : null) })
      .catch(() => {})
    const t0 = setTimeout(consultar, 300)
    const t = setInterval(consultar, 60000)
    return () => { vivo = false; clearTimeout(t0); clearInterval(t) }
  }, [tipo, ubic?.lat, ubic?.lng, telDigitos])
  useEffect(() => { if (!espEst) setEspera(false) }, [espEst])
  const esperaActiva = espera && !!espEst && !programar && !regaloSel
  const descEspera = esperaActiva
    ? Math.min(Math.round(total * Number(espEst.pct || 10)) / 100, Number(espEst.tope || 3)) : 0
  const descCupon = !regaloSel && !esperaActiva && !regaloAplicaCk && cuponCk && total >= Number(cuponCk.minimo || 19.99) ? Number(cuponCk.monto) || 0 : 0
  const totalConEnvio = Math.max(0, total + (regaloEnvio ? 0 : costoEnvio) - descCupon - descEspera - descRegalo)
  const cumpleMinimo = envio ? (envio.cumple_minimo ?? true) : (total >= NEGOCIO.consumoMinimo || tipo === 'pickup')

  // Valida el formulario. Lo usan los dos caminos: el de efectivo y el del
  // bloque de tarjeta, que necesita el pedido armado para mandarlo junto con
  // los datos de la tarjeta en un solo request.
  const validar = () => {
    setError('')
    if (programar && !progSlot) { setError('Elegí la hora para la que querés tu pedido'); return false }
    if (lineasConProblema.length) {
      const faltan = lineasConProblema.flatMap(x => x.problemas.map(p => p.deNombre))
      setError(`Hoy no hay ${[...new Set(faltan)].join(', ')}`
        + `${dondeAgotado ? ` en ${dondeAgotado}` : ''}. Elegí el cambio o quitalo,`
        + ' y el resto de tu pedido sale igual.')
      return false
    }
    if (!nombre.trim()) { setError('Ingresá tu nombre'); return false }
    const tel = telefono.trim()
    if (!TEL_VALIDO.test(tel)) {
      setError(tel.length !== 8
        ? 'El teléfono debe tener 8 dígitos'
        : 'Revisá el teléfono: en El Salvador empieza con 2, 6 o 7')
      return false
    }
    if (tipo === 'pickup' && !tiendaSel) { setError('Elegí en qué tienda vas a recoger'); return false }
    if (tipo === 'delivery') {
      if (!direccion.trim()) { setError('Dirección requerida para delivery'); return false }
      if (!zona) { setError('Elegí tu zona'); return false }
      // Sin punto en el mapa el motorista sale a buscar la dirección a ciegas.
      // Antes se podía enviar el pedido sin tocar el botón de ubicación y ~1 de
      // cada 3 llegaba sin coordenadas; ahora se abre el mapa y no se sigue
      // hasta marcar la casa.
      if (!ubic) {
        setVerMapa(true)
        // El botón de enviar está al final del formulario y el mapa aparece
        // arriba: sin este scroll el cliente ve el error pero no el mapa.
        setTimeout(() => {
          document.getElementById('mp-campo-ubicacion')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }, 80)
        setError('Necesitamos tu ubicación para llevarte el pedido. Marcá tu casa en el mapa.')
        return false
      }
      if (!cumpleMinimo) {
        setError(`Pedido mínimo ${fmt(envio?.minimo ?? NEGOCIO.consumoMinimo)} para delivery`)
        return false
      }
    }
    return true
  }

  // El payload canónico del pedido. `crear_pedido_delivery` revalida todo
  // contra el menú real, así que esto es una propuesta, no la verdad.
  const armarPedido = () => ({
          cliente_nombre: nombre.trim(),
          cliente_telefono: telefono.trim(),
          tipo,
          cliente_direccion: tipo === 'delivery' ? `[${zona}] ${direccion.trim()}` : null,
          zona: tipo === 'delivery' ? zona : null,
          sucursal_id: tipo === 'pickup' ? tiendaSel : null,
          cliente_lat: tipo === 'delivery' ? (ubic?.lat ?? null) : null,
          cliente_lng: tipo === 'delivery' ? (ubic?.lng ?? null) : null,
          ubicacion_origen: tipo === 'delivery' ? (origenUbic ?? null) : null,
          metodo_pago: metodoPago,
          paga_con: metodoPago === 'efectivo' ? (parseFloat(pagaCon) || null) : null,
          notas_cliente: notas.trim() || null,
          espera: tipo === 'delivery' && esperaActiva ? true : undefined,
          cupon_regalo: regaloSel && !regaloPendiente ? regaloSel.codigo : undefined,
          programado_para: programar && progSlot ? progSlot : undefined,
          llega_en_min: tipo === 'pickup' && !programar && llegaEn > 0 ? String(llegaEn) : undefined,
          items: items.map(i => ({
            menu_item_id: i.id,
            cantidad: i.qty,
            nota: i.nota || null,
            // Medición (9-nov-2026): de qué sección salió y cómo se agrandó.
            origen: i.origen || 'menu',
            agrandado_via: i.agrandadoVia || null,
            // Cambios que el cliente aceptó porque a la tienda se le acabó
            // algo. El servidor los revalida contra lo que autorizó la torre
            // y decide el precio: nunca cobra más de lo que se le mostró.
            cambio_de: i.cambioDe || null,
            cambios_combo: (i.cambiosCombo || []).map(x => ({ de: x.de, a: x.a })),
            mods_cambio: i.modsCambio || {},
            // Solo las opciones del ítem: las de cada unidad del combo van en `componentes`,
            // porque el servidor las cobra por separado (mandarlas dos veces cobraría doble).
            modificadores: (i.mods || []).map(m => m.id),
            componentes: (i.comps || []).map(c => ({
              item_id: c.item_id,
              nombre: c.nombre,
              cantidad: c.cantidad,
              modificadores: (c.mods || []).map(m => m.id),
            })),
          })),
  })

  const recordarPerfil = () => guardarPerfil({
    nombre: nombre.trim(), telefono: telefono.trim(),
    direccion: direccion.trim(), zona,
  })

  // Lo que ve la pantalla de confirmación. El total que manda el servidor es el
  // que manda; el desglose local es informativo.
  const datosConfirmacion = (data, extra = {}) => ({
    ...data,
    nombre: nombre.trim(),
    items, subtotal: total, costoEnvio, tipo,
    direccion: direccion.trim(),
    ...extra,
  })

  // ── Camino EFECTIVO: igual que siempre, el pedido nace visible ──
  const enviar = async () => {
    if (!validar()) return
    if (faltaConfirmarTel()) { abrirHojaTel(true); return }
    setEnviando(true)
    try {
      const { data, error: rpcErr } = await db.rpc('crear_pedido_delivery', { p: armarPedido() })
      if (rpcErr) throw rpcErr
      if (!data?.ok) throw new Error('respuesta inesperada')
      recordarPerfil()
      onEnviado(datosConfirmacion(data, {
        metodoPago,
        pagaCon: metodoPago === 'efectivo' ? (parseFloat(pagaCon) || null) : null,
      }))
    } catch (err) {
      console.error('Error enviando pedido:', err)
      setError(/regalo|está cerrado/i.test(err?.message || '') ? err.message : 'No se pudo enviar el pedido. Intentá otra vez o llamanos.')
    } finally {
      setEnviando(false)
    }
  }

  // ── Camino TARJETA: el bloque de pago crea y cobra en un solo request ──
  // Devuelve null si el formulario no está completo; el error ya quedó puesto.
  const construirPedido = () => {
    if (!validar()) return null
    if (faltaConfirmarTel()) { abrirHojaTel(false); return null }
    return armarPedido()
  }

  // Después de confirmar o corregir el número, el pedido en efectivo sigue solo
  useEffect(() => {
    if (seguirEnvio && !hojaTel && telOk && telOk === telefono.trim()) {
      setSeguirEnvio(false)
      enviar()
    }
  }, [seguirEnvio, hojaTel, telOk, telefono]) // eslint-disable-line react-hooks/exhaustive-deps

  const confirmarTel = (nuevo) => {
    const n = (nuevo ?? telefono).trim()
    if (nuevo != null) setTelefono(n)
    setTelOk(n)
    setHojaTel(null)
    // Con tarjeta el cobro lo dispara el botón de pagar: hay que volver a tocarlo
    if (!seguirEnvio) setNotaTel(`✓ Número confirmado: ${telBonito(n)}. Ahora tocá «Pagar y confirmar».`)
  }

  const cobroAprobado = (r) => {
    recordarPerfil()
    onEnviado(datosConfirmacion(r, {
      metodoPago: 'tarjeta', pagado: true,
      pago: { marca: r.marca, last4: r.last4, comandado: r.comandado },
      costoEnvio: Number(r.costo_envio ?? costoEnvio),
    }))
  }

  // El cliente eligió pagar al recibir. Si ya había un pedido creado (hubo un
  // intento de cobro), el servidor ya lo pasó a efectivo; si no, se crea acá.
  const cobroEnEfectivo = async (r) => {
    setMetodoPago('efectivo')
    if (r?.ok) { recordarPerfil(); onEnviado(datosConfirmacion(r, { metodoPago: 'efectivo' })); return }
    await enviar()
  }

  return (
    <div className="mp-drawer-overlay" onClick={onClose}>
      <div className="mp-drawer mp-checkout" onClick={e => e.stopPropagation()}>
        <div className="mp-drawer-header">
          <button className="mp-drawer-close" onClick={onClose}>×</button>
          <h2>Datos del pedido</h2>
        </div>

        <div className="mp-drawer-body">
          {clienteConocido && (
            <div className="mp-cliente-conocido">
              👋 ¡Hola de nuevo{perfil.nombre ? `, ${perfil.nombre.split(' ')[0]}` : ''}! Ya llenamos tus datos — revisalos y confirmá.
            </div>
          )}

          {/* TIPO */}
          <div className="mp-tipo-toggle">
            <button
              className={`mp-tipo-btn ${tipo === 'delivery' ? 'active' : ''}`}
              onClick={() => setTipo('delivery')}
            >🛵 A domicilio</button>
            <button
              className={`mp-tipo-btn ${tipo === 'pickup' ? 'active' : ''}`}
              onClick={() => setTipo('pickup')}
            >🏃 Pasar a recoger</button>
          </div>

          {/* NOMBRE + TEL */}
          <div className="mp-field">
            <label>Nombre *</label>
            <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Tu nombre" />
          </div>
          <div className="mp-field">
            <label>Teléfono *</label>
            <input
              type="tel"
              value={telefono}
              onChange={e => {
                let v = e.target.value.replace(/[^\d]/g, '')
                // Si escriben el código de país se descarta solo. Pasó de verdad:
                // un pedido entró con "50372699" (503 + los primeros 5 dígitos)
                // y quedó sin forma de llamar al cliente.
                if (v.startsWith('503') && v.length >= 4) v = v.slice(3)
                setTelefono(v.slice(0, 8))
              }}
              placeholder="7777-7777"
            />
            {TEL_VALIDO.test(telefono) && (telVerif || telOk === telefono.trim()) && (
              <div style={{ fontSize: 12, color: '#16a34a', marginTop: 4 }}>✓ Número verificado</div>
            )}
            {telefono.length > 0 && !TEL_VALIDO.test(telefono) && (
              <div className="mp-tel-aviso">
                {telefono.length < 8
                  ? `Faltan ${8 - telefono.length} dígito${8 - telefono.length === 1 ? '' : 's'}`
                  : 'Los números de El Salvador empiezan con 2, 6 o 7'}
              </div>
            )}
          </div>

          {/* SI PICKUP: en qué tienda retira */}
          {tipo === 'pickup' && (
            <div className="mp-field">
              <label>¿En qué tienda lo recogés? *</label>
              <select value={tiendaSel} onChange={e => setTiendaSel(e.target.value)}>
                <option value="">Elegí la tienda</option>
                {tiendas.map(t => (
                  <option key={t.id} value={t.id}>{t.nombre}</option>
                ))}
              </select>
              {tiendaSel && (
                <div className="mp-pickup-info">
                  🏪 Te esperamos en <b>{tiendas.find(t => t.id === tiendaSel)?.nombre}</b>
                  {tiendas.find(t => t.id === tiendaSel)?.direccion ? ` · ${tiendas.find(t => t.id === tiendaSel).direccion}` : ''}
                </div>
              )}
            </div>
          )}

          {/* SI DELIVERY: UBICACIÓN + DIRECCIÓN + ZONA */}
          {tipo === 'delivery' && (
            <>
              <div className="mp-field" id="mp-campo-ubicacion">
                <label>Tu ubicación *</label>
                <div className="mp-geo-ayuda">
                  Te agradecemos compartir tu ubicación en tiempo real: con ella tu pedido
                  llega lo más rápido posible y te cobramos el envío exacto.
                </div>
                <button type="button" className="mp-geo-btn" onClick={usarMiUbicacion} disabled={geoEstado === 'buscando'}>
                  {geoEstado === 'buscando' ? '📍 Buscando tu ubicación…'
                    : geoEstado === 'ok' ? '📍 Cambiar mi ubicación'
                    : '📍 Usar mi ubicación'}
                </button>

                {/* Salida a mano siempre visible: hay clientes que no quieren dar
                    permiso de GPS y antes enviaban el pedido sin ubicación. */}
                {geoEstado !== 'ok' && !verMapa && (
                  <button type="button" className="mp-geo-mapa-alt" onClick={() => setVerMapa(true)}>
                    🗺️ o marcá tu casa en el mapa
                  </button>
                )}

                {/* Mapa manual: aparece solo cuando el GPS del navegador no
                    sirvió. Es la red que evita que el pedido salga sin punto. */}
                {verMapa && (
                  <Suspense fallback={<div className="mp-mapa-cargando">Cargando el mapa…</div>}>
                    <MapaUbicacion
                      onConfirmar={(punto) => fijarUbicacion(punto, 'mapa')}
                      onCancelar={() => setVerMapa(false)}
                    />
                  </Suspense>
                )}

                {geoEstado === 'ok' && ruteo?.en_cobertura && (
                  <div className="mp-geo-ok">
                    ✅ Te atiende <b>{ruteo.nombre}</b> · a {ruteo.distancia_km} km
                    {origenUbic === 'mapa' && <div className="mp-geo-nota">Punto marcado por vos en el mapa</div>}
                  </div>
                )}
                {geoEstado === 'ok' && ruteo && !ruteo.en_cobertura && ruteo.zona_cerrada && (
                  <div className="mp-geo-warn">
                    🚫 Hoy el domicilio de <b>{ruteo.zona_cerrada}</b> está cerrado y no podemos llevar a tu zona. Podés pedir para recoger en otra tienda.
                  </div>
                )}
                {geoEstado === 'ok' && ruteo && !ruteo.en_cobertura && !ruteo.zona_cerrada && (
                  <div className="mp-geo-warn">
                    ⚠️ Estás fuera de nuestra cobertura de reparto. Podés seguir con el pedido y te confirmamos por WhatsApp.
                  </div>
                )}
                {geoEstado === 'denegado' && !verMapa && (() => {
                  const g = comoPermitirUbicacion()
                  return (
                    <div className="mp-geo-warn">
                      <b>{g.titulo}</b>
                      <ol className="mp-geo-pasos">{g.pasos.map((paso, i) => <li key={i}>{paso}</li>)}</ol>
                      <div className="mp-geo-botones">
                        <button type="button" className="mp-geo-reintentar" onClick={usarMiUbicacion}>Reintentar</button>
                        <button type="button" className="mp-geo-mapa" onClick={() => setVerMapa(true)}>🗺️ Marcar en el mapa</button>
                      </div>
                    </div>
                  )
                })()}
                {geoEstado === 'sin_senal' && !verMapa && (
                  <div className="mp-geo-warn">
                    No encontramos señal de ubicación. Probá cerca de una ventana o con los datos móviles encendidos.
                    <div className="mp-geo-botones">
                      <button type="button" className="mp-geo-reintentar" onClick={usarMiUbicacion}>Reintentar</button>
                      <button type="button" className="mp-geo-mapa" onClick={() => setVerMapa(true)}>🗺️ Marcar en el mapa</button>
                    </div>
                  </div>
                )}
                {geoEstado === 'lento' && !verMapa && (
                  <div className="mp-geo-warn">
                    Tardó demasiado en ubicarte. Podés reintentar, o marcar tu casa en el mapa.
                    <div className="mp-geo-botones">
                      <button type="button" className="mp-geo-reintentar" onClick={usarMiUbicacion}>Reintentar</button>
                      <button type="button" className="mp-geo-mapa" onClick={() => setVerMapa(true)}>🗺️ Marcar en el mapa</button>
                    </div>
                  </div>
                )}
                {geoEstado === 'sin_soporte' && !verMapa && (
                  <div className="mp-geo-warn">
                    Tu navegador no permite compartir ubicación.
                    <div className="mp-geo-botones">
                      <button type="button" className="mp-geo-mapa" onClick={() => setVerMapa(true)}>🗺️ Marcar en el mapa</button>
                    </div>
                  </div>
                )}
              </div>
              <div className="mp-field">
                <label>Zona *</label>
                <select value={zona} onChange={e => setZona(e.target.value)}>
                  <option value="">Elegí una zona</option>
                  {NEGOCIO.zonasDelivery.map(z => (
                    <option key={z} value={z}>{z}</option>
                  ))}
                </select>
              </div>
              <div className="mp-field">
                <label>Dirección exacta *</label>
                <textarea
                  value={direccion}
                  onChange={e => setDireccion(e.target.value)}
                  placeholder="Colonia, calle, número de casa, referencia..."
                  rows={3}
                />
              </div>
            </>
          )}

          {/* ESPERÁ Y AHORRÁ: solo con la sucursal saturada */}
          {/* RECOGER: ¿a qué hora pasás? (19-nov-2026) */}
          {tipo === 'pickup' && (
            <div className="mp-field">
              <label>¿A qué hora pasás por tu pedido?</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {[[0, 'Lo antes posible'], [20, 'Llego en 20 min'], [30, 'Llego en 30 min'], [45, 'Llego en 45 min'], [60, 'Llego en 1 hora'], [-1, 'Más tarde…']]
                  .filter(([m]) => m !== -1 || slotsProg.some(d => d.slots.length))
                  .map(([m, t]) => {
                    const on = m === -1 ? programar : (!programar && llegaEn === m)
                    return (
                      <button key={m} type="button" onClick={() => { if (m === -1) { setProgramar(true) } else { setProgramar(false); setProgSlot(''); setLlegaEn(m) } }}
                              style={{ border: on ? '2px solid #E63946' : '1px solid #ddd', background: on ? '#FCEBEB' : '#fff',
                                       borderRadius: 10, padding: '9px 4px', cursor: 'pointer', fontFamily: 'inherit', color: '#222', fontSize: 12.5, fontWeight: on ? 700 : 500 }}>{t}</button>
                    )
                  })}
              </div>
              {!programar && (() => {
                const hora = new Date(Date.now() + llegaEn * 60000).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit', timeZone: 'America/El_Salvador' })
                return (
                  <div style={{ background: '#FAEEDA', color: '#633806', borderRadius: 10, padding: '8px 10px', fontSize: 12.5, marginTop: 10 }}>
                    {llegaEn === 0
                      ? <>🔥 Lo empezamos a preparar ya. Estará listo en unos 15 minutos.</>
                      : <>🕧 Te esperamos como a las <b>{hora}</b>. Lo preparamos para que esté recién hecho cuando llegués.</>}
                  </div>
                )
              })()}
            </div>
          )}

          {/* ¿PARA CUÁNDO? Ahora o programado (hoy / mañana) */}
          {slotsProg.some(d => d.slots.length) && (tipo === 'delivery' || programar) && (
            <div className="mp-field">
              <label>{tipo === 'pickup' ? '¿Para qué día y hora?' : '¿Para cuándo?'}</label>
              <div style={{ display: tipo === 'pickup' ? 'none' : 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {[[false, 'Lo antes posible', tipo === 'delivery' ? 'Te lo mandamos ya' : 'Lo preparamos ya'],
                  [true, 'Programarlo', 'Para más tarde']].map(([v, t, sub]) => (
                  <button key={String(v)} type="button" onClick={() => { setProgramar(v); if (!v) setProgSlot('') }}
                          style={{ border: programar === v ? '2px solid #E63946' : '1px solid #ddd', background: programar === v ? '#FCEBEB' : '#fff',
                                   borderRadius: 12, padding: '10px 8px', cursor: 'pointer', fontFamily: 'inherit', color: '#222' }}>
                    <b style={{ fontSize: 14 }}>{t}</b><span style={{ display: 'block', fontSize: 11.5, color: '#777' }}>{sub}</span>
                  </button>
                ))}
              </div>
              {programar && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    {slotsProg.map((d, i) => d.slots.length > 0 && (
                      <button key={d.etiqueta} type="button" onClick={() => { setProgDia(i); setProgSlot('') }}
                              style={{ border: progDia === i ? '1.5px solid #111' : '1px solid #ddd', background: progDia === i ? '#111' : '#fff',
                                       color: progDia === i ? '#fff' : '#222', borderRadius: 20, padding: '5px 14px', fontSize: 13,
                                       fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{d.etiqueta}</button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(slotsProg[progDia]?.slots || []).map(sl => (
                      <button key={sl.iso} type="button" onClick={() => setProgSlot(sl.iso)}
                              style={{ border: progSlot === sl.iso ? '2px solid #E63946' : '1px solid #ddd',
                                       background: progSlot === sl.iso ? '#E63946' : '#fff', color: progSlot === sl.iso ? '#fff' : '#222',
                                       borderRadius: 9, padding: '6px 10px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>{sl.txt}</button>
                    ))}
                  </div>
                  {progSlot && (
                    <div style={{ background: '#FAEEDA', color: '#633806', borderRadius: 10, padding: '8px 10px', fontSize: 12.5, marginTop: 10 }}>
                      🕧 {tipo === 'delivery' ? 'Te llega' : 'Lo tenés listo'} {slotsProg[progDia]?.etiqueta.toLowerCase()} a las <b>{(slotsProg[progDia]?.slots.find(x => x.iso === progSlot) || {}).txt}</b>.
                      {' '}Lo empezamos a preparar a la hora justa para que llegue recién hecho.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tipo === 'delivery' && espEst && !programar && (() => {
            const pct = Number(espEst.pct || 10)
            const conDesc = Math.max(0, total + costoEnvio - Math.min(Math.round(total * pct) / 100, Number(espEst.tope || 3)))
            const opcion = (activa, titulo, sub, precio, tachado, onClick, verde) => (
              <button type="button" onClick={onClick}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                         border: activa ? `2px solid ${verde ? '#2f9e44' : '#E63946'}` : '1.5px solid #ddd',
                         background: activa ? (verde ? '#EEF8EC' : '#fff5f5') : '#fff', borderRadius: 12,
                         padding: '11px 12px', marginBottom: 8, cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                <span style={{ width: 18, height: 18, borderRadius: '50%', flex: 'none', background: '#fff',
                               border: activa ? `5px solid ${verde ? '#2f9e44' : '#E63946'}` : '2px solid #bbb' }} />
                <span style={{ flex: 1 }}>{titulo}<span style={{ display: 'block', fontSize: 12, color: verde ? '#3d6b34' : '#777' }}>{sub}</span></span>
                <span style={{ textAlign: 'right', lineHeight: 1.2 }}>
                  {tachado && <s style={{ fontSize: 11.5, color: '#999', display: 'block' }}>{tachado}</s>}
                  <b style={{ fontSize: 14, color: verde ? '#2f7d16' : '#111' }}>{precio}</b>
                </span>
              </button>
            )
            return (
              <div className="mp-field">
                <label>¿Cuándo lo querés?</label>
                <div style={{ background: '#FFF6E5', border: '1px solid #F2C46D', color: '#7a4a00', borderRadius: 10,
                              padding: '7px 10px', fontSize: 12, marginBottom: 8 }}>
                  🔥 Hay muchos pedidos en este momento
                </div>
                {opcion(!espera, <b style={{ fontSize: 14 }}>Lo antes posible</b>,
                        `Llega en ${espEst.normal_min}–${espEst.normal_max} min`,
                        fmt(total + costoEnvio - descCupon), null, () => setEspera(false), false)}
                {opcion(espera,
                        <><b style={{ fontSize: 14 }}>Esperá y ahorrá</b>{' '}
                          <span style={{ background: '#2f9e44', color: '#fff', borderRadius: 6, padding: '1px 7px', fontSize: 11.5, fontWeight: 800 }}>−{pct}%</span></>,
                        `Llega en ${espEst.espera_min}–${espEst.espera_max} min · ideal si no tenés prisa`,
                        fmt(conDesc), fmt(total + costoEnvio), () => setEspera(true), true)}
                {espera && cuponCk && (
                  <div style={{ fontSize: 11.5, color: '#666', marginTop: -2 }}>
                    No se combina con tu cupón de {fmt(cuponCk.monto)}: te queda guardado para otra compra 🎁
                  </div>
                )}
              </div>
            )
          })()}

          {/* CUPÓN DE REGALO (30-nov-2026): por teléfono o por código */}
          <div className="mp-field">
            {regaloSel ? (
              <div style={{ background: regaloPendiente ? '#FAEEDA' : '#EAF3DE', border: `1px solid ${regaloPendiente ? '#EF9F27' : '#97C459'}`,
                            borderRadius: 12, padding: '10px 12px', color: regaloPendiente ? '#633806' : '#27500A', fontSize: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span>🎁 <b>{regaloPendiente ? 'Tu regalo' : 'Regalo aplicado'}</b><br />
                    <span style={{ fontSize: 12 }}>{regaloSel.descripcion} · código {regaloSel.codigo}</span></span>
                  {!regaloPendiente && <b>{regaloEnvio ? 'Envío $0' : regaloSel.tipo === 'producto' ? 'GRATIS' : `−${fmt(descRegalo)}`}</b>}
                </div>
                {regaloPendiente && (
                  <div style={{ fontSize: 12.5, marginTop: 6 }}>
                    {regaloSel.tipo === 'producto' ? `Agregá 1 ${regaloSel.producto} a tu pedido y te sale gratis.` : 'El envío gratis es para pedidos a domicilio.'}
                  </div>
                )}
                {(cuponCk || regaloCk) && !regaloPendiente && (
                  <div style={{ fontSize: 11.5, marginTop: 6, opacity: .85 }}>Tus otros beneficios no se combinan con este regalo: te quedan guardados 🎁</div>
                )}
                <button type="button" onClick={() => setRegaloSel(null)}
                        style={{ background: 'none', border: 'none', color: 'inherit', textDecoration: 'underline', fontSize: 12, marginTop: 6, padding: 0, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Guardarlo para otra vez
                </button>
              </div>
            ) : regalosTel.length > 0 ? (
              <div style={{ background: '#FAEEDA', border: '1px solid #EF9F27', borderRadius: 12, padding: '10px 12px', color: '#633806', fontSize: 14 }}>
                🎁 <b>{regalosTel[0].nombre ? `${regalosTel[0].nombre}, tenés` : 'Tenés'} un regalo:</b> {regalosTel[0].descripcion}
                <div style={{ fontSize: 11.5, marginTop: 4, opacity: .85 }}>Código {regalosTel[0].codigo} · vence en {regalosTel[0].dias} días</div>
                <button type="button" className="mp-btn-checkout" style={{ marginTop: 8, padding: 10 }} onClick={() => setRegaloSel(regalosTel[0])}>
                  Usarlo en este pedido
                </button>
              </div>
            ) : verCodRegalo ? (
              <div>
                <label>Código de regalo</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={codRegalo} maxLength={5} placeholder="K7M4Q" autoCapitalize="characters"
                         onChange={e => { setCodRegalo(e.target.value.toUpperCase()); setCodRegaloMsg('') }}
                         style={{ flex: 1, letterSpacing: 3, fontWeight: 800, textTransform: 'uppercase' }} />
                  <button type="button" onClick={aplicarCodRegalo}
                          style={{ border: '1.5px solid #E63946', color: '#E63946', background: '#fff', borderRadius: 10, padding: '0 14px', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
                    Aplicar
                  </button>
                </div>
                {codRegaloMsg && <div className="mp-error" style={{ marginTop: 6 }}>{codRegaloMsg}</div>}
              </div>
            ) : (
              <button type="button" onClick={() => setVerCodRegalo(true)}
                      style={{ background: 'none', border: 'none', color: '#E63946', fontWeight: 700, fontSize: 13.5, padding: 0, cursor: 'pointer', fontFamily: 'inherit' }}>
                🎟 ¿Tenés un código de regalo?
              </button>
            )}
          </div>

          {/* MÉTODO DE PAGO */}
          <div className="mp-field">
            <label>Método de pago</label>
            <div className="mp-pago-opts">
              {['efectivo', 'tarjeta'].map(m => (
                <button
                  key={m}
                  className={`mp-pago-btn ${metodoPago === m ? 'active' : ''}`}
                  onClick={() => setMetodoPago(m)}
                >
                  {m === 'efectivo' ? '💵 Efectivo' : '💳 Tarjeta'}
                </button>
              ))}
            </div>
            {/* La promesa de "pagás ahora" solo se hace si de verdad se va a
                poder cobrar en línea. Fuera del piloto, elegir tarjeta sigue
                significando lo de siempre: la torre coordina por WhatsApp. */}
            {metodoPago === 'tarjeta' && cobroEnLinea && (
              <div className="mp-pago-hint">
                Vas a pagar ahora con tarjeta y tu pedido entra directo a la cocina,
                sin esperar el WhatsApp. 🔒
              </div>
            )}
          </div>

          {/* Con cuánto paga (efectivo): para que el motorista lleve el cambio */}
          {metodoPago === 'efectivo' && (
            <div className="mp-field">
              <label>¿Con cuánto vas a pagar? <span style={{ color: '#8a8a8a', fontWeight: 400 }}>(para llevarte el cambio)</span></label>
              <input type="number" inputMode="decimal" min="0" step="0.01" value={pagaCon}
                     onChange={e => setPagaCon(e.target.value)} placeholder="Ej: 20" />
            </div>
          )}

          {/* NOTAS */}
          <div className="mp-field">
            <label>Notas (opcional)</label>
            <textarea
              value={notas}
              onChange={e => setNotas(e.target.value)}
              placeholder="Alguna indicación especial..."
              rows={2}
            />
          </div>

          {/* RESUMEN */}
          <div className="mp-resumen">
            <div className="mp-resumen-row">
              <span>Productos ({items.reduce((s, i) => s + i.qty, 0)})</span>
              <span>{fmt(total)}</span>
            </div>
            {tipo === 'delivery' && (
              <div className="mp-resumen-row mp-resumen-envio">
                <span>Envío{ruteo?.distancia_km != null ? ` · ${ruteo.distancia_km} km` : ''}</span>
                {envio?.gratis
                  ? <span className="mp-envio-gratis">¡GRATIS! 🎉</span>
                  : <span>{envio ? fmt(costoEnvio) : '—'}{envio && envio.estimado === false ? ' *' : ''}</span>}
              </div>
            )}
            {tipo === 'delivery' && envio && envio.estimado === false && (
              <div className="mp-envio-tip">
                * Sin tu ubicación no podemos calcular el envío exacto. Te confirmamos el monto por WhatsApp antes de cobrarte.
              </div>
            )}
            {tipo === 'delivery' && envio && !envio.gratis && Number(envio.falta_para_gratis) > 0 && (
              <div className="mp-envio-tip">
                Agregá {fmt(envio.falta_para_gratis)} más y el envío te sale gratis 🚀
              </div>
            )}
            {regaloAplicaCk && (
              <div className="mp-resumen-row" style={{ color: '#E63946', fontWeight: 700 }}>
                <span>🎁 {regaloCk.nombre} de regalo</span>
                <span>GRATIS</span>
              </div>
            )}
            {regaloSel && !regaloPendiente && (descRegalo > 0 || regaloEnvio) && (
              <div className="mp-resumen-row" style={{ color: '#27500A', fontWeight: 700 }}>
                <span>🎁 Regalo {regaloSel.codigo}</span>
                <span>{regaloEnvio ? `−${fmt(costoEnvio)} envío` : `−${fmt(descRegalo)}`}</span>
              </div>
            )}
            {descCupon > 0 && (
              <div className="mp-resumen-row" style={{ color: '#27500A', fontWeight: 700 }}>
                <span>🎁 Cupón de regreso</span>
                <span>−{fmt(descCupon)}</span>
              </div>
            )}
            {descEspera > 0 && (
              <div className="mp-resumen-row" style={{ color: '#2f7d16', fontWeight: 700 }}>
                <span>⏳ Esperá y ahorrá</span>
                <span>−{fmt(descEspera)}</span>
              </div>
            )}
            <div className="mp-resumen-total">
              <span>Total</span>
              <span>{fmt(totalConEnvio)}</span>
            </div>
          </div>

          {lineasConProblema.map(({ linea, problemas }) => (
            <AvisoCambio key={linea.lineaId} problemas={problemas} dondeAgotado={dondeAgotado}
                         onCambiar={(prob, op) => onCambiar(linea.lineaId, prob, op)}
                         onQuitar={() => onQuitarLinea(linea.lineaId)} />
          ))}

          {notaTel && !error && (
            <div style={{ background: '#e9f9ee', border: '1px solid #b7e4c4', color: '#166534', borderRadius: 10,
                          padding: '9px 11px', fontSize: 13, margin: '8px 0' }}>{notaTel}</div>
          )}
          {error && <div className="mp-error">{error}</div>}

          {/* PAGO CON TARJETA — va en el cuerpo, NO en el pie.
              `.mp-drawer-body` es el único con overflow-y:auto; el pie no
              scrollea. Con el formulario de tarjeta ahí adentro, el pie crecía
              y aplastaba al cuerpo: el cliente no podía volver arriba a
              corregir la dirección antes de pagar. */}
          {metodoPago === 'tarjeta' && cobroEnLinea && (
            <Suspense fallback={<div className="mp-pago-esperando"><div className="mp-pago-spinner" /></div>}>
              <BloquePago
                total={totalConEnvio}
                construirPedido={construirPedido}
                onAprobado={cobroAprobado}
                onEfectivo={cobroEnEfectivo}
                onNoDisponible={(msg) => { setCobroEnLinea(false); if (msg) setError(msg) }}
              />
            </Suspense>
          )}
        </div>

        {hojaTel && (
          <div onClick={() => setHojaTel(null)}
               style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 2000,
                        display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div onClick={e => e.stopPropagation()}
                 style={{ width: '100%', maxWidth: 480, background: '#fff', color: '#1a1200', textAlign: 'center',
                          borderRadius: '20px 20px 0 0', padding: '22px 18px 20px' }}>
              {hojaTel === 'ver' ? (
                <>
                  <div style={{ fontSize: 34 }}>📞</div>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>¿Este es tu número?</div>
                  <div style={{ fontSize: 36, fontWeight: 800, letterSpacing: 2, margin: '10px 0 6px' }}>{telBonito(telefono)}</div>
                  <div style={{ fontSize: 14, color: '#6b5a48', lineHeight: 1.45 }}>
                    Te vamos a llamar a este número <b>cuando el motorista llegue</b>. Si está mal, no te vamos a poder encontrar.
                  </div>
                  <button onClick={() => confirmarTel()} style={HT.si}>Sí, es correcto</button>
                  <button onClick={() => { setTelNuevo(''); setHojaTel('corregir') }} style={HT.no}>No, corregir</button>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>Escribí tu número de nuevo</div>
                  <div style={{ fontSize: 13, color: '#6b5a48', marginTop: 4 }}>El que tenés en WhatsApp, 8 dígitos</div>
                  <input autoFocus type="tel" inputMode="numeric" value={telNuevo} placeholder="7777-7777"
                         onChange={e => { let v = e.target.value.replace(/[^\d]/g, ''); if (v.startsWith('503') && v.length >= 4) v = v.slice(3); setTelNuevo(v.slice(0, 8)) }}
                         style={{ width: '100%', boxSizing: 'border-box', border: '2px solid #E63946', borderRadius: 12, padding: 12,
                                  fontSize: 26, letterSpacing: 2, textAlign: 'center', marginTop: 12, fontFamily: 'inherit' }} />
                  {telNuevo.length === 8 && !TEL_VALIDO.test(telNuevo) && (
                    <div style={{ fontSize: 12.5, color: '#b3202c', marginTop: 6 }}>Los números de El Salvador empiezan con 2, 6 o 7</div>
                  )}
                  <div style={{ fontSize: 12, color: '#6b5a48', marginTop: 8 }}>Tu número anterior era {telBonito(telefono)}</div>
                  <button disabled={!TEL_VALIDO.test(telNuevo)} onClick={() => confirmarTel(telNuevo)}
                          style={{ ...HT.si, opacity: TEL_VALIDO.test(telNuevo) ? 1 : .45 }}>
                    {seguirEnvio ? 'Guardar y confirmar pedido' : 'Guardar número'}
                  </button>
                  <button onClick={() => setHojaTel('ver')} style={HT.no}>Volver</button>
                </>
              )}
            </div>
          </div>
        )}

        {/* El pie solo existe para el camino de efectivo. Con tarjeta el botón
            va al final del formulario, dentro del cuerpo scrolleable. */}
        {!(metodoPago === 'tarjeta' && cobroEnLinea) && (
          <div className="mp-drawer-footer">
            <button className="mp-btn-checkout" onClick={enviar} disabled={enviando}>
              {enviando ? 'Enviando...' : `Confirmar pedido · ${fmt(totalConEnvio)}`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
