-- migration_119: pedido de unidad interno — detalle de la carga, instrucciones para el transporte y adjuntos.
--   Cargan/modifican: Admin, Logística y el solicitante del área (mientras el pedido no esté cancelado).
--   Ven: además, Solo vista, la planta que carga, el transporte del pedido (portal) y el chofer (link).
--   Los archivos van a un bucket privado ("pedidos-adjuntos"); la plataforma los sube y los muestra con links temporales
--   desde el servidor, así que el bucket no necesita políticas.
-- Idempotente: se puede volver a correr.

create table if not exists pi_extra (
  pedido_id uuid primary key references pedidos_internos (id) on delete cascade,
  instrucciones text,
  detalle jsonb not null default '[]'::jsonb,
  editado_por text,
  editado_at timestamptz
);
alter table pi_extra enable row level security; -- sin políticas: solo por las funciones

create table if not exists pi_adjuntos (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedidos_internos (id) on delete cascade,
  path text not null unique,
  nombre text not null,
  tipo text,
  tamano integer,
  subido_por text,
  created_at timestamptz not null default now()
);
create index if not exists pi_adjuntos_pedido on pi_adjuntos (pedido_id);
alter table pi_adjuntos enable row level security; -- sin políticas: solo por las funciones

insert into storage.buckets (id, name, public, file_size_limit)
values ('pedidos-adjuntos', 'pedidos-adjuntos', false, 15728640)
on conflict (id) do nothing;

-- Qué puede hacer el usuario con el detalle/adjuntos de un pedido: 'editar', 'ver' o null
create or replace function public._pi_extra_acceso(p_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_internos%rowtype;
begin
  select * into v_user from profiles where id = auth.uid() and activo;
  if v_user.id is null then return null; end if;
  select * into v_p from pedidos_internos where id = p_id;
  if v_p.id is null then return null; end if;
  if v_user.rol in ('admin', 'logistica') then return 'editar'; end if;
  if v_user.rol = 'solicitante' and v_p.area_id is not distinct from v_user.area_id and v_user.area_id is not null then
    return case when v_p.estado = 'cancelado' then 'ver' else 'editar' end;
  end if;
  if v_user.rol = 'consulta' then return 'ver'; end if;
  if v_user.rol = 'operador' and v_p.carga_planta_id is not null and _es_mi_planta(v_p.carga_planta_id) then return 'ver'; end if;
  if v_user.rol = 'transportista' and (
       v_p.transportista_id = any (_mis_transportistas())
       or exists (select 1 from pedidos_unidad pu where pu.interno_id = v_p.id and pu.transportista_id = any (_mis_transportistas()))) then
    return 'ver';
  end if;
  return null;
end $$;
revoke execute on function public._pi_extra_acceso(uuid) from public, anon, authenticated;

create or replace function public._pi_extra_json(p_id uuid, p_editar boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', pi.id, 'numero', pi.numero, 'puede_editar', p_editar,
    'instrucciones', e.instrucciones, 'detalle', coalesce(e.detalle, '[]'::jsonb),
    'editado_por', e.editado_por, 'editado_at', e.editado_at,
    'adjuntos', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'path', a.path, 'nombre', a.nombre, 'tipo', a.tipo, 'tamano', a.tamano,
                                                             'subido_por', a.subido_por, 'created_at', a.created_at) order by a.created_at), '[]'::jsonb)
                 from pi_adjuntos a where a.pedido_id = pi.id))
  from pedidos_internos pi left join pi_extra e on e.pedido_id = pi.id
  where pi.id = p_id
$$;
revoke execute on function public._pi_extra_json(uuid, boolean) from public, anon, authenticated;

-- Ver (usuarios con sesión)
create or replace function public.pi_extra(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(_pi_extra_json(x.id, x.acc = 'editar')), '[]'::jsonb)
  from (select id, _pi_extra_acceso(id) acc from unnest(p_ids[1:200]) id) x
  where x.acc is not null
$$;
revoke execute on function public.pi_extra(uuid[]) from public, anon;
grant execute on function public.pi_extra(uuid[]) to authenticated;

