// ────────────────────────────────────────────────────────────────────
// Torre de Karina · Tablero de pedidos
// En computadora: 4 columnas (por cobrar → en cocina → por asignar → en
// ruta), que es donde se opera todo el día. En teléfono: las mismas 4 como
// pestañas con contador, para que siga siendo usable en pantalla chica.
// Abajo, una franja plegable con los entregados del día y cuánto duró cada
// etapa — es donde se ve si el atraso fue de cocina, de despacho o de la calle.
// ────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState, useCallback, Suspense, lazy } from 'react';
import { db } from '../../supabase';
import { URL_DELIVERY } from '../../config';

// Leaflet pesa ~150 KB: se descarga solo si Karina abre el mapa de asignación.
const MapaAsignacion = lazy(() => import('./MapaAsignacion'));
import RutasEnCurso from './RutasEnCurso';
import MotoristasSenal from './MotoristasSenal';
import MotoristasEsperando from './MotoristasEsperando';
import AvisoClienteBoton from './AvisoClienteBoton';

const TOKEN_KEY = 'freakie_torre_token';
const c = {
  card: '#1a1a1a', panel: '#151515', border: '#2a2a2a', input: '#1e1e1e',
  red: '#e63946', green: '#4ade80', yellow: '#fbbf24', orange: '#f97316',
  blue: '#60a5fa', text: '#f0f0f0', dim: '#8a8a8a',
};
const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;

// ── Copiar para WhatsApp (16-nov-2026) ───────────────────────────────
// Cuando la app del motorista falla, Cesar/Karina le mandan el pedido por
// WhatsApp. Junta lo que el motorista necesita en un solo texto.
const NOMBRE_PAGO = { efectivo: 'EFECTIVO', tarjeta: 'TARJETA', transferencia: 'TRANSFERENCIA', link_pago: 'LINK DE PAGO' };
const modsTxt = (ms) => (ms || []).map(m => m.nombre).filter(Boolean).join(', ');
export function textoWhatsApp(p) {
  const L = [];
  const suc = p.sucursal_nombre || p.ruteo_sugerido?.nombre;
  L.push(`*Pedido ${p.numero_orden}*${suc ? ` · sale de ${suc}` : ''}`);
  L.push(`Cliente: ${p.cliente_nombre || '—'}`);
  const tel = String(p.cliente_telefono || '').replace(/\D/g, '');
  if (tel) L.push(`Tel: ${p.cliente_telefono} · wa.me/503${tel.slice(-8)}`);
  for (const it of (Array.isArray(p.items) ? p.items : [])) {
    const m = modsTxt(it.modificadores);
    L.push(`${it.cantidad || 1}x ${it.nombre}${m ? ` (${m})` : ''}`);
    for (const comp of (it.componentes || [])) {
      const cm = modsTxt(comp.modificadores);
      L.push(`   - ${comp.nombre}${cm ? ` (${cm})` : ''}`);
    }
    if (it.nota) L.push(`   Nota: ${it.nota}`);
  }
  L.push(`Total: ${fmt(p.total)}`);
  const metodo = NOMBRE_PAGO[p.metodo_pago] || String(p.metodo_pago || 'efectivo').toUpperCase();
  if (p.pagado_online) L.push(`Pago: ${metodo} · *YA PAGÓ, NO COBRAR*`);
  else if (p.metodo_pago === 'efectivo' && Number(p.paga_con) > 0) {
    const v = Math.max(0, Number(p.paga_con) - Number(p.total));
    L.push(`Pago: EFECTIVO · paga con ${fmt(p.paga_con)} → *llevar ${fmt(v)} de vuelto*`);
  } else L.push(`Pago: ${metodo} · cobrar ${fmt(p.total)}`);
  if (p.cliente_direccion) L.push(`Dirección: ${p.cliente_direccion}`);
  if (p.notas_cliente) L.push(`Notas: ${p.notas_cliente}`);
  if (p.cliente_lat != null && p.cliente_lng != null) {
    L.push(`Mapa: https://maps.google.com/?q=${Number(p.cliente_lat).toFixed(6)},${Number(p.cliente_lng).toFixed(6)}`);
  }
  return L.join('\n');
}
async function copiarTexto(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'absolute'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* nada */ }
    document.body.removeChild(ta); return ok;
  }
}

