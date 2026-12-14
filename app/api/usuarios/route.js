// Alta de usuarios y claves. Usa la clave de servicio de Supabase (variable secreta
// SUPABASE_SERVICE_ROLE_KEY en Vercel), que nunca llega al navegador.
//  - mi_clave: cualquier usuario cambia su propia clave.
//  - lista / crear / clave: solo Administrador.
// Cuando el admin crea un usuario o le pone una clave nueva, el usuario queda marcado
// (app_metadata.debe_cambiar_clave) y tiene que elegir la suya al entrar.
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const URL_SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICIO = process.env.SUPABASE_SERVICE_ROLE_KEY;
const sinSesion = { auth: { persistSession: false, autoRefreshToken: false } };

const err = (msg, status = 400) => Response.json({ error: msg }, { status });
const claveValida = (c) => typeof c === "string" && c.length >= 8 && c.length <= 72;
const MSJ_CLAVE = "La clave tiene que tener entre 8 y 72 caracteres.";

function traducir(e) {
  const m = String(e?.message || e || "");
  if (/already been registered|already exists|duplicate/i.test(m)) return "Ya existe un usuario con ese correo.";
  if (/invalid.*email|email.*invalid|unable to validate email/i.test(m)) return "El correo no es válido.";
  if (/weak|password should/i.test(m)) return "La clave es muy débil: usá al menos 8 caracteres, mezclando letras y números.";
  if (/same.*password|different from the old/i.test(m)) return "La clave nueva tiene que ser distinta de la anterior.";
  return m || "No se pudo completar.";
}

export async function POST(req) {
  if (!SERVICIO) return err("Falta configurar la clave de servicio de Supabase en Vercel (SUPABASE_SERVICE_ROLE_KEY). Avisale al administrador.", 500);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return err("Sin sesión.", 401);
  let body;
  try { body = await req.json(); } catch { return err("Pedido inválido."); }

  const adm = createClient(URL_SB, SERVICIO, sinSesion);
  const { data: u, error: eu } = await adm.auth.getUser(token);
  if (eu || !u?.user) return err("La sesión venció. Volvé a ingresar.", 401);
  const yo = u.user;
  // Cliente con la sesión del que pide: lee/escribe perfiles con sus permisos normales
  const comoYo = createClient(URL_SB, ANON, { ...sinSesion, global: { headers: { Authorization: `Bearer ${token}` } } });

  if (body.accion === "mi_clave") {
    const { actual, nueva } = body;
    if (!claveValida(nueva)) return err(MSJ_CLAVE);
    const obligado = !!yo.app_metadata?.debe_cambiar_clave;
    if (!obligado) {
      if (!actual) return err("Escribí tu clave actual.");
      const prueba = createClient(URL_SB, ANON, sinSesion);
      const { error: ep } = await prueba.auth.signInWithPassword({ email: yo.email, password: actual });
      if (ep) return err("La clave actual no es correcta.");
      await prueba.auth.signOut().catch(() => {});
    }
    if (actual && actual === nueva) return err("La clave nueva tiene que ser distinta de la anterior.");
    const { error: e2 } = await adm.auth.admin.updateUserById(yo.id, { password: nueva, app_metadata: { ...(yo.app_metadata || {}), debe_cambiar_clave: false } });
    if (e2) return err(traducir(e2));
    return Response.json({ ok: true });
  }

  // De acá en adelante: solo Administrador activo
  const { data: perfil } = await comoYo.from("profiles").select("rol, activo").eq("id", yo.id).maybeSingle();
  if (!perfil || perfil.rol !== "admin" || !perfil.activo) return err("Solo un Administrador puede hacer esto.", 403);

  if (body.accion === "lista") {
    const todos = [];
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await adm.auth.admin.listUsers({ page, perPage: 200 });
      if (error) return err(traducir(error), 500);
      todos.push(...data.users);
      if (data.users.length < 200) break;
    }
    return Response.json({
      usuarios: todos.map((x) => ({ id: x.id, email: x.email, ultimo: x.last_sign_in_at, debe: !!x.app_metadata?.debe_cambiar_clave })),
    });
  }

  if (body.accion === "crear") {
    const email = String(body.email || "").trim().toLowerCase();
    const nombre = String(body.nombre || "").trim().toUpperCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("El correo no es válido.");
    if (!nombre) return err("Escribí el nombre.");
    if (!claveValida(body.clave)) return err(MSJ_CLAVE);
    const { data, error } = await adm.auth.admin.createUser({ email, password: body.clave, email_confirm: true, app_metadata: { debe_cambiar_clave: true } });
    if (error) return err(traducir(error));
    // El perfil lo crea Supabase solo (rol Despacho, sin planta); le ponemos el nombre
    let ok = false;
    for (let i = 0; i < 5 && !ok; i++) {
      const { data: r } = await comoYo.from("profiles").update({ nombre }).eq("id", data.user.id).select("id");
      ok = !!(r && r.length);
      if (!ok) await new Promise((res) => setTimeout(res, 400));
    }
    return Response.json({ ok: true, id: data.user.id, perfil: ok });
  }

  if (body.accion === "clave") {
    if (!body.id) return err("Falta el usuario.");
    if (!claveValida(body.clave)) return err(MSJ_CLAVE);
    const { data: x, error: ex } = await adm.auth.admin.getUserById(body.id);
    if (ex || !x?.user) return err("No encuentro el usuario.");
    const { error } = await adm.auth.admin.updateUserById(body.id, { password: body.clave, app_metadata: { ...(x.user.app_metadata || {}), debe_cambiar_clave: true } });
    if (error) return err(traducir(error));
    return Response.json({ ok: true });
  }

  return err("Acción desconocida.");
}
