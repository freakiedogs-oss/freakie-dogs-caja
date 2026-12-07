-- CxP en vivo · paso 1b3 — guardia: nadie puede dejar total_pagado/estado_pago fuera de la fórmula
-- Aplicada en Supabase el 3-dic-2026 (version 20261203133617, name cxp_formula_unica_b3_guardia).
-- Archivo recuperado de supabase_migrations.schema_migrations el 7-dic-2026.
set local lock_timeout = '5s';

create or replace function public.fn_compras_dte_guardia_pago()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_f numeric;
begin
  if current_setting('cxp.recalc', true) = '1' then return new; end if;
  v_f := public.fn_dte_pagos_fuentes(new.id);
  if new.pago_manual is distinct from old.pago_manual then
    new.pago_manual := greatest(coalesce(new.pago_manual, 0), 0);
  elsif new.total_pagado is distinct from old.total_pagado then
    new.pago_manual := greatest(coalesce(new.total_pagado, 0) - v_f, 0);
  elsif new.estado_pago is distinct from old.estado_pago then
    if new.estado_pago = 'pagado' then new.pago_manual := greatest(coalesce(new.monto_total, 0) - v_f, 0);
    elsif new.estado_pago = 'pendiente' then new.pago_manual := 0;
    end if;
  end if;
  new.total_pagado := coalesce(new.pago_manual, 0) + v_f;
  new.estado_pago  := public.fn_dte_estado_pago(new.total_pagado, new.monto_total);
  return new;
end $$;

create trigger trg_compras_dte_guardia_pago
  before update of total_pagado, estado_pago, pago_manual, monto_total on public.compras_dte
  for each row execute function public.fn_compras_dte_guardia_pago();

create or replace function public.fn_egreso_cierre_sync_pago_dte()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  if tg_op <> 'INSERT' then perform public.fn_dte_recalcular_pago(old.compras_dte_id); end if;
  if tg_op <> 'DELETE' then perform public.fn_dte_recalcular_pago(new.compras_dte_id); end if;
  return coalesce(new, old);
end $$;

create trigger trg_egreso_cierre_sync_pago_dte
  after insert or delete or update of compras_dte_id, estado_cruce, monto on public.egresos_cierre
  for each row execute function public.fn_egreso_cierre_sync_pago_dte();
