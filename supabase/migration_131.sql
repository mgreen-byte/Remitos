-- migration_131: Historial de viajes del transporte: km del recorrido y kg descargados.
--  * Granel (viaje con CPE: soja, maíz, trigo): kg descargados = los cargados en el movimiento (por esos se paga el flete).
--  * Resto: kg descargados = kg enviados.
-- Solo reemplaza la función mis_viajes_historial (el candado ya la tiene). Se puede volver a correr.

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
        'kg', (select sum(r.total_kgs) from remitos r where r.orden_id = o.id and r.estado <> 'anulado'),
        'granel', nullif(btrim(coalesce(o.cpe, '')), '') is not null,
        'kg_descargados', case when nullif(btrim(coalesce(o.cpe, '')), '') is not null then o.kg_descargados
                               else (select sum(r.total_kgs) from remitos r where r.orden_id = o.id and r.estado <> 'anulado') end,
        'km', o.km,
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
        'kg', pi.kg,
        'granel', nullif(btrim(coalesce(pi.cpe, '')), '') is not null,
        'kg_descargados', case when nullif(btrim(coalesce(pi.cpe, '')), '') is not null then pi.kg_descargados else pi.kg end,
        'km', pi.km,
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

notify pgrst, 'reload schema';
