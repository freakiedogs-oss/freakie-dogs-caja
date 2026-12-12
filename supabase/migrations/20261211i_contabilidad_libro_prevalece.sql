-- 20261211i — Libro de compras: el libro fiscal manda sobre la copia del ERP
-- Por qué: al cruzar el Anexo 3 contra contabilidad_f07_compras salieron CCF reales (BELCA, Lácteos del Corral,
-- etc.) que están en compras_dte pero cargados a mano, sin el JSON completo del DTE (sin receptor, IVA 0).
-- El filtro de receptor los dejaba fuera del libro, y el importador del libro de Ángel los saltaba por "ya en ERP".
-- Ahora: contabilidad_compras_libro guarda TODOS los documentos verificados (libro de Ángel, barrido de Gmail,
-- futuros), y en el F-07 la fila del libro reemplaza a la de compras_dte con el mismo código. compras_dte
-- sigue intacto (CxP / P&L no cambian).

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
    -- Se guarda aunque ya exista en compras_dte: muchas compras se cargaron a mano en el ERP sin el
    -- JSON del DTE (sin receptor, IVA 0) y el libro fiscal necesita los datos reales del documento.
    if exists (select 1 from public.compras_dte where upper(codigo_generacion) = v_cg) then
      n_erp := n_erp + 1;
    end if;
    insert into public.contabilidad_compras_libro (codigo_generacion, numero_control, sello, fecha_emision, tipo_dte,
           proveedor_nit, proveedor_nrc, proveedor_nombre, exenta, no_sujeta, gravada, iva, retenido, percibido, total, fuente, nota)
    values (v_cg, nullif(trim(r->>'numero_control'), ''), nullif(trim(r->>'sello'), ''), (r->>'fecha_emision')::date, r->>'tipo_dte',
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
           coalesce((c.r->>'montoTotalOperacion')::numeric, (c.r->>'totalPagar')::numeric, c.monto_total, 0) total
      from c
     where upper(replace(coalesce(c.codigo_generacion, c.j->'identificacion'->>'codigoGeneracion'), '-', '')) not in (select k from lib)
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
       and upper(replace(b.codigo_generacion, '-', '')) not in (select k from excl)),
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
