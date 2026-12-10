-- migration_104: Calculadora de fletes (Admin, Logística y solicitante).
-- * El Admin define qué tipos de equipo (de "Tipos de unidad") se pueden cotizar y con qué tarifa:
--     tarifario por km (FETRA / CATAC / DAS…, $/tn × aforo), $ por km, o importe fijo; aforo mínimo (tn) y descuento %.
-- * Se cotiza sobre el equipo, sin transporte. Km = recorrido (solo ida) que arma la pantalla.
-- * Tarifario: $/tn del km más cercano × el mayor entre el aforo del equipo y los kg / 1000 × (1 − descuento) × camiones.
-- * El solicitante ve un solo precio (neto + IVA); Admin y Logística ven también el detalle del cálculo.
-- Idempotente: se puede volver a correr.

create table if not exists calc_equipos (
  id uuid primary key default gen_random_uuid(),
  tipo_unidad_id uuid not null unique references tipos_unidad (id) on delete cascade,
  modo text not null default 'tarifario' check (modo in ('tarifario', 'km', 'fijo')),
  tarifario_id uuid references tarifarios (id) on delete set null,
  valor numeric check (valor is null or valor >= 0),          -- $/km (modo km) o $ por viaje (modo fijo)
  aforo_tn numeric check (aforo_tn is null or aforo_tn >= 0), -- mínimo a cobrar (tarifario)
  descuento_pct numeric not null default 0 check (descuento_pct >= 0 and descuento_pct < 100),
  activo boolean not null default true,
  editado_por text,
  updated_at timestamptz not null default now(),
  check (modo <> 'tarifario' or tarifario_id is not null),
  check (modo = 'tarifario' or valor is not null)
);
alter table calc_equipos enable row level security;
drop policy if exists calc_equipos_lee on calc_equipos;
create policy calc_equipos_lee on calc_equipos for select to authenticated using (is_admin() or es_logistica());
drop policy if exists calc_equipos_admin on calc_equipos;
create policy calc_equipos_admin on calc_equipos for all to authenticated using (is_admin()) with check (is_admin());

-- Equipos que se pueden cotizar (solo nombre: lo ve también el solicitante)
create or replace function public.calc_equipos_lista()
returns table (id uuid, nombre text) language sql stable security definer set search_path = public as $$
  select e.id, t.nombre from calc_equipos e join tipos_unidad t on t.id = e.tipo_unidad_id
  where e.activo and t.activo and (select rol from profiles where id = auth.uid()) in ('admin', 'logistica', 'solicitante')
  order by t.orden nulls last, t.nombre
$$;

create or replace function public.calcular_flete(p_equipo uuid, p_km numeric, p_kg numeric, p_camiones int default 1)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_user profiles%rowtype; e calc_equipos%rowtype; v_nombre text; v_tar text; v_valor numeric; v_aforo numeric; v_km numeric; v_n int; v_neto numeric;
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
  elsif e.modo = 'km' then
    v_valor := e.valor; v_neto := e.valor * v_km;
  else
    v_valor := e.valor; v_neto := e.valor;
  end if;
  v_neto := round(v_neto * (1 - e.descuento_pct / 100) * v_n, 2);
  return jsonb_build_object('equipo', v_nombre, 'km', v_km, 'camiones', v_n, 'neto', v_neto, 'iva', round(v_neto * 0.21, 2), 'total', round(v_neto * 1.21, 2))
    || case when v_user.rol in ('admin', 'logistica') then jsonb_build_object('detalle', jsonb_build_object(
         'modo', e.modo, 'tarifario', v_tar, 'valor', v_valor, 'aforo_tn', v_aforo, 'aforo_min', e.aforo_tn, 'descuento_pct', e.descuento_pct)) else '{}'::jsonb end;
end $$;

revoke execute on function public.calc_equipos_lista() from public, anon;
grant execute on function public.calc_equipos_lista() to authenticated;
revoke execute on function public.calcular_flete(uuid, numeric, numeric, int) from public, anon;
grant execute on function public.calcular_flete(uuid, numeric, numeric, int) to authenticated;

notify pgrst, 'reload schema';
