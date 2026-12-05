-- migration_94: Movimientos como la planilla "Programación de movimientos".
-- * Lista nueva "Tipo de movimiento" (Administración → Listas contables) con los valores de la planilla.
-- * Datos propios de cada movimiento (cualquier tipo, también remitos sueltos): tipo de movimiento, tipo de carga, cultivo,
--   N° (parte del viaje), link del recorrido y comentarios. Si no se cargan, salen con un valor por defecto.
-- * Movimientos devuelve además: bolsas de venta / consignación / traslado, localidades de carga y descarga, CUIT del
--   transporte y quién solicitó (internos).
-- * Editar movimientos: solo Admin (Logística y Consulta miran).
-- Idempotente: se puede volver a correr.

-- 1) Lista "tipo_movimiento"
do $do$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'listas_contables'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%lista%';
  if c is not null and position('tipo_movimiento' in pg_get_constraintdef((select oid from pg_constraint where conname = c and conrelid = 'listas_contables'::regclass))) = 0 then
    execute format('alter table listas_contables drop constraint %I', c);
    alter table listas_contables add constraint listas_contables_lista_check
      check (lista in ('departamento', 'clase', 'subsidiaria', 'cuenta', 'categoria', 'tipo_movimiento'));
  end if;
end $do$;

insert into listas_contables (lista, nombre)
select 'tipo_movimiento', v from unnest(array[
  'Entrega clientes - Comercial', 'Entrega clientes + Consignacion', 'Entrega clientes + Traslado', 'Movimiento entre plantas/depositos',
  'Traslado local', 'Traslado soja campo > Pta proceso', 'Traslados de maquinaria', 'Cosecha producción soja ARG', 'Cosecha producción soja USA',
  'Cosecha producción maiz', 'Entrega cereal - soja', 'Entrega cereal - maiz', 'Entrega a productor - soja', 'Entrega a productor - maiz',
  'Envios expo USA', 'Retiro insumos proveedor', 'Reparto ECR / REDES', 'Envío a destrucción', 'Retiro bolsas consignadas',
  'Retiro generación de demanda', 'Servicio interno - Marketing', 'Devolución a proveedor']) v
where not exists (select 1 from listas_contables l where l.lista = 'tipo_movimiento' and upper(l.nombre) = upper(v));

-- 2) Datos propios del movimiento
create table if not exists movimiento_datos (
  mov_k text not null check (mov_k in ('o', 'i', 'r')),
  mov_id text not null,
  tipo_movimiento_id uuid references listas_contables (id),
  tipo_carga_id uuid references tipos_carga (id),
  cultivo text check (cultivo in ('Maiz', 'Soja', 'Trigo', 'Maiz / Soja', 'Otro')),
  n_viaje numeric(6, 3) check (n_viaje > 0 and n_viaje <= 1),
  recorrido text,
  comentarios text,
  editado_por text,
  editado_at timestamptz,
  primary key (mov_k, mov_id)
);
alter table movimiento_datos enable row level security;
drop policy if exists "movimiento_datos: lectura" on movimiento_datos;
create policy "movimiento_datos: lectura" on movimiento_datos for select using (is_admin() or es_logistica() or es_consulta());

