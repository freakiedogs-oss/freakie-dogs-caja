// ─────────────────────────────────────────────────────────────────────────────
// Cupones de regalo (30-nov-2026, Cesar)
// Gerentes, RRHH y dirección generan cupones con motivo obligatorio. Código
// corto de 5 (sin 0/O/1/I/L), 30 días fijos, vale en todas las sucursales y en
// la web, un solo uso. Se canjea en la caja (POS → «🎟 Canjear cupón») o en el
// menú de domicilios (aparece solo con el teléfono del cliente o con el código).
// El aviso al cliente sale por WhatsApp desde el teléfono de quien lo genera
// (más adelante: número oficial vía Cloud API de Meta).
// BD: tabla cupones_regalo + RPCs cupon_regalo_* (migración cupones_regalo_base).
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useMemo } from 'react'
import { db } from '../../supabase'

const c = {
  bg: '#0f0f0f', card: '#1a1a1a', border: '#2a2a2a', red: '#e63946', green: '#4ade80', yellow: '#fbbf24',
  orange: '#f97316', blue: '#60a5fa', purple: '#a78bfa', text: '#f0f0f0', dim: '#888',
}
const n = (x) => Number(x) || 0
const fmt = (x) => `$${n(x).toFixed(2)}`
const MOTIVOS = [
  { v: 'Queja de pedido', e: '😞' }, { v: 'Error de cocina', e: '🍳' }, { v: 'Retraso delivery', e: '⏱️' },
  { v: 'Cliente frecuente', e: '⭐' }, { v: 'Empleado', e: '👷' }, { v: 'Marketing', e: '📣' }, { v: 'Otro', e: '📝' },
]
const TIPOS = [
  { v: 'producto', l: '🍔 Producto gratis' }, { v: 'monto', l: '$ Monto' },
  { v: 'pct', l: '% Porcentaje' }, { v: 'envio', l: '🛵 Envío gratis' },
]
const ESTADO = {
  vigente: { l: 'Vigente', col: c.green }, usado: { l: 'Usado', col: c.blue },
  vencido: { l: 'Vencido', col: c.dim }, anulado: { l: 'Anulado', col: c.red },
}
const VE_TODO = ['superadmin', 'admin', 'ejecutivo', 'rrhh']

// Quincenas en hora de El Salvador
const hoySV = () => { const d = new Date(Date.now() - 6 * 3600 * 1000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) }
const iso = (d) => d.toISOString().slice(0, 10)
function quincena(offset = 0) {
  const h = hoySV(); let y = h.getUTCFullYear(), m = h.getUTCMonth(), q = h.getUTCDate() <= 15 ? 0 : 1
  let idx = (y * 12 + m) * 2 + q + offset
  y = Math.floor(idx / 24); m = Math.floor((idx % 24) / 2); q = idx % 2
  const desde = new Date(Date.UTC(y, m, q ? 16 : 1)), hasta = q ? new Date(Date.UTC(y, m + 1, 0)) : new Date(Date.UTC(y, m, 15))
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  return { desde: iso(desde), hasta: iso(hasta), label: `${desde.getUTCDate()}–${hasta.getUTCDate()} ${MES[m]} ${y}` }
}
const fechaCorta = (s) => s ? new Date(s).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

function mensajeWA(cp, quien) {
  const nombre = (cp.cliente || '').split(' ')[0]
  return `Hola ${nombre} 👋 Freakie Dogs te regala:\n\n🎁 *${cp.descripcion}*\n\nTu código: *${cp.codigo}*\n\n` +
    `Vale 30 días, una sola vez, en cualquier sucursal o en pedidos.freakiedogs.com ` +
    `(si pedís con este número te aparece solito).\n\n— ${quien}, Freakie Dogs`
}
const linkWA = (cp, quien) => `https://wa.me/503${cp.telefono}?text=${encodeURIComponent(mensajeWA(cp, quien))}`
// Costo estimado del cupón (lo aplicado si ya se usó; si no, su valor de referencia)
const costo = (cp) => cp.valor_aplicado != null ? n(cp.valor_aplicado)
  : cp.tipo === 'producto' ? n(cp.valor_ref) : cp.tipo === 'monto' ? n(cp.valor) : 0

