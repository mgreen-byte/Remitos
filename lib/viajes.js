// Viajes compartidos (migration_110): varios pedidos en el mismo camión.
// Devuelve { "o:<orden_id>" | "i:<interno_id>": { viaje, otros: [números de los demás] } }
export async function cargarViajes(supabase) {
  const { data, error } = await supabase.rpc("viajes_compartidos_lista");
  if (error) return {};
  const porViaje = {};
  for (const v of data || []) (porViaje[v.viaje_id] ||= []).push(v);
  const m = {};
  for (const xs of Object.values(porViaje)) for (const v of xs) m[`${v.k}:${v.id}`] = { viaje: v.viaje_id, otros: xs.filter((y) => y.id !== v.id).map((y) => y.numero).sort() };
  return m;
}
export const textoViaje = (vj) => (vj ? `🔗 con ${vj.otros[0]}${vj.otros.length > 1 ? ` +${vj.otros.length - 1}` : ""}` : "");
export const tituloViaje = (vj) => (vj ? `Viaje compartido: va en el mismo camión que ${vj.otros.join(", ")}` : "");
