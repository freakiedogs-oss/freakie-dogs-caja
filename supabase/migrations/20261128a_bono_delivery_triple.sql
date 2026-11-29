-- 28-nov-2026 · Bono de motoristas: tarifa TRIPLE por km
-- Regla (Jose): por calle, < 14 km = normal · 14 a 21 km = doble · más de 21 km = triple.
-- No hay cuádruple. Los umbrales y tarifas viven en config_delivery (editables en Parámetros).

insert into public.config_delivery(parametro, valor) values
  ('km_umbral_triple', '21'),
  ('tarifa_entrega_triple', '1.50')
on conflict (parametro) do nothing;

-- ── Tarifa por viaje (la usan app del motorista, Metas, Bonos y el cálculo mensual) ──
create or replace function public._tarifa_viaje(p_tipo text, p_dist numeric, p_fuera boolean)
returns numeric language sql stable set search_path to 'public' as $$
  select case
    when coalesce(p_fuera,false)
      then coalesce((select valor::numeric from config_delivery where parametro='tarifa_fuera_horario'),3.0)
    when p_tipo = 'mandado'
      then coalesce((select valor::numeric from config_delivery where parametro='tarifa_mandado'),0.5)
    when coalesce(p_dist,0) > coalesce((select valor::numeric from config_delivery where parametro='km_umbral_triple'),21)
      then coalesce((select valor::numeric from config_delivery where parametro='tarifa_entrega_triple'),1.5)
    when coalesce(p_dist,0) >= coalesce((select valor::numeric from config_delivery where parametro='km_umbral_doble'),14)
      then coalesce((select valor::numeric from config_delivery where parametro='tarifa_entrega_larga'),1.0)
    else coalesce((select valor::numeric from config_delivery where parametro='tarifa_entrega_normal'),0.5)
  end;
$$;

-- ── Cierre mensual guardado ──
alter table public.bonos_delivery_mensual
  add column if not exists total_entregas_triple integer not null default 0,
  add column if not exists tarifa_triple numeric;

create or replace function public.calcular_bonos_delivery_mes(p_mes text)
returns integer language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_doble numeric; v_triple numeric;
  v_t_normal numeric; v_t_larga numeric; v_t_triple numeric; v_t_fh numeric; v_t_mandado numeric;
  v_count integer;
begin
  select coalesce(max(valor::numeric) filter (where parametro='km_umbral_doble'),14),
         coalesce(max(valor::numeric) filter (where parametro='km_umbral_triple'),21),
         coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_normal'),0.5),
         coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_larga'),1.0),
         coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_triple'),1.5),
         coalesce(max(valor::numeric) filter (where parametro='tarifa_fuera_horario'),3.0),
         coalesce(max(valor::numeric) filter (where parametro='tarifa_mandado'),0.5)
    into v_doble, v_triple, v_t_normal, v_t_larga, v_t_triple, v_t_fh, v_t_mandado
    from public.config_delivery;

  insert into public.bonos_delivery_mensual (
    mes, empleado_id,
    total_entregas_normal, total_entregas_larga, total_entregas_triple,
    total_fuera_horario, total_mandados,
    tarifa_normal, tarifa_larga, tarifa_triple, tarifa_fuera_horario, tarifa_mandado,
    bono_total, estado, calculado_en)
  select p_mes, v.empleado_id,
    count(*) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) <  v_doble),
    count(*) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) >= v_doble and coalesce(v.distancia_km,0) <= v_triple),
    count(*) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) >  v_triple),
    count(*) filter (where coalesce(v.es_fuera_de_horario,false)),
    count(*) filter (where v.tipo='mandado' and not coalesce(v.es_fuera_de_horario,false)),
    v_t_normal, v_t_larga, v_t_triple, v_t_fh, v_t_mandado,
    round(sum(public._tarifa_viaje(v.tipo, v.distancia_km, v.es_fuera_de_horario)), 2),
    'calculado', now()
  from public.viajes_delivery v
  where to_char(v.fecha, 'YYYY-MM') = p_mes
  group by v.empleado_id
  on conflict (mes, empleado_id) do update set
    total_entregas_normal = excluded.total_entregas_normal,
    total_entregas_larga  = excluded.total_entregas_larga,
    total_entregas_triple = excluded.total_entregas_triple,
    total_fuera_horario   = excluded.total_fuera_horario,
    total_mandados        = excluded.total_mandados,
    tarifa_normal = excluded.tarifa_normal, tarifa_larga = excluded.tarifa_larga,
    tarifa_triple = excluded.tarifa_triple, tarifa_fuera_horario = excluded.tarifa_fuera_horario,
    tarifa_mandado = excluded.tarifa_mandado,
    bono_total            = excluded.bono_total,
    calculado_en          = now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ── App del motorista: desglose con la fila triple ──
