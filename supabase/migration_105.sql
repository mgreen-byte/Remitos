-- migration_105: Calculadora de fletes — los equipos "$ por km" (o importe fijo) pueden tomar una TARIFA cargada
-- (Administración → Tarifas, activa) en vez de escribir el valor. El valor se lee en el momento: si la tarifa cambia, la calculadora acompaña.
-- Si la tarifa se desactiva, ese equipo avisa que no tiene tarifa vigente. Se puede seguir escribiendo el valor a mano.
-- Idempotente: se puede volver a correr.

alter table calc_equipos add column if not exists tarifa_id uuid references tarifas (id) on delete set null;
alter table calc_equipos drop constraint if exists calc_equipos_check1;
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'calc_equipos'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%valor IS NOT NULL%' loop
    execute format('alter table calc_equipos drop constraint %I', c);
  end loop;
end $$;
alter table calc_equipos drop constraint if exists calc_equipos_valor_o_tarifa;
alter table calc_equipos add constraint calc_equipos_valor_o_tarifa check (modo = 'tarifario' or valor is not null or tarifa_id is not null);

create or replace function public.calcular_flete(p_equipo uuid, p_km numeric, p_kg numeric, p_camiones int default 1)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; e calc_equipos%rowtype; t tarifas%rowtype; v_nombre text; v_tar text; v_valor numeric; v_aforo numeric; v_km numeric; v_n int; v_neto numeric;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica', 'solicitante') then raise exception 'No tenés acceso a la calculadora de fletes.'; end if;
  select * into e from calc_equipos where id = p_equipo and activo;
  if not found then raise exception 'Ese equipo no está disponible para cotizar.'; end if;
  select nombre into v_nombre from tipos_unidad where id = e.tipo_unidad_id;
  v_km := round(coalesce(p_km, 0));
  v_n := greatest(coalesce(p_camiones, 1), 1);
  if e.modo <> 'fijo' and v_km <= 0 then raise exception 'Faltan los km del recorrido.'; end if;
  if e.modo = 'tarifario' then
    select nombre into v_tar from tarifarios where id = e.tarifario_id;
    select valor into v_valor from tarifario_km where tarifario_id = e.tarifario_id order by abs(km - v_km), km limit 1;
    if v_valor is null then raise exception 'El tarifario de este equipo no tiene valores cargados.'; end if;
    v_aforo := greatest(coalesce(e.aforo_tn, 0), coalesce(p_kg, 0) / 1000);
    if v_aforo <= 0 then raise exception 'Faltan los kg (el equipo no tiene aforo mínimo).'; end if;
    v_neto := v_valor * v_aforo;
  else
    if e.tarifa_id is not null then
      select * into t from tarifas where id = e.tarifa_id;
      if not found or not t.activa then raise exception 'Este equipo no tiene una tarifa vigente: avisale a Logística.'; end if;
      v_valor := t.valor; v_tar := t.nombre;
    else
      v_valor := e.valor;
    end if;
    v_neto := case when e.modo = 'km' then v_valor * v_km else v_valor end;
  end if;
  v_neto := round(v_neto * (1 - e.descuento_pct / 100) * v_n, 2);
  return jsonb_build_object('equipo', v_nombre, 'km', v_km, 'camiones', v_n, 'neto', v_neto, 'iva', round(v_neto * 0.21, 2), 'total', round(v_neto * 1.21, 2))
    || case when v_user.rol in ('admin', 'logistica') then jsonb_build_object('detalle', jsonb_build_object(
         'modo', e.modo, 'tarifario', v_tar, 'valor', v_valor, 'aforo_tn', v_aforo, 'aforo_min', e.aforo_tn, 'descuento_pct', e.descuento_pct)) else '{}'::jsonb end;
end $$;
revoke execute on function public.calcular_flete(uuid, numeric, numeric, int) from public, anon;
grant execute on function public.calcular_flete(uuid, numeric, numeric, int) to authenticated;

notify pgrst, 'reload schema';
