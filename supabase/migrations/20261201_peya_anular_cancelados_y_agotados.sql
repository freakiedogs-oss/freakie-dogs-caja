-- PedidosYa: tres cambios del 1-dic-2026 (pedido de Jose).
--
-- 1) Un pedido que PedidosYa cancela DESPUÉS de que el motorista lo retiró ya no
--    queda como venta. Antes la cuenta quedaba «cobrada» con una nota para revisar
--    en la liquidación, y la venta de la sucursal se inflaba. Ahora la cuenta pasa a
--    «cancelada» y el pago `pedidos_ya` se anula. La nota de liquidación se mantiene:
--    si PedidosYa igual paga (p. ej. NEVER_DELIVERED por culpa del motorista), se
--    reclama con eso. Nunca se toca una cuenta con DTE emitido (eso es fiscal).
-- 2) Rechazo automático con ITEM_UNAVAILABLE si el pedido trae algo marcado en
--    «Se acabó» en esa sucursal. PedidosYa sólo acepta ese motivo ANTES de aceptar,
--    y la aceptación es automática: es el único momento en que se puede.
-- 3) «No lo podemos preparar»: para un pedido ya aceptado, la API no permite
--    cancelarlo con ese motivo. Queda registrado (PIN de gerente), cocina se entera
--    de que no lo prepare y la tarjeta le dice a la tienda que lo cancele con
--    soporte de PedidosYa.

-- ---------- 1) Anular la venta de lo que PedidosYa canceló tras el retiro ----------
create or replace function public._peya_anular_cuenta_cobrada(p_cuenta_id uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare c record; v_pagos int := 0;
begin
  select * into c from public.pos_cuentas where id = p_cuenta_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'cuenta_no_existe'); end if;
  if c.estado = 'cancelada' then return jsonb_build_object('ok', true, 'ya_cancelada', true); end if;
  if c.estado <> 'cobrada' then return jsonb_build_object('ok', false, 'error', 'no_cobrada', 'estado', c.estado); end if;

  -- Fiscal: con DTE emitido no se anula acá (haría falta nota de crédito).
  if c.dte_uuid is not null or c.dte_sello is not null then
    update public.pos_cuentas
       set notas_internas = left(concat_ws(' · ',
             '⚠️ PedidosYa canceló DESPUÉS de que el pedido salió (' || p_motivo || ')' ||
             ' — tiene DTE: NO se anuló, requiere nota de crédito',
             nullif(notas_internas, '')), 1000),
           updated_at = now()
     where id = c.id;
    return jsonb_build_object('ok', false, 'error', 'tiene_dte', 'cuenta_id', c.id);
  end if;

  update public.pos_cuenta_pagos
     set anulado = true, anulado_at = now(),
         anulado_motivo = left('PedidosYa canceló después del retiro: ' || p_motivo, 300)
   where cuenta_id = c.id and not coalesce(anulado, false);
  get diagnostics v_pagos = row_count;

  update public.pos_cuentas
     set estado = 'cancelada',
         cancelada_motivo = left('PedidosYa canceló después del retiro: ' || p_motivo ||
                                 ' · venta anulada', 500),
         notas_internas = left(concat_ws(' · ',
           '⚠️ PedidosYa canceló DESPUÉS de que el pedido salió (' || p_motivo || ')' ||
           ' — venta anulada; revisar en la liquidación si PedidosYa igual lo paga',
           nullif(notas_internas, '')), 1000),
         updated_at = now()
   where id = c.id;

  return jsonb_build_object('ok', true, 'cuenta_id', c.id, 'total', c.total, 'pagos_anulados', v_pagos);
end;
$$;

