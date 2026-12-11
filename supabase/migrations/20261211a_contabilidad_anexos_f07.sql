-- Anexos F-07 (IVA mensual) para el contador — 11-dic-2026
-- «Ángel tiene que recibir los anexos del F-07 que genera el ERP: descargables
--  desde la UI para cualquier mes y por correo, solos, el día 5 de cada mes.»
--
-- Qué agrega (todo NUEVO: no había nada de contabilidad en la base para Freakie;
-- los pf_common.v_libro_* y kaeru/kako/kwa.v_f14_* son de OTROS tenants y no se tocan):
--   1) contabilidad_config                  destinatarios del envío (sin correos en el repo: se cargan aparte)
--   2) contabilidad_clasificacion_proveedor clasificación de Renta (cols R;S;T del anexo de compras) por NIT,
--                                           sembrada con la que usó Ángel en dic-2025
--   3) contabilidad_envios                  bitácora de cada envío (periodo, destinatarios, archivos, ok, error)
--   4) RPC de lectura (fuente única para la UI y la Edge Function anexos-contador-mensual):
--        contabilidad_f07_cf_diario(desde, hasta)   facturas 01 por día y fuente (QUANTO + POS)
--        contabilidad_f07_emitidos(desde, hasta)    CCF/NC/ND/exportación emitidos (QUANTO + POS)
--        contabilidad_f07_compras(desde, hasta)     compras_dte recibidas por Freakie (03/05/06/07)
--   5) contabilidad_enviar_anexos(mes)  botón «Enviar al contador ahora» (dispara la función con el
--      secreto interno; el secreto nunca pasa por el navegador) + contabilidad_envios_recientes()
--   6) pg_cron día 5, 14:07 UTC (08:07 SV) → mes anterior.
--
-- Fuentes de ventas: UNIÓN de quanto_ordenes y dte_service.documents (business_id de Freakie fijo).
-- No hay corte limpio el 10-jul: el POS se desplegó por sucursal (quanto tiene datos hasta el 30-jul y
-- dte_service arranca el 7-jul) y no comparten ningún codigo_generacion. Un corte por fecha perdería ventas.
-- dte_service: solo ambiente '01' (producción), con sello, estado aceptado/contingencia.
--
-- ⚠️ Solo LECTURA sobre dte_service: no toca emisión, firma ni transmisión.
-- ⚠️ Después de aplicar:
--    a) cargar destinatarios:  update public.contabilidad_config set destinatarios = array['…'] where id = 1;
--    b) desplegar la Edge Function `anexos-contador-mensual` con --no-verify-jwt y sus secrets
--       (CONTADOR_MAILER_URL + CONTADOR_MAILER_SECRET, o RESEND_API_KEY + RESEND_FROM).
--    c) agregar los RPC al gate CONTABILIDAD_OBJETOS de api/supaproxy.js (ya va en el mismo cambio).
set local lock_timeout = '5s';

-- ── 1) Configuración ─────────────────────────────────────────────────────────
create table if not exists public.contabilidad_config (
  id                 int primary key default 1 check (id = 1),
  destinatarios      text[] not null default '{}',
  cc                 text[] not null default '{}',
  activo             boolean not null default true,
  ultimo_disparo_at  timestamptz,
  updated_at         timestamptz not null default now()
);
insert into public.contabilidad_config (id) values (1) on conflict (id) do nothing;

-- ── 2) Clasificación de Renta por proveedor (anexo 3, columnas Q;R;S;T) ──────
-- tipo_operacion (Q): null = automático (1 si hay gravadas, 2 si solo exentas).
-- clasificacion (R): 1 costo · 2 gasto.  sector (S).  tipo_costo_gasto (T).
-- Si un NIT no está acá, el generador usa: 1;2;2;1 para servicios/bancos/telecom/energía y 1;1;2;5 para el resto.
create table if not exists public.contabilidad_clasificacion_proveedor (
  nit               text primary key check (nit ~ '^[0-9]{9,14}$'),
  tipo_operacion    text check (tipo_operacion in ('1','2','3','4')),
  clasificacion     text not null check (clasificacion ~ '^[0-9]$'),
  sector            text not null check (sector ~ '^[0-9]$'),
  tipo_costo_gasto  text not null check (tipo_costo_gasto ~ '^[0-9]{1,2}$'),
  nota              text,
  updated_at        timestamptz not null default now()
);

