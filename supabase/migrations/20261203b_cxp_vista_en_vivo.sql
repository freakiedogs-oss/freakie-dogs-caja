-- CxP en vivo · paso 2 — vistas en vivo (reemplazan la matview v_cuentas_por_pagar)
-- Aplicada en Supabase el 3-dic-2026 (version 20261203183450, name cxp_vista_en_vivo).
-- Archivo recuperado de supabase_migrations.schema_migrations el 7-dic-2026.
set local lock_timeout = '5s';

-- Fecha de corte: desde aquí la deuda se lleva exacta (comprobantes de WhatsApp + banco completos).
-- Lo emitido antes y aún pendiente es "saldo inicial por revisar".
create or replace function public.cxp_fecha_corte()
returns date language sql immutable as $$ select date '2026-09-01' $$;

-- Una fila por factura de compra con saldo. Es LA fuente para cualquier pantalla que muestre
-- cuánto se debe: no calcular saldos en el cliente.
create view public.v_cxp_facturas as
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
       c.cruzado
  from public.compras_dte c
 where c.monto_total > 0
   and not coalesce(c.invalidado, false)
   and c.estado_pago <> 'pagado';

comment on view public.v_cxp_facturas is
  'CxP en vivo: facturas de compra con saldo (sin invalidadas). saldo_neto resta las notas de crédito (tipo 05). vencimiento estimado = emisión + 30 días cuando el DTE no trae fecha_vencimiento.';

-- La foto materializada se conserva con otro nombre (por si hay que comparar) y su lugar lo toma
-- una vista normal con las mismas columnas: lo que ya leía v_cuentas_por_pagar sigue funcionando,
-- pero siempre al día.
alter materialized view public.v_cuentas_por_pagar rename to v_cuentas_por_pagar_foto_20261203;
revoke select on public.v_cuentas_por_pagar_foto_20261203 from anon;

create view public.v_cuentas_por_pagar as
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
       coalesce(sum(f.saldo) filter (where not f.es_nota_credito and not f.es_saldo_inicial and f.dias_vencido > 0), 0) as monto_vencido_desde_corte
  from public.v_cxp_facturas f
 group by f.proveedor_nombre, f.proveedor_nit;

comment on view public.v_cuentas_por_pagar is
  'CxP en vivo por proveedor (antes era matview). saldo_pendiente es NETO de notas de crédito y sin invalidadas. saldo_desde_corte / saldo_inicial separan por cxp_fecha_corte(). total_facturas/total_compras ahora cuentan solo lo pendiente.';

grant select on public.v_cxp_facturas, public.v_cuentas_por_pagar
  to anon, authenticated, service_role, ai_readonly, ai_ro_public, erp_finanzas_ro, francisco_freakies;

-- Ya no hay nada que refrescar; se deja la función para no romper a quien la llama.
create or replace function public.refresh_cxp()
returns void language sql as $$ select $$;
