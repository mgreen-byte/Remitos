-- migration_81: Movimientos completo
-- * Todas las órdenes (también las creadas antes del 24/11).
-- * Remitos sueltos (sin orden del sistema ni pedido interno), agrupados por el N° de orden escrito en el remito.
-- * RPC fijar_orden_remitos: el Admin escribe o corrige el N° de orden de carga de remitos sueltos.

create or replace function public.fijar_orden_remitos(p_remitos uuid[], p_orden text)
returns int language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_n int; v_orden text := nullif(upper(btrim(coalesce(p_orden, ''))), '');
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo el administrador puede cambiar el N° de orden de un remito.'; end if;
  if coalesce(array_length(p_remitos, 1), 0) = 0 then raise exception 'No hay remitos elegidos.'; end if;
  if v_orden is not null and length(v_orden) > 40 then raise exception 'El N° de orden es demasiado largo.'; end if;
  if exists (select 1 from remitos where id = any(p_remitos) and (orden_id is not null or pedido_interno_id is not null)) then
    raise exception 'Solo se cambia en remitos sueltos (sin orden de carga del sistema ni pedido interno).';
  end if;
  update remitos set orden_carga = v_orden where id = any(p_remitos);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.fijar_orden_remitos(uuid[], text) from public, anon;
grant execute on function public.fijar_orden_remitos(uuid[], text) to authenticated;

