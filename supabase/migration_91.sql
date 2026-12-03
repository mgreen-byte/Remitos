-- migration_91: documentación respaldatoria de un movimiento (remito conformado y CPE / carta de porte).
-- * La sube solo Admin, desde Movimientos, a cualquier viaje (órdenes, traslados, internos, remitos sueltos).
-- * La ven Admin y Logística. Archivos en el bucket "conformes", ruta m/<clave del movimiento>/<archivo>.
-- Idempotente: se puede volver a correr.

create table if not exists mov_documentos (
  id uuid primary key default gen_random_uuid(),
  mov_k text not null check (mov_k in ('o', 'i', 'r')),
  mov_id text not null,
  doc text not null check (doc in ('remito_conformado', 'cpe')),
  path text not null unique,
  nombre text,
  tipo text,
  tamano integer,
  subido_por uuid references profiles (id),
  subido_por_nombre text,
  created_at timestamptz not null default now()
);
create index if not exists mov_documentos_mov on mov_documentos (mov_k, mov_id);
alter table mov_documentos enable row level security;
drop policy if exists "mov_documentos: lectura" on mov_documentos;
create policy "mov_documentos: lectura" on mov_documentos for select using (is_admin() or es_logistica());

-- Carpeta del movimiento en Storage (el id de un remito suelto puede tener caracteres raros)
create or replace function public._mov_carpeta(p_k text, p_id text)
returns text language sql immutable as $$ select encode(sha256(convert_to(p_k || ':' || p_id, 'UTF8')), 'hex') $$;

create or replace function public.registrar_doc_movimiento(p_k text, p_id text, p_doc text, p_path text, p_nombre text, p_tipo text, p_tamano integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_id uuid;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo Administración puede adjuntar documentación a un movimiento.'; end if;
  if p_k not in ('o', 'i', 'r') or coalesce(p_id, '') = '' then raise exception 'Movimiento inválido.'; end if;
  if p_doc not in ('remito_conformado', 'cpe') then raise exception 'Tipo de documento inválido.'; end if;
  if p_k = 'o' and not exists (select 1 from ordenes_carga where id = _uuid_o_null(p_id)) then raise exception 'La orden no existe.'; end if;
  if p_k = 'i' and not exists (select 1 from pedidos_internos where id = _uuid_o_null(p_id)) then raise exception 'El pedido interno no existe.'; end if;
  if split_part(p_path, '/', 1) <> 'm' or split_part(p_path, '/', 2) <> _mov_carpeta(p_k, p_id) then raise exception 'Ruta de archivo inválida.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'conformes' and name = p_path) then raise exception 'El archivo no se subió.'; end if;
  insert into mov_documentos (mov_k, mov_id, doc, path, nombre, tipo, tamano, subido_por, subido_por_nombre)
  values (p_k, p_id, p_doc, p_path, left(p_nombre, 200), left(p_tipo, 100), p_tamano, v_user.id, v_user.nombre)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.borrar_doc_movimiento(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo Administración puede borrar documentación de un movimiento.'; end if;
  delete from mov_documentos where id = p_id;
end $$;

revoke execute on function public.registrar_doc_movimiento(text, text, text, text, text, text, integer), public.borrar_doc_movimiento(uuid) from public, anon;
grant execute on function public.registrar_doc_movimiento(text, text, text, text, text, text, integer), public.borrar_doc_movimiento(uuid) to authenticated;

-- Storage: rama 'm' (ver: Admin y Logística; subir: Admin; borrar: Admin, por la regla general)
do $do$
declare d text;
begin
  d := pg_get_functiondef('public._conf_ver(text)'::regprocedure);
  if position($q$when 'm'$q$ in d) = 0 then
    if position($q$when 'e' then$q$ in d) = 0 then raise exception '_conf_ver no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, $q$when 'e' then$q$, $q$when 'm' then is_admin() or es_logistica()
    when 'e' then$q$);
    execute d;
  end if;
  d := pg_get_functiondef('public._conf_subir(text)'::regprocedure);
  if position($q$when 'm'$q$ in d) = 0 then
    if position($q$when 'e' then$q$ in d) = 0 then raise exception '_conf_subir no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, $q$when 'e' then$q$, $q$when 'm' then is_admin()
    when 'e' then$q$);
    execute d;
  end if;
  d := pg_get_functiondef('public._puede_borrar_conforme(text)'::regprocedure);
  if position('mov_documentos' in d) = 0 then
    if position('select subido_por, created_at from entrega_conformes where path = p_path' in d) = 0 then raise exception '_puede_borrar_conforme no tiene el texto esperado: avisale a Claude'; end if;
    d := replace(d, 'select subido_por, created_at from entrega_conformes where path = p_path',
      'select subido_por, created_at from entrega_conformes where path = p_path
      union all
      select subido_por, created_at from mov_documentos where path = p_path');
    execute d;
  end if;
end $do$;

notify pgrst, 'reload schema';