-- Ver (chofer, con el link): los pedidos internos de su viaje
create or replace function public.chofer_pi_extra(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_pu pedidos_unidad%rowtype; v_viaje uuid;
begin
  select * into v_pu from pedidos_unidad where id = _chofer_pedido(p_token);
  if v_pu.id is null then return '[]'::jsonb; end if;
  v_viaje := coalesce((select viaje_id from pedidos_internos where id = v_pu.interno_id), (select viaje_id from ordenes_carga where id = v_pu.orden_id));
  return coalesce((
    select jsonb_agg(_pi_extra_json(pi.id, false))
    from pedidos_internos pi
    where pi.id = v_pu.interno_id or (v_viaje is not null and pi.viaje_id = v_viaje)
  ), '[]'::jsonb);
end $$;
revoke execute on function public.chofer_pi_extra(text) from public;
grant execute on function public.chofer_pi_extra(text) to anon, authenticated;

-- Guardar instrucciones y detalle
create or replace function public.pi_extra_guardar(p_id uuid, p_instrucciones text, p_detalle jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_quien text; v_det jsonb := '[]'::jsonb; r jsonb; v_prod text; v_bol numeric; v_kg numeric;
begin
  if _pi_extra_acceso(p_id) is distinct from 'editar' then raise exception 'No podés modificar este pedido.'; end if;
  select nombre into v_quien from profiles where id = auth.uid();
  if p_detalle is not null and jsonb_typeof(p_detalle) <> 'array' then raise exception 'Detalle inválido.'; end if;
  if jsonb_array_length(coalesce(p_detalle, '[]'::jsonb)) > 60 then raise exception 'Máximo 60 renglones en el detalle.'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_detalle, '[]'::jsonb)) loop
    v_prod := left(btrim(coalesce(r->>'producto', '')), 150);
    v_bol := case when coalesce(r->>'bolsas', '') ~ '^\d+(\.\d+)?$' then (r->>'bolsas')::numeric end;
    v_kg := case when coalesce(r->>'kg', '') ~ '^\d+(\.\d+)?$' then (r->>'kg')::numeric end;
    if v_prod = '' and coalesce(btrim(r->>'lote'), '') = '' and v_bol is null and v_kg is null and coalesce(btrim(r->>'nota'), '') = '' then continue; end if;
    if v_bol > 100000 or v_kg > 1000000 then raise exception 'Revisá las cantidades del detalle.'; end if;
    v_det := v_det || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'producto', nullif(v_prod, ''), 'producto_id', _uuid_o_null(r->>'producto_id'),
      'lote', nullif(left(btrim(coalesce(r->>'lote', '')), 80), ''),
      'bolsas', v_bol, 'kg', v_kg, 'nota', nullif(left(btrim(coalesce(r->>'nota', '')), 300), ''))));
  end loop;
  insert into pi_extra (pedido_id, instrucciones, detalle, editado_por, editado_at)
  values (p_id, nullif(left(btrim(coalesce(p_instrucciones, '')), 2000), ''), v_det, v_quien, now())
  on conflict (pedido_id) do update set instrucciones = excluded.instrucciones, detalle = excluded.detalle,
    editado_por = excluded.editado_por, editado_at = excluded.editado_at;
end $$;
revoke execute on function public.pi_extra_guardar(uuid, text, jsonb) from public, anon;
grant execute on function public.pi_extra_guardar(uuid, text, jsonb) to authenticated;

-- Registrar un adjunto ya subido (la ruta la arma el servidor: pi/<pedido>/...)
create or replace function public.pi_adjunto_registrar(p_id uuid, p_path text, p_nombre text, p_tipo text, p_tamano integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_quien text; v_new uuid;
begin
  if _pi_extra_acceso(p_id) is distinct from 'editar' then raise exception 'No podés modificar este pedido.'; end if;
  if p_path is null or position('pi/' || p_id::text || '/' in p_path) <> 1 then raise exception 'Archivo inválido.'; end if;
  if (select count(*) from pi_adjuntos where pedido_id = p_id) >= 20 then raise exception 'Máximo 20 adjuntos por pedido.'; end if;
  select nombre into v_quien from profiles where id = auth.uid();
  insert into pi_adjuntos (pedido_id, path, nombre, tipo, tamano, subido_por)
  values (p_id, p_path, left(coalesce(nullif(btrim(p_nombre), ''), 'archivo'), 150), left(p_tipo, 100), p_tamano, v_quien)
  returning id into v_new;
  return v_new;
end $$;
revoke execute on function public.pi_adjunto_registrar(uuid, text, text, text, integer) from public, anon;
grant execute on function public.pi_adjunto_registrar(uuid, text, text, text, integer) to authenticated;

-- Quitar un adjunto (devuelve la ruta para borrar el archivo)
create or replace function public.pi_adjunto_borrar(p_adj uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_a pi_adjuntos%rowtype;
begin
  select * into v_a from pi_adjuntos where id = p_adj;
  if v_a.id is null then raise exception 'No encuentro el adjunto.'; end if;
  if _pi_extra_acceso(v_a.pedido_id) is distinct from 'editar' then raise exception 'No podés modificar este pedido.'; end if;
  delete from pi_adjuntos where id = p_adj;
  return v_a.path;
end $$;
revoke execute on function public.pi_adjunto_borrar(uuid) from public, anon;
grant execute on function public.pi_adjunto_borrar(uuid) to authenticated;

-- Permiso de subir: 'editar' sobre el pedido (lo consulta el servidor antes de dar el link de subida)
create or replace function public.pi_extra_puede(p_id uuid)
returns text language sql stable security definer set search_path = public as $$ select _pi_extra_acceso(p_id) $$;
revoke execute on function public.pi_extra_puede(uuid) from public, anon;
grant execute on function public.pi_extra_puede(uuid) to authenticated;

-- Candado de la API: el solicitante y el portal del transporte pueden llamar a estas
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/pi_extra' in d) > 0 then return; end if;
  if position($q$'/rpc/crear_lugar'$q$ in d) = 0 or position($q$'/rpc/link_chofer'$q$ in d) = 0 then
    raise exception 'migration_119: _guardia_request no tiene el texto esperado (avisale a Claude)';
  end if;
  d := replace(d, $q$'/rpc/crear_lugar'$q$, $q$'/rpc/crear_lugar', '/rpc/pi_extra', '/rpc/pi_extra_puede', '/rpc/pi_extra_guardar', '/rpc/pi_adjunto_registrar', '/rpc/pi_adjunto_borrar'$q$);
  d := replace(d, $q$'/rpc/link_chofer'$q$, $q$'/rpc/link_chofer', '/rpc/pi_extra'$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
