import { useState, useEffect, useCallback, useRef } from 'react'
import { db, URL_SB, KEY_SB } from '../../supabase'
import { dbFin } from '../../supabaseFinanzas'
import InfoTip from '../ui/InfoTip'
import { useToast } from '../../hooks/useToast'

// ─── Helpers ───────────────────────────────────────────────
const fmt = (n) => n != null ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—'
const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-SV', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const today = () => new Date().toISOString().slice(0, 10)
const daysDiff = (d) => d ? Math.floor((new Date(d) - new Date(today())) / 86400000) : null

const BADGE = {
  pagado: { bg: '#065f46', color: '#6ee7b7', label: 'Pagado' },
  parcial: { bg: '#92400e', color: '#fcd34d', label: 'Parcial' },
  pendiente: { bg: '#7f1d1d', color: '#fca5a5', label: 'Pendiente' },
  conciliado: { bg: '#065f46', color: '#6ee7b7', label: 'Conciliado' },
}

function Badge({ status }) {
  const s = BADGE[status] || BADGE.pendiente
  return <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 8, background: s.bg, color: s.color, fontWeight: 700 }}>{s.label}</span>
}

// ─── OCR: Tesseract.js lazy-load desde CDN ─────────────────
let _tesseractLoaded = false
async function loadTesseract() {
  if (_tesseractLoaded) return
  if (!window.Tesseract) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'
      s.onload = resolve
      s.onerror = reject
      document.head.appendChild(s)
    })
  }
  _tesseractLoaded = true
}

// Meses en español para parsear fechas BAC
const MESES_MAP = {
  'enero': '01', 'febrero': '02', 'marzo': '03', 'abril': '04',
  'mayo': '05', 'junio': '06', 'julio': '07', 'agosto': '08',
  'septiembre': '09', 'octubre': '10', 'noviembre': '11', 'diciembre': '12',
  'ene': '01', 'feb': '02', 'mar': '03', 'abr': '04',
  'may': '05', 'jun': '06', 'jul': '07', 'ago': '08',
  'sep': '09', 'oct': '10', 'nov': '11', 'dic': '12',
}

