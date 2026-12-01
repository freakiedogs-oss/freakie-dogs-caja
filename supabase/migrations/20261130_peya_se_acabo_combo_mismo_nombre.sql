-- «Se acabó» → PedidosYa: un combo SÍ se apaga cuando en PedidosYa se vende con el
-- mismo nombre del producto marcado (p. ej. «Super Freak» en PeYa es el combo
-- Super Freak + bebida + papas; no existe la hamburguesa suelta). También
-- «Combo X» en la caja apaga el producto «X» de PeYa si ese producto es un combo.
-- Sigue sin apagarse un combo sólo porque CONTIENE el producto agotado (opción B).
create or replace function public.peya_items_de_clave(p_clave text)
returns jsonb
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $$
  with c as (select public.peya_catalogo(p_pruebas => false) j)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.key,
           'tipo', case when exists (select 1 from public.pos_modificadores o where o.id::text = e.key)
                        then 'TOPPING' else 'ITEM' end,
           'titulo', e.value->'title'->>'default') order by e.key), '[]'::jsonb)
    from c, jsonb_each(c.j->'catalog'->'items') e
   where e.value->>'type' = 'Product'
     and (public.clave_producto(e.value->'title'->>'default') = public.clave_producto(p_clave)
          or (public.clave_producto(p_clave) = 'combo ' || public.clave_producto(e.value->'title'->>'default')
              and exists (select 1 from public.pos_combo_componentes cc where cc.combo_item_id::text = e.key)))
     and (exists (select 1 from public.pos_modificadores o where o.id::text = e.key)
          or exists (select 1 from public.pos_menu_items m where m.id::text = e.key));
$$;
revoke all on function public.peya_items_de_clave(text) from public, anon, authenticated;
