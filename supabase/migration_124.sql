-- migration_124: traslado de bolsones del stock intermedio con remito de la plataforma.
--  * En el catálogo, un producto marcado "Granel (intermedio)" (ej. Maíz · "ST9939 VIP3") representa el híbrido a granel.
--    Los bolsones se vinculan solos al producto granel cuyo nombre (o alias) coincide con el HÍBRIDO del Excel de Satus.
--  * El stock de ese producto por lote (tabla lotes) = cantidad de bolsones en la planta. Se recalcula al subir el Excel
--    y al vincular; así el traslado normal (que descuenta y suma stock por lote) funciona igual que con cualquier producto.
--  * Al registrar el traslado se eligen los bolsones que viajan: quedan "en tránsito" con el remito.
--    Cuando la planta de destino recibe el traslado, pasan a esa planta; si se rechaza o se anula, vuelven al origen.
-- Idempotente: se puede volver a correr.

alter table productos add column if not exists granel boolean not null default false;
alter table intermedio_bolsones add column if not exists producto_id uuid references productos (id);

-- Deja el stock del lote (producto granel) igual a los bolsones en stock de la planta
create or replace function public._intermedio_sync(p_planta uuid, p_producto uuid, p_lote text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_n int; v_id uuid; v_stock numeric; v_quien text;
begin
  if p_producto is null then return; end if;
  select count(*) into v_n from intermedio_bolsones where planta_id = p_planta and producto_id = p_producto and lote = p_lote and estado = 'stock';
  select id, stock into v_id, v_stock from lotes where planta_id = p_planta and producto_id = p_producto and lote = p_lote for update;
  if v_id is null then
    if v_n = 0 then return; end if;
    insert into lotes (planta_id, producto_id, lote) values (p_planta, p_producto, p_lote) returning id, stock into v_id, v_stock;
  end if;
  if v_stock = v_n then return; end if;
  select nombre into v_quien from profiles where id = auth.uid();
  update lotes set stock = v_n, activo = true where id = v_id;
  insert into movimientos_stock (lote_id, tipo, cantidad, stock_resultante, motivo, usuario_id, usuario_nombre)
  values (v_id, 'ajuste', v_n - v_stock, v_n, coalesce(p_motivo, 'Stock intermedio'), auth.uid(), v_quien);
end $$;
revoke execute on function public._intermedio_sync(uuid, uuid, text, text) from public, anon, authenticated;

-- Vincula los bolsones en stock con el producto granel del catálogo y recalcula el stock (de una planta, o de todas si p_planta es null)
create or replace function public._intermedio_vincular(p_planta uuid, p_motivo text)
returns int language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0;
begin
  update intermedio_bolsones b set producto_id = (
      select p.id from productos p
      where p.granel and p.activo and (upper(btrim(p.nombre)) = upper(btrim(b.hibrido))
        or exists (select 1 from unnest(coalesce(p.alias, '{}'::text[])) a where upper(btrim(a)) = upper(btrim(b.hibrido))))
      order by p.nombre limit 1)
  where (p_planta is null or b.planta_id = p_planta) and b.estado = 'stock';
  for r in select distinct planta_id, producto_id, lote from intermedio_bolsones where (p_planta is null or planta_id = p_planta) and estado = 'stock' and producto_id is not null loop
    perform _intermedio_sync(r.planta_id, r.producto_id, r.lote, p_motivo); v_n := v_n + 1;
  end loop;
  -- lotes granel de la planta que ya no tienen bolsones
  for r in select l.planta_id, l.producto_id, l.lote from lotes l join productos p on p.id = l.producto_id
           where p.granel and l.stock > 0 and (p_planta is null or l.planta_id = p_planta)
             and not exists (select 1 from intermedio_bolsones b where b.planta_id = l.planta_id and b.producto_id = l.producto_id and b.lote = l.lote and b.estado = 'stock') loop
    perform _intermedio_sync(r.planta_id, r.producto_id, r.lote, p_motivo);
  end loop;
  return v_n;
end $$;
revoke execute on function public._intermedio_vincular(uuid, text) from public, anon, authenticated;

-- Botón "Vincular con el catálogo" (Admin y Logística)
create or replace function public.intermedio_vincular()
returns int language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and activo and rol in ('admin', 'logistica')) then raise exception 'Solo Admin y Logística.'; end if;
  return _intermedio_vincular(null, 'Stock intermedio: vinculado con el catálogo');