-- 3) Datos que se suman a cada fila de Movimientos (valores cargados o por defecto)
create or replace function public._mov_extra(x jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  k text := x->>'k'; v_id text := x->>'id'; v_uuid uuid := _uuid_o_null(x->>'id');
  d movimiento_datos%rowtype; o ordenes_carga%rowtype; pi pedidos_internos%rowtype;
  v_venta numeric := 0; v_consig numeric := 0; v_tras numeric := 0; v_cult text; v_tm text; v_tc text;
  v_loc_o text; v_loc_d text; v_cuit text; v_solicita text; v_hora text;
begin
  select * into d from movimiento_datos where mov_k = k and mov_id = v_id;
  if k = 'o' then
    select * into o from ordenes_carga where id = v_uuid;
    v_hora := to_char(o.hora_presentacion, 'HH24:MI');
    select coalesce(sum(l.cantidad) filter (where o.modalidad <> 'traslado' and coalesce(l.ov, '') !~* 'consign'), 0),
           coalesce(sum(l.cantidad) filter (where o.modalidad <> 'traslado' and coalesce(l.ov, '') ~* 'consign'), 0),
           coalesce(sum(l.cantidad) filter (where o.modalidad = 'traslado'), 0),
           case when bool_or(p.categoria ilike 'soja%') and bool_or(p.categoria ilike 'ma%z%') then 'Maiz / Soja'
                when bool_or(p.categoria ilike 'soja%') then 'Soja' when bool_or(p.categoria ilike 'ma%z%') then 'Maiz' end,
           string_agg(distinct nullif(concat_ws(' | ', nullif(upper(btrim(l.localidad)), ''), nullif(upper(btrim(l.provincia)), '')), ''), ' / ')
      into v_venta, v_consig, v_tras, v_cult, v_loc_d
      from ordenes_carga_lineas l left join productos p on p.id = l.producto_id where l.orden_id = o.id;
    if v_cult is null then v_cult := case o.modalidad when 'soja' then 'Soja' when 'maiz' then 'Maiz' end; end if;
    select string_agg(distinct concat_ws(' | ', nullif(btrim(split_part(pl.nombre, '|', 2)), ''), pl.provincia), ' / ') into v_loc_o
      from plantas pl where pl.id in (select l.planta_id from ordenes_carga_lineas l where l.orden_id = o.id union select o.planta_origen_id);
    if o.modalidad = 'traslado' then
      select concat_ws(' | ', nullif(btrim(split_part(pl.nombre, '|', 2)), ''), pl.provincia) into v_loc_d from plantas pl where pl.id = o.planta_destino_id;
    end if;
    select t.cuit into v_cuit from transportistas t where t.id = coalesce(o.transportista_id, (select transportista_id from pedidos_unidad where orden_id = o.id));
    v_tm := case when o.modalidad = 'traslado' then 'Movimiento entre plantas/depositos'
                 when v_consig > 0 then 'Entrega clientes + Consignacion' else 'Entrega clientes - Comercial' end;
    v_tc := case when v_cult = 'Soja' then 'Big bag' when v_cult in ('Maiz', 'Maiz / Soja') then 'Bolsas' end;
  elsif k = 'i' then
    select * into pi from pedidos_internos where id = v_uuid;
    v_solicita := pi.solicitante_nombre;
    v_hora := to_char(pi.hora, 'HH24:MI');
    select coalesce((select concat_ws(' | ', nullif(upper(lu.localidad), ''), nullif(upper(lu.provincia), '')) from lugares lu where lu.id = pi.carga_lugar_id),
                    (select concat_ws(' | ', nullif(btrim(split_part(pl.nombre, '|', 2)), ''), pl.provincia) from plantas pl where pl.id = pi.carga_planta_id)) into v_loc_o;
    select coalesce((select concat_ws(' | ', nullif(upper(lu.localidad), ''), nullif(upper(lu.provincia), '')) from lugares lu where lu.id = pi.descarga_lugar_id),
                    (select concat_ws(' | ', nullif(btrim(split_part(pl.nombre, '|', 2)), ''), pl.provincia) from plantas pl where pl.id = pi.descarga_planta_id)) into v_loc_d;
    select t.cuit into v_cuit from transportistas t where t.id = coalesce(pi.transportista_id, (select transportista_id from pedidos_unidad where interno_id = pi.id));
    v_tc := (select nombre from tipos_carga where id = pi.tipo_carga_id);
    v_venta := 0; v_tras := coalesce(pi.bolsas, 0);
  end if;
  return x || jsonb_build_object(
    'tipo_movimiento_id', d.tipo_movimiento_id,
    'tipo_movimiento', coalesce((select nombre from listas_contables where id = d.tipo_movimiento_id), v_tm),
    'tipo_movimiento_manual', d.tipo_movimiento_id is not null,
    'tipo_carga_id', d.tipo_carga_id,
    'tipo_carga', coalesce((select nombre from tipos_carga where id = d.tipo_carga_id), v_tc),
    'cultivo', coalesce(d.cultivo, v_cult),
    'cultivo_manual', d.cultivo is not null,
    'n_viaje', coalesce(d.n_viaje, 1),
    'recorrido', d.recorrido,
    'comentarios', d.comentarios,
    'bolsas', jsonb_build_object('venta', v_venta, 'consig', v_consig, 'traslado', v_tras),
    'loc_origen', v_loc_o, 'loc_destino', v_loc_d,
    'transporte_cuit', v_cuit, 'solicita', v_solicita, 'hora', v_hora,
    'datos_editado_por', d.editado_por, 'datos_editado_at', d.editado_at);
end $$;
revoke execute on function public._mov_extra(jsonb) from public, anon, authenticated;

-- movimientos(): suma los datos de arriba a cada fila (el filtro por planta queda igual)
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.movimientos(date,date)'::regprocedure);
  if position('_mov_extra' in d) = 0 then
    if position('v_todo := _movimientos_todo(p_desde, p_hasta);' in d) = 0 then raise exception 'movimientos no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, 'v_todo := _movimientos_todo(p_desde, p_hasta);',
      'v_todo := coalesce((select jsonb_agg(_mov_extra(e.x) order by e.ord) from jsonb_array_elements(_movimientos_todo(p_desde, p_hasta)) with ordinality as e(x, ord)), ''[]''::jsonb);');
    execute d;
  end if;
end $do$;

