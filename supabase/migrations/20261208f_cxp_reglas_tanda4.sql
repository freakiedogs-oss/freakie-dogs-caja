-- CxP — reglas por proveedor, tanda 4 (respuestas 38 y 45–60 de Jose, 8-dic-2026) + préstamos
-- Textufil (alquiler Plaza Integración): el corte general había cerrado junio y agosto, pero se debe desde
-- junio → se revierte su corte y se vuelve a aplicar hasta el 31-may.
set local lock_timeout = '5s';

with v(nit, nombre, tipo, metodo, condicion, plazo, dia, auto, hasta, notas) as (values
  ('06142903171031', 'Inversiones y Desarrollo San Cristóbal', 'producto', null, 'contado', null::int, null, false, date '2026-12-08',
   'Compras puntuales. Todo pagado.'),
  ('06141209231047', 'Remodelación, Construcción y Servicios (limpieza)', 'servicio', null, null, null, null, false, date '2026-12-08',
   'Proveedor de limpieza. Todo pagado al 8-dic-2026.'),
  ('06142901001031', 'Frozca (servilletas)', 'producto', 'transferencia', 'credito', 15, null, false, date '2026-11-25',
   'Crédito 15 días. Pendiente más vieja: 5331 por $932.25 (26/27-nov-2026).'),
  ('06142008011037', 'Comercializadora Interamericana (Pepsi)', 'producto', 'transferencia', 'contado', null, null, true, null,
   'Pepsi: contra entrega por transferencia, siempre al día.'),
  ('06142211860013', 'Patronic', 'producto', null, 'contado', null, null, true, null,
   'Contra entrega. Todo pagado.'),
  ('06142603211163', 'Garabato', 'producto', 'transferencia', 'contado', null, null, true, null,
   'Contra entrega por transferencia, 0 deuda.'),
  ('06141811710039', 'Textufil (alquiler Plaza Integración)', 'alquiler', 'transferencia', 'credito', null, 'mensual', false, date '2026-05-31',
   'Alquiler + mantenimiento local 12 Plaza Integración. Se debe desde junio-2026. Faltan facturas de may/jul/oct/nov/dic en compras_dte.'),
  ('06143006231060', 'Supply Company', 'producto', null, 'contado', null, null, true, null,
   'Contra entrega, 0 deuda.'),
  ('03150512091019', 'Los Quesos de Oriente', 'producto', null, 'contado', null, null, true, null,
   'Contra entrega, 0 deuda.'),
  ('06152804961026', 'Claudia Verónica Orellana Chávez', 'producto', null, null, null, null, false, date '2026-12-08',
   'Último pago: $915.30 (CCF 0018, 30-nov). Todo pagado.'),
  ('06141810840067', 'Industrias Gráficas Vimtaza', 'producto', 'transferencia', 'credito', 30, null, false, date '2026-10-06',
   'Crédito 30 días. Pendiente el último CCF (7-oct-2026).'),
  ('06141609911314', 'Esaú Escobar Ramos (Excon, control de plagas)', 'servicio', null, null, null, null, false, date '2026-12-08',
   'Excon, control de plagas. Al día al 8-dic-2026.'),
  ('06142709221028', 'Frío Express', 'producto', null, 'contado', null, null, false, date '2026-12-08',
   'Compra puntual, pagada.'),
  ('06142012021047', 'Multicongelados (papa waffle)', 'producto', 'transferencia', 'credito', null, null, false, date '2026-11-29',
   'Pendiente CCF 1464 por $451.75 (30-nov-2026).'),
  ('06140402231040', 'AC Investment', 'producto', null, null, null, null, false, date '2026-12-08',
   'Todo pagado al 8-dic-2026.')
)
insert into public.proveedor_reglas_pago
  (proveedor_nit, proveedor_nombre, tipo, metodo, condicion, plazo_dias, dia_pago, auto_pagado, pagado_hasta, notas, actualizado_por)
select nit, nombre, tipo, metodo, condicion, plazo, dia, auto, hasta, notas, 'Jose (chat 8-dic)' from v
on conflict (proveedor_nit) do update set
  proveedor_nombre = excluded.proveedor_nombre, tipo = excluded.tipo, metodo = excluded.metodo, condicion = excluded.condicion,
  plazo_dias = excluded.plazo_dias, dia_pago = excluded.dia_pago, auto_pagado = excluded.auto_pagado,
  pagado_hasta = excluded.pagado_hasta, notas = excluded.notas, actualizado_por = excluded.actualizado_por, updated_at = now();

select public.cxp_corte_revertir('06141811710039');

-- Préstamos: Caja de Crédito San Martín fue uno solo (fila duplicada) y ya lo pagó el decreciente del Agrícola.
update public.prestamos set activo = false,
       notas = coalesce(notas || ' · ', '') || 'Pagado con el crédito decreciente de $350K de Banco Agrícola (Jose, 8-dic-2026).'
 where id = '713943d4-6d12-4464-8f04-c6b78ff02a59' and activo;
update public.prestamos set activo = false,
       notas = coalesce(notas || ' · ', '') || 'DUPLICADO de 713943d4: fue un solo préstamo (Jose, 8-dic-2026).'
 where id = '46eda1cf-4dd0-4b22-a684-b16b2f064095' and activo;
-- Óptima: el de $31,356 (mar-2026) subió a $50K, cuota $1,810.
update public.prestamos set monto = 50000,
       notas = coalesce(notas || ' · ', '') || 'Subió de $31,356.23 a $50,000; cuota $1,810, al día al 8-dic-2026 (Jose).'
 where id = '93243f58-9122-4226-9730-0addace1c478' and monto <> 50000;

select public.cxp_corte_aplicar(proveedor_nit) from public.proveedor_reglas_pago order by proveedor_nit;
