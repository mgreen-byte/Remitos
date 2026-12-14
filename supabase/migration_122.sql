-- migration_122: Stock intermedio de maíz (desgranado y calibrado, sin curar ni embolsar), bolsón por bolsón.
--  * Se carga y actualiza subiendo el Excel de existencias de Satus (hoja "Detalle": BULTO = BOLSON y PARTIDA = STINE).
--    Cada bolsón queda con su ID SIP, N°, kg, calibre, batch, híbrido, formato, campaña, campo y lote de campo.
--    Lote = CALIBRE - BATCH (ej. "R4C - E0064").
--  * Al subir el archivo de una planta: entran los bolsones nuevos, se actualizan los que cambiaron y los que ya no
--    figuran se dan de baja (queda registrado). Los que estén en tránsito no se tocan.
--  * Suben el archivo: Admin y Logística. Ven: además, Solo vista y la planta.
--  * Si corriste la migration_121 (versión anterior, descartada), esta la limpia.
-- Idempotente: se puede volver a correr.

-- Limpieza de la versión anterior (migration_121), solo si quedó vacía
do $$
declare v_hay boolean;
begin
  drop function if exists public.embolsar(uuid, numeric, numeric, jsonb, text, date);
  drop function if exists public.bigbags_alta(uuid, uuid, text, jsonb, text);
  drop function if exists public.bigbag_ajustar(uuid, numeric, boolean, text);
  drop function if exists public._bb_mov_lote(uuid, uuid, text, numeric, text);
  drop function if exists public._bb_operador();
  if to_regclass('public.embolses') is not null then
    execute 'select exists (select 1 from embolses)' into v_hay;
    if not v_hay then drop table embolses; drop sequence if exists embolses_seq; end if;
  end if;
  if to_regclass('public.bigbags') is not null then
    execute 'select exists (select 1 from bigbags)' into v_hay;
    if not v_hay then drop table if exists bigbags_log; drop table bigbags; end if;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'productos' and column_name = 'granel') then
    execute 'select exists (select 1 from productos where granel)' into v_hay;
    if not v_hay then alter table productos drop column granel; end if;
  end if;
end $$;

create table if not exists intermedio_importes (
  id uuid primary key default gen_random_uuid(),
  planta_id uuid not null references plantas (id),
  archivo text,
  nuevos int not null default 0,
  cambiados int not null default 0,
  bajas int not null default 0,
  total int not null default 0,
  kg numeric(14, 2) not null default 0,
  por text,
  at timestamptz not null default now()
);

