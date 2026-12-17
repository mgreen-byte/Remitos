-- migration_129: historial de viajes del transporte (portal), desde el 1/12/2026.
--  * mis_viajes_historial(desde, hasta): órdenes de carga y movimientos internos que el transporte ACEPTÓ
--    (quedan afuera los rechazados y los cancelados antes de salir). Solo lectura, sin importes.
--  * Candado: se agrega a lo permitido para transporte y para usuarios de solo vista.
-- Idempotente: se puede volver a correr.

create or replace function public.mis_viajes_historial(p_desde date default '2026-12-01', p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_ts uuid[] := _mis_transportistas(); v_desde date := greatest(coalesce(p_desde, '2026-12-01'), '2026-12-01'::date);
begin
  if cardinality(v_ts) = 0 then raise exception 'Tu usuario no está asociado a un transporte. Consultá con Logística.'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'fecha' desc nulls last, x->>'numero' desc) from (
      -- Órdenes de carga (despachos y traslados)
      select jsonb_build_object(
        'id', pu.id, 'tipo', case when o.modalidad = 'traslado' then 'Traslado' else 'Despacho' end, 'numero', o.numero,
        'fecha', coalesce(o.fecha_carga, (o.created_at at time zone 'America/Buenos_Aires')::date),
        'estado', case when pu.entrega_at is not null then 'Entregado' when pu.salida_at is not null then 'En viaje' else 'Programado' end,
        'salida_at', pu.salida_at, 'entrega_at', pu.entrega_at, 'transporte', t.nombre, 'tipo_unidad', coalesce(pu.tipo_equipo, o.tipo_unidad),
        'carga', (select string_agg(distinct btrim(split_part(p.nombre, '|', 1)), ' / ') from ordenes_carga_lineas l join plantas p on p.id = l.planta_id where l.orden_id = o.id),
        'destino', case when o.modalidad = 'traslado' and o.planta_destino_id is not null then (select btrim(split_part(nombre, '|', 1)) from plantas where id = o.planta_destino_id)
                        else (select string_agg(distinct concat_ws(' · ', nullif(btrim(coalesce(l.entregar_en, l.cliente)), ''), nullif(concat_ws(', ', l.localidad, l.provincia), '')), ' / ') from ordenes_carga_lineas l where l.orden_id = o.id) end,
        'chofer', case when o.transportista_id = pu.transportista_id then (select c.nombre from choferes c where c.id = o.chofer_id) end,
        'chasis', case when o.transportista_id = pu.transportista_id then o.chasis end,
        'acoplado', case when o.transportista_id = pu.transportista_id then o.acoplado end,
        'remitos', (select string_agg(r.punto_venta || '-' || r.numero, ', ' order by r.numero) from remitos r where r.orden_id = o.id and r.estado <> 'anulado'),
        'unidades', (select sum(r.total_unidades) from remitos r where r.orden_id = o.id and r.estado <> 'anulado'),
        'kg', coalesce(o.kg_descargados, (select sum(r.total_kgs) from remitos r where r.orden_id = o.id and r.estado <> 'anulado')),
        'cpe', o.cpe) as x
      from pedidos_unidad pu join ordenes_carga o on o.id = pu.orden_id join transportistas t on t.id = pu.transportista_id
      where pu.transportista_id = any (v_ts) and pu.estado = 'aceptado'
        and not (o.estado = 'anulada' and pu.salida_at is null)
        and coalesce(o.fecha_carga, (o.created_at at time zone 'America/Buenos_Aires')::date) >= v_desde
        and (p_hasta is null or coalesce(o.fecha_carga, (o.created_at at time zone 'America/Buenos_Aires')::date) <= p_hasta)
      union all
      -- Movimientos internos
      select jsonb_build_object(
        'id', pu.id, 'tipo', 'Interno', 'numero', pi.numero, 'fecha', pi.fecha_carga,
        'estado', case when pu.entrega_at is not null then 'Entregado' when pu.salida_at is not null then 'En viaje' when pi.estado = 'cancelado' then 'Cancelado' else 'Programado' end,
        'salida_at', pu.salida_at, 'entrega_at', pu.entrega_at, 'transporte', t.nombre, 'tipo_unidad', coalesce(pu.tipo_equipo, pi.tipo_unidad),
        'carga', btrim(split_part(_punto(pi.carga_planta_id, pi.carga_lugar_id, null, null) ->> 'nombre', '|', 1)),
        'destino', btrim(split_part(_punto(pi.descarga_planta_id, pi.descarga_lugar_id, null, null) ->> 'nombre', '|', 1)),
        'chofer', case when pi.transportista_id = pu.transportista_id then (select c.nombre from choferes c where c.id = pi.chofer_id) end,
        'chasis', case when pi.transportista_id = pu.transportista_id then pi.chasis end,
        'acoplado', case when pi.transportista_id = pu.transportista_id then pi.acoplado end,
        'remitos', nullif(concat_ws(', ', (select string_agg(r.punto_venta || '-' || r.numero, ', ' order by r.numero) from remitos r where r.pedido_interno_id = pi.id and r.estado <> 'anulado'), nullif(btrim(pi.remito), '')), ''),
        'unidades', pi.bolsas,
        'kg', coalesce(pi.kg_descargados, pi.kg),
        'cpe', pi.cpe) as x
      from pedidos_unidad pu join pedidos_internos pi on pi.id = pu.interno_id join transportistas t on t.id = pu.transportista_id
      where pu.transportista_id = any (v_ts) and pu.estado = 'aceptado'
        and not (pi.estado = 'cancelado' and pu.salida_at is null)
        and pi.fecha_carga >= v_desde and (p_hasta is null or pi.fecha_carga <= p_hasta)
    ) q
  ), '[]'::jsonb);
end $$;
revoke execute on function public.mis_viajes_historial(date, date) from public, anon;
grant execute on function public.mis_viajes_historial(date, date) to authenticated;

-- Candado: permitido para transporte y para solo vista
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/mis_viajes_historial' in d) > 0 then return; end if;
  if position($q$'/rpc/link_chofer'$q$ in d) = 0 or position($q$'/rpc/mis_facturar_a') then$q$ in d) = 0 then
    raise exception 'migration_129: _guardia_request no tiene el texto esperado (avisale a Claude)';
  end if;
  d := replace(d, $q$'/rpc/link_chofer'$q$, $q$'/rpc/link_chofer', '/rpc/mis_viajes_historial'$q$);
  d := replace(d, $q$'/rpc/mis_facturar_a') then$q$, $q$'/rpc/mis_facturar_a', '/rpc/mis_viajes_historial') then$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
