-- ════════════════════════════════════════════════════════════════════
-- 🙋 Reportes de motoristas (1-dic-2026, Jose)
-- El motorista reporta desde su app: mandado no registrado, km mal marcados,
-- viaje fuera de horario, viaje que no le apareció, u otra cosa. Se lo manda
-- a su jefe directo (gerente de su sucursal; en Cafetalón, Jazmín) o directo
-- a Jazmín / Francisco / Cesar / Jose (p. ej. a quien le pidió el mandado).
-- Le llega por WhatsApp (wa.me desde el teléfono del motorista) con un link
-- donde el jefe aprueba con su PIN. Nada toca el bono hasta que se aprueba.
-- ════════════════════════════════════════════════════════════════════

-- ── Tablas ──────────────────────────────────────────────────────────
create table if not exists public.motorista_reportes (
  id              uuid primary key default gen_random_uuid(),
  empleado_id     uuid not null references public.empleados(id),
  sucursal_id     uuid references public.sucursales(id),
  tipo            text not null check (tipo in ('mandado','km','fuera_horario','viaje_faltante','otro')),
  fecha           date not null,                       -- día del hecho (hora SV)
  viaje_id        uuid references public.viajes_delivery(id),
  numero_orden    text,                                -- viaje_faltante
  descripcion     text not null,
  km_reportado    numeric,                             -- km
  km_sistema      numeric,                             -- km que tenía el viaje al reportar
  aprobador_id    uuid not null references public.usuarios_erp(id),  -- a quién se lo mandó
  estado          text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado','anulado')),
  valor_aprobado  numeric,                             -- km aprobados (puede diferir del reportado)
  comentario      text,                                -- del que resuelve
  resuelto_por    uuid references public.usuarios_erp(id),
  resuelto_at     timestamptz,
  resuelto_via    text,                                -- 'whatsapp' | 'erp'
  viaje_creado_id uuid references public.viajes_delivery(id),
  link_token      uuid not null default gen_random_uuid() unique,
  pin_fallos      int not null default 0,
  creado_at       timestamptz not null default now()
);
create index if not exists motorista_reportes_emp_idx on public.motorista_reportes(empleado_id, creado_at desc);
create index if not exists motorista_reportes_pend_idx on public.motorista_reportes(estado) where estado = 'pendiente';
-- Un solo reporte vivo por viaje y tipo
create unique index if not exists motorista_reportes_viaje_tipo_uq
  on public.motorista_reportes(viaje_id, tipo) where viaje_id is not null and estado in ('pendiente','aprobado');

alter table public.motorista_reportes enable row level security;  -- sin políticas: solo vía RPC

-- Personas que siempre aparecen como destino + su WhatsApp (los jefes de
-- sucursal también guardan acá su número cuando lo registran).
create table if not exists public.reporte_aprobadores (
  usuario_id      uuid primary key references public.usuarios_erp(id),
  telefono        text,
  siempre_visible boolean not null default false,
  orden           int not null default 100,
  actualizado_at  timestamptz not null default now()
);
alter table public.reporte_aprobadores enable row level security;

-- Jefe directo por sucursal cuando NO es el gerente (Cafetalón no tiene).
create table if not exists public.motorista_jefes (
  sucursal_id uuid not null references public.sucursales(id),
  usuario_id  uuid not null references public.usuarios_erp(id),
  primary key (sucursal_id, usuario_id)
);
alter table public.motorista_jefes enable row level security;

-- Jazmín, Francisco, Cesar, Jose: siempre elegibles.
insert into public.reporte_aprobadores(usuario_id, siempre_visible, orden) values
  ('96ea2d18-fc64-4ed3-a366-61d19f0c465a', true, 10),  -- Jazmín
  ('5831606e-ac5d-4904-86b4-9fc017494855', true, 20),  -- Francisco
  ('0a0ad760-38af-43a3-abc0-add9b4c53258', true, 30),  -- Cesar
  ('c67b81a8-d9d3-4be7-9e7b-daf7114f4331', true, 40)   -- Jose
on conflict (usuario_id) do update set siempre_visible = true, orden = excluded.orden;

-- Plaza Cafetalón (M001) → Jazmín
insert into public.motorista_jefes(sucursal_id, usuario_id)
select s.id, '96ea2d18-fc64-4ed3-a366-61d19f0c465a' from public.sucursales s where s.store_code = 'M001'
on conflict do nothing;

