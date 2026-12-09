-- Liquidez — Pagos & CxP → 📊 Dashboard (9-dic-2026, pedido de Jose)
-- Una sola función que arma todo desde las tablas que ya existen (sin copias):
--   caja        = saldo del BAC Principal según el último estado de cuenta importado (bank_transacciones.balance)
--   ventas      = POS (v_ventas_sucursal_diario): mes en curso + proyección al cierre por día de la semana
--   ritmo       = últimas 8 semanas del estado de cuenta, clasificado en grupos (v_liquidez_movimientos)
--   CxP         = v_cxp_facturas; vence = emisión + plazo de proveedor_reglas_pago cuando hay regla
--   proyección  = 6 semanas: + depósitos de venta (promedio por día de la semana) − salidas de ritmo
--                 (sin planilla) − planilla en sus fechas (5, 15 y fin de mes, según los 2 últimos meses).
--                 Escenario B además paga en la semana 1 toda la CxP vencida (atraso que el ritmo no cubre).
-- Solo finanzas: SECURITY DEFINER, ejecuta erp_finanzas_ro (sesión por PIN vía proxy).
set local lock_timeout = '5s';

create or replace view public.v_liquidez_movimientos as
select bt.id, bt.fecha, bt.direccion,
       coalesce(bt.credito, 0) as credito,
       coalesce(bt.debito, 0)  as debito,
       coalesce(bt.contraparte_raw, bt.descripcion) as contraparte,
       case
         when bt.direccion = 'C' then
           case when bt.origen_ingreso in ('tarjeta', 'efectivo', 'peya', 'transferencia', 'link_pago') then 'venta'
                else 'otro_ingreso' end
         when bt.categoria_gasto_id like 'planilla%'
           or coalesce(bt.contraparte_raw, '') || ' ' || coalesce(bt.descripcion, '') ilike '%planilla%'
           or t.relacion_tipo = 'empleado'                                         then 'planilla'
         when t.relacion_tipo = 'ejecutivo'                                        then 'socios'
         when bt.categoria_gasto_id = 'gasto_financiero'
           or coalesce(bt.contraparte_raw, '') || ' ' || coalesce(bt.descripcion, '')
              ~* '(PAGO PRINCIPAL|PAGO INTERES|PAGO CARGO MORA|PAGO 4[0-9]{15}|FREAKIE DOGS|PRESTAMO|CAJA DE CREDITO)'
           or r.tipo = 'financiero'                                                then 'financiero'
         when bt.categoria_gasto_id = 'costo_fijo' or r.tipo in ('alquiler', 'servicio') then 'fijos'
         when bt.categoria_gasto_id in ('costo_comida', 'insumo_venta') or t.relacion_tipo = 'proveedor' then 'proveedores'
         else 'otros'
       end as grupo
  from public.bank_transacciones bt
  left join lateral (
    select t.relacion_tipo, t.proveedor_id, t.cuenta_numero
      from public.cuentas_bancarias_terceros t
     where btrim(coalesce(bt.contraparte_raw, bt.descripcion)) = any(t.alias)
        or t.cuenta_numero = substring(coalesce(bt.contraparte_raw, bt.descripcion) from '^(?:TEF|T365)[^:]*:\s*([0-9]{6,12})\s*$')
     order by (t.relacion_tipo = 'empleado') desc, coalesce(t.activo, true) desc   -- las inactivas sirven para movimientos viejos
     limit 1) t on true
  left join public.proveedores p on p.id = t.proveedor_id
  left join lateral (
    select rr.tipo from public.proveedor_reglas_pago rr
     where rr.proveedor_nit = p.nit
        or (t.cuenta_numero is not null and rr.cuenta_destino like '%' || t.cuenta_numero)
     order by (rr.proveedor_nit = p.nit) desc nulls last
     limit 1) r on true
 where bt.cuenta_id = 1;   -- BAC Principal (la única cuenta con estado de cuenta diario)

revoke all on public.v_liquidez_movimientos from public, anon, authenticated;
grant select on public.v_liquidez_movimientos to erp_finanzas_ro, service_role;

create or replace function public.fn_liquidez_dashboard()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_hoy date := (now() at time zone 'America/El_Salvador')::date;
  v_corte date;            -- último día con estado de cuenta
  v_saldo numeric;
  v_ini date;              -- inicio de la ventana de 8 semanas
  v_mes date := date_trunc('month', (now() at time zone 'America/El_Salvador'))::date;
  r jsonb := '{}'::jsonb;
  v_planilla_mes numeric; v_b1 numeric; v_b2 numeric; v_b3 numeric;
  v_salida_dia numeric; v_vencida numeric;
  v_sem jsonb := '[]'::jsonb; v_saldo_a numeric; v_saldo_b numeric;
  d date; v_ing numeric; v_sal numeric; v_pla numeric; v_cxp numeric;
  w int; w_ing numeric; w_sal numeric; w_pla numeric; w_cxp numeric; w_desde date;
