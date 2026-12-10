-- migration_109: COT por orden de carga.
-- La ley pide COT para toda la mercadería que sale, entra o transita la provincia de Buenos Aires. Desde que se corre
-- esta migración, si una orden de carga tiene algún origen o destino en Buenos Aires (plantas, clientes, paradas extra,
-- traslados) o se marcó que el viaje pasa por Buenos Aires, TODOS sus remitos (de soja / maíz) necesitan COT, aunque
-- el cliente de ese remito sea de otra provincia. Los remitos emitidos antes no cambian.
-- * "El viaje pasa por Buenos Aires" (ordenes_carga.cot_transita_ba): null = sin decidir; lo marca Logística / Admin,
--   o la planta al emitir el remito (se le pregunta si nadie lo decidió). Vale para toda la orden.
-- Idempotente: se puede volver a correr.

alter table ordenes_carga add column if not exists cot_transita_ba boolean;
alter table ordenes_carga add column if not exists cot_transita_por text;
alter table ordenes_carga add column if not exists cot_transita_at timestamptz;

-- Desde cuándo rige (queda la fecha y hora en que se corre por primera vez)
insert into configuracion (clave, valor) values ('cot_por_orden_desde', to_jsonb(now()::text)) on conflict (clave) do nothing;
create or replace function public._cot_por_orden_desde() returns timestamptz language sql stable security definer set search_path = public as $$
  select coalesce((select (valor #>> '{}')::timestamptz from configuracion where clave = 'cot_por_orden_desde'), 'infinity'::timestamptz)
$$;

-- ¿La orden toca Buenos Aires (origen, destino, paradas) o se marcó que pasa por Buenos Aires?
create or replace function public._orden_toca_ba(p_orden uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from ordenes_carga o
    left join plantas po on po.id = o.planta_origen_id
    left join plantas pd on pd.id = o.planta_destino_id
    where o.id = p_orden and (
      _es_prov_ba(po.provincia) or _es_prov_ba(pd.provincia)
      or exists (select 1 from ordenes_carga_lineas l left join plantas p on p.id = l.planta_id
                 where l.orden_id = o.id and (_es_prov_ba(l.provincia) or _es_prov_ba(p.provincia)))
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(o.paradas_extra) = 'array' then o.paradas_extra else '[]'::jsonb end) e
                 where _es_prov_ba(e->>'provincia'))))
$$;
create or replace function public._orden_requiere_cot(p_orden uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select cot_transita_ba from ordenes_carga where id = p_orden), false) or _orden_toca_ba(p_orden)
$$;

-- Para la pantalla de Nuevo remito: si la orden requiere COT, y si falta decidir lo de "pasa por Buenos Aires"
create or replace function public.orden_cot_info(p_orden uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('toca_ba', _orden_toca_ba(o.id), 'transita', o.cot_transita_ba, 'transita_por', o.cot_transita_por,
                            'requiere', _orden_requiere_cot(o.id), 'rige', now() >= _cot_por_orden_desde())
  from ordenes_carga o where o.id = p_orden
$$;

-- Marcar "el viaje pasa por Buenos Aires": Logística / Admin siempre; la planta solo si nadie lo decidió y la orden es de su planta
create or replace function public.fijar_cot_transita(p_orden uuid, p_valor boolean) returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; o ordenes_carga%rowtype;
begin
  v_user := _usuario_activo();
  select * into o from ordenes_carga where id = p_orden for update;
  if not found then raise exception 'La orden no existe.'; end if;
  if v_user.rol in ('admin', 'logistica') then null;
  elsif v_user.rol = 'operador' then
    if o.cot_transita_ba is not null then raise exception 'Logística ya definió si el viaje pasa por Buenos Aires.'; end if;
    if not (o.planta_origen_id = v_user.planta_id or exists (select 1 from ordenes_carga_lineas l where l.orden_id = o.id and l.planta_id = v_user.planta_id)) then
      raise exception 'La orden no es de tu planta.';
    end if;
  else raise exception 'No tenés permiso para esto.';
  end if;
  update ordenes_carga set cot_transita_ba = p_valor, cot_transita_por = v_user.nombre, cot_transita_at = now() where id = p_orden;
end $$;

revoke execute on function public._orden_toca_ba(uuid) from public, anon;
revoke execute on function public._orden_requiere_cot(uuid) from public, anon;
revoke execute on function public._cot_por_orden_desde() from public, anon;
grant execute on function public._orden_toca_ba(uuid), public._orden_requiere_cot(uuid), public._cot_por_orden_desde() to authenticated;
revoke execute on function public.orden_cot_info(uuid) from public, anon;
grant execute on function public.orden_cot_info(uuid) to authenticated;
revoke execute on function public.fijar_cot_transita(uuid, boolean) from public, anon;
grant execute on function public.fijar_cot_transita(uuid, boolean) to authenticated;

-- COT pendientes: además de los remitos con destino u origen en Buenos Aires, los remitos (desde ahora) de órdenes que requieren COT
do $$
declare d text; n text;
begin
  d := pg_get_viewdef('v_cot_pendientes'::regclass, true);
  if position('_orden_requiere_cot' in d) > 0 then raise notice 'migration_109: v_cot_pendientes ya actualizada'; return; end if;
  n := replace(d, '(_es_prov_ba(r.cliente_provincia) OR _es_prov_ba(pl.provincia))',
    '(_es_prov_ba(r.cliente_provincia) OR _es_prov_ba(pl.provincia) OR r.orden_id IS NOT NULL AND r.created_at >= _cot_por_orden_desde() AND _orden_requiere_cot(r.orden_id))');
  if n = d then raise exception 'migration_109: v_cot_pendientes no tiene el texto esperado (avisale a Claude)'; end if;
  execute 'create or replace view v_cot_pendientes as ' || n;
end $$;

notify pgrst, 'reload schema';
