-- CxP — reglas por proveedor, tanda 2 + corte general al 31-ago-2026 (8-dic-2026, con Jose)
-- 1) metodo / condicion pasan a nullable: los proveedores del corte general todavía no tienen regla acordada
--    (null = "sin definir", no "transferencia a crédito").
-- 2) cxp_corte_aplicar también cierra las notas de crédito (tipo 05) emitidas hasta el corte: si todo lo
--    anterior está saldado, la NC ya se aplicó. Queda en cxp_corte_log con motivo 'NC aplicada · …'.
-- 3) Reglas acordadas 11–18 y 20, compras de caja de sucursal (auto_pagado) y corte general (todo lo emitido
--    hasta el 31-ago-2026 se da por pagado) para el resto de NIT con saldo.
-- 4) Cuentas destino que faltaban (Metrocentro, Bolca en Banco Agrícola) y los 2 préstamos de PedidosYa.
-- Reversible por proveedor con cxp_corte_revertir(nit).
set local lock_timeout = '5s';

alter table public.proveedor_reglas_pago alter column metodo drop not null, alter column metodo drop default;
alter table public.proveedor_reglas_pago alter column condicion drop not null, alter column condicion drop default;

create or replace function public.cxp_corte_aplicar(p_nit text)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare r record; v_hasta date; c record; v_n int := 0; v_nc int := 0; v_monto numeric := 0; v_antes numeric;
begin
  select * into r from public.proveedor_reglas_pago where proveedor_nit = p_nit;
  if r.proveedor_nit is null then raise exception 'No hay regla para el NIT %', p_nit; end if;
  v_hasta := case when r.auto_pagado then (now() at time zone 'America/El_Salvador')::date else r.pagado_hasta end;
  if v_hasta is null then return jsonb_build_object('facturas', 0, 'monto', 0); end if;

  for c in select id, monto_total, coalesce(total_pagado,0) tp, coalesce(pago_manual,0) pm,
                  (coalesce(tipo_dte,'') = '05') es_nc
             from public.compras_dte
            where proveedor_nit = p_nit and fecha_emision <= v_hasta
              and estado_pago <> 'pagado' and monto_total > 0
              and not coalesce(invalidado,false)
            for update loop
    v_antes := c.pm;
    update public.compras_dte set estado_pago = 'pagado' where id = c.id;   -- la guardia ajusta pago_manual
    insert into public.cxp_corte_log (compras_dte_id, proveedor_nit, pago_manual_antes, pago_manual_despues, saldo_cerrado, motivo)
    select c.id, p_nit, v_antes, d.pago_manual, round(c.monto_total - c.tp, 2),
           case when c.es_nc then 'NC aplicada · ' else '' end ||
           case when r.auto_pagado then 'auto: ' || coalesce(r.metodo, '?') else 'corte hasta ' || v_hasta end
      from public.compras_dte d where d.id = c.id;
    if c.es_nc then v_nc := v_nc + 1; v_monto := v_monto - (c.monto_total - c.tp);
    else v_n := v_n + 1; v_monto := v_monto + (c.monto_total - c.tp); end if;
  end loop;
  return jsonb_build_object('facturas', v_n, 'notas_credito', v_nc, 'monto', round(v_monto, 2), 'hasta', v_hasta);
end $$;
revoke all on function public.cxp_corte_aplicar(text) from public, anon, authenticated;

-- ── Reglas acordadas (tanda 2) ─────────────────────────────────────────────────────────────────────────
insert into public.proveedor_reglas_pago
  (proveedor_nit, proveedor_nombre, tipo, metodo, condicion, plazo_dias, dia_pago, agrupa_ccf, cuenta_destino, pagado_hasta, notas, actualizado_por)
