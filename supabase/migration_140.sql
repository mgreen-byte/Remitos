-- migration_140: Insumos agronómicos — campos con lotes, localidades e insumos por código
--
-- * Insumos: el "código" es el Artículo del sistema contable (único, sirve para cruzar con las OC);
--   el "nombre" es el Nombre para mostrar (lo que ve el operario; puede repetirse). Importador desde el Excel de stock.
-- * Categorías: la cuenta contable se escribe en la categoría (texto), no sale de las listas de Logística.
-- * Dos tipos de lugar de aplicación:
--   - Campo con lotes (Agronomía operativa, Producción soja): cada lote, en cada campaña, con su reparto fijo en %.
--   - Localidad (Testing, Agronomía localidades): sin lotes ni reparto; la imputación sale del cultivo de la
--     campaña (maestro "Imputación de localidades por cultivo", 100 % a un departamento / clase).
--   Un campo o localidad puede ser de varias áreas.
-- Lo ya cargado se conserva: cada campo de prueba queda como un campo con un lote del mismo nombre.

-- ───────── Insumos y categorías ─────────
alter table public.ins_insumos drop constraint if exists ins_insumos_nombre_key;
update public.ins_insumos set codigo = nombre where coalesce(trim(codigo), '') = '';
alter table public.ins_insumos alter column codigo set not null;
create unique index if not exists ins_insumos_codigo_un on public.ins_insumos (lower(codigo));

alter table public.ins_categorias add column if not exists cuenta text;
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ins_categorias' and column_name = 'cuenta_id') then
    update public.ins_categorias c set cuenta = l.nombre from public.listas_contables l where l.id = c.cuenta_id and c.cuenta is null;
    alter table public.ins_categorias drop column cuenta_id;
  end if;
end $$;

