// ────────────────────────────────────────────────────────────────────
// Bandeja de PedidosYa · lo que hace la cajera cuando llega el driver
//
// Con la aceptación automática prendida, el trabajo cambió: ya nadie tiene que
// aceptar nada. El driver llega, dice un número, y la cajera tiene que
// encontrarlo rápido y cerrarlo. Por eso el NÚMERO es lo más grande de la
// pantalla y el botón es uno solo.
//
// El número es el `shortCode` de Delivery Hero, no el `code` largo. Su spec:
// «Used for rider to identify which order to pickup in a user friendly way».
//
// Marcar retirado hace tres cosas de un golpe: le avisa a PedidosYa, cierra la
// cuenta como CxC PeYa y registra el pago. No entra efectivo — PeYa liquida el
// viernes, igual que hoy.
//
// El alcance lo decide el servidor a partir del PIN (RPC `peya_panel`), igual
// que el panel de delivery. Nada de secretos en el frontend: el POS corre en un
// navegador y cualquier secreto fijo se lee con F12.
// ────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useRef } from 'react'
import { db, URL_SB } from '../supabase'
import { abrirFotoPrivada } from '../lib/fotoPrivada'

const REFRESH_MS = 15000

const C = {
  fondo: '#0f0f12', card: '#191920', borde: '#2a2a33', texto: '#f0f0f3',
  dim: '#8a8a95', verde: '#4ade80', amarillo: '#fbbf24', rojo: '#e63946',
  azul: '#60a5fa', morado: '#a78bfa',
}

// Los tres tipos del contrato. Cambian quién se lleva la comida y, por lo tanto,
// cuál es el botón de cierre.
//
// En el contrato de DH «own delivery» es la logística PROPIA DE LA PLATAFORMA (un
// rider de PedidosYa: el pedido trae riderPickupTime y no trae dirección) y
// «vendor delivery» es el comercio repartiendo con su gente. Hasta el 23-nov
// estaban al revés acá: el primer pedido real del piloto (Cafetalón, #5812, rider
// de PeYa) mostró «Salió con el motorista» y nunca se avisó «listo para el driver».
const TIPO = {
  pickup:          { et: '🛍️', label: 'Lo retira el cliente', cierre: 'retirado',  boton: 'Cliente lo retiró' },
  own_delivery:    { et: '🛵', label: 'Lo lleva PedidosYa',    cierre: 'preparado', boton: 'Listo para el driver' },
  vendor_delivery: { et: '🚗', label: 'Lo llevamos nosotros',  cierre: 'retirado',  boton: 'Salió con el motorista' },
  desconocido:     { et: '❓', label: 'Tipo desconocido',      cierre: 'retirado',  boton: 'Marcar retirado' },
}

const ESTADO = {
  recibido:  { label: 'Sin contestar', col: C.amarillo },
  aceptado:  { label: 'En cocina',     col: C.verde },
  preparado: { label: 'Listo',         col: C.azul },
  rechazado: { label: 'Rechazado',     col: C.rojo },
  retirado:  { label: 'Entregado',     col: C.dim },
  cancelado: { label: 'Cancelado',     col: C.rojo },
}

// Los 24 motivos los define Delivery Hero (shared-components.yaml, schema
// `order_rejected`). Éstos son los aplicables ANTES de aceptar, que es el único
// momento en que la cajera rechaza.
//
// Un código que no esté en su lista lo rechazan con 400, y entonces el pedido se
// queda sin contestar hasta que vence: cuenta como fallo nuestro y, si pasa
// seguido, cierran la tienda sola. Por eso acá no se inventa ninguno.
const MOTIVOS = [
  { v: 'ITEM_UNAVAILABLE',       t: 'Se acabó un producto' },
  { v: 'TOO_BUSY',               t: 'Cocina saturada' },
  { v: 'CLOSED',                 t: 'Tienda cerrada' },
  { v: 'MENU_ACCOUNT_SETTINGS',  t: 'El menú no coincide' },
  { v: 'TECHNICAL_PROBLEM',      t: 'Problema técnico' },
  // Pedido por PedidosYa en la homologación (13-nov): «no pudimos atenderlo a
  // tiempo». Es el mismo código con el que ellos cancelan cuando nadie contesta.
  { v: 'NO_RESPONSE',            t: 'No alcanzamos a atenderlo' },
  // Sólo tiene sentido cuando repartimos nosotros; en pickup no aplica.
  { v: 'OUTSIDE_DELIVERY_AREA',  t: 'Fuera de zona', soloDelivery: true },
  { v: 'MOV_NOT_REACHED',        t: 'No llega al mínimo', soloDelivery: true },
  { v: 'TEST_ORDER',             t: 'Pedido de prueba' },
]

// Los `reason` de cierre del contrato (pluginApi.yaml, schema Closures). La lista
// completa son 26; acá van los que PedidosYa usa en la práctica, y el resto sale
// con su código crudo en vez de esconderse.
const MOTIVO_CIERRE = {
  TOO_BUSY_KITCHEN:   'cocina saturada',
  TOO_BUSY_NO_DRIVERS:'sin motoristas',
  UPDATES_IN_MENU:    'cambios en el menú',
  UNREACHABLE:        'no nos pudieron contactar',
  TECHNICAL_PROBLEM:  'problema técnico',
  CLOSED:             'local cerrado',
  TOO_MANY_REJECTED_ORDERS: 'demasiados pedidos rechazados',
  ORDER_FAILURE:      'fallas en los pedidos',
  COURIER_DELAYED_AT_PICKUP: 'motoristas esperando mucho',
  BAD_WEATHER:        'mal clima',
  HOLIDAY_SPECIAL_DAY:'feriado',
  FOOD_HYGIENE:       'higiene',
  COMPLIANCE_ISSUES:  'cumplimiento',
  FRAUD:              'fraude',
  OTHER:              'otro',
}

const dosDig = (n) => String(n).padStart(2, '0')

function timbre() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const osc = ctx.createOscillator(), gan = ctx.createGain()
    osc.connect(gan); gan.connect(ctx.destination)
    osc.frequency.value = 880
    gan.gain.setValueAtTime(0.001, ctx.currentTime)
    gan.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02)
    gan.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5)
    osc.start(); osc.stop(ctx.currentTime + 0.5)
    setTimeout(() => ctx.close(), 800)
  } catch { /* sin sonido, la pantalla igual avisa en color */ }
}

// ── Entrega al motorista (anti-robo) ──
// PedidosYa no nos dice quién es el motorista: lo único que tenemos es el aviso de
// que apretó «pedido en camino» (ORDER_PICKED_UP). Si se lleva la bolsa sin
// apretarlo, el pedido sigue «esperando» y después viene otro a reclamarlo.
//
// Hasta el 26-nov la cajera entregaba primero y la caja sonaba si a los 2 minutos
// no llegaba el «en camino». Jose pidió darlo vuelta para cerrar esa puerta: el
// motorista marca «en camino» PRIMERO y recién cuando PedidosYa nos lo avisa la
// tarjeta se pone verde y dice «entregá la bolsa». El servidor
// (`peya_registrar_entrega`) tampoco deja registrar una entrega antes.
//
// 28-nov (reunión con empleados): sin botón «Entregué al motorista». El aviso de
// PedidosYa ya cierra el pedido y la cuenta; la tarjeta queda verde unos minutos
// como señal de «ya podés dar la bolsa» y pasa sola a «Cerrados hoy».
const AVISO_SEG = 180

const hora = (iso) => (iso
  ? new Date(iso).toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })
  : '')

// «hace 25 min» a partir de los segundos que calculó el servidor, corridos en vivo.
const hace = (segBase, ahoraBase) => {
  if (segBase == null) return ''
  const s = segBase + Math.floor((Date.now() - ahoraBase) / 1000)
  if (s < 60) return 'recién'
  const m = Math.floor(s / 60)
  if (m < 60) return `hace ${m} min`
  return `hace ${Math.floor(m / 60)} h ${dosDig(m % 60)} min`
}

