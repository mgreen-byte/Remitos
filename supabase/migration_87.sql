-- migration_87: Pedido interno — varias descargas con detalle, ubicación junto a contacto, reparto de Departamento y Clase,
-- Categoría y Traspaso solo para Logística/Admin. Horario de presentación: solo Logística/Admin (la planta ya no).

alter table public.pedidos_internos
  add column if not exists descarga_detalle text,
  add column if not exists departamentos jsonb not null default '[]'::jsonb,
  add column if not exists clases jsonb not null default '[]'::jsonb;

-- Los pedidos existentes: un solo departamento / clase al 100 %
update public.pedidos_internos set departamentos = jsonb_build_array(jsonb_build_object('id', departamento_id, 'pct', 100))
 where departamento_id is not null and departamentos = '[]'::jsonb;
update public.pedidos_internos set clases = jsonb_build_array(jsonb_build_object('id', clase_id, 'pct', 100))
 where clase_id is not null and clases = '[]'::jsonb;

-- Reparto: [{id, pct}] de una lista contable; los % suman 100. Si viene solo el id (formato viejo), 100 %.
create or replace function public._pi_parse_reparto(p_arr jsonb, p_id text, p_lista text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e jsonb; v_out jsonb := '[]'::jsonb; v_id uuid; v_pct numeric; v_tot numeric := 0; v_ids uuid[] := '{}';
  v_nom text := case p_lista when 'departamento' then 'Departamento' else 'Clase' end;
begin
  if p_arr is null or jsonb_typeof(p_arr) <> 'array' or jsonb_array_length(p_arr) = 0 then
    if nullif(p_id, '') is null then return '[]'::jsonb; end if;
    return jsonb_build_array(jsonb_build_object('id', p_id::uuid, 'pct', 100));
  end if;
  for e in select * from jsonb_array_elements(p_arr) loop
    v_id := nullif(e->>'id', '')::uuid;
    if v_id is null then continue; end if;
    if v_id = any(v_ids) then raise exception '%: está repetido el mismo valor.', v_nom; end if;
    if not exists (select 1 from listas_contables where id = v_id and lista = p_lista) then raise exception '%: el valor elegido no es de esa lista.', v_nom; end if;
    v_pct := coalesce(nullif(replace(regexp_replace(coalesce(e->>'pct', ''), '[^0-9,.]', '', 'g'), ',', '.'), '')::numeric, case when jsonb_array_length(p_arr) = 1 then 100 end);
    if v_pct is null or v_pct <= 0 or v_pct > 100 then raise exception '%: cada uno tiene que tener un porcentaje entre 0 y 100.', v_nom; end if;
    v_ids := v_ids || v_id; v_tot := v_tot + v_pct;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'pct', round(v_pct, 2)));
  end loop;
  if jsonb_array_length(v_out) > 0 and abs(v_tot - 100) > 0.01 then raise exception '%: los porcentajes suman % y tienen que sumar 100.', v_nom, round(v_tot, 2); end if;
  return coalesce((select jsonb_agg(x order by (x->>'pct')::numeric desc) from jsonb_array_elements(v_out) x), '[]'::jsonb);
end $$;

-- Texto: "PRODUCCIÓN 60% / ENSAYOS 40%" (si es uno solo, el nombre)
create or replace function public._pi_reparto_txt(p_arr jsonb, p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when coalesce(jsonb_array_length(p_arr), 0) <= 1 then (select nombre from listas_contables where id = coalesce((p_arr->0->>'id')::uuid, p_id))
    else (select string_agg(lc.nombre || ' ' || trim(to_char((e->>'pct')::numeric, 'FM990.##')) || '%', ' / ' order by n)
          from jsonb_array_elements(p_arr) with ordinality t(e, n) join listas_contables lc on lc.id = (e->>'id')::uuid) end
$$;
create or replace function public._pi_reparto_json(p_arr jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', lc.id, 'nombre', lc.nombre, 'pct', (e->>'pct')::numeric) order by n), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_arr, '[]'::jsonb)) with ordinality t(e, n) join listas_contables lc on lc.id = (e->>'id')::uuid
$$;

-- Si alguien cambia solo departamento_id / clase_id (p. ej. desde Movimientos), el reparto pasa a ese valor al 100 %
create or replace function public._pi_sync_reparto()
returns trigger language plpgsql as $$
begin
  if new.departamento_id is distinct from old.departamento_id and new.departamentos is not distinct from old.departamentos then
    new.departamentos := case when new.departamento_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('id', new.departamento_id, 'pct', 100)) end;
  end if;
  if new.clase_id is distinct from old.clase_id and new.clases is not distinct from old.clases then
    new.clases := case when new.clase_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('id', new.clase_id, 'pct', 100)) end;
  end if;
  return new;
