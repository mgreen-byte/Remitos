-- migration_99: Reglas contables también con Departamento y Clase (órdenes a clientes, traslados y remitos sueltos).
-- Lo cargado a mano en el movimiento sigue teniendo prioridad sobre la regla. Idempotente.

alter table reglas_contables add column if not exists departamento_id uuid references listas_contables(id);
alter table reglas_contables add column if not exists clase_id uuid references listas_contables(id);

do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._movimientos_todo'::regproc) into d;
  if position('rc.departamento_id' in d) > 0 then raise notice 'migration_99: _movimientos_todo ya actualizada'; return; end if;
  n := d;
  n := replace(n, $a$'departamento', (select nombre from listas_contables where id = o.departamento_id),$a$,
                  $a$'departamento', (select nombre from listas_contables where id = coalesce(o.departamento_id, rc.departamento_id)),$a$);
  n := replace(n, $a$'clase', (select nombre from listas_contables where id = o.clase_id),$a$,
                  $a$'clase', (select nombre from listas_contables where id = coalesce(o.clase_id, rc.clase_id)),$a$);
  n := replace(n, $a$'departamento_id', o.departamento_id, 'clase_id', o.clase_id,$a$,
                  $a$'departamento_id', coalesce(o.departamento_id, rc.departamento_id), 'clase_id', coalesce(o.clase_id, rc.clase_id),$a$);
  n := replace(n, $a$'categoria', (select nombre from listas_contables where id = min(rc.categoria_id::text)::uuid),$a$,
                  $a$'categoria', (select nombre from listas_contables where id = min(rc.categoria_id::text)::uuid),
      'departamento', (select nombre from listas_contables where id = min(rc.departamento_id::text)::uuid),
      'clase', (select nombre from listas_contables where id = min(rc.clase_id::text)::uuid),$a$);
  if (length(n) - length(d)) < 200 or position('coalesce(o.clase_id, rc.clase_id)),' in n) = 0
     or position('min(rc.departamento_id::text)' in n) = 0 then
    raise exception 'migration_99: no se pudo actualizar _movimientos_todo (avisale a Claude)';
  end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
