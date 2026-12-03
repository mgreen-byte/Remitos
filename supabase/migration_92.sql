-- migration_92: link para el chofer (sin usuario).
-- * Lo generan el transporte (portal) o Logística/Admin; queda registrado quién y cuándo (también en el historial del pedido).
-- * El chofer ve fecha/horario, recorrido con ubicaciones y contactos, y la mercadería; marca Salí / Entregué y sube fotos del remito firmado.
-- * El link sirve hasta que el viaje se marca entregado (o se anula generando otro).
-- Idempotente: se puede volver a correr.

create table if not exists chofer_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  pedido_id uuid not null references pedidos_unidad (id) on delete cascade,
  creado_por uuid references profiles (id),
  creado_por_nombre text,
  created_at timestamptz not null default now(),
  anulado_at timestamptz,
  anulado_por_nombre text
);
create index if not exists chofer_links_pedido on chofer_links (pedido_id);
alter table chofer_links enable row level security; -- sin políticas: solo por las funciones

-- Pedido del link (vigente: no anulado y no entregado)
create or replace function public._chofer_pedido(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select l.pedido_id from chofer_links l join pedidos_unidad pu on pu.id = l.pedido_id
  where l.token = p_token and l.anulado_at is null and pu.entrega_at is null and length(coalesce(p_token, '')) >= 32
$$;

-- Generar (o traer el vigente) — transporte dueño del pedido, Logística o Admin
create or replace function public.link_chofer(p_pedido uuid, p_nuevo boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_unidad%rowtype; v_l chofer_links%rowtype; v_quien text;
begin
  v_user := _usuario_activo();
  select * into v_p from pedidos_unidad where id = p_pedido for update;
  if not found then raise exception 'El pedido no existe.'; end if;
  if not (v_user.rol in ('admin', 'logistica') or (v_user.rol = 'transportista' and v_p.transportista_id = any (_mis_transportistas()))) then
    raise exception 'No tenés permiso sobre este pedido.';
  end if;
  if v_p.entrega_at is not null then raise exception 'El viaje ya figura como entregado.'; end if;
  if v_p.estado <> 'aceptado' then raise exception 'El link para el chofer se genera cuando el pedido está aceptado.'; end if;
  v_quien := v_user.nombre || case when v_user.rol = 'transportista' then ' (transporte)' else '' end;
  select * into v_l from chofer_links where pedido_id = p_pedido and anulado_at is null order by created_at desc limit 1;
  if found and p_nuevo then
    update chofer_links set anulado_at = now(), anulado_por_nombre = v_quien where id = v_l.id;
    v_l := null;
  end if;
  if v_l.id is null then
    insert into chofer_links (token, pedido_id, creado_por, creado_por_nombre)
    values (replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), p_pedido, v_user.id, v_quien)
    returning * into v_l;
    update pedidos_unidad set historial = _pu_log(historial, case when p_nuevo then 'Link para el chofer: se anuló el anterior y se generó otro' else 'Link para el chofer generado' end, v_quien) where id = p_pedido;
  end if;
  return jsonb_build_object('token', v_l.token, 'creado_por_nombre', v_l.creado_por_nombre, 'created_at', v_l.created_at);
end $$;

-- Lo que ve el chofer (sin usuario)
create or replace function public.chofer_viaje(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_pu pedidos_unidad%rowtype; v_x jsonb; v_pl uuid[];
begin
  select l.pedido_id into v_id from chofer_links l where l.token = p_token and length(coalesce(p_token, '')) >= 32;
  if v_id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if not exists (select 1 from chofer_links where token = p_token and anulado_at is null) then return jsonb_build_object('estado', 'anulado'); end if;
  select * into v_pu from pedidos_unidad where id = v_id;
  if v_pu.entrega_at is not null then return jsonb_build_object('estado', 'entregado', 'entrega_at', v_pu.entrega_at); end if;
  if not _pu_vigente(v_pu) then return jsonb_build_object('estado', 'no_vigente'); end if;
  if v_pu.orden_id is not null then
    select jsonb_build_object(
      'tipo', 'orden',
      'pedido', jsonb_build_object('id', v_pu.id, 'estado', v_pu.estado, 'tipo_equipo', v_pu.tipo_equipo, 'salida_at', v_pu.salida_at, 'entrega_at', v_pu.entrega_at),
      'transporte', t.nombre,
      'orden', jsonb_build_object('id', o.id, 'numero', o.numero, 'modalidad', o.modalidad, 'estado', o.estado, 'fecha_carga', o.fecha_carga, 'hora_presentacion', to_char(o.hora_presentacion, 'HH24:MI'), 'paradas_extra', o.paradas_extra,
                                  'tipo_unidad', o.tipo_unidad, 'pallets_aprox', o.pallets_aprox, 'observaciones_deposito', o.observaciones_deposito,
                                  'planta_origen_id', o.planta_origen_id, 'planta_destino_id', o.planta_destino_id, 'chasis', o.chasis, 'acoplado', o.acoplado,
                                  'chofer', (select jsonb_build_object('nombre', c.nombre) from choferes c where c.id = o.chofer_id)),
      'lineas', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', l.id, 'planta_id', l.planta_id, 'planta_nombre', l.planta_nombre, 'cliente', l.cliente, 'domicilio', l.domicilio,
                    'localidad', l.localidad, 'provincia', l.provincia, 'entregar_en', l.entregar_en, 'gps', l.gps, 'contacto', l.contacto,
                    'telefono', l.telefono, 'producto_id', l.producto_id, 'producto_texto', l.producto_texto, 'presentacion', l.presentacion,
                    'lote_texto', l.lote_texto, 'cantidad', l.cantidad, 'kilos', l.kilos, 'saldo', l.saldo, 'posicion', l.posicion)
                    order by l.posicion nulls last, l.prioridad nulls last), '[]'::jsonb)
                 from v_ordenes_lineas_saldo l where l.orden_id = o.id))
      into v_x
    from ordenes_carga o join transportistas t on t.id = v_pu.transportista_id where o.id = v_pu.orden_id;
    select array_agg(distinct x) into v_pl from (
      select l.planta_id x from v_ordenes_lineas_saldo l where l.orden_id = v_pu.orden_id
      union select planta_origen_id from ordenes_carga where id = v_pu.orden_id
      union select planta_destino_id from ordenes_carga where id = v_pu.orden_id
      union select _uuid_o_null(e->>'planta_id') from ordenes_carga, jsonb_array_elements(coalesce(paradas_extra, '[]'::jsonb)) e where id = v_pu.orden_id) q where x is not null;
  else
    select jsonb_build_object(
      'tipo', 'interno',
      'pedido', jsonb_build_object('id', v_pu.id, 'estado', v_pu.estado, 'tipo_equipo', v_pu.tipo_equipo, 'salida_at', v_pu.salida_at, 'entrega_at', v_pu.entrega_at),
      'transporte', t.nombre,
      'interno', _pi_json(pi, false) - 'departamento' - 'clase' - 'subsidiaria' - 'cuenta' - 'categoria' - 'departamentos' - 'clases' - 'historial' - 'solicitante_email',
      'orden', jsonb_build_object('id', pi.id, 'numero', pi.numero, 'modalidad', 'interno', 'fecha_carga', pi.fecha_carga, 'tipo_unidad', coalesce(v_pu.tipo_equipo, pi.tipo_unidad),
                                  'observaciones_deposito', pi.comentarios, 'chasis', pi.chasis, 'acoplado', pi.acoplado,
                                  'chofer', (select jsonb_build_object('nombre', c.nombre) from choferes c where c.id = pi.chofer_id)),
      'lineas', '[]'::jsonb)
      into v_x
    from pedidos_internos pi join transportistas t on t.id = v_pu.transportista_id where pi.id = v_pu.interno_id;
    v_pl := '{}';
  end if;
  return v_x || jsonb_build_object(
    'estado', 'ok',
    'plantas', (select coalesce(jsonb_agg(to_jsonb(p) - 'correos_aviso' - 'nombre_sistema' - 'domicilio_fiscal' - 'prefijo'), '[]'::jsonb) from plantas p where p.id = any (v_pl)),
    'conformes', (select coalesce(jsonb_agg(jsonb_build_object('created_at', c.created_at, 'tipo', c.tipo, 'subido_por_nombre', c.subido_por_nombre) order by c.created_at), '[]'::jsonb)
                  from entrega_conformes c where c.pedido_id = v_pu.id));