end $$;
drop trigger if exists pi_sync_reparto on public.pedidos_internos;
create trigger pi_sync_reparto before update on public.pedidos_internos for each row execute function public._pi_sync_reparto();

do $$
declare v_def text;
begin
  -- _pi_datos: detalle por parada y de la descarga final, reparto, categoría ya no obligatoria para el solicitante
  v_def := pg_get_functiondef('public._pi_datos(jsonb)'::regprocedure);
  if position('descarga_detalle' in v_def) = 0 then
    if position($q$'contacto', nullif(btrim(e->>'contacto'), ''), 'telefono', nullif(btrim(e->>'telefono'), ''))));$q$ in v_def) = 0
       or position($q$r.categoria_id := nullif(p->>'categoria_id', '')::uuid;$q$ in v_def) = 0
       or position($q$if r.categoria_id is null then v_falta := v_falta || 'categoría'::text; end if;$q$ in v_def) = 0 then
      raise exception '_pi_datos no tiene el texto esperado: avisale a Claude';
    end if;
    v_def := replace(v_def, $q$'contacto', nullif(btrim(e->>'contacto'), ''), 'telefono', nullif(btrim(e->>'telefono'), ''))));$q$,
                            $q$'contacto', nullif(btrim(e->>'contacto'), ''), 'telefono', nullif(btrim(e->>'telefono'), ''), 'detalle', nullif(btrim(e->>'detalle'), ''))));$q$);
    v_def := replace(v_def, $q$r.categoria_id := nullif(p->>'categoria_id', '')::uuid;$q$,
                            $q$r.categoria_id := nullif(p->>'categoria_id', '')::uuid;
  r.descarga_detalle := nullif(btrim(p->>'descarga_detalle'), '');
  r.departamentos := _pi_parse_reparto(p->'departamentos', p->>'departamento_id', 'departamento');
  r.clases := _pi_parse_reparto(p->'clases', p->>'clase_id', 'clase');
  r.departamento_id := (r.departamentos->0->>'id')::uuid;
  r.clase_id := (r.clases->0->>'id')::uuid;$q$);
    v_def := replace(v_def, $q$if r.categoria_id is null then v_falta := v_falta || 'categoría'::text; end if;$q$, '');
    v_def := replace(v_def, $q$Si es un traspaso de stock, tildá "Traspaso de stock".$q$, $q$Si es un traspaso de stock, lo marca Logística ("Traspaso de stock").$q$);
    execute v_def;
  end if;

  -- crear_pedido_interno: guarda lo nuevo; el solicitante no elige Categoría ni Traspaso
  v_def := pg_get_functiondef('public.crear_pedido_interno(jsonb)'::regprocedure);
  if position('descarga_detalle' in v_def) = 0 then
    if position($q$if v_user.rol = 'solicitante' then r.cuenta_id := null; end if;$q$ in v_def) = 0
       or position('categoria_id, tipo_unidad, traspaso,' in v_def) = 0 or position('r.categoria_id, r.tipo_unidad, r.traspaso,' in v_def) = 0 then
      raise exception 'crear_pedido_interno no tiene el texto esperado: avisale a Claude';
    end if;
    v_def := replace(v_def, $q$if v_user.rol = 'solicitante' then r.cuenta_id := null; end if;$q$,
                            $q$if v_user.rol = 'solicitante' then r.cuenta_id := null; r.categoria_id := null; r.traspaso := false; end if;$q$);
    v_def := replace(v_def, 'categoria_id, tipo_unidad, traspaso,', 'categoria_id, tipo_unidad, traspaso, descarga_detalle, departamentos, clases,');
    v_def := replace(v_def, 'r := _pi_datos(p);', $q$if v_user.rol = 'solicitante' then p := p - 'traspaso'; end if;
  r := _pi_datos(p);$q$);
    v_def := replace(v_def, 'r.categoria_id, r.tipo_unidad, r.traspaso,', 'r.categoria_id, r.tipo_unidad, r.traspaso, r.descarga_detalle, r.departamentos, r.clases,');
    execute v_def;
  end if;

  -- _pi_json: detalle de paradas y descarga; reparto
  v_def := pg_get_functiondef('public._pi_json(pedidos_internos, boolean)'::regprocedure);
  if position('descarga_detalle' in v_def) = 0 then
    if position($q$'bolsas', e->'bolsas', 'kilos', e->'kilos')$q$ in v_def) = 0
       or position($q$'descarga', _punto(v.descarga_planta_id, v.descarga_lugar_id, v.descarga_contacto, v.descarga_telefono),$q$ in v_def) = 0
       or position($q$'departamento', (select nombre from listas_contables where id = v.departamento_id), 'clase', (select nombre from listas_contables where id = v.clase_id),$q$ in v_def) = 0 then
      raise exception '_pi_json no tiene el texto esperado: avisale a Claude';
    end if;
    v_def := replace(v_def, $q$'bolsas', e->'bolsas', 'kilos', e->'kilos')$q$, $q$'bolsas', e->'bolsas', 'kilos', e->'kilos', 'detalle', e->>'detalle')$q$);
    v_def := replace(v_def, $q$'descarga', _punto(v.descarga_planta_id, v.descarga_lugar_id, v.descarga_contacto, v.descarga_telefono),$q$,
                            $q$'descarga', _punto(v.descarga_planta_id, v.descarga_lugar_id, v.descarga_contacto, v.descarga_telefono) || jsonb_strip_nulls(jsonb_build_object('detalle', v.descarga_detalle)),$q$);
    v_def := replace(v_def, $q$'departamento', (select nombre from listas_contables where id = v.departamento_id), 'clase', (select nombre from listas_contables where id = v.clase_id),$q$,
                            $q$'departamento', _pi_reparto_txt(v.departamentos, v.departamento_id), 'clase', _pi_reparto_txt(v.clases, v.clase_id),
    'departamentos', _pi_reparto_json(v.departamentos), 'clases', _pi_reparto_json(v.clases),$q$);
    execute v_def;
  end if;

  -- Movimientos: departamento y clase con el reparto en una celda
  v_def := pg_get_functiondef('public._movimientos_todo(date, date)'::regprocedure);
  if position('_pi_reparto_txt' in v_def) = 0 then
    if position($q$'departamento', (select nombre from listas_contables where id = pi.departamento_id),$q$ in v_def) = 0 then raise exception '_movimientos_todo no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, $q$'departamento', (select nombre from listas_contables where id = pi.departamento_id),$q$, $q$'departamento', _pi_reparto_txt(pi.departamentos, pi.departamento_id),$q$);
    v_def := replace(v_def, $q$'clase', (select nombre from listas_contables where id = pi.clase_id),$q$, $q$'clase', _pi_reparto_txt(pi.clases, pi.clase_id),$q$);
    execute v_def;
  end if;

  -- Horario de presentación: solo Admin y Logística
  v_def := pg_get_functiondef('public.fijar_hora_orden(uuid, text)'::regprocedure);
  if position($q$v_user.rol = 'operador'$q$ in v_def) > 0 then
    v_def := regexp_replace(v_def, $q$\s*or \(v_user\.rol = 'operador' and \(.*?l\.planta_id = v_user\.planta_id\)\)\)\)$q$, ')', 's');
    if position($q$v_user.rol = 'operador'$q$ in v_def) > 0 then raise exception 'fijar_hora_orden no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, 'No podés cambiar el horario de esta orden.', 'El horario de presentación lo cargan Logística o Administración.');
    execute v_def;
  end if;
