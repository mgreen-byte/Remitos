-- migration_120: Movimientos / facturación
--  1) Precio unitario con el que se calcula el facturado (con los km facturados): se agrega al dato "fact" de la tarifa.
--  2) Etiquetas propias para marcar viajes (Admin y Logística): se crean con nombre y color; cada viaje puede tener varias, con nota.
-- Idempotente: se puede volver a correr.

-- 1) Precio unitario del cálculo con km facturados
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._mov_tarifa(uuid,date,numeric,numeric,boolean,text,text)'::regprocedure);
  if position('calc_valor' in d) > 0 then return; end if;
  n := regexp_replace(d, '''calc'',\s*\(v_fc->>''total''\)::numeric,',
    '''calc'', (v_fc->>''total'')::numeric, ''calc_valor'', (v_fc->>''valor'')::numeric, ''calc_aforo'', (v_fc->>''aforo'')::numeric, ''calc_tipo'', v_fc->>''tipo'', ''calc_modo'', v_fc->>''modo'', ''calc_desc'', (v_fc->>''descuento'')::numeric,');
  if n = d then raise exception 'migration_120: _mov_tarifa no tiene el texto esperado (¿corriste la 117?) (avisale a Claude)'; end if;
  execute n;
end $$;

-- 2) Etiquetas de viajes
create table if not exists mov_etiquetas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  color text not null default 'sky',
  activa boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists mov_etiqueta_asig (
  mov_k text not null,
  mov_id text not null,
  etiqueta_id uuid not null references mov_etiquetas (id) on delete cascade,
  nota text,
  por text,
  at timestamptz not null default now(),
  primary key (mov_k, mov_id, etiqueta_id)
);
create index if not exists mov_etiqueta_asig_et on mov_etiqueta_asig (etiqueta_id);

do $do$
declare t text;
begin
  foreach t in array array['mov_etiquetas', 'mov_etiqueta_asig'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "%s: admin y logistica" on %I', t, t);
    execute format('create policy "%s: admin y logistica" on %I for all using (is_admin() or es_logistica()) with check (is_admin() or es_logistica())', t, t);
  end loop;
end $do$;

notify pgrst, 'reload schema';
