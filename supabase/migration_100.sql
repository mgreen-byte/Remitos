-- migration_100: maestro de Tipos de unidad (Administración → Tipos de unidad).
-- Reemplaza la lista fija del sistema. Se carga con los 33 tipos actuales. Desactivar = deja de aparecer para elegir
-- (los pedidos viejos lo siguen mostrando, se guarda como texto). Lectura: todos los usuarios (también portal y solicitantes).
-- Idempotente: se puede volver a correr.

create table if not exists tipos_unidad (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  orden int not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
alter table tipos_unidad enable row level security;
drop policy if exists "tipos_unidad: lectura" on tipos_unidad;
create policy "tipos_unidad: lectura" on tipos_unidad for select using (auth.uid() is not null);
drop policy if exists "tipos_unidad: edicion" on tipos_unidad;
create policy "tipos_unidad: edicion" on tipos_unidad for all using (is_admin() or es_logistica()) with check (is_admin() or es_logistica());

insert into tipos_unidad (nombre, orden) values
  ('Batea', 10),
  ('Batea escalable', 20),
  ('Bitren T1 - 60 Tn', 30),
  ('Bitren T2 - 75 Tn', 40),
  ('Camilla', 50),
  ('Camioneta 1-500 kg', 60),
  ('Carreton', 70),
  ('Chasis', 80),
  ('Chasis balancin', 90),
  ('Chasis/Acop', 100),
  ('Chasis/Acop escalable', 110),
  ('Chasis/Acop tolva autodescargable', 120),
  ('Chasis/Acop tolva autodescargable escalable', 130),
  ('Equipo', 140),
  ('Equipo 20 posiciones', 150),
  ('Equipo escalable', 160),
  ('Liviano 1,5 Tn - 3 Tn', 170),
  ('Mediano 3 - 5 Tn', 180),
  ('Pickup 501-1500 kg', 190),
  ('Sider', 200),
  ('Sider escalable', 210),
  ('Semi baranda volcable', 220),
  ('Semi baranda volcable escalable', 230),
  ('Utilitario 1500 Kgs.', 240),
  ('Utilitario 2000 Kgs.', 250),
  ('Utilitario 3000 Kgs.', 260),
  ('Utilitario 500 Kgs.', 270),
  ('Utilitario 5000 Kgs.', 280),
  ('Utilitario 850 Kgs.', 290),
  ('Vulcano', 300),
  ('Vulcano escalable', 310),
  ('Walking Floor', 320),
  ('Walking Floor escalable', 330)
on conflict (nombre) do nothing;

-- Candado del portal (transportistas) y de solicitantes: pueden leer la lista
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public._guardia_request'::regproc) into d;
  if position('/tipos_unidad' in d) > 0 then raise notice 'migration_100: candado ya actualizado'; return; end if;
  n := replace(d, $a$v_path in ('/profiles', '/plantas') then return; end if;$a$, $a$v_path in ('/profiles', '/plantas', '/tipos_unidad') then return; end if;$a$);
  n := replace(n, $a$'/tipos_carga', '/listas_contables')$a$, $a$'/tipos_carga', '/listas_contables', '/tipos_unidad')$a$);
  if (length(n) - length(d)) <> 34 then raise exception 'migration_100: no se pudo actualizar el candado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
