-- Flujo de caja mensual — Pagos & CxP → 📊 Dashboard (10-dic-2026, pedido de Jose)
-- «Quiero un panorama claro de cuánto dinero hace falta o sobra por mes, reflejando la realidad
--  y desglosando categorías (costo de comida, empaque, etc.)».
--
-- 1) v_liquidez_movimientos se reescribe: misma salida + columnas `origen` y `categoria`, y es ~10× más
--    rápida (antes calculaba el regex de la cuenta por cada fila de cuentas_bancarias_terceros; ahora una
--    vez por movimiento y cruza por hash).
--    Categoría de una salida, en este orden:
--      a) la que ya tiene el movimiento (bank_transacciones.categoria_gasto_id, clasificada en BancoView)
--      b) cuenta de terceros: empleado → planilla, ejecutivo → socios
--      c) texto: «planilla» → planilla; préstamo / interés / tarjeta / cuentas propias → financiero
--      d) categoría por defecto de la cuenta de terceros
--      e) categoría de las compras del proveedor dueño de la cuenta (mv_proveedor_categoria)
--      f) regla de pago del proveedor (alquiler/servicio → costo_fijo, financiero → financiero)
--      g) sin_clasificar
-- 2) fn_flujo_caja_mensual(): 6 meses reales del BAC + mes en curso + 6 meses proyectados.
set local lock_timeout = '5s';

-- 0) mv_proveedor_categoria: categoría dominante (en $) de las compras de cada proveedor en 12 meses según
--    v_gastos_consolidados (catálogo contable + overrides). Esa vista tarda ~2 s, por eso se precalcula (cron 05:40 SV).
create materialized view if not exists public.mv_proveedor_categoria as
select distinct on (proveedor_nit) proveedor_nit, categoria_gasto_id, s as monto_12m
  from (select proveedor_nit, categoria_gasto_id, sum(monto) s from public.v_gastos_consolidados
         where proveedor_nit is not null and categoria_gasto_id is not null and fecha >= current_date - 365
         group by 1, 2) x
 order by proveedor_nit, s desc;
create unique index if not exists mv_proveedor_categoria_nit on public.mv_proveedor_categoria (proveedor_nit);
revoke all on public.mv_proveedor_categoria from public, anon, authenticated;
grant select on public.mv_proveedor_categoria to erp_finanzas_ro, service_role;
select cron.unschedule('mv-proveedor-categoria') where exists (select 1 from cron.job where jobname = 'mv-proveedor-categoria');
select cron.schedule('mv-proveedor-categoria', '40 11 * * *',
  $$refresh materialized view concurrently public.mv_proveedor_categoria$$);

create or replace view public.v_liquidez_movimientos as
with bt as (
  select b.id, b.fecha, b.direccion, coalesce(b.credito, 0) credito, coalesce(b.debito, 0) debito,
         coalesce(b.contraparte_raw, b.descripcion) contraparte, b.origen_ingreso, b.categoria_gasto_id,
         btrim(coalesce(b.contraparte_raw, b.descripcion)) k1,
         substring(coalesce(b.contraparte_raw, b.descripcion) from '^(?:TEF|T365)[^:]*:\s*([0-9]{6,12})\s*$') k2,
         coalesce(b.contraparte_raw, '') || ' ' || coalesce(b.descripcion, '') txt
    from public.bank_transacciones b
   where b.cuenta_id = 1),                      -- BAC Principal (la única con estado de cuenta diario)
ter as materialized (
  select distinct on (k) k, t.relacion_tipo, t.proveedor_id, t.cuenta_numero, t.categoria_gasto_id_default
    from public.cuentas_bancarias_terceros t,
         unnest(coalesce(t.alias, '{}') || coalesce(t.cuenta_numero, '')) k
   where k <> ''
   order by k, (t.relacion_tipo = 'empleado') desc, coalesce(t.activo, true) desc),   -- inactivas sirven para lo viejo
pcat as materialized (                          -- categoría dominante de las compras del proveedor (mv, se refresca 05:40)
  select proveedor_nit, categoria_gasto_id from public.mv_proveedor_categoria),
