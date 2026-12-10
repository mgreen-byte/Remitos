-- migration_107: Sugerencias / mejoras para la plataforma.
-- * Todos los usuarios (planta, logística, consulta, solicitante, transporte y admin) dejan sugerencias:
--   tipo (mejora / algo no anda / idea), pantalla, descripción y una captura opcional. Cada uno ve solo las suyas,
--   con el estado y la respuesta.
-- * Solo Admin ve todas, cambia el estado (nueva → en análisis → en desarrollo → hecha / no se va a hacer) y responde.
--   Contador en el menú = sugerencias nuevas.
-- Idempotente: se puede volver a correr.

create table if not exists sugerencias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  user_nombre text,
  rol text,
  tipo text not null default 'mejora' check (tipo in ('mejora', 'error', 'idea')),
  pantalla text,
  texto text not null check (length(btrim(texto)) between 3 and 4000),
  foto_path text,
  estado text not null default 'nueva' check (estado in ('nueva', 'analisis', 'desarrollo', 'hecha', 'descartada')),
  respuesta text,
  respondida_por text,
  respondida_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists sugerencias_user on sugerencias (user_id, created_at desc);
create index if not exists sugerencias_estado on sugerencias (estado);
alter table sugerencias enable row level security;
drop policy if exists sugerencias_ver on sugerencias;
create policy sugerencias_ver on sugerencias for select to authenticated using (user_id = auth.uid() or is_admin());
drop policy if exists sugerencias_admin on sugerencias;
create policy sugerencias_admin on sugerencias for update to authenticated using (is_admin()) with check (is_admin());

-- Capturas: carpeta privada "sugerencias", ruta <user_id>/<archivo>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sugerencias', 'sugerencias', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists sugerencias_subir on storage.objects;
create policy sugerencias_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'sugerencias' and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists sugerencias_ver_foto on storage.objects;
create policy sugerencias_ver_foto on storage.objects for select to authenticated
  using (bucket_id = 'sugerencias' and (split_part(name, '/', 1) = auth.uid()::text or public.is_admin()));

create or replace function public.crear_sugerencia(p_tipo text, p_pantalla text, p_texto text, p_foto text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_id uuid;
begin
  v_user := _usuario_activo();
  if v_user.id is null then raise exception 'Iniciá sesión para dejar una sugerencia.'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribí la sugerencia.'; end if;
  if p_foto is not null and split_part(p_foto, '/', 1) <> v_user.id::text then raise exception 'Captura no válida.'; end if;
  if (select count(*) from sugerencias where user_id = v_user.id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Mandaste muchas sugerencias en la última hora. Probá más tarde.';
  end if;
  insert into sugerencias (user_id, user_nombre, rol, tipo, pantalla, texto, foto_path)
  values (v_user.id, v_user.nombre, v_user.rol, coalesce(nullif(p_tipo, ''), 'mejora'), nullif(btrim(coalesce(p_pantalla, '')), ''), btrim(p_texto), p_foto)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.mis_sugerencias()
returns setof sugerencias language sql stable security definer set search_path = public as $$
  select * from sugerencias where user_id = auth.uid() order by created_at desc limit 200
$$;

create or replace function public.responder_sugerencia(p_id uuid, p_estado text, p_respuesta text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol is distinct from 'admin' then raise exception 'Solo el administrador responde sugerencias.'; end if;
  update sugerencias set
    estado = coalesce(nullif(p_estado, ''), estado),
    respuesta = nullif(btrim(coalesce(p_respuesta, '')), ''),
    respondida_por = v_user.nombre, respondida_at = now()
  where id = p_id;
  if not found then raise exception 'La sugerencia no existe.'; end if;
end $$;

revoke execute on function public.crear_sugerencia(text, text, text, text) from public, anon;
grant execute on function public.crear_sugerencia(text, text, text, text) to authenticated;
revoke execute on function public.mis_sugerencias() from public, anon;
grant execute on function public.mis_sugerencias() to authenticated;
revoke execute on function public.responder_sugerencia(uuid, text, text) from public, anon;
grant execute on function public.responder_sugerencia(uuid, text, text) to authenticated;

-- Candado: transporte y solicitante pueden mandar y ver sus sugerencias
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/rpc/crear_sugerencia' in d) > 0 then raise notice 'migration_107: candado ya actualizado'; return; end if;
  n := replace(d, $a$'/rpc/quitar_mi_chofer', '/rpc/seguimiento_viaje')$a$, $a$'/rpc/quitar_mi_chofer', '/rpc/seguimiento_viaje', '/rpc/crear_sugerencia', '/rpc/mis_sugerencias')$a$);
  n := replace(n, $a$'/rpc/calc_equipos_lista', '/rpc/calcular_flete')$a$, $a$'/rpc/calc_equipos_lista', '/rpc/calcular_flete', '/rpc/crear_sugerencia', '/rpc/mis_sugerencias')$a$);
  if (length(n) - length(replace(n, '/rpc/crear_sugerencia', ''))) / length('/rpc/crear_sugerencia') <> 2 then
    raise exception 'migration_107: no se pudo actualizar el candado (avisale a Claude)';
  end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
