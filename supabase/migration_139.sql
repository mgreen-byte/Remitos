-- migration_139: Módulo "Insumos agronómicos" — etapa 1 (usuarios del módulo + maestros)
--
-- * Rol nuevo "insumos" (usuarios que solo usan el módulo) con su área (ins_area_id) y su rol en el módulo
--   (ins_rol: operario / encargado / supervisor).
-- * Administrador: maneja todo el módulo (maestros incluidos). Logística: entra solo si tiene el tilde
--   "Accede a Insumos" (ins_acceso) y no ve ni edita los maestros.
-- * Los usuarios "insumos" solo pueden tocar las tablas y funciones ins_* (candado _guardia_request).
-- * Maestros: áreas, depósitos, categorías (con su cuenta contable), insumos, proveedores, campañas,
--   cultivos, estadios de cultivo (por área y cultivo), campos y lotes por campaña con su reparto contable.
-- Logística no cambia.

-- ───────── Usuarios del módulo ─────────
alter table public.profiles drop constraint if exists profiles_rol_check;
alter table public.profiles add constraint profiles_rol_check
  check (rol = any (array['admin', 'operador', 'consulta', 'logistica', 'transportista', 'solicitante', 'insumos']));

alter table public.profiles add column if not exists ins_acceso boolean not null default false;

-- Maneja el módulo (maestros, reparto contable): solo Administrador
create or replace function public.ins_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and activo and rol = 'admin')
$$;

-- Ve todas las áreas: Administrador y Logística con el tilde
create or replace function public.ins_ve_todo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and activo and (rol = 'admin' or (rol = 'logistica' and ins_acceso)))
$$;

-- Entra al módulo: Administrador, Logística con el tilde y los usuarios "insumos"
create or replace function public.ins_acceso() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and activo and (rol in ('admin', 'insumos') or (rol = 'logistica' and ins_acceso)))
$$;

-- ───────── Maestros ─────────
create table if not exists public.ins_areas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  gestiona_central boolean not null default false, -- su encargado recibe las OC y arma los traslados (Agronomía)
  activa boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists ins_area_id uuid references public.ins_areas(id) on delete set null;
alter table public.profiles add column if not exists ins_rol text;
alter table public.profiles drop constraint if exists profiles_ins_rol_check;
alter table public.profiles add constraint profiles_ins_rol_check check (ins_rol is null or ins_rol in ('operario', 'encargado', 'supervisor'));

create or replace function public.ins_mi_area() returns uuid
language sql stable security definer set search_path = public as $$
  select ins_area_id from profiles where id = auth.uid() and activo and rol = 'insumos'
$$;

create table if not exists public.ins_depositos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  nombre_contable text,
  area_id uuid references public.ins_areas(id) on delete restrict,
  es_central boolean not null default false, -- depósito de agroquímicos: recibe las OC
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  constraint ins_depositos_area_o_central check (es_central or area_id is not null)
);
create unique index if not exists ins_depositos_un_central on public.ins_depositos ((true)) where es_central;

