-- migration_85: Modificar un pedido interno después de que salió o se entregó
-- * Logística: puede modificar hasta que se entrega (como antes). Admin: también después de entregado.
-- * El historial guarda QUÉ cambió ("Descarga: CAMPO A → CAMPO B · Kg: 1200 → 1500").
-- * Si ya se había avisado al transporte y el viaje no está entregado, vuelve a "sin avisar" para reavisar.

create or replace function public._pi_editable(v_user profiles, v_p pedidos_internos)
returns boolean language sql stable security definer set search_path = public as $$
  select v_p.estado <> 'cancelado'
     and (v_user.rol = 'admin'
          or (not exists (select 1 from pedidos_unidad pu where pu.interno_id = v_p.id and pu.entrega_at is not null)
              and (v_user.rol = 'logistica'
                   or (v_user.rol = 'solicitante' and v_p.area_id = v_user.area_id
                       and not exists (select 1 from pedidos_unidad pu where pu.interno_id = v_p.id)))))
$$;

-- Nombre corto de un punto (planta o lugar) para el historial
create or replace function public._pi_nom_punto(p_planta uuid, p_lugar uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select btrim(split_part(nombre, '|', 1)) from plantas where id = p_planta),
                  (select nombre from lugares where id = p_lugar), '—')
$$;
create or replace function public._lc_nom(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select nombre from listas_contables where id = p_id), '—')
$$;

