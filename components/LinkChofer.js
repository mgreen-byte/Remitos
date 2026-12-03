"use client";
// "Link para el chofer": un link sin usuario para que el chofer vea el viaje, marque Salí / Entregué y suba la foto del remito firmado.
// Lo generan el transporte (portal) o Logística/Admin; queda registrado quién lo generó. Sirve hasta que el viaje se entrega.
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";
import { urlBase, fmtFecha } from "@/lib/util";

const b = "text-[12.5px] px-2.5 py-1.5 rounded-md border";
const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function LinkChofer({ pedidoId, numero, fecha, hora, chofer }) {
  const [info, setInfo] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [msg, setMsg] = useState("");
  const pedir = async (nuevo = false) => {
    setCargando(true); setMsg("");
    const { data, error } = await supabase.rpc("link_chofer", { p_pedido: pedidoId, p_nuevo: nuevo });
    setCargando(false);
    if (error) return setMsg(/link_chofer/.test(error.message || "") ? "Falta correr migration_92.sql en Supabase." : error.message);
    setInfo(data);
  };
  if (!info) return <button type="button" disabled={cargando} onClick={() => pedir(false)} className={`${b} bg-white border-sky-600 text-sky-800 disabled:opacity-60`}>{cargando ? "Generando…" : "🔗 Link para el chofer"}{msg && <span className="block text-red-700 text-[12px]">{msg}</span>}</button>;
  const url = `${urlBase()}/c/${info.token}`;
  const texto = [`Hola${chofer ? ` ${String(chofer).split(" ").slice(-1)[0]}` : ""}, este es el viaje ${numero || ""}${fecha ? ` (carga ${fmtFecha(fecha)}${hora ? ` · ${String(hora).slice(0, 5)} hs` : ""})` : ""}.`,
    "Ahí tenés el recorrido, las ubicaciones y los contactos. Marcá cuando salís y cuando entregás, y subí la foto del remito firmado:", url].join("\n");
  const copiar = async () => { try { await navigator.clipboard.writeText(url); setMsg("Link copiado."); } catch { setMsg("No se pudo copiar: seleccioná el link."); } setTimeout(() => setMsg(""), 3000); };
  const otro = async () => { if (await confirmar("El link anterior deja de funcionar. ¿Generar uno nuevo?", { aceptar: "Generar otro" })) pedir(true); };
  return (
    <div className="rounded-md border border-sky-200 bg-sky-50/60 p-2.5 space-y-2 max-w-md text-[12.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-sky-900">Link para el chofer</span>
        <button type="button" onClick={() => setInfo(null)} className="text-stone-400 text-[16px] leading-none px-1" aria-label="Cerrar">×</button>
      </div>
      <div className="break-all bg-white border border-stone-200 rounded px-2 py-1 select-all font-mono text-[11.5px]">{url}</div>
      <div className="text-stone-500">Generado por {info.creado_por_nombre || "—"} el {fh(info.created_at)} · sirve hasta que el viaje se marca entregado.</div>
      <div className="flex flex-wrap gap-1.5">
        <a href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer" className={`${b} bg-[#25D366] border-[#25D366] text-white font-medium`}>Mandar por WhatsApp</a>
        <button type="button" onClick={copiar} className={`${b} bg-white border-stone-300 text-stone-700`}>Copiar link</button>
        <button type="button" disabled={cargando} onClick={otro} className="text-[12px] text-stone-500 underline px-1">Anular y generar otro</button>
      </div>
      {msg && <div className={/copiado/i.test(msg) ? "text-emerald-700" : "text-red-700"}>{msg}</div>}
    </div>
  );
}