values
  ('06142403810012', 'Embutidos de El Salvador', 'producto', 'transferencia', 'credito', null, null, false, null, date '2026-11-16',
   'Pendiente desde la del 17-nov-2026 por $2,907.00 (control 10344).', 'Jose (chat 8-dic)'),
  ('06140507141020', 'Industrias Cárnicas Pinelli', 'producto', 'transferencia', 'credito', 8, null, false, 'BAC 201059557', date '2026-11-11',
   'Crédito 8 días. Pendiente desde el CCF 1194 (12-nov-2026) en adelante.', 'Jose (chat 8-dic)'),
  ('96422206810012', 'Tropigas (gas sucursales)', 'servicio', 'transferencia', 'credito', null, null, false, null, date '2026-08-31',
   'Gas de Cafetalón, PM Soyapango y PM Usulután: transferencia. Venecia a veces se paga de caja. Saldo a revisar desde 1-sep.', 'Jose (chat 8-dic)'),
  ('06141905991030', 'Unigas (gas Lourdes)', 'servicio', 'transferencia', 'credito', null, null, false, null, date '2026-08-31',
   'Gas de Lourdes, por transferencia. Saldo a revisar desde 1-sep.', 'Jose (chat 8-dic)'),
  ('06140402570019', 'Empresa Salv. de Servicios Eléctricos (alquiler Paseo Venecia)', 'alquiler', 'transferencia', 'credito', null, 'mensual', false, null, date '2026-11-04',
   'Es el alquiler de Paseo Venecia. Se debe noviembre (factura del 5-nov) y queda abierta la de diciembre (4-dic).', 'Jose (chat 8-dic)'),
  ('06140902840024', 'Lácteos del Corral', 'producto', 'transferencia', 'credito', 15, null, false, 'BAC 200053254', date '2026-11-09',
   'Crédito 15 días. Pendiente desde el CCF 147808 (10-nov-2026).', 'Jose (chat 8-dic)'),
  ('06143004151035', 'Empaques Ecológicos', 'producto', 'transferencia', 'credito', 30, null, false, 'BAC 201099520', date '2026-12-08',
   'Crédito 30 días. Todo pagado al día al 8-dic-2026.', 'Jose (chat 8-dic)'),
  ('06140109750022', 'Bolca', 'producto', 'transferencia', 'credito', 8, null, false, 'Banco Agrícola 5420023847', date '2026-12-02',
   'Crédito 8 días. Se debe solo la última: CCF 3537 del 3-dic-2026 ($913.88).', 'Jose (chat 8-dic)'),
  ('06141403231015', 'Plaza Mundo Usulután (Fondo Titularizadora Atlántida)', 'alquiler', 'transferencia', 'credito', null, 'mensual', false, null, date '2026-11-30',
   'Alquiler PM Usulután. Solo se debe diciembre.', 'Jose (chat 8-dic)'),
  ('06142410840014', 'DIVE (alquiler Cafetalón)', 'alquiler', 'transferencia', 'credito', null, 'mensual', false, null, date '2026-11-30',
   'Alquiler de Cafetalón. Solo se debe diciembre.', 'Jose (chat 8-dic)')
on conflict (proveedor_nit) do update set
  proveedor_nombre = excluded.proveedor_nombre, tipo = excluded.tipo, metodo = excluded.metodo, condicion = excluded.condicion,
  plazo_dias = excluded.plazo_dias, dia_pago = excluded.dia_pago, cuenta_destino = excluded.cuenta_destino,
  pagado_hasta = excluded.pagado_hasta, notas = excluded.notas, actualizado_por = excluded.actualizado_por, updated_at = now();

update public.proveedor_reglas_pago
   set notas = notas || ' Sep: se pagó $5,585.04 contra factura de $5,885.04 = descuento acordado de $300.', updated_at = now()
 where proveedor_nit = '12022510570014' and notas not like '%descuento acordado%';

-- ── Compras de caja de sucursal: se pagan al comprar (auto_pagado). Si sale un pago en el estado de cuenta, se aplica a mano.
insert into public.proveedor_reglas_pago (proveedor_nit, proveedor_nombre, tipo, metodo, condicion, auto_pagado, notas, actualizado_por)
select c.proveedor_nit, max(c.proveedor_nombre), 'gasto_caja', 'caja_sucursal', 'contado', true,
       'Compra de caja de sucursal: se paga al momento. Si aparece en el estado de cuenta, se aplica a mano.', 'Jose (chat 8-dic)'
  from public.compras_dte c
 where c.proveedor_nit in (
         '06141101690011',  -- Calleja
         '06143107971090',  -- Operadora del Sur
         '06140410021046',  -- Grupo 3 Inversiones
         '06140108580017',  -- Freund
         '02101911710016',  -- Almacenes Vidri
         '06142307091063',  -- Centroamérica Comercial
         '06141412921024',  -- Inversiones Vida
         '07151911560017',  -- Carlos Ernesto Serrano Siguenza
         '09040412560016',  -- Noé Alberto Guillén
         '06142603840036',  -- Aranda
         '06091308731011')  -- Florence Liseth Alfaro
 group by c.proveedor_nit
