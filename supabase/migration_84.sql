-- migration_84: Pedido interno — cambiar la ubicación (link de Google Maps) de un lugar desde el formulario
-- Lo pueden hacer el solicitante, Logística y Admin. Queda guardado en el lugar para los próximos pedidos
-- (y para los pedidos abiertos que usan ese lugar). La ubicación de las plantas se sigue cambiando en Administración.

alter table public.lugares
  add column if not exists gps_por text,
  add column if not exists gps_at timestamptz;

create or replace function public.actualizar_ubicacion_lugar(p_lugar uuid, p_gps text)
returns void language plpgsql security definer set search_path = public as $$
declare v_user profiles%rowtype; v_gps text := nullif(btrim(coalesce(p_gps, '')), '');
begin
  v_user := _usuario_activo();
  if v_user.rol not in ('admin', 'logistica', 'solicitante') then raise exception 'No tenés permiso para cambiar la ubicación de un lugar.'; end if;
  if v_gps is null then raise exception 'Pegá el link de Google Maps (o las coordenadas).'; end if;
  if length(v_gps) > 600 then raise exception 'El link es demasiado largo.'; end if;
  if v_gps !~* '^(https?://\S+|-?\d{1,2}[.,]\d+\s*[,; ]\s*-?\d{1,3}[.,]\d+)$' then
    raise exception 'Eso no parece un link de Google Maps ni coordenadas (ej.: https://maps.app.goo.gl/… o -33.12, -64.34).';
  end if;
  if v_gps ~* '^https?://' and v_gps !~* '(google\.[a-z.]+/maps|maps\.google\.|goo\.gl/|maps\.app\.goo\.gl)' then
    raise exception 'El link tiene que ser de Google Maps.';
  end if;
  update lugares set gps = v_gps, gps_por = v_user.nombre, gps_at = now() where id = p_lugar and activo;
  if not found then raise exception 'No encuentro el lugar.'; end if;
end $$;
revoke execute on function public.actualizar_ubicacion_lugar(uuid, text) from public, anon;
grant execute on function public.actualizar_ubicacion_lugar(uuid, text) to authenticated;

-- El candado de la API: el solicitante también puede llamar a esta función
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('actualizar_ubicacion_lugar' in v_def) = 0 then
    if position('''/rpc/crear_lugar''' in v_def) = 0 then raise exception '_guardia_request no tiene el texto esperado: avisale a Claude'; end if;
    v_def := replace(v_def, '''/rpc/crear_lugar''', '''/rpc/crear_lugar'', ''/rpc/actualizar_ubicacion_lugar''');
    execute v_def;
  end if;
end $$;

notify pgrst, 'reload schema';
