-- migration_125: usuarios de SOLO VISTA (pensado para gente de un transporte).
--  * Perfil con "solo_lectura" = true: ve lo mismo que su rol (ej. Transporte: sus pedidos y viajes), pero no puede
--    modificar nada. Lo frena el candado de la API (_guardia_request): solo deja leer y llamar funciones de consulta.
--  * Se marca en Administración → Usuarios, columna "Solo vista".
-- Idempotente: se puede volver a correr.

alter table profiles add column if not exists solo_lectura boolean not null default false;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('solo_lectura' in d) > 0 then return; end if;
  n := regexp_replace(d, '\mbegin\M', $q$begin
  -- Usuarios de solo vista: solo lecturas (GET) y funciones de consulta
  if coalesce(current_setting('request.method', true), 'GET') not in ('GET', 'HEAD')
     and exists (select 1 from public.profiles where id = auth.uid() and solo_lectura)
     and coalesce(current_setting('request.path', true), '') not in (
       '/rpc/mis_pedidos', '/rpc/mis_transportes', '/rpc/mis_choferes', '/rpc/mis_conformes_entrega', '/rpc/marcas_viajes',
       '/rpc/viajes_compartidos_lista', '/rpc/viaje_recorrido', '/rpc/pi_extra', '/rpc/pi_extra_puede') then
    raise exception 'Tu usuario es de solo vista: no puede modificar nada.' using errcode = '42501';
  end if;$q$, 'i');
  if n = d then raise exception 'migration_125: _guardia_request no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