const inp = { width: '100%', background: '#1e1e1e', border: '1px solid #333', borderRadius: 8, padding: '10px 12px', color: c.text, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' }
const lbl = { fontSize: 12, color: c.dim, margin: '14px 0 6px', display: 'block' }
const card = { background: c.card, border: `1px solid ${c.border}`, borderRadius: 12, padding: 14, marginBottom: 10 }
const chipS = (on) => ({ padding: '8px 10px', borderRadius: 8, cursor: 'pointer', fontSize: 12.5, fontFamily: 'inherit',
  background: on ? '#e6394622' : '#111', border: `1px solid ${on ? c.red : c.border}`, color: on ? '#fff' : '#aaa' })
const btn = (bg, col = '#fff') => ({ padding: '12px 14px', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer', background: bg, color: col, fontFamily: 'inherit' })

function Chip({ etq, val, col }) {
  return (
    <div style={{ background: '#111', borderRadius: 10, padding: '8px 10px', minWidth: 90, flex: 1, textAlign: 'center' }}>
      <div style={{ fontSize: 18, fontWeight: 800, color: col || c.text }}>{val}</div>
      <div style={{ fontSize: 11, color: c.dim }}>{etq}</div>
    </div>
  )
}

// ── Formulario «Nuevo» ─────────────────────────────────────────────────────
function Nuevo({ user, show, onCreado }) {
  const [productos, setProductos] = useState([])
  const [f, setF] = useState({ cliente_nombre: '', telefono: '', tipo: 'producto', producto: '', valor: '', motivo_categoria: '', motivo: '' })
  const [guardando, setGuardando] = useState(false)
  const [hecho, setHecho] = useState(null)
  const set = (k, v) => setF(p => ({ ...p, [k]: v }))

  useEffect(() => {
    db.rpc('cupon_regalo_productos').then(({ data }) => {
      setProductos(data || [])
      if (data?.length) setF(p => ({ ...p, producto: p.producto || (data.find(x => /combo freakie dog/i.test(x.nombre)) || data[0]).nombre }))
    })
  }, [])

  const tel = f.telefono.replace(/\D/g, '').slice(-8)
  const valorOk = f.tipo === 'envio' || (f.tipo === 'producto' ? !!f.producto
    : f.tipo === 'monto' ? n(f.valor) > 0 && n(f.valor) <= 100 : n(f.valor) >= 5 && n(f.valor) <= 100)
  const ok = f.cliente_nombre.trim().length >= 2 && tel.length === 8 && valorOk && f.motivo_categoria && f.motivo.trim().length >= 15
  const falta = !f.cliente_nombre.trim() ? 'Escribí el nombre del cliente' : tel.length !== 8 ? 'Escribí el teléfono (8 dígitos)'
    : !valorOk ? 'Elegí qué le regalás' : !f.motivo_categoria ? 'Elegí el motivo' : f.motivo.trim().length < 15 ? `Explicá el motivo (faltan ${15 - f.motivo.trim().length} letras)` : ''

  const generar = async () => {
    if (!ok || guardando) return
    setGuardando(true)
    const { data, error } = await db.rpc('cupon_regalo_crear', { p_quien: user.id, p: { ...f, telefono: tel } })
    setGuardando(false)
    if (error) { show(error.message, 'error'); return }
    setHecho(data); onCreado?.()
  }
  const otro = () => { setHecho(null); setF(p => ({ ...p, cliente_nombre: '', telefono: '', valor: '', motivo_categoria: '', motivo: '' })) }

  if (hecho) return (
    <div>
      <div style={{ ...card, textAlign: 'center' }}>
        <div style={{ fontSize: 12, color: c.dim }}>Cupón generado para <b style={{ color: c.text }}>{hecho.cliente}</b></div>
        <div style={{ fontSize: 42, fontWeight: 900, letterSpacing: 8, color: c.yellow, fontFamily: 'ui-monospace,Menlo,Consolas,monospace', margin: '8px 0' }}>{hecho.codigo}</div>
        <div style={{ fontSize: 16, fontWeight: 700, color: c.text }}>🎁 {hecho.descripcion}</div>
        <div style={{ fontSize: 12, color: c.dim, marginTop: 4 }}>Vence en 30 días · todas las sucursales y la web · 1 solo uso</div>
      </div>
      <a href={linkWA(hecho, user.nombre || 'Freakie Dogs')} target="_blank" rel="noreferrer"
         style={{ ...btn('#25D366', '#063'), display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 6 }}>💬 Enviar por WhatsApp</a>
      <div style={{ fontSize: 11.5, color: c.dim, textAlign: 'center', marginBottom: 12 }}>Se abre tu WhatsApp con el mensaje ya escrito. Solo tocás enviar.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={{ ...btn('#333'), flex: 1 }} onClick={() => { navigator.clipboard?.writeText(hecho.codigo); show('Código copiado', 'success') }}>📋 Copiar código</button>
        <button style={{ ...btn('#333'), flex: 1 }} onClick={otro}>➕ Otro cupón</button>
      </div>
    </div>
  )

  return (
    <div>
      <div style={card}>
        <span style={{ ...lbl, marginTop: 0 }}>¿Para quién es?</span>
        <input style={inp} placeholder="Nombre del cliente" value={f.cliente_nombre} onChange={e => set('cliente_nombre', e.target.value)} />
        <input style={{ ...inp, marginTop: 8 }} placeholder="Teléfono (8 dígitos)" inputMode="tel" value={f.telefono} onChange={e => set('telefono', e.target.value)} />
        <div style={{ fontSize: 11.5, color: c.dim, marginTop: 6 }}>El cupón queda ligado a este número: en la web le aparece solo.</div>

        <span style={lbl}>¿Qué le regalás?</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {TIPOS.map(t => <button key={t.v} style={chipS(f.tipo === t.v)} onClick={() => { set('tipo', t.v); set('valor', t.v === 'pct' ? '20' : '') }}>{t.l}</button>)}
        </div>
        <div style={{ marginTop: 8 }}>
          {f.tipo === 'producto' && (
            <select style={inp} value={f.producto} onChange={e => set('producto', e.target.value)}>
              {productos.map(p => <option key={p.nombre} value={p.nombre}>{p.nombre} · {fmt(p.precio)}</option>)}
            </select>
          )}
          {f.tipo === 'monto' && <input style={inp} type="number" min="0.25" max="100" step="0.25" placeholder="$ de descuento (ej. 5)" value={f.valor} onChange={e => set('valor', e.target.value)} />}
          {f.tipo === 'pct' && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[10, 15, 20, 25, 50, 100].map(p => <button key={p} style={chipS(String(f.valor) === String(p))} onClick={() => set('valor', String(p))}>{p}%</button>)}
            </div>
          )}
          {f.tipo === 'envio' && <div style={{ fontSize: 12, color: c.dim }}>El envío del próximo pedido a domicilio (en la web) sale gratis.</div>}
          {f.tipo === 'producto' && <div style={{ fontSize: 11.5, color: c.dim, marginTop: 6 }}>Para usarlo, el cliente pide ese producto y se le descuenta completo.</div>}
        </div>
      </div>

      <div style={card}>
        <span style={{ ...lbl, marginTop: 0 }}>Motivo (obligatorio)</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {MOTIVOS.map(m => <button key={m.v} style={chipS(f.motivo_categoria === m.v)} onClick={() => set('motivo_categoria', m.v)}>{m.e} {m.v}</button>)}
        </div>
        <textarea style={{ ...inp, marginTop: 8, resize: 'none' }} rows={3} placeholder="Explicá qué pasó (mínimo 15 letras)"
                  value={f.motivo} onChange={e => set('motivo', e.target.value)} />
        <div style={{ fontSize: 11.5, color: c.dim, marginTop: 8 }}>Vence en 30 días · vale en todas las sucursales y en la web · queda firmado a tu nombre.</div>
      </div>
      {falta && <div style={{ fontSize: 12, color: c.yellow, margin: '0 2px 8px' }}>⚠️ {falta}</div>}
      <button style={{ ...btn(c.red), width: '100%', opacity: ok ? 1 : 0.4 }} disabled={!ok || guardando} onClick={generar}>
        {guardando ? 'Generando…' : 'Generar cupón'}
      </button>
    </div>
  )
}

// ── Lista (mis cupones / todos) ─────────────────────────────────────────────
function Tarjeta({ cp, user, veTodo, repetidos, show, recargar }) {
  const [abierto, setAbierto] = useState(false)
  const [expl, setExpl] = useState('')
  const e = ESTADO[cp.estado] || ESTADO.vigente
  const mio = cp.creado_por === user.id
  const anular = async () => {
    const motivo = window.prompt(`¿Anular el cupón ${cp.codigo}? Escribí por qué:`)
    if (motivo == null) return
    const { error } = await db.rpc('cupon_regalo_anular', { p_quien: user.id, p_id: cp.id, p_motivo: motivo })
    if (error) show(error.message, 'error'); else { show('Cupón anulado', 'success'); recargar() }
  }
  const pedir = async () => {
    const { error } = await db.rpc('cupon_regalo_pedir_explicacion', { p_quien: user.id, p_id: cp.id })
    if (error) show(error.message, 'error'); else { show('Explicación pedida', 'success'); recargar() }
  }
  const explicar = async () => {
    const { error } = await db.rpc('cupon_regalo_explicar', { p_quien: user.id, p_id: cp.id, p_texto: expl })
    if (error) show(error.message, 'error'); else { show('Explicación enviada', 'success'); recargar() }
  }
  const pendienteExpl = cp.explicacion_pedida_at && !cp.explicacion
  return (
    <div style={{ ...card, borderColor: pendienteExpl && mio ? c.orange : c.border }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, cursor: 'pointer' }} onClick={() => setAbierto(!abierto)}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: c.text }}>
            <span style={{ fontFamily: 'ui-monospace,Menlo,Consolas,monospace', color: c.yellow, letterSpacing: 2, marginRight: 8 }}>{cp.codigo}</span>
            {cp.descripcion}
          </div>
          <div style={{ fontSize: 12, color: c.dim, marginTop: 2 }}>
            {cp.cliente} · {cp.telefono}{veTodo && ` · dio: ${cp.creado_por_nombre}${cp.creado_sucursal ? ` (${cp.creado_sucursal})` : ''}`}
          </div>
          <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>{cp.motivo_categoria} — {cp.motivo}</div>
          {(repetidos[cp.telefono] || cp.es_empleado) && (
            <div style={{ fontSize: 11.5, color: c.orange, marginTop: 4 }}>
              {repetidos[cp.telefono] ? `⚠️ Este teléfono tiene ${repetidos[cp.telefono]} cupones en 30 días ` : ''}
              {cp.es_empleado ? '👷 El teléfono es de un empleado' : ''}
            </div>
          )}
          {pendienteExpl && <div style={{ fontSize: 11.5, color: c.orange, marginTop: 4 }}>💬 RRHH / dirección pidió una explicación</div>}
          {cp.explicacion && <div style={{ fontSize: 12, color: c.text, marginTop: 4 }}>💬 Explicación: {cp.explicacion}</div>}
        </div>
        <div style={{ textAlign: 'right', flex: 'none' }}>
          <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 10, background: e.col + '22', color: e.col }}>{e.l}</span>
          <div style={{ fontSize: 11, color: c.dim, marginTop: 6 }}>{fechaCorta(cp.creado_at)}</div>
          {cp.estado === 'vigente' && <div style={{ fontSize: 11, color: c.dim }}>vence en {cp.dias} d</div>}
        </div>
      </div>
      {abierto && (
        <div style={{ marginTop: 10, borderTop: `1px solid ${c.border}`, paddingTop: 10 }}>
          {cp.estado === 'usado' && (
            <div style={{ fontSize: 12.5, color: c.text, marginBottom: 8 }}>
              ✅ Usado el {fechaCorta(cp.usado_at)} {cp.usado_canal === 'web' ? 'en la web' : 'en caja'}{cp.usado_sucursal ? ` · ${cp.usado_sucursal}` : ''}
              {cp.valor_aplicado != null && ` · ${fmt(cp.valor_aplicado)}`}
            </div>
          )}
          {cp.estado === 'anulado' && cp.anulado_motivo && <div style={{ fontSize: 12.5, color: c.red, marginBottom: 8 }}>Anulado: {cp.anulado_motivo}</div>}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {cp.estado === 'vigente' && (
              <a href={linkWA(cp, cp.creado_por_nombre || user.nombre || 'Freakie Dogs')} target="_blank" rel="noreferrer"
                 style={{ ...btn('#25D366', '#063'), padding: '8px 12px', fontSize: 13, textDecoration: 'none' }}>💬 Reenviar</a>
            )}
            {cp.estado === 'vigente' && (mio || veTodo) && <button style={{ ...btn('#333'), padding: '8px 12px', fontSize: 13 }} onClick={anular}>✕ Anular</button>}
            {veTodo && !mio && !cp.explicacion_pedida_at && <button style={{ ...btn('#333'), padding: '8px 12px', fontSize: 13 }} onClick={pedir}>💬 Pedir explicación</button>}
          </div>
          {pendienteExpl && mio && (
            <div style={{ marginTop: 10 }}>
              <textarea style={{ ...inp, resize: 'none' }} rows={2} placeholder="Explicá por qué diste este cupón" value={expl} onChange={e => setExpl(e.target.value)} />
              <button style={{ ...btn(c.red), marginTop: 6, width: '100%', opacity: expl.trim().length >= 10 ? 1 : 0.4 }} disabled={expl.trim().length < 10} onClick={explicar}>Enviar explicación</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Reporte ────────────────────────────────────────────────────────────────
function Reporte({ lista, repetidos, q }) {
  const porEmisor = useMemo(() => {
    const m = {}
    lista.filter(x => x.estado !== 'anulado').forEach(x => {
      const k = x.creado_por
      m[k] = m[k] || { nombre: x.creado_por_nombre, suc: x.creado_sucursal || x.creado_store || '—', dados: 0, usados: 0, costo: 0, motivos: {} }
      m[k].dados++; if (x.estado === 'usado') { m[k].usados++; m[k].costo += costo(x) }
      m[k].motivos[x.motivo_categoria] = (m[k].motivos[x.motivo_categoria] || 0) + 1
    })
    return Object.values(m).sort((a, b) => b.dados - a.dados)
  }, [lista])
  const porMotivo = useMemo(() => {
    const m = {}
    lista.filter(x => x.estado !== 'anulado').forEach(x => { m[x.motivo_categoria] = (m[x.motivo_categoria] || 0) + 1 })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [lista])
  const vivos = lista.filter(x => x.estado !== 'anulado')
  const usados = vivos.filter(x => x.estado === 'usado')
  const gastado = usados.reduce((s, x) => s + costo(x), 0)
  const empleados = vivos.filter(x => x.es_empleado)
  const telsRep = Object.entries(repetidos)

  const exportar = () => {
    const cols = ['codigo', 'creado_at', 'creado_por_nombre', 'creado_sucursal', 'cliente', 'telefono', 'descripcion', 'motivo_categoria', 'motivo', 'estado', 'usado_at', 'usado_canal', 'usado_sucursal', 'valor_aplicado', 'explicacion']
    const csv = [cols.join(','), ...lista.map(x => cols.map(k => `"${String(x[k] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `cupones_${q.desde}_${q.hasta}.csv`; a.click()
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <Chip etq="cupones dados" val={vivos.length} col={c.purple} />
        <Chip etq="canjeados" val={`${usados.length}${vivos.length ? ` (${Math.round(usados.length / vivos.length * 100)}%)` : ''}`} col={c.green} />
        <Chip etq="costo canjeado" val={fmt(gastado)} col={c.yellow} />
        <Chip etq="anulados" val={lista.length - vivos.length} col={c.red} />
      </div>
      <div style={{ ...card, overflowX: 'auto' }}>
        <div style={{ fontWeight: 700, color: c.text, marginBottom: 8 }}>Por persona que los dio</div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, color: c.text }}>
          <thead><tr>{['Quién', 'Sucursal', 'Dados', 'Canjeados', 'Costo', 'Motivo más común'].map(h => <th key={h} style={{ color: c.dim, fontWeight: 600, textAlign: 'left', padding: '6px', borderBottom: `1px solid ${c.border}` }}>{h}</th>)}</tr></thead>
          <tbody>
            {porEmisor.map((r, i) => (
              <tr key={i}>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f', fontWeight: 700 }}>{r.nombre}</td>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f' }}>{r.suc}</td>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f' }}>{r.dados}</td>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f' }}>{r.usados}</td>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f', color: c.green }}>{fmt(r.costo)}</td>
                <td style={{ padding: 6, borderBottom: '1px solid #1f1f1f' }}>{Object.entries(r.motivos).sort((a, b) => b[1] - a[1])[0]?.[0]}</td>
              </tr>
            ))}
            {porEmisor.length === 0 && <tr><td colSpan={6} style={{ padding: 10, color: c.dim }}>Sin cupones en esta quincena.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={card}>
        <div style={{ fontWeight: 700, color: c.text, marginBottom: 8 }}>Por motivo</div>
        {porMotivo.map(([m, k]) => (
          <div key={m} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0', fontSize: 13, color: c.text }}>
            <span style={{ width: 140 }}>{m}</span>
            <div style={{ flex: 1, height: 8, background: '#2a2a2a', borderRadius: 4 }}><div style={{ width: `${k / Math.max(...porMotivo.map(x => x[1])) * 100}%`, height: '100%', background: c.red, borderRadius: 4 }} /></div>
            <b style={{ width: 30, textAlign: 'right' }}>{k}</b>
          </div>
        ))}
        {porMotivo.length === 0 && <div style={{ color: c.dim, fontSize: 13 }}>—</div>}
      </div>
      <div style={card}>
        <div style={{ fontWeight: 700, color: c.text, marginBottom: 8 }}>⚠️ Alertas</div>
        {telsRep.map(([t, k]) => <div key={t} style={{ fontSize: 13, color: c.text, padding: '5px 0' }}>📱 {t} recibió <b>{k} cupones</b> en los últimos 30 días</div>)}
        {empleados.map(x => <div key={x.id} style={{ fontSize: 13, color: c.text, padding: '5px 0' }}>👷 {x.codigo} se dio a un teléfono de empleado ({x.cliente}) · lo dio {x.creado_por_nombre}</div>)}
        {telsRep.length === 0 && empleados.length === 0 && <div style={{ color: c.dim, fontSize: 13 }}>Sin alertas 👍</div>}
      </div>
      <button style={{ ...btn('#333'), width: '100%' }} onClick={exportar}>⬇️ Exportar a Excel (CSV)</button>
    </div>
  )
}

// ── Vista principal ────────────────────────────────────────────────────────
export default function CuponesView({ user, show: showProp }) {
  const [toast, setToast] = useState(null)
  const show = useCallback((msg, tipo) => {
    if (showProp) return showProp(msg, tipo)
    setToast({ msg, tipo }); setTimeout(() => setToast(null), 3000)
  }, [showProp])
  const veTodo = VE_TODO.includes(user?.rol)
  const [tab, setTab] = useState('nuevo')
  const [qOff, setQOff] = useState(0)
  const q = useMemo(() => quincena(qOff), [qOff])
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [filtro, setFiltro] = useState('todos')

  const cargar = useCallback(async () => {
    if (!user?.id) return
    const { data: d, error } = await db.rpc('cupon_regalo_listar', { p_quien: user.id, p_desde: q.desde, p_hasta: q.hasta })
    if (error) { setErr(error.message); return }
    setErr(''); setData(d)
  }, [user?.id, q.desde, q.hasta])
  useEffect(() => { cargar() }, [cargar])

  const lista = data?.cupones || []
  const repetidos = data?.repetidos || {}
  const pendientes = lista.filter(x => x.creado_por === user?.id && x.explicacion_pedida_at && !x.explicacion).length
  const filtrada = lista.filter(x => filtro === 'todos' || x.estado === filtro)

  const tabs = [['nuevo', '➕ Nuevo'], ['lista', veTodo ? '📋 Cupones' : `📋 Mis cupones${pendientes ? ` (${pendientes})` : ''}`], ...(veTodo ? [['reporte', '📊 Reporte']] : [])]

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', color: c.text }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: c.red }}>🎟️ Cupones de regalo</div>
        <div style={{ fontSize: 12, color: c.dim }}>{user?.nombre}</div>
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12, overflowX: 'auto' }}>
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} style={{ padding: '7px 14px', borderRadius: 20, border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
            background: tab === k ? c.red : '#222', color: tab === k ? '#fff' : c.dim, fontFamily: 'inherit' }}>{l}</button>
        ))}
      </div>

      {tab === 'nuevo' && <Nuevo user={user} show={show} onCreado={cargar} />}

      {tab !== 'nuevo' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <button style={{ ...btn('#222', c.text), padding: '6px 12px' }} onClick={() => setQOff(qOff - 1)}>‹</button>
          <div style={{ flex: 1, textAlign: 'center', fontSize: 14, fontWeight: 700 }}>Quincena {q.label}</div>
          <button style={{ ...btn('#222', c.text), padding: '6px 12px', opacity: qOff >= 0 ? 0.3 : 1 }} disabled={qOff >= 0} onClick={() => setQOff(qOff + 1)}>›</button>
        </div>
      )}
      {tab !== 'nuevo' && err && <div style={{ color: c.red, padding: 10 }}>{err}</div>}

      {tab === 'lista' && (
        <div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10, overflowX: 'auto' }}>
            {['todos', 'vigente', 'usado', 'vencido', 'anulado'].map(s => (
              <button key={s} style={chipS(filtro === s)} onClick={() => setFiltro(s)}>
                {s === 'todos' ? `Todos (${lista.length})` : `${ESTADO[s].l} (${lista.filter(x => x.estado === s).length})`}
              </button>
            ))}
          </div>
          {!data && !err && <div style={{ color: c.dim, padding: 20 }}>Cargando…</div>}
          {filtrada.map(cp => <Tarjeta key={cp.id} cp={cp} user={user} veTodo={veTodo} repetidos={repetidos} show={show} recargar={cargar} />)}
          {data && filtrada.length === 0 && <div style={{ color: c.dim, padding: 20, textAlign: 'center' }}>Sin cupones en esta quincena.</div>}
        </div>
      )}

      {tab === 'reporte' && veTodo && <Reporte lista={lista} repetidos={repetidos} q={q} />}

      {toast && (
        <div style={{ position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', padding: '10px 18px', borderRadius: 10, zIndex: 999,
          background: toast.tipo === 'error' ? c.red : '#16a34a', color: '#fff', fontWeight: 700, fontSize: 14 }}>{toast.msg}</div>
      )}
    </div>
  )
}
