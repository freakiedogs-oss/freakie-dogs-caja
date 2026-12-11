-- 10-dic-2026 (2): flujo de caja separando OPERACIÓN de FINANCIAMIENTO, con el efectivo de sucursales
-- y categorías nuevas para lo que caía en "sin clasificar".
--  · Entradas de financiamiento: cuenta propia Freakie (Agrícola), Kaeru/Kako, depósitos de socios, otros.
--  · Salidas de financiamiento: traspasos a cuenta propia, repago a socios (cuentas 'ejecutivo'),
--    Kaeru/Kako, cuotas de préstamo (incl. pago extra a principal) y pago de tarjeta de crédito (también enmascarada).
--  · Planilla: cuentas que aparecen en planilla_validacion/empleados y cuentas de ahorro personales (1xxxxxxxx)
--    pagadas en quincena por montos de salario.
--  · Efectivo de sucursales (egresos_cierre): entra como venta "usada en sucursal" y sale como planilla
--    (salario/propina/eventual/mano de obra) o "compras en efectivo"; neto cero, pero ahora se ve.
--  · Datos (aplicado como migración fin_terceros_clasificacion_dic10): Metrocentro→costo_fijo, Hasgar→gastos_operativos,
--    y alias T365 de ALINSA, Unión Comercial, Solución Digital, Remodelación, Grupo DOV, IMEXCA, Media, Saúl Alas,
--    Courier, Trans Auto, Granja Los Compadres y Mundo Cerámico con la categoría de sus facturas.

set local lock_timeout = '5s';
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
pvc as materialized (                           -- cuentas de empleados (expediente y planillas cargadas)
  select regexp_replace(cuenta_bancaria, '\D', '', 'g') c from public.planilla_validacion where cuenta_bancaria is not null
  union
  select regexp_replace(cuenta_bancaria, '\D', '', 'g') from public.empleados where cuenta_bancaria is not null),
regla as materialized (
  select proveedor_nit, cuenta_destino, tipo from public.proveedor_reglas_pago),
m as (
  select bt.*, coalesce(ta.relacion_tipo, tb.relacion_tipo) rel,
         coalesce(ta.categoria_gasto_id_default, tb.categoria_gasto_id_default) cat_ter,
         coalesce(ta.proveedor_id, tb.proveedor_id) prov_id,
         coalesce(ta.cuenta_numero, tb.cuenta_numero) cta,
         pv.c is not null es_planilla
    from bt
    left join ter ta on ta.k = bt.k1
    left join ter tb on tb.k = bt.k2 and ta.k is null
    left join pvc pv on pv.c = bt.k2),
