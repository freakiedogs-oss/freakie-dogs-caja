-- Dashboard de liquidez: en producción daba «statement timeout» (8.4 s > 8 s del rol authenticator).
-- La función leía v_liquidez_movimientos ~48 veces (bucle de la proyección); ahora la lee UNA vez
-- (CTE materializada) y la proyección usa un arreglo por día de la semana. Mismo resultado.
set local lock_timeout = '5s';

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
  v_pla_ini date; v_ritmo jsonb; v_ing_dia numeric; v_dep_venta numeric; v_dow numeric[];
  w int; w_ing numeric; w_sal numeric; w_pla numeric; w_cxp numeric; w_desde date;
begin
  select fecha, balance into v_corte, v_saldo
    from public.bank_transacciones where cuenta_id = 1 and balance is not null
   order by fecha desc, id desc limit 1;
  v_ini := v_corte - 55;
  v_pla_ini := (date_trunc('month', v_corte) - interval '2 months')::date;

  -- UNA sola lectura de v_liquidez_movimientos (cada lectura cuesta ~0.7 s por la clasificación con regex;
  -- leerla ~48 veces pasaba del statement_timeout de 8 s del proxy).
  with m as materialized (
    select fecha, direccion, credito, debito, grupo from public.v_liquidez_movimientos
     where fecha between least(v_ini, v_pla_ini) and v_corte)
  select
    (select jsonb_agg(jsonb_build_object('grupo', g.grupo, 'total_8s', g.total,
                                         'mensual', round(g.total / 56 * 30, 2), 'movs', g.n) order by g.total desc)
       from (select grupo, round(sum(credito + debito), 2) total, count(*) n
               from m where fecha between v_ini and v_corte group by grupo) g),
    (select coalesce(sum(debito), 0) / 2 from m where grupo = 'planilla' and fecha >= v_pla_ini and fecha < date_trunc('month', v_corte)::date),
    (select coalesce(sum(debito), 0) / 2 from m where grupo = 'planilla' and fecha >= v_pla_ini and fecha < date_trunc('month', v_corte)::date and extract(day from fecha) <= 10),
    (select coalesce(sum(debito), 0) / 2 from m where grupo = 'planilla' and fecha >= v_pla_ini and fecha < date_trunc('month', v_corte)::date and extract(day from fecha) between 11 and 20),
    (select coalesce(sum(debito), 0) / 2 from m where grupo = 'planilla' and fecha >= v_pla_ini and fecha < date_trunc('month', v_corte)::date and extract(day from fecha) > 20),
    (select coalesce(sum(debito), 0) / 56 from m where direccion = 'D' and grupo <> 'planilla' and fecha between v_ini and v_corte),
    (select coalesce(sum(credito), 0) from m where grupo = 'venta' and fecha between v_ini and v_corte),
    (select array_agg(coalesce(x.s, 0) order by k.k)
       from generate_series(0, 6) k(k)
       left join (select extract(dow from fecha)::int k, sum(credito) / 8 s from m
                   where grupo = 'venta' and fecha between v_ini and v_corte group by 1) x on x.k = k.k)
    into v_ritmo, v_planilla_mes, v_b1, v_b2, v_b3, v_salida_dia, v_dep_venta, v_dow;
  v_ing_dia := v_dep_venta / 56;

  -- Caja
  r := r || jsonb_build_object('caja', jsonb_build_object(
    'saldo_bac', v_saldo, 'fecha_saldo', v_corte, 'hoy', v_hoy,
    'dias_sin_actualizar', v_hoy - v_corte));

  -- Ritmo de las últimas 8 semanas (por grupo, promedio mensual = total / 56 * 30)
  r := r || jsonb_build_object('ritmo', jsonb_build_object('desde', v_ini, 'hasta', v_corte, 'grupos', v_ritmo));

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
      'deposito_vs_venta', (select round(100.0 * v_dep_venta / nullif(sum(v), 0), 1)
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

  -- Planilla (promedio de los 2 últimos meses completos, tramos día 5 / 15 / fin de mes) y salidas: calculadas arriba.
  r := r || jsonb_build_object('supuestos', jsonb_build_object(
    'planilla_mensual', round(v_planilla_mes, 2), 'planilla_dia_5', round(v_b1, 2),
    'planilla_dia_15', round(v_b2, 2), 'planilla_fin_mes', round(v_b3, 2),
    'salidas_dia_sin_planilla', round(v_salida_dia, 2),
    'ingreso_venta_dia', round(v_ing_dia, 2)));

  -- Proyección 6 semanas desde el día siguiente al último estado de cuenta
  v_saldo_a := v_saldo; v_saldo_b := v_saldo - v_vencida;
  for w in 0..5 loop
    w_desde := v_corte + 1 + w * 7; w_ing := 0; w_sal := 0; w_pla := 0;
    for d in select generate_series(w_desde, w_desde + 6, '1 day')::date loop
      v_ing := v_dow[extract(dow from d)::int + 1];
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

