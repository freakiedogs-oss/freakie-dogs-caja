-- Libro de compras fiscal: CCF que el contador tiene y el ERP no + exclusiones fiscales — 11-dic-2026
-- Va DESPUÉS de 20261211c (reemplaza contabilidad_f07_compras con la MISMA firma).
--
-- Por qué: el libro de Ángel (4,290 DTE ene–nov 2026, todos con código, control, sello y
-- receptor Freakie) tiene CCF que nunca entraron a compras_dte: solo él tiene los JSON. El
-- dueño pidió que estén en el ERP para que salgan en los anexos que se le mandan a Ángel.
--
-- No van a compras_dte: no hay JSON (procesar_dte_json lo exige), y además compras_dte
-- alimenta CxP y P&L; esas compras ya están pagadas y registradas por otro lado (egresos,
-- banco). Tabla fiscal aparte, que solo lee contabilidad_f07_compras.
--
-- 1) contabilidad_compras_libro: una fila por DTE (código de generación único). En el F-07
--    entra SOLO si ese código no está en compras_dte (si después llega el JSON real, manda
--    compras_dte y la fila del libro queda como respaldo sin duplicar).
-- 2) contabilidad_compras_excluidas: códigos que NO van al F-07 aunque estén activos en
--    compras_dte (p. ej. anulados en Hacienda pero ya conciliados/pagados en el ERP).
-- 3) contabilidad_libro_importar(rows, fuente): importador idempotente.
-- 4) contabilidad_f07_compras: compras_dte (− excluidas) ∪ DCL 09 ∪ libro (− lo que ya está en compras_dte).
set local lock_timeout = '5s';

create table if not exists public.contabilidad_compras_libro (
  id                 uuid primary key default gen_random_uuid(),
  codigo_generacion  text not null unique,
  numero_control     text,
  sello              text,
  fecha_emision      date not null,
  tipo_dte           text not null check (tipo_dte in ('03', '05', '06')),
  proveedor_nit      text,
  proveedor_nrc      text,
  proveedor_nombre   text,
  exenta             numeric(14,2) not null default 0,
  no_sujeta          numeric(14,2) not null default 0,
  gravada            numeric(14,2) not null default 0,
  iva                numeric(14,2) not null default 0,
  retenido           numeric(14,2) not null default 0,
  percibido          numeric(14,2) not null default 0,
  total              numeric(14,2) not null default 0,
  fuente             text not null,
  nota               text,
  invalidado         boolean not null default false,
  created_at         timestamptz not null default now()
);
create index if not exists idx_contab_libro_fecha on public.contabilidad_compras_libro (fecha_emision);
alter table public.contabilidad_compras_libro enable row level security;
revoke all on table public.contabilidad_compras_libro from public, anon, authenticated;
grant select on table public.contabilidad_compras_libro to erp_finanzas_ro;
grant all on table public.contabilidad_compras_libro to service_role;

create table if not exists public.contabilidad_compras_excluidas (
  codigo_generacion  text primary key,
  motivo             text not null,
  created_at         timestamptz not null default now()
);
alter table public.contabilidad_compras_excluidas enable row level security;
revoke all on table public.contabilidad_compras_excluidas from public, anon, authenticated;
grant select on table public.contabilidad_compras_excluidas to erp_finanzas_ro;
grant all on table public.contabilidad_compras_excluidas to service_role;

insert into public.contabilidad_compras_excluidas (codigo_generacion, motivo) values
  ('C8906EF5-6829-4663-9F75-2AD58DC83E8F', 'Anulado en Hacienda (AGROMARKET, 10-ago-2026); en el ERP sigue activo/pagado'),
  ('F53F43CD-3EA1-4DC4-870C-BA084F1846BD', 'Anulado en Hacienda (SUPPLY COMPANY, 2-oct-2026); en el ERP sigue activo/pagado')
on conflict (codigo_generacion) do nothing;

