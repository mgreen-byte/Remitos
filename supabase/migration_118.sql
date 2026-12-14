-- migration_118: aforo según el tipo de unidad PEDIDO (orden de carga / pedido interno).
-- En cada acuerdo de transporte, además del aforo general (semi), se puede cargar:
--   aforo para Chasis, para Bitren T1 y para Bitren T2. Vacío = usa el aforo general.
-- Se sigue cobrando el mayor entre ese aforo y los kg enviados; el aforo cargado a mano en la línea manda siempre.
-- Idempotente: se puede volver a correr.

alter table transporte_acuerdos add column if not exists aforo_chasis_tn numeric check (aforo_chasis_tn >= 0);
alter table transporte_acuerdos add column if not exists aforo_bitren_t1_tn numeric check (aforo_bitren_t1_tn >= 0);
alter table transporte_acuerdos add column if not exists aforo_bitren_t2_tn numeric check (aforo_bitren_t2_tn >= 0);

-- Tipo de unidad que se pidió en el movimiento
create or replace function public._tipo_unidad_pedida(p_k text, p_id text) returns text
language sql stable security definer set search_path = public as $$
  select case rtrim(p_k, '!')
    when 'o' then (select tipo_unidad from ordenes_carga where id = _uuid_o_null(p_id))
    when 'i' then (select tipo_unidad from pedidos_internos where id = _uuid_o_null(p_id))
  end
$$;
revoke execute on function public._tipo_unidad_pedida(text, text) from public, anon, authenticated;

-- Aforo del acuerdo para ese tipo de unidad (null = no tiene uno especial)
create or replace function public._aforo_unidad(p_tipo text, p_chasis numeric, p_t1 numeric, p_t2 numeric) returns numeric
language sql immutable as $$
  select case
    when lower(btrim(coalesce(p_tipo, ''))) = 'chasis' then p_chasis
    when lower(btrim(coalesce(p_tipo, ''))) like 'bitren t1%' then p_t1
    when lower(btrim(coalesce(p_tipo, ''))) like 'bitren t2%' then p_t2
  end
$$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._mov_tarifa(uuid,date,numeric,numeric,boolean,text,text)'::regprocedure);
  if position('_aforo_unidad' in d) > 0 then return; end if;
  n := regexp_replace(d, 'greatest\(\s*coalesce\(\s*a\.aforo_tn,\s*0\s*\),',
    'greatest(coalesce(_aforo_unidad(_tipo_unidad_pedida(v_k, p_id), a.aforo_chasis_tn, a.aforo_bitren_t1_tn, a.aforo_bitren_t2_tn), a.aforo_tn, 0),');
  if n = d then raise exception 'migration_118: _mov_tarifa no tiene el aforo esperado (avisale a Claude)'; end if;
  d := n;
  n := regexp_replace(d, '''aforo_manual'',\s*d\.aforo_tn is not null,',
    '''aforo_manual'', d.aforo_tn is not null, ''unidad'', _tipo_unidad_pedida(v_k, p_id), ''aforo_unidad'', _aforo_unidad(_tipo_unidad_pedida(v_k, p_id), a.aforo_chasis_tn, a.aforo_bitren_t1_tn, a.aforo_bitren_t2_tn) is not null,');
  if n = d then raise exception 'migration_118: _mov_tarifa no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
