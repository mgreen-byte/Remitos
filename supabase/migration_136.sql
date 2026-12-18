-- migration_136 (corregida): remito autoimpreso de varias hojas (OK del contador): hasta 40 renglones por remito
-- en las plantas con autoimpresión activa. El preimpreso sigue con 15 (los renglones del formulario).
-- Se puede volver a correr.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public._emitir_remito_base45(jsonb, jsonb)'::regprocedure);
  if position('v_max_items' in d) > 0 then return; end if;
  n := regexp_replace(d, 'if\s+jsonb_array_length\(p_items\)\s*>\s*15\s+then\s+raise\s+exception\s+''El remito admite hasta 15 ítems; dividilo en dos remitos'';',
    'if jsonb_array_length(p_items) > (select v_max_items from (select (case when v_auto.id is not null then 40 else 15 end) as v_max_items) m) then raise exception ''El remito admite hasta % ítems; dividilo en dos remitos'', (case when v_auto.id is not null then 40 else 15 end);');
  if n = d then raise exception 'migration_136: _emitir_remito_base45 no tiene el texto esperado (avisale a Claude)'; end if;
  execute n;
end $$;
