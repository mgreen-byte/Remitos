-- migration_86: Remito conformado por el cliente (comprobante de entrega) que sube el transporte desde el portal
-- No es obligatorio. Se le recuerda al marcar "Entregué". Puede subirlo hasta 7 días después de entregado.
-- Lo ven Logística y Admin (y el transporte, lo suyo). Archivos en Storage, carpeta privada "conformes", ruta e/<pedido_id>/<archivo>.

create table if not exists public.entrega_conformes (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos_unidad(id) on delete cascade,
  path text not null unique,
  nombre text,
  tipo text,
  tamano integer,
  subido_por uuid references public.profiles(id),
  subido_por_nombre text,
  created_at timestamptz not null default now()
);
create index if not exists entrega_conformes_pedido_idx on public.entrega_conformes(pedido_id);
alter table public.entrega_conformes enable row level security;

-- ¿El pedido es de uno de mis transportes?
create or replace function public._pedido_mio(p_pedido uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos_unidad pu where pu.id = p_pedido and pu.transportista_id = any(_mis_transportistas()))
$$;
grant execute on function public._pedido_mio(uuid) to authenticated;

drop policy if exists entrega_conformes_ver on public.entrega_conformes;
create policy entrega_conformes_ver on public.entrega_conformes for select to authenticated
  using (is_admin() or es_logistica() or _pedido_mio(pedido_id));

-- Puede subir: el transporte del pedido (viaje entregado hace 7 días o menos, o en viaje) y Logística/Admin
create or replace function public._puede_subir_entrega(p_pedido uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pedidos_unidad pu
    where pu.id = p_pedido
      and (is_admin() or es_logistica()
           or (_pedido_mio(pu.id) and pu.salida_at is not null and (pu.entrega_at is null or pu.entrega_at >= now() - interval '7 days')))
  )
$$;
grant execute on function public._puede_subir_entrega(uuid) to authenticated;

-- Storage: ver / subir / borrar en e/<pedido_id>/...
create or replace function public._conf_ver(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select case split_part(p_path, '/', 1)
    when 'o' then puede_ver_todo() or _uuid_o_null(split_part(p_path, '/', 3)) = mi_planta()
    when 'e' then is_admin() or es_logistica() or _pedido_mio(_uuid_o_null(split_part(p_path, '/', 2)))
    else _puede_ver_conforme_remito(_remito_de_path(p_path)) end
$$;
create or replace function public._conf_subir(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select case split_part(p_path, '/', 1)
    when 'o' then _puede_subir_conforme_orden(_uuid_o_null(split_part(p_path, '/', 2)), _uuid_o_null(split_part(p_path, '/', 3)))
    when 'e' then _puede_subir_entrega(_uuid_o_null(split_part(p_path, '/', 2)))
    else _puede_subir_conforme(_remito_de_path(p_path)) end
$$;

create or replace function public._puede_borrar_conforme(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from (
      select subido_por, created_at from remito_conformes where path = p_path
      union all
      select subido_por, created_at from orden_conformes where path = p_path
      union all
      select subido_por, created_at from entrega_conformes where path = p_path
    ) c, profiles u
    where u.id = auth.uid() and u.activo
      and (u.rol = 'admin'
           or (u.rol <> 'consulta' and c.subido_por = u.id and (c.created_at at time zone 'America/Argentina/Buenos_Aires')::date = _hoy_ar()))
  )
$$;

create or replace function public.registrar_conforme_entrega(p_pedido uuid, p_path text, p_nombre text, p_tipo text, p_tamano integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_id uuid;
begin
  v_user := _usuario_activo();
  if not _puede_subir_entrega(p_pedido) then raise exception 'No podés subir el remito de este viaje: tiene que haber salido y no haber pasado más de 7 días de la entrega.'; end if;
  if split_part(p_path, '/', 1) <> 'e' or _uuid_o_null(split_part(p_path, '/', 2)) is distinct from p_pedido then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  insert into entrega_conformes (pedido_id, path, nombre, tipo, tamano, subido_por, subido_por_nombre)
  values (p_pedido, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, v_user.id, v_user.nombre)
  returning id into v_id;
  update pedidos_unidad set historial = _pu_log(historial, 'Subió el remito conformado', v_user.nombre) where id = p_pedido;
  return v_id;
end $$;

create or replace function public.borrar_conforme_entrega(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_c entrega_conformes%rowtype;
begin
  perform _usuario_activo();
  select * into v_c from entrega_conformes where id = p_id;
  if not found then raise exception 'No existe.'; end if;
  if not _puede_borrar_conforme(v_c.path) then raise exception 'Solo el administrador o quien lo subió (el mismo día) lo puede borrar.'; end if;
  delete from entrega_conformes where id = p_id;
end $$;

-- Para el portal: los remitos conformados de mis pedidos (en viaje o entregados hace 7 días o menos)
create or replace function public.mis_conformes_entrega()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'pedido_id', c.pedido_id, 'path', c.path, 'nombre', c.nombre, 'tipo', c.tipo,
                                               'created_at', c.created_at, 'subido_por', c.subido_por_nombre) order by c.created_at), '[]'::jsonb)
  from entrega_conformes c join pedidos_unidad pu on pu.id = c.pedido_id
  where pu.transportista_id = any(_mis_transportistas()) and (pu.entrega_at is null or pu.entrega_at >= now() - interval '8 days')
$$;

revoke execute on function public.registrar_conforme_entrega(uuid, text, text, text, integer), public.borrar_conforme_entrega(uuid), public.mis_conformes_entrega() from public, anon;
grant execute on function public.registrar_conforme_entrega(uuid, text, text, text, integer), public.borrar_conforme_entrega(uuid), public.mis_conformes_entrega() to authenticated;

-- Candado de la API: el transporte puede llamar a estas tres
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('registrar_conforme_entrega' in v_def) = 0 then
    if position('''/rpc/marcar_viaje''' in v_def) = 0 then raise exception '_guardia_request no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, '''/rpc/marcar_viaje''', '''/rpc/marcar_viaje'', ''/rpc/registrar_conforme_entrega'', ''/rpc/borrar_conforme_entrega'', ''/rpc/mis_conformes_entrega''');
    execute v_def;
  end if;
end $$;

-- Movimientos: el pedido trae su id (para mostrar el remito conformado)
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public._movimientos_todo(date, date)'::regprocedure);
  if position('jsonb_build_object(''id'', pu.id, ''estado'', pu.estado' in v_def) = 0 then
    if position('jsonb_build_object(''estado'', pu.estado, ''unidad_at''' in v_def) = 0 then raise exception '_movimientos_todo no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, 'jsonb_build_object(''estado'', pu.estado, ''unidad_at''', 'jsonb_build_object(''id'', pu.id, ''estado'', pu.estado, ''unidad_at''');
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';