regla as materialized (
  select proveedor_nit, cuenta_destino, tipo from public.proveedor_reglas_pago),
m as (
  select bt.*, coalesce(ta.relacion_tipo, tb.relacion_tipo) rel,
         coalesce(ta.categoria_gasto_id_default, tb.categoria_gasto_id_default) cat_ter,
         coalesce(ta.proveedor_id, tb.proveedor_id) prov_id,
         coalesce(ta.cuenta_numero, tb.cuenta_numero) cta
    from bt
    left join ter ta on ta.k = bt.k1
    left join ter tb on tb.k = bt.k2 and ta.k is null),
c as (
  select m.*,
         case
           when m.direccion = 'C' then
             case m.origen_ingreso when 'tarjeta' then 'tarjeta' when 'peya' then 'peya' when 'efectivo' then 'efectivo'
                                   when 'transferencia' then 'transferencia' when 'link_pago' then 'transferencia'
                                   else 'otro_ingreso' end
           when m.categoria_gasto_id like 'planilla%' or m.categoria_gasto_id = 'isss_afp' then 'planilla'
           when m.categoria_gasto_id in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
           when m.categoria_gasto_id in ('amortizacion_prestamo') then 'gasto_financiero'
           when m.categoria_gasto_id is not null and m.categoria_gasto_id <> 'excluido_finanzas' then m.categoria_gasto_id
           when m.rel = 'empleado' or m.txt ilike '%planilla%' then 'planilla'
           when m.rel = 'ejecutivo' then 'socios'
           when m.txt ~* '(PAGO PRINCIPAL|PAGO INTERES|PAGO CARGO MORA|PAGO 4[0-9]{15}|FREAKIE DOGS|PRESTAMO|CAJA DE CREDITO)'
             then 'gasto_financiero'
           when m.cat_ter is not null then
             case when m.cat_ter like 'planilla%' then 'planilla'
                  when m.cat_ter in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
                  else m.cat_ter end
           when pc.categoria_gasto_id in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
           when pc.categoria_gasto_id is not null then pc.categoria_gasto_id
           when r.tipo in ('alquiler', 'servicio') then 'costo_fijo'
           when r.tipo = 'financiero' then 'gasto_financiero'
           when m.rel = 'proveedor' then 'proveedor_sin_categoria'
           else 'sin_clasificar'
         end as categoria
    from m
    left join public.proveedores p on p.id = m.prov_id
    left join pcat pc on pc.proveedor_nit = p.nit
    left join lateral (select rr.tipo from regla rr
                        where rr.proveedor_nit = p.nit or (m.cta is not null and rr.cuenta_destino like '%' || m.cta)
                        order by (rr.proveedor_nit = p.nit) desc nulls last limit 1) r on m.prov_id is not null or m.cta is not null)
select id, fecha, direccion, credito, debito, contraparte,
       case
         when direccion = 'C' then case when categoria = 'otro_ingreso' then 'otro_ingreso' else 'venta' end
         when categoria = 'planilla' then 'planilla'
         when categoria = 'socios' then 'socios'
         when categoria = 'gasto_financiero' then 'financiero'
         when categoria = 'costo_fijo' then 'fijos'
         when categoria in ('costo_comida', 'insumo_venta', 'gastos_operativos', 'proveedor_sin_categoria') then 'proveedores'
         else 'otros'
       end as grupo,
       origen_ingreso as origen,
       categoria
  from c;

revoke all on public.v_liquidez_movimientos from public, anon, authenticated;
grant select on public.v_liquidez_movimientos to erp_finanzas_ro, service_role;

-- Embutidos y Venta de Productos Alimenticios: cuentas sin proveedor ligado → su pago es costo de comida.
update public.cuentas_bancarias_terceros set categoria_gasto_id_default = 'costo_comida'
 where cuenta_numero in ('200053676', '201257789') and categoria_gasto_id_default is null;