-- ── Viajes ajustados por un reporte: que los automáticos no los pisen ──
alter table public.viajes_delivery add column if not exists ajuste_reporte_id uuid;

create or replace function public._viaje_usa_km_ruta()
 returns trigger language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare v_km numeric;
begin
  -- Km aprobado por un jefe en un reporte del motorista: manda sobre Google
  if new.ajuste_reporte_id is not null and new.distancia_fuente = 'reporte' then
    return new;
  end if;
  if new.tipo = 'entrega' and new.orden_id is not null then
    select distancia_ruta_km into v_km from delivery_clientes where id = new.orden_id;
    if v_km is not null then
      new.distancia_recta_km := coalesce(new.distancia_recta_km, new.distancia_km);
      new.distancia_km := v_km;
      new.distancia_fuente := 'google';
    end if;
  end if;
  return new;
end $function$;

create or replace function public.distancia_ruta_guardar(p_id uuid, p_km numeric, p_error text default null)
 returns void language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
begin
  if p_km is null then
    update delivery_clientes set distancia_ruta_intentos = distancia_ruta_intentos + 1,
           distancia_ruta_error = left(p_error, 300) where id = p_id;
    return;
  end if;
  update delivery_clientes set distancia_ruta_km = round(p_km, 2), distancia_ruta_at = now(),
         distancia_ruta_error = null where id = p_id;
  update viajes_delivery set distancia_recta_km = coalesce(distancia_recta_km, distancia_km),
         distancia_km = round(p_km, 2), distancia_fuente = 'google'
   where orden_id = p_id and tipo = 'entrega' and distancia_fuente <> 'google'
     and distancia_fuente is distinct from 'reporte';
end $function$;

create or replace function public.check_fuera_horario()
 returns trigger language plpgsql
as $function$
declare
  v_hora_cierre time;
  v_dia_semana  integer;
begin
  -- Fuera de horario aprobado por un jefe: no se recalcula
  if new.ajuste_reporte_id is not null then return new; end if;
  v_dia_semana := extract(dow from new.fecha)::integer;
  select hora_cierre into v_hora_cierre from public.horarios_sucursal
   where sucursal_id = new.sucursal_id and dia_semana = v_dia_semana and activo = true;
  if v_hora_cierre is null then
    select max(hora_cierre) into v_hora_cierre from public.horarios_sucursal
     where sucursal_id = new.sucursal_id and activo = true;
  end if;
  if new.hora_salida is not null and v_hora_cierre is not null then
    new.es_fuera_de_horario := new.hora_salida > v_hora_cierre;
  end if;
  return new;
end;
$function$;

-- ── Helpers ─────────────────────────────────────────────────────────
create or replace function public._driver_por_token(p_token uuid)
 returns uuid language plpgsql stable security definer set search_path to 'public','pg_temp'
as $function$
declare v uuid;
begin
  select ds.empleado_id into v from driver_sesiones ds join empleados e on e.id = ds.empleado_id
   where ds.token = p_token and ds.expira_at > now() and e.activo limit 1;
  if v is null then raise exception 'Tu sesión venció — salí y entrá de nuevo con tu PIN'; end if;
  return v;
end $function$;

-- Jefes directos de una sucursal: los de motorista_jefes si hay; si no, el
-- gerente de la sucursal (y en Casa Matriz, el jefe de Casa Matriz).
create or replace function public._motorista_jefes(p_sucursal_id uuid)
 returns setof uuid language sql stable security definer set search_path to 'public','pg_temp'
as $function$
  select usuario_id from motorista_jefes mj join usuarios_erp u on u.id = mj.usuario_id and u.activo
   where mj.sucursal_id = p_sucursal_id
  union
  select u.id from usuarios_erp u join sucursales s on s.store_code = u.store_code
   where s.id = p_sucursal_id and u.activo
     and (u.rol = 'gerente' or (s.store_code = 'CM001' and u.rol = 'jefe_casa_matriz'))
     and not exists (select 1 from motorista_jefes where sucursal_id = p_sucursal_id);
$function$;