function parseBAC(text) {
  const result = {}
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)

  // Proveedor: línea después de "Cuenta destino" (nombre empresa)
  const idxDest = lines.findIndex(l => /cuenta\s*destino/i.test(l))
  if (idxDest >= 0) {
    // Siguiente línea no-numérica después de "Cuenta destino"
    for (let i = idxDest + 1; i < Math.min(idxDest + 3, lines.length); i++) {
      if (lines[i] && !/^\d+$/.test(lines[i].replace(/\s/g, '')) && !/cuenta/i.test(lines[i])) {
        result.proveedor_nombre = lines[i].replace(/[^A-Za-zÀ-ÿ\s.,&\-]/g, '').trim()
        break
      }
    }
  }

  // Monto: "Monto debitado" o "$XXX.XX" o "Monto  $350.00"
  const montoMatch = text.match(/monto\s*(?:debitado)?\s*\$?\s*([\d,]+\.?\d*)/i)
    || text.match(/\$([\d,]+\.\d{2})/i)
  if (montoMatch) {
    result.monto = montoMatch[1].replace(/,/g, '')
  }

  // Fecha: "13 abril", "13 abr 2026", "13/04/2026"
  const fechaMatch = text.match(/(\d{1,2})\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\.?\s*(\d{4})?/i)
  if (fechaMatch) {
    const day = fechaMatch[1].padStart(2, '0')
    const mon = MESES_MAP[fechaMatch[2].toLowerCase()] || '01'
    const year = fechaMatch[3] || new Date().getFullYear()
    result.fecha_pago = `${year}-${mon}-${day}`
  } else {
    const fechaNum = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/)
    if (fechaNum) result.fecha_pago = `${fechaNum[3]}-${fechaNum[2].padStart(2,'0')}-${fechaNum[1].padStart(2,'0')}`
  }

  // N° comprobante: número largo (8+ dígitos) después de "comprobante"
  const compMatch = text.match(/comprobante\s*[:\s]*(\d{6,})/i)
    || text.match(/\b(\d{8,12})\b/)
  if (compMatch) result.referencia_bancaria = compMatch[1]

  // CCF / DTE: "CCF 2347", "CCF-2347", "CCF 285,297" (comma-separated multi)
  const ccfBlock = text.match(/(?:CCF|DTE|CRF)[\s\-#]*([\d,\s]{2,})/gi)
  if (ccfBlock) {
    const codes = []
    for (const block of ccfBlock) {
      // Remove the prefix (CCF/DTE/CRF) and split remaining digits by comma/space
      const numPart = block.replace(/^(?:CCF|DTE|CRF)[\s\-#]*/i, '')
      const chunks = numPart.split(/[,;\s]+/).map(c => c.trim()).filter(c => /^\d+$/.test(c))
      for (const ch of chunks) {
        // Zero-pad to 4 digits: "285" → "0285", "97" → "0097"
        codes.push(ch.padStart(4, '0').slice(-4))
      }
    }
    if (codes.length) result.dtes_input = codes.join(', ')
  }

  // Descripción completa como nota si incluye "CCF" o texto útil
  const descIdx = lines.findIndex(l => /descripci[oó]n/i.test(l))
  if (descIdx >= 0 && lines[descIdx + 1]) {
    result.descripcion_raw = lines[descIdx + 1]
  }

  return result
}

async function ocrParseImage(file) {
  await loadTesseract()
  const { data: { text } } = await window.Tesseract.recognize(file, 'spa', {
    logger: () => {},
  })
  return parseBAC(text)
}

// ─── Storage upload helper ─────────────────────────────────
async function uploadFile(file) {
  const ext = file.name.split('.').pop()
  const path = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await db.storage.from('pagos-comprobantes').upload(path, file, { contentType: file.type })
  if (error) throw error
  return `${URL_SB}/storage/v1/object/public/pagos-comprobantes/${path}`
}

// ─── Fetch all (paginado) ──────────────────────────────────
async function fetchAll(table, query) {
  const PAGE = 1000
  let all = [], offset = 0, done = false
  while (!done) {
    const q = query ? query.range(offset, offset + PAGE - 1) : db.from(table).select('*').range(offset, offset + PAGE - 1)
    const { data, error } = await q
    if (error) throw error
    all = all.concat(data || [])
    done = !data || data.length < PAGE
    offset += PAGE
  }
  return all
}

// ═══════════════════════════════════════════════════════════
// TAB 1: SUBIR PAGOS
// ═══════════════════════════════════════════════════════════
function SubirPagos({ user, proveedores, onSaved }) {
  const toast = useToast()
  const [entries, setEntries] = useState([])
  const [saving, setSaving] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef()

  // Add files from input or drop — auto-OCR each one
  const addFiles = (files) => {
    const newEntries = Array.from(files).map(f => ({
      file: f,
      preview: URL.createObjectURL(f),
      proveedor_nombre: '',
      monto: '',
      fecha_pago: today(),
      referencia_bancaria: '',
      dtes_input: '',
      notas: '',
      metodo_pago: 'transferencia',
      ocr_status: 'scanning', // scanning | done | error
    }))
    setEntries(prev => {
      const startIdx = prev.length
      // Launch OCR for each new file
      newEntries.forEach((entry, j) => {
        ocrParseImage(entry.file).then(parsed => {
          setEntries(cur => cur.map((e, idx) => {
            if (idx !== startIdx + j) return e
            return {
              ...e,
              proveedor_nombre: parsed.proveedor_nombre || e.proveedor_nombre,
              monto: parsed.monto || e.monto,
              fecha_pago: parsed.fecha_pago || e.fecha_pago,
              referencia_bancaria: parsed.referencia_bancaria || e.referencia_bancaria,
              dtes_input: parsed.dtes_input || e.dtes_input,
              ocr_status: 'done',
            }
          }))
        }).catch(() => {
          setEntries(cur => cur.map((e, idx) => idx === startIdx + j ? { ...e, ocr_status: 'error' } : e))
        })
      })
      return [...prev, ...newEntries]
    })
  }

  const handleDrop = (e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files) }
  const updateEntry = (i, field, val) => setEntries(prev => prev.map((e, idx) => idx === i ? { ...e, [field]: val } : e))
  const removeEntry = (i) => setEntries(prev => { URL.revokeObjectURL(prev[i].preview); return prev.filter((_, idx) => idx !== i) })

  // Match DTEs by last N digits of numero_control (fuzzy, no proveedor filter)
  const matchDTEs = async (digits4, provNombre) => {
    if (!digits4 || digits4.length < 3) return []
    const codes = digits4.split(/[,;\s]+/).map(c => c.trim()).filter(Boolean)
    const results = []
    for (const code of codes) {
      // Search by numero_control only — more reliable than OCR proveedor name
      const { data } = await db.from('compras_dte')
        .select('id, numero_control, monto_total, fecha_emision, estado_pago, proveedor_nombre')
        .like('numero_control', `%${code}`)
        .neq('estado_pago', 'pagado')
        .order('fecha_emision', { ascending: false })
        .limit(10)
      if (data) results.push(...data)
    }
    // Deduplicate
    const unique = [...new Map(results.map(r => [r.id, r])).values()]
    // Score: prefer matches where proveedor partially matches OCR text
    const provFirst = (provNombre || '').split(/[\s,]+/)[0]?.toLowerCase() || ''
    if (provFirst.length >= 3) {
      unique.sort((a, b) => {
        const aMatch = a.proveedor_nombre?.toLowerCase().includes(provFirst) ? 1 : 0
        const bMatch = b.proveedor_nombre?.toLowerCase().includes(provFirst) ? 1 : 0
        return bMatch - aMatch // proveedor matches first
      })
    }
    return unique
  }

  // Save all entries
  const saveAll = async () => {
    if (entries.length === 0) return
    setSaving(true)
    try {
      for (const entry of entries) {
        // 1) Upload image
        const url = await uploadFile(entry.file)

        // 2) Insert pago
        const { data: pago, error: pErr } = await db.rpc('pago_proveedor_crear', {
          p_fecha_pago: entry.fecha_pago,
          p_proveedor_nombre: entry.proveedor_nombre,
          p_monto: parseFloat(entry.monto) || 0,
          p_metodo_pago: entry.metodo_pago,
          p_referencia_bancaria: entry.referencia_bancaria,
          p_banco: 'BAC',
          p_foto_urls: [url],
          p_notas: entry.notas,
          p_created_by: user.id,
        })
        if (pErr) throw pErr

        // 3) Try auto-matching DTEs by last digits
        if (entry.dtes_input) {
          const allMatches = await matchDTEs(entry.dtes_input, entry.proveedor_nombre)
          const montoTotal = parseFloat(entry.monto) || 0
          const codes = entry.dtes_input.split(/[,;\s]+/).map(c => c.trim()).filter(Boolean)

          // Step A: find best candidate per code, prefer same proveedor
          const provFirst = (entry.proveedor_nombre || '').split(/[\s,]+/)[0]?.toLowerCase() || ''
          const candidates = []
          for (const code of codes) {
            const codeMatches = allMatches.filter(m => m.numero_control?.endsWith(code))
            if (codeMatches.length === 0) continue
            // If multiple matches, prefer one whose proveedor matches OCR
            if (codeMatches.length > 1 && provFirst.length >= 3) {
              const provMatch = codeMatches.find(m => m.proveedor_nombre?.toLowerCase().includes(provFirst))
              candidates.push(provMatch || codeMatches[0])
            } else {
              candidates.push(codeMatches[0])
            }
          }

          // Step B: auto-apply if all codes found a candidate
          let toApply = []

          if (candidates.length === codes.length && candidates.length > 0) {
            // Check if all candidates share the same proveedor (first word)
            const provNames = candidates.map(c => (c.proveedor_nombre || '').split(/[\s,]+/)[0]?.toLowerCase())
            const sameProveedor = provNames.every(p => p === provNames[0])

            const sumDTEs = candidates.reduce((s, m) => s + Number(m.monto_total), 0)
            if (codes.length > 1) {
              // MULTI-DTE: same proveedor + sum ±$0.01
              if (sameProveedor && Math.abs(sumDTEs - montoTotal) <= 0.01) {
                toApply = candidates
              }
            } else {
              // SINGLE DTE: monto ±$0.01
              if (Math.abs(Number(candidates[0].monto_total) - montoTotal) <= 0.01) {
                toApply = candidates
              }
            }
          }

          if (toApply.length > 0) {
            const apps = toApply.map(m => ({
              pago_id: pago.id,
              compras_dte_id: m.id,
              monto_aplicado: Number(m.monto_total), // each DTE at its full amount
            }))
            await db.rpc('pago_aplicacion_crear', { p_apps: apps })
          }
        }
      }
      // Refresh MATVIEW
      await db.rpc('refresh_cxp')
      entries.forEach(e => URL.revokeObjectURL(e.preview))
      setEntries([])
      onSaved()
    } catch (err) {
      toast.error('Error guardando: ' + err.message)
    } finally {
      setSaving(false)
    }
  }

  // Proveedor autocomplete
  const provList = [...new Set(proveedores.map(p => p.proveedor_nombre))].sort()

  return (
    <div>
      {/* Drop zone */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => fileRef.current?.click()}
        style={{
          border: `2px dashed ${dragOver ? '#4ade80' : '#555'}`,
          borderRadius: 12,
          padding: '32px 16px',
          textAlign: 'center',
          cursor: 'pointer',
          background: dragOver ? 'rgba(74,222,128,0.08)' : 'rgba(255,255,255,0.03)',
          marginBottom: 16,
          transition: 'all 0.2s',
        }}
      >
        <div style={{ fontSize: 36, marginBottom: 8 }}>📸</div>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#ccc' }}>
          Arrastrá capturas aquí o tocá para seleccionar
        </div>
        <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>
          Podés subir varias a la vez
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => { addFiles(e.target.files); e.target.value = '' }}
        />
      </div>

      {/* Entry cards */}
      {entries.map((entry, i) => (
        <div key={i} className="card" style={{ marginBottom: 12, padding: 12, position: 'relative' }}>
          <button onClick={() => removeEntry(i)} style={{
            position: 'absolute', top: 8, right: 8, background: '#7f1d1d', border: 'none',
            color: '#fca5a5', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 12,
          }}>✕</button>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {/* Thumbnail + OCR status */}
            <div style={{ position: 'relative', width: 100 }}>
              <img src={entry.preview} alt="comprobante" style={{
                width: 100, height: 100, objectFit: 'cover', borderRadius: 8, border: '1px solid #333',
                cursor: 'pointer',
              }} onClick={() => window.open(entry.preview, '_blank')} />
              {entry.ocr_status === 'scanning' && (
                <div style={{
                  position: 'absolute', bottom: 0, left: 0, right: 0,
                  background: 'rgba(37,99,235,0.85)', color: '#fff', fontSize: 10,
                  textAlign: 'center', padding: '3px 0', borderRadius: '0 0 8px 8px',
                  fontWeight: 700, animation: 'pulse 1.5s infinite',
                }}>🔍 Leyendo...</div>
              )}
              {entry.ocr_status === 'done' && (
                <div style={{
                  position: 'absolute', bottom: 0, left: 0, right: 0,
                  background: 'rgba(22,163,106,0.85)', color: '#fff', fontSize: 10,
                  textAlign: 'center', padding: '3px 0', borderRadius: '0 0 8px 8px',
                  fontWeight: 700,
                }}>✅ Leído</div>
              )}
              {entry.ocr_status === 'error' && (
                <div style={{
                  position: 'absolute', bottom: 0, left: 0, right: 0,
                  background: 'rgba(220,38,38,0.85)', color: '#fff', fontSize: 10,
                  textAlign: 'center', padding: '3px 0', borderRadius: '0 0 8px 8px',
                  fontWeight: 700,
                }}>⚠️ Manual</div>
              )}
            </div>

            {/* Fields */}
            <div style={{ flex: 1, minWidth: 200, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {/* Proveedor */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelSt}>Proveedor</label>
                <input
                  list={`prov-list-${i}`}
                  value={entry.proveedor_nombre}
                  onChange={(e) => updateEntry(i, 'proveedor_nombre', e.target.value)}
                  placeholder="Nombre proveedor"
                  style={inputSt}
                />
                <datalist id={`prov-list-${i}`}>
                  {provList.map(p => <option key={p} value={p} />)}
                </datalist>
              </div>

              {/* Monto */}
              <div>
                <label style={labelSt}>Monto $</label>
                <input
                  type="number" step="0.01"
                  value={entry.monto}
                  onChange={(e) => updateEntry(i, 'monto', e.target.value)}
                  placeholder="350.00"
                  style={inputSt}
                />
              </div>

              {/* Fecha */}
              <div>
                <label style={labelSt}>Fecha pago</label>
                <input type="date" value={entry.fecha_pago}
                  onChange={(e) => updateEntry(i, 'fecha_pago', e.target.value)}
                  style={inputSt}
                />
              </div>

              {/* Referencia bancaria */}
              <div>
                <label style={labelSt}>N° comprobante</label>
                <input
                  value={entry.referencia_bancaria}
                  onChange={(e) => updateEntry(i, 'referencia_bancaria', e.target.value)}
                  placeholder="205498567"
                  style={inputSt}
                />
              </div>

              {/* Método pago */}
              <div>
                <label style={labelSt}>Método</label>
                <select value={entry.metodo_pago} onChange={(e) => updateEntry(i, 'metodo_pago', e.target.value)} style={inputSt}>
                  <option value="transferencia">Transferencia</option>
                  <option value="cheque">Cheque</option>
                  <option value="efectivo">Efectivo</option>
                  <option value="otro">Otro</option>
                </select>
              </div>

              {/* DTEs input */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelSt}>CCFs/DTEs (últimos 4 dígitos, separados por coma)</label>
                <input
                  value={entry.dtes_input}
                  onChange={(e) => updateEntry(i, 'dtes_input', e.target.value)}
                  placeholder="2347, 2348"
                  style={inputSt}
                />
              </div>

              {/* Notas */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelSt}>Notas</label>
                <input
                  value={entry.notas}
                  onChange={(e) => updateEntry(i, 'notas', e.target.value)}
                  placeholder="Pago quincenal, etc."
                  style={inputSt}
                />
              </div>
            </div>
          </div>
        </div>
      ))}

      {/* Save button */}
      {entries.length > 0 && (
        <button onClick={saveAll} disabled={saving} style={{
          width: '100%', padding: 14, borderRadius: 10,
          background: saving ? '#555' : '#16a34a', color: '#fff',
          fontWeight: 800, fontSize: 15, border: 'none', cursor: saving ? 'wait' : 'pointer',
          marginTop: 8,
        }}>
          {saving ? '⏳ Guardando...' : `✅ Registrar ${entries.length} pago${entries.length > 1 ? 's' : ''}`}
        </button>
      )}
      <toast.Toast />
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// TAB 2: PENDIENTES DE CONCILIAR
// ═══════════════════════════════════════════════════════════
function PendientesConciliar({ pagos, onRefresh }) {
  const toast = useToast()
  const pendientes = pagos.filter(p => p.estado !== 'conciliado')
  const [expandedId, setExpandedId] = useState(null)
  const [matchInput, setMatchInput] = useState('')
  const [matchResults, setMatchResults] = useState([])
  const [searching, setSearching] = useState(false)

  const searchDTEs = async (pagoId, provNombre) => {
    if (!matchInput.trim()) return
    setSearching(true)
    const codes = matchInput.split(/[,;\s]+/).filter(Boolean).map(c => c.padStart(4, '0').slice(-4))
    const results = []
    for (const code of codes) {
      const { data } = await db.from('compras_dte')
        .select('id, numero_control, monto_total, fecha_emision, estado_pago, proveedor_nombre')
        .like('numero_control', `%${code}`)
        .neq('estado_pago', 'pagado')
        .order('fecha_emision', { ascending: false })
        .limit(10)
      if (data) results.push(...data)
    }
    // Deduplicate + sort: proveedor matching pago's proveedor first
    const unique = [...new Map(results.map(r => [r.id, r])).values()]
    const provFirst = (provNombre || '').split(/[\s,]+/)[0]?.toLowerCase() || ''
    if (provFirst.length >= 3) {
      unique.sort((a, b) => {
        const aMatch = a.proveedor_nombre?.toLowerCase().includes(provFirst) ? 1 : 0
        const bMatch = b.proveedor_nombre?.toLowerCase().includes(provFirst) ? 1 : 0
        return bMatch - aMatch
      })
    }
    setMatchResults(unique)
    setSearching(false)
  }

  const applyMatch = async (pagoId, dteId, monto) => {
    const { error } = await db.rpc('pago_aplicacion_crear', { p_apps: [{ pago_id: pagoId, compras_dte_id: dteId, monto_aplicado: monto }] })
    if (error) { toast.error(error.message); return }
    await db.rpc('refresh_cxp')
    setMatchResults(prev => prev.filter(r => r.id !== dteId))
    onRefresh()
  }

  if (pendientes.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: 40, color: '#888' }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Todo conciliado</div>
        <div style={{ fontSize: 13, marginTop: 4 }}>No hay pagos pendientes de asignar</div>
      </div>
    )
  }

  return (
    <div>
      <div style={{ fontSize: 12, color: '#888', marginBottom: 12 }}>
        {pendientes.length} pago{pendientes.length > 1 ? 's' : ''} sin conciliar completamente
      </div>

      {pendientes.map(p => (
        <div key={p.id} className="card" style={{ marginBottom: 10, padding: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{p.proveedor_nombre}</div>
              <div style={{ fontSize: 12, color: '#aaa' }}>
                {fmtDate(p.fecha_pago)} · {fmt(p.monto)} · Ref: {p.referencia_bancaria || '—'}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Badge status={p.estado} />
              {p.foto_urls?.[0] && (
                <img
                  src={p.foto_urls[0]} alt="comp"
                  style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, cursor: 'pointer', border: '1px solid #444' }}
                  onClick={() => window.open(p.foto_urls[0], '_blank')}
                />
              )}
              <button onClick={() => { setExpandedId(expandedId === p.id ? null : p.id); setMatchResults([]); setMatchInput('') }}
                style={{ background: 'none', border: '1px solid #555', color: '#aaa', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}>
                {expandedId === p.id ? '▲' : '🔗 Asignar'}
              </button>
            </div>
          </div>

          {/* Existing applications */}
          {p.aplicaciones && p.aplicaciones.length > 0 && (
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #333' }}>
              {p.aplicaciones.map(a => (
                <div key={a.id} style={{ fontSize: 12, color: '#aaa', display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                  <span>🔗 {a.compras_dte?.numero_control?.slice(-10) || 'Sin DTE'}</span>
                  <span>{fmt(a.monto_aplicado)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Expanded: search & assign */}
          {expandedId === p.id && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #333' }}>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <input
                  value={matchInput}
                  onChange={(e) => setMatchInput(e.target.value)}
                  placeholder="Últimos 4 dígitos del CCF..."
                  style={{ ...inputSt, flex: 1 }}
                  onKeyDown={(e) => e.key === 'Enter' && searchDTEs(p.id, p.proveedor_nombre)}
                />
                <button onClick={() => searchDTEs(p.id, p.proveedor_nombre)} disabled={searching}
                  style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
                  {searching ? '...' : '🔍'}
                </button>
              </div>

              {matchResults.length > 0 && (
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 8, padding: 8 }}>
                  {matchResults.map(m => (
                    <div key={m.id} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '6px 4px', borderBottom: '1px solid #333', fontSize: 12,
                    }}>
                      <div>
                        <div style={{ fontWeight: 600, color: '#ddd' }}>{m.numero_control?.slice(-12)}</div>
                        <div style={{ color: '#888' }}>{m.proveedor_nombre} · {fmtDate(m.fecha_emision)} · {fmt(m.monto_total)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Badge status={m.estado_pago} />
                        <button onClick={() => applyMatch(p.id, m.id, m.monto_total)}
                          style={{ background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontWeight: 700, fontSize: 11 }}>
                          ✓ Aplicar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {matchResults.length === 0 && matchInput && !searching && (
                <div style={{ fontSize: 12, color: '#888', textAlign: 'center', padding: 12 }}>
                  Sin resultados. Probá otros dígitos.
                </div>
              )}
            </div>
          )}
        </div>
      ))}
      <toast.Toast />
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// TAB 3: CUENTAS POR PAGAR
// ═══════════════════════════════════════════════════════════
// Por qué quedaron en «revisar» los comprobantes de la ingesta (v_ingesta_revisar_causa) y cuánto
// figura pagado sin comprobante (v_cxp_pago_manual_resumen). Ambas vistas están detrás del gate de
// finanzas (dbFin): si no hay sesión, SesionFinanzasModal pide el PIN.
const CAUSAS_REVISAR = {
  pago_mayor: ['Pago mayor que las facturas', 'El comprobante suma más que los CCF que trae (¿falta algún CCF o se pagó otra factura?)'],
  varios_proveedores: ['CCF de varios proveedores', 'Los 4 dígitos del CCF coinciden con facturas de proveedores distintos'],
  sin_facturas: ['Ningún CCF existe en el ERP', 'La factura no ha llegado por correo o el CCF se leyó mal'],
  pago_menor: ['Pago menor que las facturas', 'Posible abono parcial'],
  ya_pagadas: ['Facturas ya pagadas', 'Las facturas ya figuran pagadas (¿pago repetido o ya conciliado por banco?)'],
  cerca: ['Diferencia menor a $1', 'Casi cuadra: redondeo o retención'],
  faltan_ccf: ['Falta algún CCF', 'Parte de los CCF del comprobante no está en el ERP'],
  dif_chica: ['Diferencia de $1 a $20', 'Posible retención o comisión'],
  sin_monto: ['Sin monto leído', 'El OCR no leyó el monto'],
}

function DiagnosticoCxP() {
  const [causas, setCausas] = useState(null)
  const [manual, setManual] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const [r1, r2] = await Promise.all([
        dbFin.from('v_ingesta_revisar_causa').select('id, monto, causa, ccf_ambiguos, uploaded_by'),
        dbFin.from('v_cxp_pago_manual_resumen').select('*').maybeSingle(),
      ])
      if (!vivo) return
      if (r1.error || r2.error) { setError((r1.error || r2.error).message); return }
      const agg = {}
      for (const r of r1.data || []) {
        const a = agg[r.causa] || (agg[r.causa] = { n: 0, monto: 0 })
        a.n += 1; a.monto += Number(r.monto || 0)
      }
      setCausas({
        total: (r1.data || []).length,
        monto: (r1.data || []).reduce((s, r) => s + Number(r.monto || 0), 0),
        ambiguos: (r1.data || []).filter(r => r.ccf_ambiguos > 0).length,
        whatsapp: (r1.data || []).filter(r => r.uploaded_by === 'ingesta-whatsapp').length,
        lista: Object.entries(agg).sort((a, b) => b[1].n - a[1].n),
      })
      setManual(r2.data)
    })()
    return () => { vivo = false }
  }, [])

  if (error) return <div className="card" style={{ padding: 12, marginBottom: 16, fontSize: 12, color: '#888' }}>Diagnóstico no disponible: {error}</div>
  if (!causas) return <div className="card" style={{ padding: 12, marginBottom: 16, fontSize: 12, color: '#888' }}>Cargando diagnóstico…</div>

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10, marginBottom: 16 }}>
      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>
          🔍 Comprobantes en «revisar»: {causas.total} · {fmt(causas.monto)}
          <InfoTip text="Comprobantes de WhatsApp que no se aplicaron solos. Se revisan en Finanzas → Banco → 🤖 Ingesta. La causa se recalcula en vivo con el mismo criterio de la ingesta." />
        </div>
        <div style={{ fontSize: 11, color: '#888', marginBottom: 8 }}>
          {causas.whatsapp} de WhatsApp · {causas.total - causas.whatsapp} de la vía iPhone (hasta ago) · {causas.ambiguos} traen algún CCF de 4 dígitos que coincide con más de una factura
        </div>
        {causas.lista.map(([k, v]) => (
          <div key={k} title={CAUSAS_REVISAR[k]?.[1] || ''} style={{ display: 'grid', gridTemplateColumns: '1fr 40px 100px', gap: 6, fontSize: 12, padding: '3px 0', borderBottom: '1px solid #222' }}>
            <span style={{ color: '#ddd' }}>{CAUSAS_REVISAR[k]?.[0] || k}</span>
            <span style={{ textAlign: 'right', color: '#aaa' }}>{v.n}</span>
            <span style={{ textAlign: 'right', color: '#aaa' }}>{fmt(v.monto)}</span>
          </div>
        ))}
      </div>
      {manual && (
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
            ✋ Pagadas sin comprobante
            <InfoTip text="Facturas que figuran pagadas (total o parcial) sin ningún pago registrado detrás: marcado histórico o manual (compras_dte.pago_manual). Desde el 1-sep debería ser $0." />
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#f97316' }}>{fmt(manual.monto)}</div>
          <div style={{ fontSize: 11, color: '#888' }}>{Number(manual.facturas).toLocaleString('en-US')} facturas en total</div>
          <div style={{ fontSize: 12, marginTop: 6, color: Number(manual.monto_desde_corte) > 0 ? '#ef4444' : '#4ade80' }}>
            Desde 1-sep: {manual.facturas_desde_corte} facturas · {fmt(manual.monto_desde_corte)}
          </div>
        </div>
      )}
    </div>
  )
}

const RECEPCION = {
  recibida: { icono: '✅', color: '#4ade80' },
  posible: { icono: '❓', color: '#fbbf24', texto: 'Por confirmar', tip: 'El cruce automático propone una recepción; confirmala en Almacén → Conciliación' },
  gasto_caja: { icono: '🧾', color: '#9ca3af', texto: 'Gasto de caja', tip: 'Compra cruzada con un egreso de caja de sucursal: no pasa por Casa Matriz' },
  sin_recepcion: { icono: '❌', color: '#ef4444', texto: 'Sin recepción', tip: 'No hay recepción en el ERP para esta factura' },
}

function RecepcionCelda({ d }) {
  const r = RECEPCION[d.estado_recepcion] || RECEPCION.sin_recepcion
  const texto = d.estado_recepcion === 'recibida'
    ? `${d.recepcion_sucursal === 'Casa Matriz' ? 'CM' : (d.recepcion_sucursal || 'Recibida')} ${fmtDate(d.recepcion_fecha)?.slice(0, 6) || ''}`
    : r.texto
  return (
    <span title={r.tip || `Recibida en ${d.recepcion_sucursal || '—'} el ${fmtDate(d.recepcion_fecha)}`}
      style={{ textAlign: 'right', color: r.color, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>
      {r.icono} {texto}
    </span>
  )
}

// Marcar pagada una factura (total o abono) desde Cuentas x Pagar. Va por la RPC cxp_marcar_pagado:
// crea pagos_proveedor + aplicación y el trigger de la fórmula única recalcula la factura. Se deshace
// borrando el pago en la pestaña Historial.
function MarcarPagado({ factura, user, onCancel, onDone }) {
  const toast = useToast()
  const [metodo, setMetodo] = useState('transferencia')
  const [monto, setMonto] = useState(Number(factura.saldo).toFixed(2))
  // fecha de El Salvador (UTC-6): today() usa UTC y después de las 6 pm daría mañana
  const [fecha, setFecha] = useState(() => new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10))
  const [referencia, setReferencia] = useState('')
  const [notas, setNotas] = useState('')
  const [guardando, setGuardando] = useState(false)
  const saldo = Number(factura.saldo)
  const m = parseFloat(monto)
  const montoOk = m > 0 && m <= saldo + 0.01

  const guardar = async () => {
    if (!montoOk) return
    setGuardando(true)
    const { data, error } = await db.rpc('cxp_marcar_pagado', {
      p_quien: user?.id, p_dte: factura.id, p_metodo: metodo, p_fecha: fecha,
      p_monto: m, p_referencia: referencia || null, p_notas: notas || null,
    })
    setGuardando(false)
    if (error) { toast.error(error.message); return }
    toast.success(data?.estado_pago === 'pagado'
      ? `Factura pagada (${metodo})`
      : `Abono de ${fmt(data?.monto)} registrado (${metodo})`)
    onDone()
  }

  const btn = (k, l) => (
    <button key={k} onClick={() => setMetodo(k)} style={{
      padding: '5px 10px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer',
      border: metodo === k ? '2px solid #4ade80' : '1px solid #444',
      background: metodo === k ? 'rgba(74,222,128,0.12)' : 'transparent',
      color: metodo === k ? '#4ade80' : '#aaa',
    }}>{l}</button>
  )
  const input = { background: '#111', border: '1px solid #444', borderRadius: 6, color: '#ddd', padding: '5px 8px', fontSize: 12 }

  return (
    <div style={{ margin: '4px 0 8px', padding: 10, borderRadius: 8, border: '1px solid #4ade8055', background: 'rgba(74,222,128,0.05)' }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontSize: 12, color: '#aaa' }}>¿Cómo se pagó?</span>
        {btn('transferencia', '🏦 Transferencia')}
        {btn('efectivo', '💵 Efectivo')}
        {btn('cheque', '🧾 Cheque')}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: 11, color: '#888' }}>Monto
          <input type="number" step="0.01" value={monto} onChange={e => setMonto(e.target.value)} style={{ ...input, width: 100, marginLeft: 4 }} />
        </label>
        <label style={{ fontSize: 11, color: '#888' }}>Fecha
          <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} style={{ ...input, marginLeft: 4 }} />
        </label>
        {metodo !== 'efectivo' && (
          <input placeholder={metodo === 'cheque' ? 'N° de cheque' : 'N° comprobante BAC'} value={referencia}
            onChange={e => setReferencia(e.target.value)} style={{ ...input, width: 150 }} />
        )}
        <input placeholder="Nota (opcional)" value={notas} onChange={e => setNotas(e.target.value)} style={{ ...input, flex: 1, minWidth: 120 }} />
      </div>
      <div style={{ fontSize: 11, color: montoOk ? '#888' : '#ef4444', marginTop: 6 }}>
        {montoOk
          ? (m < saldo - 0.005 ? `Abono parcial: queda ${fmt(saldo - m)} por pagar` : 'Queda pagada completa')
          : `El monto tiene que ser mayor que 0 y no más que el saldo (${fmt(saldo)})`}
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onCancel} disabled={guardando} style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #444', background: 'transparent', color: '#aaa', fontSize: 12, cursor: 'pointer' }}>Cancelar</button>
        <button onClick={guardar} disabled={!montoOk || guardando} style={{
          padding: '6px 14px', borderRadius: 6, border: 'none', background: montoOk ? '#16a34a' : '#333',
          color: '#fff', fontSize: 12, fontWeight: 700, cursor: montoOk ? 'pointer' : 'not-allowed',
        }}>{guardando ? 'Guardando…' : 'Registrar pago'}</button>
      </div>
    </div>
  )
}

function CuentasPorPagar({ cxp, onRefresh, user }) {
  const [pagando, setPagando] = useState(null)
  const [expandedProv, setExpandedProv] = useState(null)
  const [detalle, setDetalle] = useState([])
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [vistaCorte, setVistaCorte] = useState('corte') // 'corte' = desde 1-sep · 'todo' = incluye saldo inicial
  const suma = (k) => cxp.reduce((s, c) => s + Number(c[k] || 0), 0)
  const totalPendiente = suma('saldo_pendiente')
  const totalDesdeCorte = suma('saldo_desde_corte')
  const totalInicial = suma('saldo_inicial')
  const totalNC = suma('notas_credito')
  const totalVencido = suma('monto_vencido')
  const totalVencidoCorte = suma('monto_vencido_desde_corte')
  const soloCorte = vistaCorte === 'corte'
  const lista = (soloCorte ? cxp.filter(c => Math.abs(Number(c.saldo_desde_corte || 0)) > 0.005) : cxp)
    .slice().sort((a, b) => Number(soloCorte ? b.saldo_desde_corte : b.saldo_pendiente) - Number(soloCorte ? a.saldo_desde_corte : a.saldo_pendiente))
  const provConVencidos = lista.filter(c => Number(soloCorte ? c.monto_vencido_desde_corte : c.monto_vencido) > 0).length

  const traerDetalle = async (provNombre) => {
    let q = db.from('v_cxp_facturas')
      .select('id, numero_control, monto_total, total_pagado, pago_manual, saldo, estado_pago, fecha_emision, fecha_vencimiento, vencimiento_estimado, es_nota_credito, es_saldo_inicial, estado_recepcion, recepcion_fecha, recepcion_sucursal')
      .eq('proveedor_nombre', provNombre)
      .order('fecha_emision', { ascending: true })
      .limit(200)
    if (soloCorte) q = q.eq('es_saldo_inicial', false)
    const { data } = await q
    setDetalle(data || [])
  }
  const loadDetalle = async (provNombre) => {
    if (expandedProv === provNombre) { setExpandedProv(null); return }
    setExpandedProv(provNombre)
    setPagando(null)
    setLoadingDetail(true)
    await traerDetalle(provNombre)
    setLoadingDetail(false)
  }
  const recargarDetalle = () => expandedProv && traerDetalle(expandedProv)

  const agingBucket = (d) => {
    const diff = daysDiff(d)
    if (diff === null) return { label: 'Sin plazo', color: '#888' }
    if (diff >= 0) return { label: `${diff}d restante`, color: '#4ade80' }
    if (diff >= -30) return { label: `${Math.abs(diff)}d vencido`, color: '#fbbf24' }
    if (diff >= -60) return { label: `${Math.abs(diff)}d vencido`, color: '#f97316' }
    return { label: `${Math.abs(diff)}d vencido`, color: '#ef4444' }
  }

  return (
    <div>
      {/* Corte: desde el 1-sep la deuda se lleva exacta (comprobantes WhatsApp + banco). Lo anterior es saldo inicial por revisar. */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        {[['corte', 'Desde 1-sep (exacta)'], ['todo', 'Todo (con saldo inicial)']].map(([k, l]) => (
          <button key={k} onClick={() => { setVistaCorte(k); setExpandedProv(null) }} style={{
            padding: '5px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer',
            border: vistaCorte === k ? '2px solid #60a5fa' : '1px solid #444',
            background: vistaCorte === k ? 'rgba(96,165,250,0.12)' : 'transparent',
            color: vistaCorte === k ? '#60a5fa' : '#aaa',
          }}>{l}</button>
        ))}
        <InfoTip text="Desde el 1 de septiembre de 2026 los pagos se registran completos (comprobantes de WhatsApp + estado de cuenta BAC), así que esa deuda es exacta. Lo emitido antes y aún pendiente es 'saldo inicial por revisar': puede estar pagado sin documento." />
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 16 }}>
        <div className="card" style={{ padding: 14, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>Deuda desde 1-sep <InfoTip text="Saldo de facturas emitidas desde el 1-sep-2026, neto de notas de crédito y sin facturas invalidadas. Es el número confiable." /></div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#60a5fa' }}>{fmt(totalDesdeCorte)}</div>
          <div style={{ fontSize: 10, color: '#ef4444' }}>{fmt(totalVencidoCorte)} vencido</div>
        </div>
        <div className="card" style={{ padding: 14, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>Saldo inicial por revisar <InfoTip text="Facturas emitidas antes del 1-sep que figuran con saldo. Muchas pueden estar pagadas sin que el pago se haya registrado: hay que revisarlas una vez." /></div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#fbbf24' }}>{fmt(totalInicial)}</div>
        </div>
        <div className="card" style={{ padding: 14, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>Total por pagar <InfoTip text="Desde 1-sep + saldo inicial, ya restadas las notas de crédito." /></div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#ddd' }}>{fmt(totalPendiente)}</div>
          <div style={{ fontSize: 10, color: '#888' }}>{fmt(totalVencido)} vencido · NC {fmt(totalNC)}</div>
        </div>
        <div className="card" style={{ padding: 14, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 4 }}>Proveedores <InfoTip text="Proveedores con saldo en la vista elegida. El ⚠️ marca los que tienen facturas vencidas." /></div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#fbbf24' }}>
            {provConVencidos > 0 ? `${provConVencidos} ⚠️` : lista.length}
          </div>
          <div style={{ fontSize: 10, color: '#888' }}>{lista.length} con saldo</div>
        </div>
      </div>

      <DiagnosticoCxP />

      {/* Supplier list */}
      {lista.map(c => {
        const saldoVista = soloCorte ? c.saldo_desde_corte : c.saldo_pendiente
        const vencidoVista = soloCorte ? c.monto_vencido_desde_corte : c.monto_vencido
        const vencido = Number(vencidoVista) > 0
        const isExpanded = expandedProv === c.proveedor_nombre
        return (
          <div key={c.proveedor_nombre} className="card" style={{
            marginBottom: 8, padding: 12,
            borderLeft: `3px solid ${vencido ? '#ef4444' : '#333'}`,
          }}>
            <div
              onClick={() => loadDetalle(c.proveedor_nombre)}
              style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{c.proveedor_nombre}</div>
                <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>
                  {soloCorte ? c.facturas_desde_corte : c.facturas_pendientes} factura{(soloCorte ? c.facturas_desde_corte : c.facturas_pendientes) > 1 ? 's' : ''} ·
                  {c.proximo_vencimiento ? ` Próx: ${fmtDate(c.proximo_vencimiento)}` : ' Sin plazo'}
                  {Number(c.facturas_sin_recepcion) > 0 && (
                    <span style={{ color: '#f97316' }}> · {c.facturas_sin_recepcion} sin recepción</span>
                  )}
                  {!soloCorte && c.facturas_vencidas > 0 && (
                    <span style={{ color: '#ef4444', fontWeight: 700 }}> · {c.facturas_vencidas} vencida{c.facturas_vencidas > 1 ? 's' : ''}</span>
                  )}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: vencido ? '#ef4444' : '#60a5fa' }}>
                  {fmt(saldoVista)}
                </div>
                {vencido && (
                  <div style={{ fontSize: 11, color: '#ef4444' }}>
                    {fmt(vencidoVista)} vencido
                  </div>
                )}
                {!soloCorte && Number(c.saldo_inicial) > 0.005 && (
                  <div style={{ fontSize: 10, color: '#fbbf24' }}>{fmt(c.saldo_inicial)} saldo inicial</div>
                )}
              </div>
            </div>

            {/* Detalle expandido */}
            {isExpanded && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #333' }}>
                {loadingDetail ? (
                  <div style={{ textAlign: 'center', padding: 12, color: '#888' }}>Cargando...</div>
                ) : detalle.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: 12, color: '#888' }}>Sin facturas pendientes</div>
                ) : (
                  <div style={{ fontSize: 12 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 70px 80px 80px 90px 105px 72px', gap: 4, fontWeight: 700, color: '#888', marginBottom: 6, padding: '0 4px' }}>
                      <span>Control</span>
                      <span>Emitida</span>
                      <span style={{ textAlign: 'right' }}>Total</span>
                      <span style={{ textAlign: 'right' }}>Pagado</span>
                      <span style={{ textAlign: 'right' }}>Vence</span>
                      <span style={{ textAlign: 'right' }}>Recepción CM <InfoTip text="✅ recibida en Casa Matriz (fecha) · ❓ el cruce propone una recepción sin confirmar · 🧾 cruzada con un gasto de caja de sucursal (no pasa por Casa Matriz) · ❌ sin recepción en el ERP." /></span>
                      <span />
                    </div>
                    {detalle.map(d => {
                      const aging = agingBucket(d.fecha_vencimiento)
                      const nc = d.es_nota_credito
                      return (
                        <div key={d.id}>
                        <div style={{
                          display: 'grid', gridTemplateColumns: '1fr 70px 80px 80px 90px 105px 72px', gap: 4,
                          padding: '4px', borderBottom: '1px solid #222', alignItems: 'center',
                        }}>
                          <span style={{ color: '#ddd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {d.numero_control?.slice(-12) || '—'}
                            {nc && <span style={{ marginLeft: 4, fontSize: 10, color: '#4ade80' }}>NC</span>}
                            {d.es_saldo_inicial && <span style={{ marginLeft: 4, fontSize: 10, color: '#fbbf24' }}>inicial</span>}
                            {Number(d.pago_manual) > 0 && <span title="Pagado sin comprobante (marcado a mano)" style={{ marginLeft: 4, fontSize: 10, color: '#f97316' }}>manual</span>}
                          </span>
                          <span style={{ color: '#aaa' }}>{fmtDate(d.fecha_emision)?.slice(0, 6)}</span>
                          <span style={{ textAlign: 'right', color: '#ddd' }}>{fmt(d.monto_total)}</span>
                          <span style={{ textAlign: 'right', color: Number(d.total_pagado) > 0 ? '#4ade80' : '#555' }}>
                            {Number(d.total_pagado) > 0 ? fmt(d.total_pagado) : '—'}
                          </span>
                          <span title={d.vencimiento_estimado ? 'El DTE no trae vencimiento: se estima emisión + 30 días' : ''} style={{ textAlign: 'right', color: aging.color, fontWeight: 600, fontSize: 11 }}>
                            {d.fecha_vencimiento ? aging.label + (d.vencimiento_estimado ? '*' : '') : '—'}
                          </span>
                          <RecepcionCelda d={d} />
                          <span style={{ textAlign: 'right' }}>
                            {!nc && Number(d.saldo) > 0.005 && pagando !== d.id && (
                              <button onClick={() => setPagando(d.id)} style={{
                                padding: '3px 8px', borderRadius: 6, border: '1px solid #4ade80', background: 'transparent',
                                color: '#4ade80', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                              }}>💵 Pagar</button>
                            )}
                          </span>
                        </div>
                        {pagando === d.id && (
                          <MarcarPagado factura={d} user={user}
                            onCancel={() => setPagando(null)}
                            onDone={() => { setPagando(null); recargarDetalle(); onRefresh?.(true) }} />
                        )}
                        </div>
                      )
                    })}
                    <div style={{ marginTop: 6, textAlign: 'right', fontWeight: 700, color: '#60a5fa', padding: '0 4px' }}>
                      Saldo: {fmt(detalle.reduce((s, d) => s + (d.es_nota_credito ? -1 : 1) * Number(d.saldo || 0), 0))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// TAB 4: HISTORIAL
// ═══════════════════════════════════════════════════════════
function HistorialPagos({ pagos, onRefresh }) {
  const toast = useToast()
  const [expandedId, setExpandedId] = useState(null)
  const [editId, setEditId] = useState(null)
  const [editFields, setEditFields] = useState({})
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const filtered = pagos.filter(p => {
    if (filter && !p.proveedor_nombre?.toLowerCase().includes(filter.toLowerCase())
      && !p.referencia_bancaria?.includes(filter)) return false
    if (dateFrom && p.fecha_pago < dateFrom) return false
    if (dateTo && p.fecha_pago > dateTo) return false
    return true
  })

  const totalMonto = filtered.reduce((s, p) => s + Number(p.monto || 0), 0)
  const totalAplicado = filtered.reduce((s, p) =>
    s + (p.aplicaciones || []).reduce((a, x) => a + Number(x.monto_aplicado || 0), 0), 0)

  const startEdit = (p) => {
    setEditId(p.id)
    setEditFields({
      proveedor_nombre: p.proveedor_nombre || '',
      monto: p.monto || '',
      fecha_pago: p.fecha_pago || '',
      referencia_bancaria: p.referencia_bancaria || '',
      notas: p.notas || '',
    })
  }

  const saveEdit = async (id) => {
    setSaving(true)
    const { error } = await db.rpc('pago_proveedor_editar', {
      p_id: id,
      p_proveedor_nombre: editFields.proveedor_nombre ?? null,
      p_monto: parseFloat(editFields.monto) || 0,
      p_fecha_pago: editFields.fecha_pago || null,
      p_referencia_bancaria: editFields.referencia_bancaria ?? null,
      p_notas: editFields.notas ?? null,
    })
    if (error) { toast.error(error.message); setSaving(false); return }
    setEditId(null)
    setSaving(false)
    onRefresh()
  }

  const revertApp = async (appId, pagoId) => {
    if (!confirm('¿Revertir esta aplicación? El DTE volverá a pendiente.')) return
    const { error } = await db.rpc('pago_aplicacion_eliminar', { p_id: appId })
    if (error) { toast.error(error.message); return }
    await db.rpc('refresh_cxp')
    onRefresh()
  }

  const deletePago = async (id) => {
    if (!confirm('¿Eliminar este pago y todas sus aplicaciones?')) return
    const { error } = await db.rpc('pago_proveedor_eliminar', { p_id: id })
    if (error) { toast.error(error.message); return }
    onRefresh()
  }

  return (
    <div>
      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Buscar proveedor o ref..."
          style={{ ...inputSt, flex: 1, minWidth: 150 }}
        />
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}
          style={{ ...inputSt, width: 130 }} />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}
          style={{ ...inputSt, width: 130 }} />
      </div>

      {/* Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 14 }}>
        <div className="card" style={{ padding: 12, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888' }}>Pagos</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: '#60a5fa' }}>{filtered.length}</div>
        </div>
        <div className="card" style={{ padding: 12, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888' }}>Total pagado</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: '#4ade80' }}>{fmt(totalMonto)}</div>
        </div>
        <div className="card" style={{ padding: 12, textAlign: 'center' }}>
          <div style={{ fontSize: 11, color: '#888' }}>Total aplicado</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: totalAplicado < totalMonto ? '#fbbf24' : '#4ade80' }}>{fmt(totalAplicado)}</div>
        </div>
      </div>

      {/* List */}
      {filtered.map(p => {
        const isExpanded = expandedId === p.id
        const isEditing = editId === p.id
        const apps = p.aplicaciones || []
        const applied = apps.reduce((s, a) => s + Number(a.monto_aplicado || 0), 0)
        const diff = Number(p.monto) - applied

        return (
          <div key={p.id} className="card" style={{ marginBottom: 8, padding: 12 }}>
            {/* Header row */}
            <div
              onClick={() => { setExpandedId(isExpanded ? null : p.id); setEditId(null) }}
              style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{p.proveedor_nombre || 'Sin proveedor'}</div>
                <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>
                  {fmtDate(p.fecha_pago)} · {fmt(p.monto)} · Ref: {p.referencia_bancaria || '—'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Badge status={p.estado} />
                {p.foto_urls?.[0] && (
                  <img src={p.foto_urls[0]} alt="" style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover' }}
                    onClick={(e) => { e.stopPropagation(); window.open(p.foto_urls[0], '_blank') }} />
                )}
                <span style={{ color: '#666', fontSize: 16 }}>{isExpanded ? '▾' : '▸'}</span>
              </div>
            </div>

            {/* Expanded detail */}
            {isExpanded && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #333' }}>

                {/* Applications list */}
                {apps.length > 0 ? (
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 11, color: '#888', fontWeight: 700, marginBottom: 6 }}>Aplicaciones ({apps.length})</div>
                    {apps.map(a => (
                      <div key={a.id} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '6px 4px', borderBottom: '1px solid #222', fontSize: 12,
                      }}>
                        <div>
                          <span style={{ color: '#4ade80' }}>🔗 </span>
                          <span style={{ color: '#ddd' }}>{a.compras_dte?.numero_control?.slice(-12) || 'Sin DTE'}</span>
                          <span style={{ color: '#888', marginLeft: 8 }}>{fmt(a.monto_aplicado)}</span>
                        </div>
                        <button onClick={() => revertApp(a.id, p.id)}
                          style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, padding: '3px 8px', cursor: 'pointer', fontWeight: 700, fontSize: 10 }}>
                          ✕ Revertir
                        </button>
                      </div>
                    ))}
                    {diff > 0.01 && (
                      <div style={{ fontSize: 11, color: '#fbbf24', marginTop: 6, textAlign: 'right' }}>
                        {fmt(diff)} sin aplicar
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: '#888', marginBottom: 10 }}>Sin aplicaciones</div>
                )}

                {/* Edit form */}
                {isEditing ? (
                  <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <label style={labelSt}>Proveedor</label>
                        <input value={editFields.proveedor_nombre} onChange={(e) => setEditFields(f => ({ ...f, proveedor_nombre: e.target.value }))} style={inputSt} />
                      </div>
                      <div>
                        <label style={labelSt}>Monto</label>
                        <input type="number" step="0.01" value={editFields.monto} onChange={(e) => setEditFields(f => ({ ...f, monto: e.target.value }))} style={inputSt} />
                      </div>
                      <div>
                        <label style={labelSt}>Fecha</label>
                        <input type="date" value={editFields.fecha_pago} onChange={(e) => setEditFields(f => ({ ...f, fecha_pago: e.target.value }))} style={inputSt} />
                      </div>
                      <div>
                        <label style={labelSt}>Referencia</label>
                        <input value={editFields.referencia_bancaria} onChange={(e) => setEditFields(f => ({ ...f, referencia_bancaria: e.target.value }))} style={inputSt} />
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label style={labelSt}>Notas</label>
                        <input value={editFields.notas} onChange={(e) => setEditFields(f => ({ ...f, notas: e.target.value }))} style={inputSt} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                      <button onClick={() => setEditId(null)}
                        style={{ background: '#333', color: '#aaa', border: 'none', borderRadius: 6, padding: '6px 14px', cursor: 'pointer', fontSize: 12 }}>
                        Cancelar
                      </button>
                      <button onClick={() => saveEdit(p.id)} disabled={saving}
                        style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 14px', cursor: 'pointer', fontWeight: 700, fontSize: 12 }}>
                        {saving ? '...' : 'Guardar'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button onClick={() => startEdit(p)}
                      style={{ background: '#1e3a5f', color: '#60a5fa', border: 'none', borderRadius: 6, padding: '5px 12px', cursor: 'pointer', fontWeight: 700, fontSize: 11 }}>
                      ✏️ Editar
                    </button>
                    <button onClick={() => deletePago(p.id)}
                      style={{ background: '#3b1111', color: '#ef4444', border: 'none', borderRadius: 6, padding: '5px 12px', cursor: 'pointer', fontWeight: 700, fontSize: 11 }}>
                      🗑 Eliminar
                    </button>
                  </div>
                )}

                {/* Metadata */}
                <div style={{ fontSize: 10, color: '#555', marginTop: 8 }}>
                  ID: {p.id?.slice(0, 8)} · Creado: {p.created_at ? new Date(p.created_at).toLocaleString('es-SV') : '—'}
                  {p.notas && <span> · Notas: {p.notas}</span>}
                </div>
              </div>
            )}
          </div>
        )
      })}

      {filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: 40, color: '#888' }}>Sin pagos registrados</div>
      )}
      <toast.Toast />
    </div>
  )
}

// ═══════════════════════════════════════════════════════════
// MAIN VIEW
// ═══════════════════════════════════════════════════════════
// ─── 📊 Dashboard de liquidez ──────────────────────────────
// Todo sale de fn_liquidez_dashboard (BD): caja BAC del último estado de cuenta, ventas POS,
// ritmo de 8 semanas del banco, CxP con vencimiento por regla y proyección de 6 semanas.
const GRUPOS_LIQ = {
  venta: { label: 'Depósitos de venta', color: '#4ade80' },
  otro_ingreso: { label: 'Otros ingresos (Kaeru, socios, remesas)', color: '#86efac' },
  proveedores: { label: 'Proveedores', color: '#f87171' },
  planilla: { label: 'Planilla', color: '#fb923c' },
  fijos: { label: 'Alquileres y servicios', color: '#fbbf24' },
  financiero: { label: 'Préstamos, tarjeta y cuentas propias', color: '#c084fc' },
  socios: { label: 'Socios', color: '#a78bfa' },
  otros: { label: 'Sin clasificar', color: '#94a3b8' },
}
const fmtK = (n) => n == null ? '—' : `${Number(n) < 0 ? '−' : ''}$${Math.abs(Number(n) / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K`

function Kpi({ titulo, valor, sub, color = '#fff', tip }) {
  return (
    <div className="card" style={{ padding: 12 }}>
      <div style={{ fontSize: 11, color: '#888', fontWeight: 600 }}>{titulo}{tip && <InfoTip text={tip} />}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color, marginTop: 2 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function LiquidezDashboard() {
  const [d, setD] = useState(null)
  const [sinClasificar, setSinClasificar] = useState([])
  const [error, setError] = useState(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      const { data, error: e } = await dbFin.rpc('fn_liquidez_dashboard')
      if (!vivo) return
      if (e) { setError(e.message); return }
      setD(data)
      const desde = data?.ritmo?.desde
      if (desde) {
        const { data: mov } = await dbFin.from('v_liquidez_movimientos')
          .select('contraparte, debito').eq('grupo', 'otros').eq('direccion', 'D').gte('fecha', desde).limit(2000)
        if (!vivo) return
        const agg = {}
        for (const m of mov || []) {
          const a = agg[m.contraparte] || (agg[m.contraparte] = { n: 0, monto: 0 })
          a.n += 1; a.monto += Number(m.debito || 0)
        }
        setSinClasificar(Object.entries(agg).sort((a, b) => b[1].monto - a[1].monto).slice(0, 8))
      }
    })()
    return () => { vivo = false }
  }, [])

  if (error) return <div className="card" style={{ padding: 16, color: '#f87171', fontSize: 13 }}>No se pudo cargar el dashboard: {error}</div>
  if (!d) return <div style={{ textAlign: 'center', padding: 40, color: '#888' }}>Calculando liquidez…</div>

  const { caja, ventas, cxp, ritmo, supuestos, proyeccion = [], cobertura } = d
  const colorCob = (x) => x == null ? '#fff' : x >= 1 ? '#4ade80' : x >= 0.5 ? '#fbbf24' : '#f87171'
  const ingresos = (ritmo?.grupos || []).filter(g => ['venta', 'otro_ingreso'].includes(g.grupo))
  const salidas = (ritmo?.grupos || []).filter(g => !['venta', 'otro_ingreso'].includes(g.grupo))
  const totSal = salidas.reduce((s, g) => s + Number(g.mensual), 0)
  const totIng = ingresos.reduce((s, g) => s + Number(g.mensual), 0)
  const minSaldo = Math.min(...proyeccion.map(p => Number(p.saldo_ritmo)), Number(caja.saldo_bac))
  const escala = Math.max(...proyeccion.map(p => Math.max(Math.abs(p.saldo_ritmo), Math.abs(p.saldo_pagando_vencido))), 1)

  return (
    <div>
      {/* Hoy */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 14 }}>
        <Kpi titulo="🏦 Caja BAC" valor={fmt(caja.saldo_bac)} color={caja.saldo_bac < 0 ? '#f87171' : '#fff'}
          sub={`Estado de cuenta al ${fmtDate(caja.fecha_saldo)}${caja.dias_sin_actualizar > 1 ? ` · ⚠️ ${caja.dias_sin_actualizar} días sin actualizar` : ''}`}
          tip="Saldo de la cuenta BAC Principal según el último movimiento importado del estado de cuenta." />
        <Kpi titulo="📋 CxP vencida" valor={fmt(cxp.vencida)} color="#f87171"
          sub={`de ${fmt(cxp.total)} por pagar`}
          tip="Facturas con saldo cuyo vencimiento ya pasó. Vencimiento = emisión + días de crédito de la regla del proveedor; si no hay regla, el del DTE (o emisión + 30)." />
        <Kpi titulo="🛡️ Cobertura semana 1" valor={cobertura.semana_1 != null ? `${Math.round(cobertura.semana_1 * 100)} %` : '—'}
          color={colorCob(cobertura.semana_1)}
          sub="(caja + depósitos 7 días) ÷ (salidas + planilla + vencido)"
          tip="100 % o más = alcanza para todo lo de la semana, incluido ponerse al día con la CxP vencida." />
        <Kpi titulo="🍔 Venta proyectada del mes" valor={fmt(ventas.proyeccion_mes)}
          sub={`Llevamos ${fmt(ventas.mes_actual)} · mes anterior ${fmt(ventas.mes_anterior)}`}
          tip="Venta POS del mes hasta el último día cargado + lo que falta del mes al promedio de cada día de la semana de las últimas 8 semanas." />
      </div>

      {/* Proyección */}
      <div className="card" style={{ padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>
          📈 Proyección de caja — 6 semanas
          <InfoTip text="Parte del saldo BAC. Suma los depósitos de venta (promedio de cada día de la semana, últimas 8 semanas) y resta las salidas del banco al ritmo de las últimas 8 semanas (sin planilla) más la planilla en sus fechas (5, 15 y fin de mes, promedio de los 2 últimos meses). No cuenta los «otros ingresos» (Kaeru, socios, remesas): muestra si la operación se sostiene sola." />
        </div>
        <div style={{ fontSize: 11, color: '#888', marginBottom: 10 }}>
          <span style={{ color: '#60a5fa' }}>■</span> Al ritmo actual &nbsp;
          <span style={{ color: '#f87171' }}>■</span> Si además se paga toda la CxP vencida ({fmt(cxp.vencida)}) en la semana 1
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ color: '#888', textAlign: 'right' }}>
                <th style={{ textAlign: 'left', padding: 4 }}>Semana</th>
                <th style={{ padding: 4 }}>Depósitos</th><th style={{ padding: 4 }}>Salidas</th><th style={{ padding: 4 }}>Planilla</th>
                <th style={{ padding: 4 }}>Saldo</th><th style={{ padding: 4, minWidth: 140 }}></th>
              </tr>
            </thead>
            <tbody>
              {proyeccion.map(p => (
                <tr key={p.semana} style={{ borderTop: '1px solid #333', textAlign: 'right' }}>
                  <td style={{ textAlign: 'left', padding: 4, whiteSpace: 'nowrap' }}>{fmtDate(p.desde).slice(0, 6)} – {fmtDate(p.hasta).slice(0, 6)}</td>
                  <td style={{ padding: 4, color: '#4ade80' }}>{fmtK(p.ingresos)}</td>
                  <td style={{ padding: 4, color: '#f87171' }}>{fmtK(p.salidas)}</td>
                  <td style={{ padding: 4, color: '#fb923c' }}>{p.planilla > 0 ? fmtK(p.planilla) : '—'}</td>
                  <td style={{ padding: 4, fontWeight: 700, color: p.saldo_ritmo < 0 ? '#f87171' : '#fff' }}>
                    {fmtK(p.saldo_ritmo)}<div style={{ fontSize: 10, color: '#f87171', fontWeight: 400 }}>{fmtK(p.saldo_pagando_vencido)}</div>
                  </td>
                  <td style={{ padding: 4 }}>
                    {[['saldo_ritmo', '#60a5fa'], ['saldo_pagando_vencido', '#f87171']].map(([k, c]) => (
                      <div key={k} style={{ display: 'flex', height: 7, margin: '2px 0' }}>
                        <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end' }}>
                          {p[k] < 0 && <div style={{ width: `${Math.abs(p[k]) / escala * 100}%`, background: c, opacity: 0.85, borderRadius: 2 }} />}
                        </div>
                        <div style={{ width: 1, background: '#666' }} />
                        <div style={{ flex: 1 }}>
                          {p[k] > 0 && <div style={{ width: `${p[k] / escala * 100}%`, height: '100%', background: c, opacity: 0.85, borderRadius: 2 }} />}
                        </div>
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {minSaldo < 0 && (
          <div style={{ fontSize: 12, color: '#fbbf24', marginTop: 8 }}>
            ⚠️ Al ritmo actual la caja baja hasta {fmtK(minSaldo)}. En las últimas 8 semanas entraron {fmtK(ingresos.find(g => g.grupo === 'otro_ingreso')?.mensual)}/mes de otros ingresos (Kaeru, socios, remesas) que cubrieron la diferencia.
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginBottom: 14 }}>
        {/* Ritmo mensual */}
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>
            🔄 Ritmo mensual del banco
            <InfoTip text={`Promedio mensual de las últimas 8 semanas del estado de cuenta BAC (${fmtDate(ritmo.desde)} – ${fmtDate(ritmo.hasta)}). La clasificación usa la categoría del movimiento, la cuenta destino (proveedor / empleado / socio) y la regla del proveedor.`} />
          </div>
          {[...ingresos, null, ...salidas].map((g, i) => g == null ? <div key={i} style={{ borderTop: '1px solid #333', margin: '6px 0' }} /> : (
            <div key={g.grupo} style={{ marginBottom: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>{GRUPOS_LIQ[g.grupo]?.label || g.grupo}</span>
                <span style={{ fontWeight: 700 }}>{fmtK(g.mensual)}</span>
              </div>
              <div style={{ height: 5, background: '#222', borderRadius: 3 }}>
                <div style={{ width: `${Math.min(100, g.mensual / Math.max(totIng, totSal) * 100)}%`, height: '100%', background: GRUPOS_LIQ[g.grupo]?.color || '#888', borderRadius: 3 }} />
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginTop: 8, fontWeight: 800 }}>
            <span>Neto mensual</span>
            <span style={{ color: totIng - totSal < 0 ? '#f87171' : '#4ade80' }}>{fmtK(totIng - totSal)}</span>
          </div>
          <div style={{ fontSize: 11, color: '#888', marginTop: 6 }}>
            Depósitos de venta = {ventas.deposito_vs_venta ?? '—'} % de la venta POS del mismo período · venta diaria promedio {fmt(ventas.venta_diaria_prom)}
          </div>
        </div>

        {/* Calendario CxP + supuestos */}
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>🗓️ Vencimientos de CxP</div>
          {[['Vencida', cxp.vencida, '#f87171'], ['Próximos 7 días', cxp.vence_7, '#fbbf24'], ['8 a 14 días', cxp.vence_8_14, '#fde68a'],
            ['15 a 30 días', cxp.vence_15_30, '#93c5fd'], ['Más de 30 días', cxp.despues_30, '#94a3b8']].map(([l, v, c]) => (
            <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0' }}>
              <span><span style={{ color: c }}>●</span> {l}</span><span style={{ fontWeight: 700 }}>{fmt(v)}</span>
            </div>
          ))}
          <div style={{ borderTop: '1px solid #333', margin: '10px 0 6px', paddingTop: 8, fontSize: 13, fontWeight: 800 }}>Supuestos</div>
          {[['Planilla mensual', supuestos.planilla_mensual],
            ['  · día 5', supuestos.planilla_dia_5], ['  · día 15', supuestos.planilla_dia_15], ['  · fin de mes', supuestos.planilla_fin_mes],
            ['Salidas por día (sin planilla)', supuestos.salidas_dia_sin_planilla],
            ['Depósitos de venta por día', supuestos.ingreso_venta_dia]].map(([l, v]) => (
            <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0', color: l.startsWith('  ') ? '#888' : '#ddd' }}>
              <span style={{ whiteSpace: 'pre' }}>{l}</span><span>{fmt(v)}</span>
            </div>
          ))}
          <div style={{ fontSize: 11, color: '#888', marginTop: 6 }}>
            Días de caja: {cobertura.dias_de_caja ?? '—'} · Caja ÷ vencido: {cobertura.caja_vs_vencida ?? '—'} · Préstamos activos: {cobertura.prestamos_activos}
          </div>
        </div>
      </div>

      {sinClasificar.length > 0 && (
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 2 }}>❓ Salidas sin clasificar más grandes (8 semanas)</div>
          <div style={{ fontSize: 11, color: '#888', marginBottom: 8 }}>
            Cuentas destino que no están en la tabla de cuentas de terceros. Al agregarlas (RRHH → Cuentas, o pasándomelas) el ritmo se reparte solo.
          </div>
          {sinClasificar.map(([cp, a]) => (
            <div key={cp} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0', borderTop: '1px solid #2a2a2a' }}>
              <span style={{ color: '#ccc' }}>{cp} <span style={{ color: '#666' }}>· {a.n} mov.</span></span>
              <span style={{ fontWeight: 700 }}>{fmt(a.monto)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const TABS = [
  { key: 'dashboard', label: '📊 Dashboard' },
  { key: 'subir', label: '📸 Subir Pagos' },
  { key: 'pendientes', label: '⏳ Pendientes' },
  { key: 'cxp', label: '📋 Cuentas x Pagar' },
  { key: 'historial', label: '📜 Historial' },
]

export default function PagosProveedorView({ user }) {
  const [tab, setTab] = useState('dashboard')
  const [pagos, setPagos] = useState([])
  const [cxp, setCxp] = useState([])
  const [proveedores, setProveedores] = useState([])
  const [loading, setLoading] = useState(true)

  // silencioso = refrescar sin pasar la pestaña a «Cargando…» (así no se cierra el proveedor abierto)
  const loadData = useCallback(async (silencioso = false) => {
    if (silencioso !== true) setLoading(true)
    try {
      // Pagos with their applications
      const { data: pagosData } = await db.from('pagos_proveedor')
        .select('*, aplicaciones:pagos_proveedor_aplicacion(id, monto_aplicado, compras_dte_id, compras_dte:compras_dte_id(numero_control, monto_total))')
        .order('created_at', { ascending: false })
        .limit(200)
      setPagos(pagosData || [])

      // CxP en vivo (vista normal desde 3-dic; ya no hay foto que refrescar)
      const { data: cxpData } = await db.from('v_cuentas_por_pagar')
        .select('proveedor_nombre,saldo_pendiente,facturas_pendientes,facturas_vencidas,monto_vencido,proximo_vencimiento,saldo_desde_corte,saldo_inicial,notas_credito,facturas_desde_corte,monto_vencido_desde_corte,facturas_sin_recepcion,monto_sin_recepcion')
        .order('saldo_pendiente', { ascending: false })
      setCxp(cxpData || [])

      // Proveedores para autocomplete
      const { data: provData } = await db.from('catalogo_contable')
        .select('nombre_dte')
        .eq('activo', true)
        .order('nombre_dte')
      setProveedores((provData || []).map(p => ({ proveedor_nombre: p.nombre_dte })))
    } catch (err) {
      console.error('Error loading data:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadData() }, [loadData])

  // Access check
  const canAccess = ['ejecutivo', 'superadmin'].includes(user.rol)
  if (!canAccess) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: '#888' }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>🔒</div>
        <div>Acceso restringido a ejecutivos</div>
      </div>
    )
  }

  const pendientesCount = pagos.filter(p => p.estado !== 'conciliado').length

  return (
    <div style={{ padding: '12px 16px', maxWidth: 900, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: '#fff' }}>💰 Pagos & Cuentas por Pagar</div>
        <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>Registrar pagos, conciliar y ver saldos</div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto' }}>
        {TABS.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: tab === t.key ? '2px solid #60a5fa' : '1px solid #444',
              background: tab === t.key ? 'rgba(96,165,250,0.12)' : 'transparent',
              color: tab === t.key ? '#60a5fa' : '#aaa',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              position: 'relative',
            }}
          >
            {t.label}
            {t.key === 'pendientes' && pendientesCount > 0 && (
              <span style={{
                position: 'absolute', top: -4, right: -4,
                background: '#ef4444', color: '#fff', fontSize: 10, fontWeight: 800,
                borderRadius: '50%', minWidth: 18, height: 18, display: 'flex',
                alignItems: 'center', justifyContent: 'center', padding: '0 4px',
              }}>{pendientesCount}</span>
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#888' }}>Cargando...</div>
      ) : (
        <>
          {tab === 'dashboard' && <LiquidezDashboard />}
          {tab === 'subir' && <SubirPagos user={user} proveedores={proveedores} onSaved={loadData} />}
          {tab === 'pendientes' && <PendientesConciliar pagos={pagos} onRefresh={loadData} />}
          {tab === 'cxp' && <CuentasPorPagar cxp={cxp} onRefresh={loadData} user={user} />}
          {tab === 'historial' && <HistorialPagos pagos={pagos} onRefresh={loadData} />}
        </>
      )}
    </div>
  )
}

// ─── Shared styles ─────────────────────────────────────────
const labelSt = { fontSize: 11, color: '#888', display: 'block', marginBottom: 2, fontWeight: 600 }
const inputSt = {
  width: '100%', padding: '8px 10px', borderRadius: 8,
  border: '1px solid #444', background: '#1a1a2e', color: '#eee',
  fontSize: 13, boxSizing: 'border-box',
}
