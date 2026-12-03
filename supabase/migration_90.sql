-- migration_90: el celular del chofer deja de ser obligatorio (la plataforma avisa y deja seguir).
-- Si se carga, se valida (8 a 15 dígitos) y se guarda en el chofer; si viene vacío, no borra el que ya tenía.
-- Idempotente: se puede volver a correr.

create or replace function public._cargar_unidad(p_pedido uuid, p_quien text, p_chofer_nombre text, p_chofer_doc text, p_chasis text, p_acoplado text, p_tipo_equipo text, p_chofer_tel text)
 returns void language plpgsql security definer set search_path = public
as $$
declare v_p pedidos_unidad%rowtype; v_doc text; v_ch uuid; v_pat text; v_aco text; v_tel text;
begin
  select * into v_p from pedidos_unidad where id = p_pedido for update;
  v_doc := regexp_replace(coalesce(p_chofer_doc, ''), '\D', '', 'g');
  v_tel := nullif(regexp_replace(btrim(coalesce(p_chofer_tel, '')), '\s+', ' ', 'g'), '');
  if coalesce(length(btrim(p_chofer_nombre)), 0) < 3 then raise exception 'Indicá el nombre del chofer.'; end if;
  if v_doc !~ '^([0-9]{11}|[0-9]{7,8})$' then raise exception 'El CUIL del chofer tiene que tener 11 dígitos (o el DNI 7 u 8).'; end if;
  if v_tel is not null and length(regexp_replace(v_tel, '\D', '', 'g')) not between 8 and 15 then raise exception 'El celular del chofer tiene que ir con característica (ej. 3462 15 123456), o dejalo vacío.'; end if;
  v_pat := upper(regexp_replace(coalesce(p_chasis, ''), '[^A-Za-z0-9]', '', 'g'));
  v_aco := nullif(upper(regexp_replace(coalesce(p_acoplado, ''), '[^A-Za-z0-9]', '', 'g')), '');
  if length(v_pat) < 6 then raise exception 'Indicá la patente del chasis.'; end if;
  if coalesce(btrim(p_tipo_equipo), '') = '' then raise exception 'Elegí el tipo de equipo.'; end if;
  select id into v_ch from choferes where dni = v_doc or (length(dni) <> length(v_doc) and _dni_de(dni) = _dni_de(v_doc)) limit 1;
  if v_ch is null then
    insert into choferes (nombre, dni, chasis, acoplado, telefono) values (upper(btrim(p_chofer_nombre)), v_doc, v_pat, v_aco, v_tel) returning id into v_ch;
  else
    if v_tel is not null then update choferes set telefono = v_tel where id = v_ch and telefono is distinct from v_tel; end if;
  end if;
  if v_p.orden_id is not null then
    update ordenes_carga
       set transportista_id = v_p.transportista_id, chofer_id = v_ch, chasis = v_pat, acoplado = v_aco,
           transporte_por_nombre = p_quien, transporte_at = now()
     where id = v_p.orden_id;
  else
    update pedidos_internos set transportista_id = v_p.transportista_id, chofer_id = v_ch, chasis = v_pat, acoplado = v_aco, updated_at = now()
     where id = v_p.interno_id;
  end if;
  update pedidos_unidad
     set estado = 'aceptado', motivo_rechazo = null, tipo_equipo = btrim(p_tipo_equipo),
         unidad_por_nombre = p_quien, unidad_at = now(),
         respondido_por_nombre = coalesce(respondido_por_nombre, p_quien), respondido_at = coalesce(respondido_at, now()),
         historial = _pu_log(historial, 'Unidad: ' || upper(btrim(p_chofer_nombre)) || coalesce(' (cel. ' || v_tel || ')', ' (sin celular)') || ' · ' || v_pat || coalesce(' / ' || v_aco, '') || ' · ' || btrim(p_tipo_equipo), p_quien)
   where id = p_pedido;
end $$;
revoke execute on function public._cargar_unidad(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
