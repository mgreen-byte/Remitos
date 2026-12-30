-- migration_142: No se puede emitir un remito sin el CUIT/CUIL del destinatario (11 dígitos con verificador correcto).
-- La pantalla ya lo controla; esto lo asegura también en la base (cualquier camino que emita remitos).
-- Solo controla los remitos nuevos: los ya emitidos no se tocan.

create or replace function public._cuit_valido(p text) returns boolean
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); s int := 0; v int; m int[] := array[5,4,3,2,7,6,5,4,3,2];
begin
  if length(d) <> 11 then return false; end if;
  for i in 1..10 loop s := s + m[i] * substr(d, i, 1)::int; end loop;
  v := 11 - (s % 11);
  if v = 11 then v := 0; elsif v = 10 then v := 9; end if;
  return v = substr(d, 11, 1)::int;
end $$;

create or replace function public._remito_exige_cuit() returns trigger
language plpgsql as $$
begin
  if not _cuit_valido(new.cliente_cuit) then
    raise exception '%', case when coalesce(regexp_replace(new.cliente_cuit, '\D', '', 'g'), '') = ''
      then 'Falta el CUIT/CUIL del destinatario (11 dígitos). Sin CUIT no se puede emitir el remito.'
      else 'El CUIT/CUIL del destinatario no es válido (' || new.cliente_cuit || '): tienen que ser 11 dígitos con el verificador correcto.' end
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists remitos_exige_cuit on public.remitos;
create trigger remitos_exige_cuit before insert on public.remitos
  for each row execute function public._remito_exige_cuit();
