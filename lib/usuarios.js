import { supabase } from "@/lib/supabaseClient";

// Llama a /api/usuarios con la sesión actual.
export async function apiUsuarios(accion, datos = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("La sesión venció. Volvé a ingresar.");
  let r;
  try {
    r = await fetch("/api/usuarios", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ accion, ...datos }),
    });
  } catch {
    throw new Error("No se pudo conectar. Revisá tu internet.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || "No se pudo completar.");
  return j;
}

// Pantalla de inicio según el rol (la misma que usa el login)
export const inicioDe = (rol) =>
  rol === "transportista" ? "/mis-pedidos" : rol === "solicitante" ? "/solicitudes" : rol === "insumos" ? "/insumos" : rol === "admin" || rol === "consulta" || rol === "logistica" ? "/inicio" : "/generar";

// Clave temporal fácil de dictar: sin letras que se confunden (l/I/O/0)
export function claveTemporal() {
  const L = "abcdefghjkmnpqrstuvwxyz", N = "23456789";
  const r = (s) => s[Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * s.length)];
  return Array.from({ length: 4 }, () => r(L)).join("").replace(/^./, (c) => c.toUpperCase()) + Array.from({ length: 4 }, () => r(N)).join("");
}
