import { useState, useCallback, useEffect, lazy, Suspense, Fragment } from 'react'
import { EVENTO_SESION_ABIERTA } from './supabaseFinanzas'
import Sidebar from './components/layout/Sidebar'
import LoginScreen from './components/layout/LoginScreen'
import UpdateGate from './components/layout/UpdateGate'
import AsistenteFlotante from './components/dashboard/AsistenteFlotante'
import InboxFlotante from './components/dashboard/InboxFlotante'
import SosAlertaGlobal from './components/almacen/SosAlertaGlobal'
import CancelacionesAlerta from './components/layout/CancelacionesAlerta'
import LoadingScreen from './components/layout/LoadingScreen'
import { useToast } from './hooks/useToast'
import { STORES, NAV_SECTIONS } from './config'

// ── Lazy imports — cada ruta carga su chunk sólo cuando se navega ──
const CierreForm         = lazy(() => import('./components/caja/CierreForm'))
const CorteXZView        = lazy(() => import('./components/caja/CorteXZView'))
const ReporteForm        = lazy(() => import('./components/caja/ReporteForm'))
const Deposito           = lazy(() => import('./components/caja/Deposito'))
const DepositosCalendarioView = lazy(() => import('./components/finanzas/DepositosCalendarioView'))
const AdminView          = lazy(() => import('./components/admin/AdminView'))
const IncidentesDash     = lazy(() => import('./components/admin/IncidentesDash'))
const CancelacionesView  = lazy(() => import('./components/admin/CancelacionesView'))
const ResultadosDeliveryView = lazy(() => import('./components/delivery/ResultadosDeliveryView'))
const KpiGerentesView    = lazy(() => import('./components/delivery/KpiGerentesView'))
const VentasFreakies     = lazy(() => import('./components/dashboard/VentasFreakies'))
const KpisVentaDashboard = lazy(() => import('./components/dashboard/KpisVentaDashboard'))
const ConsumoVentaDashboard = lazy(() => import('./components/dashboard/ConsumoVentaDashboard'))
const VegetalesView = lazy(() => import('./components/caja/VegetalesView'))
const ConteoNocturno     = lazy(() => import('./components/supply-chain/ConteoNocturno'))
const ConfirmarEntrega   = lazy(() => import('./components/supply-chain/ConfirmarEntrega'))
const MisPedidosView     = lazy(() => import('./components/supply-chain/MisPedidosView'))
const ProyeccionView     = lazy(() => import('./components/supply-chain/ProyeccionView'))
const InventarioSucursal = lazy(() => import('./components/supply-chain/InventarioSucursal'))
const RecepcionTab       = lazy(() => import('./components/almacen/RecepcionTab'))
const DespachoTab        = lazy(() => import('./components/almacen/DespachoTab'))
const DespachoGPS        = lazy(() => import('./components/almacen/DespachoGPS'))
const MiRutaDespacho     = lazy(() => import('./components/empleado/MiRutaDespacho'))
const RepartoKpiView     = lazy(() => import('./components/almacen/RepartoKpiView'))
const InventarioTab      = lazy(() => import('./components/almacen/InventarioTab'))
const HistorialTab       = lazy(() => import('./components/almacen/HistorialTab'))
const StockLevelsView    = lazy(() => import('./components/almacen/StockLevelsView'))
const InventarioFisico   = lazy(() => import('./components/almacen/InventarioFisico'))
const ComprasTab         = lazy(() => import('./components/almacen/ComprasTab'))
const KardexView         = lazy(() => import('./components/almacen/KardexView'))
const RecepcionBeesView  = lazy(() => import('./components/almacen/RecepcionBeesView'))
const TransferenciasView = lazy(() => import('./components/almacen/TransferenciasView'))
const RecepcionDTE       = lazy(() => import('./components/almacen/RecepcionDTE'))
const RecetasView        = lazy(() => import('./components/admin/RecetasView'))
const CosteoView         = lazy(() => import('./components/admin/CosteoView'))
const PlanillaView       = lazy(() => import('./components/admin/PlanillaView'))
const RRHHView           = lazy(() => import('./components/admin/RRHHView'))
const ValidacionPlanillaView = lazy(() => import('./components/rrhh/ValidacionPlanillaView'))
const PlanillaSucursalView   = lazy(() => import('./components/rrhh/PlanillaSucursalView'))
const RecibosDigitales   = lazy(() => import('./components/rrhh/RecibosDigitales'))
const ProduccionDiaria   = lazy(() => import('./components/admin/ProduccionDiaria'))
const ConciliacionView   = lazy(() => import('./components/admin/ConciliacionView'))
const DeliveryView       = lazy(() => import('./components/delivery/DeliveryView'))
const MarketingView      = lazy(() => import('./components/marketing/MarketingView'))
const MediaView          = lazy(() => import('./components/marketing/MediaView'))
const FreakieFlowView    = lazy(() => import('./components/marketing/FreakieFlowView'))
const IncidentesProduccion = lazy(() => import('./components/produccion/IncidentesProduccion'))
const AgrandadosView     = lazy(() => import('./components/caja/AgrandadosView'))
const DesempenoMeserosView = lazy(() => import('./components/rrhh/DesempenoMeserosView'))
const MiDesempeno = lazy(() => import('./components/empleado/MiDesempeno'))
const ClientesDomicilioView = lazy(() => import('./components/delivery/ClientesDomicilioView'))
const BPMChiliView       = lazy(() => import('./components/produccion/BPMChiliView'))
const BPMParametrosView  = lazy(() => import('./components/produccion/BPMParametrosView'))
const TurnoCasaMatrizView = lazy(() => import('./components/produccion/TurnoCasaMatrizView'))
const ComandaCebollaView = lazy(() => import('./components/produccion/ComandaCebollaView'))
const BPMTemperaturaView = lazy(() => import('./components/produccion/BPMTemperaturaView'))
const CarneBoleadoView   = lazy(() => import('./components/produccion/CarneBoleadoView'))
const ProtocoloAperturaView = lazy(() => import('./components/produccion/ProtocoloAperturaView'))
const ProtocoloEditorView = lazy(() => import('./components/produccion/ProtocoloEditorView'))
const ProtocoloEquipoView = lazy(() => import('./components/produccion/ProtocoloEquipoView'))
const DevolucionesView   = lazy(() => import('./components/produccion/DevolucionesView'))
const InventarioDashboard = lazy(() => import('./components/dashboard/InventarioDashboard'))
const MiAsistencia       = lazy(() => import('./components/empleado/MiAsistencia'))
const MiBoleta           = lazy(() => import('./components/empleado/MiBoleta'))
const HorariosView       = lazy(() => import('./components/rrhh/HorariosView'))
const CuponesView        = lazy(() => import('./components/marketing/CuponesView'))
const JuegoRifaLab       = lazy(() => import('./components/marketing/JuegoRifaLab'))
const ReportesMotoristasView = lazy(() => import('./components/delivery/ReportesMotoristasView'))
const Amonestaciones     = lazy(() => import('./components/rrhh/Amonestaciones'))
const UsuariosPinView    = lazy(() => import('./components/rrhh/UsuariosPinView'))
const PropinasView       = lazy(() => import('./components/rrhh/PropinasView'))
const PendientesView     = lazy(() => import('./components/admin/PendientesView'))
const DTEMapeoView       = lazy(() => import('./components/admin/DTEMapeoView'))
const RentabilidadView   = lazy(() => import('./components/admin/RentabilidadView'))
const FinanzasGastosView = lazy(() => import('./components/finanzas/FinanzasGastosView'))
const FinanzasDashboard  = lazy(() => import('./components/finanzas/FinanzasDashboard'))
const BancoView          = lazy(() => import('./components/finanzas/BancoView'))
const SuperAdminView     = lazy(() => import('./components/admin/SuperAdminView'))
const PlanMaestroView    = lazy(() => import('./components/dashboard/PlanMaestroView'))
const FinanzasAIView     = lazy(() => import('./components/dashboard/FinanzasAIView'))
const QuantoUploadView   = lazy(() => import('./components/admin/QuantoUploadView'))
const PagosProveedorView = lazy(() => import('./components/finanzas/PagosProveedorView'))
const DTEsView           = lazy(() => import('./components/finanzas/DTEsView'))
const DTEsEmitidosView   = lazy(() => import('./components/finanzas/DTEsEmitidosView'))
const ClientesView       = lazy(() => import('./pos/ClientesView'))
const LibrosContablesView = lazy(() => import('./components/finanzas/LibrosContablesView'))
const ComprasHQView      = lazy(() => import('./components/finanzas/ComprasHQView'))
const EventosView        = lazy(() => import('./components/eventos/EventosView'))
const EventosMapaView    = lazy(() => import('./components/eventos/EventosMapaView'))
const MiDespacho            = lazy(() => import('./components/empleado/MiDespacho'))
const DespachoOperativoView = lazy(() => import('./components/admin/DespachoOperativoView'))
const DespachoKpiDashboard  = lazy(() => import('./components/admin/DespachoKpiDashboard'))
const DeliveryKpiDashboard  = lazy(() => import('./components/admin/DeliveryKpiDashboard'))
const KpiVentasTotalesDashboard = lazy(() => import('./components/admin/KpiVentasTotalesDashboard'))

