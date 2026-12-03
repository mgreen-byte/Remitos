-- migration_89: teléfono (celular) del chofer.
-- * choferes.telefono: se guarda en el chofer y se precarga la próxima vez.
-- * Obligatorio al cargar la unidad (portal del transporte y Logística/Admin desde Pedidos de unidad).
-- * El celular viaja en los datos del chofer (portal, Pedidos de unidad, Movimientos) para "Compartir datos del camión".
-- Idempotente: se puede volver a correr.

alter table choferes add column if not exists telefono text;

-- Carga de la unidad: ahora con el celular del chofer
drop function if exists public._cargar_unidad(uuid, text, text, text, text, text, text);
create or replace function public._cargar_unidad(p_pedido uuid, p_quien text, p_chofer_nombre text, p_chofer_doc text, p_chasis text, p_acoplado text, p_tipo_equipo text, p_chofer_tel text)
 returns void language plpgsql security definer set search_path = public
as $$
declare v_p pedidos_unidad%rowtype; v_doc text; v_ch uuid; v_pat text; v_aco text; v_tel text;
begin
  select * into v_p from pedidos_unidad where id = p_pedido for update;
  v_doc := regexp_replace(coalesce(p_chofer_doc, ''), '\D', '', 'g');
  v_tel := regexp_replace(btrim(coalesce(p_chofer_tel, '')), '\s+', ' ', 'g');
  if coalesce(length(btrim(p_chofer_nombre)), 0) < 3 then raise exception 'Indicá el nombre del chofer.'; end if;
  if v_doc !~ '^([0-9]{11}|[0-9]{7,8})$' then raise exception 'El CUIL del chofer tiene que tener 11 dígitos (o el DNI 7 u 8).'; end if;
  if length(regexp_replace(v_tel, '\D', '', 'g')) not between 8 and 15 then raise exception 'Indicá el celular del chofer, con característica (ej. 3462 15 123456).'; end if;
  v_pat := upper(regexp_replace(coalesce(p_chasis, ''), '[^A-Za-z0-9]', '', 'g'));
  v_aco := nullif(upper(regexp_replace(coalesce(p_acoplado, ''), '[^A-Za-z0-9]', '', 'g')), '');
  if length(v_pat) < 6 then raise exception 'Indicá la patente del chasis.'; end if;
  if coalesce(btrim(p_tipo_equipo), '') = '' then raise exception 'Elegí el tipo de equipo.'; end if;
  select id into v_ch from choferes where dni = v_doc or (length(dni) <> length(v_doc) and _dni_de(dni) = _dni_de(v_doc)) limit 1;
  if v_ch is null then
    insert into choferes (nombre, dni, chasis, acoplado, telefono) values (upper(btrim(p_chofer_nombre)), v_doc, v_pat, v_aco, v_tel) returning id into v_ch;
  else
    update choferes set telefono = v_tel where id = v_ch and telefono is distinct from v_tel;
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
         historial = _pu_log(historial, 'Unidad: ' || upper(btrim(p_chofer_nombre)) || ' (cel. ' || v_tel || ') · ' || v_pat || coalesce(' / ' || v_aco, '') || ' · ' || btrim(p_tipo_equipo), p_quien)
   where id = p_pedido;
