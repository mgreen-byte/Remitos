-- migration_102: link de seguimiento del viaje (solo lectura, sin usuario).
-- * Lo genera solo Admin, para pasárselo a alguien que no usa la plataforma (cliente, otra área).
-- * Muestra el viaje, el transporte, el chofer (solo nombre), las patentes y cada parada (localidad) con su estado.
--   No muestra teléfono del chofer, fotos del remito, clientes, contactos, ubicaciones, mercadería, costos ni datos contables. No tiene botones.
-- * Igual que el del chofer: deja de mostrar el viaje cuando se marca entregado (dice que todo fue entregado).
-- Idempotente: se puede volver a correr.

create table if not exists seguimiento_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  pedido_id uuid not null references pedidos_unidad (id) on delete cascade,
  creado_por uuid references profiles (id),
  creado_por_nombre text,
  created_at timestamptz not null default now(),
  anulado_at timestamptz,
  anulado_por_nombre text
);
create index if not exists seguimiento_links_pedido on seguimiento_links (pedido_id);
alter table seguimiento_links enable row level security; -- sin políticas: solo por las funciones

-- Generar (o traer el vigente) — solo Admin
create or replace function public.link_seguimiento(p_pedido uuid, p_nuevo boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_unidad%rowtype; v_l seguimiento_links%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol is distinct from 'admin' then raise exception 'Solo el administrador puede generar el link de seguimiento.'; end if;
  select * into v_p from pedidos_unidad where id = p_pedido for update;
  if not found then raise exception 'El pedido no existe.'; end if;
  if v_p.entrega_at is not null then raise exception 'El viaje ya figura como entregado.'; end if;
  if v_p.estado <> 'aceptado' then raise exception 'El link de seguimiento se genera cuando el transporte aceptó el pedido.'; end if;
  select * into v_l from seguimiento_links where pedido_id = p_pedido and anulado_at is null order by created_at desc limit 1;
  if found and p_nuevo then
    update seguimiento_links set anulado_at = now(), anulado_por_nombre = v_user.nombre where id = v_l.id;
    v_l := null;
  end if;
  if v_l.id is null then
    insert into seguimiento_links (token, pedido_id, creado_por, creado_por_nombre)
    values (replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), p_pedido, v_user.id, v_user.nombre)
    returning * into v_l;
    update pedidos_unidad set historial = _pu_log(historial, case when p_nuevo then 'Link de seguimiento: se anuló el anterior y se generó otro' else 'Link de seguimiento generado' end, v_user.nombre) where id = p_pedido;
  end if;
  return jsonb_build_object('token', v_l.token, 'creado_por_nombre', v_l.creado_por_nombre, 'created_at', v_l.created_at);
end $$;

-- Datos del viaje: la misma consulta que ve el chofer, buscando el link en seguimiento_links
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.chofer_viaje(text)'::regprocedure);
  n := replace(d, 'FUNCTION public.chofer_viaje(', 'FUNCTION public._seguimiento_datos(');
  n := replace(n, 'chofer_links', 'seguimiento_links');
  if n = d or position('seguimiento_links' in n) = 0 or position('chofer_links' in n) > 0 then
    raise exception 'migration_102: chofer_viaje no tiene el texto esperado (avisale a Claude)';
  end if;
  execute n;
end $$;
revoke execute on function public._seguimiento_datos(text) from public, anon, authenticated;

-- Lo que ve quien abre el link (sin usuario): sin fotos del remito, ni clientes, contactos, teléfonos, mercadería u observaciones.
-- Se dejan domicilio y ubicación (no se muestran) porque con eso la página arma las mismas paradas que ve el chofer;
-- el cliente va como un código (agrupa igual, no se puede leer).
create or replace function public.seguimiento_viaje(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d jsonb; sin_punto constant text[] := array['contacto', 'telefono', 'horario', 'detalle', 'bolsas', 'kilos'];
begin
  d := _seguimiento_datos(p_token) - 'conformes';
  if d->>'estado' is distinct from 'ok' then return d; end if;
  d := jsonb_set(d, '{lineas}', coalesce((select jsonb_agg((l - 'contacto' - 'telefono' - 'producto_id' - 'producto_texto' - 'presentacion' - 'lote_texto' - 'entregar_en' - 'ov')
         || jsonb_build_object('cliente', md5(upper(btrim(coalesce(l->>'cliente', '')))))) from jsonb_array_elements(coalesce(d->'lineas', '[]'::jsonb)) l), '[]'::jsonb));
  d := jsonb_set(d, '{orden}', (d->'orden') - 'observaciones_deposito' - 'pallets_aprox'
         || jsonb_build_object('paradas_extra', coalesce((select jsonb_agg(e - sin_punto - 'nombre') from jsonb_array_elements(coalesce(d->'orden'->'paradas_extra', '[]'::jsonb)) e), '[]'::jsonb)));
  d := jsonb_set(d, '{marcas}', coalesce((select jsonb_agg(m - 'parada_nombre' - 'por_nombre' - 'por') from jsonb_array_elements(coalesce(d->'marcas', '[]'::jsonb)) m), '[]'::jsonb));
  d := jsonb_set(d, '{plantas}', coalesce((select jsonb_agg(p - 'contacto_nombre' - 'contacto_telefono' - 'horario_atencion' - 'cuit' - 'punto_venta') from jsonb_array_elements(coalesce(d->'plantas', '[]'::jsonb)) p), '[]'::jsonb));
  if d ? 'interno' and jsonb_typeof(d->'interno') = 'object' then
    d := jsonb_set(d, '{interno}', (d->'interno') - 'solicitante_nombre' - 'comentarios' - 'kg' - 'bolsas' - 'pallets' - 'remitos_vinc' - 'kg_descargados' - 'cpe' - 'remito'
           - 'avisado_planta_at' - 'avisado_planta_por' - 'motivo_cancelacion' - 'cancelado_por_nombre'
           || jsonb_build_object(
                'carga', case when jsonb_typeof(d->'interno'->'carga') = 'object' then (d->'interno'->'carga') - sin_punto else d->'interno'->'carga' end,
                'descarga', case when jsonb_typeof(d->'interno'->'descarga') = 'object' then (d->'interno'->'descarga') - sin_punto else d->'interno'->'descarga' end,
                'paradas', coalesce((select jsonb_agg(x - sin_punto) from jsonb_array_elements(coalesce(d->'interno'->'paradas', '[]'::jsonb)) x), '[]'::jsonb)));
    d := jsonb_set(d, '{orden}', (d->'orden') - 'observaciones_deposito');
  end if;
  return d;
end $$;

revoke execute on function public.link_seguimiento(uuid, boolean) from public, anon;
grant execute on function public.link_seguimiento(uuid, boolean) to authenticated;
revoke execute on function public.seguimiento_viaje(text) from public;
grant execute on function public.seguimiento_viaje(text) to anon, authenticated;

-- Candado del portal: si alguien de transporte o solicitante abre el link con su sesión iniciada, que igual lo vea
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/rpc/seguimiento_viaje' in d) > 0 then raise notice 'migration_102: candado ya actualizado'; return; end if;
  n := replace(d, $a$'/rpc/quitar_mi_chofer')$a$, $a$'/rpc/quitar_mi_chofer', '/rpc/seguimiento_viaje')$a$);
  n := replace(n, $a$'/rpc/costo_internos')$a$, $a$'/rpc/costo_internos', '/rpc/seguimiento_viaje')$a$);
  if position('/rpc/seguimiento_viaje' in n) = 0 then raise exception 'migration_102: no se pudo actualizar el candado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
