-- migration_138: comparativo de transportes (Admin y Logística).
--  comparar_tarifas(kms[], kg): para cada transporte con tarifa vigente, el costo de un viaje a cada distancia pedida,
--  con las mismas reglas que Movimientos (_mov_tarifa):
--   * tarifario (FETRA, DAS…): valor $/tn del tramo de km más cercano × max(aforo de la unidad, kg/1000) − descuento.
--     Se devuelve una fila por unidad con aforo propio (Semi; Chasis y Bitren si el acuerdo los tiene).
--   * tarifa propia del transporte: $/km × km, o monto fijo. La vigente más nueva de cada concepto.
-- Solo lectura. Se puede volver a correr.

create or replace function public.comparar_tarifas(p_kms numeric[], p_kg numeric default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; v_out jsonb := '[]'::jsonb; a record; t record; u record; k numeric; v_val numeric; v_af numeric; v_costos jsonb; v_kg numeric := nullif(p_kg, 0);
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  if p_kms is null or cardinality(p_kms) = 0 then raise exception 'Faltan los km'; end if;
  if cardinality(p_kms) > 20 then raise exception 'Hasta 20 distancias'; end if;

  -- Tarifarios por tonelada (con aforo por unidad)
  for a in select ac.*, tr.nombre as transporte, tf.nombre as tarifario
           from transporte_acuerdos ac join transportistas tr on tr.id = ac.transportista_id join tarifarios tf on tf.id = ac.tarifario_id
           where ac.tarifario_id is not null loop
    for u in select * from (values ('Semi', a.aforo_tn), ('Chasis', a.aforo_chasis_tn), ('Bitren T1', a.aforo_bitren_t1_tn), ('Bitren T2', a.aforo_bitren_t2_tn)) x(unidad, aforo)
             where x.unidad = 'Semi' or x.aforo is not null loop
      v_af := nullif(greatest(coalesce(u.aforo, 0), coalesce(v_kg, 0) / 1000), 0);
      v_costos := '[]'::jsonb;
      foreach k in array p_kms loop
        select valor into v_val from tarifario_km where tarifario_id = a.tarifario_id order by abs(km - round(k)), km limit 1;
        v_costos := v_costos || jsonb_build_object('km', k, 'valor', v_val,
          'subtotal', case when v_val is not null and v_af is not null then round(v_val * v_af * (1 - coalesce(a.descuento_pct, 0) / 100), 2) end,
          'falta', case when v_val is null then 'tarifario sin valores' when v_af is null then 'faltan los kg (sin aforo)' end);
      end loop;
      v_out := v_out || jsonb_build_object('transporte', a.transporte, 'transportista_id', a.transportista_id, 'fuente', 'tarifario',
        'tarifa', a.tarifario, 'equipo', u.unidad, 'modo', 'tn', 'aforo', v_af, 'aforo_min', u.aforo, 'descuento', coalesce(a.descuento_pct, 0), 'costos', v_costos);
    end loop;
  end loop;

  -- Tarifas propias ($/km o monto fijo): la vigente más nueva de cada concepto
  for t in select distinct on (ta.transportista_id, lower(btrim(coalesce(nullif(split_part(ta.nombre, ' / ', 2), ''), ta.nombre))))
             ta.*, tr.nombre as transporte, btrim(coalesce(nullif(split_part(ta.nombre, ' / ', 2), ''), ta.nombre)) as concepto_txt
           from tarifas ta join transportistas tr on tr.id = ta.transportista_id
           where ta.activa and ta.vigente_desde <= _hoy_ar()
           order by ta.transportista_id, lower(btrim(coalesce(nullif(split_part(ta.nombre, ' / ', 2), ''), ta.nombre))), ta.vigente_desde desc loop
    v_costos := '[]'::jsonb;
    foreach k in array p_kms loop
      v_costos := v_costos || jsonb_build_object('km', k, 'valor', t.valor,
        'subtotal', round(case when t.modo = 'fijo' then t.valor else t.valor * round(k) end, 2));
    end loop;
    v_out := v_out || jsonb_build_object('transporte', t.transporte, 'transportista_id', t.transportista_id, 'fuente', 'tarifa',
      'tarifa', t.nombre, 'equipo', t.concepto_txt, 'modo', t.modo, 'aforo', null, 'descuento', 0, 'vigente_desde', t.vigente_desde, 'costos', v_costos);
  end loop;
  return v_out;
end $$;
revoke execute on function public.comparar_tarifas(numeric[], numeric) from public, anon;
grant execute on function public.comparar_tarifas(numeric[], numeric) to authenticated;

notify pgrst, 'reload schema';
