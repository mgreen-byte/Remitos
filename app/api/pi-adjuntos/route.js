// Detalle, instrucciones y adjuntos de los pedidos internos.
// Los archivos están en un bucket privado: este servidor da links temporales para verlos y para subirlos,
// después de preguntarle a la base (con la sesión del usuario o el link del chofer) si tiene permiso.
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const URL_SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICIO = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = "pedidos-adjuntos";
const sinSesion = { auth: { persistSession: false, autoRefreshToken: false } };
const err = (msg, status = 400) => Response.json({ error: msg }, { status });
const limpiar = (s) => String(s || "archivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\-]+/g, "_").slice(-80);

export async function POST(req) {
  if (!SERVICIO) return err("Falta configurar la clave de servicio de Supabase en Vercel.", 500);
  let body;
  try { body = await req.json(); } catch { return err("Pedido inválido."); }
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const adm = createClient(URL_SB, SERVICIO, sinSesion);
  const comoYo = token ? createClient(URL_SB, ANON, { ...sinSesion, global: { headers: { Authorization: `Bearer ${token}` } } }) : null;

  if (body.accion === "ver") {
    let data, error;
    if (body.chofer) ({ data, error } = await createClient(URL_SB, ANON, sinSesion).rpc("chofer_pi_extra", { p_token: String(body.chofer) }));
    else if (comoYo) ({ data, error } = await comoYo.rpc("pi_extra", { p_ids: (body.ids || []).slice(0, 200) }));
    else return err("Sin sesión.", 401);
    if (error) return err(error.message, 400);
    const pedidos = data || [];
    const paths = pedidos.flatMap((p) => (p.adjuntos || []).map((a) => a.path));
    if (paths.length) {
      const { data: firmas } = await adm.storage.from(BUCKET).createSignedUrls(paths, 3600);
      const url = Object.fromEntries((firmas || []).filter((f) => f.signedUrl).map((f) => [f.path, f.signedUrl]));
      pedidos.forEach((p) => (p.adjuntos || []).forEach((a) => { a.url = url[a.path] || null; delete a.path; }));
    }
    return Response.json({ pedidos });
  }

  if (!comoYo) return err("Sin sesión.", 401);

  if (body.accion === "subir") {
    const { data: acc, error } = await comoYo.rpc("pi_extra_puede", { p_id: body.pedido_id });
    if (error || acc !== "editar") return err("No podés modificar este pedido.", 403);
    if (Number(body.tamano) > 15 * 1024 * 1024) return err("El archivo supera los 15 MB.");
    const path = `pi/${body.pedido_id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${limpiar(body.nombre)}`;
    const { data, error: e2 } = await adm.storage.from(BUCKET).createSignedUploadUrl(path);
    if (e2) return err(e2.message, 500);
    return Response.json({ path, token: data.token });
  }

  if (body.accion === "borrar") {
    const { data: path, error } = await comoYo.rpc("pi_adjunto_borrar", { p_adj: body.adjunto_id });
    if (error) return err(error.message);
    if (path) await adm.storage.from(BUCKET).remove([path]);
    return Response.json({ ok: true });
  }

  return err("Acción desconocida.");
}