-- 2) fn_flujo_caja_mensual()
--    Real: 6 meses completos + mes en curso, del estado de cuenta BAC (entradas por origen, salidas por categoría),
--          más lo que las sucursales pagaron en efectivo en el cierre (egresos_cierre: no pasa por el banco).
--    Base de la proyección: promedio de los 3 últimos meses completos.
--      · tarjeta, efectivo y transferencias: promedio por día × días del mes
--      · PeYa: promedio por viernes × viernes del mes (PeYa deposita los viernes)
--      · comida, empaque y gastos operativos: % de los depósitos de venta (se mueven con la venta)
--      · planilla, alquileres/servicios, préstamos/banco, socios y sin clasificar: promedio mensual
--      · otros ingresos (Kaeru, socios, remesas) y activo fijo: NO se proyectan (no son de la operación)
--    El mes en curso = lo real hasta el último estado de cuenta + la proyección de los días que faltan.
create or replace function public.fn_flujo_caja_mensual()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_hoy date := (now() at time zone 'America/El_Salvador')::date;
  v_corte date; v_saldo numeric;
  v_mes date;                 -- mes en curso (del último estado de cuenta)
  v_ini date;                 -- primer mes real mostrado
  v_b_ini date; v_b_fin date; -- base: 3 meses completos
  v_b_dias int; v_b_vie int;
  b jsonb;                    -- promedios base por categoría (mensual)
  v_venta_dep_b numeric; v_ent_dia numeric; v_peya_vie numeric; v_pos_dia numeric;
  v_meses jsonb := '[]'::jsonb; v_real jsonb;
  m date; v_dias int; v_vie int; v_frac numeric; v_ent jsonb; v_sal jsonb; v_venta numeric;
  v_saldo_p numeric; v_vencida numeric; v_saldo_atraso numeric;
  v_var text[] := array['costo_comida', 'insumo_venta', 'gastos_operativos'];
  v_fij text[] := array['planilla', 'costo_fijo', 'gasto_financiero', 'socios', 'sin_clasificar'];
  k text; x numeric; r jsonb;
