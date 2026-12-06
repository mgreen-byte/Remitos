-- migration_97: COT automático de ARBA — registro de envíos y carga del COT que devuelve ARBA.
-- * Tabla cot_envios: cada intento de pedir COT (archivo enviado, respuesta de ARBA, ok o errores).
-- * cot_arba_preparar(remito): controla permisos (Admin, Logística, Planta del remito) y da el número de secuencia del archivo.
-- * cot_arba_registrar(...): guarda el intento y, si ARBA dio el COT, lo carga en el remito (igual que cargarlo a mano).
-- Idempotente: se puede volver a correr.

create table if not exists cot_envios (
  id uuid primary key default gen_random_uuid(),
  remito_id uuid not null references remitos(id) on delete cascade,
  cuit_empresa text not null,
  archivo_nombre text not null,
  archivo text not null,
  ok boolean not null default false,
  cot text,
  respuesta text,
  errores jsonb,
  automatico boolean not null default false,
  usuario_id uuid references profiles(id),
  usuario_nombre text,
  created_at timestamptz not null default now()
);
create index if not exists cot_envios_remito on cot_envios (remito_id, created_at desc);
create index if not exists cot_envios_dia on cot_envios (cuit_empresa, created_at);
alter table cot_envios enable row level security;
drop policy if exists "cot_envios: lectura" on cot_envios;
create policy "cot_envios: lectura" on cot_envios for select using (
  puede_ver_todo() or exists (select 1 from remitos r where r.id = remito_id and r.planta_id = mi_planta())
);

-- Quién puede pedir COT de un remito: Admin y Logística todos; Planta solo los suyos
create or replace function public._cot_arba_puede(p_remito uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles u join remitos r on r.id = p_remito
    where u.id = auth.uid() and u.activo
      and (u.rol in ('admin', 'logistica') or (u.rol = 'operador' and r.planta_id = u.planta_id))
  )
$$;

create or replace function public.cot_arba_preparar(p_remito uuid, p_cuit text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r remitos%rowtype; v_sec int;
begin
  if auth.uid() is null then raise exception 'Sesión vencida. Volvé a ingresar.'; end if;
  if not _cot_arba_puede(p_remito) then raise exception 'No podés pedir COT de este remito.'; end if;
  select * into r from remitos where id = p_remito;
  if r.estado in ('anulado', 'rechazado') then raise exception 'El remito está anulado o rechazado.'; end if;
  if r.cot_id is not null or nullif(trim(coalesce(r.cot, '')), '') is not null then raise exception 'El remito ya tiene COT (%).', coalesce(r.cot, ''); end if;
  perform pg_advisory_xact_lock(hashtext('cot_arba|' || p_cuit));
  select count(*) + 1 into v_sec from cot_envios
    where cuit_empresa = p_cuit and (created_at at time zone 'America/Argentina/Buenos_Aires')::date = _hoy_ar();
  return jsonb_build_object('secuencia', v_sec);
end $$;

create or replace function public.cot_arba_registrar(p_remito uuid, p_cuit text, p_nombre text, p_archivo text, p_ok boolean,
  p_cot text, p_respuesta text, p_errores jsonb, p_monto numeric, p_detalle jsonb, p_automatico boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; r remitos%rowtype; v_cot text := upper(trim(coalesce(p_cot, ''))); v_id uuid;
begin
  if not _cot_arba_puede(p_remito) then raise exception 'No podés pedir COT de este remito.'; end if;
  select * into v_user from profiles where id = auth.uid();
  insert into cot_envios (remito_id, cuit_empresa, archivo_nombre, archivo, ok, cot, respuesta, errores, automatico, usuario_id, usuario_nombre)
  values (p_remito, p_cuit, p_nombre, p_archivo, coalesce(p_ok, false) and v_cot <> '', nullif(v_cot, ''), left(p_respuesta, 20000), p_errores, coalesce(p_automatico, false), v_user.id, v_user.nombre);
  if not (coalesce(p_ok, false) and v_cot <> '') then return jsonb_build_object('ok', false); end if;
  perform set_config('app.oc_interno', '1', true); -- Logística puede cargar el COT que devuelve ARBA
  select * into r from remitos where id = p_remito for update;
  if r.cot_id is not null or nullif(trim(coalesce(r.cot, '')), '') is not null then
    return jsonb_build_object('ok', true, 'cot', v_cot, 'aviso', 'El remito ya tenía COT ' || coalesce(r.cot, '') || '; quedó registrado el de ARBA en el historial de envíos.');
  end if;
  select id into v_id from cots where codigo = v_cot;
  if v_id is null then
    insert into cots (codigo, planta_id, precio_kg, monto_total, detalle, usuario_id, usuario_nombre)
    values (v_cot, r.planta_id, null, coalesce(p_monto, 0), p_detalle, v_user.id, v_user.nombre || ' (ARBA automático)')
    returning id into v_id;
  end if;
  update remitos set cot_id = v_id, cot = v_cot where id = p_remito;
  return jsonb_build_object('ok', true, 'cot', v_cot);
end $$;

revoke execute on function public._cot_arba_puede(uuid) from public, anon;
revoke execute on function public.cot_arba_preparar(uuid, text), public.cot_arba_registrar(uuid, text, text, text, boolean, text, text, jsonb, numeric, jsonb, boolean) from public, anon;
grant execute on function public.cot_arba_preparar(uuid, text), public.cot_arba_registrar(uuid, text, text, text, boolean, text, text, jsonb, numeric, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
