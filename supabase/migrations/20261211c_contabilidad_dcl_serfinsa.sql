-- DTE-09 (Documento Contable de Liquidación) de Serfinsa + importador de DTEs de compra — 11-dic-2026
-- Va DESPUÉS de 20261211a/b (reemplaza contabilidad_f07_compras con la MISMA firma).
--
-- Por qué: el anticipo a cuenta de IVA 2 % por pagos con tarjeta (casilla 161, anexo 6)
-- Serfinsa NO lo documenta con un comprobante de retención 07, sino con un DCL tipo 09
-- por sucursal y día: cuerpoDocumento.montoSujetoPercepcion (base) e ivaPercibido (2 %).
-- Ene–nov 2026: 1,881 DCL = $22,483.98 (los estados de cuenta de Gmail solo tenían $15,968.78).
--
-- Los DCL NO van a compras_dte: su monto es la liquidación de ventas con tarjeta (~$1M/año),
-- y compras_dte alimenta CxP, P&L, gastos consolidados y ~30 vistas más. Tabla aparte, que
-- solo lee contabilidad_f07_compras (como tipo '09').
--
-- 1) public.compras_dcl
-- 2) public.contabilidad_importar_dtes(docs jsonb, marcar_pagado_nits text[]): importador
--    idempotente. 09 → compras_dcl. 03/05/06 → el ingestor de siempre (procesar_dte_json:
--    compras + compras_dte + dte_json_staging). A los emisores de marcar_pagado_nits los deja
--    en `pagado` (Serfinsa descuenta la comisión de la liquidación: así están los 620 CCF
--    Serfinsa que ya había). Solo acepta DTEs con receptor = Freakie, ambiente 01 y sello.
-- 3) contabilidad_f07_compras: + filas tipo '09' desde compras_dcl (sujeto_retencion/iva_retenido).
set local lock_timeout = '5s';

-- ── 1) Tabla ─────────────────────────────────────────────────────────────────
create table if not exists public.compras_dcl (
  id                       uuid primary key default gen_random_uuid(),
  codigo_generacion        text not null unique,
  numero_control           text,
  sello                    text,
  fecha_emision            date not null,
  periodo_inicio           date,
  periodo_fin              date,
  emisor_nit               text not null,
  emisor_nrc               text,
  emisor_nombre            text,
  cod_liquidacion          text,
  valor_operaciones        numeric(14,2),
  monto_sujeto_percepcion  numeric(14,2) not null default 0,
  iva_percibido            numeric(14,2) not null default 0,
  comision                 numeric(14,2),
  iva_comision             numeric(14,2),
  liquido_a_pagar          numeric(14,2),
  json_original            jsonb not null,
  fuente                   text not null default 'serfinsa_descarga_masiva',
  invalidado               boolean not null default false,
  created_at               timestamptz not null default now()
);
create index if not exists idx_compras_dcl_fecha on public.compras_dcl (fecha_emision);
alter table public.compras_dcl enable row level security;
revoke all on table public.compras_dcl from public, anon, authenticated;
grant select on table public.compras_dcl to erp_finanzas_ro;
grant all on table public.compras_dcl to service_role;

