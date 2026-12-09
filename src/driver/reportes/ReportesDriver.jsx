// ────────────────────────────────────────────────────────────────────
// 🙋 Pestaña «Reportes» de la app del motorista (1-dic-2026, Jose)
// El motorista reporta un mandado que no le registraron, km mal marcados,
// un viaje fuera de horario, un viaje que no le apareció u otra cosa, y se
// lo manda por WhatsApp a su jefe directo (o a Jazmín/Francisco/Cesar/Jose).
// El jefe aprueba en el link con su PIN; recién ahí suma al bono.
// ────────────────────────────────────────────────────────────────────
import { useCallback, useEffect, useState } from 'react'
import { db } from '../../supabase'
import { ESTADO, TIPO_EMOJI } from './ReporteRevision'

const TIPOS = [
  { k: 'mandado',        t: 'Hice un mandado',            d: 'Me pidieron un mandado y no me aparece' },
  { k: 'km',             t: 'Los km están mal',           d: 'Un viaje marcó menos km de los que fueron' },
  { k: 'fuera_horario',  t: 'Fue fuera de horario',       d: 'Entregué después del cierre y no lo marcó' },
  { k: 'viaje_faltante', t: 'Un viaje no me apareció',    d: 'Hice una entrega que no sale en mi historial (también pedidos de caja o WhatsApp)' },
  { k: 'otro',           t: 'Otra cosa',                  d: 'Cualquier otro problema o equivocación' },
]

const hoySV = () => new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10)
const diasAtras = (n) => new Date(Date.now() - 6 * 3600e3 - n * 86400e3).toISOString().slice(0, 10)

// Los motoristas no vuelven a meter el PIN por días (la app no revisa si la
// sesión de 12 h venció). Los reportes sí la exigen: si venció, se pide el PIN
// una vez acá mismo y se renueva sin sacarlo de la app.
export const esSesionVencida = (e) => /sesi[oó]n venci/i.test(e?.message || '')

function PinSesion({ yo, onRenovada }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const entrar = async () => {
    if (pin.length < 4 || ocupado) return
    setOcupado(true); setErr('')
    const { data, error } = await db.rpc('driver_login', { p_pin: pin, p_user_agent: navigator.userAgent })
    setOcupado(false); setPin('')
    if (error) { setErr(error.message); return }
    if (!data || data.id !== yo.id) { setErr('PIN incorrecto'); return }
    onRenovada(data)
  }
  return (
    <div style={S.card}>
      <div style={{ fontWeight: 800, fontSize: 15 }}>🔒 Confirmá tu PIN</div>
      <p style={{ fontSize: 13, color: '#aaa', margin: '6px 0 10px' }}>Para hacer reportes necesitamos confirmar que sos vos. Es solo esta vez.</p>
      <input type="password" inputMode="numeric" autoFocus value={pin} placeholder="PIN"
        onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={e => e.key === 'Enter' && entrar()}
        style={{ ...S.inp, fontSize: 22, textAlign: 'center', letterSpacing: 6 }} />
      {err && <div style={{ ...S.err, marginTop: 8 }}>⚠️ {err}</div>}
      <button onClick={entrar} disabled={pin.length < 4 || ocupado} style={{ ...S.btnMain, marginTop: 10, opacity: pin.length >= 4 && !ocupado ? 1 : 0.5 }}>
        {ocupado ? 'Verificando…' : 'Confirmar'}
      </button>
    </div>
  )
}

export function linkAprobar(r) {
  return `${location.origin}/driver?aprobar=${r.link_token}`
}

export function linkWhatsApp(r, yoNombre) {
  const det = []
  if (r.tipo === 'km') det.push(`Viaje ${r.viaje?.orden || ''}: tiene ${Number(r.km_sistema || 0).toFixed(1)} km, fueron ${Number(r.km_reportado).toFixed(1)} km`)
  if (r.tipo === 'fuera_horario' && r.viaje) det.push(`Viaje ${r.viaje.orden || ''} entregado ${r.viaje.entregado || ''}`)
  if (r.tipo === 'viaje_faltante') det.push(r.numero_orden ? `Orden ${r.numero_orden}` : `Sin número de orden · ${Number(r.km_reportado || 0).toFixed(1)} km`)
  const txt = [
    `🛵 *Reporte de motorista* — ${yoNombre || r.motorista}`,
    `${TIPO_EMOJI[r.tipo]} ${r.tipo_label} (${r.fecha})`,
    ...det,
    `«${r.descripcion}»`,
    '',
    `Aprobalo o rechazalo acá con tu PIN del ERP:`,
    linkAprobar(r),
  ].join('\n')
  const tel = String(r.telefono || '').replace(/\D/g, '')
  return `https://wa.me/${tel}?text=${encodeURIComponent(txt)}`
}

