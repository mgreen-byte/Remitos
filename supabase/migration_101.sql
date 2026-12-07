-- migration_101: "Mis choferes" de cada transporte (portal).
-- * Tabla transporte_choferes: qué choferes usa cada transporte, con sus últimas patentes y tipo de equipo.
--   Se arranca con el historial (órdenes y pedidos internos) y se completa sola cada vez que se carga una unidad.
-- * El transporte ve SOLO sus choferes (no toda la base). Puede cargarlos de antemano, corregirlos o sacarlos de su lista.
-- * La base de choferes sigue siendo una sola (por CUIL/DNI): si el CUIL ya existe, se usa ese chofer.
-- Idempotente: se puede volver a correr.

create table if not exists transporte_choferes (
  transportista_id uuid not null references transportistas(id) on delete cascade,
  chofer_id uuid not null references choferes(id) on delete cascade,
  chasis text,
  acoplado text,
  tipo_equipo text,
  ultimo_uso timestamptz not null default now(),
  primary key (transportista_id, chofer_id)
);
alter table transporte_choferes enable row level security;
drop policy if exists "transporte_choferes: lectura" on transporte_choferes;
create policy "transporte_choferes: lectura" on transporte_choferes for select using (is_admin() or es_logistica());

-- Historial: órdenes y pedidos internos con transporte y chofer
insert into transporte_choferes (transportista_id, chofer_id, chasis, acoplado, tipo_equipo, ultimo_uso)
select distinct on (t, c) t, c, chasis, acoplado, tipo, at from (
  select o.transportista_id t, o.chofer_id c, o.chasis, o.acoplado, coalesce(pu.tipo_equipo, o.tipo_unidad) tipo, coalesce(o.transporte_at, o.created_at) at
    from ordenes_carga o left join pedidos_unidad pu on pu.orden_id = o.id
   where o.transportista_id is not null and o.chofer_id is not null
  union all
  select pi.transportista_id, pi.chofer_id, pi.chasis, pi.acoplado, coalesce(pu.tipo_equipo, pi.tipo_unidad), pi.created_at
    from pedidos_internos pi left join pedidos_unidad pu on pu.interno_id = pi.id
   where pi.transportista_id is not null and pi.chofer_id is not null
) h order by t, c, at desc
on conflict (transportista_id, chofer_id) do nothing;

-- Se completa solo cuando una orden o un pedido interno queda con transporte + chofer
create or replace function public._tc_registrar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.transportista_id is not null and new.chofer_id is not null
     and (tg_op = 'INSERT' or new.chofer_id is distinct from old.chofer_id or new.transportista_id is distinct from old.transportista_id
          or new.chasis is distinct from old.chasis or new.acoplado is distinct from old.acoplado) then
    insert into transporte_choferes (transportista_id, chofer_id, chasis, acoplado, ultimo_uso)
    values (new.transportista_id, new.chofer_id, nullif(new.chasis, ''), nullif(new.acoplado, ''), now())
    on conflict (transportista_id, chofer_id) do update
      set chasis = coalesce(excluded.chasis, transporte_choferes.chasis), acoplado = coalesce(excluded.acoplado, transporte_choferes.acoplado), ultimo_uso = now();
  end if;
  return new;
end $$;
drop trigger if exists tc_registrar on ordenes_carga;
create trigger tc_registrar after insert or update of transportista_id, chofer_id, chasis, acoplado on ordenes_carga for each row execute function _tc_registrar();
drop trigger if exists tc_registrar on pedidos_internos;
create trigger tc_registrar after insert or update of transportista_id, chofer_id, chasis, acoplado on pedidos_internos for each row execute function _tc_registrar();
-- Tipo de equipo: lo toma del pedido aceptado
create or replace function public._tc_tipo()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_c uuid;
begin
  if new.tipo_equipo is null or new.transportista_id is null then return new; end if;
  v_c := coalesce((select chofer_id from ordenes_carga where id = new.orden_id), (select chofer_id from pedidos_internos where id = new.interno_id));
  if v_c is not null then
    update transporte_choferes set tipo_equipo = new.tipo_equipo where transportista_id = new.transportista_id and chofer_id = v_c;
  end if;
  return new;
end $$;
drop trigger if exists tc_tipo on pedidos_unidad;
create trigger tc_tipo after insert or update of tipo_equipo on pedidos_unidad for each row execute function _tc_tipo();

-- Portal: mis choferes (de mis razones sociales). Admin/Logística: p_transportista para ver los de uno.
create or replace function public.mis_choferes(p_transportista uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('chofer_id', c.id, 'nombre', c.nombre, 'dni', c.dni, 'telefono', c.telefono,
           'chasis', tc.chasis, 'acoplado', tc.acoplado, 'tipo_equipo', tc.tipo_equipo, 'ultimo_uso', tc.ultimo_uso,
           'transportista_id', tc.transportista_id, 'transporte', t.nombre) order by c.nombre), '[]'::jsonb)
  from transporte_choferes tc join choferes c on c.id = tc.chofer_id join transportistas t on t.id = tc.transportista_id
  where (tc.transportista_id = any (_mis_transportistas()) and p_transportista is null)
     or (p_transportista is not null and tc.transportista_id = p_transportista
         and (p_transportista = any (_mis_transportistas()) or is_admin() or es_logistica()))