create table if not exists public.ins_categorias (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  cuenta_id uuid references public.listas_contables(id) on delete restrict,
  activa boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ins_insumos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  categoria_id uuid not null references public.ins_categorias(id) on delete restrict,
  unidad text not null,
  codigo text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ins_proveedores (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  cuit text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ins_campanias (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (nombre ~ '^[0-9]{2}/[0-9]{2}$'),
  activa boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ins_cultivos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ins_estadios (
  id uuid primary key default gen_random_uuid(),
  area_id uuid not null references public.ins_areas(id) on delete restrict,
  cultivo_id uuid not null references public.ins_cultivos(id) on delete restrict,
  nombre text not null,
  orden integer not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (area_id, cultivo_id, nombre)
);

-- Campo / lote fijo (nombre y área) …
create table if not exists public.ins_campos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  area_id uuid not null references public.ins_areas(id) on delete restrict,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (area_id, nombre)
);

-- … y su versión de cada campaña (cultivo, superficie, subsidiaria y reparto contable)
create table if not exists public.ins_lotes (
  id uuid primary key default gen_random_uuid(),
  campo_id uuid not null references public.ins_campos(id) on delete restrict,
  campania_id uuid not null references public.ins_campanias(id) on delete restrict,
  cultivo_id uuid not null references public.ins_cultivos(id) on delete restrict,
  superficie_ha numeric(12, 2) not null check (superficie_ha > 0),
  subsidiaria_id uuid not null references public.listas_contables(id) on delete restrict,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campo_id, campania_id)
);

create table if not exists public.ins_lote_imputaciones (
  id uuid primary key default gen_random_uuid(),
  lote_id uuid not null references public.ins_lotes(id) on delete cascade,
  departamento_id uuid not null references public.listas_contables(id) on delete restrict,
  clase_id uuid not null references public.listas_contables(id) on delete restrict,
  porcentaje numeric(5, 2) not null check (porcentaje > 0 and porcentaje <= 100),
  unique (lote_id, departamento_id, clase_id)
);

-- ───────── Permisos (RLS) ─────────
-- Maestros generales: los ven los usuarios del módulo; los edita solo Administración.
do $$
declare t text;
begin
  foreach t in array array['ins_areas', 'ins_depositos', 'ins_categorias', 'ins_insumos', 'ins_proveedores', 'ins_campanias', 'ins_cultivos', 'ins_estadios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_lectura', t);
    execute format('drop policy if exists %I on public.%I', t || '_edicion', t);
    execute format('create policy %I on public.%I for select using (ins_acceso())', t || '_lectura', t);
    execute format('create policy %I on public.%I for all using (ins_gestor()) with check (ins_gestor())', t || '_edicion', t);
  end loop;
end $$;

-- Campos y lotes: cada usuario del módulo ve solo los de su área.
alter table public.ins_campos enable row level security;
drop policy if exists ins_campos_lectura on public.ins_campos;
drop policy if exists ins_campos_edicion on public.ins_campos;
create policy ins_campos_lectura on public.ins_campos for select using (ins_ve_todo() or area_id = ins_mi_area());
create policy ins_campos_edicion on public.ins_campos for all using (ins_gestor()) with check (ins_gestor());

alter table public.ins_lotes enable row level security;
drop policy if exists ins_lotes_lectura on public.ins_lotes;
drop policy if exists ins_lotes_edicion on public.ins_lotes;
create policy ins_lotes_lectura on public.ins_lotes for select
  using (ins_ve_todo() or exists (select 1 from public.ins_campos c where c.id = campo_id and c.area_id = ins_mi_area()));
create policy ins_lotes_edicion on public.ins_lotes for all using (ins_gestor()) with check (ins_gestor());

-- El reparto contable lo ve y lo edita solo Administración (el operario no lo ve).
alter table public.ins_lote_imputaciones enable row level security;
drop policy if exists ins_lote_imputaciones_gestor on public.ins_lote_imputaciones;
create policy ins_lote_imputaciones_gestor on public.ins_lote_imputaciones for all using (ins_gestor()) with check (ins_gestor());

-- ───────── Guardar un lote con su reparto (todo junto) ─────────
create or replace function public.ins_guardar_lote(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_campo uuid; v_lote uuid; v_suma numeric; v_imp jsonb; v_n int; v_nd int;
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede editar los lotes.'; end if;
  v_campo := nullif(p ->> 'campo_id', '')::uuid;
  if v_campo is null then
    if coalesce(trim(p ->> 'campo_nombre'), '') = '' then raise exception 'Poné el nombre del lote / campo.'; end if;
    if nullif(p ->> 'area_id', '') is null then raise exception 'Elegí el área del lote.'; end if;
    insert into ins_campos (nombre, area_id) values (upper(trim(p ->> 'campo_nombre')), (p ->> 'area_id')::uuid)
      on conflict (area_id, nombre) do update set activo = true
      returning id into v_campo;
  end if;
  if nullif(p ->> 'campania_id', '') is null then raise exception 'Elegí la campaña.'; end if;
  if nullif(p ->> 'cultivo_id', '') is null then raise exception 'Elegí el cultivo.'; end if;
  if coalesce(nullif(p ->> 'superficie_ha', '')::numeric, 0) <= 0 then raise exception 'La superficie tiene que ser mayor a 0 ha.'; end if;
  if nullif(p ->> 'subsidiaria_id', '') is null then raise exception 'Elegí la subsidiaria.'; end if;

  v_imp := coalesce(p -> 'imputaciones', '[]'::jsonb);
  if jsonb_typeof(v_imp) <> 'array' or jsonb_array_length(v_imp) = 0 then
    raise exception 'Cargá al menos una imputación (departamento, clase y %%).';
  end if;
  if exists (select 1 from jsonb_array_elements(v_imp) x
             where nullif(x ->> 'departamento_id', '') is null or nullif(x ->> 'clase_id', '') is null
                or coalesce(nullif(x ->> 'porcentaje', '')::numeric, 0) <= 0) then
    raise exception 'Cada imputación necesita departamento, clase y un %% mayor a 0.';
  end if;
  select count(*), count(distinct (x ->> 'departamento_id') || '|' || (x ->> 'clase_id')), sum((x ->> 'porcentaje')::numeric)
    into v_n, v_nd, v_suma from jsonb_array_elements(v_imp) x;
  if v_n <> v_nd then raise exception 'Hay dos imputaciones con el mismo departamento y clase: unilas en una sola.'; end if;
  if v_suma <> 100 then raise exception 'Los porcentajes tienen que sumar 100 %% (ahora suman %).', v_suma; end if;

  v_lote := nullif(p ->> 'id', '')::uuid;
  begin
    if v_lote is null then
      insert into ins_lotes (campo_id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo)
      values (v_campo, (p ->> 'campania_id')::uuid, (p ->> 'cultivo_id')::uuid, (p ->> 'superficie_ha')::numeric,
              (p ->> 'subsidiaria_id')::uuid, coalesce((p ->> 'activo')::boolean, true))
      returning id into v_lote;
    else
      update ins_lotes set campo_id = v_campo, campania_id = (p ->> 'campania_id')::uuid, cultivo_id = (p ->> 'cultivo_id')::uuid,
             superficie_ha = (p ->> 'superficie_ha')::numeric, subsidiaria_id = (p ->> 'subsidiaria_id')::uuid,
             activo = coalesce((p ->> 'activo')::boolean, activo), updated_at = now()
       where id = v_lote;
      if not found then raise exception 'No encontré el lote (¿lo borraron?).'; end if;
    end if;
  exception when unique_violation then
    raise exception 'Ese lote ya está cargado en esa campaña.';
  end;

  -- El reparto nuevo rige desde ahora: los consumos ya cargados guardan el que tenían.
  delete from ins_lote_imputaciones where lote_id = v_lote;
  insert into ins_lote_imputaciones (lote_id, departamento_id, clase_id, porcentaje)
  select v_lote, (x ->> 'departamento_id')::uuid, (x ->> 'clase_id')::uuid, (x ->> 'porcentaje')::numeric
    from jsonb_array_elements(v_imp) x;
  return v_lote;
end $$;

-- ───────── Copiar los lotes de una campaña a otra ─────────
create or replace function public.ins_copiar_campania(p_desde uuid, p_hasta uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_nuevo uuid; v_n int := 0;
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede copiar lotes.'; end if;
  if p_desde is null or p_hasta is null or p_desde = p_hasta then raise exception 'Elegí dos campañas distintas.'; end if;
  for r in
    select l.* from ins_lotes l
     where l.campania_id = p_desde and l.activo
       and not exists (select 1 from ins_lotes x where x.campo_id = l.campo_id and x.campania_id = p_hasta)
  loop
    insert into ins_lotes (campo_id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo)
    values (r.campo_id, p_hasta, r.cultivo_id, r.superficie_ha, r.subsidiaria_id, true)
    returning id into v_nuevo;
    insert into ins_lote_imputaciones (lote_id, departamento_id, clase_id, porcentaje)
    select v_nuevo, departamento_id, clase_id, porcentaje from ins_lote_imputaciones where lote_id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ───────── Candado: los usuarios "insumos" solo usan el módulo ─────────
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public._guardia_request'::regproc);
  if position('''insumos''' in v_def) > 0 then return; end if; -- ya aplicado
  v_new := regexp_replace(v_def,
    $p$if v_rol is null or v_rol not in \('transportista',\s+'solicitante'\) then return; end if;$p$,
    $r$if v_rol is null or v_rol not in ('transportista', 'solicitante', 'insumos') then return; end if;
  if v_rol = 'insumos' then
    v_path := regexp_replace(coalesce(current_setting('request.path', true), ''), '^/rest/v1', '');
    if left(v_path, 5) = '/ins_' or left(v_path, 9) = '/rpc/ins_' or v_path in ('/rpc/crear_sugerencia', '/rpc/mis_sugerencias') then return; end if;
    if upper(coalesce(current_setting('request.method', true), '')) in ('GET', 'HEAD') and v_path in ('/profiles', '/listas_contables', '/sugerencias') then return; end if;
    raise exception using errcode = '42501', message = 'Acceso no permitido para tu usuario.';
  end if;$r$);
  if v_new = v_def then raise exception 'No pude actualizar el candado de accesos (avisale a Claude).'; end if;
  execute v_new;
end $$;