insert into public.contabilidad_clasificacion_proveedor (nit, clasificacion, sector, tipo_costo_gasto) values
  ('02040305560017', '2', '2', '1'),
  ('02101911710016', '1', '2', '5'),
  ('03150512091019', '1', '2', '5'),
  ('05110410951086', '1', '2', '5'),
  ('05110902151018', '1', '2', '5'),
  ('05112308101011', '1', '2', '5'),
  ('05122411781050', '2', '2', '2'),
  ('06140104620021', '2', '2', '1'),
  ('06140108580017', '2', '2', '2'),
  ('06140205031020', '2', '2', '1'),
  ('06140210891046', '2', '2', '2'),
  ('06140303881024', '1', '2', '5'),
  ('06140307951051', '2', '2', '1'),
  ('06140402570019', '2', '2', '1'),
  ('06140409870045', '1', '2', '5'),
  ('06140410021046', '2', '2', '1'),
  ('06140504931046', '1', '2', '5'),
  ('06140507141020', '1', '2', '5'),
  ('06140602141037', '2', '2', '1'),
  ('06140609840012', '1', '2', '5'),
  ('06140806191033', '2', '2', '1'),
  ('06140809001065', '2', '2', '1'),
  ('06140902840024', '1', '2', '5'),
  ('06140911221096', '2', '2', '2'),
  ('06141009971020', '2', '2', '1'),
  ('06141101690011', '1', '2', '5'),
  ('06141107870011', '2', '2', '1'),
  ('06141209181031', '1', '2', '5'),
  ('06141210830014', '1', '2', '5'),
  ('06141403161033', '2', '2', '1'),
  ('06141403231015', '2', '2', '1'),
  ('06141501850042', '1', '2', '5'),
  ('06141512201045', '2', '2', '1'),
  ('06141603991030', '1', '2', '5'),
  ('06141611951013', '2', '2', '1'),
  ('06141612021044', '2', '2', '1'),
  ('06141710081063', '2', '2', '1'),
  ('06141810840067', '1', '2', '5'),
  ('06141810901033', '2', '2', '1'),
  ('06141909001034', '2', '2', '1'),
  ('06142008011037', '1', '2', '5'),
  ('06142202570162', '2', '2', '1'),
  ('06142211860013', '1', '2', '5'),
  ('06142303911015', '2', '2', '1'),
  ('06142307091063', '2', '2', '2'),
  ('06142312610117', '2', '2', '1'),
  ('06142407500017', '2', '2', '1'),
  ('06142409081070', '2', '2', '1'),
  ('06142409151044', '2', '2', '1'),
  ('06142410141010', '2', '2', '1'),
  ('06142410840014', '2', '2', '1'),
  ('06142501071049', '1', '2', '5'),
  ('06142510021011', '1', '2', '5'),
  ('06142603840036', '2', '2', '2'),
  ('06142702061050', '2', '2', '2'),
  ('06142704071095', '1', '2', '5'),
  ('06142710780035', '2', '2', '1'),
  ('06142810921030', '2', '2', '1'),
  ('06142904720020', '2', '2', '2'),
  ('06143008860025', '1', '2', '5'),
  ('06143011931011', '2', '2', '1'),
  ('06143107971090', '2', '2', '2'),
  ('06230205251070', '2', '2', '2'),
  ('06230705241020', '1', '2', '5'),
  ('06233010241100', '1', '2', '5'),
  ('06241912241024', '2', '2', '2'),
  ('10092504680019', '2', '2', '1'),
  ('10102112591015', '1', '2', '5'),
  ('12022510570014', '2', '2', '1'),
  ('13242310791019', '1', '2', '5'),
  ('96422206810012', '2', '2', '1')

on conflict (nit) do nothing;
update public.contabilidad_clasificacion_proveedor set nota = 'Semilla: anexo de compras dic-2025 de Ángel'
 where nota is null;

