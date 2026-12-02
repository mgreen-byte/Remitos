-- migration_83: Horario de presentación en las órdenes de carga y traslados (soja y maíz)
-- Una hora por orden (presentarse en el primer depósito). Opcional. La cargan Admin, Logística y la planta de la orden.
-- La ven el transporte (portal y aviso) y el depósito (Órdenes, aviso y PDF). Si cambia después de avisar al transporte,
-- el pedido de unidad vuelve a "sin avisar" para reavisar.

alter table public.ordenes_carga
  add column if not exists hora_presentacion time,
  add column if not exists hora_por text,
  add column if not exists hora_at timestamptz;

create or replace function public.fijar_hora_orden(p_orden uuid, p_hora text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_o ordenes_carga%rowtype; v_h time; v_txt text;
begin
  v_user := _usuario_activo();
  select * into v_o from ordenes_carga where id = p_orden for update;
  if not found then raise exception 'La orden no existe.'; end if;
  if v_o.estado <> 'activa' then raise exception 'La orden no está activa: no se puede cambiar el horario.'; end if;
  if not (v_user.rol in ('admin', 'logistica')
          or (v_user.rol = 'operador' and (
                v_o.planta_origen_id = v_user.planta_id
                or exists (select 1 from ordenes_carga_lineas l where l.orden_id = p_orden and l.planta_id = v_user.planta_id)))) then
    raise exception 'No podés cambiar el horario de esta orden.';
  end if;
  v_txt := nullif(btrim(coalesce(p_hora, '')), '');
  if v_txt is not null then
    if v_txt !~ '^([01]?[0-9]|2[0-3])[:.]?[0-5][0-9]$' then raise exception 'El horario tiene que ser HH:MM (por ejemplo 08:00).'; end if;
    v_h := (regexp_replace(v_txt, '^(\d{1,2})[:.]?(\d{2})$', '\1:\2'))::time;
  end if;
  if v_h is not distinct from v_o.hora_presentacion then return; end if;
  update ordenes_carga set hora_presentacion = v_h, hora_por = v_user.nombre, hora_at = now() where id = p_orden;
  -- Si ya se le había avisado al transporte, hay que reavisar
  update pedidos_unidad
     set avisado_at = null,
         historial = _pu_log(historial, case when v_h is null then 'Se quitó el horario de presentación' else 'Horario de presentación: ' || to_char(v_h, 'HH24:MI') end || ' (reavisar)', v_user.nombre)
   where orden_id = p_orden and avisado_at is not null and estado in ('asignado', 'aceptado');
end $$;
revoke execute on function public.fijar_hora_orden(uuid, text) from public, anon;
grant execute on function public.fijar_hora_orden(uuid, text) to authenticated;

-- Portal del transporte: la orden trae el horario
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.mis_pedidos()'::regprocedure);
  if position('hora_presentacion' in v_def) = 0 then
    if position('''fecha_carga'', o.fecha_carga,' in v_def) = 0 then raise exception 'mis_pedidos no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, '''fecha_carga'', o.fecha_carga,', '''fecha_carga'', o.fecha_carga, ''hora_presentacion'', to_char(o.hora_presentacion, ''HH24:MI''),');
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';
