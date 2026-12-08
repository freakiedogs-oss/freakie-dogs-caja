-- CxP — marcar una factura como pagada desde Pagos & CxP → Cuentas x Pagar (efectivo / transferencia / cheque)
-- No escribe total_pagado: crea un pagos_proveedor + pagos_proveedor_aplicacion y el trigger de la fórmula
-- única (fn_actualizar_pago_dte → fn_dte_recalcular_pago) recalcula la factura. Así lo ven igual todas las
-- vistas (v_cxp_facturas, v_cuentas_por_pagar, DTEs, Historial de pagos) y se puede deshacer borrando el pago
-- en la pestaña Historial.
-- Quién: patrón p_quien (usuarios_erp.id activo), solo ejecutivo / superadmin / admin.
-- Atómico: bloquea la fila de la factura, no deja pagar más que el saldo ni pagar NC / invalidadas.
create or replace function public.cxp_marcar_pagado(
  p_quien      text,
  p_dte        uuid,
  p_metodo     text,
  p_fecha      date    default null,
  p_monto      numeric default null,
  p_referencia text    default null,
  p_notas      text    default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  u record; c record; v_saldo numeric; v_monto numeric; v_pago uuid; v_fila record;
begin
  u := public._cupon_regalo_quien(p_quien);
  if u.rol not in ('ejecutivo', 'superadmin', 'admin') then
    raise exception 'Tu rol no puede registrar pagos a proveedores';
  end if;
  if p_metodo not in ('efectivo', 'transferencia', 'cheque') then
    raise exception 'Método de pago no válido: %', p_metodo;
  end if;

  select id, proveedor_nombre, proveedor_nit, numero_control, tipo_dte, monto_total,
         coalesce(total_pagado, 0) as total_pagado, coalesce(invalidado, false) as invalidado
    into c from public.compras_dte where id = p_dte for update;
  if c.id is null then raise exception 'Factura no encontrada'; end if;
  if c.invalidado then raise exception 'La factura está invalidada'; end if;
  if c.tipo_dte = '05' then raise exception 'Es una nota de crédito: no se paga, se resta del saldo'; end if;

  v_saldo := round(c.monto_total - c.total_pagado, 2);
  if v_saldo <= 0.005 then raise exception 'La factura ya está pagada'; end if;
  v_monto := round(coalesce(p_monto, v_saldo), 2);
  if v_monto <= 0 then raise exception 'El monto tiene que ser mayor que 0'; end if;
  if v_monto > v_saldo + 0.01 then
    raise exception 'El monto ($%) es mayor que el saldo de la factura ($%)', v_monto, v_saldo;
  end if;

  insert into public.pagos_proveedor (fecha_pago, proveedor_nombre, proveedor_nit, monto, metodo_pago,
                                      referencia_bancaria, banco, notas, created_by)
  values (coalesce(p_fecha, (now() at time zone 'America/El_Salvador')::date), c.proveedor_nombre, c.proveedor_nit,
          v_monto, p_metodo, nullif(btrim(coalesce(p_referencia, '')), ''),
          case when p_metodo = 'efectivo' then 'Efectivo' else 'BAC' end,
          '[CxP manual] ' || u.nombre || coalesce(' · ' || nullif(btrim(p_notas), ''), ''),
          u.id)
  returning id into v_pago;

  insert into public.pagos_proveedor_aplicacion (pago_id, compras_dte_id, monto_aplicado, notas)
  values (v_pago, c.id, v_monto, 'Marcado en Cuentas x Pagar');

  select total_pagado, estado_pago into v_fila from public.compras_dte where id = c.id;
  return jsonb_build_object('pago_id', v_pago, 'monto', v_monto, 'metodo', p_metodo,
                            'total_pagado', v_fila.total_pagado, 'estado_pago', v_fila.estado_pago);
end $$;

revoke all on function public.cxp_marcar_pagado(text, uuid, text, date, numeric, text, text) from public;
grant execute on function public.cxp_marcar_pagado(text, uuid, text, date, numeric, text, text) to anon, authenticated, service_role;
