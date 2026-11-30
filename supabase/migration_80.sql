-- migration_80: Pedido interno asignado a una planta (la que hace el remito y recibe el aviso por correo)
-- Por defecto es la planta de carga (si la carga es una planta); Logística la puede cambiar por otra.

alter table public.pedidos_internos
  add column if not exists planta_id uuid references public.plantas(id),
  add column if not exists avisado_planta_at timestamptz,
  add column if not exists avisado_planta_por text;
create index if not exists pedidos_internos_planta_idx on public.pedidos_internos(planta_id) where planta_id is not null;

update public.pedidos_internos set planta_id = carga_planta_id where planta_id is null and carga_planta_id is not null;

-- Si no se eligió planta, toma la de carga (y la sigue si cambia la carga)
create or replace function public._pi_planta_defecto()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.planta_id is null then new.planta_id := new.carga_planta_id; end if;
  elsif new.carga_planta_id is distinct from old.carga_planta_id and (old.planta_id is null or old.planta_id = old.carga_planta_id) and new.planta_id is not distinct from old.planta_id then
    new.planta_id := new.carga_planta_id;
  end if;
  return new;
end $$;
drop trigger if exists pi_planta_defecto on public.pedidos_internos;
create trigger pi_planta_defecto before insert or update on public.pedidos_internos for each row execute function public._pi_planta_defecto();