end $$;
revoke execute on function public._cargar_unidad(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;

drop function if exists public.cargar_unidad_pedido(uuid, text, text, text, text, text);
create or replace function public.cargar_unidad_pedido(p_orden uuid, p_chofer_nombre text, p_chofer_doc text, p_chasis text, p_acoplado text, p_tipo_equipo text, p_chofer_tel text default null)
 returns void language plpgsql security definer set search_path = public
as $$
declare v_user profiles%rowtype; v_id uuid;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  select id into v_id from pedidos_unidad where orden_id = p_orden;
  if v_id is null then raise exception 'Primero asigná la orden a un transporte.'; end if;
  perform _cargar_unidad(v_id, v_user.nombre, p_chofer_nombre, p_chofer_doc, p_chasis, p_acoplado, p_tipo_equipo, p_chofer_tel);
end $$;
revoke execute on function public.cargar_unidad_pedido(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.cargar_unidad_pedido(uuid, text, text, text, text, text, text) to authenticated;

drop function if exists public.cargar_unidad_interno(uuid, text, text, text, text, text);
create or replace function public.cargar_unidad_interno(p_id uuid, p_chofer_nombre text, p_chofer_doc text, p_chasis text, p_acoplado text, p_tipo_equipo text, p_chofer_tel text default null)
 returns void language plpgsql security definer set search_path = public
as $$
declare v_user profiles%rowtype; v_pu uuid;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  select id into v_pu from pedidos_unidad where interno_id = p_id;
  if v_pu is null then raise exception 'Primero asigná el pedido a un transporte.'; end if;
  perform _cargar_unidad(v_pu, v_user.nombre, p_chofer_nombre, p_chofer_doc, p_chasis, p_acoplado, p_tipo_equipo, p_chofer_tel);
end $$;
revoke execute on function public.cargar_unidad_interno(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.cargar_unidad_interno(uuid, text, text, text, text, text, text) to authenticated;

-- Portal del transporte: responder / cargar la unidad
drop function if exists public.responder_pedido(uuid, boolean, text, text, text, text, text, text, uuid);
CREATE OR REPLACE FUNCTION public.responder_pedido(p_pedido uuid, p_acepta boolean, p_motivo text DEFAULT NULL::text, p_chofer_nombre text DEFAULT NULL::text, p_chofer_doc text DEFAULT NULL::text, p_chasis text DEFAULT NULL::text, p_acoplado text DEFAULT NULL::text, p_tipo_equipo text DEFAULT NULL::text, p_transportista uuid DEFAULT NULL::uuid, p_chofer_tel text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ts uuid[] := _mis_transportistas(); v_user profiles%rowtype; v_p pedidos_unidad%rowtype; v_nom text;
begin
  if cardinality(v_ts) = 0 then raise exception 'Tu usuario no está asociado a un transporte.'; end if;
  select * into v_user from profiles where id = auth.uid();
  select * into v_p from pedidos_unidad where id = p_pedido and transportista_id = any (v_ts) for update;
  if not found then raise exception 'El pedido no existe o ya no está asignado a tu transporte.'; end if;
  if not _pu_vigente(v_p) then raise exception 'El pedido ya no está vigente (orden cerrada o pedido cancelado).'; end if;
  if v_p.entrega_at is not null then raise exception 'El viaje ya figura como entregado.'; end if;
  if not p_acepta then
    if v_p.salida_at is not null then raise exception 'El viaje ya salió: para cambios hablá con Logística.'; end if;
    if coalesce(length(btrim(p_motivo)), 0) < 3 then raise exception 'Indicá el motivo del rechazo.'; end if;
    update pedidos_unidad set estado = 'rechazado', motivo_rechazo = btrim(p_motivo), respondido_por_nombre = v_user.nombre, respondido_at = now(),
      historial = _pu_log(historial, 'Rechazado: ' || btrim(p_motivo), v_user.nombre) where id = p_pedido;
    return;
  end if;
  if p_transportista is not null and p_transportista <> v_p.transportista_id then
    if not (p_transportista = any (v_ts)) then raise exception 'Esa razón social no está asociada a tu usuario.'; end if;
    select nombre into v_nom from transportistas where id = p_transportista;
    update pedidos_unidad set transportista_id = p_transportista,
      historial = _pu_log(historial, 'Viaja con: ' || coalesce(v_nom, '—'), v_user.nombre) where id = p_pedido;
    update ordenes_carga set transportista_id = p_transportista where id = v_p.orden_id and transportista_id = v_p.transportista_id;
    update pedidos_internos set transportista_id = p_transportista where id = v_p.interno_id and transportista_id = v_p.transportista_id;
  end if;
  if coalesce(btrim(p_chofer_nombre), '') = '' and coalesce(btrim(p_chofer_doc), '') = '' and coalesce(btrim(p_chasis), '') = '' then
    if v_p.estado = 'aceptado' then return; end if;
    update pedidos_unidad set estado = 'aceptado', motivo_rechazo = null, respondido_por_nombre = v_user.nombre, respondido_at = now(),
      historial = _pu_log(historial, 'Aceptado (unidad a confirmar)', v_user.nombre) where id = p_pedido;
    return;
  end if;
  perform _cargar_unidad(p_pedido, v_user.nombre || ' (transporte)', p_chofer_nombre, p_chofer_doc, p_chasis, p_acoplado, p_tipo_equipo, p_chofer_tel);
end $function$;
revoke execute on function public.responder_pedido(uuid, boolean, text, text, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.responder_pedido(uuid, boolean, text, text, text, text, text, text, uuid, text) to authenticated;

-- El celular viaja con los datos del chofer (portal, pedidos internos, movimientos)
do $do$
declare f text; d text;
begin
  foreach f in array array['public.mis_pedidos()', 'public._pi_json(pedidos_internos,boolean)', 'public._movimientos_todo(date,date)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position($q$'dni', c.dni, 'telefono', c.telefono)$q$ in d) > 0 then continue; end if;
    if position($q$jsonb_build_object('nombre', c.nombre, 'dni', c.dni)$q$ in d) = 0 then
      raise exception '% no tiene el texto esperado: avisale a Claude', f;
    end if;
    d := replace(d, $q$jsonb_build_object('nombre', c.nombre, 'dni', c.dni)$q$, $q$jsonb_build_object('nombre', c.nombre, 'dni', c.dni, 'telefono', c.telefono)$q$);
    execute d;
  end loop;
end $do$;

notify pgrst, 'reload schema';
