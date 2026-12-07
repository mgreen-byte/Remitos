-- migration_98: COT automático también en remitos Genérico.
-- * remito_items.cot_categoria: en el Genérico, cada renglón se marca "Soja" o "Maíz" para el COT (vacío = no va al COT).
-- * remitos.cot_importe: importe sin IVA para el COT escrito a mano en el Genérico.
-- * emitir_remito_generico guarda los dos datos; v_cot_pendientes incluye los Genérico marcados (y devuelve cot_importe).
-- Idempotente: se puede volver a correr.

alter table remito_items add column if not exists cot_categoria text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'remito_items_cot_categoria_check') then
    alter table remito_items add constraint remito_items_cot_categoria_check check (cot_categoria in ('soja', 'maiz'));
  end if;
end $$;
alter table remitos add column if not exists cot_importe numeric(16, 2);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'remitos_cot_importe_check') then
    alter table remitos add constraint remitos_cot_importe_check check (cot_importe is null or cot_importe >= 0);
  end if;
end $$;

create or replace function public.emitir_remito_generico(p_remito jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  v_id := emitir_remito(p_remito, p_items);
  update remito_items ri
  set unidad = nullif(upper(btrim(coalesce(t.e->>'unidad', ''))), ''),
      kg_total = case when nullif(t.e->>'kg_total', '') is not null then (t.e->>'kg_total')::numeric else ri.kg_total end,
      cot_categoria = case when t.e->>'cot_categoria' in ('soja', 'maiz') then t.e->>'cot_categoria' end
  from jsonb_array_elements(p_items) with ordinality as t(e, n)
  where ri.remito_id = v_id and ri.orden = t.n;
  if nullif(p_remito->>'cot_importe', '') is not null then
    perform set_config('app.oc_interno', '1', true);
    update remitos set cot_importe = round((p_remito->>'cot_importe')::numeric, 2) where id = v_id;
  end if;
  return v_id;
end;
$$;

create or replace view v_cot_pendientes as
 SELECT r.id AS remito_id,
    r.planta_id,
    pl.nombre AS planta,
    r.punto_venta,
    r.numero,
    r.fecha,
    r.created_at,
    r.tipo,
    r.estado,
    r.orden_carga,
    r.cliente_nombre,
    r.cliente_cuit,
    r.cliente_domicilio,
    r.cliente_provincia,
    r.transportista_nombre,
    r.transportista_cuit,
    r.chasis,
    r.acoplado,
    r.chofer_nombre,
    r.chofer_cuil,
    _hoy_ar() - r.fecha AS dias,
    r.cot_importe
   FROM remitos r
     JOIN plantas pl ON pl.id = r.planta_id
  WHERE (r.estado <> ALL (ARRAY['anulado'::text, 'rechazado'::text])) AND r.cot_id IS NULL AND NULLIF(TRIM(BOTH FROM COALESCE(r.cot, ''::text)), ''::text) IS NULL AND (_es_prov_ba(r.cliente_provincia) OR _es_prov_ba(pl.provincia)) AND (EXISTS ( SELECT 1
           FROM remito_items ri
             LEFT JOIN productos pr ON pr.id = ri.producto_id
          WHERE ri.remito_id = r.id AND (coalesce(pr.categoria, ri.cot_categoria) = ANY (ARRAY['soja'::text, 'maiz'::text]))));

notify pgrst, 'reload schema';
