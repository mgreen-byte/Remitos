-- migration_141: Viaje compartido — el tipo de unidad (Chasis, Semi, …) se copia a todos los pedidos del viaje
-- Antes se guardaba solo en la orden donde se elegía.

create or replace function public.fijar_tipo_unidad(p_orden uuid, p_tipo text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_tipo text := nullif(btrim(coalesce(p_tipo, '')), ''); v_viaje uuid; m record;
begin
  if not is_admin() then raise exception 'Solo el administrador arma el pedido de unidad'; end if;
  update ordenes_carga set tipo_unidad = v_tipo where id = p_orden;
  v_viaje := _viaje_de('o', p_orden);
  if v_viaje is not null then
    for m in select * from _viaje_miembros(v_viaje) loop
      if m.k = 'o' and m.id <> p_orden then
        update ordenes_carga set tipo_unidad = v_tipo where id = m.id;
      elsif m.k = 'i' then
        update pedidos_internos set tipo_unidad = v_tipo where id = m.id;
      end if;
    end loop;
  end if;
end $$;

-- Viajes que ya están armados: si un solo tipo de unidad está elegido, se completa en los pedidos del viaje que no lo tienen
do $$
declare v record; v_tipo text; v_n int;
begin
  for v in select distinct viaje_id from (
             select viaje_id from ordenes_carga where viaje_id is not null and estado = 'activa'
             union select viaje_id from pedidos_internos where viaje_id is not null) x
  loop
    select min(t), count(distinct t) into v_tipo, v_n from (
      select o.tipo_unidad t from _viaje_miembros(v.viaje_id) vm join ordenes_carga o on vm.k = 'o' and o.id = vm.id
      union all
      select i.tipo_unidad from _viaje_miembros(v.viaje_id) vm join pedidos_internos i on vm.k = 'i' and i.id = vm.id) z
     where t is not null;
    continue when v_n <> 1;
    update ordenes_carga set tipo_unidad = v_tipo
     where tipo_unidad is null and id in (select id from _viaje_miembros(v.viaje_id) where k = 'o');
    update pedidos_internos set tipo_unidad = v_tipo
     where tipo_unidad is null and id in (select id from _viaje_miembros(v.viaje_id) where k = 'i');
  end loop;
end $$;