$$;

-- Portal: cargar / corregir un chofer de mi lista (por CUIL/DNI; si ya existe en la base se usa ese)
create or replace function public.guardar_mi_chofer(p_transportista uuid, p_nombre text, p_doc text, p_tel text default null,
  p_chasis text default null, p_acoplado text default null, p_tipo_equipo text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_doc text := regexp_replace(coalesce(p_doc, ''), '\D', '', 'g'); v_tel text := nullif(btrim(coalesce(p_tel, '')), '');
  v_ch text := upper(regexp_replace(coalesce(p_chasis, ''), '[^A-Za-z0-9]', '', 'g')); v_ac text := upper(regexp_replace(coalesce(p_acoplado, ''), '[^A-Za-z0-9]', '', 'g')); v_id uuid;
begin
  select * into v_user from profiles where id = auth.uid() and activo;
  if v_user.id is null then raise exception 'Sesión vencida. Volvé a ingresar.'; end if;
  if not (p_transportista = any (_mis_transportistas()) or v_user.rol in ('admin', 'logistica')) then raise exception 'No podés cargar choferes de ese transporte.'; end if;
  if coalesce(length(btrim(p_nombre)), 0) < 3 then raise exception 'Indicá el nombre del chofer.'; end if;
  if v_doc !~ '^([0-9]{11}|[0-9]{7,8})$' then raise exception 'El CUIL del chofer tiene que tener 11 dígitos (o el DNI 7 u 8).'; end if;
  if v_tel is not null and length(regexp_replace(v_tel, '\D', '', 'g')) not between 8 and 15 then raise exception 'El celular tiene que ir con característica (ej. 3462 15 123456), o dejalo vacío.'; end if;
  select id into v_id from choferes where dni = v_doc
    or (length(v_doc) = 11 and dni = substr(v_doc, 3, 8)) or (length(dni) = 11 and length(v_doc) between 7 and 8 and substr(dni, 3, 8) = lpad(v_doc, 8, '0'))
    order by (dni = v_doc) desc limit 1;
  if v_id is null then
    insert into choferes (nombre, dni, telefono, chasis, acoplado, creado_por_nombre)
    values (upper(btrim(p_nombre)), v_doc, v_tel, nullif(v_ch, ''), nullif(v_ac, ''), v_user.nombre) returning id into v_id;
  else
    update choferes set nombre = upper(btrim(p_nombre)), telefono = coalesce(v_tel, telefono),
           dni = case when length(v_doc) = 11 then v_doc else dni end,
           modificado_por_nombre = v_user.nombre, modificado_at = now() where id = v_id;
  end if;
  insert into transporte_choferes (transportista_id, chofer_id, chasis, acoplado, tipo_equipo, ultimo_uso)
  values (p_transportista, v_id, nullif(v_ch, ''), nullif(v_ac, ''), nullif(btrim(coalesce(p_tipo_equipo, '')), ''), now())
  on conflict (transportista_id, chofer_id) do update
    set chasis = excluded.chasis, acoplado = excluded.acoplado, tipo_equipo = coalesce(excluded.tipo_equipo, transporte_choferes.tipo_equipo);
  return v_id;
end $$;

-- Portal: sacar un chofer de mi lista (no lo borra de la base)
create or replace function public.quitar_mi_chofer(p_transportista uuid, p_chofer uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (p_transportista = any (_mis_transportistas()) or is_admin() or es_logistica()) then raise exception 'No podés modificar choferes de ese transporte.'; end if;
  delete from transporte_choferes where transportista_id = p_transportista and chofer_id = p_chofer;
end $$;

revoke execute on function public._tc_registrar(), public._tc_tipo() from public, anon, authenticated;
revoke execute on function public.mis_choferes(uuid), public.guardar_mi_chofer(uuid, text, text, text, text, text, text), public.quitar_mi_chofer(uuid, uuid) from public, anon;
grant execute on function public.mis_choferes(uuid), public.guardar_mi_chofer(uuid, text, text, text, text, text, text), public.quitar_mi_chofer(uuid, uuid) to authenticated;

-- Candado del portal: las tres funciones nuevas
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/rpc/mis_choferes' in d) > 0 then raise notice 'migration_101: candado ya actualizado'; return; end if;
  n := replace(d, $a$'/rpc/marcar_parada', '/rpc/marcas_viajes')$a$, $a$'/rpc/marcar_parada', '/rpc/marcas_viajes', '/rpc/mis_choferes', '/rpc/guardar_mi_chofer', '/rpc/quitar_mi_chofer')$a$);
  if n = d then raise exception 'migration_101: no se pudo actualizar el candado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
