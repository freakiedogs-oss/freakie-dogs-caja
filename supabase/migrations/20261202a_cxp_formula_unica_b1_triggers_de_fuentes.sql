-- CxP en vivo · paso 1b1 — los triggers de las fuentes de pago recalculan con la fórmula única
-- Aplicada en Supabase el 2-dic-2026 (version 20261202131800, name cxp_formula_unica_b1_triggers_de_fuentes).
-- Archivo recuperado de supabase_migrations.schema_migrations el 7-dic-2026.
create or replace function public.fn_actualizar_pago_dte()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  if tg_op <> 'INSERT' then perform public.fn_dte_recalcular_pago(old.compras_dte_id); end if;
  if tg_op <> 'DELETE' then perform public.fn_dte_recalcular_pago(new.compras_dte_id); end if;
  return coalesce(new, old);
end $$;

create or replace function public.fn_sync_estado_pago_dte()
returns trigger language plpgsql security definer set search_path to 'public', 'extensions', 'pg_temp' as $$
declare v_id text;
begin
  foreach v_id in array array[
      case when tg_op <> 'INSERT' and old.target_tabla = 'compras_dte' then old.target_id end,
      case when tg_op <> 'DELETE' and new.target_tabla = 'compras_dte' then new.target_id end] loop
    if v_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      perform public.fn_dte_recalcular_pago(v_id::uuid);
    end if;
  end loop;
  return coalesce(new, old);
end $$;