begin
  select fecha, balance into v_corte, v_saldo from public.bank_transacciones
   where cuenta_id = 1 and balance is not null order by fecha desc, id desc limit 1;
  v_mes := date_trunc('month', v_corte)::date;
  v_ini := (v_mes - interval '6 months')::date;
  v_b_fin := v_mes; v_b_ini := (v_mes - interval '3 months')::date;
  v_b_dias := v_b_fin - v_b_ini;
  select count(*) into v_b_vie from generate_series(v_b_ini, v_b_fin - 1, '1 day') d where extract(isodow from d) = 5;

  -- Real por mes (una sola lectura de la vista)
  with mv as (
    select date_trunc('month', fecha)::date mes, direccion,
           case when categoria in ('proveedor_sin_categoria') then 'sin_clasificar'
                when categoria = 'impuestos_dgii' then 'impuestos' else categoria end cat,
           credito, debito
      from public.v_liquidez_movimientos where fecha >= v_ini and fecha <= v_corte),
  agg as (select mes, direccion, cat, round(sum(credito + debito), 2) s from mv group by 1, 2, 3),
  caja_suc as (    -- gastos pagados en efectivo en la sucursal (cierres) y venta en efectivo
    select date_trunc('month', v.fecha)::date mes,
           round(sum(e.monto), 2) gastos_suc
      from public.egresos_cierre e join public.ventas_diarias v on v.id = e.cierre_id
     where v.fecha >= v_ini and v.fecha <= v_hoy and not coalesce(e.excluir_pl, false)
     group by 1),
  vef as (select date_trunc('month', fecha)::date mes, round(sum(efectivo_quanto), 2) venta_efectivo
            from public.ventas_diarias where fecha >= v_ini and fecha <= v_hoy group by 1),
  pos as (select date_trunc('month', fecha)::date mes, round(sum(total_ventas), 2) venta_pos, max(fecha) ult
            from public.v_ventas_sucursal_diario where fecha >= v_ini group by 1),
  bal as (select distinct on (date_trunc('month', fecha)) date_trunc('month', fecha)::date mes, balance
            from public.bank_transacciones where cuenta_id = 1 and balance is not null and fecha >= v_ini
           order by date_trunc('month', fecha), fecha desc, id desc)
  select jsonb_object_agg(to_char(g.mes, 'YYYY-MM'), jsonb_build_object(
           'entradas', coalesce((select jsonb_object_agg(cat, s) from agg a where a.mes = g.mes and a.direccion = 'C'), '{}'),
           'salidas',  coalesce((select jsonb_object_agg(cat, s) from agg a where a.mes = g.mes and a.direccion = 'D'), '{}'),
           'saldo_fin', (select balance from bal where bal.mes = g.mes),
           'gastos_sucursal_efectivo', (select gastos_suc from caja_suc where caja_suc.mes = g.mes),
           'venta_efectivo', (select venta_efectivo from vef where vef.mes = g.mes),
           'venta_pos', (select venta_pos from pos where pos.mes = g.mes)))
    into v_real
    from generate_series(v_ini, v_mes, '1 month') g(mes);

  -- Base (3 meses completos): promedios mensuales por categoría
  select jsonb_object_agg(cat, round(s / 3, 2)) into b from (
    select c.key cat, sum(c.value::numeric) s
      from jsonb_each(v_real) mo, jsonb_each(mo.value->'salidas') c
     where mo.key >= to_char(v_b_ini, 'YYYY-MM') and mo.key < to_char(v_b_fin, 'YYYY-MM') group by 1
    union all
    select 'in_' || c.key, sum(c.value::numeric)
      from jsonb_each(v_real) mo, jsonb_each(mo.value->'entradas') c
     where mo.key >= to_char(v_b_ini, 'YYYY-MM') and mo.key < to_char(v_b_fin, 'YYYY-MM') group by 1) z;
  v_venta_dep_b := coalesce((b->>'in_tarjeta')::numeric, 0) + coalesce((b->>'in_peya')::numeric, 0)
                 + coalesce((b->>'in_efectivo')::numeric, 0) + coalesce((b->>'in_transferencia')::numeric, 0);
  v_ent_dia := (coalesce((b->>'in_tarjeta')::numeric, 0) + coalesce((b->>'in_efectivo')::numeric, 0)
              + coalesce((b->>'in_transferencia')::numeric, 0)) * 3 / v_b_dias;
  v_peya_vie := coalesce((b->>'in_peya')::numeric, 0) * 3 / nullif(v_b_vie, 0);
  select sum(total_ventas) / v_b_dias into v_pos_dia from public.v_ventas_sucursal_diario
   where fecha >= v_b_ini and fecha < v_b_fin;

  select round(coalesce(sum(x.saldo_neto) filter (where coalesce(x.fecha_emision + rg.plazo_dias, x.fecha_vencimiento) < v_hoy), 0), 2)
    into v_vencida
    from public.v_cxp_facturas x left join public.proveedor_reglas_pago rg on rg.proveedor_nit = x.proveedor_nit;

  -- Meses: reales, en curso (real + resto proyectado) y 6 proyectados
  v_saldo_p := v_saldo; v_saldo_atraso := v_saldo - v_vencida;
  for m in select generate_series(v_ini, (v_mes + interval '6 months')::date, '1 month')::date loop
    if m < v_mes then
      r := v_real->to_char(m, 'YYYY-MM');
      v_meses := v_meses || (jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'tipo', 'real') || r);
      continue;
    end if;
    -- días a proyectar
    if m = v_mes then
      v_dias := ((v_mes + interval '1 month')::date - 1) - v_corte;
      select count(*) into v_vie from generate_series(v_corte + 1, (v_mes + interval '1 month')::date - 1, '1 day') d
       where extract(isodow from d) = 5;
    else
      v_dias := (m + interval '1 month')::date - m;
      select count(*) into v_vie from generate_series(m, (m + interval '1 month')::date - 1, '1 day') d
       where extract(isodow from d) = 5;
    end if;
    v_frac := v_dias::numeric / ((m + interval '1 month')::date - m);
    v_ent := jsonb_build_object(
      'tarjeta', round(coalesce((b->>'in_tarjeta')::numeric, 0) * 3 / v_b_dias * v_dias, 2),
      'efectivo', round(coalesce((b->>'in_efectivo')::numeric, 0) * 3 / v_b_dias * v_dias, 2),
      'transferencia', round(coalesce((b->>'in_transferencia')::numeric, 0) * 3 / v_b_dias * v_dias, 2),
      'peya', round(coalesce(v_peya_vie, 0) * v_vie, 2));
    v_venta := (v_ent->>'tarjeta')::numeric + (v_ent->>'efectivo')::numeric + (v_ent->>'transferencia')::numeric + (v_ent->>'peya')::numeric;
    v_sal := '{}'::jsonb;
    foreach k in array v_var loop
      v_sal := v_sal || jsonb_build_object(k, round(coalesce((b->>k)::numeric, 0) / nullif(v_venta_dep_b, 0) * v_venta, 2));
    end loop;
    foreach k in array v_fij loop
      v_sal := v_sal || jsonb_build_object(k, round(coalesce((b->>k)::numeric, 0) * v_frac, 2));
    end loop;
    x := (select sum(value::numeric) from jsonb_each_text(v_ent)) - (select coalesce(sum(value::numeric), 0) from jsonb_each_text(v_sal));
    v_saldo_p := v_saldo_p + x;
    v_saldo_atraso := v_saldo_atraso + x;
    if m = v_mes then
      r := v_real->to_char(m, 'YYYY-MM');
      v_meses := v_meses || jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'tipo', 'en_curso',
        'real', r, 'resto', jsonb_build_object('dias', v_dias, 'viernes', v_vie, 'entradas', v_ent, 'salidas', v_sal),
        'entradas', (select jsonb_object_agg(key, round(coalesce((r->'entradas'->>key)::numeric, 0) + coalesce((v_ent->>key)::numeric, 0), 2))
                       from (select jsonb_object_keys(coalesce(r->'entradas', '{}') || v_ent) key) q),
        'salidas', (select jsonb_object_agg(key, round(coalesce((r->'salidas'->>key)::numeric, 0) + coalesce((v_sal->>key)::numeric, 0), 2))
                       from (select jsonb_object_keys(coalesce(r->'salidas', '{}') || v_sal) key) q),
        'venta_pos', round(coalesce((r->>'venta_pos')::numeric, 0) + v_pos_dia * greatest(((v_mes + interval '1 month')::date - 1)
                       - coalesce((select max(fecha) from public.v_ventas_sucursal_diario where fecha >= v_mes), v_mes - 1), 0), 2),
        'gastos_sucursal_efectivo', r->'gastos_sucursal_efectivo', 'venta_efectivo', r->'venta_efectivo',
        'saldo_fin', round(v_saldo_p, 2), 'saldo_fin_pagando_atraso', round(v_saldo_atraso, 2));
    else
      v_meses := v_meses || jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'tipo', 'proyectado', 'viernes', v_vie,
        'entradas', v_ent, 'salidas', v_sal, 'venta_pos', round(v_pos_dia * v_dias, 2),
        'saldo_fin', round(v_saldo_p, 2), 'saldo_fin_pagando_atraso', round(v_saldo_atraso, 2));
    end if;
  end loop;

  return jsonb_build_object(
    'caja', jsonb_build_object('saldo_bac', v_saldo, 'fecha_saldo', v_corte, 'hoy', v_hoy, 'dias_sin_actualizar', v_hoy - v_corte),
    'base', jsonb_build_object('desde', to_char(v_b_ini, 'YYYY-MM'), 'hasta', to_char(v_b_fin - 1, 'YYYY-MM'),
      'promedios', b, 'venta_deposito_mes', round(v_venta_dep_b, 2), 'peya_por_viernes', round(v_peya_vie, 2),
      'venta_pos_mes', round(v_pos_dia * 30, 2)),
    'cxp', jsonb_build_object('vencida', v_vencida),
    'prestamos', (select jsonb_build_object('deuda', round(coalesce(sum(capital_pendiente), 0), 2), 'activos', count(*))
                    from (select distinct id, capital_pendiente from public.v_prestamos_estado where activo) p),
    'meses', v_meses);
end $$;

revoke all on function public.fn_flujo_caja_mensual() from public, anon, authenticated;
grant execute on function public.fn_flujo_caja_mensual() to erp_finanzas_ro, service_role;
