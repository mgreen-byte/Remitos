-- migration_78: Remitos de la plataforma en los pedidos internos
--  * remitos.pedido_interno_id: un remito (en general modalidad Genérico) queda vinculado a un pedido interno.
--  * Se vincula al emitir desde el pedido (Nuevo remito con el pedido elegido) o a mano (remitos ya emitidos).
--  * El campo de texto "Remito" del pedido sigue para remitos externos (de terceros).
--  * pedidos_internos_para_remito(): los pedidos confirmados que puede remitir el usuario
--    (Admin/Logística: todos; planta: los que cargan en su planta).
-- Requiere migration_77. Correr ENTERA en el SQL Editor de Supabase.

alter table public.remitos add column if not exists pedido_interno_id uuid references public.pedidos_internos(id) on delete set null;
create index if not exists remitos_pedido_interno on public.remitos (pedido_interno_id) where pedido_interno_id is not null;

-- ¿Este usuario trabaja en esta planta? (planta principal o extra)
create or replace function public._es_mi_planta(p_planta uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = auth.uid() and p.activo
                 and (p.planta_id = p_planta or p_planta = any (coalesce(p.plantas_extra, '{}'::uuid[]))))
$$;
revoke execute on function public._es_mi_planta(uuid) from public, anon, authenticated;

create or replace function public.vincular_remito_interno(p_interno uuid, p_remito uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_r remitos%rowtype; v_p pedidos_internos%rowtype;
begin
  v_user := _usuario_activo();
  select * into v_r from remitos where id = p_remito for update;
  if not found then raise exception 'El remito no existe.'; end if;
  select * into v_p from pedidos_internos where id = p_interno;
  if not found then raise exception 'El pedido no existe.'; end if;
  if v_p.estado = 'cancelado' then raise exception 'El pedido % está cancelado.', v_p.numero; end if;
  if v_user.rol not in ('admin', 'logistica') and not (v_user.rol = 'operador' and _es_mi_planta(v_r.planta_id)) then
    raise exception 'Solo Administración, Logística o la planta que emitió el remito.';
  end if;
  if v_r.pedido_interno_id is not null and v_r.pedido_interno_id <> p_interno then
    raise exception 'El remito ya está vinculado al pedido %.', (select numero from pedidos_internos where id = v_r.pedido_interno_id);
  end if;
  if v_r.estado = 'anulado' then raise exception 'El remito está anulado.'; end if;
  update remitos set pedido_interno_id = p_interno where id = p_remito;
  update pedidos_internos set updated_at = now(),
    historial = _pi_log(historial, 'Remito vinculado: ' || v_r.punto_venta || '-' || v_r.numero, v_user.nombre) where id = p_interno;
end $$;

create or replace function public.desvincular_remito_interno(p_remito uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_r remitos%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  select * into v_r from remitos where id = p_remito for update;
  if not found or v_r.pedido_interno_id is null then return; end if;
  update remitos set pedido_interno_id = null where id = p_remito;
  update pedidos_internos set updated_at = now(),
    historial = _pi_log(historial, 'Remito desvinculado: ' || v_r.punto_venta || '-' || v_r.numero, v_user.nombre) where id = v_r.pedido_interno_id;
end $$;

-- Pedidos que el usuario puede remitir (para Nuevo remito)
create or replace function public.pedidos_internos_para_remito()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica', 'operador') then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(_pi_json(pi, false) || jsonb_build_object('carga_planta_id', pi.carga_planta_id, 'chofer_id', pi.chofer_id) order by pi.fecha_carga, pi.numero)
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
    where pi.estado = 'confirmado' and pu.entrega_at is null
      and pi.fecha_carga >= _hoy_ar() - 30
      and (v_user.rol in ('admin', 'logistica') or (pi.carga_planta_id is not null and _es_mi_planta(pi.carga_planta_id)))
  ), '[]'::jsonb);
end $$;

revoke execute on function public.vincular_remito_interno(uuid, uuid), public.desvincular_remito_interno(uuid), public.pedidos_internos_para_remito() from public, anon;
grant execute on function public.vincular_remito_interno(uuid, uuid), public.desvincular_remito_interno(uuid), public.pedidos_internos_para_remito() to authenticated;