export default function ReportesDriver({ yo, token, onSesion, viajeInicial, limpiarInicial }) {
  const [vencida, setVencida] = useState(!token)
  const [lista, setLista] = useState(null)
  const [nuevo, setNuevo] = useState(!!viajeInicial)
  const [enviado, setEnviado] = useState(null)
  const [err, setErr] = useState('')

  const cargar = useCallback(async () => {
    if (!token) { setVencida(true); return }
    const { data, error } = await db.rpc('motorista_mis_reportes', { p_token: token })
    if (esSesionVencida(error)) { setVencida(true); return }
    if (error) { setErr(error.message); setLista([]); return }
    setLista(data || [])
  }, [token])
  useEffect(() => { cargar() }, [cargar])

  const anular = async (r) => {
    if (!window.confirm('¿Anular este reporte?')) return
    const { error } = await db.rpc('motorista_reporte_anular', { p_token: token, p_id: r.id })
    if (esSesionVencida(error)) { setVencida(true); return }
    if (error) { setErr(error.message); return }
    cargar()
  }

  if (vencida) {
    return <PinSesion yo={yo} onRenovada={(data) => { onSesion(data); setVencida(false); setErr('') }} />
  }

  if (enviado) {
    return (
      <div style={S.card}>
        <div style={{ textAlign: 'center', fontSize: 34 }}>📨</div>
        <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 16 }}>Reporte guardado</div>
        <p style={{ fontSize: 13.5, color: '#bbb', textAlign: 'center' }}>
          Ahora mandáselo a <b>{enviado.aprobador}</b> por WhatsApp para que lo apruebe.
          {!enviado.telefono && <><br /><span style={{ color: '#fbbf24' }}>Todavía no tiene su número registrado: elegí su chat en WhatsApp.</span></>}
        </p>
        <a href={linkWhatsApp(enviado, yo.nombre)} target="_blank" rel="noopener" style={S.wa}>📲 Mandar por WhatsApp a {enviado.aprobador.split(' ')[0]}</a>
        <button onClick={() => { setEnviado(null); cargar() }} style={{ ...S.btnSec, marginTop: 10 }}>Listo</button>
      </div>
    )
  }

  if (nuevo) {
    return <NuevoReporte token={token} viajeInicial={viajeInicial} onVencida={() => setVencida(true)}
      onCancel={() => { setNuevo(false); limpiarInicial?.() }}
      onCreado={(r) => { setNuevo(false); limpiarInicial?.(); setEnviado(r) }} />
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <button onClick={() => setNuevo(true)} style={S.btnMain}>➕ Nuevo reporte</button>
      <div style={{ fontSize: 12, color: '#888', lineHeight: 1.45 }}>
        ¿Hiciste un mandado que no te aparece, o un viaje marcó mal los km? Reportalo y tu jefe lo aprueba.
        Solo se puede reportar hasta 3 días después.
      </div>
      {err && <div style={S.err}>⚠️ {err}</div>}
      {lista === null && <div style={S.dim}>Cargando…</div>}
      {lista?.length === 0 && <div style={{ ...S.dim, textAlign: 'center', paddingTop: 20 }}>No has hecho reportes.</div>}
      {lista?.map(r => {
        const e = ESTADO[r.estado] || ESTADO.pendiente
        return (
          <div key={r.id} style={S.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{TIPO_EMOJI[r.tipo]} {r.tipo_label}</div>
              <span style={{ fontSize: 12, fontWeight: 800, color: e.color, whiteSpace: 'nowrap' }}>{e.txt}</span>
            </div>
            <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>
              {r.fecha} · a {r.aprobador}{r.numero_orden ? ` · ${r.numero_orden}` : ''}{r.viaje?.orden ? ` · ${r.viaje.orden}` : ''}
            </div>
            <div style={{ fontSize: 13, color: '#ccc', marginTop: 4 }}>«{r.descripcion}»</div>
            {r.tipo === 'km' && (
              <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>
                {Number(r.km_sistema || 0).toFixed(1)} km → pediste {Number(r.km_reportado).toFixed(1)} km
                {r.valor_aprobado != null && <b style={{ color: '#4ade80' }}> · aprobados {Number(r.valor_aprobado).toFixed(1)} km</b>}
              </div>
            )}
            {r.estado !== 'pendiente' && r.resuelto_por && (
              <div style={{ fontSize: 12, color: e.color, marginTop: 4 }}>
                {r.estado === 'aprobado' ? 'Aprobó' : 'Rechazó'} {r.resuelto_por} · {r.resuelto}
                {r.comentario && <div style={{ color: '#aaa' }}>«{r.comentario}»</div>}
              </div>
            )}
            {r.estado === 'pendiente' && (
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <a href={linkWhatsApp(r, yo.nombre)} target="_blank" rel="noopener" style={{ ...S.wa, flex: 2, padding: '9px 8px', fontSize: 13 }}>📲 Reenviar</a>
                <button onClick={() => anular(r)} style={{ ...S.btnSec, flex: 1, padding: '9px 8px', fontSize: 13 }}>Anular</button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function NuevoReporte({ token, viajeInicial, onVencida, onCancel, onCreado }) {
  const [op, setOp] = useState(null)
  const [tipo, setTipo] = useState(viajeInicial?.tipo || null)
  const [viaje, setViaje] = useState(viajeInicial?.id || '')
  const [kmRep, setKmRep] = useState('')
  const [fecha, setFecha] = useState(hoySV())
  const [orden, setOrden] = useState('')
  const [desc, setDesc] = useState('')
  const [aprob, setAprob] = useState('')
  const [err, setErr] = useState('')
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    db.rpc('motorista_reporte_opciones', { p_token: token }).then(({ data, error }) => {
      if (esSesionVencida(error)) { onVencida(); return }
      if (error) { setErr(error.message); return }
      setOp(data)
      const jefe = (data?.aprobadores || []).find(a => a.es_jefe)
      if (jefe) setAprob(a => a || jefe.id)
    })
  }, [token]) // eslint-disable-line react-hooks/exhaustive-deps

  const necesitaViaje = tipo === 'km' || tipo === 'fuera_horario'
  const entregas = (op?.viajes || []).filter(v => v.tipo === 'entrega' && (tipo !== 'fuera_horario' || !v.fuera_horario))
  const vSel = entregas.find(v => v.id === viaje)

  const enviar = async () => {
    setErr(''); setOcupado(true)
    const p = { tipo, descripcion: desc.trim(), aprobador_id: aprob }
    if (necesitaViaje) p.viaje_id = viaje
    if (tipo === 'km' || tipo === 'viaje_faltante') p.km_reportado = kmRep
    if (!necesitaViaje) p.fecha = fecha
    if (tipo === 'viaje_faltante' && orden.trim()) p.numero_orden = orden.trim()
    const { data, error } = await db.rpc('motorista_reporte_crear', { p_token: token, p })
    setOcupado(false)
    if (esSesionVencida(error)) { onVencida(); return }
    if (error) { setErr(error.message); return }
    onCreado(data)
  }

  if (!tipo) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>¿Qué querés reportar?</div>
        {TIPOS.map(x => (
          <button key={x.k} onClick={() => setTipo(x.k)} style={S.tipoBtn}>
            <div style={{ fontSize: 15, fontWeight: 800 }}>{TIPO_EMOJI[x.k]} {x.t}</div>
            <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{x.d}</div>
          </button>
        ))}
        <button onClick={onCancel} style={S.btnSec}>Cancelar</button>
      </div>
    )
  }

  const t = TIPOS.find(x => x.k === tipo)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontWeight: 800, fontSize: 16 }}>{TIPO_EMOJI[tipo]} {t.t}</div>

      {necesitaViaje && (
        <label style={S.lbl}>¿Qué viaje? (últimos 3 días)
          <select value={viaje} onChange={e => setViaje(e.target.value)} style={S.inp}>
            <option value="">— Elegí el viaje —</option>
            {entregas.map(v => (
              <option key={v.id} value={v.id}>
                {v.fecha.slice(5)} {v.entregado || ''} · {v.orden || 'sin orden'} · {Number(v.km || 0).toFixed(1)} km{v.cliente ? ` · ${v.cliente}` : ''}
              </option>
            ))}
          </select>
          {op && entregas.length === 0 && <span style={{ color: '#fbbf24', fontSize: 12 }}>No tenés entregas en los últimos 3 días.</span>}
        </label>
      )}

      {tipo === 'km' && (
        <label style={S.lbl}>¿Cuántos km fueron de verdad? {vSel && <span style={{ color: '#888' }}>(hoy marca {Number(vSel.km || 0).toFixed(1)} km)</span>}
          <input type="number" inputMode="decimal" step="0.1" value={kmRep} onChange={e => setKmRep(e.target.value)} style={S.inp} placeholder="Ej. 16.5" />
        </label>
      )}

      {!necesitaViaje && (
        <label style={S.lbl}>¿Qué día fue?
          <select value={fecha} onChange={e => setFecha(e.target.value)} style={S.inp}>
            <option value={hoySV()}>Hoy</option>
            <option value={diasAtras(1)}>Ayer</option>
            <option value={diasAtras(2)}>Antier ({diasAtras(2).slice(5)})</option>
            <option value={diasAtras(3)}>{diasAtras(3).slice(5)}</option>
          </select>
        </label>
      )}

      {/* 8-dic-2026 (Cesar): muchas entregas (caja, WhatsApp, pedidos grandes) no tienen
          número de orden. Se piden los km; el número es opcional. */}
      {tipo === 'viaje_faltante' && (
        <>
          <label style={S.lbl}>¿Cuántos km fue el viaje?
            <input type="number" inputMode="decimal" step="0.1" value={kmRep} onChange={e => setKmRep(e.target.value)} style={S.inp} placeholder="Ej. 7.5" />
          </label>
          <label style={S.lbl}>Número de orden <span style={{ color: '#888' }}>(solo si lo tenés)</span>
            <input value={orden} onChange={e => setOrden(e.target.value)} style={S.inp} placeholder="Opcional · Ej. WEB-1A2B3C4D" autoCapitalize="characters" />
          </label>
        </>
      )}

      <label style={S.lbl}>{tipo === 'mandado' ? '¿Qué mandado fue y quién te lo pidió?' : tipo === 'viaje_faltante' ? '¿A quién se lo llevaste y a dónde?' : 'Contá qué pasó'}
        <textarea rows={3} value={desc} onChange={e => setDesc(e.target.value)} style={S.inp}
          placeholder={tipo === 'mandado' ? 'Ej. Fui a traer hielo a la Selectos, me lo pidió el gerente' :
            tipo === 'km' ? 'Ej. Había calle cerrada y me tocó dar la vuelta por la Escalón' :
            tipo === 'viaje_faltante' ? 'Ej. Pedido de caja de José Orellana, 25 hot dogs, a la colonia Escalón' : 'Explicá con detalle'} />
      </label>

      <div style={S.lbl}>¿A quién se lo mandás?
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
          {(op?.aprobadores || []).map(a => (
            <button key={a.id} onClick={() => setAprob(a.id)}
              style={{ ...S.aprobBtn, borderColor: aprob === a.id ? '#E63946' : '#2a2a2a', background: aprob === a.id ? '#2a1214' : '#1a1a1a' }}>
              <span style={{ fontWeight: 700 }}>{aprob === a.id ? '🔘' : '⚪'} {a.nombre}</span>
              <span style={{ fontSize: 11.5, color: a.es_jefe ? '#4ade80' : '#888' }}>{a.etiqueta}</span>
            </button>
          ))}
          {tipo === 'mandado' && <span style={{ fontSize: 11.5, color: '#888' }}>Tip: mandáselo a quien te pidió el mandado.</span>}
        </div>
      </div>

      {err && <div style={S.err}>⚠️ {err}</div>}

      <button onClick={enviar} disabled={ocupado} style={{ ...S.btnMain, opacity: ocupado ? 0.6 : 1 }}>
        {ocupado ? 'Guardando…' : 'Guardar y mandar por WhatsApp'}
      </button>
      <button onClick={() => (viajeInicial ? onCancel() : setTipo(null))} style={S.btnSec}>Volver</button>
    </div>
  )
}

const S = {
  card: { background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: '12px 14px' },
  dim: { fontSize: 13, color: '#888', margin: '8px 0' },
  err: { background: '#3b1414', color: '#fca5a5', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 },
  btnMain: { width: '100%', padding: 14, borderRadius: 12, border: 'none', background: '#E63946', color: '#fff', fontSize: 15, fontWeight: 800, cursor: 'pointer' },
  btnSec: { width: '100%', padding: 12, borderRadius: 12, border: '1px solid #333', background: 'transparent', color: '#bbb', fontSize: 14, fontWeight: 700, cursor: 'pointer' },
  wa: { display: 'block', textAlign: 'center', padding: 14, borderRadius: 12, background: '#25D366', color: '#062b12', fontWeight: 800, fontSize: 15, textDecoration: 'none' },
  tipoBtn: { textAlign: 'left', background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12, padding: '12px 14px', color: '#f0f0f0', cursor: 'pointer' },
  aprobBtn: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, border: '1px solid', borderRadius: 10,
              padding: '10px 12px', color: '#f0f0f0', cursor: 'pointer', fontSize: 14, textAlign: 'left' },
  lbl: { fontSize: 13, color: '#ccc', fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 },
  inp: { width: '100%', background: '#111', border: '1px solid #333', borderRadius: 10, padding: '11px 12px', color: '#f0f0f0',
         fontSize: 15, boxSizing: 'border-box', fontFamily: 'inherit', fontWeight: 400 },
}