-- ── 3) Bitácora de envíos ────────────────────────────────────────────────────
create table if not exists public.contabilidad_envios (
  id             bigserial primary key,
  periodo        text not null check (periodo ~ '^[0-9]{4}-[0-9]{2}$'),
  enviado_at     timestamptz not null default now(),
  origen         text not null default 'cron' check (origen in ('cron','manual')),
  canal          text,
  destinatarios  text[] not null default '{}',
  archivos       jsonb not null default '[]'::jsonb,
  resumen        jsonb,
  ok             boolean not null default false,
  error          text
);
create index if not exists contabilidad_envios_periodo_idx on public.contabilidad_envios (periodo, enviado_at desc);

-- RLS: nadie entra con la llave pública. La Edge Function usa service_role; la UI lee por RPC.
alter table public.contabilidad_config                  enable row level security;
alter table public.contabilidad_clasificacion_proveedor enable row level security;
alter table public.contabilidad_envios                  enable row level security;
revoke all on public.contabilidad_config, public.contabilidad_clasificacion_proveedor, public.contabilidad_envios
  from public, anon, authenticated;
revoke all on sequence public.contabilidad_envios_id_seq from public, anon, authenticated;
grant select, insert, update on public.contabilidad_config, public.contabilidad_clasificacion_proveedor,
  public.contabilidad_envios to service_role;
grant usage on sequence public.contabilidad_envios_id_seq to service_role;
grant select on public.contabilidad_clasificacion_proveedor to erp_finanzas_ro;
drop policy if exists contab_clasif_fin_ro on public.contabilidad_clasificacion_proveedor;
create policy contab_clasif_fin_ro on public.contabilidad_clasificacion_proveedor
  for select to erp_finanzas_ro using (true);

-- Secreto interno base ↔ función (se genera acá, nunca pasa por el repo ni el navegador).
insert into public.app_secretos (clave, valor, updated_at)
values ('contab_anexos_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), now())
on conflict (clave) do nothing;

-- ── 4) RPC de lectura ────────────────────────────────────────────────────────
-- 4a) Consumidor final: 1 fila por día y fuente. DEL/AL = codigo_generacion del primer/último doc del día.
--     gravada_con_iva = totalGravada de la factura (IVA incluido). propina (totalNoGravado) va aparte: NO es venta.
create or replace function public.contabilidad_f07_cf_diario(p_desde date, p_hasta date)
returns table (fecha date, fuente text, n int, cg_del text, cg_al text, nc_del text, nc_al text,
               gravada_con_iva numeric, exenta numeric, no_sujeta numeric, iva numeric, propina numeric, total numeric)
language sql stable security definer
set search_path to 'public', 'dte_service', 'pg_temp'
as $$
  with pos as (
    select d.fecha_emision fecha, 'POS'::text fuente, d.codigo_generacion cg, d.numero_control nc,
           coalesce(d.hora_emision, '00:00'::time) h,
           coalesce((d.dte_json->'resumen'->>'totalGravada')::numeric, 0) grav,
           coalesce((d.dte_json->'resumen'->>'totalExenta')::numeric, 0) ex,
           coalesce((d.dte_json->'resumen'->>'totalNoSuj')::numeric, 0) ns,
           coalesce((d.dte_json->'resumen'->>'totalNoGravado')::numeric, 0) prop,
           coalesce(d.monto_iva, (d.dte_json->'resumen'->>'totalIva')::numeric, 0) iva,
           coalesce(d.monto_total, 0) tot
      from dte_service.documents d
     where d.business_id = 'f9d23884-037b-4810-a4cc-5f9e82549220'
       and d.tipo_dte = '01'
       and d.estado in ('aceptado', 'contingencia')
       and d.fecha_emision between p_desde and p_hasta
       and d.dte_json->'identificacion'->>'ambiente' = '01'
       and coalesce(d.sello_recepcion, '') <> ''),
  qt as (
    select q.fecha, 'QUANTO'::text, q.codigo_generacion::text, q.numero_control, coalesce(q.hora, '00:00'::time),
           coalesce(q.total_gravada, 0), coalesce(q.total_exenta, 0), 0::numeric, coalesce(q.propina, 0),
           coalesce(q.total_iva, 0), coalesce(q.total_pagar, 0)
      from public.quanto_ordenes q
     where q.tipo_dte = '01' and q.codigo_generacion is not null
       and q.fecha between p_desde and p_hasta),
  a as (select * from pos union all select * from qt)
  select fecha, fuente, count(*)::int n,
         (array_agg(cg order by h, nc))[1] cg_del, (array_agg(cg order by h desc, nc desc))[1] cg_al,
         (array_agg(nc order by h, nc))[1] nc_del, (array_agg(nc order by h desc, nc desc))[1] nc_al,
         round(sum(grav), 2) gravada_con_iva, round(sum(ex), 2) exenta, round(sum(ns), 2) no_sujeta,
         round(sum(iva), 2) iva, round(sum(prop), 2) propina, round(sum(tot), 2) total
    from a group by fecha, fuente order by fecha, fuente
