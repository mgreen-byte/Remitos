-- migration_93: seguimiento parada por parada del viaje.
-- * En cada parada del recorrido (cargas, paradas extra y descargas): "Llegué" y "Terminé" (cargué / descargué), con hora
--   y, si el celular lo permite, la ubicación.
-- * Marcan el chofer (link) y el transporte (portal). Logística y Admin lo ven en Pedidos de unidad.
-- * Al terminar la primera carga el viaje pasa a "En ejecución"; al terminar todas las descargas, a "Finalizado".
-- * La foto del remito firmado se asocia a la descarga.
-- Idempotente: se puede volver a correr.

create table if not exists viaje_marcas (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedidos_unidad (id) on delete cascade,
  parada text not null,             -- clave de la parada en el recorrido (d:<planta>, x:<n>, p:<n>, i:<n>)
  parada_nombre text,
  tipo text not null check (tipo in ('carga', 'descarga')),
  evento text not null check (evento in ('llegada', 'fin')),
  at timestamptz not null default now(),
  por_nombre text,
  lat double precision,
  lng double precision,
  precision_m integer,
  unique (pedido_id, parada, evento)
);
alter table viaje_marcas enable row level security;
drop policy if exists "viaje_marcas: lectura" on viaje_marcas;
create policy "viaje_marcas: lectura" on viaje_marcas for select using (is_admin() or es_logistica() or _pedido_mio(pedido_id));

alter table entrega_conformes add column if not exists parada text;
alter table entrega_conformes add column if not exists parada_nombre text;

-- Marca de una parada (interna). p_descargas = cuántas descargas tiene el recorrido (para finalizar el viaje).
create or replace function public._marcar_parada(p_pedido uuid, p_quien text, p_parada text, p_nombre text, p_tipo text, p_evento text,
                                                 p_descargas integer, p_lat double precision, p_lng double precision, p_precision integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p pedidos_unidad%rowtype; v_n int; v_txt text; v_fin boolean := false;
begin
  select * into v_p from pedidos_unidad where id = p_pedido for update;
  if not found then raise exception 'El pedido no existe.'; end if;
  if v_p.estado <> 'aceptado' or not _pu_vigente(v_p) then raise exception 'El viaje no está vigente.'; end if;
  if v_p.entrega_at is not null then raise exception 'El viaje ya figura como entregado.'; end if;
  if coalesce(p_parada, '') = '' or p_tipo not in ('carga', 'descarga') then raise exception 'Parada inválida.'; end if;
  if p_evento = 'deshacer' then
    delete from viaje_marcas where pedido_id = p_pedido and parada = p_parada;
    update pedidos_unidad set historial = _pu_log(historial, 'Deshizo la marca en ' || coalesce(p_nombre, p_parada), p_quien) where id = p_pedido;
    return jsonb_build_object('ok', true);
  end if;
  if p_evento not in ('llegada', 'fin') then raise exception 'Marca inválida.'; end if;
  insert into viaje_marcas (pedido_id, parada, parada_nombre, tipo, evento, por_nombre, lat, lng, precision_m)
  values (p_pedido, p_parada, left(p_nombre, 200), p_tipo, p_evento, p_quien, p_lat, p_lng, p_precision)
  on conflict (pedido_id, parada, evento) do nothing;
  if not found then return jsonb_build_object('ok', true, 'ya', true); end if;
  v_txt := case when p_evento = 'llegada' then 'Llegó a ' when p_tipo = 'carga' then 'Cargó en ' else 'Descargó en ' end || coalesce(p_nombre, p_parada);
  update pedidos_unidad set historial = _pu_log(historial, v_txt, p_quien) where id = p_pedido;
  -- Terminó una carga (o ya está en una descarga): el viaje queda en ejecución
  if ((p_tipo = 'carga' and p_evento = 'fin') or p_tipo = 'descarga') and v_p.salida_at is null then
    update pedidos_unidad set salida_at = now(), salida_por_nombre = p_quien, historial = _pu_log(historial, 'En ejecución (salió)', p_quien) where id = p_pedido;
  end if;
  -- Terminó todas las descargas: finalizado
  if p_tipo = 'descarga' and p_evento = 'fin' and coalesce(p_descargas, 0) > 0 then
    select count(*) into v_n from viaje_marcas where pedido_id = p_pedido and tipo = 'descarga' and evento = 'fin';
    if v_n >= p_descargas then
      update pedidos_unidad set salida_at = coalesce(salida_at, now()), salida_por_nombre = coalesce(salida_por_nombre, p_quien),
             entrega_at = now(), entrega_por_nombre = p_quien, historial = _pu_log(historial, 'Finalizado (entregado)', p_quien) where id = p_pedido;
      update pedidos_internos set updated_at = now() where id = v_p.interno_id;
      v_fin := true;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'finalizado', v_fin);
