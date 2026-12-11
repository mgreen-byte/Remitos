-- migration_115: fotos del chofer (link sin usuario) — permiso de Storage para "anon"
-- Causa probable: la regla de Storage para subir a la carpeta "conformes" es solo para usuarios con sesión
-- (rol authenticated). El link del chofer no tiene usuario (rol anon), así que Storage rechazaba la foto
-- antes de llegar a las validaciones del link. Esta regla deja subir SOLO a e/<pedido>/c-<token>-… con un link vigente
-- (misma validación que ya existe: _chofer_puede_subir). Idempotente.
drop policy if exists conformes_chofer_subir on storage.objects;
create policy conformes_chofer_subir on storage.objects for insert to anon
  with check (bucket_id = 'conformes' and public._chofer_puede_subir(name));
grant execute on function public._chofer_puede_subir(text) to anon;

-- Para revisar: reglas de Storage que quedaron
select policyname, roles, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;
