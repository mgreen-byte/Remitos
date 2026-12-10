-- migration_108: la planta ve qué transporte tiene asignado cada orden apenas Logística lo asigna
-- (antes lo veía recién cuando el transporte cargaba la unidad).
-- Lectura de pedidos_unidad para las órdenes que el usuario ya puede ver (las de su planta). Solo lectura.
-- Idempotente: se puede volver a correr.
drop policy if exists pu_planta on pedidos_unidad;
create policy pu_planta on pedidos_unidad for select to authenticated
  using (orden_id is not null and estado in ('asignado', 'aceptado') and orden_id in (select id from ordenes_carga));
notify pgrst, 'reload schema';