create or replace function public.asignar_planta_interno(p_id uuid, p_planta uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_pi pedidos_internos%rowtype; v_nom text;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  select * into v_pi from pedidos_internos where id = p_id for update;
  if not found then raise exception 'No encuentro el pedido.'; end if;
  if v_pi.estado = 'cancelado' then raise exception 'El pedido está cancelado.'; end if;
  if p_planta is not null then
    select split_part(nombre, '|', 1) into v_nom from plantas where id = p_planta;
    if v_nom is null then raise exception 'No encuentro la planta.'; end if;
  end if;
  if p_planta is not distinct from v_pi.planta_id then return; end if;
  update pedidos_internos set planta_id = p_planta, avisado_planta_at = null, avisado_planta_por = null, updated_at = now(),
    historial = _pi_log(historial, case when p_planta is null then 'Sin planta asignada' else 'Planta asignada: ' || btrim(v_nom) end, v_user.nombre)
  where id = p_id;
end $$;
revoke execute on function public.asignar_planta_interno(uuid, uuid) from public, anon;
grant execute on function public.asignar_planta_interno(uuid, uuid) to authenticated;

create or replace function public.marcar_interno_avisado(p_id uuid, p_a text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  if p_a = 'solicitante' then
    update pedidos_internos set avisado_solicitante_at = now(), historial = _pi_log(historial, 'Aviso por correo al solicitante', v_user.nombre) where id = p_id;
  elsif p_a = 'planta' then
    update pedidos_internos set avisado_planta_at = now(), avisado_planta_por = v_user.nombre,
      historial = _pi_log(historial, 'Aviso por correo a la planta', v_user.nombre) where id = p_id;
  else
    update pedidos_unidad set avisado_at = now(), historial = _pu_log(historial, 'Aviso por correo', v_user.nombre) where interno_id = p_id;
  end if;
end $$;

create or replace function public._pi_json(v pedidos_internos, p_contables boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'numero', v.numero, 'estado', v.estado, 'area_id', v.area_id, 'area', (select nombre from areas where id = v.area_id),
    'solicitante_nombre', v.solicitante_nombre, 'fecha_carga', v.fecha_carga, 'hora', to_char(v.hora, 'HH24:MI'),
    'carga', _punto(v.carga_planta_id, v.carga_lugar_id, v.carga_contacto, v.carga_telefono),
    'descarga', _punto(v.descarga_planta_id, v.descarga_lugar_id, v.descarga_contacto, v.descarga_telefono),
    'paradas', coalesce((select jsonb_agg(_punto(nullif(e->>'planta_id', '')::uuid, nullif(e->>'lugar_id', '')::uuid, e->>'contacto', e->>'telefono')
                                || jsonb_strip_nulls(jsonb_build_object('accion', coalesce(e->>'tipo', 'parada'), 'bolsas', e->'bolsas', 'kilos', e->'kilos')) order by n)
                         from jsonb_array_elements(v.paradas) with ordinality t(e, n)), '[]'::jsonb),
    'tipo_carga', (select nombre from tipos_carga where id = v.tipo_carga_id), 'tipo_unidad', v.tipo_unidad, 'traspaso', v.traspaso,
    'kg', v.kg, 'bolsas', v.bolsas, 'pallets', v.pallets, 'comentarios', v.comentarios,
    'grupo_n', v.grupo_n, 'grupo_total', v.grupo_total,
    'motivo_cancelacion', v.motivo_cancelacion, 'cancelado_por_nombre', v.cancelado_por_nombre, 'cancelado_at', v.cancelado_at,
    'confirmado_por_nombre', v.confirmado_por_nombre, 'confirmado_at', v.confirmado_at,
    'chasis', v.chasis, 'acoplado', v.acoplado, 'transportista_id', v.transportista_id,
    'chofer', (select jsonb_build_object('nombre', c.nombre, 'dni', c.dni) from choferes c where c.id = v.chofer_id),
    'transporte', (select nombre from transportistas where id = v.transportista_id),
    'remitos_vinc', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha, 'estado', r.estado,
                    'planta', split_part(pl.nombre, '|', 1)) order by r.fecha, r.numero)
                    from remitos r left join plantas pl on pl.id = r.planta_id where r.pedido_interno_id = v.id), '[]'::jsonb),
    'planta_id', v.planta_id, 'planta', (select split_part(nombre, '|', 1) from plantas where id = v.planta_id),
    'avisado_planta_at', v.avisado_planta_at, 'avisado_planta_por', v.avisado_planta_por,
    'remito', v.remito, 'cpe', v.cpe, 'km', v.km, 'kg_descargados', v.kg_descargados,
    'created_at', v.created_at, 'updated_at', v.updated_at
  ) || case when p_contables then jsonb_build_object(
    'departamento', (select nombre from listas_contables where id = v.departamento_id), 'clase', (select nombre from listas_contables where id = v.clase_id),
    'subsidiaria', (select nombre from listas_contables where id = v.subsidiaria_id), 'cuenta', (select nombre from listas_contables where id = v.cuenta_id), 'categoria', (select nombre from listas_contables where id = v.categoria_id), 'categoria_id', v.categoria_id,
    'departamento_id', v.departamento_id, 'clase_id', v.clase_id, 'subsidiaria_id', v.subsidiaria_id, 'cuenta_id', v.cuenta_id,
    'carga_planta_id', v.carga_planta_id, 'carga_lugar_id', v.carga_lugar_id, 'descarga_planta_id', v.descarga_planta_id, 'descarga_lugar_id', v.descarga_lugar_id,
    'carga_contacto', v.carga_contacto, 'carga_telefono', v.carga_telefono, 'descarga_contacto', v.descarga_contacto, 'descarga_telefono', v.descarga_telefono,
    'paradas_ids', v.paradas, 'tipo_carga_id', v.tipo_carga_id, 'hora_raw', v.hora,
    'solicitante_email', (select email from auth.users where id = v.solicitante_id),
    'avisado_solicitante_at', v.avisado_solicitante_at, 'historial', v.historial) else '{}'::jsonb end
$$;
revoke execute on function public._pi_json(pedidos_internos, boolean) from public, anon, authenticated;

-- Pedidos que la planta puede remitir / ve en Órdenes de carga: los asignados a su planta
create or replace function public.pedidos_internos_para_remito()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica', 'operador', 'consulta') then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(_pi_json(pi, false) || jsonb_build_object('carga_planta_id', pi.carga_planta_id, 'chofer_id', pi.chofer_id,
             'entregado', pu.entrega_at is not null) order by pi.fecha_carga, pi.numero)
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
    where pi.estado = 'confirmado' and pu.entrega_at is null
      and pi.fecha_carga >= _hoy_ar() - 30
      and (v_user.rol in ('admin', 'logistica', 'consulta') or (coalesce(pi.planta_id, pi.carga_planta_id) is not null and _es_mi_planta(coalesce(pi.planta_id, pi.carga_planta_id))))
  ), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';
