-- migration_135: autoimpresión — un CAI para varias plantas, activación planta por planta, sin leyenda extra.
--  * talonarios_autoimpresion: estados nuevos "cargado" (sin activar) y "pausado" (vuelve al preimpreso).
--    Solo los "activo" con CAI vigente numeran remitos (como hasta ahora).
--  * cargar_cai_auto(cai, vencimiento, plantas[{planta_id, pv}]): un talonario por planta, todos "cargado".
--  * activar_talonario_auto / pausar_talonario_auto. La baja ahora también vale para cargados y pausados.
--  * La leyenda deja de ser obligatoria: el pie del remito nuevo lleva CAI y vencimiento (OK del contador).
--  * Plantas: El Azul con el domicilio de la constancia del CAI; La Bélgica (domicilio de planta) también;
--    Ninci Agüero reactivada, con su domicilio fiscal de la constancia.
-- Idempotente: se puede volver a correr.

alter table public.talonarios_autoimpresion drop constraint if exists talonarios_autoimpresion_estado_check;
alter table public.talonarios_autoimpresion add constraint talonarios_autoimpresion_estado_check
  check (estado in ('cargado', 'activo', 'pausado', 'cerrado'));
alter table public.talonarios_autoimpresion add column if not exists activado_at timestamptz;
alter table public.talonarios_autoimpresion add column if not exists activado_por_nombre text;

