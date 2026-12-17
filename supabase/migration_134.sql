-- migration_134: carga de DEVOLUCIONES desde Excel (Stock → Cargar desde el reporte → modo "Devolución / ingreso").
--  * Cada renglón suma su cantidad completa al lote (si no existe en esa planta, se da de alta), como un
--    ingreso con motivo "Devolución" + la nota que se escriba. No toca el stock inicial.
--  * Todo o nada: si un renglón falla, no se carga ninguno.
-- Se puede volver a correr.

create or replace function public.cargar_devolucion(p_filas jsonb, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_f jsonb; v_i int := 0; v_nuevos int := 0; v_sumados int := 0; v_unid numeric := 0;
  v_planta uuid; v_prod uuid; v_lote text; v_cant numeric; v_cat text; v_pref text; v_existe boolean; v_id uuid;
  v_motivo text := 'Devolución' || coalesce(' · ' || nullif(btrim(coalesce(p_nota, '')), ''), '');
begin
  if not is_admin() then raise exception 'Solo el administrador puede cargar stock'; end if;
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'No hay filas para cargar'; end if;
  if jsonb_array_length(p_filas) > 2000 then raise exception 'Máximo 2000 filas por carga'; end if;
  for v_f in select * from jsonb_array_elements(p_filas) loop
    v_i := v_i + 1;
    begin
      v_pref := _prefijo(v_f->>'prefijo');
      if v_pref is not null then insert into prefijos_precinto (prefijo) values (v_pref) on conflict (prefijo) do nothing; end if;
      if v_f->>'producto_id' is null then continue; end if; -- renglón solo de prefijo
      v_planta := (v_f->>'planta_id')::uuid;
      v_prod := (v_f->>'producto_id')::uuid;
      v_lote := upper(btrim(v_f->>'lote'));
      v_cant := (v_f->>'cantidad')::numeric;
      v_cat := nullif(btrim(coalesce(v_f->>'categoria', '')), '');
      if v_cant is null or v_cant <= 0 then raise exception 'La cantidad tiene que ser mayor a cero'; end if;
      v_existe := exists (select 1 from lotes where planta_id = v_planta and producto_id = v_prod and lote = v_lote);
      v_id := cargar_stock(v_prod, v_lote, v_cant, v_planta, v_motivo);
      if not v_existe then
        update lotes set categoria_semilla = coalesce(v_cat, categoria_semilla) where id = v_id;
        v_nuevos := v_nuevos + 1;
      else
        v_sumados := v_sumados + 1;
      end if;
      v_unid := v_unid + v_cant;
    exception when others then
      raise exception 'Fila %: %', v_i, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('nuevos', v_nuevos, 'sumados', v_sumados, 'unidades', v_unid);
end $$;
revoke execute on function public.cargar_devolucion(jsonb, text) from public, anon;
grant execute on function public.cargar_devolucion(jsonb, text) to authenticated;

notify pgrst, 'reload schema';
