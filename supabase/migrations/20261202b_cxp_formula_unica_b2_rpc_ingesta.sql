-- CxP en vivo · paso 1b2 — las RPC de ingesta dejan de escribir total_pagado a mano
-- Aplicada en Supabase el 2-dic-2026 (version 20261202131805, name cxp_formula_unica_b2_rpc_ingesta).
-- Archivo recuperado de supabase_migrations.schema_migrations el 7-dic-2026.
-- Reemplaza dentro de fn_pago_ingesta_comprobante y fn_ingesta_resolver el UPDATE de
-- compras_dte.total_pagado por una llamada a fn_dte_recalcular_pago. Falla si no lo encuentra
-- (no es re-ejecutable: la segunda vez ya no hay UPDATE que quitar).
do $$
declare r record; v_def text; v_new text;
begin
  for r in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('fn_pago_ingesta_comprobante', 'fn_ingesta_resolver') loop
    v_def := pg_get_functiondef(r.oid);
    v_new := regexp_replace(v_def,
      'update public\.compras_dte c set total_pagado = sub\.suma,.*?where c\.id = v_compra_id;',
      'perform public.fn_dte_recalcular_pago(v_compra_id);', 's');
    if v_new = v_def then raise exception 'no encontré el UPDATE a quitar en %', r.proname; end if;
    execute v_new;
  end loop;
end $$;
