-- migration_113: Movimientos — CUIT del transporte y CUIL/DNI del chofer también cuando salen del remito
-- (órdenes sin camión asignado, p. ej. anteriores a los pedidos de unidad). Idempotente.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._movimientos_todo(date,date)'::regprocedure);
  if position('''transporte_cuit'', r.transportista_cuit' in d) > 0 then return; end if;
  n := replace(d, $a$'transporte', r.transportista_nombre, 'chofer', r.chofer_nombre,$a$,
                  $a$'transporte', r.transportista_nombre, 'transporte_cuit', r.transportista_cuit, 'chofer', r.chofer_nombre, 'chofer_cuil', r.chofer_cuil,$a$);
  if n = d then raise exception 'migration_113: _movimientos_todo no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;
revoke execute on function public._movimientos_todo(date, date) from public, anon, authenticated;
notify pgrst, 'reload schema';
