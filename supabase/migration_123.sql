-- migration_123: arregla "No tenés permiso" en Stock intermedio.
-- Las políticas de la 122 usaban _es_mi_planta(), que los usuarios no pueden ejecutar directamente.
-- Ahora usan una función propia (security definer) que sí pueden ejecutar.
-- Idempotente: se puede volver a correr.

create or replace function public._intermedio_ve(p_planta uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v profiles%rowtype;
begin
  select * into v from profiles where id = auth.uid() and activo;
  if v.id is null then return false; end if;
  if v.rol in ('admin', 'logistica', 'consulta') then return true; end if;
  return p_planta is not null and _es_mi_planta(p_planta);
end $$;
revoke execute on function public._intermedio_ve(uuid) from public, anon;
grant execute on function public._intermedio_ve(uuid) to authenticated;

drop policy if exists "intermedio_bolsones: ver" on intermedio_bolsones;
create policy "intermedio_bolsones: ver" on intermedio_bolsones for select to authenticated using (_intermedio_ve(planta_id));
drop policy if exists "intermedio_importes: ver" on intermedio_importes;
create policy "intermedio_importes: ver" on intermedio_importes for select to authenticated using (_intermedio_ve(planta_id));
drop policy if exists "intermedio_log: ver" on intermedio_log;
create policy "intermedio_log: ver" on intermedio_log for select to authenticated
  using (exists (select 1 from intermedio_bolsones b where b.id = bolson_id and _intermedio_ve(b.planta_id)));

grant select on intermedio_bolsones, intermedio_importes, intermedio_log to authenticated;

notify pgrst, 'reload schema';
