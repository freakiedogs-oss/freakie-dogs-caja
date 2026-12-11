-- Contador: acceso al ERP + estados de cuenta en el correo mensual + destinatario — 11-dic-2026
-- Va DESPUÉS de 20261211a_contabilidad_anexos_f07.sql (usa contabilidad_config).
--
-- «Ángel (contador) necesita entrar al ERP a Libros Contables (con la pestaña Anexos F-07 y
--  el botón de envío), DTEs de Compra, Conciliación y Gastos, y recibir cada mes, junto con
--  los anexos, el estado de cuenta de cada cuenta bancaria.» (aprobado por el dueño)
--
-- Qué hace:
--   1) erp_admin_sesion: acepta el rol `contador` (cuerpo COMPLETO, idéntico al vivo al
--      11-dic-2026 salvo la lista de roles). La sesión solo sirve para el gate del proxy
--      (api/supaproxy.js), que decide por objeto: `contador` entra a CONTABILIDAD_OBJETOS y a
--      v_ajustes_cruce_resumen (Conciliación); NO a banco/P&L/liquidez/planilla/RRHH/DTE emitidos.
--      No le abre nada más en la base:
--        • _admin_sesion (PINs / usuarios_erp) sigue en admin/superadmin/ejecutivo/rrhh.
--        • _staff_valida / torre (delivery) usa _torre_rol_ok, que no incluye `contador`.
--        • torre_guardar_ubicacion_sucursal tiene su propia lista de roles.
--   2) permisos_rol (menú dinámico de la Sidebar): `contador` → dtes, libros-contables.
--      Ya tenía conciliacion, gastos, depositos-control, planilla, recibos-digitales, mi-*.
--   3) contabilidad_estado_cuenta(desde, hasta): movimientos de bank_transacciones por cuenta
--      para el estado de cuenta del mes (lectura, SECURITY DEFINER, cerrado a anon; solo
--      erp_finanzas_ro y service_role). Gate en CONTABILIDAD_OBJETOS del proxy.
--   4) contabilidad_config.destinatarios = correo del contador (aprobado por el dueño).
set local lock_timeout = '5s';

-- ── 1) Sesión de finanzas para `contador` ────────────────────────────────────
create or replace function public.erp_admin_sesion(p_pin text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_u record; v_token uuid; v_fallos int; v_hay boolean;
begin
  select count(*) into v_fallos from public.login_intentos
   where not exito and momento > now() - interval '10 minutes';
  if v_fallos >= 60 then raise exception 'Demasiados intentos fallidos. Esperá unos minutos.'; end if;

  select id, nombre, apellido, rol into v_u
  from public.usuarios_erp where pin = btrim(p_pin) and activo limit 1;
  v_hay := found;

  insert into public.login_intentos(exito) values (v_hay);
  if not v_hay then perform pg_sleep(0.4); raise exception 'PIN incorrecto'; end if;

  -- `eventos` entra solo para la sesión de finanzas acotada a DTEs emitidos
  -- (el proxy decide por objeto). Los RPC de PINs siguen detrás de `_admin_sesion`.
  -- `contador` (11-dic-2026): idem, acotada a contabilidad (anexos F-07, estados de
  -- cuenta) y conciliación; el corte por objeto vive en api/supaproxy.js.
  if v_u.rol not in ('admin','superadmin','ejecutivo','rrhh','eventos','contador') then
    raise exception 'Tu rol (%) no puede abrir sesión de finanzas', v_u.rol;
  end if;

  insert into public.staff_sesiones(usuario_id, nombre, rol, expira)
  values (v_u.id, btrim(coalesce(v_u.nombre,'')||' '||coalesce(v_u.apellido,'')), v_u.rol,
          now() + interval '30 minutes')
  returning token into v_token;

  return jsonb_build_object('ok',true,'token',v_token,
    'nombre', btrim(coalesce(v_u.nombre,'')||' '||coalesce(v_u.apellido,'')), 'rol', v_u.rol);
end;
$function$;

-- ── 2) Menú: DTEs de Compra y Libros Contables para `contador` ───────────────
insert into public.permisos_rol (rol, nav_key) values
  ('contador', 'dtes'),
  ('contador', 'libros-contables')
on conflict (rol, nav_key) do nothing;

-- ── 3) Estado de cuenta bancario del mes ─────────────────────────────────────
-- Una fila por movimiento (orden: cuenta, fecha, id — así encadena `balance`, verificado
-- con nov-2026 de BAC: 0 cortes). Las cuentas activas SIN movimientos en el rango salen
-- con UNA fila con fecha = null, para que el generador avise «sin movimientos cargados».
-- saldo_previo = último balance antes del rango (control de continuidad).
create or replace function public.contabilidad_estado_cuenta(p_desde date, p_hasta date)
returns table (cuenta_id int, banco text, alias text, numero_cuenta text, moneda text, saldo_previo numeric,
               tx_id int, fecha date, referencia text, descripcion text,
               debito numeric, credito numeric, balance numeric)
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with c as (
    select k.id, k.banco, k.alias, k.numero_cuenta, k.moneda,
           (select t.balance from public.bank_transacciones t
             where t.cuenta_id = k.id and t.fecha < p_desde
             order by t.fecha desc, t.id desc limit 1) saldo_previo
      from public.bank_cuentas k
     where k.activa
        or exists (select 1 from public.bank_transacciones t
                    where t.cuenta_id = k.id and t.fecha between p_desde and p_hasta))
  select c.id, c.banco, c.alias, c.numero_cuenta, c.moneda, c.saldo_previo,
         t.id, t.fecha, t.referencia, t.descripcion,
         coalesce(t.debito, 0), coalesce(t.credito, 0), t.balance
    from c left join public.bank_transacciones t
      on t.cuenta_id = c.id and t.fecha between p_desde and p_hasta
   order by c.id, t.fecha nulls first, t.id
$$;
revoke all on function public.contabilidad_estado_cuenta(date, date) from public, anon, authenticated;
grant execute on function public.contabilidad_estado_cuenta(date, date) to erp_finanzas_ro, service_role;

-- ── 4) Destinatario del envío mensual (aprobado por el dueño, 11-dic-2026) ───
insert into public.contabilidad_config (id, destinatarios, updated_at)
values (1, array['angelconta07@gmail.com'], now())
on conflict (id) do update
  set destinatarios = excluded.destinatarios, updated_at = now();
