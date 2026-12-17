-- migration_132: órdenes "Retira el cliente" se cierran solas cuando está todo remitido.
--  * Cuando todos los renglones quedan con saldo 0, la orden pasa a "cerrada" (por: Automático), aunque falten
--    conformes de salida (eso se sigue controlando en el menú Conformes). Queda en el historial de la orden.
--  * Si después vuelve a quedar saldo (se anula o rechaza un remito, se agrega un renglón o se sube una cantidad),
--    la orden se reabre sola. Solo se reabren las que cerró el sistema, nunca las cerradas a mano.
--  * Al correrla se cierran las que ya están en esa situación.
-- Idempotente: se puede volver a correr.

create or replace function public._oc_retira_autocierre(p_orden uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_o ordenes_carga%rowtype; v_todo boolean;
  c_motivo constant text := 'Retira el cliente: todo remitido (cierre automático)';
begin
  if p_orden is null then return; end if;
  select * into v_o from ordenes_carga where id = p_orden for update;
  if not found then return; end if;
  v_todo := exists (select 1 from ordenes_carga_lineas l where l.orden_id = p_orden)
            and not exists (select 1 from ordenes_carga_lineas l where l.orden_id = p_orden and l.cantidad - _oc_remitido(l.id) > 0);
  if v_o.retira_cliente and v_o.estado = 'activa' and v_todo then
    update ordenes_carga set estado = 'cerrada', cerrada_por_nombre = 'Automático', cerrada_at = now(), motivo_cierre = c_motivo, updated_at = now()
    where id = p_orden;
    insert into ordenes_carga_log (orden_id, accion, detalle, usuario_id, usuario_nombre)
    values (p_orden, 'cerrar', c_motivo, null, 'Automático');
  elsif v_o.estado = 'cerrada' and v_o.motivo_cierre = c_motivo and not (v_o.retira_cliente and v_todo) then
    update ordenes_carga set estado = 'activa', cerrada_por_nombre = null, cerrada_at = null, motivo_cierre = null, updated_at = now()
    where id = p_orden;
    insert into ordenes_carga_log (orden_id, accion, detalle, usuario_id, usuario_nombre)
    values (p_orden, 'reabrir', 'Volvió a quedar saldo: se reabre sola', null, 'Automático');
  end if;
end $$;
revoke execute on function public._oc_retira_autocierre(uuid) from public, anon, authenticated;

-- Renglones de remito (lo que mueve el saldo)
create or replace function public._oc_autocierre_items_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('INSERT', 'UPDATE') and new.orden_linea_id is not null then
    perform _oc_retira_autocierre((select orden_id from ordenes_carga_lineas where id = new.orden_linea_id));
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.orden_linea_id is not null and (tg_op = 'DELETE' or old.orden_linea_id is distinct from new.orden_linea_id) then
    perform _oc_retira_autocierre((select orden_id from ordenes_carga_lineas where id = old.orden_linea_id));
  end if;
  return null;
end $$;
drop trigger if exists oc_autocierre_items on public.remito_items;
create trigger oc_autocierre_items after insert or delete or update of cantidad, orden_linea_id on public.remito_items
  for each row execute function public._oc_autocierre_items_trg();

-- Remito anulado / rechazado / reactivado
create or replace function public._oc_autocierre_remito_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if new.estado is distinct from old.estado then
    foreach v in array _ordenes_de_remito(new.id) loop perform _oc_retira_autocierre(v); end loop;
  end if;
  return null;
end $$;
drop trigger if exists oc_autocierre_remito on public.remitos;
create trigger oc_autocierre_remito after update of estado on public.remitos
  for each row execute function public._oc_autocierre_remito_trg();

-- Renglones de la orden (cantidad nueva, renglón agregado o quitado) y orden marcada / desmarcada "Retira el cliente"
create or replace function public._oc_autocierre_lineas_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _oc_retira_autocierre(case when tg_op = 'DELETE' then old.orden_id else new.orden_id end);
  return null;
end $$;
drop trigger if exists oc_autocierre_lineas on public.ordenes_carga_lineas;
create trigger oc_autocierre_lineas after insert or delete or update of cantidad on public.ordenes_carga_lineas
  for each row execute function public._oc_autocierre_lineas_trg();

create or replace function public._oc_autocierre_orden_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _oc_retira_autocierre(new.id);
  return null;
end $$;
drop trigger if exists oc_autocierre_orden on public.ordenes_carga;
create trigger oc_autocierre_orden after update of retira_cliente on public.ordenes_carga
  for each row when (new.retira_cliente is distinct from old.retira_cliente)
  execute function public._oc_autocierre_orden_trg();

-- Las que ya están todo remitidas
do $$
declare v uuid; n int := 0;
begin
  for v in select o.id from ordenes_carga o where o.retira_cliente and o.estado = 'activa' loop
    perform _oc_retira_autocierre(v);
  end loop;
  select count(*) into n from ordenes_carga where motivo_cierre = 'Retira el cliente: todo remitido (cierre automático)';
  raise notice 'migration_132: % órdenes "Retira el cliente" cerradas automáticamente.', n;
end $$;
