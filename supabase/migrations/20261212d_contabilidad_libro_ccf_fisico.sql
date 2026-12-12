-- 20261212d — Libro de compras: CCF en papel (clase 1/2), p. ej. La Constancia
-- Por qué: La Constancia no emite DTE a Freakie; entrega CCF en Formulario Único (papel) que las
-- sucursales fotografían al pagar en efectivo. El Anexo 3 los acepta con clase de documento 2
-- (Formulario Único) o 1 (imprenta) y el número del documento en la col. D (manual DGII F-07 V14,
-- págs. 17-22). No llevan código de generación ni sello.
-- contabilidad_compras_libro.codigo_generacion guarda el identificador del documento: UUID para DTE
-- (clase 4) o el número del CCF (p. ej. 01CDS002000011156) para clase 1/2.

alter table public.contabilidad_compras_libro
  add column if not exists clase_documento text not null default '4'
    check (clase_documento in ('1', '2', '4'));
comment on column public.contabilidad_compras_libro.clase_documento is
  'Clase F-07: 4 = DTE (codigo_generacion = UUID); 2 = Formulario Único; 1 = imprenta (codigo_generacion = número del documento)';

create or replace function public.contabilidad_libro_importar(p_rows jsonb, p_fuente text)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $$
declare r jsonb; v_cg text; v_clase text; n_ins int := 0; n_erp int := 0; n_dup int := 0; rech jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'p_rows debe ser un arreglo'; end if;
  if coalesce(trim(p_fuente), '') = '' then raise exception 'fuente obligatoria'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_cg := upper(trim(r->>'codigo_generacion'));
    v_clase := coalesce(nullif(trim(r->>'clase_documento'), ''), '4');
    -- clase 4 (DTE): código de generación UUID. Clase 1/2 (imprenta / formulario único, p. ej. los CCF en
    -- papel de La Constancia): el número del documento (alfanumérico, sin guiones ni espacios).
    if v_cg is null or v_clase not in ('1', '2', '4')
       or (v_clase = '4' and v_cg !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$')
       or (v_clase <> '4' and v_cg !~ '^[0-9A-Z]{6,40}$')
       or coalesce(r->>'tipo_dte', '') not in ('03', '05', '06') or (r->>'fecha_emision') is null then
      rech := rech || jsonb_build_object('cg', r->>'codigo_generacion', 'motivo', 'código, tipo o fecha inválidos');
      continue;
    end if;
    -- Se guarda aunque ya exista en compras_dte: muchas compras se cargaron a mano en el ERP sin el
    -- JSON del DTE (sin receptor, IVA 0) y el libro fiscal necesita los datos reales del documento.
    if exists (select 1 from public.compras_dte where upper(codigo_generacion) = v_cg) then
      n_erp := n_erp + 1;
    end if;
    insert into public.contabilidad_compras_libro (clase_documento, codigo_generacion, numero_control, sello, fecha_emision, tipo_dte,
           proveedor_nit, proveedor_nrc, proveedor_nombre, exenta, no_sujeta, gravada, iva, retenido, percibido, total, fuente, nota)
    values (v_clase, v_cg, nullif(trim(r->>'numero_control'), ''), nullif(trim(r->>'sello'), ''), (r->>'fecha_emision')::date, r->>'tipo_dte',
           nullif(replace(r->>'proveedor_nit', '-', ''), ''), nullif(replace(r->>'proveedor_nrc', '-', ''), ''), r->>'proveedor_nombre',
           -- montos siempre positivos: las notas de crédito (05) se restan por tipo, como en compras_dte
           abs(coalesce((r->>'exenta')::numeric, 0)), abs(coalesce((r->>'no_sujeta')::numeric, 0)), abs(coalesce((r->>'gravada')::numeric, 0)),
           abs(coalesce((r->>'iva')::numeric, 0)), abs(coalesce((r->>'retenido')::numeric, 0)), abs(coalesce((r->>'percibido')::numeric, 0)),
           abs(coalesce((r->>'total')::numeric, 0)), p_fuente, r->>'nota')
    on conflict (codigo_generacion) do nothing;
    if found then n_ins := n_ins + 1; else n_dup := n_dup + 1; end if;
  end loop;
  return jsonb_build_object('insertados', n_ins, 'ya_en_erp', n_erp, 'ya_en_libro', n_dup, 'rechazados', rech);
end;
$$;
revoke all on function public.contabilidad_libro_importar(jsonb, text) from public, anon, authenticated;
grant execute on function public.contabilidad_libro_importar(jsonb, text) to erp_finanzas_ro, service_role;

drop function if exists public.contabilidad_f07_compras(date, date);
create function public.contabilidad_f07_compras(p_desde date, p_hasta date)
returns table (fecha date, tipo text, cg text, nc text, sello text,
               proveedor_nit text, proveedor_nrc text, proveedor_nombre text,
               exenta numeric, gravada numeric, iva numeric, percibido numeric,
               sujeto_retencion numeric, iva_retenido numeric, total numeric,
               tipo_operacion text, clasificacion text, sector text, tipo_costo_gasto text, clase text)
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
  lib as (select upper(replace(codigo_generacion, '-', '')) k from public.contabilidad_compras_libro where not invalidado),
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
           coalesce((c.r->>'montoTotalOperacion')::numeric, (c.r->>'totalPagar')::numeric, c.monto_total, 0) total,
           '4'::text clase
      from c
     where upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')) not in (select k from lib)
     order by upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')), c.created_at),
  y as (
    select l.fecha_emision fecha, '09'::text tipo, l.codigo_generacion cg, l.numero_control nc, l.sello,
           replace(l.emisor_nit, '-', '') pnit, replace(coalesce(l.emisor_nrc, ''), '-', '') pnrc, l.emisor_nombre pnom,
           0::numeric exenta, 0::numeric gravada, 0::numeric iva, 0::numeric percibido,
           l.monto_sujeto_percepcion sujeto, l.iva_percibido retenido, coalesce(l.valor_operaciones, 0) total, '4'::text clase
      from public.compras_dcl l
     where l.fecha_emision between p_desde and p_hasta and not l.invalidado),
  z as (
    select b.fecha_emision fecha, b.tipo_dte tipo, b.codigo_generacion cg, b.numero_control nc, b.sello,
           coalesce(b.proveedor_nit, '') pnit, coalesce(b.proveedor_nrc, '') pnrc, b.proveedor_nombre pnom,
           b.exenta + b.no_sujeta exenta, b.gravada, b.iva, b.percibido,
           0::numeric sujeto, 0::numeric retenido, b.total, b.clase_documento clase
      from public.contabilidad_compras_libro b
     where b.fecha_emision between p_desde and p_hasta and not b.invalidado
       and upper(replace(b.codigo_generacion, '-', '')) not in (select k from excl)),
  u as (select * from x union all select * from y union all select * from z)
  select u.fecha, u.tipo, u.cg, u.nc, u.sello, u.pnit, u.pnrc, u.pnom,
         round(u.exenta, 2) exenta, round(u.gravada, 2) gravada, round(u.iva, 2) iva, round(u.percibido, 2) percibido,
         round(u.sujeto, 2) sujeto_retencion, round(u.retenido, 2) iva_retenido, round(u.total, 2) total,
         k.tipo_operacion, k.clasificacion, k.sector, k.tipo_costo_gasto, u.clase
    from u left join public.contabilidad_clasificacion_proveedor k on k.nit = u.pnit
   order by u.fecha, u.cg
$$;
revoke all on function public.contabilidad_f07_compras(date, date) from public, anon, authenticated;
grant execute on function public.contabilidad_f07_compras(date, date) to erp_finanzas_ro, service_role;
