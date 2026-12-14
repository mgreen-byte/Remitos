-- migration_117: Facturación — Km facturados separados del estimado + "Facturado" calculado
-- * Estimado (Total IVA incluido) = siempre con los km del pedido (ya no lo cambian los "Km facturados").
-- * Km facturados (movimiento_datos.km_fact, la misma columna de antes) → "Facturado calculado" con el mismo acuerdo
--   del transporte (tarifa / tarifario, aforo, descuento, extra, N°) e IVA. Los km que ya estaban cargados pasan a ser
--   km facturados.
-- * Facturado = el escrito a mano; si no hay, el calculado.
-- * facturar_movimientos acepta km_fact (Admin y Logística), para cargar en la línea.
-- Idempotente.
do $$
declare d text; n text; cuerpo text; cab text; i int;
begin
  d := pg_get_functiondef('public._mov_tarifa(uuid,date,numeric,numeric,boolean,text,text)'::regprocedure);
  if position('v_modo_fact' in d) > 0 then return; end if;
  -- p_k termina en "!" = cálculo con los km facturados (llamada interna)
  -- (se busca el primer "begin" del cuerpo, aunque los renglones terminen en \r\n)
  i := position('begin' in lower(substr(d, position('declare' in lower(d)))));
  if i = 0 or position('declare' in lower(d)) = 0 then raise exception 'migration_117: _mov_tarifa sin begin (avisale a Claude)'; end if;
  i := position('declare' in lower(d)) + i - 1;
  cab := left(d, i - 1); cuerpo := substr(d, i);
  cuerpo := regexp_replace(cuerpo, '\mp_k\M', 'v_k', 'g');
  n := cab || cuerpo;
  n := replace(n, 'v_sub numeric; v_falta text; v_tid uuid; v_cant int;',
                  'v_sub numeric; v_falta text; v_tid uuid; v_cant int; v_k text := rtrim(p_k, ''!''); v_modo_fact boolean := right(p_k, 1) = ''!''; v_fc jsonb;');
  n := replace(n, 'v_km := coalesce(d.km_fact, _viaje_km(v_k, p_id), round(p_km));',
                  'v_km := coalesce(case when v_modo_fact then d.km_fact end, _viaje_km(v_k, p_id), round(p_km));');
  n := replace(n, $a$'km', v_km, 'km_manual', d.km_fact is not null,$a$, $a$'km', v_km, 'km_manual', false,$a$);
  n := regexp_replace(n, 'return\s+jsonb_build_object\(\s*''ref'', v_ref,',
                  E'if not v_modo_fact and d.km_fact is not null then v_fc := _mov_tarifa(p_transportista, p_fecha, p_km, p_kg_env, p_sin_costo, v_k || ''!'', p_id); end if;\n  return jsonb_build_object(''ref'', v_ref,');
  n := replace(n, $a$'fact', jsonb_build_object('n_fc', d.n_fc,$a$,
                  $a$'fact', jsonb_build_object('km_fact', d.km_fact, 'calc', (v_fc->>'total')::numeric, 'facturado_ef', coalesce(d.facturado, (v_fc->>'total')::numeric), 'falta_calc', v_fc->>'falta', 'n_fc', d.n_fc,$a$);
  if position('v_k text := rtrim' in n) = 0 or position('case when v_modo_fact then d.km_fact end' in n) = 0
     or position('''km_manual'', false' in n) = 0 or position('v_fc := _mov_tarifa' in n) = 0 or position('''facturado_ef''' in n) = 0 then
    raise exception 'migration_117: _mov_tarifa no tiene el texto esperado (avisale a Claude)';
  end if;
  execute n;
end $$;

create or replace function public.facturar_movimientos(p_items jsonb, p_datos jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; it jsonb; n int := 0; k text; v_fact numeric; v_est numeric; v_km numeric;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística cargan facturas.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'No hay movimientos elegidos.'; end if;
  for k in select jsonb_object_keys(coalesce(p_datos, '{}'::jsonb)) loop
    if k not in ('n_fc', 'n_nc', 'aprobacion', 'facturado', 'km_fact') then raise exception 'Dato desconocido: %', k; end if;
  end loop;
  if p_datos ? 'aprobacion' and nullif(p_datos->>'aprobacion', '') is not null and p_datos->>'aprobacion' not in ('Factura pendiente', 'Ok', 'Controlado', 'Rechazada', 'N/A') then
    raise exception 'Aprobación no válida.';
  end if;
  if p_datos ? 'facturado' and nullif(p_datos->>'facturado', '') is not null and p_datos->>'facturado' <> 'estimado' then
    begin v_fact := (p_datos->>'facturado')::numeric; exception when others then raise exception 'El importe facturado tiene que ser un número.'; end;
    if v_fact < 0 then raise exception 'El importe facturado no puede ser negativo.'; end if;
  end if;
  if p_datos ? 'km_fact' and nullif(p_datos->>'km_fact', '') is not null then
    begin v_km := (p_datos->>'km_fact')::numeric; exception when others then raise exception 'Los km facturados tienen que ser un número.'; end;
    if v_km <= 0 or v_km > 5000 then raise exception 'Los km facturados van de 1 a 5000.'; end if;
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if it->>'k' not in ('o', 'i', 'r') then raise exception 'Tipo de movimiento desconocido.'; end if;
    v_est := nullif(it->>'estimado', '')::numeric;
    insert into movimiento_datos (mov_k, mov_id) values (it->>'k', it->>'id') on conflict (mov_k, mov_id) do nothing;
    update movimiento_datos set
      n_fc = case when p_datos ? 'n_fc' then nullif(upper(trim(p_datos->>'n_fc')), '') else n_fc end,
      n_nc = case when p_datos ? 'n_nc' then nullif(upper(trim(p_datos->>'n_nc')), '') else n_nc end,
      aprobacion = case when p_datos ? 'aprobacion' then nullif(p_datos->>'aprobacion', '') else aprobacion end,
      facturado = case when p_datos ? 'facturado' then case when p_datos->>'facturado' = 'estimado' then v_est else nullif(p_datos->>'facturado', '')::numeric end else facturado end,
      km_fact = case when p_datos ? 'km_fact' then v_km else km_fact end,
      estimado_fijo = case when p_datos ? 'aprobacion' and p_datos->>'aprobacion' in ('Ok', 'Controlado') then coalesce(v_est, estimado_fijo)
                           when p_datos ? 'aprobacion' and coalesce(p_datos->>'aprobacion', '') in ('', 'Factura pendiente') then null else estimado_fijo end,
      fact_por = v_user.nombre, fact_at = now()
    where mov_k = it->>'k' and mov_id = it->>'id';
    if it->>'k' = 'i' then
      update pedidos_internos set historial = _pi_log(historial, 'Facturación: ' || coalesce(p_datos->>'aprobacion', 'datos') || coalesce(' · FC ' || nullif(p_datos->>'n_fc', ''), '') || coalesce(' · km facturados ' || nullif(p_datos->>'km_fact', ''), ''), v_user.nombre) where id = _uuid_o_null(it->>'id');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.facturar_movimientos(jsonb, jsonb) from public, anon;
grant execute on function public.facturar_movimientos(jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';