c as (
  select m.*,
         case
           -- ENTRADAS
           when m.direccion = 'C' and m.txt ~* 'FREAKIE DOGS' then 'fin_cuenta_propia'
           when m.direccion = 'C' and m.txt ~* 'KAERU|KAKO' then 'fin_kaeru_kako'
           when m.direccion = 'C' and m.txt ~* 'ISART' and coalesce(m.origen_ingreso, '') <> 'efectivo' then 'fin_socios'
           when m.direccion = 'C' then
             case m.origen_ingreso when 'tarjeta' then 'tarjeta' when 'peya' then 'peya' when 'efectivo' then 'efectivo'
                                   when 'transferencia' then 'transferencia' when 'link_pago' then 'transferencia'
                                   else 'otro_ingreso' end
           -- SALIDAS DE FINANCIAMIENTO (van primero: no son gasto de la operación)
           when m.txt ~* 'FREAKIE DOGS' then 'traspaso_cuenta_propia'
           when m.rel = 'ejecutivo' then 'repago_socios'
           when m.txt ~* 'KAERU|KAKO' or m.cta in ('201589959', '201620788') then 'repago_kaeru_kako'
           when m.txt ~* '(PAGO (EXTR\.)?PRINCIPAL|PAGO INTERES|PAGO CARGO MORA|PRESTAMO|CAJA DE CREDITO|OPTIMA)'
             or m.categoria_gasto_id = 'amortizacion_prestamo' or r.tipo = 'financiero'
             or m.cat_ter in ('amortizacion_prestamo', 'gasto_financiero') then 'prestamo_bancario'
           when m.txt ~* '^\s*PAGO 4[0-9]{3}[-0-9*]{8,}' then 'tarjeta_credito'
           -- SALIDAS DE LA OPERACIÓN
           when m.categoria_gasto_id like 'planilla%' or m.categoria_gasto_id = 'isss_afp' then 'planilla'
           when m.categoria_gasto_id in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
           when m.categoria_gasto_id is not null and m.categoria_gasto_id <> 'excluido_finanzas' then m.categoria_gasto_id
           when m.rel = 'empleado' or m.es_planilla or m.txt ilike '%planilla%' then 'planilla'
           when m.cat_ter is not null then
             case when m.cat_ter like 'planilla%' then 'planilla'
                  when m.cat_ter in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
                  else m.cat_ter end
           when pc.categoria_gasto_id in ('limpieza', 'gastos_logisticos') then 'gastos_operativos'
           when pc.categoria_gasto_id is not null then pc.categoria_gasto_id
           when r.tipo in ('alquiler', 'servicio') then 'costo_fijo'
           when m.txt ~* '^\s*PAGO TIGO' then 'costo_fijo'
           -- cuenta de ahorro personal (1xxxxxxxx) sin registrar, pagada en quincena y por monto de salario → planilla
           when m.rel is null and m.k2 ~ '^1[0-9]{8}$' and extract(day from m.fecha) in (14, 15, 16, 29, 30, 31, 1, 2)
                and m.debito <= 700 then 'planilla'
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
         when direccion = 'C' then case when categoria in ('tarjeta', 'peya', 'efectivo', 'transferencia') then 'venta' else 'otro_ingreso' end
         when categoria = 'planilla' then 'planilla'
         when categoria = 'repago_socios' then 'socios'
         when categoria in ('gasto_financiero', 'prestamo_bancario', 'traspaso_cuenta_propia', 'repago_kaeru_kako', 'tarjeta_credito') then 'financiero'
         when categoria = 'costo_fijo' then 'fijos'
         when categoria in ('costo_comida', 'insumo_venta', 'gastos_operativos', 'proveedor_sin_categoria') then 'proveedores'
         else 'otros'
       end as grupo,
       origen_ingreso as origen,
       categoria
  from c;

revoke all on public.v_liquidez_movimientos from public, anon, authenticated;
grant select on public.v_liquidez_movimientos to erp_finanzas_ro, service_role;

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
  -- Operación: lo variable se proyecta como % de la venta; lo fijo, por fracción del mes
  v_var text[] := array['costo_comida', 'insumo_venta', 'gastos_operativos', 'compras_efectivo_suc'];
  v_fij text[] := array['planilla', 'costo_fijo', 'impuestos', 'sin_clasificar',
  -- Financiamiento que sí es recurrente (cuotas, tarjeta, repago a socios). Kaeru/Kako y la cuenta propia van y vienen: no se proyectan
                        'prestamo_bancario', 'gasto_financiero', 'tarjeta_credito', 'repago_socios'];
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
  suc as (         -- efectivo de la venta que la sucursal gasta antes de depositar (cierres de caja)
    select date_trunc('month', v.fecha)::date mes,
           case when mo.nombre ~* 'salario|propina|eventual|mano de obra' then 'planilla' else 'compras_efectivo_suc' end cat,
           e.monto
      from public.egresos_cierre e join public.ventas_diarias v on v.id = e.cierre_id
      left join public.motivos_egreso mo on mo.id = e.motivo_id
     where v.fecha >= v_ini and v.fecha <= v_corte and not coalesce(e.excluir_pl, false)),
  agg as (select mes, direccion, cat, round(sum(s), 2) s from (
            select mes, direccion, cat, credito + debito s from mv
            union all select mes, 'C', 'efectivo_sucursal', monto from suc
            union all select mes, 'D', cat, monto from suc) z
          group by 1, 2, 3),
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
                 + coalesce((b->>'in_efectivo')::numeric, 0) + coalesce((b->>'in_transferencia')::numeric, 0)
                 + coalesce((b->>'in_efectivo_sucursal')::numeric, 0);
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
      'efectivo_sucursal', round(coalesce((b->>'in_efectivo_sucursal')::numeric, 0) * 3 / v_b_dias * v_dias, 2),
      'peya', round(coalesce(v_peya_vie, 0) * v_vie, 2));
    v_venta := (select sum(value::numeric) from jsonb_each_text(v_ent));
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
    'grupos', jsonb_build_object(
      'entrada_operacion', jsonb_build_array('tarjeta', 'efectivo', 'peya', 'transferencia', 'efectivo_sucursal'),
      'entrada_financiamiento', jsonb_build_array('fin_cuenta_propia', 'fin_kaeru_kako', 'fin_socios', 'otro_ingreso'),
      'salida_financiamiento', jsonb_build_array('prestamo_bancario', 'gasto_financiero', 'tarjeta_credito', 'repago_socios',
                                                 'repago_kaeru_kako', 'traspaso_cuenta_propia')),
    'prestamos', (select jsonb_build_object('deuda', round(coalesce(sum(capital_pendiente), 0), 2), 'activos', count(*))
                    from (select distinct id, capital_pendiente from public.v_prestamos_estado where activo) p),
    'meses', v_meses);
