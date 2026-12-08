-- CxP — reglas de pago por proveedor + corte de saldos (8-dic-2026, con Jose)
-- 1) proveedor_reglas_pago: una ficha por NIT (las variantes de nombre comparten NIT) con cómo se paga,
--    contado/crédito y plazo, día de pago, cuenta destino, y hasta qué fecha está todo pagado (corte).
-- 2) cxp_corte_log: cada factura que el corte da por pagada, con su pago_manual anterior → reversible
--    con cxp_corte_revertir(regla).
-- 3) cxp_corte_aplicar(nit): marca pagado (vía la guardia: pago_manual = monto - pagos con documento)
--    todo lo emitido hasta pagado_hasta. Las de auto_pagado (se descuenta solo / tarjeta) se aplican
--    hasta hoy, y cxp_reglas_auto_tick() las repite cada día (pg_cron).
-- No toca facturas con pagos con documento que ya las cubren; no toca NC (tipo 05).
set local lock_timeout = '5s';

create table public.proveedor_reglas_pago (
  proveedor_nit     text primary key,
  proveedor_nombre  text not null,
  tipo              text not null default 'producto'
                    check (tipo in ('producto','servicio','alquiler','financiero','comision','gasto_caja','activo')),
  metodo            text not null default 'transferencia'
                    check (metodo in ('transferencia','efectivo','cheque','tarjeta','descuento_automatico','caja_sucursal')),
  condicion         text not null default 'credito' check (condicion in ('contado','credito')),
  plazo_dias        int,
  dia_pago          text,          -- p. ej. 'viernes', 'semanal (toda la semana en 1 transferencia)', 'mensual'
  agrupa_ccf        boolean not null default false, -- una transferencia paga varios CCF
  cuenta_destino    text,
  auto_pagado       boolean not null default false, -- nunca queda deuda: se descuenta solo o se paga con tarjeta al comprar
  pagado_hasta      date,          -- corte: todo lo emitido hasta esta fecha (inclusive) está pagado
  activo            boolean not null default true,  -- false = ya no se le compra
  notas             text,
  actualizado_por   text,
  updated_at        timestamptz not null default now(),
  created_at        timestamptz not null default now()
);
comment on table public.proveedor_reglas_pago is
  'Reglas de pago por proveedor (NIT), acordadas con Jose. pagado_hasta = corte; auto_pagado = se da por pagado siempre (cxp_reglas_auto_tick).';

create table public.cxp_corte_log (
  id                 bigserial primary key,
  compras_dte_id     uuid not null references public.compras_dte(id),
  proveedor_nit      text not null,
  pago_manual_antes  numeric not null,
  pago_manual_despues numeric not null,
  saldo_cerrado      numeric not null,
  motivo             text not null,
  revertido          boolean not null default false,
  created_at         timestamptz not null default now()
);
create index on public.cxp_corte_log (proveedor_nit) where not revertido;

alter table public.proveedor_reglas_pago enable row level security;
alter table public.cxp_corte_log enable row level security;
revoke all on public.proveedor_reglas_pago, public.cxp_corte_log from public, anon, authenticated, francisco_freakies;
grant select on public.proveedor_reglas_pago, public.cxp_corte_log to erp_finanzas_ro, service_role;

create or replace function public.cxp_corte_aplicar(p_nit text)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare r record; v_hasta date; c record; v_n int := 0; v_monto numeric := 0; v_antes numeric;
begin
  select * into r from public.proveedor_reglas_pago where proveedor_nit = p_nit;
  if r.proveedor_nit is null then raise exception 'No hay regla para el NIT %', p_nit; end if;
  v_hasta := case when r.auto_pagado then (now() at time zone 'America/El_Salvador')::date else r.pagado_hasta end;
  if v_hasta is null then return jsonb_build_object('facturas', 0, 'monto', 0); end if;

  for c in select id, monto_total, coalesce(total_pagado,0) tp, coalesce(pago_manual,0) pm
             from public.compras_dte
            where proveedor_nit = p_nit and fecha_emision <= v_hasta
              and estado_pago <> 'pagado' and monto_total > 0
              and not coalesce(invalidado,false) and coalesce(tipo_dte,'') <> '05'
            for update loop
    v_antes := c.pm;
    update public.compras_dte set estado_pago = 'pagado' where id = c.id;   -- la guardia ajusta pago_manual
    insert into public.cxp_corte_log (compras_dte_id, proveedor_nit, pago_manual_antes, pago_manual_despues, saldo_cerrado, motivo)
    select c.id, p_nit, v_antes, d.pago_manual, round(c.monto_total - c.tp, 2),
           case when r.auto_pagado then 'auto: ' || r.metodo else 'corte hasta ' || v_hasta end
      from public.compras_dte d where d.id = c.id;
    v_n := v_n + 1; v_monto := v_monto + (c.monto_total - c.tp);
  end loop;
  return jsonb_build_object('facturas', v_n, 'monto', round(v_monto, 2), 'hasta', v_hasta);
end $$;

create or replace function public.cxp_corte_revertir(p_nit text)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare l record; v_n int := 0;
begin
  for l in select * from public.cxp_corte_log where proveedor_nit = p_nit and not revertido order by id desc loop
    update public.compras_dte set pago_manual = l.pago_manual_antes where id = l.compras_dte_id;
    update public.cxp_corte_log set revertido = true where id = l.id;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('revertidas', v_n);
end $$;

create or replace function public.cxp_reglas_auto_tick()
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare r record; v jsonb := '{}'::jsonb;
begin
  for r in select proveedor_nit from public.proveedor_reglas_pago where auto_pagado and activo loop
    v := v || jsonb_build_object(r.proveedor_nit, public.cxp_corte_aplicar(r.proveedor_nit));
  end loop;
  return v;
end $$;

revoke all on function public.cxp_corte_aplicar(text), public.cxp_corte_revertir(text), public.cxp_reglas_auto_tick() from public, anon, authenticated;

select cron.schedule('cxp-reglas-auto', '15 12 * * *', $$select public.cxp_reglas_auto_tick()$$);  -- 06:15 SV