begin
  select fecha, balance into v_corte, v_saldo
    from public.bank_transacciones where cuenta_id = 1 and balance is not null
   order by fecha desc, id desc limit 1;
  v_ini := v_corte - 55;

  -- Caja
  r := r || jsonb_build_object('caja', jsonb_build_object(
    'saldo_bac', v_saldo, 'fecha_saldo', v_corte, 'hoy', v_hoy,
    'dias_sin_actualizar', v_hoy - v_corte));

  -- Ritmo de las últimas 8 semanas (por grupo, promedio mensual = total / 56 * 30)
  r := r || jsonb_build_object('ritmo', (
    select jsonb_build_object(
      'desde', v_ini, 'hasta', v_corte,
      'grupos', jsonb_agg(jsonb_build_object('grupo', g.grupo, 'total_8s', g.total,
                                              'mensual', round(g.total / 56 * 30, 2), 'movs', g.n) order by g.total desc))
      from (select grupo, round(sum(credito + debito), 2) total, count(*) n
              from public.v_liquidez_movimientos where fecha between v_ini and v_corte group by grupo) g));

  -- Ventas POS: mes en curso, mes anterior y proyección al cierre por día de la semana (últimas 8 semanas)
  r := r || jsonb_build_object('ventas', (
    with dia as (select fecha, sum(total_ventas) v from public.v_ventas_sucursal_diario
                  where fecha >= v_mes - interval '3 months' group by fecha),
         dow as (select extract(dow from fecha)::int k, sum(v) / 8.0 prom from dia
                  where fecha between v_hoy - 56 and v_hoy - 1 group by 1),
         ult as (select max(fecha) f from dia)
    select jsonb_build_object(
      'mes_actual', (select round(coalesce(sum(v), 0), 2) from dia where fecha >= v_mes),
      'ultimo_dia_pos', (select f from ult),
      'mes_anterior', (select round(sum(v), 2) from dia where fecha >= (v_mes - interval '1 month')::date and fecha < v_mes),
      'proyeccion_mes', round((select coalesce(sum(v), 0) from dia where fecha >= v_mes)
          + coalesce((select sum(dw.prom) from generate_series((select f from ult) + 1, (v_mes + interval '1 month' - interval '1 day')::date, '1 day') g(x)
                        join dow dw on dw.k = extract(dow from g.x)::int), 0), 2),
      'venta_diaria_prom', (select round(sum(prom) / 7, 2) from dow),
      'deposito_vs_venta', (select round(100.0 * (select sum(credito) from public.v_liquidez_movimientos
                                                     where grupo = 'venta' and fecha between v_ini and v_corte)
                                     / nullif(sum(v), 0), 1)
                              from dia where fecha between v_ini and v_corte))));

  -- CxP con vencimiento por regla (emisión + plazo) cuando la hay
  r := r || jsonb_build_object('cxp', (
    with f as (
      select x.saldo_neto,
             case when rg.plazo_dias is not null then x.fecha_emision + rg.plazo_dias else x.fecha_vencimiento end as vence
        from public.v_cxp_facturas x
        left join public.proveedor_reglas_pago rg on rg.proveedor_nit = x.proveedor_nit)
    select jsonb_build_object(
      'total', round(coalesce(sum(saldo_neto), 0), 2),
      'vencida', round(coalesce(sum(saldo_neto) filter (where vence < v_hoy), 0), 2),
      'vence_7', round(coalesce(sum(saldo_neto) filter (where vence between v_hoy and v_hoy + 6), 0), 2),
      'vence_8_14', round(coalesce(sum(saldo_neto) filter (where vence between v_hoy + 7 and v_hoy + 13), 0), 2),
      'vence_15_30', round(coalesce(sum(saldo_neto) filter (where vence between v_hoy + 14 and v_hoy + 29), 0), 2),
      'despues_30', round(coalesce(sum(saldo_neto) filter (where vence >= v_hoy + 30), 0), 2))
      from f));
  v_vencida := (r->'cxp'->>'vencida')::numeric;

  -- Planilla: promedio de los 2 últimos meses completos, repartido en tramos del mes (pago el 5, 15 y fin de mes)
  select coalesce(sum(debito), 0) / 2,
         coalesce(sum(debito) filter (where extract(day from fecha) <= 10), 0) / 2,
         coalesce(sum(debito) filter (where extract(day from fecha) between 11 and 20), 0) / 2,
         coalesce(sum(debito) filter (where extract(day from fecha) > 20), 0) / 2
    into v_planilla_mes, v_b1, v_b2, v_b3
    from public.v_liquidez_movimientos
   where grupo = 'planilla' and fecha >= (date_trunc('month', v_corte) - interval '2 months')::date
     and fecha < date_trunc('month', v_corte)::date;

  -- Salidas de ritmo sin planilla (promedio diario de 8 semanas)
  select coalesce(sum(debito), 0) / 56 into v_salida_dia
    from public.v_liquidez_movimientos
   where direccion = 'D' and grupo <> 'planilla' and fecha between v_ini and v_corte;

  r := r || jsonb_build_object('supuestos', jsonb_build_object(
    'planilla_mensual', round(v_planilla_mes, 2), 'planilla_dia_5', round(v_b1, 2),
    'planilla_dia_15', round(v_b2, 2), 'planilla_fin_mes', round(v_b3, 2),
    'salidas_dia_sin_planilla', round(v_salida_dia, 2),
    'ingreso_venta_dia', (select round(sum(credito) / 56, 2) from public.v_liquidez_movimientos
                           where grupo = 'venta' and fecha between v_ini and v_corte)));

  -- Proyección 6 semanas desde el día siguiente al último estado de cuenta
  v_saldo_a := v_saldo; v_saldo_b := v_saldo - v_vencida;
  for w in 0..5 loop
    w_desde := v_corte + 1 + w * 7; w_ing := 0; w_sal := 0; w_pla := 0;
    for d in select generate_series(w_desde, w_desde + 6, '1 day')::date loop
      select coalesce(sum(credito), 0) / 8 into v_ing from public.v_liquidez_movimientos
       where grupo = 'venta' and fecha between v_ini and v_corte and extract(dow from fecha) = extract(dow from d);
      v_pla := case when extract(day from d) = 5 then v_b1
                    when extract(day from d) = 15 then v_b2
                    when d = (date_trunc('month', d) + interval '1 month' - interval '1 day')::date then v_b3
                    else 0 end;
      w_ing := w_ing + v_ing; w_sal := w_sal + v_salida_dia; w_pla := w_pla + v_pla;
    end loop;
    v_saldo_a := v_saldo_a + w_ing - w_sal - w_pla;
    v_saldo_b := v_saldo_b + w_ing - w_sal - w_pla;
    v_sem := v_sem || jsonb_build_object('semana', w + 1, 'desde', w_desde, 'hasta', w_desde + 6,
      'ingresos', round(w_ing, 2), 'salidas', round(w_sal, 2), 'planilla', round(w_pla, 2),
      'saldo_ritmo', round(v_saldo_a, 2), 'saldo_pagando_vencido', round(v_saldo_b, 2));
  end loop;
  r := r || jsonb_build_object('proyeccion', v_sem);

  -- Cobertura
  r := r || jsonb_build_object('cobertura', jsonb_build_object(
    'dias_de_caja', round(v_saldo / nullif(v_salida_dia + v_planilla_mes / 30, 0), 1),
    'caja_vs_vencida', round(v_saldo / nullif(v_vencida, 0), 2),
    'semana_1', round((v_saldo + (v_sem->0->>'ingresos')::numeric)
                      / nullif((v_sem->0->>'salidas')::numeric + (v_sem->0->>'planilla')::numeric + v_vencida, 0), 2),
    'prestamos_activos', (select count(*) from public.prestamos where activo and tipo in ('prestamo', 'prestamo_bancario'))));
  return r;
end $$;

revoke all on function public.fn_liquidez_dashboard() from public, anon, authenticated;
grant execute on function public.fn_liquidez_dashboard() to erp_finanzas_ro, service_role;

-- Cuenta de Embutidos deducida de 9 transferencias por el monto exacto de sus facturas (oct–nov).
insert into public.cuentas_bancarias_terceros (cuenta_numero, banco, nombre_titular, relacion_tipo, alias, notas)
select '200053676', 'BAC', 'EMBUTIDOS DE EL SALVADOR S.A. DE C.V.', 'proveedor',
       array['200053676', 'TEF A : 200053676', 'EMBUTIDOS DE EL SALVADOR'],
       'Deducida 9-dic-2026: 9 transferencias por el monto exacto de facturas de Embutidos (oct-nov).'
 where not exists (select 1 from public.cuentas_bancarias_terceros where cuenta_numero = '200053676');
update public.proveedor_reglas_pago set cuenta_destino = 'BAC 200053676', updated_at = now()
 where proveedor_nit = '06142403810012' and cuenta_destino is null;
