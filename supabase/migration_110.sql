-- migration_110: Viajes compartidos (etapa 1). Varias órdenes / traslados / pedidos internos en el mismo camión.
-- * Admin y Logística unen pedidos en un viaje (y lo separan). Cada orden sigue siendo la misma (remitos, saldo, contables).
-- * Lo que se hace en el pedido de unidad de uno (asignar / reasignar transporte, aceptar / rechazar, cargar la unidad,
--   salida) se copia a los demás del viaje. El aviso al transporte se hace por cada orden; al unir, todo queda para reavisar.
-- * Movimientos: N° de viaje por defecto = 1 / cantidad de pedidos del viaje (0,5 si son dos) y km = los del pedido más
--   largo del viaje (los dos editables en el movimiento).
-- * COT: si alguna orden del viaje lo requiere, lo requieren todas.
-- Idempotente: se puede volver a correr.

create table if not exists viajes_compartidos (
  id uuid primary key default gen_random_uuid(),
  creado_por_nombre text,
  created_at timestamptz not null default now()
);
alter table viajes_compartidos enable row level security;
drop policy if exists vc_lectura on viajes_compartidos;
create policy vc_lectura on viajes_compartidos for select to authenticated using (puede_ver_todo());
alter table ordenes_carga add column if not exists viaje_id uuid references viajes_compartidos (id) on delete set null;
alter table pedidos_internos add column if not exists viaje_id uuid references viajes_compartidos (id) on delete set null;
create index if not exists ordenes_carga_viaje on ordenes_carga (viaje_id) where viaje_id is not null;
create index if not exists pedidos_internos_viaje on pedidos_internos (viaje_id) where viaje_id is not null;

-- Miembros de un viaje
create or replace function public._viaje_miembros(p_viaje uuid)
returns table (k text, id uuid, numero text) language sql stable security definer set search_path = public as $$
  select 'o', o.id, o.numero from ordenes_carga o where o.viaje_id = p_viaje
  union all
  select 'i', pi.id, pi.numero from pedidos_internos pi where pi.viaje_id = p_viaje
$$;
create or replace function public._viaje_de(p_k text, p_id uuid) returns uuid language sql stable security definer set search_path = public as $$
  select case when p_k = 'o' then (select viaje_id from ordenes_carga where id = p_id) when p_k = 'i' then (select viaje_id from pedidos_internos where id = p_id) end
$$;

