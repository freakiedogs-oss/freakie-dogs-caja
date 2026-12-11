import { useState, useEffect, useCallback } from 'react'
import { esErrorDeSesion } from '../../supabaseFinanzas'
import {
  cargarAnexosF07, anexoF07Descarga, anexosF07Zip, enviarAnexosContador, cargarEnviosContador,
  cargarEstadosCuenta, estadoCuentaDescarga, mesAnteriorSV, descargar,
} from '../../lib/reportesContabilidad'

/**
 * AnexosF07Panel — pestaña «Anexos F-07» de Libros Contables (11-dic-2026).
 *
 * Los 5 archivos que el contador (Ángel) carga al portal DGII con la
 * declaración de IVA: consumidor final (anexo 2), contribuyentes (1), compras (3),
 * casilla 161 (anticipo 2 % tarjetas) y casilla 163 (percepción 1 %).
 * Mismo generador que el correo automático del día 5 (Edge Function
 * `anexos-contador-mensual`), así que lo que se descarga acá es lo que le llega.
 *
 * Estados de cuenta (11-dic-2026): un Excel por cuenta bancaria con movimientos
 * en el mes (también van en el ZIP y en el correo). Cuenta sin movimientos
 * cargados → sin archivo y con aviso.
 *
 * Los datos van por `dbFin` (gate de finanzas): sin sesión, el modal pide el PIN.
 * Roles con sesión para esto: admin, superadmin, ejecutivo, contador.
 */

