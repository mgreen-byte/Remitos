-- migration_130: encargados de departamento.
--  * profiles.departamentos_ver: departamentos (lista contable) que un SOLICITANTE ve además de su área.
--  * pedidos_departamento(desde, hasta): pedidos internos (de cualquier área) cargados a esos departamentos,
--    desde el 1/12/2026, con el costo del flete (facturado si ya se cargó, si no estimado) y la parte del reparto
--    que le toca a cada uno de sus departamentos. Solo lectura.
--  * Candado: se agrega a lo permitido para solicitantes y para usuarios de solo vista.
-- Idempotente: se puede volver a correr.

alter table public.profiles add column if not exists departamentos_ver uuid[] default '{}';

-- Un usuario no puede darse departamentos a sí mismo: solo Admin cambia esa columna
create or replace function public._perfil_departamentos_guardia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.departamentos_ver is distinct from old.departamentos_ver and auth.uid() is not null and not is_admin() then
    raise exception 'Solo un Administrador puede cambiar los departamentos que ve un usuario.';
  end if;
  return new;
end $$;
drop trigger if exists perfil_departamentos_guardia on public.profiles;
create trigger perfil_departamentos_guardia before update of departamentos_ver on public.profiles
  for each row execute function public._perfil_departamentos_guardia();

create or replace function public.pedidos_departamento(p_desde date default '2026-12-01', p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; v_desde date := greatest(coalesce(p_desde, '2026-12-01'), '2026-12-01'::date);
begin
  v_user := _usuario_activo();
  if cardinality(coalesce(v_user.departamentos_ver, '{}')) = 0 then
    raise exception 'Tu usuario no tiene departamentos asignados para ver. Consultá con el administrador.';
  end if;
  return coalesce((
    select jsonb_agg(z.j order by z.fecha desc nulls last, z.numero desc) from (
      select pi.fecha_carga as fecha, pi.numero,
        _pi_json(pi, false) || jsonb_build_object(
          'area', (select nombre from areas where id = pi.area_id),
          'transporte', (select t.nombre from pedidos_unidad pu join transportistas t on t.id = pu.transportista_id where pu.interno_id = pi.id order by pu.asignado_at desc nulls last limit 1),
          'salida_at', (select pu.salida_at from pedidos_unidad pu where pu.interno_id = pi.id order by pu.asignado_at desc nulls last limit 1),
          'entrega_at', (select pu.entrega_at from pedidos_unidad pu where pu.interno_id = pi.id order by pu.asignado_at desc nulls last limit 1),
          'departamentos', _pi_reparto_json(coalesce(nullif(pi.departamentos, '[]'::jsonb), case when pi.departamento_id is not null then jsonb_build_array(jsonb_build_object('id', pi.departamento_id, 'pct', 100)) end)),
          'mios', (select coalesce(jsonb_agg(jsonb_build_object('id', lc.id, 'nombre', lc.nombre, 'pct', d.pct)), '[]'::jsonb)
                   from (select (e->>'id')::uuid as id, (e->>'pct')::numeric as pct from jsonb_array_elements(coalesce(nullif(pi.departamentos, '[]'::jsonb), case when pi.departamento_id is not null then jsonb_build_array(jsonb_build_object('id', pi.departamento_id, 'pct', 100)) else '[]'::jsonb end)) e) d
                   join listas_contables lc on lc.id = d.id where d.id = any (v_user.departamentos_ver)),
          'costo_estimado', case when pi.estado = 'cancelado' then null else t->'subtotal' end,
          'costo_facturado', case when pi.estado = 'cancelado' then null else t->'fact'->'facturado' end,
          'costo_falta', t->'falta') as j
      from pedidos_internos pi,
           lateral (select _mov_tarifa(coalesce(pi.transportista_id, (select transportista_id from pedidos_unidad where interno_id = pi.id limit 1)),
                                       pi.fecha_carga, pi.km, case when pi.cpe is not null and pi.kg_descargados > 0 then pi.kg_descargados else pi.kg end,
                                       pi.estado = 'cancelado', 'i', pi.id::text) t) q
      where pi.fecha_carga >= v_desde and (p_hasta is null or pi.fecha_carga <= p_hasta)
        and (pi.departamento_id = any (v_user.departamentos_ver)
             or exists (select 1 from jsonb_array_elements(coalesce(pi.departamentos, '[]'::jsonb)) e where (e->>'id')::uuid = any (v_user.departamentos_ver)))
    ) z
  ), '[]'::jsonb);
end $$;
revoke execute on function public.pedidos_departamento(date, date) from public, anon;
grant execute on function public.pedidos_departamento(date, date) to authenticated;

-- Candado: permitido para solicitante y para solo vista
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/pedidos_departamento' in d) > 0 then return; end if;
  if position($q$'/rpc/crear_lugar'$q$ in d) = 0 or position($q$'/rpc/mis_viajes_historial') then$q$ in d) = 0 then
    raise exception 'migration_130: _guardia_request no tiene el texto esperado (avisale a Claude)';
  end if;
  d := replace(d, $q$'/rpc/crear_lugar'$q$, $q$'/rpc/crear_lugar', '/rpc/pedidos_departamento'$q$);
  d := replace(d, $q$'/rpc/mis_viajes_historial') then$q$, $q$'/rpc/mis_viajes_historial', '/rpc/pedidos_departamento') then$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