on conflict (proveedor_nit) do nothing;

-- ── Corte general: todo lo emitido hasta el 31-ago-2026 está pagado, para el resto de NIT con saldo ────────
insert into public.proveedor_reglas_pago (proveedor_nit, proveedor_nombre, pagado_hasta, notas, actualizado_por)
select c.proveedor_nit, max(c.proveedor_nombre), date '2026-08-31',
       'Corte general: lo emitido hasta el 31-ago-2026 se da por pagado. Regla de pago sin definir.', 'Jose (chat 8-dic)'
  from public.compras_dte c
 where c.estado_pago <> 'pagado' and c.monto_total > 0 and not coalesce(c.invalidado, false)
   and coalesce(c.proveedor_nit, '') <> ''
   and not exists (select 1 from public.proveedor_reglas_pago r where r.proveedor_nit = c.proveedor_nit)
 group by c.proveedor_nit
on conflict (proveedor_nit) do nothing;

-- ── Cuentas destino que faltaban ───────────────────────────────────────────────────────────────────────
insert into public.cuentas_bancarias_terceros (cuenta_numero, banco, nombre_titular, relacion_tipo, proveedor_id, alias, notas)
select v.cuenta, v.banco, v.titular, 'proveedor', v.prov, v.alias, v.notas
  from (values
    ('200020295', 'BAC', 'METROCENTRO S.A. DE C.V.', null::uuid,
     array['200020295', 'TEF A : 200020295', 'METROCENTRO'], 'Alquiler Metrocentro (Jose, 8-dic-2026)'),
    ('5420023847', 'Banco Agrícola', 'BOLCA S.A. DE C.V.', '49f36bab-72fb-4625-91e2-23794e7869bb'::uuid,
     array['5420023847', 'TEF A : 5420023847', 'BOLCA'], 'Cuenta de Bolca en Banco Agrícola (Jose, 8-dic-2026)')
  ) as v(cuenta, banco, titular, prov, alias, notas)
 where not exists (select 1 from public.cuentas_bancarias_terceros t where t.cuenta_numero = v.cuenta);

-- ── Préstamos de PedidosYa (se descuentan de la liquidación semanal) ───────────────────────────────────
-- Fechas de desembolso estimadas: próximo débito 15-dic-2026, 11/24 y 7/24 cuotas pagadas → 1.ª cuota el
-- 29-sep y el 27-oct respectivamente. Cuota conjunta $2,219.08/semana (≈ $1,109.54 cada uno).
insert into public.prestamos (institucion, monto, fecha, tipo, notas, activo)
select v.inst, 25000, v.fecha, 'prestamo', v.notas, true
  from (values
    ('PedidosYa (Delivery Hero) #1096068', date '2026-09-22',
     'Préstamo PeYa ID 1096068: $25,000 en 24 cuotas semanales (~$1,109.54), descontadas de la liquidación de PeYa. 11/24 pagadas al 8-dic-2026. Fecha de desembolso estimada.'),
    ('PedidosYa (Delivery Hero) #1103307', date '2026-10-20',
     'Préstamo PeYa ID 1103307: $25,000 en 24 cuotas semanales (~$1,109.54), descontadas de la liquidación de PeYa. 7/24 pagadas al 8-dic-2026. Fecha de desembolso estimada.')
  ) as v(inst, fecha, notas)
 where not exists (select 1 from public.prestamos p where p.institucion = v.inst);

-- ── Aplicar el corte a todas las reglas ────────────────────────────────────────────────────────────────
select public.cxp_corte_aplicar(proveedor_nit) from public.proveedor_reglas_pago order by proveedor_nit;