const c = {
  card: '#1a1a1a', cardBorder: '#2a2a2a', input: '#1e1e1e',
  red: '#e63946', green: '#4ade80', yellow: '#fbbf24', orange: '#f97316',
  blue: '#60a5fa', purple: '#a78bfa', cyan: '#22d3ee',
  border: '#333', text: '#f0f0f0', textDim: '#888', textOff: '#555',
}
const cardStyle = { background: c.card, border: `1px solid ${c.cardBorder}`, borderRadius: 12, padding: 16, marginBottom: 12 }
const btn = { padding: '10px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600 }
const fmtUSD = (v) => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtFecha = (ts) => {
  try { return new Date(ts).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', dateStyle: 'medium', timeStyle: 'short' }) } catch { return ts }
}
const msgError = (e) => (esErrorDeSesion(e) ? 'Necesitás abrir la sesión de finanzas (PIN) para ver los anexos.' : (e?.message || String(e)))

export default function AnexosF07Panel() {
  const [mes, setMes] = useState(mesAnteriorSV())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [res, setRes] = useState(null) // { archivos, resumen, avisos }
  const [ec, setEc] = useState(null) // { estados, avisos } | { error }
  const [envios, setEnvios] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [okEnvio, setOkEnvio] = useState(null)

  const refrescarEnvios = useCallback(async () => {
    try { setEnvios(await cargarEnviosContador()) } catch { /* sin sesión: se muestra al cargar */ }
  }, [])
  useEffect(() => { refrescarEnvios() }, [refrescarEnvios])

  const cargar = useCallback(async () => {
    setLoading(true); setError(null); setRes(null); setEc(null); setOkEnvio(null)
    try {
      // Los estados de cuenta no bloquean los anexos: si fallan, se muestra el error en su tarjeta.
      const [anexos, estados] = await Promise.all([
        cargarAnexosF07({ mes }),
        cargarEstadosCuenta({ mes }).catch((e) => ({ error: msgError(e) })),
      ])
      setRes(anexos)
      setEc(estados)
      refrescarEnvios()
    } catch (e) {
      setError(msgError(e))
    } finally {
      setLoading(false)
    }
  }, [mes, refrescarEnvios])

  const bajarZip = async () => {
    try { descargar(await anexosF07Zip({ mes: res.mes, archivos: res.archivos, estados: ec?.estados || [] })) } catch (e) { setError(msgError(e)) }
  }

  const enviar = async () => {
    const n = envios?.destinatarios_configurados ?? 0
    if (!window.confirm(`¿Enviar al contador los anexos F-07 y estados de cuenta de ${mes}?${n ? ` (${n} destinatario${n === 1 ? '' : 's'})` : ''}`)) return
    setEnviando(true); setError(null); setOkEnvio(null)
    try {
      await enviarAnexosContador({ mes })
      setOkEnvio(`Envío de ${mes} solicitado. En unos segundos aparece abajo en «Últimos envíos».`)
      setTimeout(refrescarEnvios, 8000)
      setTimeout(refrescarEnvios, 20000)
    } catch (e) {
      setError(msgError(e))
    } finally {
      setEnviando(false)
    }
  }

  const s = res?.resumen
  const btnDesc = { ...btn, background: c.input, color: c.text, border: `1px solid ${c.border}` }

  return (
    <div>
      <p style={{ color: c.textDim, fontSize: 13, marginTop: 0 }}>
        Anexos del F-07 (IVA) en el formato que acepta el portal DGII: CSV con <b>;</b>, sin encabezado, ANSI.
        Ventas de QUANTO + POS, compras con DTE recibidas por Freakie. El día 5 de cada mes se le mandan solos al contador (mes anterior).
      </p>

      {/* Controles */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: c.textDim }}>
            Período
            <input type="month" value={mes} onChange={(e) => { setMes(e.target.value); setRes(null); setEc(null) }}
              style={{ background: c.input, border: `1px solid ${c.border}`, color: c.text, borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
          </label>
          <button onClick={cargar} disabled={loading || !mes}
            style={{ ...btn, background: loading ? c.textOff : c.green, color: '#04210f', padding: '10px 18px' }}>
            {loading ? 'Generando…' : 'Generar anexos'}
          </button>
          <button onClick={enviar} disabled={enviando || !mes}
            style={{ ...btn, background: 'transparent', color: c.cyan, border: `1px solid ${c.cyan}`, padding: '10px 18px' }}>
            {enviando ? 'Pidiendo envío…' : '✉️ Enviar al contador ahora'}
          </button>
        </div>
        {envios && (
          <div style={{ fontSize: 11, color: envios.destinatarios_configurados ? c.textDim : c.yellow, marginTop: 8 }}>
            {envios.destinatarios_configurados
              ? `${envios.destinatarios_configurados} destinatario(s) configurado(s) · envío automático ${envios.activo ? 'activo (día 5, 8:07 a. m.)' : 'pausado'}`
              : '⚠️ No hay destinatarios configurados para el envío por correo (contabilidad_config).'}
          </div>
        )}
      </div>

      {error && <div style={{ ...cardStyle, borderColor: c.red, color: c.red, fontSize: 13 }}>⚠️ {error}</div>}
      {okEnvio && <div style={{ ...cardStyle, borderColor: c.green, color: c.green, fontSize: 13 }}>✅ {okEnvio}</div>}

      {res && (
        <>
          {/* Resumen del mes */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 12 }}>
            <Kpi label="Débito fiscal" value={fmtUSD(s.debito)} color={c.green} sub={`${s.cf_docs.toLocaleString('en-US')} facturas · ${s.ccf_docs} CCF/NC/ND`} />
            <Kpi label="Crédito fiscal" value={fmtUSD(s.credito)} color={c.blue} sub={`${s.compras_docs} compras`} />
            <Kpi label="Percepción 1 % (163)" value={fmtUSD(s.percepcion)} color={c.purple} sub={`${s.percepcion_docs} docs`} />
            <Kpi label="Anticipo 2 % (161)" value={fmtUSD(s.anticipo)} color={c.purple} sub={`${s.anticipo_docs} docs`} />
            <Kpi label="Pago a cuenta 1.75 %" value={fmtUSD(s.pago_a_cuenta)} color={c.orange} sub={`base ${fmtUSD(s.pago_a_cuenta_base)}`} />
            <Kpi label="Impuesto estimado" value={fmtUSD(s.impuesto_estimado)} color={s.impuesto_estimado >= 0 ? c.orange : c.green}
              sub="déb − créd − perc − antic (sin remanente)" />
          </div>
          <div style={{ fontSize: 11, color: c.textDim, marginBottom: 12 }}>
            Ventas sin IVA ni propina: <b style={{ color: c.text }}>{fmtUSD(s.ventas_sin_iva_ni_propina)}</b>
            {' · '}Propina excluida (no es venta): {fmtUSD(s.propina)}
            {s.exportacion ? <> · Exportación (tasa 0): {fmtUSD(s.exportacion)}</> : null}
          </div>

          {res.avisos.length > 0 && (
            <div style={{ ...cardStyle, borderColor: c.yellow, color: c.yellow, fontSize: 12 }}>
              {res.avisos.map((a, i) => <div key={i}>⚠️ {a}</div>)}
            </div>
          )}

          {/* Archivos */}
          <div style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700 }}>📎 Archivos · {res.mes}</div>
              <button onClick={bajarZip} style={{ ...btn, background: c.green, color: '#04210f' }}>⬇️ Descargar todo (ZIP)</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {res.archivos.map((a) => (
                <div key={a.clave} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: c.input, border: `1px solid ${c.border}`, borderRadius: 8, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{a.titulo}</div>
                    <div style={{ fontSize: 11, color: c.textDim, wordBreak: 'break-all' }}>{a.nombre}</div>
                  </div>
                  <div style={{ fontSize: 12, color: a.filas ? c.text : c.yellow, minWidth: 70, textAlign: 'right' }}>
                    {a.filas} fila{a.filas === 1 ? '' : 's'}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, minWidth: 110, textAlign: 'right' }}>{fmtUSD(a.total)}</div>
                  <button style={btnDesc} onClick={() => descargar(anexoF07Descarga(a))}>⬇️ CSV</button>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: c.textOff, marginTop: 8 }}>
              Total por archivo: consumidor final = total ventas · contribuyentes = total con IVA · compras = total · 161 = anticipo · 163 = percepción.
            </div>
          </div>

          {/* Estados de cuenta bancarios */}
          {ec && (
            <div style={cardStyle}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>🏦 Estados de cuenta bancarios · {res.mes}</div>
              <div style={{ fontSize: 11, color: c.textDim, marginBottom: 10 }}>
                Excel por cuenta desde los movimientos cargados en el ERP (Fecha, Referencia, Descripción, Débito, Crédito, Saldo, con saldo inicial y final). Van en el ZIP y en el correo.
              </div>
              {ec.error && <div style={{ color: c.red, fontSize: 12 }}>⚠️ {ec.error}</div>}
              {ec.avisos?.length > 0 && (
                <div style={{ color: c.yellow, fontSize: 12, marginBottom: 8 }}>
                  {ec.avisos.map((a, i) => <div key={i}>⚠️ {a}</div>)}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(ec.estados || []).map((e) => (
                  <div key={e.nombre} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: c.input, border: `1px solid ${c.border}`, borderRadius: 8, flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{e.titulo}</div>
                      <div style={{ fontSize: 11, color: c.textDim, wordBreak: 'break-all' }}>{e.nombre}</div>
                    </div>
                    <div style={{ fontSize: 11, color: c.textDim, textAlign: 'right', minWidth: 200 }}>
                      {e.filas} mov. · inicial {fmtUSD(e.saldo_inicial)} · débitos {fmtUSD(e.total_debitos)} · créditos {fmtUSD(e.total_creditos)}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, minWidth: 110, textAlign: 'right', color: e.cuadra ? c.text : c.yellow }}>{fmtUSD(e.saldo_final)}</div>
                    <button style={btnDesc} onClick={async () => { try { descargar(await estadoCuentaDescarga(e)) } catch (err) { setError(msgError(err)) } }}>⬇️ Excel</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Bitácora de envíos */}
      {envios?.envios?.length > 0 && (
        <div style={cardStyle}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>🗂️ Últimos envíos al contador</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {envios.envios.map((e, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, fontSize: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <span style={{ color: e.ok ? c.green : c.red, fontWeight: 700, minWidth: 18 }}>{e.ok ? '✓' : '✗'}</span>
                <span style={{ fontWeight: 600, minWidth: 64 }}>{e.periodo}</span>
                <span style={{ color: c.textDim, minWidth: 150 }}>{fmtFecha(e.enviado_at)}</span>
                <span style={{ color: c.textDim }}>{e.origen === 'cron' ? 'automático' : 'manual'}{e.canal ? ` · ${e.canal}` : ''} · {e.n_destinatarios} dest.</span>
                {!e.ok && e.error && <span style={{ color: c.red, flexBasis: '100%', paddingLeft: 28 }}>{e.error}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {!res && !loading && !error && (
        <div style={{ ...cardStyle, color: c.textDim, fontSize: 13 }}>
          Elegí el período y pulsá <b>Generar anexos</b> para ver los totales y descargar los archivos.
        </div>
      )}
    </div>
  )
}

function Kpi({ label, value, color, sub }) {
  return (
    <div style={{ background: c.card, border: `1px solid ${c.cardBorder}`, borderRadius: 12, padding: '12px 14px' }}>
      <div style={{ fontSize: 11, color: c.textDim, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: c.textOff, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}