-- 4) Editar movimientos: solo Admin; datos nuevos para cualquier tipo de movimiento
create or replace function public.editar_movimientos(p_items jsonb, p_datos jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; it jsonb; v_id uuid; n int := 0; k text; v_uuid uuid; v_num numeric; v_cambios text[] := '{}';
  v_listas jsonb := '{"subsidiaria_id":"subsidiaria","cuenta_id":"cuenta","categoria_id":"categoria","departamento_id":"departamento","clase_id":"clase","tipo_movimiento_id":"tipo_movimiento"}';
  v_viejos text[] := array['subsidiaria_id', 'cuenta_id', 'categoria_id', 'departamento_id', 'clase_id', 'km', 'cpe', 'kg_descargados', 'remito', 'obs'];
  v_nuevos text[] := array['tipo_movimiento_id', 'tipo_carga_id', 'cultivo', 'n_viaje', 'recorrido', 'comentarios'];
  v_hay_viejos boolean := false; v_hay_nuevos boolean := false;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo Administración puede editar movimientos.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'No hay viajes elegidos.'; end if;
  if p_datos is null or p_datos = '{}'::jsonb then raise exception 'No hay datos para guardar.'; end if;
  for k in select jsonb_object_keys(p_datos) loop
    if not (k = any (v_viejos) or k = any (v_nuevos)) then raise exception 'Dato desconocido: %', k; end if;
    if k = any (v_viejos) then v_hay_viejos := true; else v_hay_nuevos := true; end if;
    if v_listas ? k and nullif(p_datos->>k, '') is not null then
      v_uuid := (p_datos->>k)::uuid;
      if not exists (select 1 from listas_contables where id = v_uuid and lista = v_listas->>k) then raise exception 'El valor elegido para % no es de esa lista.', v_listas->>k; end if;
    end if;
    if k = 'tipo_carga_id' and nullif(p_datos->>k, '') is not null and not exists (select 1 from tipos_carga where id = (p_datos->>k)::uuid) then
      raise exception 'El tipo de carga elegido no existe.';
    end if;
    if k = 'cultivo' and nullif(p_datos->>k, '') is not null and p_datos->>k not in ('Maiz', 'Soja', 'Trigo', 'Maiz / Soja', 'Otro') then raise exception 'Cultivo no válido.'; end if;
    if k in ('km', 'kg_descargados', 'n_viaje') and nullif(p_datos->>k, '') is not null then
      begin v_num := (p_datos->>k)::numeric; exception when others then raise exception 'El valor de % tiene que ser un número.', k; end;
      if v_num < 0 then raise exception 'El valor de % no puede ser negativo.', k; end if;
      if k = 'n_viaje' and (v_num <= 0 or v_num > 1) then raise exception 'El N° (parte del viaje) va de 0,01 a 1 (ej. 0,5 si se comparte el camión con otro movimiento).'; end if;
    end if;
    v_cambios := v_cambios || k;
  end loop;

  for it in select * from jsonb_array_elements(p_items) loop
    if it->>'k' not in ('o', 'i', 'r') then raise exception 'Tipo de viaje desconocido.'; end if;
    if it->>'k' = 'r' and v_hay_viejos then raise exception 'En los remitos sueltos solo se cargan tipo de movimiento, tipo de carga, cultivo, N°, recorrido y comentarios (los contables salen de la regla fija).'; end if;
    v_id := _uuid_o_null(it->>'id');
    if v_hay_viejos and it->>'k' = 'o' then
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
    elsif v_hay_viejos and it->>'k' = 'i' then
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
        mov_editado_por = v_user.nombre, mov_editado_at = now()
      where id = v_id;
    end if;
    if v_hay_nuevos then
      insert into movimiento_datos (mov_k, mov_id, editado_por, editado_at) values (it->>'k', it->>'id', v_user.nombre, now())
      on conflict (mov_k, mov_id) do update set editado_por = excluded.editado_por, editado_at = excluded.editado_at;
      update movimiento_datos set
        tipo_movimiento_id = case when p_datos ? 'tipo_movimiento_id' then nullif(p_datos->>'tipo_movimiento_id', '')::uuid else tipo_movimiento_id end,
        tipo_carga_id = case when p_datos ? 'tipo_carga_id' then nullif(p_datos->>'tipo_carga_id', '')::uuid else tipo_carga_id end,
        cultivo = case when p_datos ? 'cultivo' then nullif(p_datos->>'cultivo', '') else cultivo end,
        n_viaje = case when p_datos ? 'n_viaje' then nullif(p_datos->>'n_viaje', '')::numeric else n_viaje end,
        recorrido = case when p_datos ? 'recorrido' then nullif(trim(p_datos->>'recorrido'), '') else recorrido end,
        comentarios = case when p_datos ? 'comentarios' then nullif(trim(p_datos->>'comentarios'), '') else comentarios end
      where mov_k = it->>'k' and mov_id = it->>'id';
    end if;
    if it->>'k' = 'i' then
      update pedidos_internos set historial = _pi_log(historial, 'Movimientos: editó ' || array_to_string(v_cambios, ', '), v_user.nombre) where id = v_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

notify pgrst, 'reload schema';