end $$;

create or replace function public.editar_pedido_interno(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_p pedidos_internos; r pedidos_internos; c text[] := '{}'; v_cuenta uuid; v_area uuid; v_entregado boolean;
begin
  v_user := _usuario_activo();
  select * into v_p from pedidos_internos where id = p_id for update;
  if not found then raise exception 'El pedido no existe.'; end if;
  if not _pi_editable(v_user, v_p) then
    raise exception '%', case when v_user.rol = 'solicitante' then 'El pedido ya fue asignado a un transporte: los cambios pedíselos a Logística.'
                              when v_p.estado = 'cancelado' then 'El pedido está cancelado.'
                              else 'El pedido ya se entregó: solo el administrador lo puede modificar.' end;
  end if;
  if v_user.rol not in ('admin', 'logistica') then p := p || jsonb_build_object('traspaso', v_p.traspaso); end if;
  r := _pi_datos(p);
  v_cuenta := case when v_user.rol in ('admin', 'logistica') then r.cuenta_id else v_p.cuenta_id end;
  v_area := case when v_user.rol in ('admin', 'logistica') then coalesce(nullif(p->>'area_id', '')::uuid, v_p.area_id) else v_p.area_id end;
  -- Categoría y Traspaso los define Logística: el solicitante no los cambia
  if v_user.rol not in ('admin', 'logistica') then r.categoria_id := v_p.categoria_id; r.traspaso := v_p.traspaso; end if;
  v_entregado := exists (select 1 from pedidos_unidad pu where pu.interno_id = p_id and pu.entrega_at is not null);

  -- Qué cambió
  if r.fecha_carga is distinct from v_p.fecha_carga then c := c || ('Fecha: ' || coalesce(to_char(v_p.fecha_carga, 'DD/MM'), '—') || ' → ' || coalesce(to_char(r.fecha_carga, 'DD/MM'), '—')); end if;
  if r.hora is distinct from v_p.hora then c := c || ('Hora: ' || coalesce(to_char(v_p.hora, 'HH24:MI'), '—') || ' → ' || coalesce(to_char(r.hora, 'HH24:MI'), '—')); end if;
  if (r.carga_planta_id, r.carga_lugar_id) is distinct from (v_p.carga_planta_id, v_p.carga_lugar_id) then
    c := c || ('Carga: ' || _pi_nom_punto(v_p.carga_planta_id, v_p.carga_lugar_id) || ' → ' || _pi_nom_punto(r.carga_planta_id, r.carga_lugar_id)); end if;
  if (r.descarga_planta_id, r.descarga_lugar_id) is distinct from (v_p.descarga_planta_id, v_p.descarga_lugar_id) then
    c := c || ('Descarga: ' || _pi_nom_punto(v_p.descarga_planta_id, v_p.descarga_lugar_id) || ' → ' || _pi_nom_punto(r.descarga_planta_id, r.descarga_lugar_id)); end if;
  if coalesce(r.paradas, '[]'::jsonb) is distinct from coalesce(v_p.paradas, '[]'::jsonb) then
    c := c || ('Paradas: ' || jsonb_array_length(coalesce(v_p.paradas, '[]'::jsonb)) || ' → ' || jsonb_array_length(coalesce(r.paradas, '[]'::jsonb)) || ' (cambiaron)'); end if;
  if (r.carga_contacto, r.carga_telefono, r.descarga_contacto, r.descarga_telefono) is distinct from (v_p.carga_contacto, v_p.carga_telefono, v_p.descarga_contacto, v_p.descarga_telefono) then
    c := c || 'Contactos'::text; end if;
  if r.tipo_carga_id is distinct from v_p.tipo_carga_id then
    c := c || ('Tipo de carga: ' || coalesce((select nombre from tipos_carga where id = v_p.tipo_carga_id), '—') || ' → ' || coalesce((select nombre from tipos_carga where id = r.tipo_carga_id), '—')); end if;
  if r.kg is distinct from v_p.kg then c := c || ('Kg: ' || coalesce(v_p.kg::text, '—') || ' → ' || coalesce(r.kg::text, '—')); end if;
  if r.bolsas is distinct from v_p.bolsas then c := c || ('Bolsas: ' || coalesce(v_p.bolsas::text, '—') || ' → ' || coalesce(r.bolsas::text, '—')); end if;
  if r.pallets is distinct from v_p.pallets then c := c || ('Pallets: ' || coalesce(v_p.pallets::text, '—') || ' → ' || coalesce(r.pallets::text, '—')); end if;
  if r.tipo_unidad is distinct from v_p.tipo_unidad then c := c || ('Unidad: ' || coalesce(v_p.tipo_unidad, '—') || ' → ' || coalesce(r.tipo_unidad, '—')); end if;
  if r.traspaso is distinct from v_p.traspaso then c := c || ('Traspaso: ' || case when r.traspaso then 'sí' else 'no' end); end if;
  if r.comentarios is distinct from v_p.comentarios then c := c || 'Comentarios'::text; end if;
  if r.descarga_detalle is distinct from v_p.descarga_detalle then c := c || 'Detalle de la descarga'::text; end if;
  if coalesce(r.departamentos, '[]'::jsonb) is distinct from coalesce(v_p.departamentos, '[]'::jsonb) then
    c := c || ('Departamento: ' || coalesce(_pi_reparto_txt(v_p.departamentos, v_p.departamento_id), '—') || ' → ' || coalesce(_pi_reparto_txt(r.departamentos, r.departamento_id), '—')); end if;
  if coalesce(r.clases, '[]'::jsonb) is distinct from coalesce(v_p.clases, '[]'::jsonb) then
    c := c || ('Clase: ' || coalesce(_pi_reparto_txt(v_p.clases, v_p.clase_id), '—') || ' → ' || coalesce(_pi_reparto_txt(r.clases, r.clase_id), '—')); end if;
  if r.subsidiaria_id is distinct from v_p.subsidiaria_id then c := c || ('Subsidiaria: ' || _lc_nom(v_p.subsidiaria_id) || ' → ' || _lc_nom(r.subsidiaria_id)); end if;
  if r.categoria_id is distinct from v_p.categoria_id then c := c || ('Categoría: ' || _lc_nom(v_p.categoria_id) || ' → ' || _lc_nom(r.categoria_id)); end if;
  if v_cuenta is distinct from v_p.cuenta_id then c := c || ('Cuenta: ' || _lc_nom(v_p.cuenta_id) || ' → ' || _lc_nom(v_cuenta)); end if;
  if v_area is distinct from v_p.area_id then
    c := c || ('Área: ' || coalesce((select nombre from areas where id = v_p.area_id), '—') || ' → ' || coalesce((select nombre from areas where id = v_area), '—')); end if;

  if cardinality(c) = 0 then return; end if;

  update pedidos_internos set fecha_carga = r.fecha_carga, hora = r.hora,
    carga_planta_id = r.carga_planta_id, carga_lugar_id = r.carga_lugar_id, carga_contacto = r.carga_contacto, carga_telefono = r.carga_telefono,
    descarga_planta_id = r.descarga_planta_id, descarga_lugar_id = r.descarga_lugar_id, descarga_contacto = r.descarga_contacto, descarga_telefono = r.descarga_telefono,
    paradas = r.paradas, tipo_carga_id = r.tipo_carga_id, kg = r.kg, bolsas = r.bolsas, pallets = r.pallets, comentarios = r.comentarios,
    departamento_id = r.departamento_id, clase_id = r.clase_id, subsidiaria_id = r.subsidiaria_id, cuenta_id = v_cuenta, categoria_id = r.categoria_id,
    tipo_unidad = r.tipo_unidad, traspaso = r.traspaso, area_id = v_area,
    descarga_detalle = r.descarga_detalle, departamentos = r.departamentos, clases = r.clases,
    updated_at = now(),
    historial = _pi_log(historial, 'Pedido modificado' || case when v_entregado then ' (ya entregado)' else '' end || ': ' || array_to_string(c, ' · '), v_user.nombre)
  where id = p_id;

  -- Viaje no entregado y transporte ya avisado → reavisar
  if not v_entregado then
    update pedidos_unidad set avisado_at = null, historial = _pu_log(historial, 'El pedido se modificó (reavisar)', v_user.nombre)
     where interno_id = p_id and avisado_at is not null;
  end if;
end $$;

-- Confirmar: además de la Cuenta, la Categoría (las dos las completa Logística)
drop function if exists public.confirmar_pedidos_internos(uuid[], uuid);
create or replace function public.confirmar_pedidos_internos(p_ids uuid[], p_cuenta uuid default null, p_categoria uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_n int; v_sin text;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  if p_cuenta is not null then
    update pedidos_internos set cuenta_id = p_cuenta where id = any (p_ids) and estado = 'pendiente' and cuenta_id is null;
  end if;
  if p_categoria is not null then
    update pedidos_internos set categoria_id = p_categoria where id = any (p_ids) and estado = 'pendiente' and categoria_id is null;
  end if;
  select string_agg(numero, ', ' order by numero) into v_sin from pedidos_internos where id = any (p_ids) and estado = 'pendiente' and cuenta_id is null;
  if v_sin is not null then raise exception 'Falta la Cuenta en: %. Elegila antes de confirmar.', v_sin; end if;
  select string_agg(numero, ', ' order by numero) into v_sin from pedidos_internos where id = any (p_ids) and estado = 'pendiente' and categoria_id is null;
  if v_sin is not null then raise exception 'Falta la Categoría en: %. Elegila antes de confirmar.', v_sin; end if;
  update pedidos_internos set estado = 'confirmado', confirmado_por_nombre = v_user.nombre, confirmado_at = now(), updated_at = now(),
    historial = _pi_log(historial, 'Confirmado', v_user.nombre)
  where id = any (p_ids) and estado = 'pendiente';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.confirmar_pedidos_internos(uuid[], uuid, uuid) from public, anon;
grant execute on function public.confirmar_pedidos_internos(uuid[], uuid, uuid) to authenticated;

create or replace function public.fijar_categoria_interno(p_id uuid, p_categoria uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype;
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica') then raise exception 'Solo Administración y Logística.'; end if;
  if p_categoria is not null and not exists (select 1 from listas_contables where id = p_categoria and lista = 'categoria') then raise exception 'Esa no es una categoría.'; end if;
  update pedidos_internos set categoria_id = p_categoria, updated_at = now(),
    historial = _pi_log(historial, 'Categoría: ' || coalesce((select nombre from listas_contables where id = p_categoria), '—'), v_user.nombre)
  where id = p_id;
end $$;
revoke execute on function public.fijar_categoria_interno(uuid, uuid) from public, anon;
grant execute on function public.fijar_categoria_interno(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
