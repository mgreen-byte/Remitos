"use client";
// Documentación respaldatoria de un movimiento: remito conformado y CPE / carta de porte.
// La adjunta solo el Admin (desde Movimientos); la ven Admin y Logística.
import { useRef, useState } from "react";
import { subirConforme, abrirConforme, borrarConforme } from "@/lib/conformes";
import { confirmar } from "@/lib/confirmar";

export const DOCS_MOV = [["remito_conformado", "Remito conformado"], ["cpe", "CPE / carta de porte"]];
const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function DocsMovimiento({ x, lista = [], esAdmin, onCambio }) {
  const ref = useRef(null);
  const [doc, setDoc] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [msg, setMsg] = useState(null);
  const elegir = (d) => { setDoc(d); setMsg(null); setTimeout(() => ref.current?.click(), 0); };
  const subir = async (files) => {
    if (!files?.length) return;
    setSubiendo(true);
    let ok = 0;
    for (const f of files) {
      const r = await subirConforme({ tipo: "mov", k: x.k, id: x.id, doc }, f);
      if (r.error) { setMsg({ e: true, t: r.error }); break; }
      ok++;
    }
    setSubiendo(false);
    if (ref.current) ref.current.value = "";
    if (ok) { setMsg({ t: ok === 1 ? "Archivo adjuntado." : `${ok} archivos adjuntados.` }); onCambio && onCambio(); }
  };
  const borrar = async (c) => {
    if (!(await confirmar("¿Borrar este archivo?", { aceptar: "Borrar", peligro: true }))) return;
    const r = await borrarConforme(c);
    if (r.error) setMsg({ e: true, t: r.error }); else onCambio && onCambio();
  };
  if (!esAdmin && !lista.length) return null;
  return (
    <div className="rounded-md border border-stone-200 bg-stone-50/60 p-2.5 space-y-1.5 text-[12.5px]">
      <div className="font-medium text-stone-700">Documentación del viaje</div>
      {DOCS_MOV.map(([d, t]) => {
        const xs = lista.filter((c) => c.doc === d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-1.5">
            <span className="text-stone-500 w-full sm:w-auto">{t}:</span>
            {xs.map((c, i) => (
              <span key={c.id} className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-white px-1.5 py-0.5">
                <button type="button" onClick={async () => { const r = await abrirConforme(c.path); if (r.error) setMsg({ e: true, t: r.error }); }} className="text-emerald-800 underline">{c.tipo === "application/pdf" ? "PDF" : "Foto"} {i + 1}</button>
                <span className="text-[11px] text-stone-400">{fh(c.created_at)}{c.subido_por_nombre ? ` · ${c.subido_por_nombre}` : ""}</span>
                {esAdmin && <button type="button" title="Borrar" onClick={() => borrar(c)} className="text-stone-400 hover:text-red-700 px-0.5">×</button>}
              </span>
            ))}
            {!xs.length && !esAdmin && <span className="text-stone-400">—</span>}
            {esAdmin && <button type="button" disabled={subiendo} onClick={() => elegir(d)} className="px-2 py-1 rounded-md border border-stone-300 bg-white text-stone-700 disabled:opacity-60">{subiendo && doc === d ? "Subiendo…" : "+ Adjuntar"}</button>}
          </div>
        );
      })}
      <input ref={ref} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subir([...e.target.files])} />
      {msg && <div className={msg.e ? "text-red-700" : "text-emerald-700"}>{msg.t}</div>}
    </div>
  );
}
