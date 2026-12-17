-- migration_128: visor por usuario (solo Administrador).
--  * ver_como_sesiones: registro de cada "Ver como" (quién miró a quién, cuándo y hasta cuándo).
--  * _guardia_request: una sesión "Ver como" es SOLO LECTURA (la base rechaza cualquier cambio) y vence a la hora.
--  * admin_diagnostico_usuario(usuario, buscar): ficha del usuario y, para un N° de remito, orden de carga o
--    pedido interno, si ese usuario lo ve o no y por qué (evalúa las mismas reglas de la base, como si fuera él).
-- Idempotente: se puede volver a correr.

create table if not exists public.ver_como_sesiones (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null,
  admin_nombre text,
  usuario_id uuid not null,
  usuario_nombre text,
  session_id uuid not null unique,
  ingreso_previo timestamptz,
  creado timestamptz not null default now(),
  hasta timestamptz not null,
  cerrado_at timestamptz
);
create index if not exists ver_como_usuario_idx on public.ver_como_sesiones (usuario_id, creado desc);
alter table public.ver_como_sesiones enable row level security;
drop policy if exists vcs_admin on public.ver_como_sesiones;
create policy vcs_admin on public.ver_como_sesiones for select to authenticated using (is_admin());
revoke insert, update, delete on public.ver_como_sesiones from anon, authenticated;

-- Candado: sesión "Ver como" = solo lectura
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('ver_como_sesiones' in d) > 0 then return; end if;
  n := regexp_replace(d, 'declare\s+v_path\s+text;\s*v_m\s+text;\s*v_rol\s+text;\s*begin',
$r$declare v_path text; v_m text; v_rol text; v_vc record;
begin
  -- "Ver como" (Administración → Usuarios): se mira con la sesión del usuario, pero nunca se modifica nada
  select hasta, cerrado_at into v_vc from public.ver_como_sesiones where session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid;
  if found then
    if v_vc.cerrado_at is not null or now() > v_vc.hasta then
      raise exception 'La vista "Ver como" terminó. Cerrá esta pestaña y volvé a abrirla desde Administración → Usuarios.' using errcode = '42501';
    end if;
    if upper(coalesce(current_setting('request.method', true), 'GET')) not in ('GET', 'HEAD')
       and regexp_replace(coalesce(current_setting('request.path', true), ''), '^/rest/v1', '') not like '/rpc/%' then
      raise exception 'Estás en "Ver como": es solo para mirar, no se puede modificar nada.' using errcode = '42501';
    end if;
    perform set_config('transaction_read_only', 'on', true);
  end if$r$ || ';');
  if n = d then raise exception 'migration_128: _guardia_request no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

