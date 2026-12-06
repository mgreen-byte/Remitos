-- migration_96: códigos postales (para el COT automático de ARBA).
-- * Tabla codigos_postales (provincia + localidad → código postal). Se llena desde Administración → Localidades con
--   la base de Correo Argentino (unas 20.500 localidades) y se puede corregir o agregar a mano.
-- * Plantas: localidad y código postal (se completan solos desde la base; editables en Administración → Plantas).
-- * Funciones para encontrar el código postal de un destino por localidad o dentro del texto del domicilio.
-- Idempotente: se puede volver a correr.

create table if not exists codigos_postales (
  id uuid primary key default gen_random_uuid(),
  provincia text not null,
  localidad text not null,
  cp text not null check (cp ~ '^[0-9]{4}$'),
  manual boolean not null default false,
  created_at timestamptz not null default now(),
  unique (provincia, localidad)
);
alter table codigos_postales enable row level security;
drop policy if exists "codigos_postales: lectura" on codigos_postales;
create policy "codigos_postales: lectura" on codigos_postales for select using (auth.uid() is not null);
drop policy if exists "codigos_postales: admin" on codigos_postales;
create policy "codigos_postales: admin" on codigos_postales for all using (is_admin()) with check (is_admin());

alter table plantas add column if not exists localidad text;
alter table plantas add column if not exists codigo_postal text;

-- Texto normalizado para comparar (mayúsculas, sin tildes ni signos, espacios simples)
create or replace function public._norm_loc(p text)
returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(translate(upper(coalesce(p, '')), 'ÁÉÍÓÚÜÑÀÈÌÒÙÂÊÎÔÛ', 'AEIOUUNAEIOUAEIOU'), '[^A-Z0-9 ]', ' ', 'g'), '\s+', ' ', 'g'))
$$;
create index if not exists codigos_postales_norm on codigos_postales (_norm_loc(provincia), _norm_loc(localidad));

-- Provincia en una forma común ("CABA", "Capital Federal" → CIUDAD AUTONOMA DE BUENOS AIRES; "Bs As" → BUENOS AIRES)
create or replace function public._norm_prov(p text)
returns text language sql immutable as $$
  select case
    when _norm_loc(p) in ('CABA', 'CAPITAL FEDERAL', 'CIUDAD DE BUENOS AIRES', 'CIUDAD AUTONOMA DE BUENOS AIRES', 'C A B A') then 'CIUDAD AUTONOMA DE BUENOS AIRES'
    when _norm_loc(p) in ('BS AS', 'BSAS', 'PCIA DE BUENOS AIRES', 'PROVINCIA DE BUENOS AIRES', 'BUENOS AIRES') then 'BUENOS AIRES'
    else _norm_loc(p) end
$$;

-- Código postal por localidad + provincia
create or replace function public.cp_buscar(p_localidad text, p_provincia text)
returns text language sql stable security definer set search_path = public as $$
  select cp from codigos_postales
  where _norm_loc(localidad) = _norm_loc(p_localidad) and _norm_prov(provincia) = _norm_prov(p_provincia)
  order by manual desc, cp limit 1
$$;

-- Localidad y código postal que aparecen dentro de un texto (ej. el domicilio del remito): la que termina más cerca del final del texto (la calle suele ir antes)
create or replace function public.cp_en_texto(p_texto text, p_provincia text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('localidad', localidad, 'cp', cp) from codigos_postales
  where _norm_prov(provincia) = _norm_prov(p_provincia)
    and length(_norm_loc(localidad)) >= 3
    and (' ' || _norm_loc(p_texto) || ' ') like ('% ' || _norm_loc(localidad) || ' %')
  order by position(' ' || _norm_loc(localidad) || ' ' in ' ' || _norm_loc(p_texto) || ' ') + length(_norm_loc(localidad)) desc, length(_norm_loc(localidad)) desc, manual desc, cp limit 1
$$;
grant execute on function public.cp_buscar(text, text), public.cp_en_texto(text, text) to authenticated;

-- Completa localidad y código postal de las plantas que no lo tienen (Admin)
create or replace function public.completar_cp_plantas()
returns jsonb language plpgsql security definer set search_path = public as $$
declare p plantas%rowtype; v_loc text; v_cp text; v_j jsonb; n int := 0; faltan text[] := '{}';
begin
  if not is_admin() then raise exception 'Solo Administración.'; end if;
  for p in select * from plantas where coalesce(codigo_postal, '') = '' order by nombre loop
    v_loc := coalesce(nullif(btrim(p.localidad), ''), nullif(btrim(split_part(p.nombre, '|', 2)), ''));
    v_cp := case when v_loc is not null then cp_buscar(v_loc, p.provincia) end;
    if v_cp is null then
      v_j := cp_en_texto(concat_ws(' ', p.domicilio, split_part(p.nombre, '|', 2), p.nombre), p.provincia);
      if v_j is not null then v_loc := coalesce(nullif(btrim(p.localidad), ''), v_j->>'localidad'); v_cp := v_j->>'cp'; end if;
    end if;
    if v_cp is not null then
      update plantas set codigo_postal = v_cp, localidad = coalesce(nullif(btrim(localidad), ''), upper(v_loc)) where id = p.id;
      n := n + 1;
    else
      faltan := faltan || p.nombre;
    end if;
  end loop;
  return jsonb_build_object('completadas', n, 'faltan', to_jsonb(faltan));
end $$;
revoke execute on function public.completar_cp_plantas() from public, anon;
grant execute on function public.completar_cp_plantas() to authenticated;

notify pgrst, 'reload schema';