create or replace function public.contabilidad_libro_importar(p_rows jsonb, p_fuente text)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare r jsonb; v_cg text; n_ins int := 0; n_erp int := 0; n_dup int := 0; rech jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'p_rows debe ser un arreglo'; end if;
  if coalesce(trim(p_fuente), '') = '' then raise exception 'fuente obligatoria'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_cg := upper(trim(r->>'codigo_generacion'));
    if v_cg is null or v_cg !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$'
       or coalesce(r->>'tipo_dte', '') not in ('03', '05', '06') or (r->>'fecha_emision') is null then
      rech := rech || jsonb_build_object('cg', r->>'codigo_generacion', 'motivo', 'código, tipo o fecha inválidos');
      continue;
    end if;
    if exists (select 1 from public.compras_dte where upper(codigo_generacion) = v_cg) then
      n_erp := n_erp + 1;   -- ya está en el ERP con su JSON: no hace falta
      continue;
    end if;
    insert into public.contabilidad_compras_libro (codigo_generacion, numero_control, sello, fecha_emision, tipo_dte,
           proveedor_nit, proveedor_nrc, proveedor_nombre, exenta, no_sujeta, gravada, iva, retenido, percibido, total, fuente, nota)
    values (v_cg, nullif(trim(r->>'numero_control'), ''), nullif(trim(r->>'sello'), ''), (r->>'fecha_emision')::date, r->>'tipo_dte',
           nullif(replace(r->>'proveedor_nit', '-', ''), ''), nullif(replace(r->>'proveedor_nrc', '-', ''), ''), r->>'proveedor_nombre',
           coalesce((r->>'exenta')::numeric, 0), coalesce((r->>'no_sujeta')::numeric, 0), coalesce((r->>'gravada')::numeric, 0),
           coalesce((r->>'iva')::numeric, 0), coalesce((r->>'retenido')::numeric, 0), coalesce((r->>'percibido')::numeric, 0),
           coalesce((r->>'total')::numeric, 0), p_fuente, r->>'nota')
    on conflict (codigo_generacion) do nothing;
    if found then n_ins := n_ins + 1; else n_dup := n_dup + 1; end if;
  end loop;
  return jsonb_build_object('insertados', n_ins, 'ya_en_erp', n_erp, 'ya_en_libro', n_dup, 'rechazados', rech);
end;
$$;
revoke all on function public.contabilidad_libro_importar(jsonb, text) from public, anon, authenticated;
grant execute on function public.contabilidad_libro_importar(jsonb, text) to erp_finanzas_ro, service_role;

create or replace function public.contabilidad_f07_compras(p_desde date, p_hasta date)
returns table (fecha date, tipo text, cg text, nc text, sello text,
               proveedor_nit text, proveedor_nrc text, proveedor_nombre text,
               exenta numeric, gravada numeric, iva numeric, percibido numeric,
               sujeto_retencion numeric, iva_retenido numeric, total numeric,
               tipo_operacion text, clasificacion text, sector text, tipo_costo_gasto text)
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with excl as (select upper(replace(codigo_generacion, '-', '')) k from public.contabilidad_compras_excluidas),
  c as (
    select c.*, c.json_original j, c.json_original->'resumen' r
      from public.compras_dte c
     where c.fecha_emision between p_desde and p_hasta
       and c.invalidado is not true
       and c.json_original is not null
       and c.tipo_dte in ('03', '05', '06', '07')
       and replace(coalesce(c.json_original->'receptor'->>'nit', c.json_original->'receptor'->>'numDocumento', ''), '-', '')
           = '06140512231010'
       and upper(replace(coalesce(c.codigo_generacion, c.json_original->'identificacion'->>'codigoGeneracion', ''), '-', ''))
           not in (select k from excl)),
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
  y as (
    select l.fecha_emision fecha, '09'::text tipo, l.codigo_generacion cg, l.numero_control nc, l.sello,
           replace(l.emisor_nit, '-', '') pnit, replace(coalesce(l.emisor_nrc, ''), '-', '') pnrc, l.emisor_nombre pnom,
           0::numeric exenta, 0::numeric gravada, 0::numeric iva, 0::numeric percibido,
           l.monto_sujeto_percepcion sujeto, l.iva_percibido retenido, coalesce(l.valor_operaciones, 0) total
      from public.compras_dcl l
     where l.fecha_emision between p_desde and p_hasta and not l.invalidado),
  z as (
    select b.fecha_emision fecha, b.tipo_dte tipo, b.codigo_generacion cg, b.numero_control nc, b.sello,
           coalesce(b.proveedor_nit, '') pnit, coalesce(b.proveedor_nrc, '') pnrc, b.proveedor_nombre pnom,
           b.exenta + b.no_sujeta exenta, b.gravada, b.iva, b.percibido,
           0::numeric sujeto, 0::numeric retenido, b.total
      from public.contabilidad_compras_libro b
     where b.fecha_emision between p_desde and p_hasta and not b.invalidado
       and upper(replace(b.codigo_generacion, '-', '')) not in (select k from excl)
       and not exists (select 1 from public.compras_dte d
                        where upper(replace(d.codigo_generacion, '-', '')) = upper(replace(b.codigo_generacion, '-', '')))),
  u as (select * from x union all select * from y union all select * from z)
  select u.fecha, u.tipo, u.cg, u.nc, u.sello, u.pnit, u.pnrc, u.pnom,
         round(u.exenta, 2) exenta, round(u.gravada, 2) gravada, round(u.iva, 2) iva, round(u.percibido, 2) percibido,
         round(u.sujeto, 2) sujeto_retencion, round(u.retenido, 2) iva_retenido, round(u.total, 2) total,
         k.tipo_operacion, k.clasificacion, k.sector, k.tipo_costo_gasto
    from u left join public.contabilidad_clasificacion_proveedor k on k.nit = u.pnit
   order by u.fecha, u.cg
$$;
revoke all on function public.contabilidad_f07_compras(date, date) from public, anon, authenticated;
grant execute on function public.contabilidad_f07_compras(date, date) to erp_finanzas_ro, service_role;
