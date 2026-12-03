-- migration_88: Paradas extra en el pedido de unidad de una orden de carga / traslado
-- Caso: la orden sale de una planta y va al cliente, pero en el medio el camión recarga en un distribuidor (u otra parada).
-- Un solo viaje: las agrega Logística/Admin; salen en el recorrido, los km, el portal, el aviso y el PDF.
-- Se guarda una "foto" de cada lugar (nombre, domicilio, ubicación, contacto) al guardar.

alter table public.ordenes_carga add column if not exists paradas_extra jsonb not null default '[]'::jsonb;

create or replace function public.fijar_paradas_orden(p_orden uuid, p_paradas jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_o ordenes_carga%rowtype; e jsonb; v_out jsonb := '[]'::jsonb; v_pl uuid; v_lu uuid; v_pt jsonb; v_txt text;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Las paradas extra las cargan Logística o Administración.'; end if;
  select * into v_o from ordenes_carga where id = p_orden for update;
  if not found then raise exception 'La orden no existe.'; end if;
  if v_o.estado <> 'activa' then raise exception 'La orden no está activa.'; end if;
  if jsonb_typeof(coalesce(p_paradas, '[]'::jsonb)) <> 'array' then raise exception 'Formato inválido.'; end if;
  if jsonb_array_length(coalesce(p_paradas, '[]'::jsonb)) > 10 then raise exception 'Como máximo 10 paradas extra.'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_paradas, '[]'::jsonb)) loop
    v_pl := nullif(e->>'planta_id', '')::uuid; v_lu := nullif(e->>'lugar_id', '')::uuid;
    if num_nonnulls(v_pl, v_lu) <> 1 then raise exception 'Cada parada tiene que tener un lugar o una planta.'; end if;
    v_pt := _punto(v_pl, v_lu, nullif(btrim(e->>'contacto'), ''), nullif(btrim(e->>'telefono'), ''));
    if v_pt is null then raise exception 'No encuentro el lugar de una parada.'; end if;
    v_out := v_out || jsonb_build_array(v_pt || jsonb_strip_nulls(jsonb_build_object(
      'planta_id', v_pl, 'lugar_id', v_lu,
      'accion', case when e->>'accion' = 'descarga' then 'descarga' else 'carga' end,
      'detalle', nullif(btrim(e->>'detalle'), ''),
      'contacto_pedido', nullif(btrim(e->>'contacto'), ''), 'telefono_pedido', nullif(btrim(e->>'telefono'), ''))));
  end loop;
  if v_out is not distinct from v_o.paradas_extra then return; end if;
  update ordenes_carga set paradas_extra = v_out where id = p_orden;
  select string_agg(case when x->>'accion' = 'descarga' then 'descarga' else 'carga' end || ' en ' || btrim(split_part(x->>'nombre', '|', 1)), ', ') into v_txt
    from jsonb_array_elements(v_out) x;
  -- Pedido de unidad: queda registrado y, si ya se le había avisado al transporte, hay que reavisar
  update pedidos_unidad
     set avisado_at = null,
         historial = _pu_log(historial, 'Paradas extra: ' || coalesce(v_txt, 'ninguna') || case when avisado_at is not null then ' (reavisar)' else '' end, v_user.nombre)
   where orden_id = p_orden and estado in ('asignado', 'aceptado') and entrega_at is null;
end $$;
revoke execute on function public.fijar_paradas_orden(uuid, jsonb) from public, anon;
grant execute on function public.fijar_paradas_orden(uuid, jsonb) to authenticated;

-- Portal del transporte: la orden trae las paradas extra
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.mis_pedidos()'::regprocedure);
  if position('paradas_extra' in v_def) = 0 then
    if position($q$'hora_presentacion', to_char(o.hora_presentacion, 'HH24:MI'),$q$ in v_def) = 0 then raise exception 'mis_pedidos no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, $q$'hora_presentacion', to_char(o.hora_presentacion, 'HH24:MI'),$q$, $q$'hora_presentacion', to_char(o.hora_presentacion, 'HH24:MI'), 'paradas_extra', o.paradas_extra,$q$);
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';
