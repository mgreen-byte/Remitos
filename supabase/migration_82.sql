-- migration_82: usuario "Solo vista" (consulta) limitado a su planta
-- Rol consulta SIN planta = ve todo (como hasta ahora). CON planta = ve solo lo de esa planta (como un despacho de planta,
-- pero sin poder modificar nada). Con plantas extra cambia de planta desde el menú, igual que los operadores.

-- ¿Es un usuario de consulta con planta asignada?
create or replace function public._consulta_con_planta()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and activo and rol = 'consulta' and planta_id is not null)
$$;
grant execute on function public._consulta_con_planta() to authenticated;

-- Ver todo: admin, logística y consulta SIN planta. (Todas las políticas de lectura usan esto.)
create or replace function public.puede_ver_todo()
returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or es_logistica() or (es_consulta() and not _consulta_con_planta())
$$;

-- Funciones que miraban el rol 'consulta' directamente
do $$
declare v_def text;
begin
  -- Autoimpresión: consulta con planta usa su planta
  v_def := pg_get_functiondef('public.info_autoimpresion(uuid)'::regprocedure);
  if position('_consulta_con_planta' in v_def) = 0 then
    if position('v_user.rol in (''admin'',''consulta'',''logistica'') and p_planta is not null' in v_def) = 0 then raise exception 'info_autoimpresion no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, 'v_user.rol in (''admin'',''consulta'',''logistica'') and p_planta is not null',
                            '(v_user.rol in (''admin'',''logistica'') or (v_user.rol = ''consulta'' and v_user.planta_id is null)) and p_planta is not null');
    execute v_def;
  end if;

  -- Pedidos internos para remitir / pestaña de Órdenes: consulta con planta = solo los de su planta
  v_def := pg_get_functiondef('public.pedidos_internos_para_remito()'::regprocedure);
  if position('_consulta_con_planta' in v_def) = 0 then
    if position('v_user.rol in (''admin'', ''logistica'', ''consulta'') or (' in v_def) = 0 then raise exception 'pedidos_internos_para_remito no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, 'v_user.rol in (''admin'', ''logistica'', ''consulta'') or (',
                            '(v_user.rol in (''admin'', ''logistica'') or (v_user.rol = ''consulta'' and not _consulta_con_planta())) or (');
    execute v_def;
  end if;

  -- Lista de pedidos internos: consulta con planta = solo los asignados a su planta
  v_def := pg_get_functiondef('public.pedidos_internos_lista(date)'::regprocedure);
  if position('_consulta_con_planta' in v_def) = 0 then
    if position('where (v_user.rol <> ''solicitante'' or pi.area_id = v_user.area_id)' in v_def) = 0 then raise exception 'pedidos_internos_lista no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, 'where (v_user.rol <> ''solicitante'' or pi.area_id = v_user.area_id)',
                            'where (v_user.rol <> ''solicitante'' or pi.area_id = v_user.area_id)
      and (not _consulta_con_planta() or coalesce(pi.planta_id, pi.carga_planta_id) = v_user.planta_id)');
    execute v_def;
  end if;

  -- Movimientos: la función completa pasa a _movimientos_todo y movimientos() filtra por planta si hace falta
  if not exists (select 1 from pg_proc where proname = '_movimientos_todo' and pronamespace = 'public'::regnamespace) then
    alter function public.movimientos(date, date) rename to _movimientos_todo;
  end if;
end $$;

revoke execute on function public._movimientos_todo(date, date) from public, anon, authenticated;

create or replace function public.movimientos(p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; v_todo jsonb;
begin
  v_user := _usuario_activo();
  v_todo := _movimientos_todo(p_desde, p_hasta);
  if not (v_user.rol = 'consulta' and v_user.planta_id is not null) then return v_todo; end if;
  return coalesce((
    select jsonb_agg(x order by ord)
    from jsonb_array_elements(v_todo) with ordinality as e(x, ord)
    where case x->>'k'
      when 'o' then exists (select 1 from ordenes_carga o where o.id = (x->>'id')::uuid
                              and (o.planta_destino_id = v_user.planta_id
                                   or exists (select 1 from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id = v_user.planta_id)))
      when 'i' then exists (select 1 from pedidos_internos pi where pi.id = (x->>'id')::uuid and coalesce(pi.planta_id, pi.carga_planta_id) = v_user.planta_id)
      when 'r' then exists (select 1 from remitos r where r.id in (select (jsonb_array_elements_text(x->'remito_ids'))::uuid) and r.planta_id = v_user.planta_id)
      else false end
  ), '[]'::jsonb);
end $$;
revoke execute on function public.movimientos(date, date) from public, anon;
grant execute on function public.movimientos(date, date) to authenticated;

notify pgrst, 'reload schema';
