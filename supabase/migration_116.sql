-- migration_116: marcas del viaje sin señal (link del chofer y portal del transporte)
-- * Si el celular no tiene señal, la marca queda guardada en el celular y se manda sola al volver la señal,
--   con la HORA REAL en que se tocó el botón. Esas marcas quedan con diferido = true ("enviado más tarde, sin señal").
-- * Funciones nuevas *_con_hora (las de siempre + p_at); las viejas siguen andando igual.
-- * Control de la hora: si viene del futuro, se usa la hora de llegada; si tiene más de 7 días, también.
-- Idempotente.
alter table viaje_marcas add column if not exists enviado_at timestamptz not null default now();
alter table viaje_marcas add column if not exists diferido boolean not null default false;

-- Hora de la marca: la que mandó el celular (app.marca_at) si es razonable; si no, ahora
create or replace function public._marca_at() returns timestamptz language plpgsql stable set search_path = public as $$
declare v text := nullif(current_setting('app.marca_at', true), ''); t timestamptz;
begin
  if v is null then return now(); end if;
  begin t := v::timestamptz; exception when others then return now(); end;
  if t > now() + interval '2 minutes' or t < now() - interval '7 days' then return now(); end if;
  return least(t, now());
end $$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._marcar_parada(uuid,text,text,text,text,text,integer,double precision,double precision,integer)'::regprocedure);
  if position('_marca_at()' in d) > 0 then return; end if;
  n := replace(d, 'declare v_p pedidos_unidad%rowtype; v_n int; v_txt text; v_fin boolean := false;',
                  'declare v_p pedidos_unidad%rowtype; v_n int; v_txt text; v_fin boolean := false; v_at timestamptz := _marca_at(); v_dif boolean;');
  n := replace(n, $a$  insert into viaje_marcas (pedido_id, parada, parada_nombre, tipo, evento, por_nombre, lat, lng, precision_m)
  values (p_pedido, p_parada, left(p_nombre, 200), p_tipo, p_evento, p_quien, p_lat, p_lng, p_precision)$a$,
                  $a$  v_dif := v_at < now() - interval '2 minutes';
  insert into viaje_marcas (pedido_id, parada, parada_nombre, tipo, evento, por_nombre, lat, lng, precision_m, at, diferido)
  values (p_pedido, p_parada, left(p_nombre, 200), p_tipo, p_evento, p_quien, p_lat, p_lng, p_precision, v_at, v_dif)$a$);
  n := replace(n, $a$  update pedidos_unidad set historial = _pu_log(historial, v_txt, p_quien) where id = p_pedido;$a$,
                  $a$  if v_dif then v_txt := v_txt || ' a las ' || to_char(v_at at time zone 'America/Argentina/Buenos_Aires', 'DD/MM HH24:MI') || ' (enviado más tarde, sin señal)'; end if;
  update pedidos_unidad set historial = _pu_log(historial, v_txt, p_quien) where id = p_pedido;$a$);
  n := replace(n, 'update pedidos_unidad set salida_at = now(), salida_por_nombre = p_quien', 'update pedidos_unidad set salida_at = v_at, salida_por_nombre = p_quien');
  n := replace(n, 'set salida_at = coalesce(salida_at, now())', 'set salida_at = coalesce(salida_at, v_at)');
  n := replace(n, 'entrega_at = now(), entrega_por_nombre = p_quien', 'entrega_at = v_at, entrega_por_nombre = p_quien');
  if position('v_dif := v_at' in n) = 0 or position('(enviado más tarde, sin señal)' in n) = 0 or position('entrega_at = v_at' in n) = 0 or position('salida_at = v_at' in n) = 0 then
    raise exception 'migration_116: _marcar_parada no tiene el texto esperado (avisale a Claude)';
  end if;
  execute n;
end $$;

-- Versiones con hora (el celular manda la hora real del toque)
create or replace function public.chofer_marcar_parada_con_hora(p_at timestamptz, p_token text, p_parada text, p_nombre text, p_tipo text, p_evento text, p_descargas integer,
  p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.marca_at', coalesce(p_at::text, ''), true);
  return chofer_marcar_parada(p_token, p_parada, p_nombre, p_tipo, p_evento, p_descargas, p_lat, p_lng, p_precision);
end $$;
create or replace function public.chofer_marcar_viaje_con_hora(p_at timestamptz, p_token text, p_items jsonb, p_evento text,
  p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.marca_at', coalesce(p_at::text, ''), true);
  return chofer_marcar_viaje(p_token, p_items, p_evento, p_lat, p_lng, p_precision);
end $$;
create or replace function public.marcar_parada_con_hora(p_at timestamptz, p_pedido uuid, p_parada text, p_nombre text, p_tipo text, p_evento text, p_descargas integer,
  p_lat double precision default null, p_lng double precision default null, p_precision integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.marca_at', coalesce(p_at::text, ''), true);
  return marcar_parada(p_pedido, p_parada, p_nombre, p_tipo, p_evento, p_descargas, p_lat, p_lng, p_precision);
end $$;
revoke execute on function public.chofer_marcar_parada_con_hora(timestamptz, text, text, text, text, text, integer, double precision, double precision, integer),
  public.chofer_marcar_viaje_con_hora(timestamptz, text, jsonb, text, double precision, double precision, integer),
  public.marcar_parada_con_hora(timestamptz, uuid, text, text, text, text, integer, double precision, double precision, integer) from public;
grant execute on function public.chofer_marcar_parada_con_hora(timestamptz, text, text, text, text, text, integer, double precision, double precision, integer),
  public.chofer_marcar_viaje_con_hora(timestamptz, text, jsonb, text, double precision, double precision, integer) to anon, authenticated;
grant execute on function public.marcar_parada_con_hora(timestamptz, uuid, text, text, text, text, integer, double precision, double precision, integer) to authenticated;

-- Candado: el portal del transporte puede usar la versión con hora
do $$
declare d text;
begin
  d := pg_get_functiondef('public._guardia_request()'::regprocedure);
  if position('/rpc/marcar_parada_con_hora' in d) > 0 then return; end if;
  if position($q$'/rpc/marcar_parada'$q$ in d) = 0 then raise exception 'migration_116: _guardia_request no tiene el texto esperado (avisale a Claude)'; end if;
  d := replace(d, $q$'/rpc/marcar_parada'$q$, $q$'/rpc/marcar_parada', '/rpc/marcar_parada_con_hora'$q$);
  execute d;
end $$;

notify pgrst, 'reload schema';