create or replace function public.editar_pedido_interno(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_internos; r pedidos_internos; c text[] := '{}'; v_cuenta uuid; v_area uuid; v_entregado boolean;
begin
  v_user := _usuario_activo();
  select * into v_p from pedidos_internos where id = p_id for update;
  if not found then raise exception 'El pedido no existe.'; end if;
  if not _pi_editable(v_user, v_p) then
    raise exception '%', case when v_user.rol = 'solicitante' then 'El pedido ya fue asignado a un transporte: los cambios pedíselos a Logística.'
                              when v_p.estado = 'cancelado' then 'El pedido está cancelado.'
                              else 'El pedido ya se entregó: solo el administrador lo puede modificar.' end;
  end if;
  r := _pi_datos(p);
  v_cuenta := case when v_user.rol in ('admin', 'logistica') then r.cuenta_id else v_p.cuenta_id end;
  v_area := case when v_user.rol in ('admin', 'logistica') then coalesce(nullif(p->>'area_id', '')::uuid, v_p.area_id) else v_p.area_id end;
  v_entregado := exists (select 1 from pedidos_unidad pu where pu.interno_id = p_id and pu.entrega_at is not null);

  -- Qué cambió
  if r.fecha_carga is distinct from v_p.fecha_carga then c := c || ('Fecha: ' || coalesce(to_char(v_p.fecha_carga, 'DD/MM'), '—') || ' → ' || coalesce(to_char(r.fecha_carga, 'DD/MM'), '—')); end if;
  if r.hora is distinct from v_p.hora then c := c || ('Hora: ' || coalesce(to_char(v_p.hora, 'HH24:MI'), '—') || ' → ' || coalesce(to_char(r.hora, 'HH24:MI'), '—')); end if;
  if (r.carga_planta_id, r.carga_lugar_id) is distinct from (v_p.carga_planta_id, v_p.carga_lugar_id) then
    c := c || ('Carga: ' || _pi_nom_punto(v_p.carga_planta_id, v_p.carga_lugar_id) || ' → ' || _pi_nom_punto(r.carga_planta_id, r.carga_lugar_id)); end if;
  if (r.descarga_planta_id, r.descarga_lugar_id) is distinct from (v_p.descarga_planta_id, v_p.descarga_lugar_id) then
    c := c || ('Descarga: ' || _pi_nom_punto(v_p.descarga_planta_id, v_p.descarga_lugar_id) || ' → ' || _pi_nom_punto(r.descarga_planta_id, r.descarga_lugar_id)); end if;
  if coalesce(r.paradas, '[]'::jsonb) is distinct from coalesce(v_p.paradas, '[]'::jsonb) then
    c := c || ('Paradas: ' || jsonb_array_length(coalesce(v_p.paradas, '[]'::jsonb)) || ' → ' || jsonb_array_length(coalesce(r.paradas, '[]'::jsonb)) || ' (cambiaron)'); end if;
  if (r.carga_contacto, r.carga_telefono, r.descarga_contacto, r.descarga_telefono) is distinct from (v_p.carga_contacto, v_p.carga_telefono, v_p.descarga_contacto, v_p.descarga_telefono) then
    c := c || 'Contactos'::text; end if;
  if r.tipo_carga_id is distinct from v_p.tipo_carga_id then
    c := c || ('Tipo de carga: ' || coalesce((select nombre from tipos_carga where id = v_p.tipo_carga_id), '—') || ' → ' || coalesce((select nombre from tipos_carga where id = r.tipo_carga_id), '—')); end if;
  if r.kg is distinct from v_p.kg then c := c || ('Kg: ' || coalesce(v_p.kg::text, '—') || ' → ' || coalesce(r.kg::text, '—')); end if;
  if r.bolsas is distinct from v_p.bolsas then c := c || ('Bolsas: ' || coalesce(v_p.bolsas::text, '—') || ' → ' || coalesce(r.bolsas::text, '—')); end if;
  if r.pallets is distinct from v_p.pallets then c := c || ('Pallets: ' || coalesce(v_p.pallets::text, '—') || ' → ' || coalesce(r.pallets::text, '—')); end if;
  if r.tipo_unidad is distinct from v_p.tipo_unidad then c := c || ('Unidad: ' || coalesce(v_p.tipo_unidad, '—') || ' → ' || coalesce(r.tipo_unidad, '—')); end if;
  if r.traspaso is distinct from v_p.traspaso then c := c || ('Traspaso: ' || case when r.traspaso then 'sí' else 'no' end); end if;
  if r.comentarios is distinct from v_p.comentarios then c := c || 'Comentarios'::text; end if;
  if r.departamento_id is distinct from v_p.departamento_id then c := c || ('Departamento: ' || _lc_nom(v_p.departamento_id) || ' → ' || _lc_nom(r.departamento_id)); end if;
  if r.clase_id is distinct from v_p.clase_id then c := c || ('Clase: ' || _lc_nom(v_p.clase_id) || ' → ' || _lc_nom(r.clase_id)); end if;
  if r.subsidiaria_id is distinct from v_p.subsidiaria_id then c := c || ('Subsidiaria: ' || _lc_nom(v_p.subsidiaria_id) || ' → ' || _lc_nom(r.subsidiaria_id)); end if;
  if r.categoria_id is distinct from v_p.categoria_id then c := c || ('Categoría: ' || _lc_nom(v_p.categoria_id) || ' → ' || _lc_nom(r.categoria_id)); end if;
  if v_cuenta is distinct from v_p.cuenta_id then c := c || ('Cuenta: ' || _lc_nom(v_p.cuenta_id) || ' → ' || _lc_nom(v_cuenta)); end if;
  if v_area is distinct from v_p.area_id then
    c := c || ('Área: ' || coalesce((select nombre from areas where id = v_p.area_id), '—') || ' → ' || coalesce((select nombre from areas where id = v_area), '—')); end if;

  if cardinality(c) = 0 then return; end if;

  update pedidos_internos set fecha_carga = r.fecha_carga, hora = r.hora,
    carga_planta_id = r.carga_planta_id, carga_lugar_id = r.carga_lugar_id, carga_contacto = r.carga_contacto, carga_telefono = r.carga_telefono,
    descarga_planta_id = r.descarga_planta_id, descarga_lugar_id = r.descarga_lugar_id, descarga_contacto = r.descarga_contacto, descarga_telefono = r.descarga_telefono,
    paradas = r.paradas, tipo_carga_id = r.tipo_carga_id, kg = r.kg, bolsas = r.bolsas, pallets = r.pallets, comentarios = r.comentarios,
    departamento_id = r.departamento_id, clase_id = r.clase_id, subsidiaria_id = r.subsidiaria_id, cuenta_id = v_cuenta, categoria_id = r.categoria_id,
    tipo_unidad = r.tipo_unidad, traspaso = r.traspaso, area_id = v_area,
    updated_at = now(),
    historial = _pi_log(historial, 'Pedido modificado' || case when v_entregado then ' (ya entregado)' else '' end || ': ' || array_to_string(c, ' · '), v_user.nombre)
  where id = p_id;

  -- Viaje no entregado y transporte ya avisado → reavisar
  if not v_entregado then
    update pedidos_unidad set avisado_at = null, historial = _pu_log(historial, 'El pedido se modificó (reavisar)', v_user.nombre)
     where interno_id = p_id and avisado_at is not null;
  end if;
end $$;

notify pgrst, 'reload schema';
