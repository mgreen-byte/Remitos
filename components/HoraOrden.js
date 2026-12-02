"use client";
// Horario de presentación de una orden de carga / traslado (una hora por orden: presentarse en el primer depósito).
// Lo cargan Admin, Logística y la planta de la orden. Si cambia después de avisar al transporte, el pedido vuelve a "sin avisar".
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError } from "@/lib/util";

export const horaOrden = (o) => (o?.hora_presentacion ? String(o.hora_presentacion).slice(0, 5) : "");
export const horaOrdenTxt = (o) => (horaOrden(o) ? ` · ${horaOrden(o)} hs` : "");

export default function HoraOrden({ orden, puede, onCambio }) {
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const h = horaOrden(orden);
  const activa = orden.estado === "activa";
  const guardar = async (valor) => {
    setGuardando(true);
    setError("");
    const { error: e } = await supabase.rpc("fijar_hora_orden", { p_orden: orden.id, p_hora: valor || null });
    setGuardando(false);
    if (e) return setError(/fijar_hora_orden/.test(e.message || "") ? "Falta correr migration_83.sql en Supabase." : friendlyError(e));
    setEdit(null);
    onCambio && onCambio();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <span className="text-stone-500">🕗 Horario de presentación:</span>
      {edit === null ? (
        <>
          {h ? <b className="text-stone-900">{h} hs</b> : <span className="text-stone-400">sin horario</span>}
          {orden.hora_por && h && <span className="text-[11.5px] text-stone-400">· {orden.hora_por}</span>}
          {puede && activa && <button onClick={() => setEdit(h)} className="text-[12.5px] px-2 py-0.5 rounded-md border border-stone-300 bg-white hover:bg-stone-50">{h ? "Cambiar" : "Poner horario"}</button>}
        </>
      ) : (
        <>
          <input type="time" value={edit} onChange={(e) => setEdit(e.target.value)} className="border border-stone-300 rounded px-2 py-1 text-sm" autoFocus />
          <button disabled={guardando || !edit} onClick={() => guardar(edit)} className="text-[12.5px] px-2.5 py-1 rounded-md bg-emerald-700 text-white disabled:opacity-40">{guardando ? "Guardando…" : "Guardar"}</button>
          {h && <button disabled={guardando} onClick={() => guardar("")} className="text-[12.5px] px-2 py-1 text-red-700 underline">Quitar</button>}
          <button onClick={() => { setEdit(null); setError(""); }} className="text-[12.5px] px-1 text-stone-500 underline">Cancelar</button>
          <span className="basis-full text-[11.5px] text-stone-500">Una hora por orden: presentarse en el primer depósito. Si ya se avisó al transporte, queda para reavisar.</span>
        </>
      )}
      {error && <span className="basis-full text-[12px] text-red-700">{error}</span>}
    </div>
  );
}
