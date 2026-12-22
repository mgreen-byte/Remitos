// Supabase devuelve como máximo 1000 filas por consulta (aunque se pida .limit mayor) y corta sin avisar.
// traerPaginas pide de a páginas hasta traer todo. "armar" devuelve la consulta ya filtrada y ORDENADA
// (con un orden estable, p. ej. terminando en "id"), sin .limit ni .range.
export async function traerPaginas(armar, porPagina = 1000) {
  const filas = [];
  for (let desde = 0; ; desde += porPagina) {
    const { data, error } = await armar().range(desde, desde + porPagina - 1);
    if (error) return { data: null, error };
    filas.push(...(data || []));
    if (!data || data.length < porPagina) return { data: filas, error: null };
  }
}
