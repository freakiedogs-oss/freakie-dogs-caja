// Reimpresión de cortes X/Z ya cerrados (Jose 3-dic-2026): solo gerente, admin,
// ejecutivo y superadmin. El ticket se rearma desde la BD — ventas con pos_corte
// sobre el mismo rango del turno/día, y conteo/depósito/egresos tal como se
// guardaron en pos_turnos — y sale marcado como REIMPRESIÓN.
// Dos pasos a propósito: "elegir" carga los datos (awaits de red) y recién después
// el botón Imprimir dispara printCorte dentro del gesto, sin awaits antes (si no,
// Android bloquea el deep-link de rawbt en silencio, igual que en el cierre normal).
import { useState, useEffect } from 'react'
import { db } from '../supabase'
import { printCorte } from './print/printService'
import { useToast } from '../hooks/useToast'

export const ROLES_REIMPRIMIR = ['gerente', 'admin', 'ejecutivo', 'superadmin']
export const puedeReimprimir = (u) => ROLES_REIMPRIMIR.includes(u?.rol)

const _n = (v) => parseFloat(v) || 0
const r2 = (x) => Math.round(x * 100) / 100
const fmt = (v) => '$' + _n(v).toFixed(2)
const sumJson = (arr) => (Array.isArray(arr) ? arr.reduce((a, e) => a + _n(e.monto), 0) : 0)
const DIAS = 10

function haceDias(d) {
  const t = new Date(Date.now() - 6 * 3600e3 - d * 86400e3)
  return t.toISOString().slice(0, 10)
}
const horaSV = (iso) => iso ? new Date(iso).toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit', timeZone: 'America/El_Salvador' }) : '—'