$$;

-- 4b) Documentos a contribuyentes (03 CCF, 05 NC, 06 ND) y exportación (11), uno por documento.
--     QUANTO: total_gravada es NETO e IVA = round(gravada × 13 %, 2).
create or replace function public.contabilidad_f07_emitidos(p_desde date, p_hasta date)
returns table (fecha date, fuente text, tipo text, cg text, nc text, sello text, hora time,
               receptor_nit text, receptor_nrc text, receptor_nombre text,
               gravada numeric, exenta numeric, no_sujeta numeric, iva numeric, total numeric, doc_relacionado text)
language sql stable security definer
set search_path to 'public', 'dte_service', 'pg_temp'
as $$
  select d.fecha_emision fecha, 'POS'::text fuente, d.tipo_dte tipo, d.codigo_generacion cg, d.numero_control nc,
         d.sello_recepcion sello, coalesce(d.hora_emision, '00:00'::time) hora,
         coalesce(d.receptor_nit, d.dte_json->'receptor'->>'nit', d.dte_json->'receptor'->>'numDocumento') receptor_nit,
         coalesce(d.receptor_nrc, d.dte_json->'receptor'->>'nrc') receptor_nrc,
         coalesce(d.receptor_nombre, d.dte_json->'receptor'->>'nombre') receptor_nombre,
         coalesce((d.dte_json->'resumen'->>'totalGravada')::numeric, 0) gravada,
         coalesce((d.dte_json->'resumen'->>'totalExenta')::numeric, 0) exenta,
         coalesce((d.dte_json->'resumen'->>'totalNoSuj')::numeric, 0) no_sujeta,
         case when d.tipo_dte = '11' then 0
              else coalesce(d.monto_iva, (d.dte_json->'resumen'->>'totalIva')::numeric,
                     (select sum((t->>'valor')::numeric) from jsonb_array_elements(
                        case when jsonb_typeof(d.dte_json->'resumen'->'tributos') = 'array'
                             then d.dte_json->'resumen'->'tributos' else '[]'::jsonb end) t
                       where t->>'codigo' = '20'), 0) end iva,
         coalesce(d.monto_total, 0) total,
         d.dte_json->'documentoRelacionado'->0->>'numeroDocumento' doc_relacionado
    from dte_service.documents d
   where d.business_id = 'f9d23884-037b-4810-a4cc-5f9e82549220'
     and d.tipo_dte in ('03', '05', '06', '11')
     and d.estado in ('aceptado', 'contingencia')
     and d.fecha_emision between p_desde and p_hasta
     and d.dte_json->'identificacion'->>'ambiente' = '01'
     and coalesce(d.sello_recepcion, '') <> ''
  union all
  select q.fecha, 'QUANTO', q.tipo_dte, q.codigo_generacion::text, q.numero_control, q.sello_recibido,
         coalesce(q.hora, '00:00'::time), q.receptor_documento, q.receptor_nrc, q.receptor_nombre,
         coalesce(q.total_gravada, 0), coalesce(q.total_exenta, 0), 0,
         case when q.tipo_dte in ('03', '05', '06') then round(coalesce(q.total_gravada, 0) * 0.13, 2) else 0 end,
         coalesce(q.total_pagar, 0), null
    from public.quanto_ordenes q
   where q.tipo_dte in ('03', '05', '06', '11') and q.codigo_generacion is not null
     and q.fecha between p_desde and p_hasta
   order by 1, 7
$$;

