"use client";
// "Link de seguimiento": un link sin usuario y solo para ver cómo va el viaje (para un cliente u otra área).
// Lo genera solo el Admin. Muestra el recorrido y el estado de cada parada; sin teléfono del chofer, fotos ni costos.
// Deja de mostrar el viaje cuando se entrega (dice que todo fue entregado).
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";
import { urlBase, fmtFecha } from "@/lib/util";

const b = "text-[12.5px] px-2.5 py-1.5 rounded-md border";
const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function LinkSeguimiento({ pedidoId, numero, fecha }) {
  const [info, setInfo] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [msg, setMsg] = useState("");
  const pedir = async (nuevo = false) => {
    setCargando(true); setMsg("");
    const { data, error } = await supabase.rpc("link_seguimiento", { p_pedido: pedidoId, p_nuevo: nuevo });
    setCargando(false);
    if (error) return setMsg(/link_seguimiento/.test(error.message || "") ? "Falta correr migration_102.sql en Supabase." : error.message);
    setInfo(data);
  };
  if (!info) return <button type="button" disabled={cargando} onClick={() => pedir(false)} className={`${b} bg-white border-violet-600 text-violet-800 disabled:opacity-60`}>{cargando ? "Generando…" : "👁 Link de seguimiento"}{msg && <span className="block text-red-700 text-[12px]">{msg}</span>}</button>;
  const url = `${urlBase()}/s/${info.token}`;
  const texto = [`Hola, este es el link para seguir el viaje ${numero || ""}${fecha ? ` (carga ${fmtFecha(fecha)})` : ""}.`, "Ahí ves el recorrido y por dónde va el camión:", url].join("\n");
  const copiar = async () => { try { await navigator.clipboard.writeText(url); setMsg("Link copiado."); } catch { setMsg("No se pudo copiar: seleccioná el link."); } setTimeout(() => setMsg(""), 3000); };
  const otro = async () => { if (await confirmar("El link de seguimiento anterior deja de funcionar. ¿Generar uno nuevo?", { aceptar: "Generar otro" })) pedir(true); };
  return (
    <div className="rounded-md border border-violet-200 bg-violet-50/60 p-2.5 space-y-2 max-w-md text-[12.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-violet-900">Link de seguimiento (solo para ver)</span>
        <button type="button" onClick={() => setInfo(null)} className="text-stone-400 text-[16px] leading-none px-1" aria-label="Cerrar">×</button>
      </div>
      <div className="break-all bg-white border border-stone-200 rounded px-2 py-1 select-all font-mono text-[11.5px]">{url}</div>
      <div className="text-stone-500">Generado por {info.creado_por_nombre || "—"} el {fh(info.created_at)}. Muestra el recorrido y el estado de cada parada, sin teléfono del chofer ni fotos. Deja de funcionar cuando el viaje se entrega.</div>
      <div className="flex flex-wrap gap-1.5">
        <a href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer" className={`${b} bg-[#25D366] border-[#25D366] text-white font-medium`}>Mandar por WhatsApp</a>
        <button type="button" onClick={copiar} className={`${b} bg-white border-stone-300 text-stone-700`}>Copiar link</button>
        <button type="button" disabled={cargando} onClick={otro} className="text-[12px] text-stone-500 underline px-1">Anular y generar otro</button>
      </div>
      {msg && <div className={/copiado/i.test(msg) ? "text-emerald-700" : "text-red-700"}>{msg}</div>}
    </div>
  );
}