-- Carga de un CAI para varias plantas
create or replace function public.cargar_cai_auto(p_cai text, p_vencimiento date, p_plantas jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; e jsonb; v_planta uuid; v_pv text; v_n int := 0; v_nom text; v_emp text; v_emp0 text; v_pvs text[] := '{}';
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo el administrador puede cargar talonarios'; end if;
  if p_cai is null or btrim(p_cai) !~ '^[0-9]{14}$' then raise exception 'El CAI tiene que tener 14 números'; end if;
  if p_vencimiento is null then raise exception 'Falta el vencimiento del CAI'; end if;
  if p_vencimiento < _hoy_ar() then raise exception 'El vencimiento del CAI ya pasó'; end if;
  if p_plantas is null or jsonb_typeof(p_plantas) <> 'array' or jsonb_array_length(p_plantas) = 0 then raise exception 'Elegí al menos una planta'; end if;
  for e in select * from jsonb_array_elements(p_plantas) loop
    v_planta := nullif(e->>'planta_id', '')::uuid;
    v_pv := btrim(coalesce(e->>'pv', ''));
    select nombre, empresa into v_nom, v_emp from plantas where id = v_planta;
    if v_nom is null then raise exception 'Una de las plantas no existe'; end if;
    if v_emp0 is null then v_emp0 := v_emp; elsif v_emp is distinct from v_emp0 then raise exception 'Todas las plantas tienen que ser de la misma empresa (el CAI es de una sola)'; end if;
    if v_pv !~ '^[0-9]{1,4}$' then raise exception '%: el punto de venta tiene que ser numérico (hasta 4 dígitos)', v_nom; end if;
    v_pv := lpad(v_pv, 4, '0');
    if v_pv = any (v_pvs) then raise exception 'El punto de venta % está repetido', v_pv; end if;
    v_pvs := v_pvs || v_pv;
    if exists (select 1 from talonarios_autoimpresion where planta_id = v_planta and estado <> 'cerrado') then
      raise exception '%: ya tiene un talonario de autoimpresión (cargado, activo o pausado). Si cambió el CAI, editalo o dalo de baja primero.', v_nom;
    end if;
    if exists (select 1 from talonarios_autoimpresion where estado <> 'cerrado' and _serie(planta_id, punto_venta) = _serie(v_planta, v_pv)) then
      raise exception 'El punto de venta % ya está asignado a otra planta', v_pv;
    end if;
    if exists (select 1 from remitos r where r.serie = _serie(v_planta, v_pv) and r.talonario_auto_id is null) then
      raise exception '%: el punto de venta % ya tiene remitos preimpresos; la autoimpresión necesita un punto de venta propio.', v_nom, v_pv;
    end if;
    insert into talonarios_autoimpresion (planta_id, punto_venta, cai, cai_vencimiento, estado, creado_por, creado_por_nombre)
    values (v_planta, v_pv, btrim(p_cai), p_vencimiento, 'cargado', v_user.id, v_user.nombre);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke execute on function public.cargar_cai_auto(text, date, jsonb) from public, anon;
grant execute on function public.cargar_cai_auto(text, date, jsonb) to authenticated;

create or replace function public.activar_talonario_auto(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; t talonarios_autoimpresion%rowtype; p plantas%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo el administrador puede activar talonarios'; end if;
  select * into t from talonarios_autoimpresion where id = p_id for update;
  if not found then raise exception 'El talonario no existe'; end if;
  if t.estado = 'activo' then return; end if;
  if t.estado = 'cerrado' then raise exception 'El talonario está dado de baja'; end if;
  if t.cai_vencimiento < _hoy_ar() then raise exception 'El CAI venció el %: cargá el nuevo antes de activar.', to_char(t.cai_vencimiento, 'DD/MM/YYYY'); end if;
  select * into p from plantas where id = t.planta_id;
  if not p.activa then raise exception 'La planta % está desactivada', p.nombre; end if;
  if coalesce(p.empresa, '') not in ('ms', 'stine') then raise exception 'La planta % no tiene empresa asignada (Administración → Plantas)', p.nombre; end if;
  if nullif(btrim(coalesce(p.domicilio_fiscal, p.domicilio, '')), '') is null then raise exception 'Falta el domicilio de la planta % (Administración → Plantas)', p.nombre; end if;
  if exists (select 1 from talonarios_autoimpresion where planta_id = t.planta_id and estado = 'activo' and id <> t.id) then
    raise exception 'La planta % ya tiene otro talonario de autoimpresión activo', p.nombre;
  end if;
  update talonarios_autoimpresion set estado = 'activo', activado_at = now(), activado_por_nombre = v_user.nombre where id = p_id;
end $$;
revoke execute on function public.activar_talonario_auto(uuid) from public, anon;
grant execute on function public.activar_talonario_auto(uuid) to authenticated;

create or replace function public.pausar_talonario_auto(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo el administrador puede pausar talonarios'; end if;
  update talonarios_autoimpresion set estado = 'pausado' where id = p_id and estado = 'activo';
  if not found then raise exception 'El talonario no está activo'; end if;
end $$;
revoke execute on function public.pausar_talonario_auto(uuid) from public, anon;
grant execute on function public.pausar_talonario_auto(uuid) to authenticated;

-- La baja vale para cargados, activos y pausados
create or replace function public.cerrar_talonario_auto(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol <> 'admin' then raise exception 'Solo el administrador puede dar de baja talonarios'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'Indicá el motivo'; end if;
  update talonarios_autoimpresion set estado = 'cerrado', cerrado_at = now(), cerrado_por_nombre = v_user.nombre, motivo_cierre = btrim(p_motivo)
  where id = p_id and estado <> 'cerrado';
  if not found then raise exception 'El talonario no existe o ya está dado de baja'; end if;
end $$;

-- Leyenda: ya no es obligatoria (emisión e info para la pantalla de remitos)
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._emitir_remito_base45(jsonb, jsonb)'::regprocedure);
  if position('Falta cargar la leyenda del CAI' in d) > 0 then
    n := regexp_replace(d, 'if\s+nullif\(btrim\(coalesce\(v_auto\.leyenda,\s*''''\)\),\s*''''\)\s+is\s+null\s+then\s+raise\s+exception\s+''Falta cargar la leyenda del CAI[^;]*;\s*end\s+if;', '-- (la leyenda del CAI ya no es obligatoria: migration_135)');
    if n = d then raise exception 'migration_135: _emitir_remito_base45 no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.info_autoimpresion(uuid)'::regprocedure);
  if position('''leyenda_ok'', true' in d) = 0 then
    n := regexp_replace(d, '''leyenda_ok'',\s*nullif\(btrim\(coalesce\(t\.leyenda,\s*''''\)\),\s*''''\)\s+is\s+not\s+null', '''leyenda_ok'', true');
    if n = d then raise exception 'migration_135: info_autoimpresion no tiene el texto esperado (avisale a Claude)'; end if;
    execute n;
  end if;
end $$;

-- Plantas (domicilios según las constancias de CAI)
update public.plantas set domicilio = 'AV. JUAN DOMINGO PERON 2254 - MONTE MAIZ | CORDOBA', localidad = 'MONTE MAIZ', codigo_postal = '2659'
  where id = 'a2960bde-6d0a-4fdf-8894-3f3bd26818f6';
update public.plantas set domicilio = 'RUTA 304 KM 42 - BURRUYACU | TUCUMAN', domicilio_fiscal = 'RUTA 304 KM 42 | (4119) BURRUYACU | TUCUMAN'
  where id = 'c4c47eb7-2a36-4fbf-96b3-c2511a05d42d';
update public.plantas set activa = true, domicilio_fiscal = 'CAMINO A NINTEZ Y ENTRE RIOS | (5220) JESUS MARIA | CORDOBA', codigo_postal = '5220'
  where id = '8152d744-22c6-45e3-9276-e48500141026';

notify pgrst, 'reload schema';