-- Copia el pedido de unidad (y, si p_unidad, el camión) de un miembro a los demás del viaje
create or replace function public._viaje_copiar(p_pedido uuid, p_unidad boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s pedidos_unidad%rowtype; v_viaje uuid; m record; v_num text; v_t uuid; v_ch uuid; v_pat text; v_aco text;
begin
  select * into s from pedidos_unidad where id = p_pedido;
  if not found then return; end if;
  v_viaje := case when s.orden_id is not null then _viaje_de('o', s.orden_id) else _viaje_de('i', s.interno_id) end;
  if v_viaje is null then return; end if;
  if s.orden_id is not null then
    select numero, transportista_id, chofer_id, chasis, acoplado into v_num, v_t, v_ch, v_pat, v_aco from ordenes_carga where id = s.orden_id;
  else
    select numero, transportista_id, chofer_id, chasis, acoplado into v_num, v_t, v_ch, v_pat, v_aco from pedidos_internos where id = s.interno_id;
  end if;
  perform set_config('app.viaje_sync', '1', true);
  for m in select * from _viaje_miembros(v_viaje) where not (k = 'o' and id = s.orden_id) and not (k = 'i' and id = s.interno_id) loop
    if exists (select 1 from pedidos_unidad where (m.k = 'o' and orden_id = m.id) or (m.k = 'i' and interno_id = m.id)) then
      update pedidos_unidad set
        transportista_id = s.transportista_id, estado = s.estado, motivo_rechazo = s.motivo_rechazo,
        asignado_por_nombre = s.asignado_por_nombre, asignado_at = s.asignado_at,
        respondido_por_nombre = s.respondido_por_nombre, respondido_at = s.respondido_at,
        avisado_at = case when s.avisado_at is null then null else avisado_at end,
        tipo_equipo = s.tipo_equipo, unidad_por_nombre = s.unidad_por_nombre, unidad_at = s.unidad_at,
        salida_at = coalesce(salida_at, s.salida_at), salida_por_nombre = coalesce(salida_por_nombre, s.salida_por_nombre),
        historial = _pu_log(historial, 'Viaje compartido: igual que ' || coalesce(v_num, 'el otro pedido') || ' (' || s.estado || ')', coalesce(s.unidad_por_nombre, s.respondido_por_nombre, s.asignado_por_nombre, 'sistema'))
      where (m.k = 'o' and orden_id = m.id) or (m.k = 'i' and interno_id = m.id);
    else
      insert into pedidos_unidad (orden_id, interno_id, transportista_id, estado, motivo_rechazo, asignado_por_nombre, asignado_at,
                                  respondido_por_nombre, respondido_at, tipo_equipo, unidad_por_nombre, unidad_at, salida_at, salida_por_nombre, historial)
      values (case when m.k = 'o' then m.id end, case when m.k = 'i' then m.id end, s.transportista_id, s.estado, s.motivo_rechazo,
              s.asignado_por_nombre, s.asignado_at, s.respondido_por_nombre, s.respondido_at, s.tipo_equipo, s.unidad_por_nombre, s.unidad_at,
              s.salida_at, s.salida_por_nombre,
              _pu_log(null, 'Viaje compartido: igual que ' || coalesce(v_num, 'el otro pedido') || ' (' || s.estado || ')', coalesce(s.asignado_por_nombre, 'sistema')));
    end if;
    if p_unidad and s.unidad_at is not null then
      if m.k = 'o' then
        update ordenes_carga set transportista_id = v_t, chofer_id = v_ch, chasis = v_pat, acoplado = v_aco, transporte_por_nombre = s.unidad_por_nombre, transporte_at = now() where id = m.id;
      else
        update pedidos_internos set transportista_id = v_t, chofer_id = v_ch, chasis = v_pat, acoplado = v_aco, updated_at = now() where id = m.id;
      end if;
    end if;
  end loop;
  perform set_config('app.viaje_sync', '', true);
end $$;

-- Trigger: cualquier cambio del pedido de unidad de un miembro se copia a los demás
create or replace function public._pu_viaje_sync() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.viaje_sync', true), '') = '1' then return null; end if;
  if (case when new.orden_id is not null then _viaje_de('o', new.orden_id) else _viaje_de('i', new.interno_id) end) is null then return null; end if;
  if tg_op = 'UPDATE' and new.transportista_id is not distinct from old.transportista_id and new.estado is not distinct from old.estado
     and new.unidad_at is not distinct from old.unidad_at and new.salida_at is not distinct from old.salida_at
     and new.tipo_equipo is not distinct from old.tipo_equipo and new.asignado_at is not distinct from old.asignado_at then
    return null;
  end if;
  perform _viaje_copiar(new.id, tg_op = 'INSERT' or new.unidad_at is distinct from old.unidad_at);
  return null;
end $$;
drop trigger if exists pu_viaje_sync on pedidos_unidad;
create trigger pu_viaje_sync after insert or update on pedidos_unidad for each row execute function _pu_viaje_sync();

-- Unir pedidos en un viaje (p_items: [{"k":"o"|"i","id":"..."}])
create or replace function public.unir_viaje(p_items jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; it jsonb; v_viaje uuid; v_k text; v_id uuid; v_n int := 0; v_trans uuid[]; v_src uuid; v_nums text := '';
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística unen viajes.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 2 then raise exception 'Elegí al menos dos pedidos para unir.'; end if;
  -- validar y ver si alguno ya está en un viaje
  for it in select * from jsonb_array_elements(p_items) loop
    v_k := it->>'k'; v_id := (it->>'id')::uuid;
    if v_k = 'o' then
      if not exists (select 1 from ordenes_carga where id = v_id and estado = 'activa') then raise exception 'Una de las órdenes no está activa.'; end if;
    elsif v_k = 'i' then
      if not exists (select 1 from pedidos_internos where id = v_id and estado not in ('cancelado', 'entregado')) then raise exception 'Uno de los pedidos internos está cancelado o ya entregado.'; end if;
    else raise exception 'Pedido no válido.'; end if;
    if exists (select 1 from pedidos_unidad where ((v_k = 'o' and orden_id = v_id) or (v_k = 'i' and interno_id = v_id)) and entrega_at is not null) then
      raise exception 'Uno de los pedidos ya fue entregado.';
    end if;
    v_viaje := coalesce(v_viaje, _viaje_de(v_k, v_id));
  end loop;
  -- transportes distintos ya asignados
  select array_agg(distinct pu.transportista_id) into v_trans
    from jsonb_array_elements(p_items) e
    join pedidos_unidad pu on (e->>'k' = 'o' and pu.orden_id = (e->>'id')::uuid) or (e->>'k' = 'i' and pu.interno_id = (e->>'id')::uuid)
   where pu.estado <> 'rechazado' and pu.transportista_id is not null;
  if coalesce(array_length(v_trans, 1), 0) > 1 then raise exception 'Los pedidos están asignados a transportes distintos: reasigná uno antes de unirlos.'; end if;
  if v_viaje is null then
    insert into viajes_compartidos (creado_por_nombre) values (v_user.nombre) returning id into v_viaje;
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if it->>'k' = 'o' then update ordenes_carga set viaje_id = v_viaje where id = (it->>'id')::uuid;
    else update pedidos_internos set viaje_id = v_viaje where id = (it->>'id')::uuid; end if;
  end loop;
  select string_agg(numero, ' + ' order by numero) into v_nums from _viaje_miembros(v_viaje);
  -- el pedido más avanzado manda (con unidad > aceptado > asignado); todo queda para reavisar
  select pu.id into v_src from _viaje_miembros(v_viaje) m
    join pedidos_unidad pu on (m.k = 'o' and pu.orden_id = m.id) or (m.k = 'i' and pu.interno_id = m.id)
   where pu.estado <> 'rechazado'
   order by (pu.unidad_at is not null) desc, (pu.estado = 'aceptado') desc, pu.asignado_at desc nulls last limit 1;
  perform set_config('app.viaje_sync', '1', true);
  update pedidos_unidad pu set avisado_at = null, historial = _pu_log(pu.historial, 'Viaje compartido: ' || v_nums || ' (hay que reavisar al transporte)', v_user.nombre)
    from _viaje_miembros(v_viaje) m where (m.k = 'o' and pu.orden_id = m.id) or (m.k = 'i' and pu.interno_id = m.id);
  perform set_config('app.viaje_sync', '', true);
  if v_src is not null then perform _viaje_copiar(v_src, true); end if;
  return v_viaje;
end $$;

-- Separar: cada pedido vuelve a ser independiente (queda con el transporte y la unidad que tenía)
create or replace function public.separar_viaje(p_viaje uuid) returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_nums text;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística separan viajes.'; end if;
  select string_agg(numero, ' + ' order by numero) into v_nums from _viaje_miembros(p_viaje);
  perform set_config('app.viaje_sync', '1', true);
  update pedidos_unidad pu set historial = _pu_log(pu.historial, 'Viaje compartido separado (' || coalesce(v_nums, '') || ')', v_user.nombre)
    from _viaje_miembros(p_viaje) m where (m.k = 'o' and pu.orden_id = m.id) or (m.k = 'i' and pu.interno_id = m.id);
  perform set_config('app.viaje_sync', '', true);
  update ordenes_carga set viaje_id = null where viaje_id = p_viaje;
  update pedidos_internos set viaje_id = null where viaje_id = p_viaje;
  delete from viajes_compartidos where id = p_viaje;
end $$;

-- Lista para las pantallas (Logística ve todo; la planta y el transporte, los viajes donde están sus pedidos)
create or replace function public.viajes_compartidos_lista()
returns table (viaje_id uuid, k text, id uuid, numero text) language sql stable security definer set search_path = public as $$
  select v.id, m.k, m.id, m.numero
  from viajes_compartidos v cross join lateral _viaje_miembros(v.id) m
  where puede_ver_todo()
     or exists (select 1 from _viaje_miembros(v.id) m2
                join pedidos_unidad pu on (m2.k = 'o' and pu.orden_id = m2.id) or (m2.k = 'i' and pu.interno_id = m2.id)
                where pu.transportista_id = any (_mis_transportistas()))
     or exists (select 1 from _viaje_miembros(v.id) m2 join ordenes_carga o on m2.k = 'o' and o.id = m2.id
                where o.planta_origen_id = mi_planta() or o.planta_destino_id = mi_planta()
                   or exists (select 1 from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id = mi_planta()))
$$;

-- Movimientos: fracción del viaje y km del pedido más largo
create or replace function public._viaje_fraccion(p_k text, p_id text) returns numeric language sql stable security definer set search_path = public as $$
  select case when v is null then null else round(1.0 / nullif((select count(*) from _viaje_miembros(v)), 0), 4) end
  from (select _viaje_de(p_k, _uuid_o_null(p_id)) v) x
$$;
create or replace function public._viaje_km(p_k text, p_id text) returns numeric language sql stable security definer set search_path = public as $$
  select case when v is null then null else (select max(km) from (select km from ordenes_carga where viaje_id = v union all select km from pedidos_internos where viaje_id = v) z) end
  from (select _viaje_de(p_k, _uuid_o_null(p_id)) v) x
$$;
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._mov_tarifa(uuid,date,numeric,numeric,boolean,text,text)'::regprocedure);
  if position('_viaje_fraccion' in d) = 0 then
    n := replace(d, 'v_n := coalesce(d.n_viaje, 1);', 'v_n := coalesce(d.n_viaje, _viaje_fraccion(p_k, p_id), 1);');
    n := replace(n, 'v_km := coalesce(d.km_fact, round(p_km));', 'v_km := coalesce(d.km_fact, _viaje_km(p_k, p_id), round(p_km));');
    if position('_viaje_fraccion' in n) = 0 or position('_viaje_km' in n) = 0 then raise exception 'migration_110: _mov_tarifa no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public._mov_extra(jsonb)'::regprocedure);
  if position('_viaje_fraccion' in d) = 0 then
    n := replace(d, $a$'n_viaje', coalesce(d.n_viaje, 1),$a$, $a$'n_viaje', coalesce(d.n_viaje, _viaje_fraccion(k, v_id), 1), 'viaje_id', _viaje_de(k, _uuid_o_null(v_id)),$a$);
    if n = d then raise exception 'migration_110: _mov_extra no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
end $$;

-- COT: si alguna orden del viaje lo requiere, todas
create or replace function public._orden_requiere_cot(p_orden uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select cot_transita_ba from ordenes_carga where id = p_orden), false) or _orden_toca_ba(p_orden)
      or exists (select 1 from ordenes_carga o join ordenes_carga o2 on o2.viaje_id = o.viaje_id and o2.id <> o.id
                 where o.id = p_orden and o.viaje_id is not null and (coalesce(o2.cot_transita_ba, false) or _orden_toca_ba(o2.id)))