create or replace function public.movimientos(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica', 'consulta') then raise exception 'Solo Administración, Logística y Consultas.'; end if;
  return coalesce((select jsonb_agg(x order by x->>'fecha' desc nulls last, x->>'numero' desc) from (
    -- Órdenes de carga (clientes y traslados)
    select jsonb_build_object(
      'k', 'o', 'id', o.id, 'numero', o.numero,
      'tipo', case when o.modalidad = 'traslado' then 'traslado' else 'cliente' end, 'modalidad', o.modalidad,
      'fecha', coalesce(o.fecha_carga, o.created_at::date), 'fecha_carga', o.fecha_carga, 'created_at', o.created_at,
      'orden_estado', o.estado, 'retira_cliente', o.retira_cliente, 'desestimado', o.pedido_desestimado_at is not null,
      'empresa', emp.empresa,
      'origen', (select string_agg(distinct split_part(pl.nombre, '|', 1), ' / ') from plantas pl
                  where pl.id = o.planta_origen_id or pl.id in (select l.planta_id from ordenes_carga_lineas l where l.orden_id = o.id)),
      'destino', case when o.modalidad = 'traslado' then (select nombre from plantas where id = o.planta_destino_id)
                      else (select string_agg(distinct coalesce(nullif(concat_ws(', ', nullif(l.localidad, ''), nullif(l.provincia, '')), ''), l.domicilio), ' / ')
                            from ordenes_carga_lineas l where l.orden_id = o.id) end,
      'clientes', (select string_agg(distinct l.cliente, ' / ') from ordenes_carga_lineas l where l.orden_id = o.id and o.modalidad <> 'traslado'),
      'carga', (select jsonb_build_object('unidades', sum(l.cantidad), 'kg', sum(l.kilos),
                  'productos', string_agg(distinct coalesce(p.nombre, l.producto_texto), ' / '))
                from ordenes_carga_lineas l left join productos p on p.id = l.producto_id where l.orden_id = o.id),
      'transporte', coalesce((select nombre from transportistas where id = o.transportista_id), (select nombre from transportistas where id = pu.transportista_id)),
      'chofer', (select jsonb_build_object('nombre', c.nombre, 'dni', c.dni) from choferes c where c.id = o.chofer_id),
      'chasis', o.chasis, 'acoplado', o.acoplado,
      'pedido', case when pu.id is null then null else jsonb_build_object('estado', pu.estado, 'unidad_at', pu.unidad_at, 'tipo_equipo', pu.tipo_equipo,
                  'salida_at', pu.salida_at, 'entrega_at', pu.entrega_at, 'transporte', (select nombre from transportistas where id = pu.transportista_id)) end,
      'remitos', coalesce((select jsonb_agg(jsonb_build_object('numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha, 'estado', r.estado,
                  'transporte', r.transportista_nombre, 'chofer', r.chofer_nombre, 'chasis', r.chasis, 'acoplado', r.acoplado, 'kg', r.total_kgs) order by r.fecha, r.numero)
                  from remitos r where (r.orden_id = o.id or (r.orden_id is null and r.orden_carga = o.numero)) and r.estado <> 'anulado'), '[]'::jsonb)
                 || case when o.remito_externo is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('numero', o.remito_externo, 'externo', true)) end,
      'subsidiaria', (select nombre from listas_contables where id = coalesce(o.subsidiaria_id, rc.subsidiaria_id)),
      'cuenta', (select nombre from listas_contables where id = coalesce(o.cuenta_id, rc.cuenta_id)),
      'categoria', (select nombre from listas_contables where id = coalesce(o.categoria_id, rc.categoria_id)),
      'departamento', (select nombre from listas_contables where id = o.departamento_id),
      'clase', (select nombre from listas_contables where id = o.clase_id),
      'subsidiaria_id', coalesce(o.subsidiaria_id, rc.subsidiaria_id), 'cuenta_id', coalesce(o.cuenta_id, rc.cuenta_id),
      'categoria_id', coalesce(o.categoria_id, rc.categoria_id), 'departamento_id', o.departamento_id, 'clase_id', o.clase_id,
      'contables_manual', coalesce(o.subsidiaria_id, o.cuenta_id, o.categoria_id, o.departamento_id, o.clase_id) is not null,
      'km', o.km, 'cpe', o.cpe, 'kg_descargados', o.kg_descargados, 'remito_externo', o.remito_externo,
      'obs_mov', o.obs_mov, 'mov_editado_por', o.mov_editado_por, 'mov_editado_at', o.mov_editado_at,
      'area', null, 'observaciones', o.observaciones_deposito) as x
    from ordenes_carga o
    left join pedidos_unidad pu on pu.orden_id = o.id
    left join lateral (select pl.empresa from plantas pl
                       where pl.id = coalesce(o.planta_origen_id, (select l.planta_id from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id is not null limit 1))) emp on true
    left join reglas_contables rc on rc.empresa = emp.empresa and rc.tipo = case when o.modalidad = 'traslado' then 'traslado' else 'cliente' end
    where o.estado <> 'anulada'
      and (p_desde is null or coalesce(o.fecha_carga, o.created_at::date) >= p_desde)
      and (p_hasta is null or coalesce(o.fecha_carga, o.created_at::date) <= p_hasta)
    union all
    -- Pedidos internos
    select jsonb_build_object(
      'k', 'i', 'id', pi.id, 'numero', pi.numero, 'tipo', 'interno', 'modalidad', 'interno',
      'fecha', pi.fecha_carga, 'fecha_carga', pi.fecha_carga, 'created_at', pi.created_at,
      'interno_estado', pi.estado, 'empresa', null,
      'origen', _punto(pi.carga_planta_id, pi.carga_lugar_id, null, null)->>'nombre',
      'destino', (select concat_ws(' · ', d->>'nombre', nullif(concat_ws(', ', d->>'localidad', d->>'provincia'), '')) from (select _punto(pi.descarga_planta_id, pi.descarga_lugar_id, null, null) d) z),
      'paradas', jsonb_array_length(pi.paradas),
      'clientes', null,
      'carga', jsonb_build_object('tipo', (select nombre from tipos_carga where id = pi.tipo_carga_id), 'kg', pi.kg, 'bolsas', pi.bolsas, 'pallets', pi.pallets,
                                  'kg_descargados', pi.kg_descargados),
      'transporte', coalesce((select nombre from transportistas where id = pi.transportista_id), (select nombre from transportistas where id = pu.transportista_id)),
      'chofer', (select jsonb_build_object('nombre', c.nombre, 'dni', c.dni) from choferes c where c.id = pi.chofer_id),
      'chasis', pi.chasis, 'acoplado', pi.acoplado,
      'pedido', case when pu.id is null then null else jsonb_build_object('estado', pu.estado, 'unidad_at', pu.unidad_at, 'tipo_equipo', pu.tipo_equipo,
                  'salida_at', pu.salida_at, 'entrega_at', pu.entrega_at, 'transporte', (select nombre from transportistas where id = pu.transportista_id)) end,
      'remitos', coalesce((select jsonb_agg(jsonb_build_object('numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha, 'estado', r.estado,
                  'transporte', r.transportista_nombre, 'chofer', r.chofer_nombre, 'chasis', r.chasis, 'acoplado', r.acoplado, 'kg', r.total_kgs) order by r.fecha, r.numero)
                  from remitos r where r.pedido_interno_id = pi.id and r.estado <> 'anulado'), '[]'::jsonb)
                 || case when pi.remito is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('numero', pi.remito, 'externo', true)) end,
      'cpe', pi.cpe, 'km', pi.km,
      'subsidiaria', (select nombre from listas_contables where id = pi.subsidiaria_id),
      'cuenta', (select nombre from listas_contables where id = pi.cuenta_id),
      'categoria', (select nombre from listas_contables where id = pi.categoria_id),
      'departamento', (select nombre from listas_contables where id = pi.departamento_id),
      'clase', (select nombre from listas_contables where id = pi.clase_id),
      'subsidiaria_id', pi.subsidiaria_id, 'cuenta_id', pi.cuenta_id, 'categoria_id', pi.categoria_id, 'departamento_id', pi.departamento_id, 'clase_id', pi.clase_id,
      'contables_manual', false, 'kg_descargados', pi.kg_descargados, 'remito_externo', pi.remito,
      'obs_mov', pi.obs_mov, 'mov_editado_por', pi.mov_editado_por, 'mov_editado_at', pi.mov_editado_at,
      'area', (select nombre from areas where id = pi.area_id), 'observaciones', pi.comentarios) as x
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
    where (p_desde is null or pi.fecha_carga >= p_desde) and (p_hasta is null or pi.fecha_carga <= p_hasta)
    union all
    -- Remitos sueltos: sin orden de carga del sistema ni pedido interno. Se agrupan por el N° de orden escrito en el remito
    -- (órdenes anteriores al sistema); sin número, uno por remito.
    select jsonb_build_object(
      'k', 'r', 'id', g.clave, 'numero', coalesce(g.orden, min(r.punto_venta || '-' || r.numero)),
      'orden_externa', g.orden, 'remito_ids', jsonb_agg(r.id order by r.fecha, r.numero),
      'tipo', 'suelto', 'modalidad', min(r.modalidad),
      'fecha', min(r.fecha), 'fecha_carga', min(r.fecha), 'created_at', min(r.created_at),
      'empresa', min(pl.empresa),
      'origen', string_agg(distinct split_part(pl.nombre, '|', 1), ' / '),
      'destino', string_agg(distinct coalesce(nullif(concat_ws(' · ', nullif(r.entregar_en, ''), nullif(r.cliente_provincia, '')), ''), r.cliente_domicilio), ' / '),
      'clientes', string_agg(distinct r.cliente_nombre, ' / '),
      'carga', jsonb_build_object('unidades', sum(r.total_unidades), 'kg', sum(r.total_kgs)),
      'transporte', min(r.transportista_nombre),
      'chofer', case when min(r.chofer_nombre) is null then null else jsonb_build_object('nombre', min(r.chofer_nombre), 'dni', min(r.chofer_cuil)) end,
      'chasis', min(r.chasis), 'acoplado', min(r.acoplado),
      'pedido', null,
      'remitos', jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha, 'estado', r.estado,
                  'transporte', r.transportista_nombre, 'chofer', r.chofer_nombre, 'chasis', r.chasis, 'acoplado', r.acoplado, 'kg', r.total_kgs,
                  'cliente', r.cliente_nombre) order by r.fecha, r.numero),
      'subsidiaria', (select nombre from listas_contables where id = min(rc.subsidiaria_id::text)::uuid),
      'cuenta', (select nombre from listas_contables where id = min(rc.cuenta_id::text)::uuid),
      'categoria', (select nombre from listas_contables where id = min(rc.categoria_id::text)::uuid),
      'contables_manual', false, 'area', null, 'observaciones', null) as x
    from remitos r
    left join plantas pl on pl.id = r.planta_id
    left join reglas_contables rc on rc.empresa = pl.empresa and rc.tipo = case when r.tipo = 'traslado' then 'traslado' else 'cliente' end
    cross join lateral (select nullif(upper(btrim(r.orden_carga)), '') as orden,
                               coalesce('oc:' || nullif(upper(btrim(r.orden_carga)), ''), 'r:' || r.id::text) as clave) g
    where r.estado <> 'anulado' and r.orden_id is null and r.pedido_interno_id is null
      and not exists (select 1 from ordenes_carga o where o.numero = r.orden_carga and o.estado <> 'anulada')
      and (p_desde is null or r.fecha >= p_desde) and (p_hasta is null or r.fecha <= p_hasta)
    group by g.clave, g.orden
  ) q), '[]'::jsonb);
end $$;
revoke execute on function public.movimientos(date, date) from public, anon;
grant execute on function public.movimientos(date, date) to authenticated;

notify pgrst, 'reload schema';
