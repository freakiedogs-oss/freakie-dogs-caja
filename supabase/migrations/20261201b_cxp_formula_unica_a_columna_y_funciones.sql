-- CxP en vivo · paso 1a — fórmula única de total_pagado
-- Aplicada en Supabase el 1-dic-2026 (version 20261201190936, name cxp_formula_unica_a_columna_y_funciones).
-- Archivo recuperado de supabase_migrations.schema_migrations el 7-dic-2026.
set local lock_timeout = '5s';

create table if not exists public.cxp_respaldo_20261201 as
  select id, total_pagado, estado_pago from public.compras_dte;
alter table public.cxp_respaldo_20261201 enable row level security;
revoke all on public.cxp_respaldo_20261201 from anon, authenticated;

alter table public.compras_dte add column if not exists pago_manual numeric not null default 0;
comment on column public.compras_dte.pago_manual is
  'Monto dado por pagado SIN documento de respaldo (marcado histórico o manual). total_pagado = pago_manual + bank_match + pagos_proveedor_aplicacion + egresos_cierre cruzados. No escribir total_pagado a mano: lo recalcula fn_dte_recalcular_pago.';

create or replace function public.fn_dte_pagos_fuentes(p_dte uuid)
returns numeric language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce((select sum(monto_aplicado) from public.bank_match
                    where target_tabla = 'compras_dte' and target_id = p_dte::text), 0)
       + coalesce((select sum(monto_aplicado) from public.pagos_proveedor_aplicacion
                    where compras_dte_id = p_dte), 0)
       + coalesce((select sum(monto) from public.egresos_cierre
                    where compras_dte_id = p_dte and estado_cruce = 'cruzado'), 0);
$$;

create or replace function public.fn_dte_estado_pago(p_total_pagado numeric, p_monto_total numeric)
returns text language sql immutable as $$
  select case
    when coalesce(p_total_pagado, 0) > 0 and coalesce(p_total_pagado, 0) >= coalesce(p_monto_total, 0) - 0.50 then 'pagado'
    when coalesce(p_total_pagado, 0) > 0 then 'parcial'
    else 'pendiente' end;
$$;

create or replace function public.fn_dte_recalcular_pago(p_dte uuid)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_total numeric; v_monto numeric;
begin
  if p_dte is null then return; end if;
  select coalesce(pago_manual, 0) + public.fn_dte_pagos_fuentes(id), monto_total
    into v_total, v_monto from public.compras_dte where id = p_dte;
  if not found then return; end if;
  perform set_config('cxp.recalc', '1', true);
  update public.compras_dte
     set total_pagado = v_total, estado_pago = public.fn_dte_estado_pago(v_total, v_monto), updated_at = now()
   where id = p_dte
     and (total_pagado is distinct from v_total or estado_pago is distinct from public.fn_dte_estado_pago(v_total, v_monto));
  perform set_config('cxp.recalc', '', true);
end $$;
