-- CxP en vivo — vistas de diagnóstico para la pestaña Pagos & CxP → Cuentas x Pagar
-- Solo lectura, no cambian datos. Las lee el ERP con dbFin (rol erp_finanzas_ro, gate de finanzas):
-- bank_comprobantes ya está cerrado a anon, así que estas vistas también.
set local lock_timeout = '5s';

-- Por qué cada comprobante de la ingesta quedó en "revisar", recalculado con el mismo
-- matcher que usa fn_pago_match_ccf (si hoy cuadraría, la causa lo dice).
create view public.v_ingesta_revisar_causa as
with b as (
  select bc.id, bc.monto, bc.fecha_extraida, bc.cxp_confianza,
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
            else 'pago_mayor' end         as causa
  from c;

comment on view public.v_ingesta_revisar_causa is
  'Diagnóstico de los comprobantes de ingesta en "revisar": por qué no cuadran con las facturas (mismo matcher que fn_pago_match_ccf). ccf_ambiguos = CCF de 4 dígitos que coinciden con más de una factura.';

-- Cuánto está dado por pagado sin comprobante (pago_manual), total y desde la fecha de corte.
create view public.v_cxp_pago_manual_resumen as
select count(*) filter (where pago_manual > 0)                                                  as facturas,
       coalesce(sum(pago_manual), 0)                                                             as monto,
       count(*) filter (where pago_manual > 0 and fecha_emision >= public.cxp_fecha_corte())     as facturas_desde_corte,
       coalesce(sum(pago_manual) filter (where fecha_emision >= public.cxp_fecha_corte()), 0)    as monto_desde_corte
  from public.compras_dte
 where not coalesce(invalidado, false);

comment on view public.v_cxp_pago_manual_resumen is
  'Facturas dadas por pagadas sin documento de respaldo (compras_dte.pago_manual), total y desde cxp_fecha_corte().';

revoke all on public.v_ingesta_revisar_causa, public.v_cxp_pago_manual_resumen from public, anon, authenticated, francisco_freakies;
grant select on public.v_ingesta_revisar_causa, public.v_cxp_pago_manual_resumen to erp_finanzas_ro, service_role;
