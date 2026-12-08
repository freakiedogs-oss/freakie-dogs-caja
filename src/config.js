export const APP_VERSION = 'v2.5.0 · 14-Jun-2026 (Finanzas AI: P&L + diagnóstico)'

// Dominio público del delivery (menú, seguimiento y juego). Va aparte del ERP
// para no darle a los clientes ninguna pista de dónde vive el POS.
// La torre de control corre en el dominio del ERP, así que los links que se le
// mandan al cliente NO pueden salir de location.origin: tienen que apuntar acá.
// Se setea `VITE_URL_DELIVERY` en Vercel para mudarlo a pedidos.freakiedogs.com
// sin tocar código: así el rollback es cambiar la variable y redeployar.
export const URL_DELIVERY =
  import.meta.env?.VITE_URL_DELIVERY?.replace(/\/+$/, '') || 'https://freakiedelivery.vercel.app'

export const STORES = {
  M001: 'Cafetalón',
  S001: 'Soyapango',
  S002: 'Usulután',
  S003: 'Lourdes',
  S004: 'Venecia',
  S006: 'Metro Centro 8va Etapa',
  EVT01: 'Eventos',
  CM001: 'Casa Matriz'
}

export const STORES_SHORT = {
  M001: 'Cafetalón',
  S001: 'Soyapango',
  S002: 'Usulután',
  S003: 'Lourdes',
  S004: 'Venecia',
  S006: 'Metrocentro',
  EVT01: 'Eventos',
  CM001: 'Casa Matriz'
}

// Food courts: propina 0% por defecto en TODOS los canales (Metro, Usulután, Plaza Mundo Soyapango).
// (Los restaurantes llevan 10% por defecto solo en canal Mesa — ver PaymentModal.)
export const STORES_SIN_PROPINA = ['S006', 'S002', 'S001']

// Food court: asignacion de pager al cobrar (KDS + ticket). La propina 0 la
// controla STORES_SIN_PROPINA, aparte — S001 tiene pager pero mantiene propina.
export const STORES_FOOD_COURT = ['S006', 'S002', 'S001']

// Cuántos pagers tiene cada sucursal. Estaba escrito a mano (15) dentro del
// modal de cobro, así que cada vez que una sucursal compraba más había que
// tocar el POS. Ahora vive acá: se agrega la fila y listo.
// Plaza Mundo Soyapango pasó de 15 a 20 el 27-sep-2026 (Cesar).
// Metro Centro pasó de 15 a 18 el 22-oct-2026 (Cesar: se agregaron los pagers 16, 17 y 18).
export const PAGERS_POR_SUCURSAL = { S001: 20, S006: 18 }
export const PAGERS_DEFAULT = 15
export const pagersDe = (storeCode) => PAGERS_POR_SUCURSAL[storeCode] || PAGERS_DEFAULT

// Sucursales donde la caja cobra y factura los eventos (crédito fiscal). El cobro de
// evento no descarga inventario de la sucursal ni va a cocina: lo que se usa sale del
// pedido del evento desde Casa Matriz (29-sep-2026, Frank).
export const STORES_COBRO_EVENTO = ['M001']

// Sucursales que NO imprimen comanda de cocina al comandar (la orden igual entra al KDS)
export const STORES_SIN_COMANDA = ['S004', 'S003']

// Codigos MH por sucursal (Hacienda). codEstable = store_code, punto de venta P001.
export const STORE_ESTABLECIMIENTO = {
  M001: { codEstable: 'M001', codPuntoVenta: 'P001' },
  S001: { codEstable: 'S001', codPuntoVenta: 'P001' },
  S002: { codEstable: 'S002', codPuntoVenta: 'P001' },
  S003: { codEstable: 'S003', codPuntoVenta: 'P001' },
  S004: { codEstable: 'S004', codPuntoVenta: 'P001' },
  S005: { codEstable: 'S005', codPuntoVenta: 'P001' },
  S006: { codEstable: 'S006', codPuntoVenta: 'P001' },
}