-- ── 2) Importador ────────────────────────────────────────────────────────────
create or replace function public.contabilidad_importar_dtes(
  p_docs jsonb,
  p_marcar_pagado_nits text[] default array['06142810921030']
) returns jsonb
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  d jsonb; v_tipo text; v_cg text; v_sello text; v_rec text; v_emi text; v_res jsonb; c jsonb;
  n_dcl int := 0; n_dcl_dup int := 0; n_ccf int := 0; n_ccf_dup int := 0; n_pag int := 0;
  rechazados jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_docs) <> 'array' then raise exception 'p_docs debe ser un arreglo de DTE JSON'; end if;
  for d in select * from jsonb_array_elements(p_docs) loop
    v_tipo := d->'identificacion'->>'tipoDte';
    v_cg   := upper(d->'identificacion'->>'codigoGeneracion');
    v_sello := coalesce(d->>'selloRecibido', d->'responseMH'->>'selloRecibido', d->'respuestaHacienda'->>'selloRecibido');
    v_rec  := replace(coalesce(d->'receptor'->>'nit', d->'receptor'->>'numDocumento', ''), '-', '');
    v_emi  := replace(coalesce(d->'emisor'->>'nit', ''), '-', '');
    if v_cg is null or v_rec <> '06140512231010' or coalesce(d->'identificacion'->>'ambiente', '') <> '01'
       or coalesce(v_sello, '') = '' or v_tipo not in ('03', '05', '06', '09') then
      rechazados := rechazados || jsonb_build_object('cg', v_cg, 'tipo', v_tipo, 'motivo',
        case when v_rec <> '06140512231010' then 'receptor no es Freakie'
             when coalesce(v_sello, '') = '' then 'sin sello'
             when coalesce(d->'identificacion'->>'ambiente', '') <> '01' then 'no es producción'
             else 'tipo no soportado' end);
      continue;
    end if;

    if v_tipo = '09' then
      c := d->'cuerpoDocumento';
      if jsonb_typeof(c) = 'array' then c := c->0; end if;
      insert into public.compras_dcl (codigo_generacion, numero_control, sello, fecha_emision, periodo_inicio, periodo_fin,
             emisor_nit, emisor_nrc, emisor_nombre, cod_liquidacion, valor_operaciones, monto_sujeto_percepcion,
             iva_percibido, comision, iva_comision, liquido_a_pagar, json_original)
      values (v_cg, d->'identificacion'->>'numeroControl', v_sello, (d->'identificacion'->>'fecEmi')::date,
             (c->>'periodoLiquidacionFechaInicio')::date, (c->>'periodoLiquidacionFechaFin')::date,
             v_emi, d->'emisor'->>'nrc', d->'emisor'->>'nombre', c->>'codLiquidacion',
             (c->>'valorOperaciones')::numeric, coalesce((c->>'montoSujetoPercepcion')::numeric, 0),
             coalesce((c->>'ivaPercibido')::numeric, 0), (c->>'comision')::numeric, (c->>'ivaComision')::numeric,
             (c->>'liquidoApagar')::numeric, d)
      on conflict (codigo_generacion) do nothing;
      if found then n_dcl := n_dcl + 1; else n_dcl_dup := n_dcl_dup + 1; end if;
      continue;
    end if;

    if exists (select 1 from public.compras_dte where upper(codigo_generacion) = v_cg) then
      n_ccf_dup := n_ccf_dup + 1;
      continue;
    end if;
    v_res := public.procesar_dte_json(d);
    if coalesce(v_res->>'accion', '') = 'insertado' then
      n_ccf := n_ccf + 1;
      if v_emi = any (p_marcar_pagado_nits) then
        update public.compras_dte set estado_pago = 'pagado'
         where upper(codigo_generacion) = v_cg and estado_pago <> 'pagado';
        if found then n_pag := n_pag + 1; end if;
      end if;
    else
      rechazados := rechazados || jsonb_build_object('cg', v_cg, 'tipo', v_tipo, 'motivo', coalesce(v_res->>'accion', v_res->>'error'));
    end if;
  end loop;
  return jsonb_build_object('dcl_insertados', n_dcl, 'dcl_ya_estaban', n_dcl_dup,
    'ccf_insertados', n_ccf, 'ccf_ya_estaban', n_ccf_dup, 'marcados_pagado', n_pag, 'rechazados', rechazados);
end;
$$;
revoke all on function public.contabilidad_importar_dtes(jsonb, text[]) from public, anon, authenticated;
grant execute on function public.contabilidad_importar_dtes(jsonb, text[]) to erp_finanzas_ro, service_role;

-- ── 3) Compras para el F-07: + DCL 09 (casilla 161) ──────────────────────────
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
     order by upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')), c.created_at),
  -- DCL 09 (Serfinsa): anticipo 2 % → casilla 161. Sin débito/crédito.
  y as (
    select l.fecha_emision fecha, '09'::text tipo, l.codigo_generacion cg, l.numero_control nc, l.sello,
           replace(l.emisor_nit, '-', '') pnit, replace(coalesce(l.emisor_nrc, ''), '-', '') pnrc, l.emisor_nombre pnom,
           0::numeric exenta, 0::numeric gravada, 0::numeric iva, 0::numeric percibido,
           l.monto_sujeto_percepcion sujeto, l.iva_percibido retenido, coalesce(l.valor_operaciones, 0) total
      from public.compras_dcl l
     where l.fecha_emision between p_desde and p_hasta and not l.invalidado),
  u as (select * from x union all select * from y)
  select u.fecha, u.tipo, u.cg, u.nc, u.sello, u.pnit, u.pnrc, u.pnom,
         round(u.exenta, 2) exenta, round(u.gravada, 2) gravada, round(u.iva, 2) iva, round(u.percibido, 2) percibido,
         round(u.sujeto, 2) sujeto_retencion, round(u.retenido, 2) iva_retenido, round(u.total, 2) total,
         k.tipo_operacion, k.clasificacion, k.sector, k.tipo_costo_gasto
    from u left join public.contabilidad_clasificacion_proveedor k on k.nit = u.pnit
   order by u.fecha, u.cg
$$;
revoke all on function public.contabilidad_f07_compras(date, date) from public, anon, authenticated;
grant execute on function public.contabilidad_f07_compras(date, date) to erp_finanzas_ro, service_role;