-- Ficha + "¿por qué no lo ve?"
create or replace function public.admin_diagnostico_usuario(p_user uuid, p_buscar text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, auth as $$
declare
  v_c1 text := current_setting('request.jwt.claims', true);
  v_c2 text := current_setting('request.jwt.claim.sub', true);
  u profiles%rowtype; au record;
  v_todo boolean; v_planta uuid; v_ts uuid[]; v_hab uuid[];
  q text := nullif(btrim(coalesce(p_buscar, '')), '');
  v_res jsonb := '[]'; v_avisos text[] := '{}'; v_ult timestamptz; v_vc record;
  r record; v_ve boolean; v_mot text; v_pl text[]; v_tr text;
  nom_pl text; mi_pl_nom text;
  rol_txt text;
begin
  if not is_admin() then raise exception 'Solo un Administrador puede usar el visor.'; end if;
  select * into u from profiles where id = p_user;
  if u.id is null then raise exception 'El usuario no tiene perfil.'; end if;
  select email, last_sign_in_at, created_at, coalesce((raw_app_meta_data ->> 'debe_cambiar_clave')::boolean, false) as debe into au from auth.users where id = p_user;

  -- Último ingreso real (los "Ver como" también cuentan como ingreso en Supabase)
  v_ult := au.last_sign_in_at;
  select * into v_vc from ver_como_sesiones where usuario_id = p_user order by creado desc limit 1;
  if v_vc.id is not null and au.last_sign_in_at is not null and au.last_sign_in_at <= v_vc.creado + interval '1 minute' and au.last_sign_in_at >= v_vc.creado - interval '1 minute' then
    v_ult := v_vc.ingreso_previo;
  end if;

  -- Evaluar las reglas como si fuera él
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  v_todo := puede_ver_todo();
  v_planta := mi_planta();
  v_ts := _mis_transportistas();
  perform set_config('request.jwt.claims', coalesce(v_c1, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_c2, ''), true);

  v_hab := array(select distinct x from unnest(array[u.planta_id] || coalesce(u.plantas_extra, '{}')) x where x is not null);
  mi_pl_nom := (select nombre from plantas where id = u.planta_id);
  rol_txt := case u.rol when 'admin' then 'Administrador' when 'logistica' then 'Logística' when 'operador' then 'Despacho (planta)'
    when 'consulta' then case when u.planta_id is null then 'Solo vista (todas las plantas)' else 'Solo vista de planta' end
    when 'transportista' then 'Transporte' when 'solicitante' then 'Solicitante (área)' else u.rol end;

  if not u.activo then v_avisos := v_avisos || 'Está DESACTIVADO: no puede entrar ni ver nada.'::text; end if;
  if au.debe then v_avisos := v_avisos || 'Tiene una clave temporal: al entrar, lo primero que le pide es cambiarla.'::text; end if;
  if u.solo_lectura then v_avisos := v_avisos || 'Es de "solo vista": puede mirar pero no modificar nada.'::text; end if;
  if u.rol in ('operador') and u.planta_id is null then v_avisos := v_avisos || 'No tiene planta asignada: no ve remitos ni órdenes de ninguna planta.'::text; end if;
  if u.rol = 'transportista' and cardinality(v_ts) = 0 then v_avisos := v_avisos || 'No está asociado a ningún transporte: no ve pedidos.'::text; end if;
  if u.rol = 'solicitante' and u.area_id is null then v_avisos := v_avisos || 'No tiene área asignada: no ve ningún pedido interno.'::text; end if;
  if cardinality(v_hab) > 1 and u.rol not in ('admin', 'logistica') then v_avisos := v_avisos || ('Tiene ' || cardinality(v_hab) || ' plantas habilitadas y ve solo la que eligió en "Trabajando en" (ahora: ' || coalesce(mi_pl_nom, '—') || ').'); end if;

  if q is not null and length(q) >= 3 then
    -- Remitos
    for r in select x.* from remitos x
             where x.numero ilike '%' || q || '%' or (x.punto_venta::text || '-' || x.numero) ilike '%' || q || '%'
             order by x.created_at desc limit 8 loop
      nom_pl := (select nombre from plantas where id = r.planta_id);
      if not u.activo then v_ve := false; v_mot := 'El usuario está desactivado.';
      elsif u.rol in ('transportista', 'solicitante') then v_ve := false; v_mot := 'Los usuarios de ' || rol_txt || ' no tienen acceso a remitos.';
      else
        v_ve := v_todo or r.planta_id = v_planta or (r.tipo = 'traslado' and r.planta_destino_id = v_planta);
        if v_ve then
          v_mot := case when v_todo then 'Su rol ve todas las plantas.' else 'Es de su planta (' || coalesce(mi_pl_nom, '—') || ').' end
                   || ' Lo encuentra en Historial' || case when r.tipo = 'traslado' and r.estado = 'en_transito' and r.planta_destino_id = v_planta then ' y en Traslados (para recibirlo)' else '' end || '.';
        else
          v_mot := 'El remito es de ' || coalesce(nom_pl, '—')
                   || case when r.tipo = 'traslado' then ' (destino ' || coalesce((select nombre from plantas where id = r.planta_destino_id), '—') || ')' else '' end
                   || ' y el usuario está trabajando en ' || coalesce(mi_pl_nom, 'ninguna planta') || '.'
                   || case when r.planta_id = any (v_hab) or r.planta_destino_id = any (v_hab) then ' La tiene habilitada: que la cambie en "Trabajando en" (arriba del menú).'
                           else ' No tiene esa planta habilitada (se agrega en Administración → Usuarios).' end;
        end if;
      end if;
      v_res := v_res || jsonb_build_object('tipo', 'Remito', 'numero', r.punto_venta || '-' || r.numero, 'fecha', r.fecha,
        'detalle', concat_ws(' · ', nom_pl, r.cliente_nombre, r.modalidad, r.estado), 've', v_ve, 'motivo', v_mot,
        'filtro', case when v_ve and r.modalidad is not null then 'Si arriba tiene elegido "Ver: Soja / Maíz", tiene que estar en el que corresponde (' || r.modalidad || ').' end);
    end loop;

    -- Órdenes de carga
    for r in select x.* from ordenes_carga x where x.numero ilike '%' || q || '%' order by x.created_at desc limit 8 loop
      v_pl := array(select distinct p.nombre from ordenes_carga_lineas l join plantas p on p.id = l.planta_id where l.orden_id = r.id);
      select t.nombre into v_tr from pedidos_unidad pu join transportistas t on t.id = pu.transportista_id where pu.orden_id = r.id order by pu.asignado_at desc nulls last limit 1;
      if not u.activo then v_ve := false; v_mot := 'El usuario está desactivado.';
      elsif u.rol = 'solicitante' then v_ve := false; v_mot := 'Los solicitantes no ven órdenes de carga (solo sus pedidos internos).';
      elsif u.rol = 'transportista' then
        v_ve := exists (select 1 from pedidos_unidad pu where pu.orden_id = r.id and pu.transportista_id = any (v_ts)
                        and r.created_at >= _pedidos_desde() and (r.estado = 'activa' or pu.entrega_at > now() - interval '7 days'));
        v_mot := case
          when v_ve then 'La tiene asignada su transporte: la ve en Mis pedidos.'
          when not exists (select 1 from pedidos_unidad pu where pu.orden_id = r.id and pu.transportista_id = any (v_ts)) then
            case when v_tr is null then 'La orden todavía no tiene transporte asignado (Pedidos de unidad).' else 'La orden está asignada a otro transporte: ' || v_tr || '.' end
          when r.created_at < _pedidos_desde() then 'Es anterior al ' || to_char(_pedidos_desde() at time zone 'America/Buenos_Aires', 'DD/MM/YYYY') || ': el portal no muestra órdenes más viejas.'
          else 'La orden ya no está activa (' || r.estado || ') y pasaron más de 7 días de la entrega.' end;
      else
        v_ve := v_todo or r.planta_destino_id = v_planta or exists (select 1 from ordenes_carga_lineas l where l.orden_id = r.id and l.planta_id = v_planta);
        v_mot := case when v_ve then case when v_todo then 'Su rol ve todas las plantas.' else 'Tiene renglones de su planta (' || coalesce(mi_pl_nom, '—') || ').' end || ' La encuentra en Órdenes de carga' || case when r.estado <> 'activa' then ' (está ' || r.estado || ': mirar el filtro de estado)' else '' end || '.'
          else 'La orden es de ' || coalesce(nullif(array_to_string(v_pl, ', '), ''), '—') || ' y el usuario está trabajando en ' || coalesce(mi_pl_nom, 'ninguna planta') || '.'
               || case when exists (select 1 from ordenes_carga_lineas l where l.orden_id = r.id and l.planta_id = any (v_hab)) or r.planta_destino_id = any (v_hab)
                       then ' La tiene habilitada: que la cambie en "Trabajando en" (arriba del menú).' else ' No tiene esa planta habilitada (se agrega en Administración → Usuarios).' end end;
      end if;
      v_res := v_res || jsonb_build_object('tipo', 'Orden de carga', 'numero', r.numero, 'fecha', coalesce(r.fecha_carga, r.fecha),
        'detalle', concat_ws(' · ', nullif(array_to_string(v_pl, ', '), ''), r.modalidad, r.estado, case when v_tr is not null then 'transporte: ' || v_tr end), 've', v_ve, 'motivo', v_mot,
        'filtro', case when v_ve and u.rol not in ('transportista') and r.modalidad is not null then 'Si arriba tiene elegido "Ver: Soja / Maíz", tiene que estar en el que corresponde (' || r.modalidad || ').' end);
    end loop;

    -- Pedidos internos
    for r in select x.* from pedidos_internos x where x.numero ilike '%' || q || '%' order by x.created_at desc limit 8 loop
      select t.nombre into v_tr from pedidos_unidad pu join transportistas t on t.id = pu.transportista_id where pu.interno_id = r.id order by pu.asignado_at desc nulls last limit 1;
      nom_pl := (select nombre from plantas where id = coalesce(r.planta_id, r.carga_planta_id));
      if not u.activo then v_ve := false; v_mot := 'El usuario está desactivado.';
      elsif u.rol = 'solicitante' then
        v_ve := r.area_id = u.area_id;
        v_mot := case when v_ve then 'Es de su área: lo ve en Mis pedidos de unidad' || case when r.estado = 'cancelado' then ' (pestaña Cancelados)' when r.estado = 'finalizado' then ' (pestaña Finalizados)' else '' end || '.'
                      else 'El pedido es del área ' || coalesce((select nombre from areas where id = r.area_id), '—') || ' y el usuario es del área ' || coalesce((select nombre from areas where id = u.area_id), 'ninguna') || '.' end;
      elsif u.rol = 'transportista' then
        v_ve := exists (select 1 from pedidos_unidad pu where pu.interno_id = r.id and pu.transportista_id = any (v_ts)
                        and (r.estado = 'confirmado' and (pu.entrega_at is null or pu.entrega_at > now() - interval '7 days')
                             or r.estado = 'cancelado' and pu.estado = 'aceptado' and r.cancelado_at > now() - interval '7 days'));
        v_mot := case
          when v_ve then 'Lo tiene asignado su transporte: lo ve en Mis pedidos.'
          when not exists (select 1 from pedidos_unidad pu where pu.interno_id = r.id and pu.transportista_id = any (v_ts)) then
            case when v_tr is null then 'El pedido todavía no tiene transporte asignado.' else 'El pedido está asignado a otro transporte: ' || v_tr || '.' end
          when r.estado = 'pendiente' then 'El pedido todavía no fue confirmado por Logística.'
          else 'El pedido está ' || r.estado || ' y ya pasaron más de 7 días.' end;
      elsif v_todo then v_ve := true; v_mot := 'Su rol ve todos los pedidos internos (Pedidos de unidad).';
      else
        v_ve := r.estado = 'confirmado' and r.fecha_carga >= _hoy_ar() - 30 and coalesce(r.planta_id, r.carga_planta_id) = any (v_hab)
                and not exists (select 1 from pedidos_unidad pu where pu.interno_id = r.id and pu.entrega_at is not null);
        v_mot := case
          when v_ve then 'Lo ve en Órdenes de carga → Pedidos internos (para hacer el remito), con la planta ' || coalesce(nom_pl, '—') || '.'
          when coalesce(r.planta_id, r.carga_planta_id) is null then 'El pedido no tiene planta de carga asignada (se asigna en Pedidos de unidad).'
          when not (coalesce(r.planta_id, r.carga_planta_id) = any (v_hab)) then 'El pedido carga en ' || coalesce(nom_pl, '—') || ' y el usuario no tiene esa planta.'
          when r.estado <> 'confirmado' then 'La planta solo ve los pedidos confirmados (este está ' || r.estado || ').'
          when r.fecha_carga < _hoy_ar() - 30 then 'La fecha de carga tiene más de 30 días.'
          else 'El pedido ya fue entregado.' end;
      end if;
      v_res := v_res || jsonb_build_object('tipo', 'Pedido interno', 'numero', r.numero, 'fecha', r.fecha_carga,
        'detalle', concat_ws(' · ', (select nombre from areas where id = r.area_id), nom_pl, r.estado, case when v_tr is not null then 'transporte: ' || v_tr end), 've', v_ve, 'motivo', v_mot);
    end loop;
  end if;

  return jsonb_build_object(
    'perfil', jsonb_build_object('id', u.id, 'nombre', u.nombre, 'rol', u.rol, 'rol_txt', rol_txt, 'activo', u.activo, 'solo_lectura', coalesce(u.solo_lectura, false),
      'email', au.email, 'creado', au.created_at, 'ultimo_ingreso', v_ult, 'debe_cambiar_clave', au.debe,
      'planta', mi_pl_nom, 'planta_id', u.planta_id,
      'plantas', (select coalesce(jsonb_agg(nombre order by nombre), '[]') from plantas where id = any (v_hab)),
      'area', (select nombre from areas where id = u.area_id),
      'transportes', (select coalesce(jsonb_agg(nombre order by nombre), '[]') from transportistas where id = any (v_ts)),
      've_todo', v_todo),
    'avisos', to_jsonb(v_avisos),
    'ver_como', (select coalesce(jsonb_agg(jsonb_build_object('admin', admin_nombre, 'creado', creado) order by creado desc), '[]') from (select * from ver_como_sesiones where usuario_id = p_user order by creado desc limit 5) z),
    'resultados', v_res);
end $$;
revoke execute on function public.admin_diagnostico_usuario(uuid, text) from public, anon;
grant execute on function public.admin_diagnostico_usuario(uuid, text) to authenticated;

notify pgrst, 'reload schema';
