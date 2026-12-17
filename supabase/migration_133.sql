-- migration_133: pedidos de unidad que no quedan trabados en "Esperando transporte".
--  * Transporte SIN portal: al asignarlo, el pedido queda aceptado en el momento (nadie lo puede aceptar).
--  * Transporte del portal: si se emite un remito para esa orden / pedido interno con ese transporte (o sin
--    transporte en el remito) antes de que responda, el pedido se da por aceptado. Los rechazados no se tocan.
--  * Queda anotado en el historial del pedido. Al correrla se arreglan los que ya están en esa situación.
-- Idempotente: se puede volver a correr.

-- 1) Transporte sin portal: aceptado al asignar
create or replace function public._pu_sin_portal_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'asignado' and not coalesce((select portal from transportistas where id = new.transportista_id), false) then
    new.estado := 'aceptado';
    new.respondido_por_nombre := 'Automático';
    new.respondido_at := now();
    new.historial := _pu_log(new.historial, 'Aceptado automáticamente: el transporte no usa el portal', 'Automático');
  end if;
  return new;
end $$;
drop trigger if exists pu_sin_portal on public.pedidos_unidad;
create trigger pu_sin_portal before insert or update of estado, transportista_id on public.pedidos_unidad
  for each row execute function public._pu_sin_portal_trg();

-- 2) Remito emitido: aceptado
create or replace function public._pu_aceptar_por_remito(p_remito uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r remitos%rowtype; v uuid;
begin
  select * into r from remitos where id = p_remito;
  if not found or r.estado in ('anulado', 'rechazado') then return; end if;
  update pedidos_unidad pu set estado = 'aceptado', respondido_por_nombre = 'Automático', respondido_at = now(),
    historial = _pu_log(pu.historial, 'Aceptado automáticamente: se emitió el remito ' || r.punto_venta || '-' || r.numero, 'Automático')
  where pu.estado = 'asignado'
    and (r.transportista_id is null or r.transportista_id = pu.transportista_id)
    and (pu.orden_id = any (_ordenes_de_remito(r.id)) or (r.pedido_interno_id is not null and pu.interno_id = r.pedido_interno_id));
end $$;
revoke execute on function public._pu_aceptar_por_remito(uuid) from public, anon, authenticated;

create or replace function public._pu_remito_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _pu_aceptar_por_remito(new.id);
  return null;
end $$;
create or replace function public._pu_remito_items_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform _pu_aceptar_por_remito(new.remito_id);
  return null;
end $$;
drop trigger if exists pu_aceptar_remito on public.remitos;
create trigger pu_aceptar_remito after insert or update of orden_id, pedido_interno_id, transportista_id, estado on public.remitos
  for each row execute function public._pu_remito_trg();
drop trigger if exists pu_aceptar_remito_items on public.remito_items;
create trigger pu_aceptar_remito_items after insert or update of orden_linea_id on public.remito_items
  for each row when (new.orden_linea_id is not null) execute function public._pu_remito_items_trg();

-- 3) Arreglar lo que ya está trabado
do $$
declare n1 int; n2 int := 0; v uuid;
begin
  update pedidos_unidad pu set estado = 'aceptado', respondido_por_nombre = 'Automático', respondido_at = now(),
    historial = _pu_log(pu.historial, 'Aceptado automáticamente: el transporte no usa el portal', 'Automático')
  where pu.estado = 'asignado' and not coalesce((select portal from transportistas where id = pu.transportista_id), false);
  get diagnostics n1 = row_count;
  for v in select distinct r.id from remitos r join pedidos_unidad pu on pu.estado = 'asignado'
             and (pu.orden_id = any (_ordenes_de_remito(r.id)) or (r.pedido_interno_id is not null and pu.interno_id = r.pedido_interno_id))
           where r.estado not in ('anulado', 'rechazado') loop
    perform _pu_aceptar_por_remito(v);
  end loop;
  select count(*) into n2 from pedidos_unidad where historial::text like '%Aceptado automáticamente: se emitió el remito%';
  raise notice 'migration_133: % aceptados por transporte sin portal, % aceptados por remito emitido.', n1, n2;
end $$;