// Motorista de PedidosYa que acaba de marcar «en camino»: se le puede dar la bolsa.
const porEntregar = (p) =>
  p.tipo_orden === 'own_delivery' && p.estado === 'retirado' && !p.entregado_at &&
  !p.devuelto_at && (p.retirado_segundos ?? Infinity) < AVISO_SEG

// Los pasos del pedido con su hora, para saber en qué va de un vistazo.
function pasosDe(p) {
  const cancel = p.estado === 'cancelado' || p.estado === 'rechazado'
  const base = [
    { k: 'recibido', t: 'Pedido', at: p.recibido_at },
    { k: 'aceptado', t: 'En cocina', at: p.aceptado_at },
  ]
  if (p.tipo_orden === 'own_delivery') {
    base.push(
      { k: 'listo', t: 'Listo', at: p.preparado_at },
      { k: 'llego', t: 'Llegó motorista', at: p.motorista_llego_at },
      { k: 'camino', t: 'En camino', at: p.retirado_at },
    )
    // Desde el 28-nov ya no se registra la entrega a mano; sólo pedidos viejos la tienen.
    if (p.entregado_at) base.push({ k: 'entregado', t: 'Bolsa entregada', at: p.entregado_at })
  } else {
    base.push({ k: 'retirado', t: p.tipo_orden === 'pickup' ? 'Lo retiró' : 'Salió', at: p.retirado_at })
  }
  if (p.devuelto_at) base.push({ k: 'devuelto', t: 'Devuelto', at: p.devuelto_at, malo: true })
  if (cancel) base.push({ k: 'fin', t: p.estado === 'cancelado' ? 'Cancelado' : 'Rechazado', at: p.actualizado_at, malo: true })
  return base
}

function Pasos({ p }) {
  const pasos = pasosDe(p)
  // El paso actual es el último que tiene hora.
  let actual = -1
  pasos.forEach((x, i) => { if (x.at) actual = i })
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 0', padding: '0 15px 12px', fontSize: 11.5 }}>
      {pasos.map((x, i) => {
        const hecho = !!x.at
        const esActual = i === actual
        const col = x.malo ? C.rojo : esActual ? C.verde : hecho ? C.texto : '#55555f'
        return (
          <span key={x.k} style={{ display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
            {i > 0 && <span style={{ color: '#44444e', margin: '0 5px' }}>›</span>}
            <span style={{
              color: col, fontWeight: esActual ? 800 : 600,
              padding: esActual ? '2px 7px' : 0, borderRadius: 6,
              background: esActual ? (x.malo ? '#2a1116' : '#0d2018') : 'transparent',
            }}>
              {x.t}{hecho ? ` ${hora(x.at)}` : ''}
            </span>
          </span>
        )
      })}
    </div>
  )
}

function tonos(notas, tipo = 'sine', vol = 0.3) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    let fin = 0
    notas.forEach(([frec, desde, dura]) => {
      const osc = ctx.createOscillator(), gan = ctx.createGain()
      osc.type = tipo
      osc.connect(gan); gan.connect(ctx.destination)
      osc.frequency.value = frec
      const t0 = ctx.currentTime + desde
      gan.gain.setValueAtTime(0.001, t0)
      gan.gain.exponentialRampToValueAtTime(vol, t0 + 0.02)
      gan.gain.exponentialRampToValueAtTime(0.001, t0 + dura)
      osc.start(t0); osc.stop(t0 + dura)
      fin = Math.max(fin, desde + dura)
    })
    setTimeout(() => ctx.close(), (fin + 0.3) * 1000)
  } catch { /* sin sonido, la pantalla igual avisa en color */ }
}
const campanita = () => tonos([[660, 0, .25], [990, .18, .45]])

function comprimir(file, max = 1000, q = 0.72) {
  return new Promise((res, rej) => {
    const img = new Image()
    const src = window.URL.createObjectURL(file)
    img.onload = () => {
      const e = Math.min(1, max / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * e)
      c.height = Math.round(img.height * e)
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      window.URL.revokeObjectURL(src)
      c.toBlob((b) => (b ? res(b) : rej(new Error('no se pudo comprimir'))), 'image/jpeg', q)
    }
    img.onerror = () => { window.URL.revokeObjectURL(src); rej(new Error('no se pudo leer la imagen')) }
    img.src = src
  })
}

// El bucket `despachos-fotos` es privado: la URL pública devuelve 400. Al tocar el
// enlace se pide una URL firmada (ver lib/fotoPrivada).
function VerFoto({ url, children }) {
  return <a href="#" onClick={(e) => abrirFotoPrivada(url, e)} style={{ color: C.azul }}>{children}</a>
}

// Pedido listo y el motorista todavía no marcó «en camino»: NO se entrega.
function EsperandoEnCamino({ p, ahoraBase }) {
  return (
    <div style={{ padding: '12px 15px 13px', borderTop: `1px solid ${C.borde}`, background: '#14202e' }}>
      <div style={{ color: C.azul, fontSize: 14, fontWeight: 700, textAlign: 'center' }}>
        {p.motorista_llego_at
          ? `🛵 El motorista llegó ${hora(p.motorista_llego_at)} (${hace(p.motorista_segundos, ahoraBase)})`
          : '🛵 Listo · esperando al motorista de PedidosYa'}
      </div>
      <div style={{ fontSize: 12.5, color: '#ffc9cf', fontWeight: 700, textAlign: 'center', marginTop: 5 }}>
        🚫 Todavía NO le des la bolsa
      </div>
      <div style={{ fontSize: 11.5, color: C.dim, textAlign: 'center', marginTop: 3 }}>
        Pedile que marque «pedido en camino» en su app. Cuando lo marque, esta tarjeta se pone verde.
      </div>
    </div>
  )
}

// El motorista ya marcó «en camino»: ahora sí se le da la bolsa. Sin botón: el
// pedido ya quedó cerrado con el aviso de PedidosYa.
function AvisoEntregar({ p, ahoraBase }) {
  const cocinaPendiente = p.cocina?.listo === false
  return (
    <div style={{ padding: '13px 15px 14px', borderTop: `1px solid ${C.verde}55`, background: '#0d2a1a' }}>
      <div style={{ color: '#bff3d4', fontSize: 16, fontWeight: 800, textAlign: 'center' }}>
        ✅ Ya podés entregar la bolsa del #{p.short_code}
      </div>
      <div style={{ fontSize: 12, color: C.dim, textAlign: 'center', marginTop: 3 }}>
        El motorista marcó «en camino» {hora(p.retirado_at)} ({hace(p.retirado_segundos, ahoraBase)})
        {cocinaPendiente ? ' · cocina todavía no marcó la comanda lista: entregala cuando esté' : ''}
      </div>
    </div>
  )
}

// La devolución registrada: lo que se ve en la tarjeta y sirve para el reclamo.
function ConstanciaDevolucion({ p }) {
  if (!p.devuelto_at) return null
  return (
    <div style={{
      padding: '9px 15px', borderTop: `1px solid ${C.borde}`, background: '#2a1a07',
      fontSize: 12, color: '#ffe0a3',
    }}>
      ↩️ Devuelto a la sucursal {hora(p.devuelto_at)} · {p.devolucion_motivo}
      {p.devuelto_por ? ` · registró ${p.devuelto_por}` : ''}
      {p.devolucion_nota ? ` · ${p.devolucion_nota}` : ''}
      {p.devolucion_foto_url && (
        <> · <VerFoto url={p.devolucion_foto_url}>📷 foto</VerFoto></>
      )}
    </div>
  )
}

