"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

// Punto de venta que muestra cada planta: si tiene autoimpresión activa (CAI vigente), el de ese talonario;
// si no, el del talonario preimpreso (plantas.punto_venta).
export function usePvAuto(activo = true) {
  const [map, setMap] = useState({});
  useEffect(() => {
    if (!activo) return;
    const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    supabase.from("talonarios_autoimpresion").select("planta_id, punto_venta").eq("estado", "activo").gte("cai_vencimiento", hoy)
      .then(({ data }) => setMap(Object.fromEntries((data || []).map((t) => [t.planta_id, t.punto_venta]))));
  }, [activo]);
  return map;
}
export const pvTexto = (p, map) => (p ? (map[p.id] ? `PV ${map[p.id]} · autoimpreso` : `PV ${p.punto_venta}`) : "");
