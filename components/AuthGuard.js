"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase, VER_COMO } from "@/lib/supabaseClient";

// Protege una página: exige sesión y (opcionalmente) rol admin.
// Entrega `profile` con la planta asignada (profile.planta).
export default function AuthGuard({ children, adminOnly, roles }) {
  const router = useRouter();
  const [state, setState] = useState({ loading: true, profile: null, notice: "" });

  useEffect(() => {
    let active = true;
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        router.replace("/login");
        return;
      }
      // Clave temporal puesta por el administrador: primero tiene que elegir la suya
      if (session.user.app_metadata?.debe_cambiar_clave && !VER_COMO) {
        router.replace("/cambiar-clave");
        return;
      }
      let { data: profile, error } = await supabase
        .from("profiles")
        .select("*, planta:plantas(id, nombre, punto_venta, activa, empresa)")
        .eq("id", session.user.id)
        .single();
      if (!active) return;
      // Sin señal: se usa el perfil guardado la última vez (portal del transporte en ruta)
      const clave = `perfil:${session.user.id}`;
      if (error && (navigator.onLine === false || /fetch|network|load failed/i.test(String(error.message || "")))) {
        try { const g = JSON.parse(localStorage.getItem(clave) || "null"); if (g) { profile = g; error = null; } } catch {}
      } else if (profile) {
        try { localStorage.setItem(clave, JSON.stringify(profile)); } catch {}
      }
      if (error || !profile) {
        setState({ loading: false, profile: null, notice: "Tu usuario todavía no tiene un perfil configurado. Pedile al administrador que lo revise." });
        return;
      }
      if (!profile.activo) {
        setState({ loading: false, profile: null, notice: "Tu usuario está desactivado. Consultá con el administrador." });
        return;
      }
      // Usuarios de transporte: solo "Mis pedidos"
      if (profile.rol === "transportista" && !(roles && roles.includes("transportista"))) {
        router.replace("/mis-pedidos");
        return;
      }
      if (profile.rol === "solicitante" && !(roles && roles.includes("solicitante"))) {
        router.replace("/solicitudes");
        return;
      }
      // Usuarios del módulo Insumos agronómicos: solo ese módulo
      if (profile.rol === "insumos" && !(roles && roles.includes("insumos"))) {
        router.replace("/insumos");
        return;
      }
      if ((adminOnly && profile.rol !== "admin") || (roles && !roles.includes(profile.rol))) {
        router.replace(profile.rol === "transportista" ? "/mis-pedidos" : profile.rol === "solicitante" ? "/solicitudes" : profile.rol === "insumos" ? "/insumos" : profile.rol === "consulta" || profile.rol === "logistica" ? "/inicio" : "/generar");
        return;
      }
      // Solo vista con planta asignada: ve únicamente lo de esa planta (como un despacho, sin modificar nada)
      profile.consultaPlanta = profile.rol === "consulta" && !!profile.planta_id;
      setState({ loading: false, profile, notice: "" });
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.loading) return <div className="p-8 text-stone-400 text-sm">Cargando…</div>;
  if (state.notice) return <div className="p-8 text-stone-500 text-sm max-w-md">{state.notice}</div>;
  return children(state.profile);
}