export default function ReimprimirCierres({ storeCode, storeName, caja, onClose }) {
  const toast = useToast()
  const cajaF = (q) => (caja ? q.eq('caja', caja) : q.is('caja', null))
  const [lista, setLista] = useState(null)
  const [nombres, setNombres] = useState({})
  const [sel, setSel] = useState(null)        // turno elegido
  const [data, setData] = useState(null)      // datos del ticket listos
  const [cargando, setCargando] = useState(false)

  useEffect(() => {
    let alive = true
    cajaF(db.from('pos_turnos')
      .select('id,fecha,numero_turno,cajero_id,tipo_cierre,abierto_at,cerrado_at,fondo_apertura,conteo_efectivo,deposito_monto,egresos,ingresos_extra,notas')
      .eq('store_code', storeCode).eq('nivel', 'cajero').eq('estado', 'cerrado')
      .gte('fecha', haceDias(DIAS)))
      .order('cerrado_at', { ascending: false }).limit(60)
      .then(async ({ data: rows, error }) => {
        if (!alive) return
        if (error) { toast.error('No se pudieron cargar los cierres: ' + error.message); setLista([]); return }
        setLista(rows || [])
        const ids = [...new Set((rows || []).map(r => r.cajero_id).filter(Boolean))]
        if (ids.length) {
          const { data: us } = await db.from('usuarios_erp').select('id,nombre').in('id', ids)
          if (alive) setNombres(Object.fromEntries((us || []).map(u => [u.id, u.nombre])))
        }
      })
    return () => { alive = false }
  }, [storeCode, caja])

  const preparar = async (t) => {
    setSel(t); setData(null); setCargando(true)
    try {
      const esZ = t.tipo_cierre === 'Z'
      const params = esZ
        ? { p_store_code: storeCode, p_desde: `${t.fecha}T00:00:00-06:00`, p_hasta: t.cerrado_at, p_turno_id: null, p_caja: caja }
        : { p_store_code: storeCode, p_desde: t.abierto_at, p_hasta: t.cerrado_at, p_turno_id: t.id, p_caja: caja }
      const [c, it, de, co] = await Promise.all([
        db.rpc('pos_corte', params),
        db.rpc('pos_corte_items', params),
        db.rpc('pos_corte_desc_empleado', params),
        db.rpc('pos_corte_cortesias', params),
      ])
      if (c.error) throw c.error
      const corte = c.data || {}
      const base = {
        tipo: esZ ? 'Z' : 'X', storeCode, caja, storeName, cajero: nombres[t.cajero_id] || '',
        fecha: t.fecha, abierto_at: t.abierto_at, reimpresion: true,
        efectivo: _n(corte.efectivo), tarjeta: _n(corte.tarjeta), transferencia: _n(corte.transferencia), link_pago: _n(corte.link_pago),
        otros: _n(corte.otros), hifumi: _n(corte.hifumi), eventos_total: _n(corte.eventos_total), eventos_n: corte.eventos_n || 0,
        total: _n(corte.total), propinas: _n(corte.propinas), n_cuentas: corte.n_cuentas || 0,
        n_cancelaciones: corte.n_cancelaciones || 0, ticket_promedio: _n(corte.ticket_promedio),
        conteo: {}, obs: t.notas || '',
        itemsVendidos: Array.isArray(it.data) ? it.data : [],
        descEmpleado: Array.isArray(de.data) ? de.data : [],
        cortesias: Array.isArray(co.data) ? co.data : [],
      }
      if (esZ) {
        // Igual que el Z en vivo: fondo base = primer turno del día; egresos/ingresos de TODOS los turnos.
        const { data: turnosDia } = await cajaF(db.from('pos_turnos')
          .select('id,fondo_apertura,egresos,ingresos_extra,abierto_at')
          .eq('store_code', storeCode).eq('fecha', t.fecha).eq('nivel', 'cajero'))
          .order('abierto_at', { ascending: true })
        const arr = turnosDia || []
        const fondoBase = arr.length ? _n(arr[0].fondo_apertura) : _n(t.fondo_apertura)
        const egr = r2(arr.reduce((s, x) => s + sumJson(x.egresos), 0))
        const ing = r2(arr.reduce((s, x) => s + sumJson(x.ingresos_extra), 0))
        const esp = r2(fondoBase + _n(corte.efectivo) - egr + ing)
        const deposito = _n(t.deposito_monto ?? t.conteo_efectivo)
        const contado = r2(deposito + fondoBase)
        setData({ ...base, fondo: fondoBase, totalEgresos: egr, totalIngresos: ing,
          efectivoEsperado: esp, efectivoContado: contado, difEfectivo: r2(contado - esp), depositar: deposito })
      } else {
        const fondo = _n(t.fondo_apertura)
        const egr = r2(sumJson(t.egresos)), ing = r2(sumJson(t.ingresos_extra))
        const esp = r2(fondo + _n(corte.efectivo) - egr + ing)
        const contado = r2(_n(t.conteo_efectivo) + fondo)
        setData({ ...base, fondo, totalEgresos: egr, totalIngresos: ing,
          efectivoEsperado: esp, efectivoContado: contado, difEfectivo: r2(contado - esp), depositar: 0 })
      }
    } catch (e) {
      toast.error('No se pudo armar el corte: ' + (e?.message || e)); setSel(null)
    } finally { setCargando(false) }
  }

  const imprimir = () => {
    if (!data) return
    // Sin awaits antes de printCorte: conserva el gesto para rawbt.
    const _p = printCorte(data.tipo.toLowerCase(), data)
    Promise.resolve(_p).then(r => {
      if (r && r.ok === false) toast.error('⚠️ No se imprimió: ' + (r.error || 'revisá la impresora'))
      else toast.success(`Corte ${data.tipo} reimpreso`)
    }).catch(e => toast.error('⚠️ No se imprimió: ' + (e?.message || 'error')))
  }

  const row = (active) => ({ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
    border: `1.5px solid ${active ? '#E62329' : '#332b27'}`, background: active ? 'rgba(230,35,41,0.12)' : '#1c1714', color: '#f3ede6' })

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.65)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#241d19', border: '1px solid #332b27', borderRadius: 14, width: '100%', maxWidth: 460, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid #332b27', display: 'flex', alignItems: 'center' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>🖨️ Reimprimir cierre</div>
            <div style={{ fontSize: 12, color: '#9a9088' }}>{storeName}{caja ? ` · ${caja}` : ''} · últimos {DIAS} días</div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#9a9088', fontSize: 22, cursor: 'pointer' }}>×</button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: 12, display: 'grid', gap: 6, alignContent: 'start' }}>
          {lista === null && <div style={{ color: '#9a9088', textAlign: 'center', padding: 20 }}>Cargando…</div>}
          {lista && !lista.length && <div style={{ color: '#9a9088', textAlign: 'center', padding: 20 }}>No hay cierres en los últimos {DIAS} días.</div>}
          {(lista || []).map(t => (
            <button key={t.id} style={row(sel?.id === t.id)} onClick={() => preparar(t)} disabled={cargando}>
              <span style={{ fontWeight: 800, fontSize: 13, minWidth: 28, padding: '3px 6px', borderRadius: 6, textAlign: 'center',
                background: t.tipo_cierre === 'Z' ? '#E62329' : '#43382f', color: '#fff' }}>{t.tipo_cierre || '?'}</span>
              <span style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{t.fecha} · Turno #{t.numero_turno}</div>
                <div style={{ fontSize: 12, color: '#9a9088' }}>{(nombres[t.cajero_id] || '—').split(' ').slice(0, 2).join(' ')} · {horaSV(t.abierto_at)} → {horaSV(t.cerrado_at)}</div>
              </span>
            </button>
          ))}
        </div>
        <div style={{ padding: 12, borderTop: '1px solid #332b27' }}>
          {sel && data && (
            <div style={{ fontSize: 12, color: '#9a9088', marginBottom: 8 }}>
              Corte {data.tipo} del {data.fecha}: ventas {fmt(data.total)} · efectivo {fmt(data.efectivo)}
              {data.tipo === 'Z' ? ` · depósito ${fmt(data.depositar)}` : ''} · dif. {fmt(data.difEfectivo)}
            </div>
          )}
          <button className="pos-cobrar-btn" style={{ width: '100%' }} disabled={!data || cargando} onClick={imprimir}>
            {cargando ? 'Armando corte…' : data ? `🖨️ Imprimir corte ${data.tipo}` : 'Elegí un cierre'}
          </button>
        </div>
      </div>
    </div>
  )
}