end $$;

revoke all on function public.fn_flujo_caja_mensual() from public, anon, authenticated;
grant execute on function public.fn_flujo_caja_mensual() to erp_finanzas_ro, service_role;


-- Categorizar desde el dashboard una contraparte que cae en "sin clasificar": queda guardada en
-- cuentas_bancarias_terceros y aplica a todo su historial y a lo que venga.
create or replace function public.fn_fin_tercero_categorizar(p_contraparte text, p_categoria text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'pg_temp' as $$
declare
  k text := btrim(p_contraparte);
  v_num text := substring(btrim(p_contraparte) from '^(?:TEF|T365)[^:]*:\s*([0-9]{6,12})\s*$');
  v_nom text := btrim(substring(btrim(p_contraparte) from '^T365 A:\s*(.+)$'));
  v_rel text; v_cat text; v_id bigint; v_cta text;
begin
  if k is null or k = '' then raise exception 'Falta la contraparte'; end if;
  case p_categoria
    when 'socios'   then v_rel := 'ejecutivo'; v_cat := null;
    when 'prestamo' then v_rel := 'otro';      v_cat := 'amortizacion_prestamo';
    when 'planilla' then v_rel := 'empleado';  v_cat := 'planilla_operativa';
    when 'costo_comida', 'insumo_venta', 'gastos_operativos', 'gastos_logisticos', 'limpieza',
         'costo_fijo', 'activo_fijo', 'impuestos_dgii' then v_rel := 'proveedor'; v_cat := p_categoria;
    else raise exception 'Categoría no válida: %', p_categoria;
  end case;
  v_cta := coalesce(v_num, 'T365_' || regexp_replace(upper(coalesce(v_nom, k)), '[^A-Z0-9]+', '_', 'g'));

  select id into v_id from public.cuentas_bancarias_terceros
   where cuenta_numero = v_cta or k = any(coalesce(alias, '{}'))
   order by (cuenta_numero = v_cta) desc limit 1;
  if v_id is not null then
    update public.cuentas_bancarias_terceros
       set relacion_tipo = v_rel, categoria_gasto_id_default = v_cat, activo = true, es_ambiguo = false,
           alias = case when k = any(coalesce(alias, '{}')) then alias else coalesce(alias, '{}') || k end,
           notas = coalesce(notas || ' · ', '') || 'Categorizado en Flujo de caja ' || to_char(now() at time zone 'America/El_Salvador', 'DD-Mon-YYYY'),
           updated_at = now()
     where id = v_id;
  else
    insert into public.cuentas_bancarias_terceros (cuenta_numero, banco, relacion_tipo, alias, categoria_gasto_id_default,
                                                   nombre_titular, notas, es_ambiguo, activo)
    values (v_cta, 'BAC', v_rel, array[k], v_cat, coalesce(v_nom, v_num, k),
            'Categorizado en Flujo de caja ' || to_char(now() at time zone 'America/El_Salvador', 'DD-Mon-YYYY'), false, true)
    returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id, 'cuenta', v_cta, 'relacion', v_rel, 'categoria', v_cat);