-- 4c) Compras con DTE recibidas por Freakie (receptor = NIT de Freakie), no invalidadas, con JSON.
--     03/05/06 → anexo de compras (crédito fiscal en tributos '20') y percepción 1 % (ivaPerci1).
--     07 (comprobante de retención) → anticipo 2 % tarjetas, casilla 161 (totalSujetoRetencion / totalIVAretenido).
--     exenta incluye no sujetas (así las declaraba Ángel). Clasificación de Renta desde contabilidad_clasificacion_proveedor.
create or replace function public.contabilidad_f07_compras(p_desde date, p_hasta date)
returns table (fecha date, tipo text, cg text, nc text, sello text,
               proveedor_nit text, proveedor_nrc text, proveedor_nombre text,
               exenta numeric, gravada numeric, iva numeric, percibido numeric,
               sujeto_retencion numeric, iva_retenido numeric, total numeric,
               tipo_operacion text, clasificacion text, sector text, tipo_costo_gasto text)
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with c as (
    select c.*, c.json_original j, c.json_original->'resumen' r
      from public.compras_dte c
     where c.fecha_emision between p_desde and p_hasta
       and c.invalidado is not true
       and c.json_original is not null
       and c.tipo_dte in ('03', '05', '06', '07')
       and replace(coalesce(c.json_original->'receptor'->>'nit', c.json_original->'receptor'->>'numDocumento', ''), '-', '')
           = '06140512231010'),
  x as (
    select distinct on (upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')))
           c.fecha_emision fecha, c.tipo_dte::text tipo,
           coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion') cg,
           coalesce(c.numero_control, c.j->'identificacion'->>'numeroControl') nc,
           coalesce(c.j->>'selloRecibido', c.j->>'SelloRecepcion', c.j->'respuestaHacienda'->>'selloRecibido',
                    c.j->'responseMH'->>'selloRecibido', c.j->'respuestaMH'->>'selloRecibido',
                    c.j->>'Sello', c.j->>'sello', c.j->>'sello_Recepcion') sello,
           replace(coalesce(c.j->'emisor'->>'nit', c.proveedor_nit, ''), '-', '') pnit,
           replace(coalesce(c.j->'emisor'->>'nrc', ''), '-', '') pnrc,
           coalesce(c.j->'emisor'->>'nombre', c.proveedor_nombre) pnom,
           coalesce((c.r->>'totalExenta')::numeric, 0) + coalesce((c.r->>'totalNoSuj')::numeric, 0) exenta,
           coalesce((c.r->>'totalGravada')::numeric, c.subtotal, 0) gravada,
           coalesce((select sum((t->>'valor')::numeric) from jsonb_array_elements(
                       case when jsonb_typeof(c.r->'tributos') = 'array' then c.r->'tributos' else '[]'::jsonb end) t
                      where t->>'codigo' = '20'), c.iva, 0) iva,
           coalesce((c.r->>'ivaPerci1')::numeric, 0) percibido,
           coalesce((c.r->>'totalSujetoRetencion')::numeric, 0) sujeto,
           coalesce((c.r->>'totalIVAretenido')::numeric, 0) retenido,
           coalesce((c.r->>'montoTotalOperacion')::numeric, (c.r->>'totalPagar')::numeric, c.monto_total, 0) total
      from c
     order by upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')), c.created_at)
  select x.fecha, x.tipo, x.cg, x.nc, x.sello, x.pnit, x.pnrc, x.pnom,
         round(x.exenta, 2) exenta, round(x.gravada, 2) gravada, round(x.iva, 2) iva, round(x.percibido, 2) percibido,
         round(x.sujeto, 2) sujeto_retencion, round(x.retenido, 2) iva_retenido, round(x.total, 2) total,
         k.tipo_operacion, k.clasificacion, k.sector, k.tipo_costo_gasto
    from x left join public.contabilidad_clasificacion_proveedor k on k.nit = x.pnit
   order by x.fecha, x.cg
$$;

revoke all on function public.contabilidad_f07_cf_diario(date, date) from public, anon, authenticated;
revoke all on function public.contabilidad_f07_emitidos(date, date)  from public, anon, authenticated;
revoke all on function public.contabilidad_f07_compras(date, date)   from public, anon, authenticated;
grant execute on function public.contabilidad_f07_cf_diario(date, date) to erp_finanzas_ro, service_role;
grant execute on function public.contabilidad_f07_emitidos(date, date)  to erp_finanzas_ro, service_role;
grant execute on function public.contabilidad_f07_compras(date, date)   to erp_finanzas_ro, service_role;

-- ── 5) Disparo del envío (cron y botón) ──────────────────────────────────────
-- La función es asíncrona (pg_net): el resultado queda en contabilidad_envios.
create or replace function public._contabilidad_disparar_envio(p_mes text, p_origen text)
returns bigint language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_secret text; v_req bigint;
begin
  select valor into v_secret from public.app_secretos where clave = 'contab_anexos_secret';
  if v_secret is null then raise exception 'Falta el secreto contab_anexos_secret'; end if;
  select net.http_post(
    url     := 'https://btboxlwfqcbrdfrlnwln.supabase.co/functions/v1/anexos-contador-mensual',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-contab-secret', v_secret),
    body    := jsonb_build_object('mes', p_mes, 'origen', p_origen),
    timeout_milliseconds := 120000) into v_req;
  update public.contabilidad_config set ultimo_disparo_at = now() where id = 1;
  return v_req;
end $$;
revoke all on function public._contabilidad_disparar_envio(text, text) from public, anon, authenticated;

-- Cron: mes anterior en hora de El Salvador (UTC-6 fijo).
create or replace function public.contabilidad_envio_mensual_cron()
returns bigint language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_mes text;
begin
  if not coalesce((select activo from public.contabilidad_config where id = 1), false) then return null; end if;
  v_mes := to_char(date_trunc('month', (now() at time zone 'America/El_Salvador')) - interval '1 month', 'YYYY-MM');
  return public._contabilidad_disparar_envio(v_mes, 'cron');
end $$;
revoke all on function public.contabilidad_envio_mensual_cron() from public, anon, authenticated;

-- Botón «Enviar al contador ahora» (pasa por el gate de finanzas del proxy).
create or replace function public.contabilidad_enviar_anexos(p_mes text)
returns jsonb language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare v_cfg public.contabilidad_config; v_req bigint;
begin
  if p_mes !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mes inválido (formato YYYY-MM)'; end if;
  if to_date(p_mes || '-01', 'YYYY-MM-DD') > (now() at time zone 'America/El_Salvador')::date then
    raise exception 'El mes % todavía no empezó', p_mes;
  end if;
  select * into v_cfg from public.contabilidad_config where id = 1;
  if coalesce(array_length(v_cfg.destinatarios, 1), 0) = 0 then
    raise exception 'No hay destinatarios configurados (contabilidad_config.destinatarios)';
  end if;
  if v_cfg.ultimo_disparo_at > now() - interval '2 minutes' then
    raise exception 'Ya se pidió un envío hace menos de 2 minutos; esperá un momento';
  end if;
  v_req := public._contabilidad_disparar_envio(p_mes, 'manual');
  return jsonb_build_object('ok', true, 'request_id', v_req, 'destinatarios', array_length(v_cfg.destinatarios, 1));
end $$;
revoke all on function public.contabilidad_enviar_anexos(text) from public, anon, authenticated;
grant execute on function public.contabilidad_enviar_anexos(text) to erp_finanzas_ro, service_role;

-- Últimos envíos para la UI (sin exponer las direcciones: solo cuántas).
create or replace function public.contabilidad_envios_recientes(p_limit int default 12)
returns jsonb language sql stable security definer
set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object(
    'destinatarios_configurados', (select coalesce(array_length(destinatarios, 1), 0) from public.contabilidad_config where id = 1),
    'activo', (select activo from public.contabilidad_config where id = 1),
    'envios', coalesce((select jsonb_agg(e order by e.enviado_at desc) from (
        select periodo, enviado_at, origen, canal, coalesce(array_length(destinatarios, 1), 0) n_destinatarios,
               archivos, ok, error
          from public.contabilidad_envios order by enviado_at desc limit least(greatest(p_limit, 1), 50)) e), '[]'::jsonb))
$$;
revoke all on function public.contabilidad_envios_recientes(int) from public, anon, authenticated;
grant execute on function public.contabilidad_envios_recientes(int) to erp_finanzas_ro, service_role;

-- ── 6) pg_cron: día 5 a las 08:07 SV (14:07 UTC; se corre del minuto 0, que a esa hora ya tiene 10 jobs) ──
select cron.unschedule('contabilidad-anexos-f07-mensual')
 where exists (select 1 from cron.job where jobname = 'contabilidad-anexos-f07-mensual');
select cron.schedule('contabilidad-anexos-f07-mensual', '7 14 5 * *', $$select public.contabilidad_envio_mensual_cron()$$);