$$;
-- "Pasa por Buenos Aires" se marca para todo el viaje
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.fijar_cot_transita(uuid,boolean)'::regprocedure);
  if position('viaje_id' in d) > 0 then return; end if;
  n := replace(d, 'update ordenes_carga set cot_transita_ba = p_valor, cot_transita_por = v_user.nombre, cot_transita_at = now() where id = p_orden;',
    'update ordenes_carga set cot_transita_ba = p_valor, cot_transita_por = v_user.nombre, cot_transita_at = now() where id = p_orden or (o.viaje_id is not null and viaje_id = o.viaje_id);');
  if n = d then raise exception 'migration_110: fijar_cot_transita no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

revoke execute on function public.unir_viaje(jsonb), public.separar_viaje(uuid), public.viajes_compartidos_lista() from public, anon;
grant execute on function public.unir_viaje(jsonb), public.separar_viaje(uuid), public.viajes_compartidos_lista() to authenticated;
revoke execute on function public._viaje_copiar(uuid, boolean) from public, anon, authenticated;

-- Candado: el transporte puede ver con quién comparte el viaje
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/rpc/viajes_compartidos_lista' in d) > 0 then return; end if;
  n := replace(d, $a$'/rpc/seguimiento_viaje', '/rpc/crear_sugerencia', '/rpc/mis_sugerencias')$a$, $a$'/rpc/seguimiento_viaje', '/rpc/crear_sugerencia', '/rpc/mis_sugerencias', '/rpc/viajes_compartidos_lista')$a$);
  if n = d then raise exception 'migration_110: no se pudo actualizar el candado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