-- Pedido interno en JSON: remitos vinculados
create or replace function public._pi_json(v pedidos_internos, p_contables boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'numero', v.numero, 'estado', v.estado, 'area_id', v.area_id, 'area', (select nombre from areas where id = v.area_id),
    'solicitante_nombre', v.solicitante_nombre, 'fecha_carga', v.fecha_carga, 'hora', to_char(v.hora, 'HH24:MI'),
    'carga', _punto(v.carga_planta_id, v.carga_lugar_id, v.carga_contacto, v.carga_telefono),
    'descarga', _punto(v.descarga_planta_id, v.descarga_lugar_id, v.descarga_contacto, v.descarga_telefono),
    'paradas', coalesce((select jsonb_agg(_punto(nullif(e->>'planta_id', '')::uuid, nullif(e->>'lugar_id', '')::uuid, e->>'contacto', e->>'telefono')
                                || jsonb_strip_nulls(jsonb_build_object('accion', coalesce(e->>'tipo', 'parada'), 'bolsas', e->'bolsas', 'kilos', e->'kilos')) order by n)
                         from jsonb_array_elements(v.paradas) with ordinality t(e, n)), '[]'::jsonb),
    'tipo_carga', (select nombre from tipos_carga where id = v.tipo_carga_id), 'tipo_unidad', v.tipo_unidad, 'traspaso', v.traspaso,
    'kg', v.kg, 'bolsas', v.bolsas, 'pallets', v.pallets, 'comentarios', v.comentarios,
    'grupo_n', v.grupo_n, 'grupo_total', v.grupo_total,
    'motivo_cancelacion', v.motivo_cancelacion, 'cancelado_por_nombre', v.cancelado_por_nombre, 'cancelado_at', v.cancelado_at,
    'confirmado_por_nombre', v.confirmado_por_nombre, 'confirmado_at', v.confirmado_at,
    'chasis', v.chasis, 'acoplado', v.acoplado, 'transportista_id', v.transportista_id,
    'chofer', (select jsonb_build_object('nombre', c.nombre, 'dni', c.dni) from choferes c where c.id = v.chofer_id),
    'transporte', (select nombre from transportistas where id = v.transportista_id),
    'remitos_vinc', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha, 'estado', r.estado,
                    'planta', split_part(pl.nombre, '|', 1)) order by r.fecha, r.numero)
                    from remitos r left join plantas pl on pl.id = r.planta_id where r.pedido_interno_id = v.id), '[]'::jsonb),
    'remito', v.remito, 'cpe', v.cpe, 'km', v.km, 'kg_descargados', v.kg_descargados,
    'created_at', v.created_at, 'updated_at', v.updated_at
  ) || case when p_contables then jsonb_build_object(
    'departamento', (select nombre from listas_contables where id = v.departamento_id), 'clase', (select nombre from listas_contables where id = v.clase_id),
    'subsidiaria', (select nombre from listas_contables where id = v.subsidiaria_id), 'cuenta', (select nombre from listas_contables where id = v.cuenta_id), 'categoria', (select nombre from listas_contables where id = v.categoria_id), 'categoria_id', v.categoria_id,
    'departamento_id', v.departamento_id, 'clase_id', v.clase_id, 'subsidiaria_id', v.subsidiaria_id, 'cuenta_id', v.cuenta_id,
    'carga_planta_id', v.carga_planta_id, 'carga_lugar_id', v.carga_lugar_id, 'descarga_planta_id', v.descarga_planta_id, 'descarga_lugar_id', v.descarga_lugar_id,
    'carga_contacto', v.carga_contacto, 'carga_telefono', v.carga_telefono, 'descarga_contacto', v.descarga_contacto, 'descarga_telefono', v.descarga_telefono,
    'paradas_ids', v.paradas, 'tipo_carga_id', v.tipo_carga_id, 'hora_raw', v.hora,
    'solicitante_email', (select email from auth.users where id = v.solicitante_id),
    'avisado_solicitante_at', v.avisado_solicitante_at, 'historial', v.historial) else '{}'::jsonb end
$$;
revoke execute on function public._pi_json(pedidos_internos, boolean) from public, anon, authenticated;

-- Movimientos: los internos muestran los remitos vinculados (y el externo de texto)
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
                  from remitos r where (r.orden_id = o.id or (r.orden_id is null and r.orden_carga = o.numero)) and r.estado <> 'anulado'), '[]'::jsonb),
      'subsidiaria', (select nombre from listas_contables where id = rc.subsidiaria_id),
      'cuenta', (select nombre from listas_contables where id = rc.cuenta_id),
      'categoria', (select nombre from listas_contables where id = rc.categoria_id),
      'departamento', null, 'area', null, 'observaciones', o.observaciones_deposito) as x
    from ordenes_carga o
    left join pedidos_unidad pu on pu.orden_id = o.id
    left join lateral (select pl.empresa from plantas pl
                       where pl.id = coalesce(o.planta_origen_id, (select l.planta_id from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id is not null limit 1))) emp on true
    left join reglas_contables rc on rc.empresa = emp.empresa and rc.tipo = case when o.modalidad = 'traslado' then 'traslado' else 'cliente' end
    where o.created_at >= _pedidos_desde() and o.estado <> 'anulada'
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
      'area', (select nombre from areas where id = pi.area_id), 'observaciones', pi.comentarios) as x
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
    where (p_desde is null or pi.fecha_carga >= p_desde) and (p_hasta is null or pi.fecha_carga <= p_hasta)
  ) q), '[]'::jsonb);
end $$;
revoke execute on function public.movimientos(date, date) from public, anon;
grant execute on function public.movimientos(date, date) to authenticated;

notify pgrst, 'reload schema';