// ── Detalle de lo que pidió el cliente ───────────────────────────────
// Karina necesita verlo sin salir de la Torre: para responder dudas por
// WhatsApp, para avisarle a cocina de una nota, o para revisar un reclamo.
// Va plegado porque en una columna angosta ocuparía demasiado.
function DetallePedido({ items }) {
  const [abierto, setAbierto] = useState(false);
  const lista = Array.isArray(items) ? items : [];
  if (lista.length === 0) return null;

  const nItems = lista.reduce((s, i) => s + (Number(i.cantidad) || 1), 0);

  return (
    <div style={{ marginTop: 7 }}>
      <button onClick={() => setAbierto(v => !v)}
        style={{ background: 'none', border: 'none', color: c.blue, cursor: 'pointer',
                 fontSize: 11.5, fontWeight: 700, padding: 0 }}>
        🧾 {abierto ? 'Ocultar pedido' : `Ver pedido (${nItems} ít.)`}
      </button>

      {abierto && (
        <div style={{ marginTop: 6, background: '#141414', borderRadius: 7, padding: '8px 9px',
                      display: 'flex', flexDirection: 'column', gap: 7 }}>
          {lista.map((it, idx) => {
            const mods = Array.isArray(it.modificadores) ? it.modificadores : [];
            const comps = Array.isArray(it.componentes) ? it.componentes : [];
            return (
              <div key={idx}>
                <div style={{ display: 'flex', gap: 6, fontSize: 12, color: c.text }}>
                  <span style={{ fontWeight: 800, color: c.yellow, minWidth: 18 }}>{it.cantidad || 1}×</span>
                  <span style={{ flex: 1 }}>{it.nombre || 'Producto'}</span>
                  {it.subtotal != null && (
                    <span style={{ color: c.dim, fontSize: 11 }}>{fmt(it.subtotal)}</span>
                  )}
                </div>

                {/* Los componentes de un combo: qué eligió adentro */}
                {comps.map((cp, j) => (
                  <div key={j} style={{ fontSize: 11, color: c.dim, marginLeft: 24, marginTop: 2 }}>
                    · {cp.cantidad > 1 ? `${cp.cantidad}× ` : ''}{cp.nombre}
                    {Array.isArray(cp.modificadores) && cp.modificadores.length > 0 && (
                      <span style={{ color: '#6f6f6f' }}> ({cp.modificadores.map(m => m.nombre).join(', ')})</span>
                    )}
                  </div>
                ))}

                {mods.length > 0 && (
                  <div style={{ fontSize: 11, color: c.dim, marginLeft: 24, marginTop: 2 }}>
                    {mods.map(m => m.nombre).join(' · ')}
                  </div>
                )}

                {/* La nota del ítem es lo que más se pasa por alto en cocina */}
                {it.nota && (
                  <div style={{ fontSize: 11, color: c.yellow, marginLeft: 24, marginTop: 3 }}>
                    ✏️ {it.nota}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Copiar al portapapeles con respaldo: en algunos navegadores la API moderna
// solo funciona sobre HTTPS y sin ella Karina se quedaba sin poder copiar.
async function copiar(texto, mensaje, show) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
    } else {
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    show(mensaje);
  } catch {
    show('No se pudo copiar. Copialo a mano: ' + texto);
  }
}

// Las 4 etapas que Karina opera
const COLS = [
  { k: 'recibida',   t: 'Por cobrar',  ic: '💰', col: c.yellow, ayuda: 'Cobrá por WhatsApp y confirmá' },
  // 8-dic-2026: confirmado pero el motorista todavía no está a la distancia justa.
  // Pasa solo a «En cocina» cuando el KDS dice «ya» (delivery_registrar_tiempos_tick).
  { k: 'espera',     t: 'Espera motorista', ic: '⏳', col: '#a78bfa', ayuda: 'Confirmados; pasan solos a cocina cuando el motorista se acerca' },
  { k: 'preparando', t: 'En cocina',   ic: '👨‍🍳', col: c.blue,   ayuda: 'Pagados, cocinándose' },
  { k: 'lista',      t: 'Por asignar', ic: '🛵', col: c.green,  ayuda: 'Listos, esperando motorista' },
  { k: 'en_camino',  t: 'En ruta',     ic: '🚗', col: c.orange, ayuda: 'Ya salieron' },
];

// Reloj que se actualiza solo. `ahora` se comparte por todas las tarjetas.
function useAhora() {
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setAhora(Date.now()), 30000); return () => clearInterval(t); }, []);
  return ahora;
}

const textoMin = (min) =>
  min < 1 ? 'recién' : min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${min % 60}m`;

// Umbrales por etapa: no es lo mismo esperar 15 min por cobrar que en cocina.
// Se calibran acá para que el color signifique lo mismo en toda la Torre.
const LIMITES = {
  recibida:   { amarillo: 5,  rojo: 10 },   // por cobrar: debería ser inmediato
  preparando: { amarillo: 15, rojo: 25 },   // en cocina
  lista:      { amarillo: 5,  rojo: 12 },   // por asignar: el pedido se enfría
  en_camino:  { amarillo: 20, rojo: 35 },   // en ruta
};

function colorPorEtapa(estado, min) {
  const l = LIMITES[estado] || { amarillo: 12, rojo: 25 };
  return min >= l.rojo ? c.red : min >= l.amarillo ? c.yellow : c.dim;
}

// Un pedido "colgado" es el que lleva horas parado en la misma etapa: casi
// siempre ya se resolvió en la vida real (el cliente retiró, se entregó, se
// canceló por teléfono) y nadie lo cerró en el sistema. Ensucia el tablero,
// los relojes y los promedios del día.
const CONGELADO_MIN = 120;
const MOTIVO_COLGADO = 'Pedido colgado (nunca se cerró)';

// Secuencia de etapas para los botones de mover. 'entregada' es el final:
// desde ahí solo se puede volver atrás.
const ETAPA_SIGUIENTE = {
  recibida: 'preparando', preparando: 'lista', lista: 'en_camino', en_camino: 'entregada',
};
const ETAPA_ANTERIOR = {
  preparando: 'recibida', lista: 'preparando', en_camino: 'lista', entregada: 'en_camino',
};
// Un retiro en local no pasa por las etapas de un delivery: nadie lo asigna ni
// lo maneja. Los mismos estados de la BD se leen distinto en el mostrador.
const ETAPA_RETIRO = {
  recibida: 'recibido', preparando: 'en cocina',
  lista: 'listo para retirar', en_camino: 'esperando al cliente',
};

const NOMBRE_COL = {
  recibida: 'Por cobrar', preparando: 'En cocina', lista: 'Por asignar',
  en_camino: 'En ruta', entregada: 'Entregado',
};

// Dos relojes: el total desde que entró el pedido, y el de la etapa actual.
// El total dice si el cliente lleva mucho esperando; el de etapa dice dónde
// se está atorando.
function useRelojes(p, ahora) {
  const minsDesde = (t) => Math.max(0, Math.floor((ahora - new Date(t).getTime()) / 60000));
  const total = minsDesde(p.created_at);
  const etapa = minsDesde(p.etapa_desde || p.created_at);
  return {
    total: { min: total, txt: textoMin(total), color: total >= 40 ? c.red : total >= 25 ? c.yellow : c.dim },
    etapa: { min: etapa, txt: textoMin(etapa), color: colorPorEtapa(p.estado, etapa) },
  };
}

// Historial compacto de las etapas ya cerradas: "cobro 3m · cocina 12m"
const NOMBRE_ETAPA = { recibida: 'cobro', preparando: 'cocina', lista: 'espera', en_camino: 'ruta' };
function resumenEtapas(etapas) {
  if (!etapas) return null;
  const partes = ['recibida', 'preparando', 'lista', 'en_camino']
    .filter((k) => etapas[k] != null)
    .map((k) => `${NOMBRE_ETAPA[k]} ${etapas[k]}m`);
  return partes.length ? partes.join(' · ') : null;
}

function useEsCompu() {
  const [ancho, setAncho] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  useEffect(() => {
    const f = () => setAncho(window.innerWidth);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return ancho >= 900;
}

// ── ENTREGADOS DE HOY ─────────────────────────────────────────────────
// Cierra el ciclo: una vez entregado el pedido, muestra dónde se fue el tiempo.
// Es la única vista que permite comparar cocina contra despacho contra calle.
function FranjaEntregados({ entregados, abierto, onToggle, ocupado, onRegresar }) {
  const prom = (k) => {
    const vals = entregados.map(e => e.etapas?.[k]).filter(v => v != null);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  const promTotal = entregados.length
    ? Math.round(entregados.reduce((a, e) => a + (e.total_min || 0), 0) / entregados.length)
    : null;
  // Dinero entregado hoy (1-dic-2026, Cesar): total y cuánto fue en efectivo
  const dinero = entregados.reduce((a, e) => a + (Number(e.total) || 0), 0);
  const efectivo = entregados.filter(e => e.metodo_pago === 'efectivo').reduce((a, e) => a + (Number(e.total) || 0), 0);
  const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const ETAPAS = [
    { k: 'recibida',   t: 'Por cobrar', col: c.yellow },
    { k: 'preparando', t: 'En cocina',  col: '#60a5fa' },
    { k: 'lista',      t: 'Por asignar', col: '#f59e0b' },
    { k: 'en_camino',  t: 'En ruta',    col: c.green },
  ];

  const hora = (t) => t ? new Date(t).toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <div style={{ marginTop: 14, background: c.card, border: `1px solid ${c.border}`, borderRadius: 12 }}>
      <div onClick={onToggle}
           style={{ padding: '11px 14px', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <span style={{ fontSize: 14 }}>✅</span>
        <span style={{ fontWeight: 800, fontSize: 13.5 }}>Entregados hoy</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: c.green }}>{entregados.length}</span>
        {entregados.length > 0 && (
          <span style={{ fontSize: 13, fontWeight: 800, color: c.text }}>
            · {usd(dinero)} <span style={{ fontSize: 11.5, fontWeight: 600, color: c.dim }}>({usd(efectivo)} en efectivo)</span>
          </span>
        )}
        {promTotal != null && (
          <span style={{ fontSize: 11.5, color: c.dim }}>· promedio {promTotal} min puerta a puerta</span>
        )}
        <span style={{ marginLeft: 'auto', color: c.dim, fontSize: 13 }}>{abierto ? '▾' : '▸'}</span>
      </div>

      {abierto && (
        <div style={{ padding: '0 12px 12px' }}>
          {entregados.length === 0 ? (
            <div style={{ color: '#555', fontSize: 12, textAlign: 'center', padding: '14px 6px' }}>
              Todavía no hay entregas hoy.
            </div>
          ) : (
            <>
              {/* Promedios: dónde se va el tiempo en promedio */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                {ETAPAS.map(e => {
                  const p = prom(e.k);
                  return (
                    <div key={e.k} style={{ flex: '1 1 110px', background: '#1a1a1a', borderRadius: 8,
                                            padding: '8px 10px', borderLeft: `3px solid ${e.col}` }}>
                      <div style={{ fontSize: 10.5, color: c.dim }}>{e.t}</div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: p == null ? '#555' : c.text }}>
                        {p == null ? '—' : `${p} min`}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={{ maxHeight: '40vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {entregados.map(e => (
                  <div key={e.id} style={{ background: '#1a1a1a', borderRadius: 8, padding: '8px 10px' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 12 }}>{e.numero_orden}</span>
                      <span style={{ fontSize: 12, color: c.dim }}>{e.cliente_nombre}</span>
                      <span style={{ marginLeft: 'auto', fontSize: 11.5, fontWeight: 800,
                                     color: (e.total_min ?? 0) >= 45 ? c.red : (e.total_min ?? 0) >= 30 ? c.yellow : c.green }}>
                        {e.total_min != null ? `${e.total_min} min` : '—'}
                      </span>
                      <span style={{ fontSize: 10.5, color: c.dim }}>entregado {hora(e.entregado_at)}</span>
                      {/* Se marcó entregado por error (16-nov-2026): vuelve a En ruta
                          con su motorista; se le borra el viaje del bono. */}
                      {onRegresar && (
                        <button disabled={ocupado === e.id} onClick={() => onRegresar(e)}
                          style={{ ...btn('#242424'), color: '#ccc', fontSize: 11, padding: '4px 8px', border: '1px solid #3a3a3a' }}>
                          {ocupado === e.id ? '…' : '◀ Regresar a En ruta'}
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 5 }}>
                      {ETAPAS.map(et => {
                        const v = e.etapas?.[et.k];
                        if (v == null) return null;
                        return (
                          <span key={et.k} style={{ fontSize: 11, color: c.dim }}>
                            <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%',
                                           background: et.col, marginRight: 4 }} />
                            {et.t} <b style={{ color: c.text }}>{v}m</b>
                          </span>
                        );
                      })}
                      {!e.etapas && (
                        <span style={{ fontSize: 11, color: '#555' }}>sin desglose (pedido anterior al registro)</span>
                      )}
                      {e.motorista_nombre && (
                        <span style={{ fontSize: 11, color: c.green, marginLeft: 'auto' }}>🛵 {e.motorista_nombre}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function TabPedidos({ show = () => {} }) {
  const esCompu = useEsCompu();
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');
  const [sesion, setSesion] = useState(null);
  const [pin, setPin] = useState('');
  const [pedidos, setPedidos] = useState([]);
  // Pedidos con tarjeta que el cliente nunca terminó de pagar. No son tareas de
  // Karina —el cliente puede retomarlos solo, y si no se cancelan a las 3 h—,
  // pero tiene que poder encontrarlos si alguien llama preguntando.
  const [sinPagar, setSinPagar] = useState([]);
  const [entregados, setEntregados] = useState([]);
  // La franja de entregados arranca plegada: es para revisar, no para operar.
  const [entregadosAbierto, setEntregadosAbierto] = useState(
    () => localStorage.getItem('torre_entregados_abierto') === '1');
  const [historial, setHistorial] = useState([]);
  const [verHistorial, setVerHistorial] = useState(false);
  const [drivers, setDrivers] = useState([]);
  const [todosDrivers, setTodosDrivers] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [asignSel, setAsignSel] = useState({});
  const [sucSel, setSucSel] = useState({});
  const [reasignando, setReasignando] = useState(null);
  const [cancelando, setCancelando] = useState(null);   // pedido cuyo motorista se está cambiando
  // Traslado de sucursal estando el pedido YA en cocina (pedido de Cesar
  // 16-sep-2026). No confundir con `sucSel`, que es el ruteo inicial.
  // Cancelar es de dos pasos cuando el pedido ya entró a cocina: primero
  // el motivo, después "¿ya se había preparado?". Acá se guarda el motivo
  // mientras se contesta la segunda.
  const [cancelaMotivo, setCancelaMotivo] = useState({});
  const [trasladando, setTrasladando] = useState(null);
  const [trasSel, setTrasSel] = useState({});
  const [trasMotivo, setTrasMotivo] = useState({});
  const [cargando, setCargando] = useState(false);
  const [ultima, setUltima] = useState(null);
  const [err, setErr] = useState('');
  const [ocupado, setOcupado] = useState(null);
  const [colMovil, setColMovil] = useState('recibida');
  const [mOpen, setMOpen] = useState(false);
  const [mForm, setMForm] = useState({ driver: '', sucursal: '', desc: '', dist: '', fuera: false });
  // "En cocina" es solo consulta: arranca plegada para dar aire a las columnas
  // donde sí hay que actuar. La preferencia se recuerda.
  const [cocinaAbierta, setCocinaAbierta] = useState(() => localStorage.getItem('torre_cocina_abierta') === '1');
  const pollRef = useRef(null);

  const toggleCocina = () => setCocinaAbierta(v => {
    localStorage.setItem('torre_cocina_abierta', v ? '0' : '1');
    return !v;
  });

  const cargar = useCallback(async (tk) => {
    const t = tk || token;
    if (!t) return;
    setCargando(true);
    try {
      const [{ data, error }, dr, ent, sp] = await Promise.all([
        db.rpc('torre_listar_pedidos', { p_token: t }),
        db.rpc('drivers_en_linea'),
        db.rpc('torre_entregados_hoy', { p_token: t }),
        db.rpc('torre_pedidos_sin_pagar', { p_token: t }),
      ]);
      if (error) throw error;
      setPedidos(data || []);
      setSinPagar(sp?.data || []);
      setDrivers(dr?.data || []);
      setEntregados(ent?.data || []);
      setUltima(new Date());
      setErr('');
    } catch (e) {
      if (String(e.message || '').includes('Sesión')) { localStorage.removeItem(TOKEN_KEY); setToken(''); setSesion(null); }
      setErr(e.message || 'No se pudo cargar');
    } finally { setCargando(false); }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    cargar(token);
    pollRef.current = setInterval(() => cargar(token), 20000);
    return () => clearInterval(pollRef.current);
  }, [token, cargar]);

  useEffect(() => {
    if (!token) return;
    db.rpc('drivers_disponibles').then(({ data }) => setTodosDrivers(data || []));
    db.from('sucursales').select('id,store_code,nombre').eq('tiene_delivery', true).eq('activa', true)
      .then(({ data }) => setSucursales(data || []));
  }, [token]);

  const abrirHistorial = async () => {
    const { data } = await db.rpc('torre_pendientes_liquidar', { p_token: token });
    setHistorial(data || []);
    setVerHistorial(true);
  };

  const entrar = async () => {
    setErr('');
    try {
      const { data, error } = await db.rpc('staff_login', { p_pin: pin });
      if (error) throw error;
      localStorage.setItem(TOKEN_KEY, data.token);
      setSesion({ nombre: data.nombre, rol: data.rol });
      setToken(data.token); setPin('');
    } catch (e) { setErr(e.message || 'PIN incorrecto'); }
  };
  const salir = () => { localStorage.removeItem(TOKEN_KEY); setToken(''); setSesion(null); setPedidos([]); };

  // Lo que elige la central MANDA sobre lo que sugirió el sistema. Antes iba
  // último y por eso cambiar la sucursal a mano no tenía ningún efecto.
  const sucursalDe = (p) => sucSel[p.id]
    || p.sucursal_id
    || (p.ruteo_sugerido?.en_cobertura ? p.ruteo_sugerido.sucursal_id : null)
    || null;

  // La que propuso el sistema, para mostrarla marcada y poder avisar si se cambió
  const sucursalSugerida = (p) => p.sucursal_id
    || (p.ruteo_sugerido?.en_cobertura ? p.ruteo_sugerido.sucursal_id : null) || null;

  const confirmar = async (p) => {
    const suc = sucursalDe(p);
    if (!suc) { show('⚠️ Elegí de qué sucursal sale el pedido'); return; }
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_confirmar_pago', {
        p_token: token, p_delivery_id: p.id, p_sucursal_id: suc, p_metodo: p.metodo_pago || 'efectivo',
      });
      if (error) throw error;
      show(data?.programado
        ? `🗓️ Confirmado — pasa solo a cocina a las ${horaSV(data.libera_at)}`
        : '✅ Pago confirmado — va a cocina');
      await cargar(token);
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  // Mientras la app de los motoristas no esté al día, la central mueve el
  // pedido a mano para que el cliente vea en su seguimiento que ya salió.
  const MOTIVOS_CANCELA = [
    'Pedido duplicado',
    'El cliente no pagó',
    'El cliente se arrepintió',
    'No llegamos a esa dirección',
    'Producto agotado',
    // Separado a propósito: un pedido colgado no es una venta perdida, es una
    // que nadie cerró. Mezclarlo con los otros motivos ensucia las métricas.
    MOTIVO_COLGADO,
    'Otro',
  ];

  // Sacar del tablero lo que no va a suceder. Queda documentado con motivo
  // y autor: si ya había entrado a cocina, es comida perdida y hay que saberlo.
  // `yaPreparado` decide qué pasa con el inventario:
  //   false → lo que se descontó se devuelve
  //   true  → la comida ya no existe; queda como merma de esa sucursal
  //   null  → solo vale si el pedido nunca entró a cocina
  // El servidor no deja cancelar sin respuesta cuando ya había comanda:
  // ese hueco silencioso es el que nos costó las bolitas de Cafetalón.
  const cancelar = async (p, motivo, yaPreparado = null) => {
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_cancelar_pedido', {
        p_token: token, p_delivery_id: p.id, p_motivo: motivo,
        p_detalle: null, p_ya_preparado: yaPreparado });
      if (error) throw error;
      show(`🚫 ${p.numero_orden} cancelado${data?.inventario ? ` — ${data.inventario}` : ''}`);
      setCancelando(null);
      setCancelaMotivo(m => ({ ...m, [p.id]: undefined }));
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  // Mover un pedido que ya entró a cocina a otra sucursal.
  //   · baja la comanda de la cocina vieja y la levanta en la nueva
  //   · anula la cuenta vieja (queda el rastro) y mueve el cobro
  //   · NO toca el inventario de origen: le deja la pregunta "¿ya lo habían
  //     preparado?" a esa tienda, que es la única que sabe. Hasta que
  //     contesten, el insumo sigue descontado allá.
  const trasladar = async (p) => {
    const destino = trasSel[p.id];
    if (!destino) return;
    // 8-dic-2026: motivo obligatorio (para saber si el traslado fue por la tienda o por la torre)
    if (!(trasMotivo[p.id] || '').trim()) { show('⚠️ Escribí el motivo del traslado'); return; }
    const nombreDestino = sucursales.find(s => s.id === destino)?.nombre || 'la otra sucursal';
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_mover_sucursal', {
        p_token: token, p_delivery_id: p.id,
        p_sucursal_destino: destino,
        p_motivo: (trasMotivo[p.id] || '').trim() || null });
      if (error) throw error;
      show(`🏪 ${p.numero_orden} movido a ${data?.a || nombreDestino} — se le preguntó a ${data?.de || 'la sucursal'} si ya lo había preparado`);
      setTrasladando(null);
      setTrasSel(t => ({ ...t, [p.id]: '' }));
      setTrasMotivo(t => ({ ...t, [p.id]: '' }));
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo mover')); }
    finally { setOcupado(null); }
  };

  // Atajo para mover el pedido de columna en cualquier dirección. Los botones
  // propios de cada etapa (confirmar pago, asignar, entregado) siguen siendo el
  // camino normal; esto es para corregir cuando la realidad y el sistema se
  // desfasan.
  const moverEtapa = async (p, direccion) => {
    const destino = direccion === 'adelante' ? ETAPA_SIGUIENTE[p.estado] : ETAPA_ANTERIOR[p.estado];
    const aviso = direccion === 'atras'
      ? (p.estado === 'entregada'
          ? `¿Devolver ${p.numero_orden} a "${NOMBRE_COL[destino]}"?\n\nSe le borra el viaje que le sumaba al bono del motorista.`
          : p.estado === 'en_camino'
            ? `¿Devolver ${p.numero_orden} a "${NOMBRE_COL[destino]}"?\n\nSe le quita el motorista para que puedas reasignarlo.`
            : `¿Devolver ${p.numero_orden} a "${NOMBRE_COL[destino]}"?`)
      : null;
    if (aviso && !window.confirm(aviso)) return;

    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_mover_etapa', {
        p_token: token, p_delivery_id: p.id, p_direccion: direccion });
      if (error) throw error;
      const extra = data?.solto_motorista ? ' · motorista liberado'
                  : data?.borro_viaje ? ' · viaje del bono eliminado' : '';
      show(`↔ ${p.numero_orden} → ${NOMBRE_COL[destino] || destino}${extra}`);
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo mover')); }
    finally { setOcupado(null); }
  };

  // Cambiar cómo pagó el cliente (16-nov-2026). Transferencia / link = ya pagó:
  // el motorista y la caja lo ven como «no cobrar» y la caja abre el cobro con
  // ese método. Solo mientras la caja no lo haya cobrado (el servidor lo valida).
  const cambiarPago = async (p, metodo) => {
    const nom = NOMBRE_PAGO[metodo] || metodo;
    const pagado = metodo === 'transferencia' || metodo === 'link_pago';
    if (!window.confirm(`¿${p.numero_orden} se pagó con ${nom.toLowerCase()}?` +
        (pagado ? '\n\nEl motorista y la caja lo van a ver como YA PAGADO (no cobrar).' : ''))) return false;
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_cambiar_pago', { p_token: token, p_delivery_id: p.id, p_metodo: metodo });
      if (error) throw error;
      show(`💳 ${p.numero_orden}: ${data?.nombre || nom}${data?.salio_de_sin_pagar ? ' — pasó a «Por cobrar», confirmalo para mandarlo a cocina' : ''}`);
      await cargar();
      return true;
    } catch (e) { show('❌ ' + (e.message || 'No se pudo cambiar el pago')); return false; }
    finally { setOcupado(null); }
  };

  // Pedidos programados (17-nov-2026): para una hora más tarde. No van a
  // «Por cobrar» sino a su franja; pasan solos a cocina a la hora calculada.
  const programar = async (p, iso) => {
    setOcupado(p.id);
    try {
      const { error } = await db.rpc('torre_programar', { p_token: token, p_delivery_id: p.id, p_para: iso });
      if (error) throw error;
      show(iso ? `🗓️ ${p.numero_orden} programado para las ${horaSV(iso)}` : `${p.numero_orden} ya no está programado`);
      await cargar();
      return true;
    } catch (e) { show('❌ ' + (e.message || 'No se pudo programar')); return false; }
    finally { setOcupado(null); }
  };
  const programadoACocina = async (p) => {
    if (!window.confirm(p.tipo === 'para_llevar'
      ? `¿${p.cliente_nombre || 'El cliente'} ya llegó?\n\nSe manda ${p.numero_orden} a cocina ahora (iba a pasar a las ${horaSV(p.programado_para)}).`
      : `¿Mandar ${p.numero_orden} a cocina ya?\n\nEstaba programado para las ${horaSV(p.programado_para)}.`)) return;
    setOcupado(p.id);
    try {
      const { error } = await db.rpc('torre_programado_a_cocina', { p_token: token, p_delivery_id: p.id });
      if (error) throw error;
      show(`🍳 ${p.numero_orden} va a cocina`);
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  const marcarEnCamino = async (p) => {
    setOcupado(p.id);
    try {
      const { error } = await db.rpc('torre_marcar_en_camino', { p_token: token, p_delivery_id: p.id });
      if (error) throw error;
      show(`🛵 ${p.numero_orden} va en camino`);
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  const marcarEntregado = async (p) => {
    setOcupado(p.id);
    try {
      const { error } = await db.rpc('torre_marcar_entregado', {
        p_token: token, p_delivery_id: p.id, p_metodo_cobrado: null });
      if (error) throw error;
      show(`✅ ${p.numero_orden} entregado`);
      await cargar();
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  const asignar = async (p, forzado) => {
    const mid = forzado || asignSel[p.id] || p.motorista_sugerido?.motorista_id;
    if (!mid) { show('⚠️ Elegí un motorista'); return; }
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_asignar_motorista', {
        p_token: token, p_delivery_id: p.id, p_motorista_id: mid });
      if (error) throw error;
      // El servidor dice si fue un cambio, para que quede claro qué pasó
      const dsel = drivers.find(x => x.id === mid);
      const sinSenal = dsel && dsel.sin_senal_min >= 10;
      show((data?.reasignado
        ? `🔄 ${p.numero_orden}: pasó de ${data.anterior} a ${data.motorista}`
        : `🛵 ${data?.motorista || 'Motorista'} asignado`)
        + (sinSenal ? ` · 📵 está sin señal: lo verá cuando se reconecte` : ''));
      setAsignSel(s => ({ ...s, [p.id]: '' }));
      await cargar(token);
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  // Para llevar: el cliente retira en el local. Sin motorista ni envío; se cierra
  // solo cuando la caja cobra la cuenta (pasa a históricos).
  const marcarParaLlevar = async (p) => {
    setOcupado(p.id);
    try {
      const { data, error } = await db.rpc('torre_marcar_para_llevar', { p_token: token, p_delivery_id: p.id });
      if (error) throw error;
      show(`🥡 ${data?.numero_orden || p.numero_orden}: para retirar en local`);
      await cargar(token);
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
    finally { setOcupado(null); }
  };

  const asignarMandado = async () => {
    if (!mForm.driver || !mForm.sucursal || !mForm.desc.trim()) { show('⚠️ Completá motorista, sucursal y descripción'); return; }
    try {
      const { data, error } = await db.rpc('torre_asignar_mandado', {
        p_token: token, p_empleado_id: mForm.driver, p_sucursal_id: mForm.sucursal,
        p_descripcion: mForm.desc.trim(), p_distancia_km: Number(mForm.dist) || 0, p_fuera_horario: mForm.fuera,
      });
      if (error) throw error;
      show(`📦 Mandado asignado a ${data.motorista} · ${fmt(data.tarifa)}`);
      setMForm({ driver: '', sucursal: '', desc: '', dist: '', fuera: false }); setMOpen(false);
    } catch (e) { show('❌ ' + (e.message || 'No se pudo')); }
  };

  // Apunta al dominio público del delivery, NO al del ERP donde corre la torre:
  // este link se lo mandamos al cliente por WhatsApp.
  const trackUrl = (p) => `${URL_DELIVERY}/track?t=${p.tracking_token}`;
  const waLink = (tel, p) => {
    const num = String(tel || '').replace(/\D/g, '');
    const base = `Hola! Soy de Freakie Dogs 🌭 Sobre tu pedido ${p.numero_orden} por ${fmt(p.total)}.`;
    // Un pedido pagado con tarjeta en el menú web llega acá ya cobrado. Sin
    // este corte le pediríamos el pago de nuevo a quien ya pagó.
    const msg = (p.estado === 'recibida' && !p.pagado_online)
      ? `${base} ¿Cómo querés pagar (efectivo/transferencia)?`
      : `${base} Seguí tu pedido en vivo acá: ${trackUrl(p)}`;
    return `https://wa.me/503${num}?text=${encodeURIComponent(msg)}`;
  };

  // ── Ingreso por PIN ──
  if (!token) {
    return (
      <div style={{ maxWidth: 320, margin: '30px auto', textAlign: 'center' }}>
        <div style={{ fontSize: 42, marginBottom: 8 }}>🔒</div>
        <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 4 }}>Torre de pedidos</div>
        <div style={{ fontSize: 13, color: c.dim, marginBottom: 18 }}>Ingresá tu PIN para operar.</div>
        <input type="password" inputMode="numeric" value={pin} autoFocus placeholder="PIN"
          onChange={e => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && entrar()}
          style={{ background: c.input, border: '1px solid #333', borderRadius: 10, padding: '12px 14px',
                   color: c.text, fontSize: 18, textAlign: 'center', width: '100%', letterSpacing: 4 }} />
        <button onClick={entrar} disabled={pin.length < 3}
          style={{ marginTop: 12, width: '100%', padding: 13, borderRadius: 10, border: 'none',
                   background: c.red, color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer' }}>Entrar</button>
        {err && <div style={{ color: c.red, fontSize: 13, marginTop: 10 }}>{err}</div>}
      </div>
    );
  }

  // Las 4 columnas son la lista de tareas de Karina, no un inventario de
  // pedidos. Un retiro en local YA PAGADO no le pide nada: la tienda lo cocina
  // y lo entrega en el mostrador. Aparecía en "Por asignar" —donde ella busca a
  // quién mandarle un motorista— y era ruido puro. Se va a la franja de abajo,
  // donde además no dispara las alarmas de atraso: que un cliente tarde 40
  // minutos en pasar a retirar no es un problema que ella tenga que resolver.
  // El retiro IMPAGO sí se queda: ese hay que cobrarlo.
  const esRetiroPagado = (p) => p.tipo === 'para_llevar' && p.pagado_online;
  const esProgramado = (p) => !!p.programado_para && ['recibida', 'programado'].includes(p.estado);
  const porEstado = (k) => k === 'espera'
    ? pedidos.filter(p => p.espera_motorista && !esRetiroPagado(p) && !esProgramado(p))
    : pedidos.filter(p => p.estado === k && !(k === 'preparando' && p.espera_motorista) && !esRetiroPagado(p) && !esProgramado(p));
  const programados = pedidos.filter(esProgramado).sort((a, b) => new Date(a.programado_para) - new Date(b.programado_para));
  const retirosPagados = pedidos.filter(esRetiroPagado);
  const totalCol = (k) => porEstado(k).reduce((s, p) => s + Number(p.total || 0), 0);
  const accesorios = { ocupado, confirmar, asignar, sucursalDe, sucursalSugerida, sucSel, setSucSel,
                       reasignando, setReasignando, cancelando, setCancelando, cancelar, MOTIVOS_CANCELA,
                       asignSel, setAsignSel, drivers, sucursales, waLink, trackUrl, show,
                   marcarEnCamino, marcarEntregado, marcarParaLlevar, moverEtapa, cambiarPago, programar,
                   // Traslado de sucursal: el estado vive en TabPedidos pero el boton
                   // se pinta dentro de <Tarjeta>, asi que tiene que viajar por props.
                   trasladando, setTrasladando, trasSel, setTrasSel,
                   trasMotivo, setTrasMotivo, trasladar,
                   cancelaMotivo, setCancelaMotivo };

  return (
    <div>
      {/* Encabezado */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ flex: 1, minWidth: 170 }}>
          <div style={{ fontSize: 15, fontWeight: 800 }}>Pedidos a domicilio</div>
          <div style={{ fontSize: 11.5, color: c.dim, marginTop: 2 }}>
            {sesion?.nombre ? `${sesion.nombre} · ` : ''}{pedidos.length} activos · 🛵 {drivers.length} en línea
            {drivers.length > 0 && (() => {
              const libres = drivers.filter(d => !d.pedidos).length;
              return libres === drivers.length ? ' (todos libres)'
                   : libres === 0 ? ' (todos con pedido)'
                   : ` (${libres} libre${libres === 1 ? '' : 's'})`;
            })()}
            {ultima && ` · ${ultima.toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })}`}
          </div>
        </div>
        <button onClick={() => setMOpen(o => !o)} style={btn('#f97316')}>📦 Mandado</button>
        <button onClick={() => verHistorial ? setVerHistorial(false) : abrirHistorial()} style={btn('#333')}>
          {verHistorial ? '← Tablero' : '🧾 Historial'}
        </button>
        <button onClick={() => cargar(token)} style={btn('#333')} title="Actualizar">{cargando ? '…' : '↻'}</button>
        <a href="/manual-torre.html" target="_blank" rel="noopener" style={{ ...btn('#333'), textDecoration: 'none', display: 'inline-block' }}>📘 Manual</a>
        <button onClick={salir} style={btn('#333')}>Salir</button>
      </div>

      {err && <div style={{ color: c.red, fontSize: 13, marginBottom: 10 }}>{err}</div>}

      {/* Mandado suelto */}
      {mOpen && (
        <div style={{ background: c.card, border: `1px solid ${c.border}`, borderRadius: 12, padding: 14,
                      marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: c.dim }}>Encargo suelto para un motorista (suma a su bono).</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={mForm.driver} onChange={e => setMForm(f => ({ ...f, driver: e.target.value }))} style={sel}>
              <option value="">— motorista —</option>
              {todosDrivers.map(d => <option key={d.id} value={d.id}>{d.nombre}</option>)}
            </select>
            <select value={mForm.sucursal} onChange={e => setMForm(f => ({ ...f, sucursal: e.target.value }))} style={sel}>
              <option value="">— sucursal —</option>
              {sucursales.map(s => <option key={s.id} value={s.id}>{s.store_code} · {s.nombre}</option>)}
            </select>
          </div>
          <input value={mForm.desc} onChange={e => setMForm(f => ({ ...f, desc: e.target.value }))}
                 placeholder="¿Qué tiene que hacer?" style={{ ...sel, width: '100%' }} />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <input value={mForm.dist} onChange={e => setMForm(f => ({ ...f, dist: e.target.value.replace(/[^\d.]/g, '') }))}
                   placeholder="km" style={{ ...sel, width: 90, flex: 'none' }} inputMode="decimal" />
            <label style={{ fontSize: 12, color: c.dim, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={mForm.fuera} onChange={e => setMForm(f => ({ ...f, fuera: e.target.checked }))} />
              De noche
            </label>
            <button onClick={asignarMandado} style={{ ...btn('#f97316'), marginLeft: 'auto' }}>Asignar</button>
          </div>
        </div>
      )}

      {!verHistorial && programados.length > 0 && (
        <FranjaProgramados lista={programados} ocupado={ocupado} confirmar={confirmar} programar={programar}
                           aCocina={programadoACocina} sucursalDe={sucursalDe}
                           sucursales={sucursales} sucSel={sucSel} setSucSel={setSucSel} />
      )}

      {verHistorial ? (
        <Historial historial={historial} />
      ) : esCompu ? (
        /* ── Computadora: 4 columnas ── */
        <div style={{ display: 'grid', alignItems: 'start', gap: 12,
                      gridTemplateColumns: cocinaAbierta ? 'repeat(5, minmax(0,1fr))' : '1fr 52px 52px 1fr 1fr' }}>
          {COLS.map(col => {
            const lista = porEstado(col.k);
            // «Espera motorista» y «En cocina» son de consulta: se pliegan juntas
            const esCocina = col.k === 'preparando' || col.k === 'espera';
            const plegada = esCocina && !cocinaAbierta;

            // Columna de cocina plegada: barra angosta que solo muestra cuántos hay
            if (plegada) {
              return (
                <button key={col.k} onClick={toggleCocina} title={`${col.t} — ${lista.length} pedido(s). Clic para abrir`}
                  style={{ background: c.panel, border: `1px solid ${c.border}`, borderTop: `2px solid ${col.col}`,
                           borderRadius: 12, padding: '12px 4px', cursor: 'pointer', minHeight: 190,
                           display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 16 }}>{col.ic}</span>
                  <span style={{ fontSize: 15, fontWeight: 800, color: lista.length ? col.col : '#555' }}>{lista.length}</span>
                  <span style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 11,
                                 fontWeight: 700, color: c.dim, letterSpacing: '.04em' }}>{col.t}</span>
                  <span style={{ marginTop: 'auto', fontSize: 13, color: c.dim }}>›</span>
                </button>
              );
            }

            return (
              <div key={col.k} style={{ background: c.panel, border: `1px solid ${c.border}`, borderRadius: 12, overflow: 'hidden' }}>
                <div style={{ padding: '10px 12px', borderBottom: `2px solid ${col.col}`, background: '#181818' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 14 }}>{col.ic}</span>
                    <span style={{ fontSize: 13, fontWeight: 800 }}>{col.t}</span>
                    <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 800, color: col.col }}>{lista.length}</span>
                    {esCocina && (
                      <button onClick={toggleCocina} title="Plegar esta columna"
                        style={{ background: 'none', border: 'none', color: c.dim, cursor: 'pointer',
                                 fontSize: 14, padding: '0 2px', lineHeight: 1 }}>‹</button>
                    )}
                  </div>
                  <div style={{ fontSize: 10.5, color: c.dim, marginTop: 3 }}>
                    {lista.length > 0 ? fmt(totalCol(col.k)) : col.ayuda}
                  </div>
                </div>
                <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 8,
                              maxHeight: '68vh', overflowY: 'auto' }}>
                  {lista.length === 0
                    ? <div style={{ color: '#555', fontSize: 12, textAlign: 'center', padding: '18px 6px' }}>—</div>
                    : lista.map(p => <Tarjeta key={p.id} p={p} col={col} compacta {...accesorios} />)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* ── Teléfono: pestañas ── */
        <div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 12, overflowX: 'auto', paddingBottom: 2 }}>
            {COLS.map(col => {
              const n = porEstado(col.k).length;
              return (
                <button key={col.k} onClick={() => setColMovil(col.k)}
                  style={{ padding: '8px 11px', borderRadius: 9, border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
                           fontSize: 12, fontWeight: 700,
                           background: colMovil === col.k ? col.col : '#222',
                           color: colMovil === col.k ? '#111' : c.dim }}>
                  {col.ic} {col.t}{n > 0 ? ` (${n})` : ''}
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {porEstado(colMovil).length === 0
              ? <div style={{ color: c.dim, textAlign: 'center', padding: 30 }}>
                  Nada en “{COLS.find(x => x.k === colMovil)?.t}”.
                </div>
              : porEstado(colMovil).map(p => (
                  <Tarjeta key={p.id} p={p} col={COLS.find(x => x.k === colMovil)} {...accesorios} />
                ))}
          </div>
        </div>
      )}

      {/* Viajes con su orden de entrega automático (7-nov-2026) */}
      <MotoristasSenal token={token} />
      <MotoristasEsperando token={token} onCambio={() => cargar(token)} />
      <RutasEnCurso token={token} show={show} />

      {/* Mapa para asignar viendo dónde está cada cosa. Carga Leaflet solo
          cuando Karina lo abre, para no pesar el tablero. */}
      <Suspense fallback={null}>
        <MapaAsignacion
          onAsignar={(p, motoristaId) => asignar(p, motoristaId)}
          ocupado={ocupado}
          recargarPadre={() => cargar(token)}
        />
      </Suspense>

      {sinPagar.length > 0 && (
        <div style={{ marginTop: 14, background: c.card, border: `1px solid ${c.border}`,
                      borderRadius: 12, padding: '11px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 14 }}>💳</span>
            <span style={{ fontWeight: 800, fontSize: 13.5 }}>Sin pagar</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: c.yellow }}>{sinPagar.length}</span>
            <span style={{ fontSize: 11.5, color: c.dim }}>
              · el cliente no terminó el pago con tarjeta · no están en cocina
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {sinPagar.map(p => (
              <div key={p.id} style={{ ...tarjeta, padding: '8px 10px', minWidth: 210 }}>
                <div style={{ fontSize: 12, fontWeight: 800 }}>
                  {p.numero_orden} <span style={{ color: c.dim, fontWeight: 600 }}>· {fmt(p.total)}</span>
                </div>
                <div style={{ fontSize: 11.5, color: c.dim, marginTop: 2 }}>
                  {p.cliente_nombre} · {p.cliente_telefono}
                </div>
                {p.ultimo_error && (
                  <div style={{ fontSize: 11, color: c.yellow, marginTop: 3 }}>
                    ⚠️ {String(p.ultimo_error).slice(0, 70)}
                  </div>
                )}
                <a href={`${URL_DELIVERY}/track?t=${p.tracking_token}`} target="_blank" rel="noopener"
                   style={{ ...btn('#333'), display: 'block', textAlign: 'center', marginTop: 7,
                            fontSize: 11.5, textDecoration: 'none' }}>
                  🔗 Link para que lo pague
                </a>
                {/* La tarjeta no pasó y el cliente pagó por otro lado: se marca
                    pagado y pasa a «Por cobrar» para confirmarlo y mandarlo a cocina. */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
                  <button disabled={ocupado === p.id} onClick={() => cambiarPago(p, 'transferencia')}
                    style={{ ...btn('#0b2340', '#bfdbfe'), border: '1px solid #3b82f6', fontSize: 11, padding: 6 }}>
                    🏦 Pagó por transferencia
                  </button>
                  <button disabled={ocupado === p.id} onClick={() => cambiarPago(p, 'link_pago')}
                    style={{ ...btn('#222'), border: '1px solid #444', fontSize: 11, padding: 6 }}>
                    🔗 Pagó con link
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Retiros en local ya pagados: informativos, no son tareas de Karina.
          Se muestran para que sepa qué hay esperando en cada tienda, pero fuera
          de las columnas y sin relojes de atraso. */}
      {retirosPagados.length > 0 && (
        <div style={{ marginTop: 14, background: c.card, border: `1px solid ${c.border}`,
                      borderRadius: 12, padding: '11px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 14 }}>🥡</span>
            <span style={{ fontWeight: 800, fontSize: 13.5 }}>Retiros en local · pagados</span>
            <span style={{ fontSize: 13, fontWeight: 800, color: c.green }}>{retirosPagados.length}</span>
            <span style={{ fontSize: 11.5, color: c.dim }}>· los entrega la tienda, no hay nada que asignar</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {retirosPagados.map(p => (
              <div key={p.id} style={{ ...tarjeta, padding: '8px 10px', minWidth: 190 }}>
                <div style={{ fontSize: 12, fontWeight: 800 }}>
                  {p.numero_orden}
                  <span style={{ color: c.green, fontWeight: 700 }}> · {ETAPA_RETIRO[p.estado] || p.estado}</span>
                </div>
                <div style={{ fontSize: 11.5, color: c.dim, marginTop: 2 }}>
                  {p.cliente_nombre} · {fmt(p.total)} · 🏪 {p.sucursal_nombre || p.store_code || '—'}
                </div>
                {/* Alguien tiene que cerrar el pedido cuando el cliente pasa a
                    recogerlo. Al cobrado en caja lo cierra el propio cobro; a
                    este ya lo cobramos nosotros en línea, así que sin este
                    botón se quedaría abierto para siempre. */}
                <button disabled={ocupado === p.id} onClick={() => marcarEntregado(p)}
                        style={{ ...btn(c.green, '#04210f'), width: '100%', marginTop: 7, fontSize: 11.5 }}>
                  {ocupado === p.id ? '…' : '✅ Ya lo retiró'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <FranjaEntregados
        entregados={entregados}
        ocupado={ocupado}
        onRegresar={(e) => moverEtapa({ ...e, estado: 'entregada' }, 'atras')}
        abierto={entregadosAbierto}
        onToggle={() => setEntregadosAbierto(v => {
          localStorage.setItem('torre_entregados_abierto', v ? '0' : '1');
          return !v;
        })}
      />
    </div>
  );
}

// ── Historial: entregados que faltan cobrar en caja ──
function Historial({ historial }) {
  return (
    <div>
      <div style={{ fontSize: 13, color: c.dim, marginBottom: 10 }}>
        Entregados en los últimos 2 días que todavía no se cobraron en caja.
      </div>
      {historial.length === 0
        ? <div style={{ color: c.dim, textAlign: 'center', padding: 30 }}>Nada pendiente de liquidar 👍</div>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {historial.map((h, i) => (
              <div key={i} style={{ ...tarjeta, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{h.numero_orden}</div>
                  <div style={{ fontSize: 12, color: c.dim, marginTop: 2 }}>
                    🛵 {h.motorista || '—'} · 🏪 {h.sucursal || '—'} · {h.metodo_pago}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 800, color: c.green }}>{fmt(h.total)}</div>
                  <div style={{ fontSize: 11, color: c.yellow }}>{h.cuenta_estado || 'sin cobrar'}</div>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  );
}

// ── Pedidos programados (17-nov-2026) ──
const horaSV = (t) => t ? new Date(t).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit', timeZone: 'America/El_Salvador' }) : '';
const diaSV = (t) => {
  const f = (x) => new Date(x).toLocaleDateString('es-SV', { timeZone: 'America/El_Salvador' });
  return f(t) === f(Date.now()) ? 'hoy' : f(t) === f(Date.now() + 86400000) ? 'mañana' : f(t);
};
const faltaTxt = (t) => {
  const m = Math.round((new Date(t) - Date.now()) / 60000);
  if (m <= 0) return 'ya';
  return m >= 60 ? `en ${Math.floor(m / 60)} h ${m % 60} min` : `en ${m} min`;
};
// Selector simple: día (hoy/mañana/pasado) + hora. Devuelve ISO.
function ElegirHora({ onListo, ocupado, inicial }) {
  const sv = new Date(Date.now() - 6 * 3600 * 1000);
  const ini = inicial ? new Date(new Date(inicial).getTime() - 6 * 3600 * 1000) : null;
  const [dia, setDia] = useState(() => ini ? Math.round((Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate()) - Date.UTC(sv.getUTCFullYear(), sv.getUTCMonth(), sv.getUTCDate())) / 86400000) : 0);
  const [hora, setHora] = useState(() => ini ? `${String(ini.getUTCHours()).padStart(2, '0')}:${String(ini.getUTCMinutes()).padStart(2, '0')}` : '');
  const iso = () => {
    if (!/^\d{2}:\d{2}$/.test(hora)) return null;
    const [h, m] = hora.split(':').map(Number);
    return new Date(Date.UTC(sv.getUTCFullYear(), sv.getUTCMonth(), sv.getUTCDate() + dia, h + 6, m)).toISOString();
  };
  return (
    <div style={{ marginTop: 6, background: '#181818', border: '1px solid #333', borderRadius: 8, padding: 8 }}>
      <div style={{ fontSize: 11, color: c.dim, marginBottom: 6 }}>¿Para qué hora lo quiere el cliente?</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {['Hoy', 'Mañana', 'Pasado'].map((t, i) => (
          <button key={t} onClick={() => setDia(i)}
            style={{ ...btn(dia === i ? '#4c3d8f' : '#222'), fontSize: 11.5, padding: '6px 9px', border: '1px solid #444' }}>{t}</button>
        ))}
        <input type="time" value={hora} onChange={e => setHora(e.target.value)} step={300}
               style={{ background: '#1e1e1e', border: '1px solid #444', color: c.text, borderRadius: 7, padding: '5px 7px', fontSize: 13 }} />
        <button disabled={ocupado || !iso()} onClick={() => onListo(iso())}
          style={{ ...btn('#7c3aed'), fontSize: 11.5, padding: '6px 10px', opacity: iso() ? 1 : .5 }}>Programar</button>
      </div>
    </div>
  );
}
// 7-dic-2026: si el GPS cae fuera de cobertura el programado llega sin sucursal
// y no había dónde elegirla → «Confirmar» no hacía nada. Ahora hay selector.
function FranjaProgramados({ lista, ocupado, confirmar, programar, aCocina, sucursalDe, sucursales = [], sucSel = {}, setSucSel }) {
  const [editando, setEditando] = useState(null);
  return (
    <div style={{ marginBottom: 14, background: c.panel, border: `1px solid ${c.border}`, borderTop: '2px solid #a78bfa', borderRadius: 12, padding: '10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 14 }}>🗓️</span>
        <span style={{ fontWeight: 800, fontSize: 13.5 }}>Programados</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: '#a78bfa' }}>{lista.length}</span>
        <span style={{ fontSize: 11.5, color: c.dim }}>· pasan solos a cocina a la hora justa · no cuentan como atrasados</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {lista.map(p => {
          const porConfirmar = p.estado === 'recibida';
          return (
            <div key={p.id} style={{ ...tarjeta, minWidth: 230, flex: '0 1 280px', borderLeft: '3px solid #a78bfa' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                <b style={{ fontSize: 12.5 }}>{p.numero_orden}</b>
                <span style={{ marginLeft: 'auto', fontSize: 11.5, fontWeight: 800, color: '#c4b5fd' }}>
                  para {diaSV(p.programado_para) === 'hoy' ? '' : diaSV(p.programado_para) + ' '}{horaSV(p.programado_para)}
                </span>
              </div>
              <div style={{ fontSize: 13.5, marginTop: 3 }}>{p.cliente_nombre || 'Cliente'}</div>
              <div style={{ fontSize: 11.5, color: c.dim }}>
                {fmt(p.total)} · {p.pagado_online ? 'pagado' : p.metodo_pago}{p.sucursal_nombre ? ` · ${p.sucursal_nombre}` : ''}{p.tipo === 'para_llevar' ? ' · retira en local' : ''}
              </div>
              {porConfirmar ? (
                <>
                  <div style={{ marginTop: 6, background: '#2a2208', border: '1px solid #6b5412', color: '#fde68a', borderRadius: 6, padding: '5px 7px', fontSize: 11.5 }}>
                    Falta confirmar el pedido{sucursalDe(p) ? '' : ' (y la sucursal)'} · queda guardado hasta la hora
                  </div>
                  {setSucSel && (
                    <select value={sucursalDe(p) || ''} onChange={e => setSucSel(s => ({ ...s, [p.id]: e.target.value }))}
                      style={{ width: '100%', marginTop: 6, background: '#1a1a1a', color: c.text, border: `1px solid ${sucursalDe(p) ? '#444' : '#b45309'}`, borderRadius: 6, padding: '6px', fontSize: 12 }}>
                      <option value="">— Elegí la sucursal —</option>
                      {sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                    </select>
                  )}
                  <button disabled={ocupado === p.id} onClick={() => confirmar(p)}
                    style={{ ...btn(c.green, '#04210f'), width: '100%', marginTop: 6, fontSize: 12 }}>
                    {ocupado === p.id ? '…' : '✅ Confirmar (queda programado)'}
                  </button>
                </>
              ) : (
                <div style={{ marginTop: 6, background: '#221b38', border: '1px solid #4c3d8f', color: '#ddd6fe', borderRadius: 6, padding: '5px 7px', fontSize: 11.5 }}>
                  {p.tipo === 'para_llevar' && <>🏃 El cliente pasa a las <b>{horaSV(p.programado_para)}</b><br /></>}
                  Pasa solo a cocina a las <b>{horaSV(p.programado_libera_at)}</b> · {faltaTxt(p.programado_libera_at)}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                {!porConfirmar && (
                  <button disabled={ocupado === p.id} onClick={() => aCocina(p)}
                    style={p.tipo === 'para_llevar'
                      ? { ...btn(c.green, '#04210f'), fontSize: 11.5, padding: '5px 10px' }
                      : { ...btn('#242424'), color: c.text, fontSize: 11, padding: '5px 8px', border: '1px solid #444' }}>
                    {p.tipo === 'para_llevar' ? '🏃 Ya llegó · a cocina' : '🍳 Mandar a cocina ya'}</button>
                )}
                <button onClick={() => setEditando(editando === p.id ? null : p.id)}
                  style={{ ...btn('#242424'), color: c.text, fontSize: 11, padding: '5px 8px', border: '1px solid #444' }}>🕒 Cambiar hora</button>
                <button disabled={ocupado === p.id} onClick={() => window.confirm(`¿Quitar la programación de ${p.numero_orden}?`) && programar(p, null)}
                  style={{ ...btn('#242424'), color: c.dim, fontSize: 11, padding: '5px 8px', border: '1px solid #444' }}>Quitar</button>
              </div>
              {editando === p.id && (
                <ElegirHora ocupado={ocupado === p.id} inicial={p.programado_para}
                            onListo={async (iso) => { if (await programar(p, iso)) setEditando(null); }} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Copiar para WhatsApp + Cambiar pago (16-nov-2026) ──
function PagoYCopiar({ p, ocupado, cambiarPago, show, programar }) {
  const [abierto, setAbierto] = useState(false);
  const [progAbierto, setProgAbierto] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const pagoWeb = p.pagado_online && !p.pago_confirmado_at;   // tarjeta n1co: no se toca
  const OPS = [['transferencia', '🏦 Transferencia'], ['link_pago', '🔗 Link de pago'],
               ['tarjeta', '💳 Tarjeta (POS)'], ['efectivo', '💵 Efectivo']];
  const mini = { ...btn('#242424'), color: c.text, fontSize: 11.5, padding: '6px 9px', border: '1px solid #3a3a3a' };
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={mini} onClick={async () => {
          const ok = await copiarTexto(textoWhatsApp(p));
          if (ok) { setCopiado(true); setTimeout(() => setCopiado(false), 2000); } else show('❌ No se pudo copiar');
        }}>{copiado ? '✓ Copiado' : '📋 Copiar para WhatsApp'}</button>
        {!pagoWeb && (
          <button style={mini} onClick={() => setAbierto(a => !a)}>💳 Cambiar pago {abierto ? '▴' : '▾'}</button>
        )}
        {programar && p.estado === 'recibida' && !p.programado_para && (
          <button style={mini} onClick={() => setProgAbierto(a => !a)}>🗓️ Programar {progAbierto ? '▴' : '▾'}</button>
        )}
      </div>
      {progAbierto && <ElegirHora ocupado={ocupado === p.id} onListo={async (iso) => { if (await programar(p, iso)) setProgAbierto(false); }} />}
      {abierto && !pagoWeb && (
        <div style={{ marginTop: 6, background: '#181818', border: '1px solid #333', borderRadius: 8, padding: 8 }}>
          <div style={{ fontSize: 11, color: c.dim, marginBottom: 6 }}>¿Cómo pagó el cliente? (solo antes de que la caja lo cobre)</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            {OPS.map(([k, t]) => (
              <button key={k} disabled={ocupado === p.id || p.metodo_pago === k}
                onClick={async () => { if (await cambiarPago(p, k)) setAbierto(false); }}
                style={{ ...btn(p.metodo_pago === k ? '#0b2340' : '#222'), fontSize: 11.5, padding: 7,
                         border: `1px solid ${p.metodo_pago === k ? '#3b82f6' : '#444'}`,
                         color: p.metodo_pago === k ? '#bfdbfe' : c.text, opacity: p.metodo_pago === k ? .9 : 1 }}>
                {t}{p.metodo_pago === k ? ' ✓' : ''}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Tarjeta de pedido ──
function Tarjeta({ p, col, compacta, ocupado, confirmar, asignar, sucursalDe, sucursalSugerida, sucSel, setSucSel,
                   reasignando, setReasignando, cancelando, setCancelando, cancelar, MOTIVOS_CANCELA,
                   asignSel, setAsignSel, drivers, sucursales, waLink, trackUrl, show,
                   marcarEnCamino, marcarEntregado, marcarParaLlevar, moverEtapa, cambiarPago, programar,
                   trasladando, setTrasladando, trasSel, setTrasSel,
                   trasMotivo, setTrasMotivo, trasladar,
                   cancelaMotivo, setCancelaMotivo }) {
  const paraLlevar = p.tipo === 'para_llevar';
  const ahora = useAhora();
  const reloj = useRelojes(p, ahora);
  const previas = resumenEtapas(p.etapas);
  const sugerida = sucursalSugerida(p);
  const cambiada = !!sucSel[p.id] && sucSel[p.id] !== sugerida;
  const nItems = Array.isArray(p.items) ? p.items.reduce((s, i) => s + (i.cantidad || 1), 0) : 0;
  const suc = p.sucursal_nombre || (p.ruteo_sugerido?.en_cobertura ? p.ruteo_sugerido.nombre : null);

  return (
    <div style={{ ...tarjeta, borderLeft: `3px solid ${col.col}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 }}>
        <span style={{ fontWeight: 800, fontSize: compacta ? 12.5 : 14 }}>{p.numero_orden}</span>
        {/* Reloj grande = tiempo en esta columna. Al lado, en gris y más chico,
            el total desde que entró el pedido. Lo que importa de un vistazo es
            dónde se está atorando, no cuánto lleva en total. */}
        <span style={{ fontSize: 11, fontWeight: 700, color: reloj.etapa.color, whiteSpace: 'nowrap' }}>
          {reloj.etapa.txt}
          <span style={{ fontWeight: 500, color: c.dim, fontSize: 10 }}> · total {reloj.total.txt}</span>
        </span>
      </div>
      {previas && (
        <div style={{ fontSize: 10, color: c.dim, marginTop: 2 }}>{previas}</div>
      )}
      {/* «Esperá y ahorrá» (16-nov-2026): el cliente aceptó esperar más con
          descuento. Va después de los normales, pero su promesa se cumple. */}
      {p.espera_ahorra && (() => {
        const minRest = p.espera_promesa_at ? Math.round((new Date(p.espera_promesa_at) - Date.now()) / 60000) : null;
        const tarde = minRest != null && minRest < 15;
        return (
          <div style={{ marginTop: 4, fontSize: 11, fontWeight: 800, borderRadius: 6, padding: '3px 7px', display: 'inline-block',
                        background: tarde ? '#2a1414' : '#0d2b18', color: tarde ? '#fca5a5' : '#86efac',
                        border: `1px solid ${tarde ? c.red : '#166534'}` }}>
            ⏳ Esperá y ahorrá{minRest != null && (minRest > 0 ? ` · prometido en ${minRest} min` : ' · ¡ya pasó la hora prometida!')}
          </div>
        );
      })()}

      {reloj.etapa.min >= CONGELADO_MIN && (
        <div style={{ marginTop: 6, background: '#2a1414', border: `1px solid ${c.red}`,
                      borderRadius: 7, padding: '7px 9px' }}>
          <div style={{ fontSize: 11, color: '#f2b8b8', lineHeight: 1.4 }}>
            ❄️ Lleva <b>{reloj.etapa.txt}</b> sin moverse. ¿Ya se resolvió y quedó abierto?
          </div>
          <button
            disabled={ocupado === p.id}
            onClick={() => {
              if (window.confirm(`¿Archivar ${p.numero_orden}?\n\nSe saca del tablero y queda registrado como pedido colgado. Usalo solo si ya se resolvió fuera del sistema.`)) {
                cancelar(p, MOTIVO_COLGADO);
              }
            }}
            style={{ ...btn('#3a1f1f'), color: '#f2b8b8', fontSize: 11, padding: '5px 9px',
                     marginTop: 6, width: '100%' }}>
            🗄️ Archivar pedido colgado
          </button>
        </div>
      )}
      {paraLlevar && (
        <div style={{ display: 'inline-block', marginTop: 5, fontSize: 11, fontWeight: 800,
                      color: '#111', background: c.yellow, borderRadius: 6, padding: '2px 8px' }}>
          🥡 Para retirar en local
        </div>
      )}
      <div style={{ fontSize: compacta ? 13 : 14.5, marginTop: 4 }}>{p.cliente_nombre || 'Cliente'}</div>
      <div style={{ fontSize: 11.5, color: c.dim, marginTop: 2, lineHeight: 1.4 }}>{p.cliente_direccion}</div>
      <div style={{ fontSize: 11.5, color: c.dim, marginTop: 4 }}>
        <b style={{ color: c.text }}>{fmt(p.total)}</b> · {p.metodo_pago} · {nItems} ít.{suc ? ` · 🏪 ${suc}` : ''}
      </div>
      {/* Cobrado online: no hay que pedirle plata al cliente ni al motorista.
          Va bien visible porque el riesgo es justo el contrario — cobrarle dos veces.
          Se mira `pagado_online`, NO `cobrado`: `cobrado` lo pone el trigger del
          POS cada vez que la caja cierra la cuenta, también en efectivo, y con
          eso el sello salía en pedidos que el motorista sí tiene que cobrar. */}
      {p.pagado_online && (p.pago_confirmado_at ? (
        <div style={{ display: 'inline-block', marginTop: 5, padding: '2px 7px', borderRadius: 5,
                      background: '#0b2340', border: '1px solid #3b82f6',
                      fontSize: 10.5, fontWeight: 800, color: '#bfdbfe', letterSpacing: .3 }}>
          {p.metodo_pago === 'link_pago' ? '🔗 PAGÓ CON LINK' : '🏦 PAGÓ POR TRANSFERENCIA'} · NO COBRAR
          <span style={{ fontWeight: 500, color: '#93c5fd' }}> · {p.pago_confirmado_por || 'torre'} {new Date(p.pago_confirmado_at).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit' })}</span>
        </div>
      ) : (
        <div style={{ display: 'inline-block', marginTop: 5, padding: '2px 7px', borderRadius: 5,
                      background: '#0d2b18', border: `1px solid ${c.green}`,
                      fontSize: 10.5, fontWeight: 800, color: c.green, letterSpacing: .3 }}>
          💳 PAGADO ONLINE · NO COBRAR
        </div>
      ))}
      {p.motorista_nombre && <div style={{ fontSize: 11.5, color: c.green, marginTop: 3 }}>🛵 {p.motorista_nombre}</div>}

      <PagoYCopiar p={p} ocupado={ocupado} cambiarPago={cambiarPago} show={show} programar={programar} />

      {/* Mover de columna en cualquier dirección. Va arriba de todo lo demás
          porque es lo que Karina busca cuando el tablero no refleja la calle. */}
      <div style={{ display: 'flex', gap: 6, marginTop: 9, alignItems: 'center' }}>
        {ETAPA_ANTERIOR[p.estado] && (
          <button
            disabled={ocupado === p.id}
            onClick={() => moverEtapa(p, 'atras')}
            title={`Devolver a ${NOMBRE_COL[ETAPA_ANTERIOR[p.estado]]}`}
            style={{ ...btn('#242424'), color: c.dim, fontSize: 11.5, padding: '6px 9px',
                     border: `1px solid #333` }}>
            ◀ {NOMBRE_COL[ETAPA_ANTERIOR[p.estado]]}
          </button>
        )}
        {ETAPA_SIGUIENTE[p.estado] && (
          <button
            disabled={ocupado === p.id}
            onClick={() => moverEtapa(p, 'adelante')}
            title={`Pasar a ${NOMBRE_COL[ETAPA_SIGUIENTE[p.estado]]}`}
            style={{ ...btn(col.col), fontSize: 11.5, padding: '6px 10px',
                     fontWeight: 800, marginLeft: 'auto' }}>
            {NOMBRE_COL[ETAPA_SIGUIENTE[p.estado]]} ▶
          </button>
        )}
      </div>

      <DetallePedido items={p.items} />

      {/* Nota general que escribió el cliente al hacer el pedido */}
      {p.notas_cliente && (
        <div style={{ marginTop: 6, background: '#2a2410', borderLeft: `2px solid ${c.yellow}`,
                      borderRadius: 6, padding: '6px 8px', fontSize: 11, color: '#f3e2b8', lineHeight: 1.4 }}>
          💬 {p.notas_cliente}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, marginTop: 9, flexWrap: 'wrap' }}>
        <a href={waLink(p.cliente_telefono, p)} target="_blank" rel="noopener" title="Escribirle al cliente"
           style={{ ...btn('#25D366'), textDecoration: 'none', fontSize: 11.5, padding: '6px 10px' }}>💬</a>
        {p.estado !== 'recibida' && (
          <button title="Copiar link de seguimiento"
            onClick={() => { navigator.clipboard?.writeText(trackUrl(p)); show('🔗 Link de seguimiento copiado'); }}
            style={{ ...btn('#333'), fontSize: 11.5, padding: '6px 10px' }}>🔗</button>
        )}
        {/* Ubicación para mandarle al motorista por WhatsApp cuando el GPS de
            la app le falla o quiere abrirla en su navegador de siempre.
            Disponible en las cuatro columnas, no solo cuando ya salió. */}
        {p.cliente_lat != null && p.cliente_lng != null && (
          <>
            <button title="Copiar link de Google Maps"
              onClick={() => copiar(`https://www.google.com/maps/search/?api=1&query=${p.cliente_lat},${p.cliente_lng}`,
                                    '📍 Link de Maps copiado', show)}
              style={{ ...btn('#2563eb'), fontSize: 11.5, padding: '6px 10px' }}>📍 Maps</button>
            <button title="Copiar link de Waze"
              onClick={() => copiar(`https://waze.com/ul?ll=${p.cliente_lat},${p.cliente_lng}&navigate=yes`,
                                    '🧭 Link de Waze copiado', show)}
              style={{ ...btn('#33ccff'), fontSize: 11.5, padding: '6px 10px', color: '#04212b' }}>🧭 Waze</button>
          </>
        )}
      </div>

      {/* Volvió de la calle: la central tiene que notarlo. Puede que el
          problema sea la dirección y no el motorista. */}
      {p.devolucion && (
        <div style={{
          background: '#2a1a12', border: `1px solid ${c.orange}`, borderRadius: 9,
          padding: '8px 10px', marginTop: 8, fontSize: 11.5, lineHeight: 1.45, color: '#fbbf24',
        }}>
          <b>↩️ Devuelto{p.devolucion.veces > 1 ? ` ${p.devolucion.veces} veces` : ''}</b>
          {' — '}{p.devolucion.motivo}
          <div style={{ color: '#a08a6a', marginTop: 2 }}>
            {p.devolucion.motorista} · {new Date(p.devolucion.momento)
              .toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      )}

      {/* Antes de cobrar: de qué sucursal sale. Siempre editable — el sistema
          propone por la ubicación del cliente, pero la central decide. */}
      {p.estado === 'recibida' && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
          <div style={{ fontSize: 11, color: sugerida ? c.dim : c.yellow, marginBottom: 5 }}>
            {sugerida
              ? (cambiada ? '🏪 Sucursal cambiada a mano' : '🏪 Sale de — el sistema la escogió por la dirección')
              : '📍 Sin ubicación — ¿de qué sucursal sale?'}
          </div>
          <select value={sucursalDe(p) || ''}
                  onChange={e => setSucSel(s => ({ ...s, [p.id]: e.target.value }))}
                  style={{ ...sel, width: '100%', marginBottom: 6,
                           borderColor: cambiada ? c.yellow : '#333' }}>
            <option value="">— elegí la sucursal —</option>
            {sucursales.map(s => (
              <option key={s.id} value={s.id}>
                {s.store_code} · {s.nombre}{s.id === sugerida ? '  (sugerida)' : ''}
              </option>
            ))}
          </select>
          <button disabled={ocupado === p.id || !sucursalDe(p)} onClick={() => confirmar(p)}
                  style={{ ...btn(p.pagado_online ? c.green : c.red), width: '100%', fontSize: 12,
                           color: p.pagado_online ? '#04210f' : undefined }}>
            {ocupado === p.id ? '…' : p.pagado_online ? '🍳 Mandar a cocina' : '✅ Confirmar pago'}
          </button>
        </div>
      )}

      {/* Listo: asignar motorista (no aplica a los "para llevar") */}
      {['preparando','lista'].includes(p.estado) && !p.motorista_id && !paraLlevar && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
          {p.sugeridos?.length > 0 && (
            <div style={{ marginBottom: 6 }}>
              <div style={{ fontSize: 11, color: c.dim, marginBottom: 4 }}>💡 Sugeridos (tocá para asignar):</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {p.sugeridos.map((s, i) => (
                  <button key={s.motorista_id} disabled={ocupado === p.id} title={s.razon}
                    onClick={() => asignar(p, s.motorista_id)}
                    style={{ ...btn(i === 0 ? c.green : 'none', i === 0 ? '#04210f' : c.text),
                             fontSize: 11.5, padding: '5px 9px',
                             border: i === 0 ? 'none' : `1px solid ${c.border}` }}>
                    {i === 0 ? '⭐ ' : ''}{(s.nombre || '').split(' ')[0]}{s.razon ? ` · ${s.razon}` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
          <select value={asignSel[p.id] || p.motorista_sugerido?.motorista_id || ''}
                  onChange={e => setAsignSel(s => ({ ...s, [p.id]: e.target.value }))}
                  style={{ ...sel, width: '100%', marginBottom: 6 }}>
            <option value="">— motorista en línea —</option>
            {drivers.map(d => (
              <option key={d.id} value={d.id}>
                {d.nombre}
                {d.sucursal ? ` · ${d.sucursal}` : ''}
                {d.pedidos > 0
                  ? ` · lleva ${d.pedidos}${d.en_ruta > 0 ? ` (${d.en_ruta} en ruta)` : ''}`
                  : ' · libre'}
                {d.almorzando ? ` · 🍽️ almorzando${d.almuerzo_min ? ` ${d.almuerzo_min}m` : ''}` : ''}
                {d.sin_senal_min >= 10 ? ` · 📵 sin señal ${d.sin_senal_min}m` : ''}
              </option>
            ))}
          </select>
          <button disabled={ocupado === p.id} onClick={() => asignar(p)}
                  style={{ ...btn(c.blue), width: '100%', fontSize: 12 }}>
            {ocupado === p.id ? '…' : '🛵 Asignar'}
          </button>
          <button disabled={ocupado === p.id} onClick={() => marcarEnCamino(p)}
                  title="Avisale al cliente que ya salió, sin esperar a que el motorista lo marque"
                  style={{ ...btn('none', c.orange), width: '100%', fontSize: 11.5,
                           marginTop: 6, border: `1px solid ${c.orange}` }}>
            Ya salió, sin asignar
          </button>
          <button disabled={ocupado === p.id} onClick={() => marcarParaLlevar(p)}
                  title="El cliente retira en el local: sin motorista ni envío. Se cierra al cobrarse en caja."
                  style={{ ...btn('none', c.yellow), width: '100%', fontSize: 11.5,
                           marginTop: 6, border: `1px solid ${c.yellow}` }}>
            🥡 Para llevar (retira en local)
          </button>
        </div>
      )}

      {/* Ya asignado pero todavía en el local: se puede cambiar de motorista
          hasta que salga. Después no, porque el pedido ya va en su moto. */}
      {['preparando','lista'].includes(p.estado) && p.motorista_id && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 7 }}>
            <span style={{ fontSize: 12, color: c.text, flex: 1, minWidth: 0,
                           overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              🛵 {p.repartidor_nombre}
              {(() => {
                const d = drivers.find(x => x.id === p.motorista_id);
                return d && d.pedidos > 1
                  ? <b style={{ color: c.yellow }}> · lleva {d.pedidos}</b> : null;
              })()}
            </span>
            <button onClick={() => setReasignando(r => r === p.id ? null : p.id)}
                    style={{ ...btn('none', c.dim), border: `1px solid ${c.border}`,
                             fontSize: 11, padding: '4px 9px' }}>
              {reasignando === p.id ? 'Dejar así' : 'Cambiar'}
            </button>
          </div>

          {reasignando === p.id && (
            <>
              <select value={asignSel[p.id] || ''}
                      onChange={e => setAsignSel(s => ({ ...s, [p.id]: e.target.value }))}
                      style={{ ...sel, width: '100%', marginBottom: 6 }}>
                <option value="">— pasárselo a —</option>
                {drivers.filter(d => d.id !== p.motorista_id).map(d => (
                  <option key={d.id} value={d.id}>
                    {d.nombre}{d.sucursal ? ` · ${d.sucursal}` : ''}
                    {d.pedidos > 0 ? ` · lleva ${d.pedidos}` : ' · libre'}
                    {d.almorzando ? ' · 🍽️ almorzando' : ''}
                    {d.sin_senal_min >= 10 ? ` · 📵 sin señal ${d.sin_senal_min}m` : ''}
                  </option>
                ))}
              </select>
              <button disabled={ocupado === p.id || !asignSel[p.id]}
                      onClick={() => asignar(p).then(() => setReasignando(null))}
                      style={{ ...btn(c.blue), width: '100%', fontSize: 12, marginBottom: 6 }}>
                {ocupado === p.id ? '…' : '🔄 Reasignar'}
              </button>
            </>
          )}

          {p.estado === 'lista' ? (
            <button disabled={ocupado === p.id} onClick={() => marcarEnCamino(p)}
                    style={{ ...btn(c.orange), width: '100%', fontSize: 12 }}>
              {ocupado === p.id ? '…' : '🛵 Ya salió'}
            </button>
          ) : (
            <div style={{ fontSize: 11.5, color: c.dim, textAlign: 'center' }}>
              Reservado — sale cuando cocina lo marque listo
            </div>
          )}
        </div>
      )}

      {/* Cambiar de sucursal con el pedido YA en cocina. Solo hasta 'lista':
          una vez que salió en la moto, mover el pedido no arregla nada y sí
          ensucia las cajas de las dos tiendas. */}
      {['preparando','lista'].includes(p.estado) && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
          {trasladando !== p.id ? (
            <button onClick={() => setTrasladando(p.id)}
                    style={{ ...btn('none', c.dim), border: `1px solid ${c.border}`,
                             width: '100%', fontSize: 11.5, padding: '5px 9px' }}>
              🏪 Cambiar de sucursal
            </button>
          ) : (
            <>
              <div style={{ fontSize: 11.5, color: c.yellow, fontWeight: 700, marginBottom: 4 }}>
                Sale de {p.sucursal_nombre || 'esta sucursal'} → ¿a cuál lo pasás?
              </div>
              <select value={trasSel[p.id] || ''}
                      onChange={e => setTrasSel(t => ({ ...t, [p.id]: e.target.value }))}
                      style={{ ...sel, width: '100%', marginBottom: 6 }}>
                <option value="">— elegí la sucursal —</option>
                {sucursales.filter(s => s.id !== p.sucursal_id).map(s => (
                  <option key={s.id} value={s.id}>{s.store_code} · {s.nombre}</option>
                ))}
              </select>
              <input value={trasMotivo[p.id] || ''}
                     onChange={e => setTrasMotivo(t => ({ ...t, [p.id]: e.target.value }))}
                     placeholder="¿Por qué se mueve? (obligatorio)"
                     style={{ ...sel, width: '100%', marginBottom: 6 }} />
              <div style={{ fontSize: 10.5, color: c.dim, marginBottom: 6, lineHeight: 1.35 }}>
                A la sucursal de origen le va a aparecer la pregunta de si ya lo
                había preparado. Si dicen que no, se le devuelve el inventario.
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button disabled={ocupado === p.id || !trasSel[p.id]}
                        onClick={() => trasladar(p)}
                        style={{ ...btn(c.orange), flex: 1, fontSize: 12 }}>
                  {ocupado === p.id ? '…' : '🏪 Mover'}
                </button>
                <button onClick={() => setTrasladando(null)}
                        style={{ ...btn('none', c.dim), border: `1px solid ${c.border}`, fontSize: 12 }}>
                  Dejar así
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Cancelar: para duplicados, clientes que no pagan, arrepentidos.
          Solo mientras no se haya entregado. */}
      {p.estado !== 'entregada' && (
        cancelando === p.id ? (
          <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
            <div style={{ fontSize: 11.5, color: c.red, fontWeight: 700, marginBottom: 3 }}>
              ¿Por qué se cancela?
            </div>
            {p.pos_cuenta_id && (
              <div style={{ fontSize: 11, color: c.yellow, marginBottom: 6, lineHeight: 1.4 }}>
                ⚠️ Ya está en cocina. Avisale a la sucursal para que no lo preparen.
              </div>
            )}

            {/* Paso 2: solo si ya había entrado a cocina. Sin esta respuesta
                el inventario queda mintiendo — si la comida se hizo, se hizo,
                y eso es merma de la sucursal, no un faltante sin explicación
                que aparezca en el conteo nocturno tres semanas después. */}
            {p.pos_cuenta_id && cancelaMotivo[p.id] ? (
              <>
                <div style={{ fontSize: 11.5, color: c.dim, marginBottom: 6 }}>
                  Motivo: <b style={{ color: c.text }}>{cancelaMotivo[p.id]}</b>
                </div>
                <div style={{ fontSize: 12.5, color: c.yellow, fontWeight: 800, marginBottom: 6 }}>
                  ¿La comida ya estaba hecha?
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <button disabled={ocupado === p.id}
                          onClick={() => cancelar(p, cancelaMotivo[p.id], true)}
                          style={{ ...btn(c.red), fontSize: 12, padding: '9px 10px' }}>
                    {ocupado === p.id ? '…' : 'SÍ, ya estaba preparada'}
                  </button>
                  <button disabled={ocupado === p.id}
                          onClick={() => cancelar(p, cancelaMotivo[p.id], false)}
                          style={{ ...btn(c.green, '#04210f'), fontSize: 12, padding: '9px 10px' }}>
                    {ocupado === p.id ? '…' : 'NO, no la habían hecho'}
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: c.dim, marginTop: 6, lineHeight: 1.35 }}>
                  Si ya estaba hecha, el insumo se registra como merma de esa
                  sucursal. Si no, se le devuelve al inventario. Si no sabés,
                  preguntale a la cocina antes de contestar.
                </div>
                <button onClick={() => setCancelaMotivo(m => ({ ...m, [p.id]: undefined }))}
                        style={{ ...btn('none', c.dim), fontSize: 11, marginTop: 6, width: '100%' }}>
                  ← Cambiar el motivo
                </button>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {MOTIVOS_CANCELA.map(m => (
                  <button key={m} disabled={ocupado === p.id}
                          onClick={() => p.pos_cuenta_id
                            ? setCancelaMotivo(x => ({ ...x, [p.id]: m }))
                            : cancelar(p, m, null)}
                          style={{ ...btn('none', c.text), border: `1px solid ${c.border}`,
                                   fontSize: 11.5, textAlign: 'left', padding: '8px 10px' }}>
                    {ocupado === p.id ? '…' : m}
                  </button>
                ))}
              </div>
            )}

            <button onClick={() => { setCancelando(null);
                                     setCancelaMotivo(m => ({ ...m, [p.id]: undefined })); }}
                    style={{ ...btn('none', c.dim), fontSize: 11, marginTop: 6, width: '100%' }}>
              Dejar así
            </button>
          </div>
        ) : (
          <button onClick={() => setCancelando(p.id)}
                  title="Sacar este pedido del tablero"
                  style={{ ...btn('none', c.dim), border: `1px solid ${c.border}`,
                           fontSize: 11, marginTop: 8, width: '100%' }}>
            🚫 Cancelar pedido
          </button>
        )
      )}

      {/* En ruta: cerrarlo desde la central. El "para llevar" no lo cierra la
          central — se va solo cuando la caja cobra la cuenta. */}
      {p.estado === 'en_camino' && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${c.border}` }}>
          {paraLlevar ? (
            <div style={{ fontSize: 11.5, color: c.dim, textAlign: 'center', lineHeight: 1.4 }}>
              🧾 Se cierra al cobrarse en caja
            </div>
          ) : (
            <>
              <AvisoClienteBoton p={p} show={show} />
              <button disabled={ocupado === p.id} onClick={() => marcarEntregado(p)}
                      style={{ ...btn(c.green, '#04210f'), width: '100%', fontSize: 12 }}>
                {ocupado === p.id ? '…' : '✅ Entregado'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const tarjeta = { background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 10, padding: 11 };
const btn = (bg, fg = '#fff') => ({
  padding: '7px 12px', borderRadius: 8, background: bg, color: fg, border: 'none',
  cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap',
});
const sel = {
  background: '#1e1e1e', border: '1px solid #333', borderRadius: 8,
  padding: '7px 9px', color: '#f0f0f0', fontSize: 12, flex: 1, minWidth: 120,
};
