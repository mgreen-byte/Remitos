import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// "Ver como" (Administración → Usuarios): la pestaña que abre el administrador guarda la sesión
// del usuario solo en esa pestaña (sessionStorage), así la sesión del administrador no se toca.
// La base la trata como solo lectura y vence a la hora (migration_128).
const enVerComo = (() => {
  if (typeof window === "undefined") return false;
  try {
    if (window.location.pathname === "/ver-como" && window.location.hash.includes("vc=")) window.sessionStorage.setItem("verComo", "1");
    return window.sessionStorage.getItem("verComo") === "1";
  } catch {
    return false;
  }
})();

export const VER_COMO = enVerComo;
export const verComoInfo = () => {
  if (!enVerComo) return null;
  try { return JSON.parse(window.sessionStorage.getItem("verComoInfo") || "null"); } catch { return null; }
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    ...(enVerComo ? { storage: window.sessionStorage, storageKey: "sb-ver-como" } : {}),
  },
});