export const BUCKET_CIERRES = 'cierres-fotos'
export const BUCKET_DESPACHOS = 'despachos-fotos'

export const today = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().split('T')[0]
export const yesterday = () => { const d = new Date(Date.now() - 6 * 3600 * 1000); d.setDate(d.getDate() - 1); return d.toISOString().split('T')[0]; }
export const shiftDate = (dateStr, days) => { const d = new Date(dateStr + 'T12:00:00'); d.setDate(d.getDate() + days); return d.toISOString().split('T')[0]; }

export const fmtDate = (d) =>
  new Date(d + 'T12:00:00').toLocaleDateString('es-SV', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })

export const n = (v) => parseFloat(v) || 0

// Role-based navigation config
export const NAV_SECTIONS = [
  {
    label: 'Principal',
    items: [
      { key: 'home', label: 'Inicio', icon: '🏠', roles: ['*'] },
      { key: 'pendientes', label: 'Mis Pendientes', icon: '📋', roles: ['ejecutivo', 'admin'] },
      { key: 'mi-asistencia', label: 'Mi Asistencia', icon: '📍', roles: ['*'] },
      { key: 'mi-boleta', label: 'Mi Boleta', icon: '🧾', roles: ['*'] },
      // Cada quien ve SOLO sus métricas (fn_mi_desempeno toma la persona del usuario). Admin/gerencia: «Desempeño Meseros».
      { key: 'mi-desempeno', label: 'Mi Desempeño', icon: '🎯', roles: ['mesero', 'mesera', 'cajera', 'cajero', 'cocina', 'domicilios'] },
    ],
  },
  {
    label: 'Caja',
    items: [
      { key: 'agrandados', label: 'Agrandados', icon: '💵', roles: ['cajera', 'cajero', 'gerente', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'cierre', label: 'Cierre de Caja', icon: '💰', roles: ['cajero', 'cajera', 'gerente', 'admin'] },
      { key: 'reporte', label: 'Reporte de Turno', icon: '📝', roles: ['cajero', 'cajera', 'cocina', 'gerente', 'admin'] },
      { key: 'deposito', label: 'Depósitos', icon: '🏦', roles: ['cajero', 'cajera', 'gerente', 'admin'] },
      // Calendario sucursal × día de venta: de qué días NO llegó el efectivo
      // al banco. Va acá y no en Finanzas porque quien persigue el depósito
      // que falta es la gerencia de la sucursal, no contabilidad. Sólo lee.
      { key: 'depositos-control', label: 'Control de Depósitos', icon: '📅', roles: ['gerente', 'admin', 'ejecutivo', 'contador', 'superadmin'] },
    ],
  },
  {
    label: 'Dashboards',
    items: [
      { key: 'ventas-freakies', label: 'Ventas Freakies', icon: '💶', roles: ['admin', 'superadmin', 'ejecutivo', 'gerente'] },
      { key: 'kpis-venta', label: 'KPIs de Venta', icon: '📊', roles: ['admin', 'superadmin', 'ejecutivo', 'gerente'] },
      // Extras por persona, ticket y meta (pedido de Jazz, M001). Ver docs/planes/PLAN_desempeno_meseros_y_domicilios.md
      { key: 'desempeno-meseros', label: 'Desempeño Meseros', icon: '🏆', roles: ['admin', 'superadmin', 'ejecutivo', 'gerente'] },
      // Consumo generado por la venta, por componente y familia. Va acá y no en
      // Almacén porque la pregunta que responde es de negocio (qué se fue en
      // insumos por lo que se vendió), no de stock.
      { key: 'consumo-venta', label: 'Consumo por Venta', icon: '🍔', roles: ['admin', 'superadmin', 'ejecutivo'] },
      // Compra de vegetales por sucursal y día (lo registra la cajera en el Corte Z). Para Saúl y gerencia.
      { key: 'vegetales', label: 'Vegetales', icon: '🥬', roles: ['admin', 'superadmin', 'ejecutivo'] },
      { key: 'inventario-dash', label: 'Inventario Global', icon: '📦', roles: ['ejecutivo', 'admin'] },
      { key: 'kpi-delivery', label: 'KPI Delivery Propio', icon: '🛵', roles: ['superadmin'] },
    ],
  },
  {
    label: 'Almacén',
    items: [
      { key: 'recepcion-dte', label: 'Recepción (Bandeja DTE)', icon: '📥', roles: ['bodeguero', 'jefe_casa_matriz', 'admin'] },
      { key: 'despacho', label: 'Despacho', icon: '🚚', roles: ['bodeguero', 'jefe_casa_matriz', 'admin'] },
      { key: 'despacho-gps', label: 'GPS y Mandados', icon: '🛵', roles: ['jefe_casa_matriz', 'despachador', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'inventario', label: 'Inventario', icon: '📦', roles: ['bodeguero', 'jefe_casa_matriz', 'admin'] },
      { key: 'historial', label: 'Historial', icon: '📋', roles: ['bodeguero', 'jefe_casa_matriz', 'admin'] },
      { key: 'compras', label: 'Órdenes de Compra', icon: '🛒', roles: ['compras', 'admin'] },
      { key: 'stock-levels', label: 'Stock Mín/Máx', icon: '📊', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo', 'ing_alimentos'] },
      { key: 'inventario-fisico', label: 'Inventario Físico', icon: '📋', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo', 'ing_alimentos'] },
      // Mismo componente que Kardex pero solo con las pestañas de catálogo
      // (ver `soloTabs` en KardexView). Existe para que administrar productos
      // —desactivar, unidades, empaques— no obligue a entrar al Kardex, donde
      // las pestañas de Historial y Ajustes permiten mover stock y registrar
      // mermas. Por eso `ing_alimentos` sí entra acá y no a 'kardex'.
      { key: 'catalogo', label: 'Catálogo de Productos', icon: '🏷️', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo', 'ing_alimentos'] },
      { key: 'kardex', label: 'Kardex', icon: '📒', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo'] },
      { key: 'recepcion-bees', label: 'Recepción BEES', icon: '🥤', roles: ['gerente', 'cajero', 'cajera', 'cocina', 'jefe_casa_matriz', 'admin', 'ejecutivo'] },
      { key: 'transferencias', label: 'Transferencias', icon: '🔁', roles: ['admin', 'ejecutivo', 'superadmin'] },
    ],
  },
  {
    label: 'Supply Chain',
    items: [
      { key: 'conteo', label: 'Conteo Nocturno', icon: '🌙', roles: ['cocina', 'gerente', 'admin', 'ejecutivo'] },
      { key: 'inventario-sucursal', label: 'Inventario x Sucursal', icon: '📦', roles: ['cocina', 'gerente', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin', 'ing_alimentos'] },
      { key: 'recepcion-sucursal', label: 'Recepción Compra (Sucursal)', icon: '🧾', roles: ['cocina', 'gerente', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'mis-pedidos', label: 'Mis Pedidos', icon: '📦', roles: ['gerente', 'cocina', 'admin', 'ejecutivo', 'jefe_casa_matriz'] },
      { key: 'proyeccion', label: 'Proyección y Ventas', icon: '📈', roles: ['gerente', 'cocina', 'admin', 'ejecutivo', 'superadmin', 'jefe_casa_matriz'] },
      { key: 'entregas', label: 'Confirmar Entregas', icon: '✅', roles: ['despachador', 'motorista', 'motorista_interno', 'domicilios', 'gerente', 'cocina', 'admin', 'ejecutivo'] },
    ],
  },
  {
    label: 'KPI Despacho a Motoristas',
    items: [
      { key: 'mi-ruta', label: 'Mi Ruta de Despacho', icon: '🚚', roles: ['despachador', 'motorista'] },
      { key: 'kpi-reparto', label: 'KPI de Reparto', icon: '⏱️', roles: ['jefe_casa_matriz', 'produccion', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'despacho-operativo', label: 'Operación Despacho', icon: '📦', roles: ['jefe_casa_matriz', 'produccion'] },
    ],
  },
  {
    label: 'Admin',
    items: [
      { key: 'admin', label: 'Dashboard de Cierres', icon: '⚙️', roles: ['admin'] },
      { key: 'incidentes', label: 'Incidentes', icon: '🚨', roles: ['gerente', 'admin'] },
      { key: 'cancelaciones', label: 'Cancelaciones', icon: '↩️', roles: ['gerente', 'ejecutivo', 'admin', 'superadmin'] },
      { key: 'resultados-delivery', label: 'Resultados Delivery', icon: '⭐', roles: ['gerente', 'ejecutivo', 'admin', 'superadmin'] },
      // 8-dic-2026: mes de prueba (diciembre). Para que cada gerente vea su tienda, agregar 'gerente' a roles.
      { key: 'kpi-gerentes-delivery', label: 'KPIs gerentes delivery', icon: '🏆', roles: ['ejecutivo', 'admin', 'superadmin'] },
    ],
  },
  {
    label: 'Producción',
    items: [
      // Quién entró, quién salió, qué imprimió cada uno y de qué ya registró insumos. (4-oct-2026)
      { key: 'turno-cm', label: 'Turno de Casa Matriz', icon: '📋', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'cebolla-dia', label: 'Cebolla del día', icon: '🧅', roles: ['jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'recetas', label: 'Recetas / BOM', icon: '📖', roles: ['admin', 'ejecutivo', 'jefe_casa_matriz', 'ing_alimentos'] },
      { key: 'costeo', label: 'Costeo / Márgenes', icon: '💰', roles: ['admin', 'ejecutivo', 'jefe_casa_matriz', 'ing_alimentos'] },
      { key: 'produccion', label: 'Producción Diaria', icon: '🏭', roles: ['ejecutivo', 'produccion', 'jefe_casa_matriz', 'admin', 'ing_alimentos'] },
      { key: 'incidentes-cm', label: 'Incidentes CM', icon: '🚨', roles: ['ejecutivo', 'produccion', 'jefe_casa_matriz', 'admin', 'ing_alimentos'] },
      { key: 'devoluciones', label: 'Devoluciones', icon: '🔄', roles: ['ejecutivo', 'produccion', 'jefe_casa_matriz', 'gerente', 'cocina', 'admin', 'ing_alimentos'] },
      { key: 'bpm-chili', label: 'Control BPM · Chili', icon: '🌶️', roles: ['produccion', 'ing_alimentos', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      // Lo que administra Calidad (Mauricio): equipos y calibración, químicos y
      // rangos, color de esponja por área, causas/acciones de desvío. (14-sep-2026)
      { key: 'bpm-parametros', label: 'Parámetros BPM · Calidad', icon: '🧪', roles: ['ing_alimentos', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'carne-boleado', label: 'Mezclado y boleado', icon: '🥩', roles: ['produccion', 'ing_alimentos', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'bpm-temperatura', label: 'Temperatura · Carne boleada', icon: '🌡️', roles: ['produccion', 'ing_alimentos', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      // Protocolo de apertura — abierto a todas las sucursales (9-sep-2026).
      // Quién ve cada pantalla lo dice permisos_rol en la base; los `roles` de
      // acá son el respaldo. Qué sucursal puede tocar cada persona lo decide
      // protocolo_permisos + su rol, no el menú.
      { key: 'protocolo-apertura', label: 'Protocolo de apertura', icon: '🌅', roles: ['cocina', 'cajera', 'cajero', 'tablet', 'mesero', 'produccion', 'empleado', 'gerente', 'admin', 'ejecutivo', 'superadmin', 'jefe_casa_matriz'] },
      { key: 'protocolo-editor', label: 'Editar el protocolo', icon: '✏️', roles: ['gerente', 'admin', 'ejecutivo', 'superadmin'] },
      // PIN de la gente de la propia sucursal. Cada consulta pide el PIN propio y queda en bitácora.
      { key: 'protocolo-equipo', label: 'Mi equipo · PIN', icon: '🔑', roles: ['gerente', 'admin', 'ejecutivo', 'superadmin'] },
    ],
  },
  {
    label: 'Finanzas',
    items: [
      { key: 'finanzas-ai', label: 'Finanzas AI', icon: '💰', roles: ['ejecutivo', 'superadmin'] },
      { key: 'kpi-ventas-totales', label: 'KPI Ventas Totales · BEP', icon: '💰', roles: ['admin', 'superadmin', 'ejecutivo', 'gerente'] },
      { key: 'finanzas-dashboard', label: 'Dashboard Financiero', icon: '📊', roles: ['ejecutivo', 'superadmin'] },
      // "DTEs" a secas se confundía con los emitidos. Estos son los de COMPRA.
      { key: 'dtes', label: 'DTEs de Compra', icon: '🧾', roles: ['ejecutivo', 'admin', 'superadmin', 'contador'] },
      // Los que Freakie le emite a Hacienda. Sin `contador`: la vista pasa por
      // el gate de finanzas, que solo deja entrar a admin/ejecutivo/superadmin,
      // así que ofrecérsela sería mandarlo a un error de sesión.
      { key: 'dtes-emitidos', label: 'DTEs Emitidos · Facturar', icon: '🧾', roles: ['ejecutivo', 'admin', 'superadmin', 'eventos'] },
      { key: 'clientes-facturacion', label: 'Clientes de Facturación', icon: '👤', roles: ['ejecutivo', 'admin', 'superadmin', 'contador', 'eventos'] },
      { key: 'libros-contables', label: 'Libros Contables', icon: '📒', roles: ['ejecutivo', 'admin', 'superadmin', 'contador'] },
      { key: 'gastos', label: 'Gastos de Caja', icon: '💸', roles: ['ejecutivo', 'contador', 'admin'] },
      { key: 'conciliacion', label: 'Conciliación', icon: '🏦', roles: ['ejecutivo', 'contador', 'admin'] },
      { key: 'banco', label: 'BancoView (Conciliación)', icon: '🏦', roles: ['ejecutivo', 'superadmin'] },
      { key: 'dte-mapeo', label: 'Mapeo DTE → Catálogo', icon: '🔗', roles: ['ejecutivo', 'admin'] },
      { key: 'rentabilidad', label: 'Rentabilidad x Sucursal', icon: '💹', roles: ['ejecutivo', 'admin'] },
      { key: 'pagos-proveedor', label: 'Pagos & CxP', icon: '💰', roles: ['ejecutivo', 'superadmin'] },
      // Compras HQ (25-nov-2026): gasto, proveedores y sugerencias de ahorro.
      // No confundir con 'compras' (Órdenes de Compra, en Almacén).
      { key: 'compras-hq', label: 'Compras', icon: '🛒', roles: ['admin', 'ejecutivo', 'superadmin'] },
    ],
  },
  {
    label: 'Eventos',
    items: [
      { key: 'eventos-mapa', label: 'Eventos · Mapa', icon: '🎪', roles: ['eventos', 'ejecutivo', 'jefe_casa_matriz', 'admin', 'superadmin'] },
      { key: 'eventos', label: 'Eventos', icon: '🎪', roles: ['eventos', 'ejecutivo', 'admin', 'superadmin', 'jefe_casa_matriz'] },
    ],
  },
  {
    label: 'Delivery',
    items: [
      // Recontactar clientes de domicilio por WhatsApp + meta de pedidos (Karina, M001)
      // Cupones de regalo con motivo (30-nov-2026, Cesar): 1 uso, 30 días, caja y web
      { key: 'cupones', label: 'Cupones de regalo', icon: '🎟️', roles: ['gerente', 'rrhh', 'admin', 'ejecutivo', 'superadmin', 'jefe_casa_matriz'] },
      // Reportes de motoristas (1-dic-2026, Jose): mandados, km mal, fuera de horario → aprueba el jefe
      { key: 'reportes-motoristas', label: 'Reportes de motoristas', icon: '🙋', roles: ['gerente', 'jefe_casa_matriz', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'clientes-domicilio', label: 'Clientes Domicilio', icon: '💬', roles: ['domicilios', 'gerente', 'admin', 'ejecutivo', 'superadmin'] },
      { key: 'delivery', label: 'Panel Delivery', icon: '🛵', roles: ['ejecutivo', 'despachador', 'domicilios', 'motorista', 'motorista_interno', 'gerente', 'admin'] },
    ],
  },
  {
    label: 'RRHH / Planilla',
    items: [
      { key: 'rrhh', label: 'Recursos Humanos', icon: '👥', roles: ['ejecutivo', 'rrhh', 'admin'] },
      { key: 'horarios', label: 'Horarios', icon: '📅', roles: ['ejecutivo', 'rrhh', 'admin', 'gerente', 'cocina', 'jefe_casa_matriz'] },
      { key: 'planilla', label: 'Nómina / Planilla', icon: '💵', roles: ['ejecutivo', 'rrhh', 'contador', 'admin'] },
      { key: 'planilla-sucursal', label: 'Mi planilla', icon: '📊', roles: ['gerente', 'jefe_casa_matriz', 'ejecutivo', 'rrhh', 'admin', 'superadmin'] },
      { key: 'validacion-planilla', label: 'Validación Planilla', icon: '✅', roles: ['ejecutivo', 'rrhh', 'admin'], users: ['c67b81a8-d9d3-4be7-9e7b-daf7114f4331', '2ed69499-4ad4-4cee-b827-aac250e25125'] },
      { key: 'recibos-digitales', label: 'Recibos Digitales', icon: '🧾', roles: ['ejecutivo', 'rrhh', 'contador', 'admin'] },
      { key: 'amonestaciones', label: 'Amonestaciones', icon: '⚖️', roles: ['ejecutivo', 'rrhh', 'admin', 'gerente'] },
      // Alta de gente de piso con su PIN, en cualquier sucursal. Solo puestos
      // de operario y caja: la lista de roles la impone la base, no el menú.
      { key: 'usuarios-pin', label: 'Crear PIN de operario', icon: '🔑', roles: ['ejecutivo', 'rrhh', 'admin', 'superadmin'] },
      { key: 'propinas', label: 'Propinas Mensuales', icon: '💰', roles: ['ejecutivo', 'superadmin'] },
    ],
  },
  {
    label: 'Marketing',
    items: [
      { key: 'marketing', label: 'Analytics Redes', icon: '📱', roles: ['ejecutivo', 'marketing', 'admin'] },
      { key: 'media', label: 'Media', icon: '🖼️', roles: ['ejecutivo', 'marketing', 'admin'] },
      { key: 'freakie-flow', label: 'Freakie Flow', icon: '📅', roles: ['ejecutivo', 'marketing', 'admin'] },
      // 🧪 Prototipo del juego de la rifa (5-dic-2026): solo Cesar
      { key: 'lab-freakie-city', label: '🧪 Juego rifa (prueba)', icon: '🎮', roles: ['ejecutivo'], users: ['0a0ad760-38af-43a3-abc0-add9b4c53258'] },
    ],
  },
  {
    label: 'Herramientas',
    items: [
      { key: 'quanto-upload', label: 'Importar QUANTO', icon: '📤', roles: ['admin', 'superadmin', 'ejecutivo'] },
    ],
  },
  {
    label: 'Super Admin',
    items: [
      { key: 'superadmin-panel', label: 'Panel Super Admin', icon: '🛡️', roles: ['superadmin', 'ejecutivo'] },
      { key: 'plan-maestro', label: 'Plan Maestro IA', icon: '🧩', roles: ['superadmin', 'ejecutivo'] },
    ],
  },
]
