-- migration_111: Viaje compartido (etapa 2)
-- * Un solo link del chofer (y de seguimiento) por viaje: cualquier link de un pedido del viaje muestra el recorrido
--   completo, mezclado en orden de ruta. Las cargas en el mismo depósito se juntan en una sola parada.
-- * Logística / Admin ordenan las paradas del viaje (↑↓) y se guardan los km del recorrido completo.
-- * Movimientos: el viaje se reparte según los kg de cada pedido (remitidos; si todavía no hay remito, los pedidos).
--   La tarifa se calcula una sola vez para el viaje (km del recorrido completo, aforo con los kg de todo el camión)
--   y a cada pedido le toca su parte. El N° (parte del viaje) sigue siendo editable en Movimientos.
-- Requiere migration_110. Idempotente.

alter table viajes_compartidos add column if not exists paradas_orden jsonb;
alter table viajes_compartidos add column if not exists km numeric;
alter table viajes_compartidos add column if not exists orden_por_nombre text;
alter table viajes_compartidos add column if not exists orden_at timestamptz;

-- Viaje de un pedido de unidad y pedidos de unidad de un viaje
create or replace function public._viaje_de_pu(p_pu uuid) returns uuid language sql stable security definer set search_path = public as $$
  select case when pu.orden_id is not null then _viaje_de('o', pu.orden_id) else _viaje_de('i', pu.interno_id) end from pedidos_unidad pu where pu.id = p_pu
$$;
create or replace function public._viaje_pus(p_viaje uuid) returns setof pedidos_unidad language sql stable security definer set search_path = public as $$
  select pu.* from _viaje_miembros(p_viaje) m
  join pedidos_unidad pu on (m.k = 'o' and pu.orden_id = m.id) or (m.k = 'i' and pu.interno_id = m.id)
  where pu.estado <> 'rechazado'
