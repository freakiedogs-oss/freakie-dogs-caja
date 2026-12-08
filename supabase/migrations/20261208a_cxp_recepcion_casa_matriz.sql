-- CxP en vivo — ¿la factura se recepcionó en Casa Matriz?
-- Agrega al final de v_cxp_facturas (create or replace solo admite columnas nuevas al final):
--   recepcion_fecha, recepcion_sucursal, estado_recepcion
--     'recibida'      = hay recepción ligada (compras_dte.recepcion_id o recepciones.compras_dte_id)
--     'posible'       = el cruce automático propone una recepción (recepcion_candidata_id) sin confirmar
--     'gasto_caja'    = cruzado=true sin recepción: lo cruzó Gastos de Caja contra un egreso de sucursal
--     'sin_recepcion' = nada
-- OJO: compras_dte.cruzado NO significa "recibida": también lo pone FinanzasGastosView.
-- Agrega al final de v_cuentas_por_pagar: facturas_sin_recepcion, monto_sin_recepcion (sin NC).
-- Agrega al final de v_ingesta_revisar_causa: uploaded_by (ingesta-whatsapp / -auto / -backfill).
set local lock_timeout = '5s';

create or replace view public.v_cxp_facturas as
select c.id,
       c.numero_control,
       c.dte_codigo,
       c.proveedor_nombre,
       c.proveedor_nit,
       c.tipo_dte,
       (c.tipo_dte = '05')                                             as es_nota_credito,
       c.fecha_emision,
       coalesce(c.fecha_vencimiento, c.fecha_emision + 30)             as fecha_vencimiento,
       (c.fecha_vencimiento is null)                                   as vencimiento_estimado,
       c.monto_total,
       coalesce(c.total_pagado, 0)                                     as total_pagado,
       c.pago_manual,
       greatest(c.monto_total - coalesce(c.total_pagado, 0), 0)        as saldo,
       case when c.tipo_dte = '05' then -1 else 1 end
         * greatest(c.monto_total - coalesce(c.total_pagado, 0), 0)    as saldo_neto,
       c.estado_pago,
       (c.fecha_emision < public.cxp_fecha_corte())                    as es_saldo_inicial,
       greatest(current_date - coalesce(c.fecha_vencimiento, c.fecha_emision + 30), 0) as dias_vencido,
       (current_date - c.fecha_emision)                                as dias_desde_emision,
       c.recepcion_id,
       c.cruzado,
       r.fecha                                                         as recepcion_fecha,
       s.nombre                                                        as recepcion_sucursal,
       case when r.id is not null                    then 'recibida'
            when c.recepcion_candidata_id is not null then 'posible'
            when c.cruzado                           then 'gasto_caja'
            else 'sin_recepcion' end                                   as estado_recepcion
  from public.compras_dte c
  left join lateral (
    select rr.id, rr.fecha, rr.sucursal_destino_id
      from public.recepciones rr
     where rr.id = c.recepcion_id or rr.compras_dte_id = c.id
     order by (rr.id = c.recepcion_id) desc, rr.fecha
     limit 1) r on true
  left join public.sucursales s on s.id = r.sucursal_destino_id
 where c.monto_total > 0
   and not coalesce(c.invalidado, false)
   and c.estado_pago <> 'pagado';

comment on view public.v_cxp_facturas is
  'CxP en vivo: facturas de compra con saldo (sin invalidadas). saldo_neto resta las notas de crédito (tipo 05). vencimiento estimado = emisión + 30 días cuando el DTE no trae fecha_vencimiento. estado_recepcion: recibida / posible / gasto_caja / sin_recepcion (cruzado NO implica recibida).';

create or replace view public.v_cuentas_por_pagar as
select f.proveedor_nombre,
       f.proveedor_nit,
       count(*) filter (where not f.es_nota_credito)                                   as facturas_pendientes,
       coalesce(sum(f.saldo_neto), 0)                                                  as saldo_pendiente,
       min(f.fecha_emision) filter (where not f.es_nota_credito)                       as factura_mas_antigua,
       min(f.fecha_vencimiento) filter (where not f.es_nota_credito)                   as proximo_vencimiento,
       count(*) filter (where not f.es_nota_credito and f.dias_vencido > 0)            as facturas_vencidas,
       coalesce(sum(f.saldo) filter (where not f.es_nota_credito and f.dias_vencido > 0), 0) as monto_vencido,
       count(*)                                                                        as total_facturas,
       coalesce(sum(f.monto_total) filter (where not f.es_nota_credito), 0)            as total_compras,
       coalesce(sum(f.saldo_neto) filter (where not f.es_saldo_inicial), 0)            as saldo_desde_corte,
       coalesce(sum(f.saldo_neto) filter (where f.es_saldo_inicial), 0)                as saldo_inicial,
       coalesce(sum(f.saldo) filter (where f.es_nota_credito), 0)                      as notas_credito,
       count(*) filter (where not f.es_nota_credito and not f.es_saldo_inicial)        as facturas_desde_corte,
       coalesce(sum(f.saldo) filter (where not f.es_nota_credito and not f.es_saldo_inicial and f.dias_vencido > 0), 0) as monto_vencido_desde_corte,
       count(*) filter (where not f.es_nota_credito and f.estado_recepcion = 'sin_recepcion')                  as facturas_sin_recepcion,
       coalesce(sum(f.saldo) filter (where not f.es_nota_credito and f.estado_recepcion = 'sin_recepcion'), 0) as monto_sin_recepcion
  from public.v_cxp_facturas f
 group by f.proveedor_nombre, f.proveedor_nit;

create or replace view public.v_ingesta_revisar_causa as
with b as (
  select bc.id, bc.monto, bc.fecha_extraida, bc.cxp_confianza, bc.uploaded_by,
         coalesce(cardinality(bc.ccfs), 0) as nccf,
         public.fn_pago_match_ccf(bc.ccfs, bc.monto, bc.fecha_extraida) as m
    from public.bank_comprobantes bc
   where bc.uploaded_by like 'ingesta%' and bc.cxp_resultado = 'revisar'
), c as (
  select b.*,
         (m->>'encontrados')::int as enc,
         (m->>'ya_pagadas')::int  as pag,
         (m->>'suma_total')::numeric as suma_total,
         least(abs((m->>'suma_total')::numeric - monto), abs((m->>'suma_saldo')::numeric - monto)) as dif,
         (select count(distinct d->'candidatas'->0->>'proveedor')
            from jsonb_array_elements(m->'detalle') d where jsonb_array_length(d->'candidatas') > 0) as nprov,
         (select count(*) from jsonb_array_elements(m->'detalle') d where jsonb_array_length(d->'candidatas') > 1) as ccf_ambiguos
    from b
)
select id,
       monto,
       nccf                         as ccfs_leidos,
       enc                          as ccfs_encontrados,
       ccf_ambiguos,
       nprov                        as proveedores,
       round(suma_total, 2)         as suma_facturas,
       round(dif, 2)                as diferencia,
       (fecha_extraida is null or fecha_extraida not between date '2026-01-01' and current_date + 1) as fecha_rara,
       case when enc = 0                          then 'sin_facturas'
            when enc < nccf                       then 'faltan_ccf'
            when pag = enc                        then 'ya_pagadas'
            when nprov > 1                        then 'varios_proveedores'
            when monto is null                    then 'sin_monto'
            when dif < 1                          then 'cerca'
            when dif < 20                         then 'dif_chica'
            when suma_total > monto               then 'pago_menor'
            else 'pago_mayor' end         as causa,
       uploaded_by
  from c;
