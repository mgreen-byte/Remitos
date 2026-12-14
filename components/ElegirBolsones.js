"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum } from "@/lib/util";

// Traslado de stock intermedio: tildar los bolsones (de ese lote y planta) que viajan.
export default function ElegirBolsones({ planta, productoId, lote, elegidos, onCambio }) {
  const [bs, setBs] = useState(null);
  const [abierto, setAbierto] = useState(true);
  useEffect(() => {
    if (!planta || !productoId || !lote) return;
    supabase.from("intermedio_bolsones").select("id, id_sip, letra, numero, kg").eq("planta_id", planta).eq("producto_id", productoId).eq("lote", lote).eq("estado", "stock")
      .then(({ data }) => setBs((data || []).sort((a, b) => String(a.numero).localeCompare(String(b.numero), undefined, { numeric: true }))));
  }, [planta, productoId, lote]);
  if (!bs) return <div className="mt-2 text-[12px] text-stone-400">Buscando bolsones…</div>;
  const sel = new Set(elegidos);
  const kgDe = (ids) => bs.filter((b) => ids.includes(b.id)).reduce((a, b) => a + Number(b.kg), 0);
  const poner = (ids) => onCambio(ids, Math.round(kgDe(ids) * 100) / 100);
  const alternar = (id) => poner(sel.has(id) ? elegidos.filter((x) => x !== id) : [...elegidos, id]);
  const todos = bs.length > 0 && bs.every((b) => sel.has(b.id));
  return (
    <div className="mt-2 rounded-md border border-amber-300 bg-amber-50/60 p-2.5 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-amber-900">Bolsones que viajan</b>
        <span className="text-stone-600">{fmtNum(elegidos.length)} de {fmtNum(bs.length)} · {fmtNum(Math.round(kgDe(elegidos)))} kg</span>
        <button type="button" onClick={() => poner(todos ? [] : bs.map((b) => b.id))} className="text-sky-700 underline">{todos ? "Ninguno" : "Todos"}</button>
        <button type="button" onClick={() => setAbierto(!abierto)} className="ml-auto text-stone-500 underline">{abierto ? "Ocultar" : "Ver"}</button>
      </div>
      {!bs.length && <div className="mt-1 text-red-700">No hay bolsones en stock de este lote en la planta.</div>}
      {abierto && bs.length > 0 && (
        <div className="mt-1.5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-1 max-h-56 overflow-y-auto">
          {bs.map((b) => (
            <label key={b.id} className={`flex items-center gap-1.5 rounded border px-1.5 py-1 cursor-pointer ${sel.has(b.id) ? "border-amber-500 bg-white" : "border-stone-200 bg-white/60"}`} title={`ID SIP ${b.id_sip}`}>
              <input type="checkbox" checked={sel.has(b.id)} onChange={() => alternar(b.id)} />
              <span className="font-mono">{[b.letra, b.numero].filter(Boolean).join("-") || b.id_sip}</span>
              <span className="ml-auto tabular-nums text-stone-500">{fmtNum(b.kg)}</span>
            </label>
          ))}
        </div>
      )}
      <div className="mt-1 text-[11.5px] text-stone-500">Los kg del remito son la suma de los bolsones elegidos. Quedan en tránsito hasta que la planta de destino recibe el traslado.</div>
    </div>
  );
}
