-- migration_127: pedido interno creado por ADMIN sin Departamento / Clase → lo completan los solicitantes del área.
--  * Admin puede crear o modificar un pedido interno sin Departamento y/o Clase (para los demás roles siguen obligatorios).
--  * pi_completar_contables: el solicitante del área (o Admin / Logística) completa solo Departamento y Clase
--    (con su reparto en %), en cualquier estado salvo cancelado. Queda en el historial del pedido.
--  * pi_correos_area: correos de los solicitantes activos de un área, para el aviso por Outlook (Admin y Logística).
-- Idempotente: se puede volver a correr.

create or replace function public._pi_es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and activo and rol = 'admin')
$$;
revoke execute on function public._pi_es_admin() from public, anon, authenticated;

-- Departamento y Clase: obligatorios salvo para Admin
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._pi_datos(jsonb)'::regprocedure);
  if position('_pi_es_admin' in d) > 0 then return; end if;
  n := regexp_replace(d, 'if\s+r\.departamento_id\s+is\s+null\s+then', 'if r.departamento_id is null and not _pi_es_admin() then');
  n := regexp_replace(n, 'if\s+r\.clase_id\s+is\s+null\s+then', 'if r.clase_id is null and not _pi_es_admin() then');
  if n = d or position('r.clase_id is null and not _pi_es_admin()' in n) = 0 then
    raise exception 'migration_127: _pi_datos no tiene el texto esperado (avisale a Claude)';
  end if;
  execute n;
end $$;

-- Completar Departamento y Clase
create or replace function public.pi_completar_contables(p_id uuid, p_departamentos jsonb, p_clases jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_internos%rowtype; v_dep jsonb; v_cla jsonb; c text[] := '{}';
begin
  v_user := _usuario_activo();
  select * into v_p from pedidos_internos where id = p_id for update;
  if v_p.id is null then raise exception 'El pedido no existe.'; end if;
  if v_p.estado = 'cancelado' then raise exception 'El pedido está cancelado.'; end if;
  if not (v_user.rol in ('admin', 'logistica') or (v_user.rol = 'solicitante' and v_p.area_id = v_user.area_id)) then
    raise exception 'No podés completar datos de este pedido.';
  end if;
  v_dep := _pi_parse_reparto(p_departamentos, null, 'departamento');
  v_cla := _pi_parse_reparto(p_clases, null, 'clase');
  if jsonb_array_length(coalesce(v_dep, '[]'::jsonb)) = 0 then raise exception 'Elegí el Departamento.'; end if;
  if jsonb_array_length(coalesce(v_cla, '[]'::jsonb)) = 0 then raise exception 'Elegí la Clase.'; end if;
  if v_dep is distinct from coalesce(v_p.departamentos, '[]'::jsonb) then
    c := c || ('Departamento: ' || coalesce(_pi_reparto_txt(v_p.departamentos, v_p.departamento_id), '—') || ' → ' || coalesce(_pi_reparto_txt(v_dep, (v_dep->0->>'id')::uuid), '—'));
  end if;
  if v_cla is distinct from coalesce(v_p.clases, '[]'::jsonb) then
    c := c || ('Clase: ' || coalesce(_pi_reparto_txt(v_p.clases, v_p.clase_id), '—') || ' → ' || coalesce(_pi_reparto_txt(v_cla, (v_cla->0->>'id')::uuid), '—'));
  end if;
  if cardinality(c) = 0 then return; end if;
  update pedidos_internos set departamentos = v_dep, clases = v_cla,
    departamento_id = (v_dep->0->>'id')::uuid, clase_id = (v_cla->0->>'id')::uuid, updated_at = now(),
    historial = _pi_log(historial, 'Datos contables completados: ' || array_to_string(c, ' · '), v_user.nombre)
  where id = p_id;
end $$;
revoke execute on function public.pi_completar_contables(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.pi_completar_contables(uuid, jsonb, jsonb) to authenticated;

-- Correos de los solicitantes de un área (para el aviso por Outlook)
create or replace function public.pi_correos_area(p_area uuid)
returns table (nombre text, email text)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and activo and rol in ('admin', 'logistica')) then
    raise exception 'Solo Admin y Logística.';
  end if;
  return query
    select p.nombre, u.email::text from profiles p join auth.users u on u.id = p.id
    where p.rol = 'solicitante' and p.activo and p.area_id = p_area and u.email is not null
    order by p.nombre;
end $$;
revoke execute on function public.pi_correos_area(uuid) from public, anon;
grant execute on function public.pi_correos_area(uuid) to authenticated;

-- Candado: el solicitante puede llamar a la de completar
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/pi_completar_contables' in d) > 0 then return; end if;
  if position($q$'/rpc/crear_lugar'$q$ in d) = 0 then raise exception 'migration_127: _guardia_request no tiene el texto esperado (avisale a Claude)'; end if;
  d := replace(d, $q$'/rpc/crear_lugar'$q$, $q$'/rpc/crear_lugar', '/rpc/pi_completar_contables'$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