end $$;

-- Salí / Entregué desde el link
create or replace function public.chofer_marcar(p_token text, p_paso text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid := _chofer_pedido(p_token); v_p pedidos_unidad%rowtype; v_quien text;
begin
  if v_id is null then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  select * into v_p from pedidos_unidad where id = v_id for update;
  if not _pu_vigente(v_p) then raise exception 'El viaje ya no está vigente. Consultá con el transporte.'; end if;
  if v_p.estado <> 'aceptado' then raise exception 'El viaje todavía no está confirmado. Consultá con el transporte.'; end if;
  select coalesce('CHOFER ' || c.nombre, 'CHOFER') || ' (link)' into v_quien
    from (select coalesce(o.chofer_id, pi.chofer_id) cid from pedidos_unidad pu left join ordenes_carga o on o.id = pu.orden_id left join pedidos_internos pi on pi.id = pu.interno_id where pu.id = v_id) q
    left join choferes c on c.id = q.cid;
  if p_paso = 'salida' then
    if v_p.salida_at is not null then return; end if;
    update pedidos_unidad set salida_at = now(), salida_por_nombre = v_quien, historial = _pu_log(historial, 'En ejecución (salió)', v_quien) where id = v_id;
  elsif p_paso = 'entrega' then
    update pedidos_unidad set salida_at = coalesce(salida_at, now()), salida_por_nombre = coalesce(salida_por_nombre, v_quien),
      entrega_at = now(), entrega_por_nombre = v_quien, historial = _pu_log(historial, 'Finalizado (entregado)', v_quien) where id = v_id;
  else
    raise exception 'Paso no válido.';
  end if;
  update pedidos_internos set updated_at = now() where id = v_p.interno_id;
end $$;

-- Foto del remito firmado desde el link: archivo e/<pedido>/c-<token>-<nombre>
create or replace function public._chofer_puede_subir(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select split_part(p_path, '/', 1) = 'e'
     and _chofer_pedido(split_part(split_part(p_path, '/', 3), '-', 2)) is not distinct from _uuid_o_null(split_part(p_path, '/', 2))
     and _uuid_o_null(split_part(p_path, '/', 2)) is not null
     and split_part(split_part(p_path, '/', 3), '-', 1) = 'c'
$$;

create or replace function public.chofer_registrar_conforme(p_token text, p_path text, p_nombre text, p_tipo text, p_tamano integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid := _chofer_pedido(p_token); v_quien text;
begin
  if v_id is null then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  if p_path not like 'e/' || v_id || '/c-' || p_token || '-%' then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  select coalesce('CHOFER ' || c.nombre, 'CHOFER') || ' (link)' into v_quien
    from (select coalesce(o.chofer_id, pi.chofer_id) cid from pedidos_unidad pu left join ordenes_carga o on o.id = pu.orden_id left join pedidos_internos pi on pi.id = pu.interno_id where pu.id = v_id) q
    left join choferes c on c.id = q.cid;
  insert into entrega_conformes (pedido_id, path, nombre, tipo, tamano, subido_por, subido_por_nombre)
  values (v_id, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, null, v_quien);
  update pedidos_unidad set historial = _pu_log(historial, 'Subió el remito conformado', v_quien) where id = v_id;
end $$;

revoke execute on function public._chofer_pedido(text), public._chofer_puede_subir(text) from public, anon, authenticated;
grant execute on function public._chofer_puede_subir(text), public._conf_subir(text) to anon, authenticated; -- las usa la regla de Storage (el chofer sube sin usuario)
revoke execute on function public.link_chofer(uuid, boolean) from public, anon;
grant execute on function public.link_chofer(uuid, boolean) to authenticated;
revoke execute on function public.chofer_viaje(text), public.chofer_marcar(text, text), public.chofer_registrar_conforme(text, text, text, text, integer) from public;
grant execute on function public.chofer_viaje(text), public.chofer_marcar(text, text), public.chofer_registrar_conforme(text, text, text, text, integer) to anon, authenticated;

-- Storage: el chofer (sin usuario) puede subir en e/<pedido>/c-<token>-...
do $do$
declare d text;
begin
  d := pg_get_functiondef('public._conf_subir(text)'::regprocedure);
  if position('_chofer_puede_subir' in d) = 0 then
    if position($q$when 'e' then _puede_subir_entrega(_uuid_o_null(split_part(p_path, '/', 2)))$q$ in d) = 0 then raise exception '_conf_subir no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, $q$when 'e' then _puede_subir_entrega(_uuid_o_null(split_part(p_path, '/', 2)))$q$,
                    $q$when 'e' then _puede_subir_entrega(_uuid_o_null(split_part(p_path, '/', 2))) or _chofer_puede_subir(p_path)$q$);
    execute d;
  end if;
  -- El portal del transporte puede pedir el link
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('link_chofer' in d) = 0 then
    if position($q$'/rpc/mis_conformes_entrega'$q$ in d) = 0 then raise exception '_guardia_request no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, $q$'/rpc/mis_conformes_entrega'$q$, $q$'/rpc/mis_conformes_entrega', '/rpc/link_chofer'$q$);
    execute d;
  end if;
end $do$;

notify pgrst, 'reload schema';
