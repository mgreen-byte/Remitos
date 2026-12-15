-- migration_126: el transporte ve en el portal a quién facturar cada pedido (la subsidiaria del pedido).
--  * Orden de carga: la subsidiaria cargada a mano o, si no, la de la regla contable (empresa de la planta y tipo).
--  * Pedido interno: la subsidiaria del pedido.
-- Idempotente: se puede volver a correr.

create or replace function public.mis_facturar_a(p_pedidos uuid[])
returns table (pedido_id uuid, facturar_a text)
language sql stable security definer set search_path = public as $$
  select pu.id,
         (select nombre from listas_contables where id = case
            when pu.orden_id is not null then (
              select coalesce(o.subsidiaria_id, rc.subsidiaria_id)
              from ordenes_carga o
              left join lateral (select pl.empresa from plantas pl
                                 where pl.id = coalesce(o.planta_origen_id, (select l.planta_id from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id is not null limit 1))) emp on true
              left join reglas_contables rc on rc.empresa = emp.empresa and rc.tipo = case when o.modalidad = 'traslado' then 'traslado' else 'cliente' end
              where o.id = pu.orden_id limit 1)
            else (select pi.subsidiaria_id from pedidos_internos pi where pi.id = pu.interno_id) end)
  from pedidos_unidad pu
  where pu.id = any (p_pedidos[1:500])
    and (pu.transportista_id = any (_mis_transportistas())
         or exists (select 1 from profiles where id = auth.uid() and activo and rol in ('admin', 'logistica')))
$$;
revoke execute on function public.mis_facturar_a(uuid[]) from public, anon;
grant execute on function public.mis_facturar_a(uuid[]) to authenticated;

-- Candado: el portal (y los usuarios de solo vista) pueden llamarla
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/mis_facturar_a' in d) > 0 then return; end if;
  if position($q$'/rpc/link_chofer'$q$ in d) = 0 then raise exception 'migration_126: _guardia_request no tiene el texto esperado (avisale a Claude)'; end if;
  d := replace(d, $q$'/rpc/link_chofer'$q$, $q$'/rpc/link_chofer', '/rpc/mis_facturar_a'$q$);
  d := replace(d, $q$'/rpc/pi_extra_puede') then$q$, $q$'/rpc/pi_extra_puede', '/rpc/mis_facturar_a') then$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