// PIN del gerente: rechazar, cerrar a mano y registrar devoluciones son sólo de
// gerencia (reunión con empleados, 28-nov). Se valida contra el servidor y la
// acción sale firmada con ese PIN, no con el de la cajera.
function HojaPinGerente({ titulo, detalle, onCerrar, onOk }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [verificando, setVerificando] = useState(false)
  const confirmar = async () => {
    if (!pin.trim()) return
    setVerificando(true); setErr('')
    try {
      const { data, error } = await db.rpc('peya_es_gerente', { p_pin: pin.trim() })
      if (error) throw error
      if (!data?.ok) { setErr('Ese PIN no es de un gerente'); return }
      onOk(pin.trim(), data.nombre)
    } catch (e) { setErr(e.message || 'No se pudo verificar el PIN') }
    finally { setVerificando(false) }
  }
  return (
    <div onClick={onCerrar} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', zIndex: 70,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: C.card, border: `1px solid ${C.borde}`, borderRadius: 16,
        padding: '20px 18px', width: '100%', maxWidth: 360,
      }}>
        <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>🔐 {titulo}</div>
        <div style={{ fontSize: 12.5, color: C.dim, marginBottom: 14 }}>
          {detalle || 'Sólo el gerente puede hacer esto. Pedile que ingrese su PIN.'}
        </div>
        <input autoFocus type="password" inputMode="numeric" value={pin}
          onChange={(e) => setPin(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') confirmar() }}
          placeholder="PIN del gerente"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '14px', borderRadius: 10,
            border: `1px solid ${err ? C.rojo : C.borde}`, background: '#141418', color: C.texto,
            fontSize: 20, letterSpacing: 6, textAlign: 'center', marginBottom: 8,
          }} />
        {err && <div style={{ color: C.rojo, fontSize: 12.5, marginBottom: 8 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
          <button onClick={onCerrar} style={{
            flex: 1, padding: '13px', borderRadius: 11, border: `1px solid ${C.borde}`,
            background: 'transparent', color: C.dim, fontSize: 14.5, fontWeight: 600, cursor: 'pointer',
          }}>Cancelar</button>
          <button disabled={!pin.trim() || verificando} onClick={confirmar} style={{
            flex: 2, padding: '13px', borderRadius: 11, border: 'none',
            background: pin.trim() ? C.verde : '#33333c', color: pin.trim() ? '#06210f' : C.dim,
            fontSize: 14.5, fontWeight: 800, cursor: pin.trim() ? 'pointer' : 'not-allowed',
          }}>{verificando ? 'Verificando…' : 'Confirmar'}</button>
        </div>
      </div>
    </div>
  )
}

// «No lo podemos preparar» (1-dic-2026). Con la aceptación automática el pedido ya
// está aceptado cuando aparece, y para un pedido aceptado PedidosYa NO deja
// cancelarlo por la API con «se acabó». Esto deja constancia (PIN de gerente), le
// avisa a cocina que no lo arme y le dice a la tienda qué hacer: cancelarlo con
// soporte de PedidosYa. Sacarlo de la cuenta en la caja NO lo cancela en PeYa.
const MOTIVOS_SIN_CUMPLIR = [
  'Se acabó un producto',
  'Problema en cocina o equipo',
  'Otro',
]

function ConstanciaSinCumplir({ p }) {
  if (!p.sin_cumplir_at) return null
  return (
    <div style={{
      padding: '10px 15px', borderTop: `1px solid ${C.borde}`, background: '#2a1116',
      fontSize: 12.5, color: '#ffc9cf', lineHeight: 1.4,
    }}>
      ⛔ No se puede preparar · {p.sin_cumplir_motivo}
      {p.sin_cumplir_nota ? ` · ${p.sin_cumplir_nota}` : ''} · reportó {p.sin_cumplir_por} {hora(p.sin_cumplir_at)}
      <div style={{ marginTop: 4, fontWeight: 700 }}>
        Falta cancelarlo con soporte de PedidosYa (chat de ayuda para socios). No lo saqués de la cuenta en la caja.
      </div>
    </div>
  )
}

function HojaSinCumplir({ pedido, onCerrar, onConfirmar, enviando }) {
  const [motivo, setMotivo] = useState('')
  const [nota, setNota] = useState('')
  const [pin, setPin] = useState('')
  const listo = motivo && pin.trim() && (motivo !== 'Otro' || nota.trim())
  return (
    <div onClick={onCerrar} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', zIndex: 60,
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: C.card, borderTop: `2px solid ${C.rojo}`, borderRadius: '18px 18px 0 0',
        padding: '20px 18px 28px', width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 6 }}>
          ⛔ No podemos preparar el PeYa #{pedido.short_code}
        </div>
        <div style={{
          fontSize: 12.5, color: '#ffc9cf', background: '#2a1116', border: `1px solid ${C.rojo}55`,
          borderRadius: 10, padding: '10px 12px', marginBottom: 14, lineHeight: 1.45,
        }}>
          Este pedido ya está <b>aceptado</b>: PedidosYa no deja cancelarlo desde el sistema.
          Esto avisa a cocina que no lo arme y deja constancia. <b>Después hay que cancelarlo con soporte
          de PedidosYa</b> (chat de ayuda para socios). No lo saqués de la cuenta en la caja: eso no lo cancela
          y el cliente se queda esperando.
          <div style={{ marginTop: 6, color: C.dim }}>
            Para que no vuelva a pasar: marcá el producto en «Se acabó» apenas se termine. Así el sistema
            rechaza solo los pedidos que lo traigan.
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
          {MOTIVOS_SIN_CUMPLIR.map((m) => (
            <button key={m} onClick={() => setMotivo(m)} style={{
              padding: '12px 10px', borderRadius: 10, cursor: 'pointer', fontSize: 13.5,
              fontWeight: 600, textAlign: 'left', lineHeight: 1.25,
              border: `1px solid ${motivo === m ? C.rojo : C.borde}`,
              background: motivo === m ? '#2a1116' : '#141418',
              color: motivo === m ? '#ffc9cf' : C.texto,
            }}>{m}</button>
          ))}
        </div>
        <input value={nota} onChange={(e) => setNota(e.target.value)}
          placeholder={motivo === 'Otro' ? 'Contá qué pasó (obligatorio)' : '¿Qué producto? / detalle (opcional)'}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10,
            border: `1px solid ${C.borde}`, background: '#141418', color: C.texto,
            fontSize: 14, marginBottom: 12,
          }} />
        <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)}
          placeholder="🔐 PIN del gerente"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10,
            border: `1px solid ${C.borde}`, background: '#141418', color: C.texto,
            fontSize: 16, letterSpacing: 4, textAlign: 'center', marginBottom: 16,
          }} />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCerrar} style={{
            flex: 1, padding: '15px', borderRadius: 11, border: `1px solid ${C.borde}`,
            background: 'transparent', color: C.dim, fontSize: 15, fontWeight: 600, cursor: 'pointer',
          }}>Volver</button>
          <button disabled={!listo || enviando}
            onClick={() => onConfirmar({ motivo, nota: nota.trim(), pin: pin.trim() })} style={{
              flex: 2, padding: '15px', borderRadius: 11, border: 'none',
              background: listo ? C.rojo : '#33333c', color: listo ? '#fff' : C.dim,
              fontSize: 15, fontWeight: 800, cursor: listo ? 'pointer' : 'not-allowed',
              opacity: enviando ? .6 : 1,
            }}>{enviando ? 'Registrando…' : 'Reportar y avisar a cocina'}</button>
        </div>
      </div>
    </div>
  )
}

// Devolución: el combo volvió a la sucursal. Foto del motorista con el combo
// OBLIGATORIA y PIN del gerente. PedidosYa no tiene un estado «devuelto» en su API:
// esto queda como evidencia para el reclamo y para cuadrar la liquidación.
const MOTIVOS_DEVOLUCION = [
  'El cliente canceló',
  'No encontraron al cliente',
  'Dirección equivocada',
  'Pedido equivocado o incompleto',
  'Otro',
]