create or replace function public.mis_metricas_driver(p_empleado_id uuid, p_mes text default null)
returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  with cfg as (
    select coalesce(max(valor::numeric) filter (where parametro='km_umbral_doble'),14)       as km_doble,
           coalesce(max(valor::numeric) filter (where parametro='km_umbral_triple'),21)      as km_triple,
           coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_normal'),0.5) as t_normal,
           coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_larga'),1.0)  as t_larga,
           coalesce(max(valor::numeric) filter (where parametro='tarifa_entrega_triple'),1.5) as t_triple,
           coalesce(max(valor::numeric) filter (where parametro='tarifa_fuera_horario'),3.0)  as t_fuera,
           coalesce(max(valor::numeric) filter (where parametro='tarifa_mandado'),0.5)        as t_mandado
    from public.config_delivery
  ),
  v as (
    select vd.tipo, vd.distancia_km, vd.es_fuera_de_horario,
      case
        when vd.es_fuera_de_horario then 'fuera'
        when vd.tipo = 'mandado' then 'mandado'
        when coalesce(vd.distancia_km,0) > cfg.km_triple then 'triple'
        when coalesce(vd.distancia_km,0) >= cfg.km_doble then 'larga'
        else 'normal'
      end as bucket
    from public.viajes_delivery vd, cfg
    where vd.empleado_id = p_empleado_id
      and to_char(vd.fecha,'YYYY-MM') = coalesce(p_mes, public._mes_sv())
  )
  select jsonb_build_object(
    'mes', coalesce(p_mes, public._mes_sv()),
    'viajes', count(v.*),
    'km_total', round(coalesce(sum(v.distancia_km),0)::numeric, 1),
    'bono_total', round(coalesce(sum(public._tarifa_viaje(v.tipo, v.distancia_km, v.es_fuera_de_horario)),0)::numeric, 2),
    'entregas', count(*) filter (where v.tipo='entrega'),
    'mandados', count(*) filter (where v.tipo='mandado'),
    'fuera_horario', count(*) filter (where v.es_fuera_de_horario),
    'umbral_km', max(cfg.km_doble),
    'umbral_triple_km', max(cfg.km_triple),
    'desglose', jsonb_build_array(
      jsonb_build_object('key','normal','label','Entregas cerca',
        'cantidad', count(*) filter (where v.bucket='normal'), 'tarifa', max(cfg.t_normal),
        'bono', round((count(*) filter (where v.bucket='normal')) * max(cfg.t_normal), 2)),
      jsonb_build_object('key','larga','label','Entregas dobles',
        'cantidad', count(*) filter (where v.bucket='larga'), 'tarifa', max(cfg.t_larga),
        'bono', round((count(*) filter (where v.bucket='larga')) * max(cfg.t_larga), 2)),
      jsonb_build_object('key','triple','label','Entregas triples',
        'cantidad', count(*) filter (where v.bucket='triple'), 'tarifa', max(cfg.t_triple),
        'bono', round((count(*) filter (where v.bucket='triple')) * max(cfg.t_triple), 2)),
      jsonb_build_object('key','fuera','label','Fuera de horario',
        'cantidad', count(*) filter (where v.bucket='fuera'), 'tarifa', max(cfg.t_fuera),
        'bono', round((count(*) filter (where v.bucket='fuera')) * max(cfg.t_fuera), 2)),
      jsonb_build_object('key','mandado','label','Mandados',
        'cantidad', count(*) filter (where v.bucket='mandado'), 'tarifa', max(cfg.t_mandado),
        'bono', round((count(*) filter (where v.bucket='mandado')) * max(cfg.t_mandado), 2))
    )
  )
  from cfg left join v on true;
$$;