-- ¿Este usuario puede aprobar este reporte? A quien se lo mandó, el jefe
-- directo de la sucursal, o admin/ejecutivo/superadmin. Nunca el propio motorista.
create or replace function public._reporte_puede_resolver(p_usuario uuid, p_rep public.motorista_reportes)
 returns boolean language sql stable security definer set search_path to 'public','pg_temp'
as $function$
  select exists (
    select 1 from usuarios_erp u
     where u.id = p_usuario and u.activo
       and u.empleado_id is distinct from p_rep.empleado_id
       and (u.id = p_rep.aprobador_id
            or u.rol in ('admin','ejecutivo','superadmin')
            or u.id in (select public._motorista_jefes(p_rep.sucursal_id))));
$function$;

create or replace function public._reporte_tipo_label(p text)
 returns text language sql immutable
as $function$
  select case p when 'mandado' then 'Mandado no registrado' when 'km' then 'Km mal marcados'
    when 'fuera_horario' then 'Viaje fuera de horario' when 'viaje_faltante' then 'Viaje que no apareció'
    else 'Otro' end;
$function$;

create or replace function public._reporte_json(r public.motorista_reportes)
 returns jsonb language sql stable security definer set search_path to 'public','pg_temp'
as $function$
  select jsonb_build_object(
    'id', r.id, 'tipo', r.tipo, 'tipo_label', public._reporte_tipo_label(r.tipo),
    'fecha', r.fecha, 'descripcion', r.descripcion, 'numero_orden', r.numero_orden,
    'km_reportado', r.km_reportado, 'km_sistema', r.km_sistema, 'valor_aprobado', r.valor_aprobado,
    'estado', r.estado, 'comentario', r.comentario, 'resuelto_via', r.resuelto_via,
    'creado', to_char(r.creado_at at time zone 'America/El_Salvador', 'DD/MM HH24:MI'),
    'resuelto', to_char(r.resuelto_at at time zone 'America/El_Salvador', 'DD/MM HH24:MI'),
    'empleado_id', r.empleado_id,
    'motorista', (select nombre_completo from empleados where id = r.empleado_id),
    'sucursal', (select nombre from sucursales where id = r.sucursal_id),
    'aprobador', (select btrim(coalesce(nombre,'')||' '||coalesce(apellido,'')) from usuarios_erp where id = r.aprobador_id),
    'resuelto_por', (select btrim(coalesce(nombre,'')||' '||coalesce(apellido,'')) from usuarios_erp where id = r.resuelto_por),
    'viaje_id', r.viaje_id,
    'viaje', (select jsonb_build_object('fecha', v.fecha, 'tipo', v.tipo, 'km', v.distancia_km,
                'km_recta', v.distancia_recta_km, 'fuente', v.distancia_fuente,
                'fuera_horario', v.es_fuera_de_horario, 'orden', dc.numero_orden,
                'cliente', dc.cliente_nombre, 'direccion', dc.cliente_direccion,
                'entregado', to_char(dc.entregado_at at time zone 'America/El_Salvador', 'HH24:MI'),
                'tarifa', public._tarifa_viaje(v.tipo, v.distancia_km, v.es_fuera_de_horario))
              from viajes_delivery v left join delivery_clientes dc on dc.id = v.orden_id where v.id = r.viaje_id),
    'link_token', r.link_token,
    'bloqueado_link', r.pin_fallos >= 6
  );
$function$;

-- Km recorridos según el GPS del motorista (rastro entre recoger y entregar)
create or replace function public._km_gps_de_puntos(p_pts jsonb)
 returns numeric language sql immutable
as $function$
  with p as (
    select (e->>'lat')::float8 lat, (e->>'lng')::float8 lng, o
      from jsonb_array_elements(coalesce(p_pts,'[]'::jsonb)) with ordinality as t(e, o)
  ), seg as (
    select 6371 * 2 * asin(sqrt(power(sin(radians(lat - lag(lat) over w)/2),2)
             + cos(radians(lag(lat) over w)) * cos(radians(lat)) * power(sin(radians(lng - lag(lng) over w)/2),2))) d
      from p window w as (order by o)
  )
  select case when count(d) < 2 then null else round(sum(d)::numeric, 1) end from seg;
$function$;

-- Detalle completo (con mapa) para quien aprueba
create or replace function public._reporte_detalle(r public.motorista_reportes)
 returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp'