// ── Helpers para accesos rápidos ──
const ROLE_DEFAULTS = {
  cajero: ['mi-desempeno', 'agrandados', 'cierre', 'reporte', 'deposito', 'conteo'],
  cajera: ['mi-desempeno', 'agrandados', 'cierre', 'reporte', 'deposito', 'conteo'],
  mesero: ['mi-desempeno', 'mi-boleta', 'mi-asistencia'],
  mesera: ['mi-desempeno', 'mi-boleta', 'mi-asistencia'],
  gerente: ['agrandados', 'cierre', 'reporte', 'incidentes', 'conteo', 'horarios', 'kpis-venta', 'planilla-sucursal', 'resultados-delivery', 'kpi-gerentes-delivery', 'cupones', 'reportes-motoristas'],
  admin: ['admin', 'kpis-venta', 'recepcion-dte', 'recepcion', 'despacho'],
  ejecutivo: ['kpis-venta', 'finanzas-dashboard', 'rentabilidad', 'superadmin-panel'],
  superadmin: ['superadmin-panel', 'kpi-delivery', 'kpi-despacho', 'kpis-venta', 'kpi-ventas-totales', 'finanzas-dashboard', 'admin'],
  bodeguero: ['recepcion-dte', 'recepcion', 'despacho', 'inventario', 'historial'],
  jefe_casa_matriz: ['turno-cm', 'cebolla-dia', 'bpm-temperatura', 'bpm-parametros', 'despacho-operativo', 'recepcion-dte', 'recepcion', 'despacho', 'produccion', 'inventario', 'kardex'],
  cocina: ['mi-desempeno', 'conteo', 'reporte', 'devoluciones'],
  rrhh: ['rrhh', 'horarios', 'planilla', 'recibos-digitales', 'validacion-planilla'],
  contador: ['libros-contables', 'dtes', 'conciliacion', 'gastos'],
  despachador: ['mi-despacho', 'entregas', 'delivery'],
  motorista: ['mi-despacho', 'entregas', 'delivery'],
  domicilios: ['clientes-domicilio', 'mi-desempeno', 'entregas', 'delivery'],
  marketing: ['marketing'],
  produccion: ['carne-boleado', 'bpm-chili', 'bpm-temperatura', 'despacho-operativo', 'produccion', 'incidentes-cm', 'recetas'],
  eventos: ['eventos-mapa', 'eventos', 'mi-asistencia', 'mi-boleta'],
  // Ingeniero en alimentos: recetas y costeo son su herramienta principal.
  // NO lleva 'kardex' a proposito: las pestanas del Kardex no filtran por rol
  // y quien entra puede ejecutar kardex_mover_lote y registrar_merma. Para eso
  // existe 'catalogo': el mismo componente acotado a las pestanas de catalogo,
  // asi que puede administrar productos y unidades sin poder mover stock.
  ing_alimentos: ['bpm-chili', 'bpm-temperatura', 'recetas', 'costeo', 'produccion', 'inventario-fisico', 'catalogo'],
}

