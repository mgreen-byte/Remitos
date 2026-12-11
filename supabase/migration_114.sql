-- migration_114: Calidad — PG / CT, actualizar partidas desde un archivo e historial de cambios
-- * calidad_valores: PG (poder germinativo) y CT (cold test) por producto + lote. Solo Admin y Logística (RLS).
-- * calidad_log: + origen ('manual' | 'archivo'), archivo, PG y CT antes / después. Lo ven solo Admin y Logística.
-- * calidad_desde_archivo(p_archivo, p_filas [{producto_id, lote, estado, pg, ct}]) y calidad_valores_set (a mano).
-- Idempotente.

create table if not exists public.calidad_valores (
  producto_id uuid not null references public.productos(id),
  lote_key text not null,
  pg numeric(5,1) check (pg is null or (pg >= 0 and pg <= 100)),
  ct numeric(5,1) check (ct is null or (ct >= 0 and ct <= 100)),
  updated_at timestamptz not null default now(),
  updated_por_nombre text,
  primary key (producto_id, lote_key)
);
alter table public.calidad_valores enable row level security;
drop policy if exists calidad_valores_select on public.calidad_valores;
create policy calidad_valores_select on public.calidad_valores for select to authenticated using (_es_admin_o_logistica());

alter table public.calidad_log add column if not exists origen text not null default 'manual';
alter table public.calidad_log add column if not exists archivo text;
alter table public.calidad_log add column if not exists pg_antes numeric(5,1);
alter table public.calidad_log add column if not exists pg_despues numeric(5,1);
alter table public.calidad_log add column if not exists ct_antes numeric(5,1);
alter table public.calidad_log add column if not exists ct_despues numeric(5,1);
alter table public.calidad_log add column if not exists cambia_valores boolean not null default false;
create index if not exists calidad_log_fecha on public.calidad_log (created_at desc);
drop policy if exists calidad_log_select on public.calidad_log;
create policy calidad_log_select on public.calidad_log for select to authenticated using (_es_admin_o_logistica());

-- El cambio a mano de estado (pantalla Calidad) queda marcado como "manual"
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.cambiar_calidad_lote(uuid,text,text)'::regprocedure);
  if position('app.calidad_origen' in d) > 0 then return; end if;
  n := replace(d,
    $a$insert into calidad_log (producto_id, lote_key, estado_anterior, estado_nuevo, usuario_nombre)
  values (p_producto, v_key, v_ant, p_estado, v_nom);$a$,
    $a$insert into calidad_log (producto_id, lote_key, estado_anterior, estado_nuevo, usuario_nombre, origen, archivo)
  values (p_producto, v_key, v_ant, p_estado, v_nom,
          coalesce(nullif(current_setting('app.calidad_origen', true), ''), 'manual'), nullif(current_setting('app.calidad_archivo', true), ''));$a$);
  if n = d then raise exception 'migration_114: cambiar_calidad_lote no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

-- Aplica estado y/o PG / CT a un lote y deja UNA fila en el historial con lo que cambió.
-- p_estado null = no cambia el estado; p_pg / p_ct null = no cambia ese valor (p_borrar_* = true lo deja vacío).
create or replace function public._calidad_aplicar(p_producto uuid, p_lote text, p_estado text, p_pg numeric, p_ct numeric,
  p_origen text, p_archivo text, p_borrar_pg boolean default false, p_borrar_ct boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_key text := upper(btrim(coalesce(p_lote, ''))); v_nom text; v_est text; v_pg numeric; v_ct numeric;
  n_est text; n_pg numeric; n_ct numeric; v_cv boolean;
begin
  if p_estado is not null and p_estado not in ('aprobado','pre_inspeccion','pre_inspeccion_datos','no_aprobado') then raise exception 'Estado de calidad inválido'; end if;
  if (p_pg is not null and (p_pg < 0 or p_pg > 100)) or (p_ct is not null and (p_ct < 0 or p_ct > 100)) then raise exception 'PG y CT van de 0 a 100 (lote %).', v_key; end if;
  if not exists (select 1 from lotes where producto_id = p_producto and upper(btrim(lote)) = v_key) then return false; end if;
  select nombre into v_nom from profiles where id = auth.uid();
  select estado into v_est from calidad_lotes where producto_id = p_producto and lote_key = v_key for update;
  select pg, ct into v_pg, v_ct from calidad_valores where producto_id = p_producto and lote_key = v_key for update;
  n_est := coalesce(p_estado, v_est, 'aprobado');
  n_pg := case when p_borrar_pg then null else coalesce(p_pg, v_pg) end;
  n_ct := case when p_borrar_ct then null else coalesce(p_ct, v_ct) end;
  v_cv := n_pg is distinct from v_pg or n_ct is distinct from v_ct;
  if n_est is not distinct from coalesce(v_est, 'aprobado') and not v_cv then return false; end if;
  if n_est is distinct from coalesce(v_est, 'aprobado') then
    insert into calidad_lotes (producto_id, lote_key, estado, updated_at, updated_por_nombre) values (p_producto, v_key, n_est, now(), v_nom)
    on conflict (producto_id, lote_key) do update set estado = excluded.estado, updated_at = now(), updated_por_nombre = v_nom;
  end if;
  if v_cv then
    insert into calidad_valores (producto_id, lote_key, pg, ct, updated_at, updated_por_nombre) values (p_producto, v_key, n_pg, n_ct, now(), v_nom)
    on conflict (producto_id, lote_key) do update set pg = excluded.pg, ct = excluded.ct, updated_at = now(), updated_por_nombre = v_nom;
  end if;
  insert into calidad_log (producto_id, lote_key, estado_anterior, estado_nuevo, usuario_nombre, origen, archivo, pg_antes, pg_despues, ct_antes, ct_despues, cambia_valores)
  values (p_producto, v_key, coalesce(v_est, 'aprobado'), n_est, v_nom, p_origen, p_archivo, v_pg, n_pg, v_ct, n_ct, v_cv);
  return true;
end $$;
revoke execute on function public._calidad_aplicar(uuid, text, text, numeric, numeric, text, text, boolean, boolean) from public, anon, authenticated;

create or replace function public.calidad_desde_archivo(p_archivo text, p_filas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare f jsonb; v_n integer := 0;
begin
  if not _es_admin_o_logistica() then raise exception 'Solo administración o logística pueden cambiar el estado de calidad'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato inválido'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    if _calidad_aplicar((f->>'producto_id')::uuid, f->>'lote', nullif(f->>'estado', ''), nullif(f->>'pg', '')::numeric, nullif(f->>'ct', '')::numeric,
                        'archivo', left(coalesce(nullif(btrim(p_archivo), ''), 'archivo'), 200)) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- PG / CT a mano (vacío = borrar el valor)
create or replace function public.calidad_valores_set(p_producto uuid, p_lote text, p_pg numeric, p_ct numeric)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not _es_admin_o_logistica() then raise exception 'Solo administración o logística pueden cargar PG y CT'; end if;
  return _calidad_aplicar(p_producto, p_lote, null, p_pg, p_ct, 'manual', null, p_pg is null, p_ct is null);
end $$;

revoke execute on function public.calidad_desde_archivo(text, jsonb), public.calidad_valores_set(uuid, text, numeric, numeric) from public, anon;
grant execute on function public.calidad_desde_archivo(text, jsonb), public.calidad_valores_set(uuid, text, numeric, numeric) to authenticated;
notify pgrst, 'reload schema';
