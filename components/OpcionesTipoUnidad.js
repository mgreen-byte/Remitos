"use client";
// Opciones de "Tipo de unidad" desde el maestro (Administración → Tipos de unidad).
// Si la tabla todavía no existe (falta migration_100), usa la lista fija de antes.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { TIPOS_UNIDAD } from "@/lib/pedidoUnidad";

let cache = null;
const traer = () => {
  if (!cache)
    cache = supabase.from("tipos_unidad").select("nombre, activo, orden").order("orden").order("nombre")
      .then(({ data, error }) => (error || !data?.length ? TIPOS_UNIDAD : data.filter((x) => x.activo !== false).map((x) => x.nombre)));
  return cache;
};
export const olvidarTiposUnidad = () => { cache = null; };

export default function OpcionesTipoUnidad({ actual }) {
  const [lista, setLista] = useState(TIPOS_UNIDAD);
  useEffect(() => { let vivo = true; traer().then((l) => vivo && setLista(l)); return () => { vivo = false; }; }, []);
  // Una sola lista con claves estables: así el valor elegido no se pierde cuando llega la lista del maestro
  const opciones = actual && !lista.includes(actual) ? [actual, ...lista] : lista;
  return opciones.map((t) => <option key={t} value={t}>{t}</option>);
}