function HojaDevolucion({ pedido, onCerrar, onConfirmar, enviando }) {
  const [motivo, setMotivo] = useState('')
  const [nota, setNota] = useState('')
  const [foto, setFoto] = useState(null)
  const [vista, setVista] = useState(null)
  const [pin, setPin] = useState('')
  const fotoRef = useRef(null)
  useEffect(() => () => { if (vista) window.URL.revokeObjectURL(vista) }, [vista])
  const listo = motivo && foto && pin.trim() && (motivo !== 'Otro' || nota.trim())
  return (
    <div onClick={onCerrar} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', zIndex: 60,
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: C.card, borderTop: `2px solid ${C.amarillo}`, borderRadius: '18px 18px 0 0',
        padding: '20px 18px 28px', width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>
          ↩️ Devolución PeYa #{pedido.short_code}
        </div>
        <div style={{ fontSize: 12.5, color: C.dim, marginBottom: 14 }}>
          El combo volvió a la sucursal. La foto del motorista con el combo es obligatoria: es la prueba para el reclamo a PedidosYa.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
          {MOTIVOS_DEVOLUCION.map((m) => (
            <button key={m} onClick={() => setMotivo(m)} style={{
              padding: '12px 10px', borderRadius: 10, cursor: 'pointer', fontSize: 13.5,
              fontWeight: 600, textAlign: 'left', lineHeight: 1.25,
              border: `1px solid ${motivo === m ? C.amarillo : C.borde}`,
              background: motivo === m ? '#2a2207' : '#141418',
              color: motivo === m ? '#ffe9b0' : C.texto,
            }}>{m}</button>
          ))}
        </div>
        <button onClick={() => fotoRef.current?.click()} style={{
          width: '100%', padding: vista ? 6 : '16px', borderRadius: 11, marginBottom: 12,
          border: `1px dashed ${foto ? C.verde : C.amarillo}`, background: '#141418',
          color: foto ? C.verde : C.amarillo, fontSize: 14.5, fontWeight: 700, cursor: 'pointer',
        }}>
          {vista
            ? <img src={vista} alt="Foto de la devolución" style={{ width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: 8, display: 'block' }} />
            : '📷 Tomar foto del motorista con el combo (obligatoria)'}
        </button>
        <input ref={fotoRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (!f) return
            if (vista) window.URL.revokeObjectURL(vista)
            setFoto(f); setVista(window.URL.createObjectURL(f))
          }} />
        <input value={nota} onChange={(e) => setNota(e.target.value)}
          placeholder={motivo === 'Otro' ? 'Contá qué pasó (obligatorio)' : 'Detalle opcional'}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10,
            border: `1px solid ${C.borde}`, background: '#141418', color: C.texto,
            fontSize: 14, marginBottom: 12,
          }} />
        <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)}
          placeholder="🔐 PIN del gerente"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10,
            border: `1px solid ${C.borde}`, background: '#141418', color: C.texto,
            fontSize: 16, letterSpacing: 4, textAlign: 'center', marginBottom: 16,
          }} />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCerrar} style={{
            flex: 1, padding: '15px', borderRadius: 11, border: `1px solid ${C.borde}`,
            background: 'transparent', color: C.dim, fontSize: 15, fontWeight: 600, cursor: 'pointer',
          }}>Cancelar</button>
          <button disabled={!listo || enviando}
            onClick={() => onConfirmar({ motivo, nota: nota.trim(), foto, pin: pin.trim() })} style={{
              flex: 2, padding: '15px', borderRadius: 11, border: 'none',
              background: listo ? C.amarillo : '#33333c', color: listo ? '#2a1a00' : C.dim,
              fontSize: 15, fontWeight: 800, cursor: listo ? 'pointer' : 'not-allowed',
              opacity: enviando ? .6 : 1,
            }}>{enviando ? 'Registrando…' : 'Registrar devolución'}</button>
        </div>
      </div>
    </div>
  )
}

// Constancia en «Cerrados hoy»: para pelear un reclamo con PedidosYa.
function ConstanciaRetiro({ p }) {
  if (p.tipo_orden !== 'own_delivery' || p.estado !== 'retirado' || porEntregar(p)) return null
  return (
    <div style={{
      padding: '9px 15px', borderTop: `1px solid ${C.borde}`, background: '#0d2018',
      fontSize: 12, color: '#bff3d4',
    }}>
      ✅ Motorista marcó «en camino» {hora(p.retirado_at) || ''}
      {p.entregado_at && (
        <span style={{ color: C.dim }}>
          {' · '}bolsa entregada {hora(p.entregado_at)}{p.entregado_por ? ` por ${p.entregado_por}` : ''}
        </span>
      )}
      {p.entrega_foto_url && (
        <> · <VerFoto url={p.entrega_foto_url}>📷 foto</VerFoto></>
      )}
    </div>
  )
}

// Reloj sólo para lo que sigue sin contestar. Con la aceptación automática esto
// casi no aparece — cuando aparece, es que algo falló y hay que mirarlo.
function Reloj({ segundosBase, desde }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const queda = Math.max(0, (segundosBase ?? 0) - Math.floor((Date.now() - desde) / 1000))
  // Abajo de 2 minutos ya no se puede aceptar: DH exige que el acceptanceTime
  // esté al menos 2 min en el futuro.
  const col = queda < 120 ? C.rojo : queda < 300 ? C.amarillo : C.verde
  return (
    <div style={{ textAlign: 'right', minWidth: 74 }}>
      <div style={{
        fontSize: 22, fontWeight: 800, color: col, lineHeight: 1,
        fontVariantNumeric: 'tabular-nums',
        animation: queda > 0 && queda < 120 ? 'peyaLatido 1s ease-in-out infinite' : 'none',
      }}>{queda === 0 ? '⌛' : `${dosDig(Math.floor(queda / 60))}:${dosDig(queda % 60)}`}</div>
      <div style={{ fontSize: 9.5, color: C.dim, textTransform: 'uppercase', letterSpacing: .5 }}>
        {queda === 0 ? 'vencido' : 'para contestar'}
      </div>
    </div>
  )
}

// ── Hoja de rechazo ──
function HojaRechazo({ pedido, onCerrar, onConfirmar, enviando }) {
  const [motivo, setMotivo] = useState('')
  const [nota, setNota] = useState('')
  return (
    <div onClick={onCerrar} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', zIndex: 60,
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: C.card, borderTop: `2px solid ${C.rojo}`, borderRadius: '18px 18px 0 0',
        padding: '20px 18px 28px', width: '100%', maxWidth: 520, maxHeight: '86vh', overflowY: 'auto',
      }}>
        <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>
          Rechazar PeYa #{pedido.short_code || pedido.remote_order_id}
        </div>
        <div style={{ fontSize: 12.5, color: C.dim, marginBottom: 16 }}>
          El cliente recibe el aviso de PedidosYa. Elegí el motivo real: de esto salen sus reportes.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
          {MOTIVOS.filter((m) => !m.soloDelivery || pedido.tipo_orden !== 'pickup').map((m) => (
            <button key={m.v} onClick={() => setMotivo(m.v)} style={{
              padding: '13px 10px', borderRadius: 10, cursor: 'pointer', fontSize: 13.5,
              fontWeight: 600, textAlign: 'left', lineHeight: 1.25,
              border: `1px solid ${motivo === m.v ? C.rojo : C.borde}`,
              background: motivo === m.v ? '#2a1116' : '#141418',
              color: motivo === m.v ? '#ffd9dd' : C.texto,
            }}>{m.t}</button>
          ))}
        </div>
        <input value={nota} onChange={(e) => setNota(e.target.value)}
          placeholder="Detalle opcional (ej. se acabó el pan brioche)"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10,
            border: `1px solid ${C.borde}`, background: '#141418', color: C.texto,
            fontSize: 14, marginBottom: 16,
          }} />
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCerrar} style={{
            flex: 1, padding: '15px', borderRadius: 11, border: `1px solid ${C.borde}`,
            background: 'transparent', color: C.dim, fontSize: 15, fontWeight: 600, cursor: 'pointer',
          }}>Cancelar</button>
          <button disabled={!motivo || enviando} onClick={() => onConfirmar(motivo, nota)} style={{
            flex: 2, padding: '15px', borderRadius: 11, border: 'none',
            background: motivo ? C.rojo : '#33333c', color: motivo ? '#fff' : C.dim,
            fontSize: 15, fontWeight: 800, cursor: motivo ? 'pointer' : 'not-allowed',
            opacity: enviando ? .6 : 1,
          }}>{enviando ? 'Rechazando…' : 'Confirmar rechazo'}</button>
        </div>
      </div>
    </div>
  )
}