end $$;
revoke execute on function public._marcar_parada(uuid, text, text, text, text, text, integer, double precision, double precision, integer) from public, anon, authenticated;

-- Nombre del chofer del pedido, para "por"
create or replace function public._chofer_quien(p_pedido uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce('CHOFER ' || c.nombre, 'CHOFER') || ' (link)'
  from (select coalesce(o.chofer_id, pi.chofer_id) cid from pedidos_unidad pu left join ordenes_carga o on o.id = pu.orden_id left join pedidos_internos pi on pi.id = pu.interno_id where pu.id = p_pedido) q
  left join choferes c on c.id = q.cid
$$;
revoke execute on function public._chofer_quien(uuid) from public, anon, authenticated;

-- Desde el link del chofer
create or replace function public.chofer_marcar_parada(p_token text, p_parada text, p_nombre text, p_tipo text, p_evento text, p_descargas integer,
                                                       p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid := _chofer_pedido(p_token);
begin
  if v_id is null then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  return _marcar_parada(v_id, _chofer_quien(v_id), p_parada, p_nombre, p_tipo, p_evento, p_descargas, p_lat, p_lng, p_precision);
end $$;
revoke execute on function public.chofer_marcar_parada(text, text, text, text, text, integer, double precision, double precision, integer) from public;
grant execute on function public.chofer_marcar_parada(text, text, text, text, text, integer, double precision, double precision, integer) to anon, authenticated;

-- Desde el portal del transporte (y Logística/Admin)
create or replace function public.marcar_parada(p_pedido uuid, p_parada text, p_nombre text, p_tipo text, p_evento text, p_descargas integer,
                                                p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if not (v_user.rol in ('admin', 'logistica') or (v_user.rol = 'transportista' and _pedido_mio(p_pedido))) then raise exception 'No tenés permiso sobre este viaje.'; end if;
  return _marcar_parada(p_pedido, v_user.nombre, p_parada, p_nombre, p_tipo, p_evento, p_descargas, p_lat, p_lng, p_precision);
end $$;
revoke execute on function public.marcar_parada(uuid, text, text, text, text, integer, double precision, double precision, integer) from public, anon;
grant execute on function public.marcar_parada(uuid, text, text, text, text, integer, double precision, double precision, integer) to authenticated;

-- Marcas y fotos por parada de varios viajes (portal: el transporte no lee tablas directo)
create or replace function public.marcas_viajes(p_pedidos uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'marcas', coalesce((select jsonb_agg(to_jsonb(m) order by m.at) from viaje_marcas m
                        where m.pedido_id = any (p_pedidos) and (is_admin() or es_logistica() or _pedido_mio(m.pedido_id))), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object('pedido_id', c.pedido_id, 'parada', c.parada, 'created_at', c.created_at)) from entrega_conformes c
                        where c.pedido_id = any (p_pedidos) and c.parada is not null and (is_admin() or es_logistica() or _pedido_mio(c.pedido_id))), '[]'::jsonb))
$$;
revoke execute on function public.marcas_viajes(uuid[]) from public, anon;
grant execute on function public.marcas_viajes(uuid[]) to authenticated;

-- El link del chofer devuelve sus marcas y las fotos por parada
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.chofer_viaje(text)'::regprocedure);
  if position('viaje_marcas' in d) = 0 then
    if position($q$'conformes', (select coalesce(jsonb_agg(jsonb_build_object('created_at', c.created_at, 'tipo', c.tipo, 'subido_por_nombre', c.subido_por_nombre)$q$ in d) = 0 then
      raise exception 'chofer_viaje no tiene el texto esperado: avisale a Claude';
    end if;
    d := replace(d, $q$'conformes', (select coalesce(jsonb_agg(jsonb_build_object('created_at', c.created_at, 'tipo', c.tipo, 'subido_por_nombre', c.subido_por_nombre)$q$,
                    $q$'marcas', (select coalesce(jsonb_agg(to_jsonb(m) - 'lat' - 'lng' - 'precision_m' order by m.at), '[]'::jsonb) from viaje_marcas m where m.pedido_id = v_pu.id),
    'conformes', (select coalesce(jsonb_agg(jsonb_build_object('created_at', c.created_at, 'tipo', c.tipo, 'subido_por_nombre', c.subido_por_nombre, 'parada', c.parada)$q$);
    execute d;
  end if;
  -- El portal del transporte puede marcar y leer las marcas
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('marcar_parada' in d) = 0 then
    if position($q$'/rpc/link_chofer'$q$ in d) = 0 then raise exception '_guardia_request no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, $q$'/rpc/link_chofer'$q$, $q$'/rpc/link_chofer', '/rpc/marcar_parada', '/rpc/marcas_viajes'$q$);
    execute d;
  end if;
end $do$;

-- Foto del remito asociada a la descarga (chofer y portal)
drop function if exists public.chofer_registrar_conforme(text, text, text, text, integer);
create or replace function public.chofer_registrar_conforme(p_token text, p_path text, p_nombre text, p_tipo text, p_tamano integer, p_parada text default null, p_parada_nombre text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid := _chofer_pedido(p_token); v_quien text;
begin
  if v_id is null then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  if p_path not like 'e/' || v_id || '/c-' || p_token || '-%' then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  v_quien := _chofer_quien(v_id);
  insert into entrega_conformes (pedido_id, path, nombre, tipo, tamano, subido_por, subido_por_nombre, parada, parada_nombre)
  values (v_id, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, null, v_quien, nullif(p_parada, ''), left(p_parada_nombre, 200));
  update pedidos_unidad set historial = _pu_log(historial, 'Subió el remito conformado' || coalesce(' (' || nullif(p_parada_nombre, '') || ')', ''), v_quien) where id = v_id;
end $$;
revoke execute on function public.chofer_registrar_conforme(text, text, text, text, integer, text, text) from public;
grant execute on function public.chofer_registrar_conforme(text, text, text, text, integer, text, text) to anon, authenticated;

drop function if exists public.registrar_conforme_entrega(uuid, text, text, text, integer);
create or replace function public.registrar_conforme_entrega(p_pedido uuid, p_path text, p_nombre text, p_tipo text, p_tamano integer, p_parada text default null, p_parada_nombre text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_id uuid;
begin
  v_user := _usuario_activo();
  if not (_puede_subir_entrega(p_pedido) or (p_parada is not null and _pedido_mio(p_pedido) and exists (select 1 from pedidos_unidad where id = p_pedido and entrega_at is null))) then
    raise exception 'No podés subir el remito de este viaje: tiene que haber salido y no haber pasado más de 7 días de la entrega.';
  end if;
  if split_part(p_path, '/', 1) <> 'e' or _uuid_o_null(split_part(p_path, '/', 2)) is distinct from p_pedido then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  insert into entrega_conformes (pedido_id, path, nombre, tipo, tamano, subido_por, subido_por_nombre, parada, parada_nombre)
  values (p_pedido, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, v_user.id, v_user.nombre, nullif(p_parada, ''), left(p_parada_nombre, 200))
  returning id into v_id;
  update pedidos_unidad set historial = _pu_log(historial, 'Subió el remito conformado' || coalesce(' (' || nullif(p_parada_nombre, '') || ')', ''), v_user.nombre) where id = p_pedido;
  return v_id;
end $$;
revoke execute on function public.registrar_conforme_entrega(uuid, text, text, text, integer, text, text) from public, anon;
grant execute on function public.registrar_conforme_entrega(uuid, text, text, text, integer, text, text) to authenticated;

notify pgrst, 'reload schema';