create table if not exists intermedio_bolsones (
  id uuid primary key default gen_random_uuid(),
  planta_id uuid not null references plantas (id),
  id_sip text not null unique,
  letra text,
  numero text,
  kg numeric(12, 2) not null check (kg >= 0),
  calibre text,
  batch text,
  lote text not null,
  hibrido text not null,
  formato text,
  cup text,
  campania text,
  campo text,
  lote_campo text,
  estado text not null default 'stock' check (estado in ('stock', 'transito', 'baja')),
  remito_id uuid references remitos (id),
  import_id uuid references intermedio_importes (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists intermedio_bolsones_planta on intermedio_bolsones (planta_id, estado);

create table if not exists intermedio_log (
  id uuid primary key default gen_random_uuid(),
  bolson_id uuid not null references intermedio_bolsones (id) on delete cascade,
  tipo text not null,            -- alta / cambio / baja / reingreso
  detalle text,
  import_id uuid references intermedio_importes (id),
  por text,
  at timestamptz not null default now()
);
create index if not exists intermedio_log_bolson on intermedio_log (bolson_id, at);

do $do$
declare t text;
begin
  foreach t in array array['intermedio_importes', 'intermedio_bolsones', 'intermedio_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "%s: ver" on %I', t, t);
  end loop;
end $do$;
create policy "intermedio_bolsones: ver" on intermedio_bolsones for select to authenticated
  using (is_admin() or es_logistica() or exists (select 1 from profiles where id = auth.uid() and rol = 'consulta' and activo) or _es_mi_planta(planta_id));
create policy "intermedio_importes: ver" on intermedio_importes for select to authenticated
  using (is_admin() or es_logistica() or exists (select 1 from profiles where id = auth.uid() and rol = 'consulta' and activo) or _es_mi_planta(planta_id));
create policy "intermedio_log: ver" on intermedio_log for select to authenticated
  using (exists (select 1 from intermedio_bolsones b where b.id = bolson_id));

-- Sube el Excel de una planta. p_filas = [{id_sip, letra, numero, kg, calibre, batch, hibrido, formato, cup, campania, campo, lote_campo}]
-- p_aplicar = false: solo devuelve qué cambiaría (vista previa). true: lo aplica.
create or replace function public.intermedio_importar(p_planta uuid, p_filas jsonb, p_archivo text, p_aplicar boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; r jsonb; v_imp uuid; b intermedio_bolsones%rowtype;
  v_sip text; v_kg numeric; v_cal text; v_bat text; v_lote text; v_hib text;
  v_nuevos jsonb := '[]'::jsonb; v_cambios jsonb := '[]'::jsonb; v_bajas jsonb := '[]'::jsonb; v_cambio text;
  v_sips text[] := '{}'; v_tot int := 0; v_kgtot numeric := 0;
begin
  select * into v_user from profiles where id = auth.uid() and activo;
  if v_user.id is null or v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Admin y Logística pueden actualizar el stock intermedio.'; end if;
  if not exists (select 1 from plantas where id = p_planta) then raise exception 'Elegí la planta.'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Archivo inválido.'; end if;
  if p_aplicar then
    insert into intermedio_importes (planta_id, archivo, por) values (p_planta, left(p_archivo, 200), v_user.nombre) returning id into v_imp;
  end if;

  for r in select * from jsonb_array_elements(p_filas) loop
    v_sip := btrim(coalesce(r->>'id_sip', ''));
    if v_sip = '' then continue; end if;
    if v_sip = any (v_sips) then raise exception 'El ID SIP % está repetido en el archivo.', v_sip; end if;
    v_sips := v_sips || v_sip;
    v_kg := case when coalesce(r->>'kg', '') ~ '^\d+(\.\d+)?$' then (r->>'kg')::numeric end;
    if v_kg is null then raise exception 'El bolsón % no tiene kg válidos.', v_sip; end if;
    v_cal := nullif(upper(btrim(coalesce(r->>'calibre', ''))), '');
    v_bat := nullif(upper(btrim(coalesce(r->>'batch', ''))), '');
    v_lote := coalesce(v_cal, '?') || ' - ' || coalesce(v_bat, '?');
    v_hib := coalesce(nullif(upper(btrim(coalesce(r->>'hibrido', ''))), ''), '?');
    v_tot := v_tot + 1; v_kgtot := v_kgtot + v_kg;
    select * into b from intermedio_bolsones where id_sip = v_sip;
    if b.id is null then
      v_nuevos := v_nuevos || jsonb_build_array(jsonb_build_object('id_sip', v_sip, 'lote', v_lote, 'hibrido', v_hib, 'kg', v_kg));
      if p_aplicar then
        insert into intermedio_bolsones (planta_id, id_sip, letra, numero, kg, calibre, batch, lote, hibrido, formato, cup, campania, campo, lote_campo, import_id)
        values (p_planta, v_sip, nullif(btrim(r->>'letra'), ''), nullif(btrim(r->>'numero'), ''), v_kg, v_cal, v_bat, v_lote, v_hib,
                nullif(btrim(r->>'formato'), ''), nullif(btrim(r->>'cup'), ''), nullif(btrim(r->>'campania'), ''), nullif(btrim(r->>'campo'), ''), nullif(btrim(r->>'lote_campo'), ''), v_imp)
        returning * into b;
        insert into intermedio_log (bolson_id, tipo, detalle, import_id, por) values (b.id, 'alta', format('%s kg · %s', v_kg, v_lote), v_imp, v_user.nombre);
      end if;
    else
      if b.estado = 'transito' then continue; end if;
      v_cambio := concat_ws(' · ',
        case when b.planta_id <> p_planta then 'cambió de planta' end,
        case when b.estado = 'baja' then 'vuelve a figurar' end,
        case when b.kg <> v_kg then format('kg %s → %s', b.kg, v_kg) end,
        case when b.lote <> v_lote then format('lote %s → %s', b.lote, v_lote) end,
        case when b.hibrido <> v_hib then format('híbrido %s → %s', b.hibrido, v_hib) end);
      if v_cambio <> '' then
        v_cambios := v_cambios || jsonb_build_array(jsonb_build_object('id_sip', v_sip, 'lote', v_lote, 'hibrido', v_hib, 'kg', v_kg, 'cambio', v_cambio));
        if p_aplicar then
          update intermedio_bolsones set planta_id = p_planta, estado = 'stock', kg = v_kg, calibre = v_cal, batch = v_bat, lote = v_lote, hibrido = v_hib,
            letra = nullif(btrim(r->>'letra'), ''), numero = nullif(btrim(r->>'numero'), ''), formato = nullif(btrim(r->>'formato'), ''), cup = nullif(btrim(r->>'cup'), ''),
            campania = nullif(btrim(r->>'campania'), ''), campo = nullif(btrim(r->>'campo'), ''), lote_campo = nullif(btrim(r->>'lote_campo'), ''),
            import_id = v_imp, updated_at = now()
          where id = b.id;
          insert into intermedio_log (bolson_id, tipo, detalle, import_id, por) values (b.id, case when b.estado = 'baja' then 'reingreso' else 'cambio' end, v_cambio, v_imp, v_user.nombre);
        end if;
      end if;
    end if;
  end loop;

  -- Los que están en stock en la planta y ya no figuran en el archivo
  for b in select * from intermedio_bolsones where planta_id = p_planta and estado = 'stock' and not (id_sip = any (v_sips)) loop
    v_bajas := v_bajas || jsonb_build_array(jsonb_build_object('id_sip', b.id_sip, 'lote', b.lote, 'hibrido', b.hibrido, 'kg', b.kg));
    if p_aplicar then
      update intermedio_bolsones set estado = 'baja', import_id = v_imp, updated_at = now() where id = b.id;
      insert into intermedio_log (bolson_id, tipo, detalle, import_id, por) values (b.id, 'baja', format('No figura en el archivo %s', coalesce(p_archivo, '')), v_imp, v_user.nombre);
    end if;
  end loop;

  if p_aplicar then
    update intermedio_importes set nuevos = jsonb_array_length(v_nuevos), cambiados = jsonb_array_length(v_cambios), bajas = jsonb_array_length(v_bajas), total = v_tot, kg = v_kgtot where id = v_imp;
  end if;
  return jsonb_build_object('total', v_tot, 'kg', v_kgtot, 'nuevos', v_nuevos, 'cambios', v_cambios, 'bajas', v_bajas, 'aplicado', p_aplicar);
end $$;
revoke execute on function public.intermedio_importar(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.intermedio_importar(uuid, jsonb, text, boolean) to authenticated;

notify pgrst, 'reload schema';