// ── Tarjeta ──
// El número manda. Todo lo demás está para confirmar que es el pedido correcto.
function Tarjeta({ p, ahoraBase, onAccion, onDevolucion, onSinCumplir, ocupado }) {
  const [abierto, setAbierto] = useState(false)
  const tipo = TIPO[p.tipo_orden] || TIPO.desconocido
  const est = ESTADO[p.estado] || { label: p.estado, col: C.dim }
  const productos = Array.isArray(p.productos) ? p.productos : []
  const cliente = [p.cliente?.firstName, p.cliente?.lastName].filter(Boolean).join(' ')
  const nota = p.comentarios?.customerComment
  const enCocina = p.estado === 'aceptado' || p.estado === 'preparado'
  const sinContestar = p.estado === 'recibido'
  const entregar = porEntregar(p)
  const cerrado = ['rechazado', 'retirado', 'cancelado'].includes(p.estado) && !entregar
  // Devolución: sólo lo que salió de la tienda (retirado) o PedidosYa canceló.
  const puedeDevolver = !p.devuelto_at && !entregar && ['retirado', 'cancelado'].includes(p.estado)
  // `peya_panel` trae el estado de la comanda. Si no lo trae (panel viejo en un
  // navegador sin recargar), no se traba nada: manda el servidor.
  const listoCocina = p.cocina?.listo !== false

  return (
    <div style={{
      background: C.card, borderRadius: 14, marginBottom: 12, overflow: 'hidden',
      border: `${entregar ? 2 : 1}px solid ${entregar ? C.verde : enCocina ? C.verde + '55' : sinContestar ? C.amarillo : C.borde}`,
      opacity: cerrado ? .65 : 1,
    }}>
      <div onClick={() => setAbierto((v) => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '14px 15px', cursor: 'pointer' }}>
        {/* El número, en grande. Es lo que grita el driver al llegar. */}
        <div style={{ textAlign: 'center', minWidth: 76 }}>
          <div style={{
            fontSize: 10, fontWeight: 800, color: C.morado, letterSpacing: 1,
            textTransform: 'uppercase', marginBottom: 1,
          }}>PeYa</div>
          <div style={{ fontSize: 32, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
            {p.short_code || '—'}
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{
              fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 20,
              background: `${entregar ? C.verde : est.col}1e`, color: entregar ? C.verde : est.col,
            }}>{entregar ? 'En camino · entregá' : est.label}</span>
            <span style={{ fontSize: 11.5, color: C.dim, fontVariantNumeric: 'tabular-nums' }}>
              🕐 {hora(p.recibido_at)} · {hace(p.recibido_segundos, ahoraBase)}
            </span>
            {p.es_prueba && (
              <span style={{
                fontSize: 9.5, fontWeight: 800, padding: '2px 6px', borderRadius: 5,
                background: '#3a2a00', color: C.amarillo, textTransform: 'uppercase', letterSpacing: .5,
              }}>Prueba</span>
            )}
          </div>
          <div style={{ fontSize: 13, color: C.texto, marginTop: 4, fontWeight: 600 }}>
            {tipo.et} {cliente || 'Cliente sin nombre'}
          </div>
          <div style={{ fontSize: 11.5, color: C.dim, marginTop: 1 }}>
            {productos.length} ítem{productos.length === 1 ? '' : 's'} · {tipo.label}
            {p.store_code ? ` · ${p.store_code}` : ''}
            {p.comanda_numero ? ` · comanda #${p.comanda_numero}` : ''}
          </div>
        </div>

        {sinContestar
          ? <Reloj segundosBase={p.segundos_restantes} desde={ahoraBase} />
          : <span style={{ color: C.dim, fontSize: 17 }}>{abierto ? '▾' : '▸'}</span>}
      </div>

      <Pasos p={p} />

      {abierto && (
        <div style={{ padding: '0 15px 12px' }}>
          <div style={{ borderTop: `1px solid ${C.borde}`, paddingTop: 11 }}>
            {productos.map((it, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, marginBottom: 6, fontSize: 13.5 }}>
                <span style={{ color: C.morado, fontWeight: 800, minWidth: 24 }}>{it.quantity}×</span>
                <span style={{ flex: 1 }}>{it.name}</span>
              </div>
            ))}
            {!productos.length && (
              <div style={{ fontSize: 13, color: C.dim }}>Sin detalle de productos.</div>
            )}
          </div>
          {nota && (
            <div style={{
              marginTop: 10, padding: '9px 11px', borderRadius: 9,
              background: '#2a2207', border: `1px solid ${C.amarillo}44`,
              fontSize: 12.5, color: '#ffe9b0',
            }}>📝 {nota}</div>
          )}
          {p.motivo_rechazo && (
            <div style={{ marginTop: 9, fontSize: 12.5, color: C.rojo }}>Rechazado: {p.motivo_rechazo}</div>
          )}
          {/* Un pedido que se ve vivo mientras se vence es el peor de los mundos. */}
          {p.respuesta_http >= 400 && (
            <div style={{
              marginTop: 10, padding: '9px 11px', borderRadius: 9,
              background: '#2a1116', border: `1px solid ${C.rojo}66`, fontSize: 12.5, color: '#ffc9cf',
            }}>⚠️ PedidosYa devolvió {p.respuesta_http}. Este pedido no está contestado de su lado.</div>
          )}
          {p.notas && (
            <div style={{ marginTop: 9, fontSize: 12, color: C.amarillo }}>⚠️ {p.notas}</div>
          )}
        </div>
      )}

      {/* Un solo botón, del ancho de la tarjeta: es lo único que hay que hacer.
          Mientras cocina no marque la comanda lista queda apagado y dice por qué:
          marcar retirado le manda `order_picked_up` a PedidosYa y eso no se
          revierte. El candado de verdad está en el servidor; esto es para que la
          cajera entienda la espera en vez de pelearse con un botón muerto. */}
      {/* Rider de PeYa: después de «Listo para el driver» no queda nada que apretar.
          El retiro lo confirma PedidosYa (ORDER_PICKED_UP) y con eso el servidor
          cierra la cuenta. Volver a mostrar el botón sólo invitaría a repetirlo. */}
      {p.estado === 'preparado' && tipo.cierre === 'preparado' && (
        <EsperandoEnCamino p={p} ahoraBase={ahoraBase} />
      )}
      {entregar && <AvisoEntregar p={p} ahoraBase={ahoraBase} />}

      {/* El motorista llegó y la comida todavía no está: que la cajera lo sepa. */}
      {p.estado === 'aceptado' && tipo.cierre === 'preparado' && p.motorista_llego_at && (
        <div style={{
          padding: '9px 15px', borderTop: `1px solid ${C.borde}`,
          background: '#14202e', color: C.azul, fontSize: 12.5, fontWeight: 700,
        }}>🛵 El motorista llegó {hora(p.motorista_llego_at)} · está esperando</div>
      )}

      <ConstanciaRetiro p={p} />
      <ConstanciaDevolucion p={p} />
      <ConstanciaSinCumplir p={p} />
      {enCocina && !p.sin_cumplir_at && onSinCumplir && (
        <button onClick={() => onSinCumplir(p)} style={{
          width: '100%', padding: '10px', border: 'none', borderTop: `1px solid ${C.borde}`,
          background: 'transparent', color: C.rojo, fontSize: 13, fontWeight: 700, cursor: 'pointer',
        }}>⛔ No lo podemos preparar (se acabó algo)</button>
      )}
      {puedeDevolver && (
        <button onClick={() => onDevolucion(p)} style={{
          width: '100%', padding: '10px', border: 'none', borderTop: `1px solid ${C.borde}`,
          background: 'transparent', color: C.amarillo, fontSize: 13, fontWeight: 700, cursor: 'pointer',
        }}>↩️ Registrar devolución (el combo volvió a la sucursal)</button>
      )}

      {enCocina && !(p.estado === 'preparado' && tipo.cierre === 'preparado') && (
        <>
          {!listoCocina && (
            <div style={{
              padding: '9px 15px', borderTop: `1px solid ${C.borde}`,
              background: '#2a2207', color: '#ffe9b0', fontSize: 12.5, fontWeight: 600,
            }}>
              🍳 {p.cocina?.motivo || 'Cocina todavía no marcó la comanda lista'}
              {p.comanda_numero ? ` · comanda #${p.comanda_numero} en el KDS` : ''}
            </div>
          )}
          <button disabled={ocupado || !listoCocina} onClick={() => onAccion(p, tipo.cierre)} style={{
            width: '100%', padding: '17px', border: 'none', borderTop: `1px solid ${C.borde}`,
            background: !listoCocina ? '#232a26' : ocupado ? '#2a3a30' : C.verde,
            color: !listoCocina ? C.dim : '#06210f',
            fontSize: 16.5, fontWeight: 800, cursor: listoCocina ? 'pointer' : 'not-allowed',
          }}>{!listoCocina ? 'Esperando a cocina' : ocupado ? 'Cerrando…' : tipo.boton}</button>
        </>
      )}

      {sinContestar && (
        <div style={{ display: 'flex', gap: 8, padding: '0 15px 14px' }}>
          <button disabled={ocupado} onClick={() => onAccion(p, 'rechazar')} style={{
            flex: 1, padding: '14px', borderRadius: 11, border: `1px solid ${C.rojo}`,
            background: 'transparent', color: C.rojo, fontSize: 14.5, fontWeight: 700, cursor: 'pointer',
          }}>Rechazar</button>
          <button disabled={ocupado} onClick={() => onAccion(p, 'aceptar')} style={{
            flex: 2, padding: '14px', borderRadius: 11, border: 'none',
            background: C.verde, color: '#06210f', fontSize: 15, fontWeight: 800, cursor: 'pointer',
          }}>{ocupado ? 'Enviando…' : 'Aceptar'}</button>
        </div>
      )}
    </div>
  )
}