function getNavCounts() {
  try { return JSON.parse(localStorage.getItem('fd_nav_counts') || '{}') } catch { return {} }
}

function incrementNavCount(key) {
  const c = getNavCounts()
  c[key] = (c[key] || 0) + 1
  localStorage.setItem('fd_nav_counts', JSON.stringify(c))
}

function getNavInfo(key) {
  for (const sec of NAV_SECTIONS) {
    const item = sec.items.find(i => i.key === key)
    if (item) return item
  }
  return null
}

function HomeScreen({ user, onNavigate }) {
  const storeName = STORES[user.store_code] || user.sucursal || ''
  const hora = new Date().getHours()
  const saludo = hora < 12 ? 'Buenos días' : hora < 18 ? 'Buenas tardes' : 'Buenas noches'

  // Módulos permitidos para este rol (según NAV_SECTIONS)
  const allowedKeys = new Set()
  for (const sec of NAV_SECTIONS) {
    for (const item of sec.items) {
      if (!item.roles || item.roles.includes(user.rol)) allowedKeys.add(item.key)
    }
  }

  // Obtener top accesos rápidos: frecuentes del usuario o defaults por rol
  const counts = getNavCounts()
  const sorted = Object.entries(counts)
    .filter(([k]) => k !== 'home' && allowedKeys.has(k))
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
    .slice(0, 6)

  const defaults = (ROLE_DEFAULTS[user.rol] || ROLE_DEFAULTS['cajero'] || []).filter(k => allowedKeys.has(k))
  const quickLinks = sorted.length >= 3 ? sorted : defaults

  return (
    <div style={{ padding: '24px 16px' }}>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{ fontSize: 48, marginBottom: 8 }}>🍔</div>
        <div style={{ fontSize: 20, fontWeight: 800, color: '#e63946' }}>FREAKIE DOGS</div>
        <div style={{ fontSize: 14, color: '#888', marginTop: 4 }}>{saludo}, {user.nombre?.split(' ')[0]}</div>
        <div style={{ fontSize: 12, color: '#555', marginTop: 2 }}>{storeName} · {user.rol}</div>
      </div>

      {/* Accesos Rápidos */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#888', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 1 }}>
          {sorted.length >= 3 ? '⚡ Más Usados' : '⚡ Accesos Rápidos'}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
          {quickLinks.map(key => {
            const info = getNavInfo(key)
            if (!info) return null
            return (
              <button
                key={key}
                onClick={() => onNavigate(key)}
                style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  gap: 6, padding: '16px 8px',
                  background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 12,
                  cursor: 'pointer', transition: 'border-color 0.2s',
                }}
                onMouseOver={e => e.currentTarget.style.borderColor = '#e63946'}
                onMouseOut={e => e.currentTarget.style.borderColor = '#2a2a2a'}
              >
                <span style={{ fontSize: 24 }}>{info.icon}</span>
                <span style={{ fontSize: 12, color: '#ccc', fontWeight: 500, textAlign: 'center', lineHeight: 1.3 }}>
                  {info.label}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="card" style={{ borderColor: '#2d6a4f', padding: 16 }}>
        <div style={{ fontSize: 13, color: '#aaa', lineHeight: 1.6 }}>
          💡 Usa el menú lateral (☰) para ver todos los módulos. Los accesos rápidos se personalizan según tu uso.
        </div>
      </div>

      <div style={{ marginTop: 16, fontSize: 11, color: '#333', textAlign: 'center' }}>
        Freakie Dogs ERP v2.3 — Vite + React
      </div>
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState(null)
  const [screen, setScreen] = useState('home')
  const [editCierre, setEditCierre] = useState(null)
  const { show, Toast } = useToast()

  // Al abrirse la sesión de finanzas se vuelve a montar la pantalla actual
  // para que rehaga sus consultas, sin recargar la página ni salir del ERP.
  const [vueltaFin, setVueltaFin] = useState(0)
  useEffect(() => {
    const alAbrir = () => setVueltaFin(n => n + 1)
    window.addEventListener(EVENTO_SESION_ABIERTA, alAbrir)
    return () => window.removeEventListener(EVENTO_SESION_ABIERTA, alAbrir)
  }, [])

  const handleLogout = useCallback(() => {
    setUser(null)
    setScreen('home')
    setEditCierre(null)
  }, [])

  const handleNavigate = useCallback((key) => {
    setScreen(key)
    setEditCierre(null)
    if (key !== 'home') incrementNavCount(key)
  }, [])

  // Avisos push del ERP: la notificación abre /?ir=<pantalla>. Si la app ya
  // estaba abierta, el service worker manda {tipo:'abrir', url} a esta pestaña.
  // Solo se aceptan pantallas conocidas (hoy: cancelaciones).
  const PANTALLAS_AVISO = ['cancelaciones']
  useEffect(() => {
    if (!user) return undefined
    const ir = new URLSearchParams(window.location.search).get('ir')
    if (ir && PANTALLAS_AVISO.includes(ir)) {
      handleNavigate(ir)
      window.history.replaceState(null, '', window.location.pathname)
    }
    if (!('serviceWorker' in navigator)) return undefined
    const alMensaje = (e) => {
      if (e.data?.tipo !== 'abrir' || !e.data.url) return
      try {
        const destino = new URL(e.data.url, window.location.origin).searchParams.get('ir')
        if (destino && PANTALLAS_AVISO.includes(destino)) handleNavigate(destino)
      } catch { /* url rara: se ignora */ }
    }
    navigator.serviceWorker.addEventListener('message', alMensaje)
    return () => navigator.serviceWorker.removeEventListener('message', alMensaje)
  }, [user, handleNavigate])

  // Not logged in
  if (!user) return <UpdateGate><LoginScreen onLogin={setUser} /></UpdateGate>

  // Entró con el código de empleado nuevo: solo ve la apertura de su sucursal,
  // sin menú ni ninguna otra pantalla (no abre caja ni cobra).
  if (user.solo_apertura) {
    return (
      <div className="app-layout">
        <div className="main-content" style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid #2b3344' }}>
            <span style={{ fontSize: 13, color: '#9ca3af' }}>{user.nombre}</span>
            <button onClick={handleLogout} style={{ background: 'none', border: '1px solid #2b3344', color: '#9ca3af', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', fontWeight: 700, fontSize: 12.5 }}>Salir</button>
          </div>
          <Suspense fallback={<LoadingScreen />}>
            <ProtocoloAperturaView user={user} />
          </Suspense>
        </div>
        <Toast />
      </div>
    )
  }

  // Render current screen content
  const renderScreen = () => {
    switch (screen) {
      case 'home':
        return <HomeScreen user={user} onNavigate={handleNavigate} />
      case 'pendientes':
        return <PendientesView user={user} onNavigate={handleNavigate} />
      case 'mi-asistencia':
        return <MiAsistencia user={user} />
      case 'mi-boleta':
        return <MiBoleta user={user} />

      // Caja
      case 'cierre':
        // Corte X/Z unificado (mismo componente del POS) — ventas auto + fotos + por caja
        return <CorteXZView user={user} onBack={() => setScreen('home')} />
      case 'cierre-edit':
        // Edición completa de un cierre existente (desde el Dashboard de Cierres / admin)
        return (
          <CierreForm
            user={user}
            existingCierre={editCierre}
            onBack={() => setScreen('home')}
            onSuccess={() => { setEditCierre(null); setScreen('home'); }}
          />
        )
      case 'reporte':
        return <ReporteForm user={user} onBack={() => setScreen('home')} />
      case 'deposito':
        return <Deposito user={user} onBack={() => setScreen('home')} />
      case 'depositos-control':
        return <DepositosCalendarioView user={user} />

      // Dashboards
      case 'ventas-freakies':
        return <VentasFreakies user={user} onBack={() => setScreen('home')} />
      case 'kpis-venta':
        return <KpisVentaDashboard user={user} onBack={() => setScreen('home')} />
      case 'consumo-venta':
        return <ConsumoVentaDashboard user={user} onBack={() => setScreen('home')} />
      case 'vegetales':
        return <VegetalesView />

      // Almacén
      case 'recepcion':
        return <RecepcionTab user={user} show={show} />
      case 'recepcion-dte':
        return <RecepcionDTE user={user} show={show} />
      case 'recepcion-sucursal':
        return <RecepcionDTE user={user} show={show} modo="sucursal" />
      case 'despacho':
        return <DespachoTab user={user} show={show} />
      case 'inventario':
        return <InventarioTab user={user} show={show} />
      case 'historial':
        return <HistorialTab user={user} show={show} />
      case 'compras':
        return <ComprasTab user={user} show={show} />
      case 'stock-levels':
        return <StockLevelsView user={user} onBack={() => setScreen('home')} />
      case 'inventario-fisico':
        return <InventarioFisico user={user} onBack={() => setScreen('home')} />
      case 'catalogo':
        // Solo las pestañas de catálogo: administrar productos sin heredar
        // Historial ni Ajustes, que son las que mueven stock y registran mermas.
        return <KardexView user={user} show={show} soloTabs={['inventario', 'conteo']} />
      case 'kardex':
        return <KardexView user={user} show={show} />
      case 'recepcion-bees':
        return <RecepcionBeesView user={user} show={show} />
      case 'transferencias':
        return <TransferenciasView user={user} show={show} />

      // Supply Chain
      case 'conteo':
        return <ConteoNocturno user={user} onBack={() => setScreen('home')} />
      case 'entregas':
        return <ConfirmarEntrega user={user} onBack={() => setScreen('home')} />
      case 'mis-pedidos':
        return <MisPedidosView user={user} onBack={() => setScreen('home')} />
      case 'proyeccion':
        return <ProyeccionView user={user} />
      case 'inventario-sucursal':
        return <InventarioSucursal user={user} />

      // Admin
      case 'admin':
        return (
          <AdminView
            user={user}
            onBack={() => setScreen('home')}
            onEditCierre={(c) => { setEditCierre(c); setScreen('cierre-edit'); }}
          />
        )
      case 'cancelaciones':
        return <CancelacionesView user={user} onNavigate={handleNavigate} />
      case 'resultados-delivery':
        return <ResultadosDeliveryView user={user} />
      case 'kpi-gerentes-delivery':
        return <KpiGerentesView user={user} />
      case 'incidentes':
        return <IncidentesDash user={user} onBack={() => setScreen('home')} />
      case 'recetas':
        return <RecetasView user={user} />
      case 'costeo':
        return <CosteoView user={user} />
      case 'planilla':
        return <PlanillaView user={user} />
      case 'recibos-digitales':
        return <RecibosDigitales user={user} onBack={() => setScreen('home')} />
      case 'rrhh':
        return <RRHHView user={user} />
      case 'validacion-planilla':
        return <ValidacionPlanillaView user={user} />
      case 'planilla-sucursal':
        return <PlanillaSucursalView user={user} />
      case 'horarios':
        return <HorariosView user={user} />
      case 'cupones':
        return <CuponesView user={user} />
      case 'lab-freakie-city':
        return (user.id === '0a0ad760-38af-43a3-abc0-add9b4c53258' || user.rol === 'superadmin') ? <JuegoRifaLab user={user} /> : null
      case 'reportes-motoristas':
        return <ReportesMotoristasView user={user} />
      case 'amonestaciones':
        return <Amonestaciones user={user} onBack={() => setScreen('home')} />
      case 'usuarios-pin':
        return <UsuariosPinView user={user} />
      case 'propinas':
        return <PropinasView user={user} />
      case 'produccion':
        return <ProduccionDiaria user={user} />
      case 'agrandados':
        return <AgrandadosView user={user} />
      case 'mi-desempeno':
        return <MiDesempeno user={user} />
      case 'desempeno-meseros':
        return <DesempenoMeserosView user={user} />
      case 'clientes-domicilio':
        return <ClientesDomicilioView user={user} />
      case 'bpm-chili':
        return <BPMChiliView user={user} />
      case 'bpm-parametros':
        return <BPMParametrosView user={user} />
      case 'turno-cm':
        return <TurnoCasaMatrizView user={user} />
      case 'cebolla-dia':
        return <ComandaCebollaView user={user} />
      case 'carne-boleado':
        return <CarneBoleadoView user={user} />
      case 'protocolo-apertura':
        return <ProtocoloAperturaView user={user} onEditar={() => setScreen('protocolo-editor')} onEquipo={() => setScreen('protocolo-equipo')} />
      case 'protocolo-editor':
        return <ProtocoloEditorView user={user} onVolver={() => setScreen('protocolo-apertura')} />
      case 'protocolo-equipo':
        return <ProtocoloEquipoView user={user} onVolver={() => setScreen('protocolo-apertura')} />
      case 'bpm-temperatura':
        return <BPMTemperaturaView user={user} />
      case 'incidentes-cm':
        return <IncidentesProduccion user={user} />
      case 'devoluciones':
        return <DevolucionesView user={user} />
      case 'conciliacion':
        return <ConciliacionView user={user} />
      case 'dte-mapeo':
        return <DTEMapeoView user={user} />
      case 'rentabilidad':
        return <RentabilidadView user={user} />
      case 'gastos':
        return <FinanzasGastosView user={user} />
      case 'finanzas-dashboard':
        return <FinanzasDashboard user={user} />
      case 'finanzas-ai':
        return <FinanzasAIView user={user} />
      case 'banco':
        return <BancoView user={user} />
      case 'pagos-proveedor':
        return <PagosProveedorView user={user} />
      case 'dtes':
        return <DTEsView user={user} />
      case 'dtes-emitidos':
        return <DTEsEmitidosView user={user} />
      // Misma pantalla que usa la caja: las reglas de validación de NIT/NRC/correo
      // que tumban un DTE viven en un solo lugar (clienteValidacion.js) y no se
      // duplican por tener el banco de clientes también en el back-office.
      case 'clientes-facturacion':
        return <ClientesView user={user} onBack={() => setScreen('home')} />
      case 'libros-contables':
        return <LibrosContablesView user={user} />
      // Compras HQ: gasto, proveedores y sugerencias de ahorro (puente compras_hq_freakie)
      case 'compras-hq':
        return <ComprasHQView user={user} />
      case 'eventos-mapa':
        return <EventosMapaView user={user} />
      case 'eventos':
        return <EventosView user={user} />

      // KPI Despacho a Motoristas
      case 'mi-ruta':
        return <MiRutaDespacho user={user} />
      case 'kpi-reparto':
        return <RepartoKpiView user={user} />
      case 'mi-despacho':
        return <MiDespacho user={user} />
      case 'despacho-gps':
        return <DespachoGPS user={user} />
      case 'despacho-operativo':
        return <DespachoOperativoView user={user} />
      case 'kpi-despacho':
        return <DespachoKpiDashboard user={user} />
      case 'kpi-delivery':
        return <DeliveryKpiDashboard user={user} />
      case 'kpi-ventas-totales':
        return <KpiVentasTotalesDashboard user={user} />
      case 'delivery':
        return <DeliveryView user={user} show={show} />
      case 'inventario-dash':
        return <InventarioDashboard user={user} onBack={() => setScreen('home')} />
      case 'marketing':
        return <MarketingView user={user} />
      case 'media':
        return <MediaView user={user} />
      case 'freakie-flow':
        return <FreakieFlowView user={user} />
      case 'superadmin-panel':
        return <SuperAdminView user={user} />
      case 'plan-maestro':
        return <PlanMaestroView user={user} />
      case 'quanto-upload':
        return <QuantoUploadView user={user} />

      default:
        return <HomeScreen user={user} />
    }
  }

  return (
    <div className="app-layout">
      <Sidebar
        user={user}
        currentScreen={screen}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
      />
      <div className="main-content with-sidebar">
        <Suspense fallback={<LoadingScreen />}>
          <Fragment key={vueltaFin}>{renderScreen()}</Fragment>
        </Suspense>
      </div>
      <Toast />
      <AsistenteFlotante user={user} />
      <InboxFlotante user={user} />
      <SosAlertaGlobal user={user} currentScreen={screen} onNavigate={handleNavigate} />
      <CancelacionesAlerta user={user} currentScreen={screen} onNavigate={handleNavigate} />
    </div>
  )
}