-- Alta / actualización masiva de insumos (Excel "Stock actual" del sistema contable).
-- p_filas: [{codigo, nombre, unidad, categoria}]. Con p_aplicar = false solo devuelve qué haría.
create or replace function public.ins_importar_insumos(p_filas jsonb, p_aplicar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_cat uuid; v_res jsonb := jsonb_build_object('nuevos', '[]'::jsonb, 'cambios', '[]'::jsonb, 'iguales', 0, 'errores', '[]'::jsonb, 'categorias_nuevas', '[]'::jsonb);
        v_act record; v_cambio text;
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede importar insumos.'; end if;
  -- categorías que no existen
  for r in select distinct upper(trim(x ->> 'categoria')) as cat from jsonb_array_elements(p_filas) x
            where coalesce(trim(x ->> 'categoria'), '') <> '' and coalesce(trim(x ->> 'codigo'), '') <> ''
              and coalesce(trim(x ->> 'nombre'), '') <> '' and coalesce(trim(x ->> 'unidad'), '') <> ''
              and not exists (select 1 from ins_categorias c where upper(c.nombre) = upper(trim(x ->> 'categoria')))
  loop
    v_res := jsonb_set(v_res, '{categorias_nuevas}', (v_res -> 'categorias_nuevas') || to_jsonb(r.cat));
    if p_aplicar then insert into ins_categorias (nombre) values (r.cat); end if;
  end loop;

  for r in select trim(x ->> 'codigo') as codigo, trim(x ->> 'nombre') as nombre, upper(trim(x ->> 'unidad')) as unidad,
                  upper(trim(x ->> 'categoria')) as cat, row_number() over () as n
             from jsonb_array_elements(p_filas) x
  loop
    if coalesce(r.codigo, '') = '' or coalesce(r.nombre, '') = '' or coalesce(r.unidad, '') = '' or coalesce(r.cat, '') = '' then
      v_res := jsonb_set(v_res, '{errores}', (v_res -> 'errores') || jsonb_build_object('codigo', r.codigo, 'error', 'Falta artículo, nombre, unidad o categoría'));
      continue;
    end if;
    select id into v_cat from ins_categorias where upper(nombre) = r.cat;
    select i.*, c.nombre as cat_nombre into v_act from ins_insumos i left join ins_categorias c on c.id = i.categoria_id where lower(i.codigo) = lower(r.codigo);
    if v_act.id is null then
      v_res := jsonb_set(v_res, '{nuevos}', (v_res -> 'nuevos') || jsonb_build_object('codigo', r.codigo, 'nombre', r.nombre, 'unidad', r.unidad, 'categoria', r.cat));
      if p_aplicar then insert into ins_insumos (codigo, nombre, unidad, categoria_id) values (r.codigo, r.nombre, r.unidad, v_cat); end if;
    else
      v_cambio := concat_ws(' · ',
        case when v_act.nombre is distinct from r.nombre then 'nombre: ' || v_act.nombre || ' → ' || r.nombre end,
        case when upper(v_act.unidad) is distinct from r.unidad then 'unidad: ' || v_act.unidad || ' → ' || r.unidad end,
        case when upper(v_act.cat_nombre) is distinct from r.cat then 'categoría: ' || coalesce(v_act.cat_nombre, '—') || ' → ' || r.cat end);
      if v_cambio = '' then
        v_res := jsonb_set(v_res, '{iguales}', to_jsonb((v_res ->> 'iguales')::int + 1));
      else
        v_res := jsonb_set(v_res, '{cambios}', (v_res -> 'cambios') || jsonb_build_object('codigo', r.codigo, 'cambio', v_cambio));
        if p_aplicar then update ins_insumos set nombre = r.nombre, unidad = r.unidad, categoria_id = v_cat, activo = true where id = v_act.id; end if;
      end if;
    end if;
  end loop;
  return v_res || jsonb_build_object('aplicado', p_aplicar);
end $$;

-- ───────── Campos / localidades → lotes → datos de cada campaña ─────────
-- Lo de antes: ins_campos (un lote con su área) e ins_lotes (sus datos por campaña).
-- Ahora: ins_campos (campo o localidad, con sus áreas) → ins_lotes (lotes del campo; una localidad tiene uno solo,
-- "GENERAL") → ins_lote_campanias (cultivo, ha, subsidiaria y reparto de cada campaña).
do $$
begin
  if to_regclass('public.ins_lote_campanias') is not null then return; end if; -- ya aplicada

  drop policy if exists ins_lotes_lectura on public.ins_lotes;
  drop policy if exists ins_lotes_edicion on public.ins_lotes;
  drop policy if exists ins_campos_lectura on public.ins_campos;
  drop policy if exists ins_campos_edicion on public.ins_campos;
  alter table public.ins_lotes rename to ins_lote_campanias;

  alter table public.ins_campos add column tipo text not null default 'campo' check (tipo in ('campo', 'localidad'));
  alter table public.ins_campos add column areas uuid[] not null default '{}';
  update public.ins_campos set areas = array[area_id];

  create table public.ins_lotes (
    id uuid primary key default gen_random_uuid(),
    campo_id uuid not null references public.ins_campos(id) on delete restrict,
    nombre text not null,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    unique (campo_id, nombre)
  );
  insert into public.ins_lotes (campo_id, nombre) select id, nombre from public.ins_campos;

  alter table public.ins_lote_campanias add column lote_id uuid references public.ins_lotes(id) on delete restrict;
  update public.ins_lote_campanias v set lote_id = l.id from public.ins_lotes l where l.campo_id = v.campo_id;
  alter table public.ins_lote_campanias alter column lote_id set not null;
  alter table public.ins_lote_campanias drop column campo_id;
  alter table public.ins_lote_campanias add constraint ins_lote_campanias_lote_campania_un unique (lote_id, campania_id);

  alter table public.ins_lote_imputaciones rename column lote_id to version_id;

  alter table public.ins_campos drop column area_id;
  alter table public.ins_campos add constraint ins_campos_nombre_un unique (tipo, nombre);
end $$;

-- Imputación de las localidades: según el cultivo, 100 % a un departamento / clase (igual todas las campañas)
create table if not exists public.ins_imputacion_cultivo (
  id uuid primary key default gen_random_uuid(),
  cultivo_id uuid not null unique references public.ins_cultivos(id) on delete restrict,
  departamento_id uuid not null references public.listas_contables(id) on delete restrict,
  clase_id uuid not null references public.listas_contables(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- ───────── Permisos ─────────
alter table public.ins_campos enable row level security;
alter table public.ins_lotes enable row level security;
alter table public.ins_lote_campanias enable row level security;
alter table public.ins_imputacion_cultivo enable row level security;
drop policy if exists ins_campos_lectura on public.ins_campos;
drop policy if exists ins_campos_edicion on public.ins_campos;
drop policy if exists ins_lotes_lectura on public.ins_lotes;
drop policy if exists ins_lotes_edicion on public.ins_lotes;
drop policy if exists ins_lote_campanias_lectura on public.ins_lote_campanias;
drop policy if exists ins_lote_campanias_edicion on public.ins_lote_campanias;
drop policy if exists ins_imputacion_cultivo_gestor on public.ins_imputacion_cultivo;
create policy ins_campos_lectura on public.ins_campos for select using (ins_ve_todo() or ins_mi_area() = any (areas));
create policy ins_campos_edicion on public.ins_campos for all using (ins_gestor()) with check (ins_gestor());
create policy ins_lotes_lectura on public.ins_lotes for select
  using (ins_ve_todo() or exists (select 1 from public.ins_campos c where c.id = campo_id and ins_mi_area() = any (c.areas)));
create policy ins_lotes_edicion on public.ins_lotes for all using (ins_gestor()) with check (ins_gestor());
create policy ins_lote_campanias_lectura on public.ins_lote_campanias for select
  using (ins_ve_todo() or exists (select 1 from public.ins_lotes l join public.ins_campos c on c.id = l.campo_id where l.id = lote_id and ins_mi_area() = any (c.areas)));
create policy ins_lote_campanias_edicion on public.ins_lote_campanias for all using (ins_gestor()) with check (ins_gestor());
create policy ins_imputacion_cultivo_gestor on public.ins_imputacion_cultivo for all using (ins_gestor()) with check (ins_gestor());

-- ───────── Guardar un campo o una localidad ─────────
create or replace function public.ins_guardar_campo(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_tipo text := coalesce(p ->> 'tipo', 'campo'); v_areas uuid[];
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede editar campos y localidades.'; end if;
  if coalesce(trim(p ->> 'nombre'), '') = '' then raise exception 'Poné el nombre.'; end if;
  select coalesce(array_agg(x::uuid), '{}') into v_areas from jsonb_array_elements_text(coalesce(p -> 'areas', '[]'::jsonb)) x;
  if cardinality(v_areas) = 0 then raise exception 'Elegí al menos un área que lo use.'; end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  begin
    if v_id is null then
      insert into ins_campos (nombre, tipo, areas, activo) values (upper(trim(p ->> 'nombre')), v_tipo, v_areas, coalesce((p ->> 'activo')::boolean, true))
      returning id into v_id;
    else
      update ins_campos set nombre = upper(trim(p ->> 'nombre')), areas = v_areas, activo = coalesce((p ->> 'activo')::boolean, activo) where id = v_id
      returning tipo into v_tipo;
      if not found then raise exception 'No lo encontré (¿lo borraron?).'; end if;
    end if;
  exception when unique_violation then
    raise exception 'Ya hay % con ese nombre.', case when v_tipo = 'localidad' then 'una localidad' else 'un campo' end;
  end;
  -- La localidad no tiene lotes a la vista: lleva uno solo, interno
  if v_tipo = 'localidad' then
    insert into ins_lotes (campo_id, nombre) values (v_id, 'GENERAL') on conflict (campo_id, nombre) do nothing;
  end if;
  return v_id;
end $$;

-- ───────── Guardar los datos de campaña de un lote (o de una localidad) ─────────
-- p: {id (de la campaña, opcional), campo_id, lote_id | lote_nombre, campania_id, cultivo_id, superficie_ha,
--     subsidiaria_id, activo, imputaciones: [{departamento_id, clase_id, porcentaje}] (solo campos)}
drop function if exists public.ins_guardar_lote(jsonb);
create or replace function public.ins_guardar_lote(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_campo record; v_lote uuid; v_ver uuid; v_suma numeric; v_imp jsonb; v_n int; v_nd int;
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede editar los lotes.'; end if;
  select * into v_campo from ins_campos where id = nullif(p ->> 'campo_id', '')::uuid;
  if v_campo.id is null then raise exception 'Elegí el campo o la localidad.'; end if;
  if nullif(p ->> 'campania_id', '') is null then raise exception 'Elegí la campaña.'; end if;
  if nullif(p ->> 'cultivo_id', '') is null then raise exception 'Elegí el cultivo.'; end if;
  if coalesce(nullif(p ->> 'superficie_ha', '')::numeric, 0) <= 0 then raise exception 'La superficie tiene que ser mayor a 0 ha.'; end if;
  if nullif(p ->> 'subsidiaria_id', '') is null then raise exception 'Elegí la subsidiaria.'; end if;

  -- lote
  if v_campo.tipo = 'localidad' then
    insert into ins_lotes (campo_id, nombre) values (v_campo.id, 'GENERAL') on conflict (campo_id, nombre) do nothing;
    select id into v_lote from ins_lotes where campo_id = v_campo.id and nombre = 'GENERAL';
  else
    v_lote := nullif(p ->> 'lote_id', '')::uuid;
    if coalesce(trim(p ->> 'lote_nombre'), '') = '' then raise exception 'Poné el nombre del lote.'; end if;
    begin
      if v_lote is null then
        insert into ins_lotes (campo_id, nombre) values (v_campo.id, upper(trim(p ->> 'lote_nombre'))) returning id into v_lote;
      else
        update ins_lotes set nombre = upper(trim(p ->> 'lote_nombre')) where id = v_lote and campo_id = v_campo.id;
        if not found then raise exception 'No encontré el lote en ese campo.'; end if;
      end if;
    exception when unique_violation then
      raise exception 'Ese campo ya tiene un lote con ese nombre.';
    end;
  end if;

  -- reparto (solo campos con lotes)
  v_imp := coalesce(p -> 'imputaciones', '[]'::jsonb);
  if v_campo.tipo = 'campo' then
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
  end if;

  -- datos de la campaña
  v_ver := nullif(p ->> 'id', '')::uuid;
  begin
    if v_ver is null then
      insert into ins_lote_campanias (lote_id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo)
      values (v_lote, (p ->> 'campania_id')::uuid, (p ->> 'cultivo_id')::uuid, (p ->> 'superficie_ha')::numeric,
              (p ->> 'subsidiaria_id')::uuid, coalesce((p ->> 'activo')::boolean, true))
      returning id into v_ver;
    else
      update ins_lote_campanias set lote_id = v_lote, campania_id = (p ->> 'campania_id')::uuid, cultivo_id = (p ->> 'cultivo_id')::uuid,
             superficie_ha = (p ->> 'superficie_ha')::numeric, subsidiaria_id = (p ->> 'subsidiaria_id')::uuid,
             activo = coalesce((p ->> 'activo')::boolean, activo), updated_at = now()
       where id = v_ver;
      if not found then raise exception 'No encontré los datos de campaña (¿los borraron?).'; end if;
    end if;
  exception when unique_violation then
    raise exception '% ya tiene datos cargados en esa campaña.', case when v_campo.tipo = 'localidad' then 'Esa localidad' else 'Ese lote' end;
  end;

  -- El reparto nuevo rige desde ahora: los consumos ya cargados guardan el que tenían.
  delete from ins_lote_imputaciones where version_id = v_ver;
  if v_campo.tipo = 'campo' then
    insert into ins_lote_imputaciones (version_id, departamento_id, clase_id, porcentaje)
    select v_ver, (x ->> 'departamento_id')::uuid, (x ->> 'clase_id')::uuid, (x ->> 'porcentaje')::numeric
      from jsonb_array_elements(v_imp) x;
  end if;
  return v_ver;
end $$;

-- ───────── Copiar una campaña a otra (campos y localidades) ─────────
create or replace function public.ins_copiar_campania(p_desde uuid, p_hasta uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_nuevo uuid; v_n int := 0;
begin
  if not ins_gestor() then raise exception 'Solo un Administrador puede copiar lotes.'; end if;
  if p_desde is null or p_hasta is null or p_desde = p_hasta then raise exception 'Elegí dos campañas distintas.'; end if;
  for r in
    select v.* from ins_lote_campanias v
     where v.campania_id = p_desde and v.activo
       and not exists (select 1 from ins_lote_campanias x where x.lote_id = v.lote_id and x.campania_id = p_hasta)
  loop
    insert into ins_lote_campanias (lote_id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo)
    values (r.lote_id, p_hasta, r.cultivo_id, r.superficie_ha, r.subsidiaria_id, true)
    returning id into v_nuevo;
    insert into ins_lote_imputaciones (version_id, departamento_id, clase_id, porcentaje)
    select v_nuevo, departamento_id, clase_id, porcentaje from ins_lote_imputaciones where version_id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