as $function$
declare v_ruta jsonb; v_orden jsonb; v_bono_mes numeric;
begin
  if r.viaje_id is not null then
    v_ruta := public.viaje_ruta_driver(r.empleado_id, r.viaje_id);
  end if;
  if r.tipo = 'viaje_faltante' and r.numero_orden is not null then
    select jsonb_build_object('id', dc.id, 'orden', dc.numero_orden, 'cliente', dc.cliente_nombre,
             'estado', dc.estado, 'direccion', dc.cliente_direccion,
             'entregado', to_char(dc.entregado_at at time zone 'America/El_Salvador', 'DD/MM HH24:MI'),
             'km', coalesce(dc.distancia_ruta_km, dc.distancia_km),
             'motorista', (select nombre_completo from empleados where id = dc.motorista_id),
             'es_suyo', dc.motorista_id = r.empleado_id,
             'ya_tiene_viaje', exists (select 1 from viajes_delivery where orden_id = dc.id))
      into v_orden
      from delivery_clientes dc
     where upper(btrim(dc.numero_orden)) = upper(btrim(r.numero_orden))
     order by dc.created_at desc limit 1;
  end if;
  select round(coalesce(sum(public._tarifa_viaje(tipo, distancia_km, es_fuera_de_horario)),0),2) into v_bono_mes
    from viajes_delivery where empleado_id = r.empleado_id and to_char(fecha,'YYYY-MM') = to_char(r.fecha,'YYYY-MM');
  return public._reporte_json(r) || jsonb_build_object(
    'ruta', v_ruta,
    'km_gps', public._km_gps_de_puntos(v_ruta->'puntos'),
    'orden_encontrada', v_orden,
    'bono_mes', v_bono_mes,
    'tarifa_mandado', public._tarifa_viaje('mandado', 0, false),
    'tarifa_si_aprueba', case r.tipo
        when 'km' then public._tarifa_viaje('entrega', r.km_reportado, false)
        when 'fuera_horario' then public._tarifa_viaje('entrega', 0, true)
        when 'mandado' then public._tarifa_viaje('mandado', 0, false)
        else null end);
end $function$;

-- ── Motorista ───────────────────────────────────────────────────────
-- A quién se lo puede mandar + sus viajes de los últimos 3 días
create or replace function public.motorista_reporte_opciones(p_token uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp'
as $function$
declare v_emp uuid; v_suc uuid;
begin
  v_emp := public._driver_por_token(p_token);
  select sucursal_id into v_suc from empleados where id = v_emp;
  return jsonb_build_object(
    'aprobadores', coalesce((
      select jsonb_agg(x order by x.es_jefe desc, x.orden, x.nombre) from (
        select u.id, btrim(coalesce(u.nombre,'')||' '||coalesce(u.apellido,'')) nombre,
               j.es_jefe, coalesce(ra.orden, 50) orden,
               nullif(regexp_replace(coalesce(ra.telefono,''), '\D', '', 'g'), '') telefono,
               case when j.es_jefe then 'Tu jefe directo' else
                 case u.rol when 'ejecutivo' then 'Dirección' when 'admin' then 'Administración' else u.rol end end etiqueta
          from usuarios_erp u
          join (select id, bool_or(es_jefe) es_jefe from (
                  select public._motorista_jefes(v_suc) id, true es_jefe
                  union all select usuario_id, false from reporte_aprobadores where siempre_visible) z
                 group by id) j on j.id = u.id
          left join reporte_aprobadores ra on ra.usuario_id = u.id
         where u.activo and u.empleado_id is distinct from v_emp) x), '[]'::jsonb),
    'viajes', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'fecha', v.fecha, 'tipo', v.tipo,
               'km', v.distancia_km, 'fuera_horario', v.es_fuera_de_horario,
               'orden', dc.numero_orden, 'cliente', dc.cliente_nombre,
               'entregado', to_char(dc.entregado_at at time zone 'America/El_Salvador', 'HH24:MI'))
             order by v.fecha desc, v.created_at desc)
        from viajes_delivery v left join delivery_clientes dc on dc.id = v.orden_id
       where v.empleado_id = v_emp and v.fecha >= (now() at time zone 'America/El_Salvador')::date - 3), '[]'::jsonb));
end $function$;