$$;
-- El pedido y sus hermanos de viaje (o solo él)
create or replace function public._viaje_hermanos(p_pu uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  select p_pu
  union
  select x.id from _viaje_pus(_viaje_de_pu(p_pu)) x where _viaje_de_pu(p_pu) is not null
$$;

-- ── Reparto por kg ─────────────────────────────────────────────────────────
-- Kg de un pedido: remitidos (remitos no anulados); si no hay, los pedidos
create or replace function public._viaje_kg_miembro(p_k text, p_id uuid) returns numeric language sql stable security definer set search_path = public as $$
  select case when p_k = 'o' then
    coalesce(nullif((select sum(r.total_kgs) from remitos r where r.orden_id = p_id and r.anulado_at is null and r.estado <> 'anulado'), 0),
             (select sum(l.kilos) from ordenes_carga_lineas l where l.orden_id = p_id), 0)
  else
    coalesce(nullif((select sum(r.total_kgs) from remitos r where r.pedido_interno_id = p_id and r.anulado_at is null and r.estado <> 'anulado'), 0),
             (select kg from pedidos_internos where id = p_id), 0)
  end
$$;
create or replace function public._viaje_kg_total(p_viaje uuid) returns numeric language sql stable security definer set search_path = public as $$
  select sum(_viaje_kg_miembro(m.k, m.id)) from _viaje_miembros(p_viaje) m
$$;
-- Parte del viaje (0..1): kg del pedido / kg del viaje (si no hay kg, partes iguales)
create or replace function public._viaje_fraccion(p_k text, p_id text) returns numeric language sql stable security definer set search_path = public as $$
  select case when v is null then null
              when coalesce(_viaje_kg_total(v), 0) > 0 then round(_viaje_kg_miembro(p_k, _uuid_o_null(p_id)) / _viaje_kg_total(v), 4)
              else round(1.0 / nullif((select count(*) from _viaje_miembros(v)), 0), 4) end
  from (select _viaje_de(p_k, _uuid_o_null(p_id)) v) x
$$;
-- Km del viaje: los del recorrido completo; si no se calcularon, los del pedido más largo
create or replace function public._viaje_km(p_k text, p_id text) returns numeric language sql stable security definer set search_path = public as $$
  select case when v is null then null else coalesce((select km from viajes_compartidos where id = v),
    (select max(km) from (select km from ordenes_carga where viaje_id = v union all select km from pedidos_internos where viaje_id = v) z)) end
  from (select _viaje_de(p_k, _uuid_o_null(p_id)) v) x
$$;
-- Kg de todo el camión (para el aforo de la tarifa del viaje)
create or replace function public._viaje_kg_de(p_k text, p_id text) returns numeric language sql stable security definer set search_path = public as $$
  select case when v is null then null else nullif(_viaje_kg_total(v), 0) end from (select _viaje_de(p_k, _uuid_o_null(p_id)) v) x
$$;
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._mov_tarifa(uuid,date,numeric,numeric,boolean,text,text)'::regprocedure);
  if position('_viaje_kg_de' in d) > 0 then return; end if;
  n := replace(d, 'coalesce(p_kg_env, 0) / 1000)', 'coalesce(_viaje_kg_de(p_k, p_id), p_kg_env, 0) / 1000)');
  if n = d then raise exception 'migration_111: _mov_tarifa no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;
-- Datos del viaje en Movimientos (kg del pedido y del viaje, para mostrar el reparto)
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._mov_extra(jsonb)'::regprocedure);
  if position('viaje_kg' in d) > 0 then return; end if;
  n := replace(d, $a$'viaje_id', _viaje_de(k, _uuid_o_null(v_id)),$a$,
    $a$'viaje_id', _viaje_de(k, _uuid_o_null(v_id)), 'viaje_kg', case when _viaje_de(k, _uuid_o_null(v_id)) is not null then _viaje_kg_miembro(k, _uuid_o_null(v_id)) end, 'viaje_kg_total', _viaje_kg_de(k, v_id),$a$);
  if n = d then raise exception 'migration_111: _mov_extra no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

-- ── Datos de un pedido para el chofer (copia de chofer_viaje, por pedido) ──
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.chofer_viaje(text)'::regprocedure);
  if position('_pedido_datos' in d) > 0 then
    -- ya se corrió: chofer_viaje es el envoltorio nuevo
    if to_regprocedure('public._pedido_datos(uuid)') is null then raise exception 'migration_111: falta _pedido_datos (avisale a Claude)'; end if;
    return;
  end if;
  n := replace(d, 'FUNCTION public.chofer_viaje(p_token text)', 'FUNCTION public._pedido_datos(p_pu uuid)');
  n := replace(n, $a$  select l.pedido_id into v_id from chofer_links l where l.token = p_token and length(coalesce(p_token, '')) >= 32;
  if v_id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if not exists (select 1 from chofer_links where token = p_token and anulado_at is null) then return jsonb_build_object('estado', 'anulado'); end if;
  select * into v_pu from pedidos_unidad where id = v_id;
  if v_pu.entrega_at is not null then return jsonb_build_object('estado', 'entregado', 'entrega_at', v_pu.entrega_at); end if;
$a$, $a$  v_id := p_pu;
  select * into v_pu from pedidos_unidad where id = v_id;
  if not found then return jsonb_build_object('estado', 'invalido'); end if;
$a$);
  if position('v_id := p_pu;' in n) = 0 then raise exception 'migration_111: chofer_viaje no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;
revoke execute on function public._pedido_datos(uuid) from public, anon, authenticated;

-- Viaje completo: orden de paradas, km y los datos de cada pedido
create or replace function public._viaje_json(p_viaje uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'viaje', (select jsonb_build_object('id', v.id, 'paradas_orden', v.paradas_orden, 'km', v.km, 'orden_por_nombre', v.orden_por_nombre, 'orden_at', v.orden_at) from viajes_compartidos v where v.id = p_viaje),
    'miembros', coalesce((select jsonb_agg(_pedido_datos(pu.id) || jsonb_build_object('k', case when pu.orden_id is not null then 'o' else 'i' end, 'mid', coalesce(pu.orden_id, pu.interno_id))
                           order by coalesce((select numero from ordenes_carga where id = pu.orden_id), (select numero from pedidos_internos where id = pu.interno_id)))
                          from _viaje_pus(p_viaje) pu), '[]'::jsonb),
    'sin_pedido', (select count(*) from _viaje_miembros(p_viaje) m
                   where not exists (select 1 from _viaje_pus(p_viaje) pu where (m.k = 'o' and pu.orden_id = m.id) or (m.k = 'i' and pu.interno_id = m.id))))
$$;
revoke execute on function public._viaje_json(uuid) from public, anon, authenticated;

-- Link del chofer: si el pedido está en un viaje compartido, muestra el viaje entero
create or replace function public.chofer_viaje(p_token text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_pu pedidos_unidad%rowtype; v_viaje uuid; v_x jsonb;
begin
  select l.pedido_id into v_id from chofer_links l where l.token = p_token and length(coalesce(p_token, '')) >= 32;
  if v_id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if not exists (select 1 from chofer_links where token = p_token and anulado_at is null) then return jsonb_build_object('estado', 'anulado'); end if;
  select * into v_pu from pedidos_unidad where id = v_id;
  v_viaje := _viaje_de_pu(v_id);
  if v_viaje is not null and (select count(*) from _viaje_pus(v_viaje)) > 1 then
    if not exists (select 1 from _viaje_pus(v_viaje) where entrega_at is null) then
      return jsonb_build_object('estado', 'entregado', 'entrega_at', (select max(entrega_at) from _viaje_pus(v_viaje)));
    end if;
    v_x := _viaje_json(v_viaje);
    return v_x || jsonb_build_object('estado', 'ok', 'tipo', 'viaje', 'transporte', (select nombre from transportistas where id = v_pu.transportista_id));
  end if;
  if v_pu.entrega_at is not null then return jsonb_build_object('estado', 'entregado', 'entrega_at', v_pu.entrega_at); end if;
  return _pedido_datos(v_id);
end $$;

-- Pedido del viaje que el link puede tocar (el del link o un hermano del viaje), si no se entregó
create or replace function public._chofer_miembro(p_token text, p_pedido uuid) returns uuid language sql stable security definer set search_path = public as $$
  select pu.id from chofer_links l
  join pedidos_unidad pu on pu.id = p_pedido
  where l.token = p_token and l.anulado_at is null and length(coalesce(p_token, '')) >= 32 and pu.entrega_at is null
    and (pu.id = l.pedido_id or (_viaje_de_pu(pu.id) is not null and _viaje_de_pu(pu.id) = _viaje_de_pu(l.pedido_id)))
$$;
revoke execute on function public._chofer_miembro(text, uuid) from public, authenticated;
grant execute on function public._chofer_miembro(text, uuid) to anon;
-- Subir fotos: también a los pedidos hermanos del viaje
create or replace function public._chofer_puede_subir(p_path text) returns boolean language sql stable security definer set search_path = public as $$
  select split_part(p_path, '/', 1) = 'e'
     and _uuid_o_null(split_part(p_path, '/', 2)) is not null
     and split_part(split_part(p_path, '/', 3), '-', 1) = 'c'
     and _chofer_miembro(split_part(split_part(p_path, '/', 3), '-', 2), _uuid_o_null(split_part(p_path, '/', 2))) is not null
$$;

-- Marcar una parada del viaje (una parada puede ser de varios pedidos: p. ej. la carga en el mismo depósito)
-- p_items: [{"pedido": uuid, "parada": "d:…", "nombre": "…", "tipo": "carga"|"descarga", "descargas": n}]
create or replace function public.chofer_marcar_viaje(p_token text, p_items jsonb, p_evento text, p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; v_id uuid; r jsonb; v_fin int := 0; v_n int := 0; v_base uuid;
begin
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Parada inválida.'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_id := _chofer_miembro(p_token, _uuid_o_null(it->>'pedido'));
    if v_id is null then continue; end if;
    r := _marcar_parada(v_id, _chofer_quien(v_id), it->>'parada', it->>'nombre', it->>'tipo', p_evento, nullif(it->>'descargas', '')::int, p_lat, p_lng, p_precision);
    v_n := v_n + 1;
    if coalesce((r->>'finalizado')::boolean, false) then v_fin := v_fin + 1; end if;
  end loop;
  if v_n = 0 then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  select pedido_id into v_base from chofer_links where token = p_token;
  return jsonb_build_object('ok', true, 'finalizados', v_fin,
    'todo', not exists (select 1 from _viaje_hermanos(v_base) h join pedidos_unidad pu on pu.id = h where pu.entrega_at is null));
end $$;

create or replace function public.chofer_registrar_conforme_viaje(p_token text, p_pedido uuid, p_path text, p_nombre text, p_tipo text, p_tamano integer, p_parada text default null, p_parada_nombre text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid := _chofer_miembro(p_token, p_pedido); v_quien text;
begin
  if v_id is null then raise exception 'El link no es válido o el viaje ya se entregó.'; end if;
  if p_path not like 'e/' || v_id || '/c-' || p_token || '-%' then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  v_quien := _chofer_quien(v_id);
  insert into entrega_conformes (pedido_id, path, nombre, tipo, tamano, subido_por, subido_por_nombre, parada, parada_nombre)
  values (v_id, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, null, v_quien, nullif(p_parada, ''), left(p_parada_nombre, 200));
  update pedidos_unidad set historial = _pu_log(historial, 'Subió el remito conformado' || coalesce(' (' || nullif(p_parada_nombre, '') || ')', ''), v_quien) where id = v_id;
end $$;

-- Respaldo: marcar entregado todo el viaje
create or replace function public.chofer_entregar_viaje(p_token text) returns void language plpgsql security definer set search_path = public as $$
declare v_base uuid; h uuid; v_id uuid; v_quien text; v_n int := 0;
begin
  select pedido_id into v_base from chofer_links where token = p_token and anulado_at is null and length(coalesce(p_token, '')) >= 32;
  if v_base is null then raise exception 'El link no es válido.'; end if;
  for h in select * from _viaje_hermanos(v_base) loop
    v_id := _chofer_miembro(p_token, h);
    if v_id is null then continue; end if;
    v_quien := _chofer_quien(v_id);
    update pedidos_unidad set salida_at = coalesce(salida_at, now()), salida_por_nombre = coalesce(salida_por_nombre, v_quien),
      entrega_at = now(), entrega_por_nombre = v_quien, historial = _pu_log(historial, 'Finalizado (entregado)', v_quien)
     where id = v_id and estado = 'aceptado';
    update pedidos_internos set updated_at = now() where id = (select interno_id from pedidos_unidad where id = v_id);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'El viaje ya figura como entregado.'; end if;
end $$;

revoke execute on function public.chofer_marcar_viaje(text, jsonb, text, double precision, double precision, integer), public.chofer_registrar_conforme_viaje(text, uuid, text, text, text, integer, text, text), public.chofer_entregar_viaje(text) from public;
grant execute on function public.chofer_marcar_viaje(text, jsonb, text, double precision, double precision, integer), public.chofer_registrar_conforme_viaje(text, uuid, text, text, text, integer, text, text), public.chofer_entregar_viaje(text) to anon, authenticated;

-- Un solo link del chofer y de seguimiento por viaje: se reusa el vigente de cualquier pedido del viaje
do $$
declare f text; d text; n text;
begin
  foreach f in array array['link_chofer', 'link_seguimiento'] loop
    d := pg_get_functiondef(('public.' || f || '(uuid,boolean)')::regprocedure);
    if position('_viaje_hermanos' in d) > 0 then continue; end if;
    n := replace(d, 'where pedido_id = p_pedido and anulado_at is null order by created_at desc limit 1;',
                    'where pedido_id in (select _viaje_hermanos(p_pedido)) and anulado_at is null order by created_at desc limit 1;');
    n := regexp_replace(n, 'set anulado_at = now\(\), anulado_por_nombre = ([a-z_.]+) where id = v_l\.id;',
                    'set anulado_at = now(), anulado_por_nombre = \1 where anulado_at is null and pedido_id in (select _viaje_hermanos(p_pedido));');
    if position('_viaje_hermanos(p_pedido)) and anulado_at' in n) = 0 or position('where anulado_at is null and pedido_id in' in n) = 0 then
      raise exception 'migration_111: % no tiene el texto esperado (avisale a Claude)', f;
    end if;
    execute n;
  end loop;
end $$;

-- Seguimiento: misma limpieza de datos, aplicada a cada pedido del viaje
do $$
declare d text; n text;
begin
  if to_regprocedure('public._seguimiento_limpiar(jsonb)') is not null then return; end if;
  d := pg_get_functiondef('public.seguimiento_viaje(text)'::regprocedure);
  n := replace(d, 'FUNCTION public.seguimiento_viaje(p_token text)', 'FUNCTION public._seguimiento_limpiar(d_in jsonb)');
  n := replace(n, 'd := _seguimiento_datos(p_token) - ''conformes'';', 'd := d_in - ''conformes'';');
  if position('d := d_in' in n) = 0 then raise exception 'migration_111: seguimiento_viaje no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;
revoke execute on function public._seguimiento_limpiar(jsonb) from public, anon, authenticated;
create or replace function public.seguimiento_viaje(p_token text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_viaje uuid; v_x jsonb;
begin
  select l.pedido_id into v_id from seguimiento_links l where l.token = p_token and l.anulado_at is null and length(coalesce(p_token, '')) >= 32;
  if v_id is not null then v_viaje := _viaje_de_pu(v_id); end if;
  if v_viaje is not null and (select count(*) from _viaje_pus(v_viaje)) > 1 then
    if not exists (select 1 from _viaje_pus(v_viaje) where entrega_at is null) then
      return jsonb_build_object('estado', 'entregado', 'entrega_at', (select max(entrega_at) from _viaje_pus(v_viaje)));
    end if;
    v_x := _viaje_json(v_viaje);
    return jsonb_build_object('estado', 'ok', 'tipo', 'viaje',
      'viaje', (v_x->'viaje') - 'orden_por_nombre',
      'transporte', (select t.nombre from pedidos_unidad pu join transportistas t on t.id = pu.transportista_id where pu.id = v_id),
      'miembros', coalesce((select jsonb_agg(_seguimiento_limpiar(m) || jsonb_build_object('k', m->'k', 'mid', m->'mid')) from jsonb_array_elements(v_x->'miembros') m), '[]'::jsonb));
  end if;
  return _seguimiento_limpiar(_seguimiento_datos(p_token));
end $$;

-- Logística / Admin: ver y ordenar el recorrido del viaje
create or replace function public.viaje_recorrido(p_viaje uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and rol in ('admin', 'logistica') and activo) then raise exception 'Solo Administración y Logística.'; end if;
  if not exists (select 1 from viajes_compartidos where id = p_viaje) then raise exception 'El viaje compartido ya no existe.'; end if;
  return _viaje_json(p_viaje) || jsonb_build_object('estado', 'ok', 'tipo', 'viaje');
end $$;
-- p_auto: solo guarda los km si el viaje no tiene (cálculo automático al abrir). Si no: guarda orden (null = automático) y km.
create or replace function public.fijar_recorrido_viaje(p_viaje uuid, p_orden jsonb, p_km numeric, p_auto boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v viajes_compartidos%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then
    if p_auto then return; end if;
    raise exception 'Solo Administración y Logística.';
  end if;
  select * into v from viajes_compartidos where id = p_viaje for update;
  if not found then raise exception 'El viaje compartido ya no existe.'; end if;
  if p_km is not null and (p_km <= 0 or p_km > 5000) then p_km := null; end if;
  if p_auto then
    if v.km is null and p_km is not null then update viajes_compartidos set km = round(p_km) where id = p_viaje; end if;
    return;
  end if;
  if p_orden is not null and jsonb_typeof(p_orden) <> 'array' then raise exception 'Orden inválido.'; end if;
  update viajes_compartidos set paradas_orden = p_orden, km = coalesce(round(p_km), km), orden_por_nombre = v_user.nombre, orden_at = now() where id = p_viaje;
  if v.paradas_orden is distinct from p_orden then
    update pedidos_unidad pu set avisado_at = null,
      historial = _pu_log(historial, 'Viaje compartido: cambió el orden del recorrido' || case when avisado_at is not null then ' (reavisar)' else '' end, v_user.nombre)
     where pu.id in (select id from _viaje_pus(p_viaje)) and pu.entrega_at is null;
  end if;
end $$;
revoke execute on function public.viaje_recorrido(uuid), public.fijar_recorrido_viaje(uuid, jsonb, numeric, boolean) from public, anon;
grant execute on function public.viaje_recorrido(uuid), public.fijar_recorrido_viaje(uuid, jsonb, numeric, boolean) to authenticated;

notify pgrst, 'reload schema';