create or replace function public.peya_cancelar_cuenta(p_orden_id bigint, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  o         record;
  c         record;
  v_motivo  text;
  v_filas   int := 0;
  v_listas  int := 0;
  v_anul    jsonb;
begin
  select * into o from peya_ordenes where id = p_orden_id for update;
  if not found then raise exception 'Pedido % no existe', p_orden_id; end if;

  v_motivo := coalesce(nullif(btrim(p_motivo), ''), 'cancelado en PedidosYa');

  if o.pos_cuenta_id is null then
    return jsonb_build_object('ok', true, 'sin_cuenta', true,
      'aviso', 'El pedido no había bajado a cocina: no hay nada que cancelar');
  end if;

  select * into c from pos_cuentas where id = o.pos_cuenta_id for update;
  if not found then
    return jsonb_build_object('ok', true, 'sin_cuenta', true,
      'aviso', 'La cuenta ya no existe');
  end if;

  if c.estado = 'cancelada' then
    return jsonb_build_object('ok', true, 'ya_cancelada', true, 'cuenta_id', c.id);
  end if;

  select count(*), count(*) filter (where estado = 'completado')
    into v_filas, v_listas
    from pos_cocina_queue where cuenta_id = c.id;

  -- Cocina se entera SIEMPRE, esté la cuenta cobrada o no: la bolsa es física.
  update pos_cocina_queue
     set estado = 'cancelado',
         completado_at = null,
         nota_pedido = left(concat_ws(' · ',
           '❌ CANCELADO EN PEDIDOSYA — NO ENTREGAR', v_motivo,
           nullif(nota_pedido, '')), 500)
   where cuenta_id = c.id;

  if c.estado = 'cobrada' then
    -- La comida ya salió con un motorista: la venta se anula (1-dic-2026).
    v_anul := public._peya_anular_cuenta_cobrada(c.id, v_motivo);

    update peya_ordenes
       set estado = 'cancelado', cancelado_at = now(), actualizado_at = now(),
           notas = left('cancelado por PedidosYa después del retiro: ' || v_motivo ||
                        case when coalesce((v_anul->>'ok')::boolean, false)
                             then ' · venta anulada' else ' · ' || coalesce(v_anul->>'error', '') end, 500)
     where id = p_orden_id;

    return jsonb_build_object('ok', true, 'cuenta_id', c.id,
      'numero_orden', c.numero_orden, 'ya_cobrada', true, 'total', c.total,
      'anulada', coalesce((v_anul->>'ok')::boolean, false), 'anulacion', v_anul,
      'lineas', v_filas, 'lineas_listas', v_listas,
      'aviso', 'PedidosYa canceló con el pedido ya retirado: la venta se anuló. ' ||
               'Revisar en la liquidación si PedidosYa igual lo paga.');
  end if;

  update pos_cuentas
     set estado = 'cancelada',
         cancelada_motivo = left('PedidosYa: ' || v_motivo, 500),
         updated_at = now()
   where id = c.id;

  update peya_ordenes
     set estado = 'cancelado', cancelado_at = now(), actualizado_at = now(),
         notas = left('cancelado por PedidosYa: ' || v_motivo, 500)
   where id = p_orden_id;

  return jsonb_build_object('ok', true, 'cuenta_id', c.id,
    'numero_orden', c.numero_orden, 'total', c.total,
    'lineas', v_filas, 'lineas_listas', v_listas,
    'aviso', case when v_listas > 0
      then v_listas || ' de ' || v_filas || ' líneas ya estaban hechas: hay comida que descartar'
      else 'Se alcanzó a parar antes de que cocina terminara' end);
end;
$$;

-- El ensayo de homologación esperaba el comportamiento viejo (cuenta cobrada intacta).
do $$
declare d text;
begin
  select pg_get_functiondef('public.peya_ensayo_pedido(integer, text, jsonb, jsonb)'::regprocedure) into d;
  if d is null then return; end if;
  d := replace(d,
    $x$if c.estado <> 'cobrada' then v_fallos := v_fallos || ('cancelar cobrada cambió estado a ' || c.estado); end if;$x$,
    $x$if c.estado <> 'cancelada' then v_fallos := v_fallos || ('cancelar cobrada no anuló la cuenta: ' || c.estado); end if;$x$);
  d := replace(d,
    $x$if v_i <> 1 then v_fallos := v_fallos || ('cancelar cobrada tocó el pago'::text); end if;$x$,
    $x$if v_i <> 0 then v_fallos := v_fallos || ('cancelar cobrada no anuló el pago'::text); end if;$x$);
  execute d;
end $$;

-- ---------- 2) Rechazo automático si trae algo de «Se acabó» ----------
-- Qué productos marcados en «Se acabó» trae el pedido. Usa los mismos ids que ya se
-- mandaron a PedidosYa para apagarlos (peya_item_cola), comparados contra todos los
-- remoteCode del pedido (productos, opciones y extras a cualquier profundidad).
create or replace function public.peya_pedido_agotados(p_orden_id bigint)
returns text
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with o as (select * from public.peya_ordenes where id = p_orden_id),
  codigos as (
    select distinct (jsonb_path_query(o.payload, 'lax $.products.**.remoteCode') #>> '{}') cod from o
  )
  select string_agg(distinct coalesce(b.nombre, b.clave), ', ')
    from o
    join public.producto_bloqueo b on b.sucursal_id = o.sucursal_id
   where b.liberado_at is null and (b.hasta is null or b.hasta > now())
     and exists (
       select 1
         from public.peya_item_cola q, jsonb_array_elements(q.items) e
        where q.id = (select max(q2.id) from public.peya_item_cola q2
                       where q2.bloqueo_id = b.id and not q2.disponible)
          and (e->>'id') in (select cod from codigos));
$$;

create or replace function public.peya_auto_decidir(p_orden_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  o          record;
  v_auto     boolean;
  v_store    text;
  v_turno    uuid;
  v_agotados text;
begin
  select * into o from peya_ordenes where id = p_orden_id;
  if not found then return jsonb_build_object('accion','nada','motivo','pedido_no_existe'); end if;

  if o.estado <> 'recibido' then
    return jsonb_build_object('accion','nada','motivo','ya_contestado','estado',o.estado);
  end if;

  select coalesce(vm.auto_aceptar, false) into v_auto
    from peya_vendor_map vm where vm.remote_id = o.vendor_remote_id;
  if not coalesce(v_auto, false) then
    return jsonb_build_object('accion','nada','motivo','auto_aceptar_apagado');
  end if;

  if o.sucursal_id is null then
    return jsonb_build_object('accion','nada','motivo','sucursal_sin_mapear');
  end if;

  select store_code into v_store from sucursales where id = o.sucursal_id;

  select t.id into v_turno from pos_turnos t
   where t.store_code = v_store and t.cerrado_at is null
   order by t.abierto_at desc limit 1;

  if v_turno is null then
    return jsonb_build_object('accion','rechazar','motivo','CLOSED',
      'mensaje','Local cerrado en este momento', 'store_code', v_store);
  end if;

  -- Algo del pedido está marcado «Se acabó» en esta sucursal: se rechaza antes de
  -- aceptar, que es el único momento en que PedidosYa admite ITEM_UNAVAILABLE.
  begin
    v_agotados := public.peya_pedido_agotados(p_orden_id);
  exception when others then
    v_agotados := null;  -- ante la duda se acepta: un error acá no puede frenar ventas
  end;
  if v_agotados is not null and not coalesce(o.es_prueba, false) then
    return jsonb_build_object('accion','rechazar','motivo','ITEM_UNAVAILABLE',
      'mensaje', left('Se acabó: ' || v_agotados, 200), 'store_code', v_store);
  end if;

  return jsonb_build_object('accion','aceptar','store_code',v_store,
    'turno_id',v_turno,
    'crear_comanda', coalesce(public.peya_debe_cocinar(p_orden_id), false),
    'es_prueba', coalesce(o.es_prueba,false));
end;
$$;

-- ---------- 3) «No lo podemos preparar» (pedido ya aceptado) ----------
alter table public.peya_ordenes
  add column if not exists sin_cumplir_at     timestamptz,
  add column if not exists sin_cumplir_por    text,
  add column if not exists sin_cumplir_motivo text,
  add column if not exists sin_cumplir_nota   text;

create or replace function public.peya_reportar_sin_cumplir(
  p_pin text, p_orden_id bigint, p_motivo text, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare g jsonb; o record; v_suc uuid; v_txt text;
begin
  g := public.peya_es_gerente(p_pin);
  if not coalesce((g->>'ok')::boolean, false) then raise exception 'Ese PIN no es de un gerente'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'Elegí el motivo'; end if;

  select * into o from public.peya_ordenes where id = p_orden_id for update;
  if not found then raise exception 'Ese pedido no existe'; end if;
  if o.estado not in ('aceptado', 'preparado') then
    raise exception 'Sólo se reporta un pedido aceptado que todavía no salió (está %)', o.estado;
  end if;

  -- Un gerente de tienda sólo reporta pedidos de su sucursal.
  select id into v_suc from public.sucursales where store_code = g->>'store_code';
  if v_suc is not null and v_suc <> o.sucursal_id
     and not exists (select 1 from public.usuarios_erp u where u.pin = btrim(p_pin) and u.activo
                       and u.rol in ('admin','superadmin','ejecutivo','jefe_casa_matriz')) then
    raise exception 'Ese pedido es de otra sucursal';
  end if;

  v_txt := btrim(p_motivo) || coalesce(' · ' || nullif(btrim(coalesce(p_nota, '')), ''), '');

  update public.peya_ordenes
     set sin_cumplir_at = now(), sin_cumplir_por = g->>'nombre',
         sin_cumplir_motivo = btrim(p_motivo), sin_cumplir_nota = nullif(btrim(coalesce(p_nota, '')), ''),
         actualizado_at = now()
   where id = o.id;

  -- Cocina: que no lo arme (o que lo aparte si ya está).
  if o.pos_cuenta_id is not null then
    update public.pos_cocina_queue
       set nota_pedido = left(concat_ws(' · ',
             '⛔ NO PREPARAR — se está cancelando con PedidosYa', v_txt,
             nullif(nota_pedido, '')), 500)
     where cuenta_id = o.pos_cuenta_id and estado <> 'cancelado';
    update public.pos_cuentas
       set notas_internas = left(concat_ws(' · ',
             '⛔ No se pudo preparar (' || v_txt || ') · reportó ' || (g->>'nombre') ||
             ' · pendiente de cancelar con soporte de PedidosYa',
             nullif(notas_internas, '')), 1000),
           updated_at = now()
     where id = o.pos_cuenta_id;
  end if;

  return jsonb_build_object('ok', true, 'gerente', g->>'nombre');
end;
$$;

-- La bandeja muestra el reporte en la tarjeta.
do $$
declare d text;
begin
  select pg_get_functiondef('public.peya_panel(text)'::regprocedure) into d;
  if position('sin_cumplir_at' in d) > 0 then return; end if;
  d := replace(d,
    'o.devuelto_at, o.devuelto_por, o.devolucion_motivo, o.devolucion_nota, o.devolucion_foto_url,',
    'o.devuelto_at, o.devuelto_por, o.devolucion_motivo, o.devolucion_nota, o.devolucion_foto_url,
      o.sin_cumplir_at, o.sin_cumplir_por, o.sin_cumplir_motivo, o.sin_cumplir_nota,');
  if position('sin_cumplir_at' in d) = 0 then raise exception 'peya_panel: no se encontró dónde agregar los campos'; end if;
  execute d;
end $$;

revoke all on function public._peya_anular_cuenta_cobrada(uuid, text) from public, anon, authenticated;
revoke all on function public.peya_pedido_agotados(bigint) from public, anon, authenticated;
revoke all on function public.peya_reportar_sin_cumplir(text, bigint, text, text) from public;
grant execute on function public.peya_reportar_sin_cumplir(text, bigint, text, text) to anon, authenticated, service_role;