const ROLES_SIMULAR = ['gerente', 'admin', 'superadmin', 'ejecutivo']

export default function PeyaInboxView({ user, onBack }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(null)
  const [rechazando, setRechazando] = useState(null)
  // { titulo, detalle, ejecutar(pinGerente) } mientras se pide el PIN del gerente.
  const [pidePin, setPidePin] = useState(null)
  const [devolviendo, setDevolviendo] = useState(null)
  const [sinCumplir, setSinCumplir] = useState(null)
  const [ahoraBase, setAhoraBase] = useState(Date.now())
  const [sonido, setSonido] = useState(() => localStorage.getItem('peya_sonido') !== '0')
  const idsVistos = useRef(null)
  // Pedidos cuyo motorista ya marcó «en camino» y esperan la bolsa (para avisar
  // una sola vez cuando aparece uno nuevo).
  const listosParaEntregar = useRef(null)

  const cargar = useCallback(async () => {
    if (!user?.pin) { setError('Sin PIN de sesión'); return }
    try {
      const { data: r, error: e } = await db.rpc('peya_panel', { p_pin: String(user.pin) })
      if (e) throw e
      // El timbre suena por lo que ENTRA, no por lo que falta contestar: con la
      // aceptación automática lo normal es que ya esté aceptado al aparecer.
      const activos = (r?.pedidos || []).filter((p) => ['recibido', 'aceptado'].includes(p.estado))
      const ids = new Set(activos.map((p) => p.id))
      if (idsVistos.current) {
        const nuevos = [...ids].filter((id) => !idsVistos.current.has(id))
        if (nuevos.length && sonido) timbre()
      }
      idsVistos.current = ids

      // El motorista marcó «en camino»: recién ahora se le puede dar la bolsa.
      const listos = (r?.pedidos || []).filter(porEntregar)
      if (listosParaEntregar.current) {
        const nuevos = listos.filter((p) => !listosParaEntregar.current.has(p.id))
        if (nuevos.length) {
          campanita()
          setAviso(`El motorista del PeYa #${nuevos.map((p) => p.short_code).join(', #')} marcó «en camino»: ya podés entregarle la bolsa`)
        }
      }
      listosParaEntregar.current = new Set(listos.map((p) => p.id))

      setData(r); setAhoraBase(Date.now()); setError('')
    } catch (e) { setError(e.message || 'No se pudo cargar') }
  }, [user?.pin, sonido])

  // Mientras haya una bolsa lista esperando el «en camino» del motorista se consulta
  // más seguido: la cajera tiene que enterarse apenas lo marque.
  const hayEsperaMotorista = (data?.pedidos || []).some((p) =>
    porEntregar(p) || (p.tipo_orden === 'own_delivery' && p.estado === 'preparado'))
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, hayEsperaMotorista ? 5000 : REFRESH_MS)
    return () => clearInterval(t)
  }, [cargar, hayEsperaMotorista])

  // Devolución: la foto es obligatoria, así que si no sube no se registra nada.
  const onDevolver = async (p, { motivo, nota, foto, pin }) => {
    setOcupado(p.remote_order_id); setError(''); setAviso('')
    try {
      const { data: g, error: eg } = await db.rpc('peya_es_gerente', { p_pin: pin })
      if (eg) throw eg
      if (!g?.ok) throw new Error('Ese PIN no es de un gerente')
      const blob = await comprimir(foto)
      const path = `peya-devoluciones/${p.short_code || p.id}-${Date.now()}.jpg`
      const { error: upErr } = await db.storage.from('despachos-fotos')
        .upload(path, blob, { cacheControl: '3600', upsert: false, contentType: 'image/jpeg' })
      if (upErr) throw new Error(`No se pudo subir la foto: ${upErr.message}`)
      const fotoUrl = db.storage.from('despachos-fotos').getPublicUrl(path).data?.publicUrl
      const { error: e } = await db.rpc('peya_registrar_devolucion', {
        p_pin: pin, p_orden_id: p.id, p_foto_url: fotoUrl, p_motivo: motivo, p_nota: nota || null,
      })
      if (e) throw e
      setAviso(`Devolución del PeYa #${p.short_code} registrada con foto`)
      setDevolviendo(null)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo registrar la devolución') }
    finally { setOcupado(null) }
  }

  // «No lo podemos preparar»: constancia + aviso a cocina. La cancelación en sí la
  // hace soporte de PedidosYa (la API no la permite con el pedido ya aceptado).
  const onReportarSinCumplir = async (p, { motivo, nota, pin }) => {
    setOcupado(p.remote_order_id); setError(''); setAviso('')
    try {
      const { error: e } = await db.rpc('peya_reportar_sin_cumplir', {
        p_pin: pin, p_orden_id: p.id, p_motivo: motivo, p_nota: nota || null,
      })
      if (e) throw e
      setAviso(`PeYa #${p.short_code}: cocina avisada. Ahora cancelalo con soporte de PedidosYa.`)
      setSinCumplir(null)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo registrar') }
    finally { setOcupado(null) }
  }

  // Abrir o cerrar la tienda EN PEDIDOSYA, no sólo acá. La diferencia importa: si
  // sólo cambiáramos nuestro estado, la caja creería que está cerrada y los pedidos
  // seguirían entrando igual. Por eso pasa por `peya-responder`, que consulta qué
  // permite cada plataforma, escribe allá, y sólo entonces mueve el estado local.
  //
  // El cierre va con plazo (30 min) a propósito: uno indefinido que nadie recuerda
  // reabrir es una sucursal apagada todo el día.
  const onTienda = async (abrir) => {
    setOcupado('__tienda__'); setError(''); setAviso('')
    try {
      const r = await fetch(`${URL_SB}/functions/v1/peya-responder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: String(user.pin), accion: 'tienda', abrir,
          motivo: abrir ? null : 'TOO_BUSY_KITCHEN', minutos: abrir ? null : 30,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) {
        throw new Error(
          j.error === 'sin_vendor' || j.error === 'sin_chain_code' ? j.message
          : j.error === 'rol_sin_permiso' ? j.message
          : j.error === 'ninguna_plataforma_cambiable'
            ? 'PedidosYa no permite cambiar el estado de esta tienda ahora'
          : j.error === 'consulta_en_curso'
            ? 'PedidosYa todavía no contesta el estado. Probá de nuevo en unos segundos.'
          : j.error === 'no_se_pudo_consultar' ? `PedidosYa respondió ${j.http}`
          : j.error || j.message || `HTTP ${r.status}`)
      }
      setAviso(abrir ? 'Tienda abierta en PedidosYa' : 'Tienda cerrada por 30 minutos')
      if (j.aviso) setAviso(`${abrir ? 'Abierta' : 'Cerrada'}, pero ${j.aviso}`)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo cambiar el estado de la tienda') }
    finally { setOcupado(null) }
  }

  // `pinGerente`: rechazar y cerrar a mano salen firmados por el gerente.
  const enviar = async (p, accion, motivo, mensaje, pinGerente) => {
    setOcupado(p.remote_order_id); setError(''); setAviso('')
    try {
      const r = await fetch(`${URL_SB}/functions/v1/peya-responder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: String(pinGerente || user.pin), remoteOrderId: p.remote_order_id, accion, motivo, mensaje,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) {
        throw new Error(
          j.error === 'pedido_de_otra_sucursal' ? 'Ese pedido es de otra sucursal'
          : j.error === 'cocina_no_termino' ? `Todavía no: ${j.message}`
          : j.respuesta?.http ? `PedidosYa respondió ${j.respuesta.http}`
          : j.error || j.message || `HTTP ${r.status}`)
      }
      // El cierre a cuentas por cobrar lo hace el servidor al confirmar el retiro.
      // Se avisa con el monto para que la cajera lo vea y no tenga que ir a buscarlo.
      if (j.cierre?.ok) {
        setAviso(`PeYa #${p.short_code} cerrado · $${Number(j.cierre.total).toFixed(2)} a cuentas por cobrar`)
      } else if (j.cierre && !j.cierre.ok) {
        setError(`Se avisó a PedidosYa, pero la cuenta NO se cerró: ${j.cierre.error}`)
      } else {
        setAviso(accion === 'rechazar' ? `PeYa #${p.short_code} rechazado` : `PeYa #${p.short_code} actualizado`)
      }
      setRechazando(null)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo enviar') }
    finally { setOcupado(null) }
  }

  // Rechazar y cerrar un pedido a mano son sólo de gerencia (reunión 28-nov).
  const onAccion = (p, accion) => {
    if (accion === 'rechazar') {
      setPidePin({
        titulo: `Rechazar PeYa #${p.short_code}`,
        ejecutar: (pin) => { setPidePin(null); setRechazando({ ...p, _pinGerente: pin }) },
      })
      return
    }
    if (accion === 'retirado') {
      setPidePin({
        titulo: `Cerrar PeYa #${p.short_code}`,
        detalle: 'Cerrar un pedido a mano es sólo del gerente. Pedile que ingrese su PIN.',
        ejecutar: (pin) => { setPidePin(null); enviar(p, 'retirado', null, null, pin) },
      })
      return
    }
    enviar(p, accion)
  }

  const simular = async () => {
    setError(''); setAviso('')
    try {
      // Va a la sucursal que el cajero tiene abierta en pantalla, no a la de su
      // usuario: Casa Matriz está excluida del POS, así que un superadmin no
      // podría ver nunca lo que simula en su propia sucursal.
      const { data: r, error: e } = await db.rpc('peya_simular_pedido', {
        p_pin: String(user.pin),
        p_store_code: user.store_code || null,
      })
      if (e) throw e
      setAviso(`Prueba creada en ${r?.sucursal || ''}: PeYa #${r?.shortCode || ''} — la comanda dice NO COCINAR`)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo simular') }
  }

  // Un pedido inventado prueba lo que uno se imaginó; uno de ayer prueba lo que
  // de verdad pide la gente. El lote reconstruye pedidos reales del CSV de
  // liquidación de PedidosYa y los hace entrar por el flujo completo.
  const simularLote = async () => {
    setError(''); setAviso('')
    if (!window.confirm(
      'Van a entrar 15 pedidos de PRUEBA reconstruidos de ayer.\n\n' +
      'Aparecen en esta bandeja sin contestar. Los que aceptes SÍ bajan al KDS ' +
      'marcados "NO COCINAR".\n\n¿Seguimos?')) return
    try {
      const { data: r, error: e } = await db.rpc('peya_simular_lote', {
        p_pin: String(user.pin), p_store_code: user.store_code || null,
        p_fecha: null, p_n: 15,
      })
      if (e) throw e
      setAviso(`${r?.creados || 0} pedidos de prueba creados en ${r?.sucursal || ''} ` +
               `(copiados del ${r?.fecha_origen || 'día anterior'})`)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo crear el lote') }
  }

  // 15 pedidos falsos en una tienda que está vendiendo tienen que poder borrarse
  // de un solo botón. Sólo toca lo que nació simulado.
  const limpiarPruebas = async () => {
    setError(''); setAviso('')
    if (!window.confirm('Borra TODOS los pedidos de prueba de esta sucursal, con sus comandas y cuentas. ¿Seguimos?')) return
    try {
      const { data: r, error: e } = await db.rpc('peya_limpiar_simulados', {
        p_pin: String(user.pin), p_store_code: user.store_code || null,
      })
      if (e) throw e
      setAviso(`Limpio: ${r?.pedidos_borrados || 0} pedidos, ${r?.cuentas_borradas || 0} cuentas, ` +
               `${r?.lineas_cocina_borradas || 0} líneas de cocina`)
      await cargar()
    } catch (e) { setError(e.message || 'No se pudo limpiar') }
  }

  const pedidos = data?.pedidos || []
  const sinContestar = pedidos.filter((p) => p.estado === 'recibido')
  const aEntregar = pedidos.filter(porEntregar)
  const enCocina = pedidos.filter((p) => ['aceptado', 'preparado'].includes(p.estado))
  const cerrados = pedidos.filter((p) =>
    ['rechazado', 'retirado', 'cancelado'].includes(p.estado) && !porEntregar(p))

  return (
    <div style={{ height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column',
                  background: C.fondo, color: C.texto,
                  fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif' }}>
      <style>{`@keyframes peyaLatido { 0%,100% { opacity: 1 } 50% { opacity: .35 } }`}</style>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px',
                    borderBottom: `1px solid ${C.borde}`, flexShrink: 0,
                    background: C.fondo, zIndex: 10 }}>
        <button onClick={onBack} style={{
          background: '#242430', color: C.texto, border: 'none', borderRadius: 8,
          padding: '8px 14px', fontSize: 14, fontWeight: 700, cursor: 'pointer',
        }}>← Volver</button>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>🛵 PedidosYa</div>
          <div style={{ fontSize: 12, color: C.dim }}>
            {data?.ve_todas ? 'Todas las sucursales' : (data?.sucursal || '…')}
            {' · '}{enCocina.length} en cocina
          </div>
        </div>
        <button
          onClick={() => setSonido((v) => { localStorage.setItem('peya_sonido', v ? '0' : '1'); return !v })}
          title="Sonido al entrar un pedido nuevo"
          style={{ marginLeft: 'auto', background: '#141418', border: `1px solid ${C.borde}`,
                   color: sonido ? C.verde : C.dim, borderRadius: 7, padding: '6px 10px',
                   fontSize: 11.5, cursor: 'pointer' }}>
          {sonido ? '🔔' : '🔕'}
        </button>
      </div>

      {/* Estado de la tienda en PedidosYa. Si está cerrada, la caja tiene que verlo
          antes que nada: "no entran pedidos" sin explicación es una llamada a soporte
          y media hora de ventas perdidas. Cerrar y abrir sólo lo puede quien manda. */}
      {data?.tienda && (
        <div style={{
          margin: '12px 14px 0', padding: '11px 14px', borderRadius: 10, flexShrink: 0,
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
          background: data.tienda.disponible ? '#0d2018' : '#2a1116',
          border: `1px solid ${data.tienda.disponible ? C.verde : C.rojo}66`,
        }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 800,
                          color: data.tienda.disponible ? '#bff3d4' : '#ffc9cf' }}>
              {data.tienda.disponible ? '🟢 Tienda abierta en PedidosYa' : '🔴 Tienda cerrada en PedidosYa'}
            </div>
            {!data.tienda.disponible && (
              <div style={{ fontSize: 12, color: C.dim, marginTop: 2 }}>
                {data.tienda.origen === 'plataforma' ? 'La cerró PedidosYa' : 'La cerramos nosotros'}
                {data.tienda.motivo ? ` · ${MOTIVO_CIERRE[data.tienda.motivo] || data.tienda.motivo}` : ''}
                {data.tienda.cerrada_hasta
                  ? ` · vuelve a abrir ${new Date(data.tienda.cerrada_hasta).toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })}`
                  : ' · sin fecha de reapertura'}
                {/* `changeable: false` en el contrato: el local no puede levantarlo. */}
                {data.tienda.levantable === false && ' · solo PedidosYa puede levantarlo'}
              </div>
            )}
          </div>
          {data.tienda.puede_cambiar && !(data.tienda.levantable === false && !data.tienda.disponible) && (
            <button
              onClick={() => onTienda(!data.tienda.disponible)}
              disabled={ocupado === '__tienda__'}
              style={{
                background: data.tienda.disponible ? '#3a1a1f' : '#12301f',
                border: `1px solid ${data.tienda.disponible ? C.rojo : C.verde}`,
                color: data.tienda.disponible ? '#ffc9cf' : '#bff3d4',
                borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 800,
                cursor: ocupado === '__tienda__' ? 'wait' : 'pointer',
                opacity: ocupado === '__tienda__' ? .6 : 1,
              }}>
              {data.tienda.disponible ? 'Cerrar 30 min' : 'Abrir ahora'}
            </button>
          )}
        </div>
      )}

      {(error || aviso) && (
        <div style={{
          margin: '12px 14px 0', padding: '12px 14px', borderRadius: 10, fontSize: 14,
          flexShrink: 0,
          background: error ? '#2a1116' : '#0d2018',
          border: `1px solid ${error ? C.rojo : C.verde}66`,
          color: error ? '#ffc9cf' : '#bff3d4', fontWeight: 600,
        }}>{error ? `⚠️ ${error}` : `✅ ${aviso}`}</div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
      <div style={{ padding: '14px 14px 40px', maxWidth: 620, margin: '0 auto' }}>
        {sinContestar.length > 0 && (
          <>
            <Seccion titulo="Sin contestar"
              nota="Con la aceptación automática esto no debería aparecer. Si está acá, revisalo." />
            {sinContestar.map((p) => (
              <Tarjeta key={p.id} p={p} ahoraBase={ahoraBase} onAccion={onAccion} onDevolucion={setDevolviendo} onSinCumplir={setSinCumplir}
                       ocupado={ocupado === p.remote_order_id} />
            ))}
          </>
        )}

        {aEntregar.length > 0 && (
          <>
            <Seccion titulo="Entregá ahora"
              nota="El motorista ya marcó «en camino»: dale la bolsa. El pedido ya quedó cerrado." />
            {aEntregar.map((p) => (
              <Tarjeta key={p.id} p={p} ahoraBase={ahoraBase} onAccion={onAccion} onDevolucion={setDevolviendo} onSinCumplir={setSinCumplir}
                       ocupado={ocupado === p.remote_order_id} />
            ))}
          </>
        )}

        {enCocina.length > 0 && (
          <>
            <Seccion titulo="En cocina / esperando al motorista"
              nota="No entregues ninguna bolsa hasta que su tarjeta se ponga verde." />
            {enCocina.map((p) => (
              <Tarjeta key={p.id} p={p} ahoraBase={ahoraBase} onAccion={onAccion} onDevolucion={setDevolviendo} onSinCumplir={setSinCumplir}
                       ocupado={ocupado === p.remote_order_id} />
            ))}
          </>
        )}

        {cerrados.length > 0 && (
          <>
            <Seccion titulo="Cerrados hoy" />
            {cerrados.map((p) => (
              <Tarjeta key={p.id} p={p} ahoraBase={ahoraBase} onAccion={onAccion} onDevolucion={setDevolviendo} onSinCumplir={setSinCumplir}
                       ocupado={ocupado === p.remote_order_id} />
            ))}
          </>
        )}

        {!pedidos.length && (
          <div style={{ textAlign: 'center', padding: '70px 20px', color: C.dim }}>
            <div style={{ fontSize: 44, marginBottom: 12 }}>🛵</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: C.texto }}>Sin pedidos de PedidosYa</div>
            <div style={{ fontSize: 13, marginTop: 6 }}>
              Cuando entre uno aparece acá solo{sonido ? ' y suena el timbre' : ''}.
            </div>
          </div>
        )}

        {ROLES_SIMULAR.includes(user.rol) && (
          <div style={{ marginTop: 26, display: 'grid', gap: 9 }}>
            <button onClick={simular} style={{
              width: '100%', padding: '13px', borderRadius: 10,
              border: `1px dashed ${C.borde}`, background: 'transparent', color: C.dim,
              fontSize: 13, cursor: 'pointer',
            }}>
              🧪 Simular un pedido de prueba
              <div style={{ fontSize: 11, marginTop: 3, color: '#5f5f6b' }}>
                Cae en {user.store_code} · la comanda sale marcada NO COCINAR · no toca PedidosYa
              </div>
            </button>

            <button onClick={simularLote} style={{
              width: '100%', padding: '13px', borderRadius: 10,
              border: `1px dashed ${C.borde}`, background: 'transparent', color: C.dim,
              fontSize: 13, cursor: 'pointer',
            }}>
              📦 Traer 15 pedidos de ayer
              <div style={{ fontSize: 11, marginTop: 3, color: '#5f5f6b' }}>
                Reconstruidos de los pedidos reales de {user.store_code} · del más barato al más caro
              </div>
            </button>

            <button onClick={limpiarPruebas} style={{
              width: '100%', padding: '13px', borderRadius: 10,
              border: `1px dashed ${C.rojo}66`, background: 'transparent', color: C.rojo,
              fontSize: 13, cursor: 'pointer',
            }}>
              🧹 Borrar todas las pruebas de {user.store_code}
              <div style={{ fontSize: 11, marginTop: 3, color: '#7a4a52' }}>
                Se lleva sus comandas y sus cuentas · no toca ningún pedido real
              </div>
            </button>
          </div>
        )}
      </div>
      </div>

      {rechazando && (
        <HojaRechazo
          pedido={rechazando}
          enviando={ocupado === rechazando.remote_order_id}
          onCerrar={() => setRechazando(null)}
          onConfirmar={(motivo, nota) => enviar(rechazando, 'rechazar', motivo, nota, rechazando._pinGerente)}
        />
      )}

      {pidePin && (
        <HojaPinGerente titulo={pidePin.titulo} detalle={pidePin.detalle}
          onCerrar={() => setPidePin(null)} onOk={(pin) => pidePin.ejecutar(pin)} />
      )}

      {devolviendo && (
        <HojaDevolucion
          pedido={devolviendo}
          enviando={ocupado === devolviendo.remote_order_id}
          onCerrar={() => setDevolviendo(null)}
          onConfirmar={(d) => onDevolver(devolviendo, d)}
        />
      )}

      {sinCumplir && (
        <HojaSinCumplir
          pedido={sinCumplir}
          enviando={ocupado === sinCumplir.remote_order_id}
          onCerrar={() => setSinCumplir(null)}
          onConfirmar={(d) => onReportarSinCumplir(sinCumplir, d)}
        />
      )}
    </div>
  )
}

function Seccion({ titulo, nota }) {
  return (
    <div style={{ margin: '4px 2px 10px' }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: C.dim,
                    textTransform: 'uppercase', letterSpacing: .7 }}>{titulo}</div>
      {nota && <div style={{ fontSize: 11.5, color: '#5f5f6b', marginTop: 2 }}>{nota}</div>}
    </div>
  )
}