create or replace function public.motorista_reporte_crear(p_token uuid, p jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare
  v_emp uuid; v_suc uuid; v_tipo text := p->>'tipo'; v_hoy date := (now() at time zone 'America/El_Salvador')::date;
  v_fecha date; v_viaje viajes_delivery%rowtype; v_desc text := btrim(coalesce(p->>'descripcion',''));
  v_aprob uuid; v_km numeric; v_orden text; r motorista_reportes%rowtype; v_tel text;
begin
  v_emp := public._driver_por_token(p_token);
  select sucursal_id into v_suc from empleados where id = v_emp;

  if v_tipo is null or v_tipo not in ('mandado','km','fuera_horario','viaje_faltante','otro') then
    raise exception 'Elegí qué querés reportar'; end if;
  if length(v_desc) < 8 then raise exception 'Contá un poco más qué pasó (mínimo 8 letras)'; end if;

  begin v_aprob := (p->>'aprobador_id')::uuid; exception when others then v_aprob := null; end;
  if v_aprob is null or not exists (
      select 1 from usuarios_erp u where u.id = v_aprob and u.activo and u.empleado_id is distinct from v_emp
        and (u.id in (select public._motorista_jefes(v_suc))
             or u.id in (select usuario_id from reporte_aprobadores where siempre_visible))) then
    raise exception 'Elegí a quién se lo mandás';
  end if;

  if v_tipo in ('km','fuera_horario') then
    select * into v_viaje from viajes_delivery where id = (p->>'viaje_id')::uuid and empleado_id = v_emp;
    if v_viaje.id is null then raise exception 'Elegí el viaje'; end if;
    if v_viaje.tipo <> 'entrega' then raise exception 'Ese reporte es solo para entregas'; end if;
    v_fecha := v_viaje.fecha;
    v_suc := coalesce(v_viaje.sucursal_id, v_suc);
    if v_tipo = 'km' then
      v_km := nullif(p->>'km_reportado','')::numeric;
      if v_km is null or v_km <= 0 or v_km > 80 then raise exception 'Poné los km que de verdad fueron'; end if;
      if abs(v_km - coalesce(v_viaje.distancia_km,0)) < 0.5 then raise exception 'Son casi los mismos km que ya tiene el viaje'; end if;
    elsif v_viaje.es_fuera_de_horario then
      raise exception 'Ese viaje ya está marcado fuera de horario';
    end if;
  else
    v_fecha := coalesce(nullif(p->>'fecha','')::date, v_hoy);
    if v_tipo = 'viaje_faltante' then
      v_orden := upper(btrim(coalesce(p->>'numero_orden','')));
      if v_orden = '' then raise exception 'Poné el número de orden'; end if;
      if exists (select 1 from viajes_delivery vd join delivery_clientes dc on dc.id = vd.orden_id
                  where upper(btrim(dc.numero_orden)) = v_orden and vd.empleado_id = v_emp) then
        raise exception 'Esa orden ya aparece en tu historial';
      end if;
      if exists (select 1 from motorista_reportes where empleado_id = v_emp and tipo = 'viaje_faltante'
                  and upper(numero_orden) = v_orden and estado in ('pendiente','aprobado')) then
        raise exception 'Ya reportaste esa orden';
      end if;
    end if;
  end if;

  if v_fecha > v_hoy then raise exception 'La fecha no puede ser futura'; end if;
  if v_fecha < v_hoy - 3 then raise exception 'Solo se puede reportar hasta 3 días después'; end if;
  if exists (select 1 from bonos_delivery_mensual where empleado_id = v_emp and estado = 'aprobado'
              and mes = to_char(v_fecha, 'YYYY-MM')) then
    raise exception 'El bono de ese mes ya se cerró';
  end if;
  if v_viaje.id is not null and exists (select 1 from motorista_reportes where viaje_id = v_viaje.id
       and tipo = v_tipo and estado in ('pendiente','aprobado')) then
    raise exception 'Ya hay un reporte de ese viaje';
  end if;

  insert into motorista_reportes(empleado_id, sucursal_id, tipo, fecha, viaje_id, numero_orden, descripcion,
                                 km_reportado, km_sistema, aprobador_id)
  values (v_emp, v_suc, v_tipo, v_fecha, v_viaje.id, v_orden, left(v_desc, 600),
          v_km, v_viaje.distancia_km, v_aprob)
  returning * into r;

  select nullif(regexp_replace(coalesce(telefono,''), '\D', '', 'g'), '') into v_tel
    from reporte_aprobadores where usuario_id = v_aprob;
  return public._reporte_json(r) || jsonb_build_object('telefono', v_tel);
end $function$;

create or replace function public.motorista_mis_reportes(p_token uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp'
as $function$
declare v_emp uuid;
begin
  v_emp := public._driver_por_token(p_token);
  return coalesce((select jsonb_agg(public._reporte_json(r) || jsonb_build_object('telefono',
            (select nullif(regexp_replace(coalesce(telefono,''), '\D', '', 'g'), '') from reporte_aprobadores where usuario_id = r.aprobador_id))
          order by r.creado_at desc)
    from motorista_reportes r
   where r.empleado_id = v_emp and (r.estado = 'pendiente' or r.creado_at > now() - interval '40 days')), '[]'::jsonb);
end $function$;

create or replace function public.motorista_reporte_anular(p_token uuid, p_id uuid)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare v_emp uuid;
begin
  v_emp := public._driver_por_token(p_token);
  update motorista_reportes set estado = 'anulado', resuelto_at = now()
   where id = p_id and empleado_id = v_emp and estado = 'pendiente';
  if not found then raise exception 'Ese reporte ya no se puede anular'; end if;
  return jsonb_build_object('ok', true);
end $function$;

-- ── Resolver (común a WhatsApp y ERP) ───────────────────────────────
create or replace function public._reporte_resolver(p_id uuid, p_usuario uuid, p_accion text,
                                                    p_valor numeric, p_comentario text, p_via text)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare r motorista_reportes%rowtype; v_viaje uuid; v_km numeric; v_dc delivery_clientes%rowtype;
begin
  select * into r from motorista_reportes where id = p_id for update;
  if r.id is null then raise exception 'El reporte no existe'; end if;
  if r.estado <> 'pendiente' then raise exception 'Este reporte ya está %', r.estado; end if;
  if not public._reporte_puede_resolver(p_usuario, r) then raise exception 'No podés aprobar reportes de este motorista'; end if;
  if p_accion not in ('aprobar','rechazar') then raise exception 'Acción inválida'; end if;

  if p_accion = 'rechazar' then
    if length(btrim(coalesce(p_comentario,''))) < 4 then raise exception 'Escribí por qué lo rechazás'; end if;
    update motorista_reportes set estado = 'rechazado', comentario = left(btrim(p_comentario), 400),
           resuelto_por = p_usuario, resuelto_at = now(), resuelto_via = p_via where id = r.id;
    return public._reporte_json((select x from motorista_reportes x where x.id = r.id));
  end if;

  if exists (select 1 from bonos_delivery_mensual where empleado_id = r.empleado_id and estado = 'aprobado'
              and mes = to_char(r.fecha, 'YYYY-MM')) then
    raise exception 'El bono de ese mes ya se cerró; no se puede cambiar';
  end if;

  if r.tipo = 'mandado' then
    insert into viajes_delivery(fecha, empleado_id, sucursal_id, tipo, distancia_km, es_fuera_de_horario,
                                descripcion_mandado, asignado_por, notas, ajuste_reporte_id)
    values (r.fecha, r.empleado_id, r.sucursal_id, 'mandado', 0, false, r.descripcion, p_usuario,
            'Reportado por el motorista, aprobado en la app', r.id)
    returning id into v_viaje;

  elsif r.tipo = 'km' then
    v_km := coalesce(p_valor, r.km_reportado);
    if v_km is null or v_km <= 0 or v_km > 80 then raise exception 'Km inválidos'; end if;
    update viajes_delivery
       set distancia_recta_km = coalesce(distancia_recta_km, distancia_km),
           distancia_km = round(v_km, 2), distancia_fuente = 'reporte', ajuste_reporte_id = r.id
     where id = r.viaje_id;

  elsif r.tipo = 'fuera_horario' then
    update viajes_delivery set es_fuera_de_horario = true, ajuste_reporte_id = r.id where id = r.viaje_id;

  elsif r.tipo = 'viaje_faltante' then
    select * into v_dc from delivery_clientes
     where upper(btrim(numero_orden)) = upper(btrim(r.numero_orden)) order by created_at desc limit 1;
    if v_dc.id is null then raise exception 'No encontré la orden %, no se puede aprobar (rechazalo o corregí desde la Torre)', r.numero_orden; end if;
    if exists (select 1 from viajes_delivery where orden_id = v_dc.id) then
      raise exception 'Esa orden ya tiene un viaje registrado (de otro motorista o del mismo)';
    end if;
    insert into viajes_delivery(fecha, empleado_id, sucursal_id, orden_id, tipo, distancia_km,
                                es_fuera_de_horario, asignado_por, notas)
    values (coalesce((v_dc.entregado_at at time zone 'America/El_Salvador')::date, r.fecha), r.empleado_id,
            coalesce(v_dc.sucursal_id, r.sucursal_id), v_dc.id, 'entrega',
            coalesce(v_dc.distancia_ruta_km, v_dc.distancia_km, 0), false, p_usuario,
            'Viaje reportado por el motorista, aprobado en la app')
    returning id into v_viaje;
    update viajes_delivery set ajuste_reporte_id = r.id where id = v_viaje;
  end if;

  update motorista_reportes
     set estado = 'aprobado', valor_aprobado = case when r.tipo = 'km' then round(v_km, 2) end,
         comentario = nullif(left(btrim(coalesce(p_comentario,'')), 400), ''),
         resuelto_por = p_usuario, resuelto_at = now(), resuelto_via = p_via,
         viaje_creado_id = v_viaje,
         viaje_id = coalesce(r.viaje_id, v_viaje)
   where id = r.id;
  return public._reporte_json((select x from motorista_reportes x where x.id = r.id));
end $function$;

-- ── Link de WhatsApp (sin sesión: link + PIN del jefe) ──────────────
-- Del PIN pueden salir varios usuarios (los PIN no son únicos): se toma
-- el primero que tenga permiso sobre este reporte.
create or replace function public._reporte_link_usuario(r public.motorista_reportes, p_pin text)
 returns uuid language sql stable security definer set search_path to 'public','pg_temp'
as $function$
  select u.id from usuarios_erp u
   where u.activo and u.pin = btrim(coalesce(p_pin,'')) and length(btrim(coalesce(p_pin,''))) >= 4
     and public._reporte_puede_resolver(u.id, r)
   order by (u.id = r.aprobador_id) desc limit 1;
$function$;

create or replace function public.reporte_link_abrir(p_link uuid, p_pin text)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare r motorista_reportes%rowtype; v_u uuid;
begin
  select * into r from motorista_reportes where link_token = p_link;
  if r.id is null then raise exception 'Link no válido'; end if;
  if r.pin_fallos >= 6 then raise exception 'Demasiados PIN incorrectos. Aprobalo desde el ERP (Delivery → Reportes de motoristas)'; end if;
  v_u := public._reporte_link_usuario(r, p_pin);
  if v_u is null then
    update motorista_reportes set pin_fallos = pin_fallos + 1 where id = r.id;
    raise exception 'PIN incorrecto o sin permiso para este reporte';
  end if;
  update motorista_reportes set pin_fallos = 0 where id = r.id and pin_fallos > 0;
  return public._reporte_detalle(r) || jsonb_build_object('yo',
    (select btrim(coalesce(nombre,'')||' '||coalesce(apellido,'')) from usuarios_erp where id = v_u));
end $function$;

create or replace function public.reporte_link_resolver(p_link uuid, p_pin text, p_accion text,
                                                        p_valor numeric default null, p_comentario text default null)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare r motorista_reportes%rowtype; v_u uuid;
begin
  select * into r from motorista_reportes where link_token = p_link;
  if r.id is null then raise exception 'Link no válido'; end if;
  if r.pin_fallos >= 6 then raise exception 'Link bloqueado por PIN incorrectos'; end if;
  v_u := public._reporte_link_usuario(r, p_pin);
  if v_u is null then
    update motorista_reportes set pin_fallos = pin_fallos + 1 where id = r.id;
    raise exception 'PIN incorrecto o sin permiso para este reporte';
  end if;
  return public._reporte_resolver(r.id, v_u, p_accion, p_valor, p_comentario, 'whatsapp');
end $function$;

-- ── ERP (mismo patrón que cupones/horarios: p_quien = usuarios_erp.id) ──
create or replace function public.reportes_motoristas_listar(p_quien text, p_estado text default 'pendiente')
 returns jsonb language plpgsql stable security definer set search_path to 'public','pg_temp'
as $function$
declare u record; v_todos boolean;
begin
  u := public._cupon_regalo_quien(p_quien);
  v_todos := u.rol in ('admin','ejecutivo','superadmin');
  if not v_todos and u.rol not in ('gerente','jefe_casa_matriz')
     and not exists (select 1 from motorista_jefes where usuario_id = u.id) then
    raise exception 'Sin acceso a reportes de motoristas';
  end if;
  return jsonb_build_object(
    'yo', u.id, 've_todos', v_todos,
    'mi_telefono', (select telefono from reporte_aprobadores where usuario_id = u.id),
    'pendientes', (select count(*) from motorista_reportes r where r.estado = 'pendiente'
                    and public._reporte_puede_resolver(u.id, r)),
    'reportes', coalesce((
      select jsonb_agg(public._reporte_detalle(r) order by r.creado_at desc)
        from motorista_reportes r
       where public._reporte_puede_resolver(u.id, r)
         and (coalesce(p_estado,'todos') = 'todos' or r.estado = p_estado)
         and (r.estado = 'pendiente' or r.creado_at > now() - interval '60 days')), '[]'::jsonb));
end $function$;

create or replace function public.reporte_motorista_resolver(p_quien text, p_id uuid, p_accion text,
                                                             p_valor numeric default null, p_comentario text default null)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare u record;
begin
  u := public._cupon_regalo_quien(p_quien);
  return public._reporte_resolver(p_id, u.id, p_accion, p_valor, p_comentario, 'erp');
end $function$;

create or replace function public.reporte_aprobador_set_telefono(p_quien text, p_telefono text)
 returns jsonb language plpgsql security definer set search_path to 'public','pg_temp'
as $function$
declare u record; v_tel text := regexp_replace(coalesce(p_telefono,''), '\D', '', 'g');
begin
  u := public._cupon_regalo_quien(p_quien);
  if length(v_tel) = 8 then v_tel := '503' || v_tel; end if;
  if v_tel <> '' and length(v_tel) < 11 then raise exception 'Número inválido (8 dígitos)'; end if;
  insert into reporte_aprobadores(usuario_id, telefono) values (u.id, nullif(v_tel,''))
  on conflict (usuario_id) do update set telefono = excluded.telefono, actualizado_at = now();
  return jsonb_build_object('ok', true, 'telefono', nullif(v_tel,''));
end $function$;

-- ── Permisos de ejecución ───────────────────────────────────────────
revoke all on function public._reporte_resolver(uuid, uuid, text, numeric, text, text) from public, anon, authenticated;
revoke all on function public._driver_por_token(uuid) from public, anon, authenticated;
revoke all on function public._reporte_detalle(public.motorista_reportes) from public, anon, authenticated;
revoke all on function public._reporte_link_usuario(public.motorista_reportes, text) from public, anon, authenticated;
grant execute on function public.motorista_reporte_opciones(uuid) to anon, authenticated;
grant execute on function public.motorista_reporte_crear(uuid, jsonb) to anon, authenticated;
grant execute on function public.motorista_mis_reportes(uuid) to anon, authenticated;
grant execute on function public.motorista_reporte_anular(uuid, uuid) to anon, authenticated;
grant execute on function public.reporte_link_abrir(uuid, text) to anon, authenticated;
grant execute on function public.reporte_link_resolver(uuid, text, text, numeric, text) to anon, authenticated;
grant execute on function public.reportes_motoristas_listar(text, text) to anon, authenticated;
grant execute on function public.reporte_motorista_resolver(text, uuid, text, numeric, text) to anon, authenticated;
grant execute on function public.reporte_aprobador_set_telefono(text, text) to anon, authenticated;

-- Pantalla del ERP en el menú
insert into public.permisos_rol(rol, nav_key)
select x, 'reportes-motoristas' from unnest(array['gerente','jefe_casa_matriz','admin','ejecutivo','superadmin']) x
where not exists (select 1 from public.permisos_rol where rol = x and nav_key = 'reportes-motoristas');
