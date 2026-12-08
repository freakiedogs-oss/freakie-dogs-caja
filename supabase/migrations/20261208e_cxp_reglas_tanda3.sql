-- CxP — reglas por proveedor, tanda 3 (respuestas 19–44 de Jose, 8-dic-2026)
-- 1) cxp_corte_factura(id, motivo): da por pagada UNA factura (excepción a la regla por fecha), con log →
--    cxp_corte_revertir(nit) también la deshace.
-- 2) Reglas 19–44 (menos 38 y 42, que Jose no sabe) y Tropigas/Unigas: quedan vivas solo las 2 últimas.
-- 3) Cuentas destino de Venta de Productos Alimenticios y Hasgar; préstamos de Banco Agrícola.
set local lock_timeout = '5s';

create or replace function public.cxp_corte_factura(p_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare c record;
begin
  select id, proveedor_nit, monto_total, coalesce(total_pagado,0) tp, coalesce(pago_manual,0) pm, estado_pago
    into c from public.compras_dte where id = p_id for update;
  if c.id is null then raise exception 'Factura no encontrada'; end if;
  if c.estado_pago = 'pagado' then return jsonb_build_object('ya_pagada', true); end if;
  update public.compras_dte set estado_pago = 'pagado' where id = c.id;
  insert into public.cxp_corte_log (compras_dte_id, proveedor_nit, pago_manual_antes, pago_manual_despues, saldo_cerrado, motivo)
  select c.id, c.proveedor_nit, c.pm, d.pago_manual, round(c.monto_total - c.tp, 2), p_motivo
    from public.compras_dte d where d.id = c.id;
  return jsonb_build_object('cerrada', round(c.monto_total - c.tp, 2));
end $$;
revoke all on function public.cxp_corte_factura(uuid, text) from public, anon, authenticated;

-- upsert de reglas: (nit, nombre, tipo, metodo, condicion, plazo, dia_pago, cuenta, auto, hasta, activo, notas)
with v(nit, nombre, tipo, metodo, condicion, plazo, dia, cuenta, auto, hasta, activo, notas) as (values
  ('06143101550016', 'Banco Agrícola (intereses préstamos)', 'financiero', 'descuento_automatico', 'contado', null::int, null, null, true, null::date, true,
   'Intereses de los préstamos: el banco los cobra solo al hacer el desembolso. Rotativo $100K al 8 % (rotó los primeros 6 meses al 7-dic-2026) y decreciente $350K (pagó a la Caja de Crédito San Martín, préstamo de la casa).'),
  ('96422206810012', 'Tropigas (gas sucursales)', 'servicio', 'transferencia', 'credito', null, null, null, false, date '2026-12-07', true,
   'Gas de Cafetalón, PM Soyapango y PM Usulután: transferencia. Venecia a veces de caja. Se deben máximo 2 facturas: quedan vivas las 2 últimas; si alguna ya está pagada, se marca a mano.'),
  ('06141905991030', 'Unigas (gas Lourdes)', 'servicio', 'transferencia', 'credito', null, null, null, false, date '2026-11-18', true,
   'Gas de Lourdes, transferencia. Se deben máximo 2 facturas: quedan vivas las 2 últimas; si alguna ya está pagada, se marca a mano.'),
  ('06141909191089', 'Venta de Productos Alimenticios', 'producto', 'transferencia', 'credito', 7, 'semanal', 'BAC 201257789', false, date '2026-11-29', true,
   'Pago semanal. La no pagada más vieja es la 0836 por $201.37 del 30-nov-2026 (control 17213).'),
  ('06140809001065', 'DEICE (alquiler PM Soyapango)', 'alquiler', 'transferencia', 'credito', null, 'mensual', null, false, date '2026-11-30', true,
   'Alquiler de PM Soyapango. Solo se debe diciembre.'),
  ('02101510610023', 'Flora Imelda Rodríguez Menéndez (pan hot dog)', 'producto', 'transferencia', 'contado', null, null, null, true, null, true,
   'Pan de hot dog: se paga por transferencia antes de recibir.'),
  ('06140509031051', 'Hasgar (alquiler Olímpica)', 'alquiler', 'transferencia', 'credito', null, 'mensual', 'BAC 200321602', false, date '2026-08-31', true,
   'Alquiler de Olímpica. Último mes pagado: agosto. Se deben varios meses; el local no se ha abierto.'),
  ('07022610161021', 'Orantes Pineda Alimentos (verduras)', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-11-20', true,
   'Verduras. Últimas pagadas: 0513, 0525 y 0543 (20-nov-2026).'),
  ('06142603011113', 'PIMI', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-10-05', true,
   'Solo la última está pendiente (6-oct-2026).'),
  ('06143001091015', 'Óptima (préstamo $50K)', 'financiero', 'transferencia', 'credito', null, 'mensual', null, false, date '2026-12-08', true,
   'Préstamo de $50K, cuota de $1,810. Al día al 8-dic-2026.'),
  ('06140409870045', 'Plásticos Diversos', 'producto', null, 'contado', null, null, null, true, null, true,
   'Se paga contra entrega: siempre al día.'),
  ('05111609141012', 'Indupalma', 'producto', null, 'contado', null, null, null, true, null, true,
   'Contra factura. Ya no se le compra; puede haber compras eventuales. Todo pagado.'),
  ('06141611951013', 'Distribuidora de Electricidad Del Sur (luz Casa Matriz)', 'servicio', null, 'credito', null, 'mensual', null, false, date '2026-11-30', true,
   'Electricidad de Casa Matriz. Pagado hasta noviembre.'),
  ('06140609840012', 'Distribuidora Europea', 'producto', 'transferencia', 'credito', 30, null, null, false, date '2026-10-27', true,
   'Crédito 30 días. Se debe la última (28-oct-2026).'),
  ('06140403131057', 'Merinsa', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-11-16', true,
   'Pendiente más vieja: 2621 por $423.75 (17-nov-2026).'),
  ('06141710081063', 'Energía San Rafael (luz food courts)', 'servicio', null, 'credito', null, 'mensual', null, false, date '2026-11-30', true,
   'Electricidad de los food courts de PM Soyapango y PM Usulután. Pagado hasta noviembre.'),
  ('06232605261086', 'Dicrigo Empaques', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-12-06', true,
   'Solo la última pendiente (7-dic-2026).'),
  ('06141207971019', 'Autofácil (cuota camiones)', 'financiero', null, 'credito', null, 'mensual', null, false, date '2026-12-08', true,
   'Cuota de los camiones. Al día al 8-dic-2026.'),
  ('06142602101020', 'Tecnispice', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-11-30', true,
   'Las dos últimas pendientes (1-dic y 7-dic-2026).'),
  ('06140811730039', 'Robertoni', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-11-30', true,
   'Solo la última pendiente (1-dic-2026).'),
  ('10102112591015', 'Urbina de Umaña, Simona Aracely', 'producto', null, null, null, null, null, false, date '2026-12-08', false,
   'Todo pagado. Ya no se le compra.'),
  ('06141810901033', 'Adince (mantenimiento PM Soyapango)', 'alquiler', 'transferencia', 'credito', null, 'mensual', null, false, date '2026-11-30', true,
   'Mantenimiento de PM Soyapango, parte del alquiler. Igual que DEICE: se debe solo diciembre (a confirmar con Jose).'),
  ('07100810781025', 'María Teresa Bautista García (verduras)', 'producto', null, null, null, null, null, false, date '2026-12-08', true,
   'Verduras. Todo pagado al 8-dic-2026.'),
  ('03152110981010', 'Agromarket', 'producto', 'transferencia', 'credito', null, null, null, false, date '2026-10-04', true,
   'Pendiente desde la 2350 del 6-oct-2026 y todas las más recientes.'),
  ('06142412881045', 'Ramírez Escrich, Julio Ernesto (uniformes)', 'producto', null, null, null, null, null, false, date '2026-12-08', true,
   'Camisas de uniformes. Todo pagado.')
)
insert into public.proveedor_reglas_pago
  (proveedor_nit, proveedor_nombre, tipo, metodo, condicion, plazo_dias, dia_pago, cuenta_destino, auto_pagado, pagado_hasta, activo, notas, actualizado_por)
select nit, nombre, tipo, metodo, condicion, plazo, dia, cuenta, auto, hasta, activo, notas, 'Jose (chat 8-dic)' from v
on conflict (proveedor_nit) do update set
  proveedor_nombre = excluded.proveedor_nombre, tipo = excluded.tipo, metodo = excluded.metodo, condicion = excluded.condicion,
  plazo_dias = excluded.plazo_dias, dia_pago = excluded.dia_pago, cuenta_destino = excluded.cuenta_destino,
  auto_pagado = excluded.auto_pagado, pagado_hasta = excluded.pagado_hasta, activo = excluded.activo,
  notas = excluded.notas, actualizado_por = excluded.actualizado_por, updated_at = now();

-- Venta de Productos Alimenticios: la otra del 30-nov ($424.70, control 17212) ya está pagada (la más vieja sin pagar es la 17213).
select public.cxp_corte_factura(id, 'Jose: la no pagada más vieja es la 17213 (30-nov)')
  from public.compras_dte
 where proveedor_nit = '06141909191089' and numero_control like '%000000000017212' and estado_pago <> 'pagado';

insert into public.cuentas_bancarias_terceros (cuenta_numero, banco, nombre_titular, relacion_tipo, alias, notas)
select v.cuenta, 'BAC', v.titular, 'proveedor', v.alias, v.notas
  from (values
    ('201257789', 'VENTA DE PRODUCTOS ALIMENTICIOS S.A. DE C.V.',
     array['201257789', 'TEF A : 201257789', 'VENTA DE PRODUCTOS ALIMENTICIOS'], 'Pago semanal (Jose, 8-dic-2026)'),
    ('200321602', 'HASGAR S.A. DE C.V.',
     array['200321602', 'TEF A : 200321602', 'HASGAR'], 'Alquiler Olímpica (Jose, 8-dic-2026)')
  ) as v(cuenta, titular, alias, notas)
 where not exists (select 1 from public.cuentas_bancarias_terceros t where t.cuenta_numero = v.cuenta);

insert into public.prestamos (institucion, monto, fecha, tipo, notas, activo)
select v.inst, v.monto, v.fecha, 'prestamo_bancario', v.notas, true
  from (values
    ('Banco Agrícola — rotativo', 100000::numeric, date '2026-06-07',
     'Línea rotativa de $100K al 8 %. Rotó los primeros 6 meses al 7-dic-2026 (fecha de inicio estimada). Los intereses se cobran solos al desembolsar.'),
    ('Banco Agrícola — decreciente', 350000::numeric, null::date,
     'Crédito decreciente de $350K con el que se pagó a la Caja de Crédito San Martín (préstamo de la casa). Fecha de desembolso por confirmar con el estado de cuenta.')
  ) as v(inst, monto, fecha, notas)
 where not exists (select 1 from public.prestamos p where p.institucion = v.inst);

select public.cxp_corte_aplicar(proveedor_nit) from public.proveedor_reglas_pago order by proveedor_nit;
