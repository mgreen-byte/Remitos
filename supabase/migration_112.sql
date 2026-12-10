-- migration_112: el chofer puede subir la foto del remito hasta 7 días después de la entrega.
-- Caso OC-SF-153: el chofer marcó "Descargué" en todas las descargas sin foto → el viaje quedó entregado y el link
-- dejó de aceptar fotos. Ahora el link sigue abierto 7 días solo para subir fotos (igual que el portal del transporte).
-- Idempotente.

-- Pedido al que el link puede subir fotos: el del link o un hermano del viaje; sin entregar o entregado hace ≤ 7 días
create or replace function public._chofer_foto_ok(p_token text, p_pedido uuid) returns uuid language sql stable security definer set search_path = public as $$
  select pu.id from chofer_links l
  join pedidos_unidad pu on pu.id = p_pedido
  where l.token = p_token and l.anulado_at is null and length(coalesce(p_token, '')) >= 32
    and (pu.entrega_at is null or pu.entrega_at >= now() - interval '7 days')
    and (pu.id = l.pedido_id or (_viaje_de_pu(pu.id) is not null and _viaje_de_pu(pu.id) = _viaje_de_pu(l.pedido_id)))
$$;
revoke execute on function public._chofer_foto_ok(text, uuid) from public, authenticated;
grant execute on function public._chofer_foto_ok(text, uuid) to anon;

create or replace function public._chofer_puede_subir(p_path text) returns boolean language sql stable security definer set search_path = public as $$
  select split_part(p_path, '/', 1) = 'e'
     and _uuid_o_null(split_part(p_path, '/', 2)) is not null
     and split_part(split_part(p_path, '/', 3), '-', 1) = 'c'
     and _chofer_foto_ok(split_part(split_part(p_path, '/', 3), '-', 2), _uuid_o_null(split_part(p_path, '/', 2))) is not null
$$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.chofer_registrar_conforme(text,text,text,text,integer,text,text)'::regprocedure);
  if position('_chofer_foto_ok' in d) = 0 then
    n := replace(d, 'v_id uuid := _chofer_pedido(p_token);', 'v_id uuid := _chofer_foto_ok(p_token, (select pedido_id from chofer_links where token = p_token));');
    if n = d then raise exception 'migration_112: chofer_registrar_conforme no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.chofer_registrar_conforme_viaje(text,uuid,text,text,text,integer,text,text)'::regprocedure);
  if position('_chofer_foto_ok' in d) = 0 then
    n := replace(d, 'v_id uuid := _chofer_miembro(p_token, p_pedido);', 'v_id uuid := _chofer_foto_ok(p_token, p_pedido);');
    if n = d then raise exception 'migration_112: chofer_registrar_conforme_viaje no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
end $$;

-- Link del chofer: entregado hace ≤ 7 días → muestra el viaje (marcado "entregado") para poder subir fotos
create or replace function public.chofer_viaje(p_token text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_pu pedidos_unidad%rowtype; v_viaje uuid; v_x jsonb; v_ent timestamptz;
begin
  select l.pedido_id into v_id from chofer_links l where l.token = p_token and length(coalesce(p_token, '')) >= 32;
  if v_id is null then return jsonb_build_object('estado', 'invalido'); end if;
  if not exists (select 1 from chofer_links where token = p_token and anulado_at is null) then return jsonb_build_object('estado', 'anulado'); end if;
  select * into v_pu from pedidos_unidad where id = v_id;
  v_viaje := _viaje_de_pu(v_id);
  if v_viaje is not null and (select count(*) from _viaje_pus(v_viaje)) > 1 then
    v_ent := case when exists (select 1 from _viaje_pus(v_viaje) where entrega_at is null) then null else (select max(entrega_at) from _viaje_pus(v_viaje)) end;
    if v_ent is not null and v_ent < now() - interval '7 days' then return jsonb_build_object('estado', 'entregado', 'entrega_at', v_ent); end if;
    v_x := _viaje_json(v_viaje);
    return v_x || jsonb_build_object('estado', 'ok', 'tipo', 'viaje', 'entregado', v_ent is not null, 'entrega_at', v_ent,
                                     'transporte', (select nombre from transportistas where id = v_pu.transportista_id));
  end if;
  if v_pu.entrega_at is not null then
    if v_pu.entrega_at < now() - interval '7 days' then return jsonb_build_object('estado', 'entregado', 'entrega_at', v_pu.entrega_at); end if;
    return _pedido_datos(v_id) || jsonb_build_object('entregado', true, 'entrega_at', v_pu.entrega_at);
  end if;
  return _pedido_datos(v_id);
end $$;

notify pgrst, 'reload schema';
