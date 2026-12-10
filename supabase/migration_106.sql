-- migration_106: el candado de usuarios solicitante no dejaba usar la calculadora de fletes ("No tenés permiso").
-- Se suman /rpc/calc_equipos_lista y /rpc/calcular_flete a lo permitido para el solicitante.
-- Idempotente: se puede volver a correr.
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/rpc/calcular_flete' in d) > 0 then raise notice 'migration_106: candado ya actualizado'; return; end if;
  n := replace(d, $a$'/rpc/costo_internos', '/rpc/seguimiento_viaje')$a$, $a$'/rpc/costo_internos', '/rpc/seguimiento_viaje', '/rpc/calc_equipos_lista', '/rpc/calcular_flete')$a$);
  if position('/rpc/calcular_flete' in n) = 0 then raise exception 'migration_106: no se pudo actualizar el candado (avisale a Claude)'; end if;
  execute n;
end $$;
notify pgrst, 'reload schema';
