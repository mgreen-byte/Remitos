"use client";

import { useEffect, useState } from "react";
import { supabase, VER_COMO } from "@/lib/supabaseClient";
import { inicioDe } from "@/lib/usuarios";

// Pestaña "Ver como": recibe la sesión del usuario (en el #, no viaja al servidor), la guarda solo
// en esta pestaña y entra a su pantalla de inicio.
export default function VerComoPage() {
  const [error, setError] = useState("");
  useEffect(() => {
    (async () => {
      if (new URLSearchParams(window.location.search).get("fin")) return setError("fin");
      let d = null;
      try { d = JSON.parse(decodeURIComponent(escape(atob(new URLSearchParams(window.location.hash.slice(1)).get("vc") || "")))); } catch {}
      window.history.replaceState(null, "", "/ver-como");
      if (!VER_COMO || !d?.a || !d?.r) return setError("Este link ya se usó o no es válido. Volvé a abrir \"Ver como\" desde Administración → Usuarios.");
      const { error: e } = await supabase.auth.setSession({ access_token: d.a, refresh_token: d.r });
      if (e) return setError("No se pudo abrir la sesión del usuario: " + e.message);
      try { window.sessionStorage.setItem("verComoInfo", JSON.stringify({ nombre: d.n, email: d.e, hasta: d.h })); } catch {}
      const { data: p } = await supabase.from("profiles").select("rol").eq("id", (await supabase.auth.getUser()).data.user?.id || "").maybeSingle();
      window.location.replace(inicioDe(p?.rol));
    })();
  }, []);
  return <div className="p-8 text-sm max-w-md">{error === "fin" ? <span className="text-stone-600">Saliste de &quot;Ver como&quot;. Ya podés cerrar esta pestaña.</span> : error ? <span className="text-red-700">{error}</span> : <span className="text-stone-400">Abriendo la vista del usuario…</span>}</div>;
}