end $$;
revoke execute on function public.intermedio_vincular() from public, anon;
grant execute on function public.intermedio_vincular() to authenticated;

-- Al subir el Excel: después de aplicar, vincula y recalcula el stock de esa planta
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.intermedio_importar(uuid,jsonb,text,boolean)'::regprocedure);
  if position('_intermedio_vincular' in d) > 0 then return; end if;
  n := regexp_replace(d, '(update intermedio_importes set nuevos[^;]*;)', E'\\1\n    perform _intermedio_vincular(p_planta, ''Excel de Satus '' || coalesce(p_archivo, ''''));');
  if n = d then raise exception 'migration_124: intermedio_importar no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

-- Bolsones que viajan en un traslado ya registrado
create or replace function public.intermedio_en_transito(p_remito uuid, p_ids uuid[])
returns int language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_r remitos%rowtype; g record; v_n int := 0; v_cant numeric;
begin
  select * into v_user from profiles where id = auth.uid() and activo;
  if v_user.id is null then raise exception 'Sesión no válida.'; end if;
  select * into v_r from remitos where id = p_remito;
  if v_r.id is null or v_r.tipo <> 'traslado' then raise exception 'El remito no es un traslado.'; end if;
  if v_user.rol not in ('admin', 'logistica') and v_r.planta_id is distinct from v_user.planta_id then raise exception 'No podés mover bolsones de otra planta.'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then return 0; end if;
  if exists (select 1 from intermedio_bolsones where id = any (p_ids) and (estado <> 'stock' or planta_id <> v_r.planta_id or producto_id is null)) then
    raise exception 'Algún bolsón elegido ya no está en stock en la planta de origen.';
  end if;
  -- Por lote, la cantidad de bolsones tiene que coincidir con la del remito
  for g in select producto_id, lote, count(*) n from intermedio_bolsones where id = any (p_ids) group by 1, 2 loop
    select coalesce(sum(ri.cantidad), 0) into v_cant from remito_items ri join lotes l on l.id = ri.lote_id
    where ri.remito_id = p_remito and l.producto_id = g.producto_id and l.lote = g.lote;
    if v_cant <> g.n then raise exception 'Lote %: el remito lleva % y se eligieron % bolsones.', g.lote, v_cant, g.n; end if;
  end loop;
  update intermedio_bolsones set estado = 'transito', remito_id = p_remito, updated_at = now() where id = any (p_ids);
  get diagnostics v_n = row_count;
  insert into intermedio_log (bolson_id, tipo, detalle, por)
  select id, 'traslado', format('Sale en el remito %s-%s', v_r.punto_venta, v_r.numero), v_user.nombre from intermedio_bolsones where id = any (p_ids);
  return v_n;
end $$;
revoke execute on function public.intermedio_en_transito(uuid, uuid[]) from public, anon;
grant execute on function public.intermedio_en_transito(uuid, uuid[]) to authenticated;

-- Recepción / rechazo / anulación del traslado: mueve los bolsones
create or replace function public._intermedio_remito_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_txt text := format('%s-%s', new.punto_venta, new.numero);
begin
  if new.estado is not distinct from old.estado then return new; end if;
  if new.estado = 'recibido' then
    insert into intermedio_log (bolson_id, tipo, detalle, por)
    select id, 'traslado', format('Recibido en destino (remito %s)', v_txt), new.recibido_por_nombre from intermedio_bolsones where remito_id = new.id and estado = 'transito';
    update intermedio_bolsones set planta_id = new.planta_destino_id, estado = 'stock', updated_at = now() where remito_id = new.id and estado = 'transito';
  elsif new.estado in ('rechazado', 'anulado') then
    insert into intermedio_log (bolson_id, tipo, detalle, por)
    select id, 'traslado', format('Vuelve al origen: remito %s %s', v_txt, new.estado), coalesce(new.recibido_por_nombre, '') from intermedio_bolsones where remito_id = new.id and estado = 'transito';
    update intermedio_bolsones set estado = 'stock', remito_id = null, updated_at = now() where remito_id = new.id and estado = 'transito';
  end if;
  return new;
end $$;
drop trigger if exists intermedio_remito_trg on remitos;
create trigger intermedio_remito_trg after update of estado on remitos for each row execute function public._intermedio_remito_trg();

-- Vincular lo que ya está cargado
select _intermedio_vincular(null, 'Stock intermedio: vinculado con el catálogo');

notify pgrst, 'reload schema';