-- ── Torre → Metas: dobles (14–21) y triples (>21) por separado ──
create or replace function public.torre_metas_motoristas(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_sess record;
  v_hoy date := (now() at time zone 'America/El_Salvador')::date;
  v_ini date := date_trunc('month', (now() at time zone 'America/El_Salvador'))::date;
  v_dias_mes int; v_dias_pas int;
  v_meta numeric; v_umbral numeric; v_triple numeric;
begin
  select * into v_sess from public._staff_valida(p_token);
  if not found then raise exception 'Sesión inválida. Entrá con tu PIN.'; end if;
  if v_sess.rol not in ('admin','superadmin','ejecutivo','gerente','jefe_casa_matriz') then
    raise exception 'Tu rol (%) no puede ver las metas de motoristas', v_sess.rol;
  end if;
  v_dias_mes := extract(day from (v_ini + interval '1 month - 1 day'))::int;
  v_dias_pas := extract(day from v_hoy)::int;
  select coalesce(max(valor::numeric) filter (where parametro='meta_bono_mes'), 150),
         coalesce(max(valor::numeric) filter (where parametro='km_umbral_doble'), 14),
         coalesce(max(valor::numeric) filter (where parametro='km_umbral_triple'), 21)
    into v_meta, v_umbral, v_triple from config_delivery;

  return jsonb_build_object(
    'mes', to_char(v_ini, 'YYYY-MM'), 'hoy', v_hoy, 'dias_mes', v_dias_mes, 'dias_pasados', v_dias_pas,
    'meta', v_meta, 'umbral_km', v_umbral, 'umbral_triple_km', v_triple,
    'puede_editar', v_sess.rol in ('admin','superadmin','ejecutivo'),
    'motoristas', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.bono desc, m.nombre) from (
        select e.id empleado_id, e.nombre_completo nombre, s.nombre sucursal,
          count(v.id)::int viajes,
          count(v.id) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) <  v_umbral)::int normales,
          count(v.id) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) >= v_umbral and coalesce(v.distancia_km,0) <= v_triple)::int dobles,
          count(v.id) filter (where v.tipo='entrega' and not coalesce(v.es_fuera_de_horario,false) and coalesce(v.distancia_km,0) >  v_triple)::int triples,
          count(v.id) filter (where v.tipo='mandado' and not coalesce(v.es_fuera_de_horario,false))::int mandados,
          count(v.id) filter (where coalesce(v.es_fuera_de_horario,false))::int fuera_horario,
          count(v.id) filter (where v.fecha = v_hoy)::int viajes_hoy,
          round(coalesce(sum(v.distancia_km),0)::numeric, 1) km,
          round(coalesce(sum(public._tarifa_viaje(v.tipo, v.distancia_km, v.es_fuera_de_horario)) filter (where v.id is not null),0)::numeric, 2) bono,
          round(coalesce(sum(public._tarifa_viaje(v.tipo, v.distancia_km, v.es_fuera_de_horario)) filter (where v.id is not null),0)::numeric
                / greatest(v_dias_pas,1) * v_dias_mes, 2) proyeccion
        from empleados e
        left join sucursales s on s.id = e.sucursal_id
        left join viajes_delivery v on v.empleado_id = e.id and v.fecha >= v_ini and v.fecha <= v_hoy
        where (e.activo and e.es_delivery_driver and e.cargo = 'Motorista')
           or exists (select 1 from viajes_delivery x where x.empleado_id = e.id and x.fecha >= v_ini)
        group by e.id, e.nombre_completo, s.nombre
      ) m), '[]'::jsonb)
  );
end $$;

-- ── Parámetros: permitir editar los 2 campos nuevos ──
create or replace function public.torre_guardar_config_delivery(p_token uuid, p_valores jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_sess record; k text; v text; v_num numeric; v_n int := 0;
begin
  select * into v_sess from public._staff_valida(p_token);
  if v_sess.rol not in ('admin','superadmin','ejecutivo') then
    raise exception 'Tu rol (%) no puede cambiar estos parámetros', v_sess.rol;
  end if;
  for k, v in select * from jsonb_each_text(p_valores) loop
    if k not in ('tarifa_entrega_normal','tarifa_entrega_larga','tarifa_entrega_triple','tarifa_fuera_horario',
                 'tarifa_mandado','km_umbral_doble','km_umbral_triple','envio_gratis_desde','pedido_minimo') then
      continue;
    end if;
    begin v_num := v::numeric; exception when others then
      raise exception 'Valor inválido para %: %', k, v; end;
    if v_num < 0 or v_num > 1000 then raise exception 'Valor fuera de rango para %: %', k, v_num; end if;
    update public.config_delivery set valor = v_num::text where parametro = k;
    if not found then insert into public.config_delivery(parametro, valor) values (k, v_num::text); end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'actualizados', v_n);
end;
$$;