end $$;

revoke all on function public.fn_fin_tercero_categorizar(text, text) from public, anon, authenticated;
grant execute on function public.fn_fin_tercero_categorizar(text, text) to erp_finanzas_ro, service_role;

-- Datos (aplicado aparte como fin_terceros_clasificacion_dic10)
update public.cuentas_bancarias_terceros set categoria_gasto_id_default = 'costo_fijo'
 where cuenta_numero = '200020295' and categoria_gasto_id_default is null;            -- Metrocentro (alquiler)
update public.cuentas_bancarias_terceros set categoria_gasto_id_default = 'gastos_operativos'
 where cuenta_numero = '200321602' and categoria_gasto_id_default is null;            -- Hasgar
insert into public.cuentas_bancarias_terceros (cuenta_numero, banco, relacion_tipo, alias, categoria_gasto_id_default, nombre_titular, notas, es_ambiguo, activo)
values
 ('T365_ALINSA', 'BAC', 'proveedor', array['T365 A: ALINSA SA DE CV','ALINSA'], 'costo_comida', 'ALINSA, S.A. DE C.V.', 'Clasificado 10-dic por facturas (costo_comida)', false, true),
 ('T365_UNION_COMERCIAL', 'BAC', 'proveedor', array['T365 A: UNION COMERCIAL DE EL'], 'activo_fijo', 'UNION COMERCIAL DE EL SALVADOR', 'Clasificado 10-dic por facturas (activo_fijo)', false, true),
 ('T365_SOLUCION_DIGITAL', 'BAC', 'proveedor', array['T365 A: SOLUCION DIGITAL SA DE'], 'insumo_venta', 'SOLUCION DIGITAL S.A. DE C.V.', 'Clasificado 10-dic por facturas', false, true),
 ('T365_REMODELACION', 'BAC', 'proveedor', array['T365 A: REMODELACION CONSTRUCC'], 'limpieza', 'REMODELACION, CONSTRUCCION Y SERVICIOS', 'Clasificado 10-dic por facturas (limpieza)', false, true),
 ('T365_GRUPO_DOV', 'BAC', 'proveedor', array['T365 A: GRUPO DOV SA DE CV'], 'gastos_logisticos', 'GRUPO DOV S.A. DE C.V.', 'Clasificado 10-dic por facturas', false, true),
 ('T365_IMEXCA', 'BAC', 'proveedor', array['T365 A: IMEXCA SA DE CV'], 'insumo_venta', 'IMEXCA S.A. DE C.V.', 'Clasificado 10-dic por facturas', false, true),
 ('T365_MEDIA_BCO', 'BAC', 'proveedor', array['T365 A: MEDIA BCO'], 'insumo_venta', 'MEDIA (agencia)', 'Clasificado 10-dic por facturas', true, true),
 ('T365_SAUL_ALAS', 'BAC', 'proveedor', array['T365 A: SAUL ALAS'], 'gastos_logisticos', 'SAUL ALAS', 'Inferido 10-dic: sus facturas son transporte. Confirmar', true, true),
 ('T365_COURIER_INTL', 'BAC', 'proveedor', array['T365 A: COURIER INTERNACIONAL'], 'gastos_logisticos', 'COURIER INTERNACIONAL', 'Inferido 10-dic por nombre', true, true),
 ('T365_TRANS_AUTO', 'BAC', 'proveedor', array['T365 A: TRANS AUTO SA DE CV'], 'gastos_logisticos', 'TRANS AUTO S.A. DE C.V.', 'Inferido 10-dic por nombre', true, true),
 ('T365_GRANJA_COMPADRES', 'BAC', 'proveedor', array['T365 A: GRANJA LOS COMPRADES S'], 'costo_comida', 'GRANJA LOS COMPADRES', 'Inferido 10-dic por nombre', true, true),
 ('T365_MUNDO_CERAMICO', 'BAC', 'proveedor', array['T365 A: MUNDO CERAMICO SADE CV','T365 A: MUNDO CERAMICO SA DE C'], 'activo_fijo', 'MUNDO CERAMICO', 'Inferido 10-dic: material de remodelación', true, true)
on conflict (cuenta_numero, banco) do nothing;
