-- migration_114: Calidad — actualizar partidas desde un archivo + historial de cambios
-- * calidad_log suma origen ('manual' | 'archivo') y el nombre del archivo.
-- * calidad_desde_archivo(p_archivo, p_filas [{producto_id, lote, estado}]) (Admin / Logística): aplica los cambios
--   (mismas reglas que el cambio a mano) y los deja en el historial como "archivo".
-- Idempotente.
alter table public.calidad_log add column if not exists origen text not null default 'manual';
alter table public.calidad_log add column if not exists archivo text;
create index if not exists calidad_log_fecha on public.calidad_log (created_at desc);

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.cambiar_calidad_lote(uuid,text,text)'::regprocedure);
  if position('app.calidad_origen' in d) > 0 then return; end if;
  n := replace(d,
    $a$insert into calidad_log (producto_id, lote_key, estado_anterior, estado_nuevo, usuario_nombre)
  values (p_producto, v_key, v_ant, p_estado, v_nom);$a$,
    $a$insert into calidad_log (producto_id, lote_key, estado_anterior, estado_nuevo, usuario_nombre, origen, archivo)
  values (p_producto, v_key, v_ant, p_estado, v_nom,
          coalesce(nullif(current_setting('app.calidad_origen', true), ''), 'manual'), nullif(current_setting('app.calidad_archivo', true), ''));$a$);
  if n = d then raise exception 'migration_114: cambiar_calidad_lote no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

create or replace function public.calidad_desde_archivo(p_archivo text, p_filas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare f jsonb; v_n integer := 0; v_ant text; v_key text;
begin
  if not _es_admin_o_logistica() then raise exception 'Solo administración o logística pueden cambiar el estado de calidad'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato inválido'; end if;
  perform set_config('app.calidad_origen', 'archivo', true);
  perform set_config('app.calidad_archivo', left(coalesce(nullif(btrim(p_archivo), ''), 'archivo'), 200), true);
  for f in select * from jsonb_array_elements(p_filas) loop
    v_key := upper(btrim(coalesce(f->>'lote', '')));
    select estado into v_ant from calidad_lotes where producto_id = (f->>'producto_id')::uuid and lote_key = v_key;
    if coalesce(v_ant, 'aprobado') is distinct from f->>'estado' then
      perform cambiar_calidad_lote((f->>'producto_id')::uuid, v_key, f->>'estado');
      v_n := v_n + 1;
    end if;
  end loop;
  perform set_config('app.calidad_origen', '', true);
  perform set_config('app.calidad_archivo', '', true);
  return v_n;
end $$;
revoke execute on function public.calidad_desde_archivo(text, jsonb) from public, anon;
grant execute on function public.calidad_desde_archivo(text, jsonb) to authenticated;
notify pgrst, 'reload schema';
