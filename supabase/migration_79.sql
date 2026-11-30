-- migration_79: Movimientos editables (datos contables, datos del viaje y observaciones)
-- Órdenes y traslados: contables cargados a mano por viaje (si están vacíos, rige la regla fija empresa × tipo).
-- Edita Admin y Logística (uno por uno o varios juntos). Consulta solo mira.

alter table public.ordenes_carga
  add column if not exists subsidiaria_id uuid references public.listas_contables(id),
  add column if not exists cuenta_id uuid references public.listas_contables(id),
  add column if not exists categoria_id uuid references public.listas_contables(id),
  add column if not exists departamento_id uuid references public.listas_contables(id),
  add column if not exists clase_id uuid references public.listas_contables(id),
  add column if not exists km numeric,
  add column if not exists cpe text,
  add column if not exists kg_descargados numeric,
  add column if not exists remito_externo text,
  add column if not exists obs_mov text,
  add column if not exists mov_editado_por text,
  add column if not exists mov_editado_at timestamptz;
alter table public.pedidos_internos
  add column if not exists obs_mov text,
  add column if not exists mov_editado_por text,
  add column if not exists mov_editado_at timestamptz;

-- p_items: [{"k":"o"|"i","id":uuid}, ...]; p_datos: solo las claves que se cambian.
-- Contables: subsidiaria_id, cuenta_id, categoria_id, departamento_id, clase_id (null = vacío; en órdenes, vuelve a la regla).
-- Viaje: km, cpe, kg_descargados, remito (externo, texto). Otros: obs.
create or replace function public.editar_movimientos(p_items jsonb, p_datos jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; it jsonb; v_id uuid; n int := 0; k text; v_uuid uuid; v_num numeric; v_cambios text[] := '{}';
  v_listas jsonb := '{"subsidiaria_id":"subsidiaria","cuenta_id":"cuenta","categoria_id":"categoria","departamento_id":"departamento","clase_id":"clase"}';
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística pueden editar movimientos.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'No hay viajes elegidos.'; end if;
  if p_datos is null or p_datos = '{}'::jsonb then raise exception 'No hay datos para guardar.'; end if;
  -- Validaciones
  for k in select jsonb_object_keys(p_datos) loop
    if k not in ('subsidiaria_id', 'cuenta_id', 'categoria_id', 'departamento_id', 'clase_id', 'km', 'cpe', 'kg_descargados', 'remito', 'obs') then
      raise exception 'Dato desconocido: %', k;
    end if;
    if v_listas ? k and nullif(p_datos->>k, '') is not null then
      v_uuid := (p_datos->>k)::uuid;
      if not exists (select 1 from listas_contables where id = v_uuid and lista = v_listas->>k) then
        raise exception 'El valor elegido para % no es de esa lista.', v_listas->>k;
      end if;
    end if;
    if k in ('km', 'kg_descargados') and nullif(p_datos->>k, '') is not null then
      begin v_num := (p_datos->>k)::numeric; exception when others then raise exception 'El valor de % tiene que ser un número.', k; end;
      if v_num < 0 then raise exception 'El valor de % no puede ser negativo.', k; end if;
    end if;
    v_cambios := v_cambios || k;
  end loop;

  for it in select * from jsonb_array_elements(p_items) loop
    v_id := (it->>'id')::uuid;
    if it->>'k' = 'o' then
      update ordenes_carga set
        subsidiaria_id = case when p_datos ? 'subsidiaria_id' then nullif(p_datos->>'subsidiaria_id', '')::uuid else subsidiaria_id end,
        cuenta_id = case when p_datos ? 'cuenta_id' then nullif(p_datos->>'cuenta_id', '')::uuid else cuenta_id end,
        categoria_id = case when p_datos ? 'categoria_id' then nullif(p_datos->>'categoria_id', '')::uuid else categoria_id end,
        departamento_id = case when p_datos ? 'departamento_id' then nullif(p_datos->>'departamento_id', '')::uuid else departamento_id end,
        clase_id = case when p_datos ? 'clase_id' then nullif(p_datos->>'clase_id', '')::uuid else clase_id end,
        km = case when p_datos ? 'km' then nullif(p_datos->>'km', '')::numeric else km end,
        cpe = case when p_datos ? 'cpe' then nullif(trim(p_datos->>'cpe'), '') else cpe end,
        kg_descargados = case when p_datos ? 'kg_descargados' then nullif(p_datos->>'kg_descargados', '')::numeric else kg_descargados end,
        remito_externo = case when p_datos ? 'remito' then nullif(upper(trim(p_datos->>'remito')), '') else remito_externo end,
        obs_mov = case when p_datos ? 'obs' then nullif(trim(p_datos->>'obs'), '') else obs_mov end,
        mov_editado_por = v_user.nombre, mov_editado_at = now()
      where id = v_id;
    elsif it->>'k' = 'i' then
      update pedidos_internos set
        subsidiaria_id = case when p_datos ? 'subsidiaria_id' then nullif(p_datos->>'subsidiaria_id', '')::uuid else subsidiaria_id end,
        cuenta_id = case when p_datos ? 'cuenta_id' then nullif(p_datos->>'cuenta_id', '')::uuid else cuenta_id end,
        categoria_id = case when p_datos ? 'categoria_id' then nullif(p_datos->>'categoria_id', '')::uuid else categoria_id end,
        departamento_id = case when p_datos ? 'departamento_id' then nullif(p_datos->>'departamento_id', '')::uuid else departamento_id end,
        clase_id = case when p_datos ? 'clase_id' then nullif(p_datos->>'clase_id', '')::uuid else clase_id end,
        km = case when p_datos ? 'km' then nullif(p_datos->>'km', '')::numeric else km end,
        cpe = case when p_datos ? 'cpe' then nullif(trim(p_datos->>'cpe'), '') else cpe end,
        kg_descargados = case when p_datos ? 'kg_descargados' then nullif(p_datos->>'kg_descargados', '')::numeric else kg_descargados end,
        remito = case when p_datos ? 'remito' then nullif(upper(trim(p_datos->>'remito')), '') else remito end,
        obs_mov = case when p_datos ? 'obs' then nullif(trim(p_datos->>'obs'), '') else obs_mov end,
        mov_editado_por = v_user.nombre, mov_editado_at = now(),
        historial = _pi_log(historial, 'Movimientos: editó ' || array_to_string(v_cambios, ', '), v_user.nombre)
      where id = v_id;
    else
      raise exception 'Tipo de viaje desconocido.';
    end if;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.editar_movimientos(jsonb, jsonb) from public, anon;
grant execute on function public.editar_movimientos(jsonb, jsonb) to authenticated;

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
      'clase', (select nombre from listas_contables where id = pi.clase_id),
      'subsidiaria_id', pi.subsidiaria_id, 'cuenta_id', pi.cuenta_id, 'categoria_id', pi.categoria_id, 'departamento_id', pi.departamento_id, 'clase_id', pi.clase_id,
      'contables_manual', false, 'kg_descargados', pi.kg_descargados, 'remito_externo', pi.remito,
      'obs_mov', pi.obs_mov, 'mov_editado_por', pi.mov_editado_por, 'mov_editado_at', pi.mov_editado_at,
      'area', (select nombre from areas where id = pi.area_id), 'observaciones', pi.comentarios) as x
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
    where (p_desde is null or pi.fecha_carga >= p_desde) and (p_hasta is null or pi.fecha_carga <= p_hasta)
  ) q), '[]'::jsonb);
end $$;
revoke execute on function public.movimientos(date, date) from public, anon;
grant execute on function public.movimientos(date, date) to authenticated;

notify pgrst, 'reload schema';
