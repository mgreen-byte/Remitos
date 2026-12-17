"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError } from "@/lib/util";

// Pedido interno creado por Admin sin Departamento / Clase: el área los completa (migration_127).
export const faltanContables = (x) => x && x.estado !== "cancelado" && (!(x.departamentos || []).length || !(x.clases || []).length);
export const textoFaltan = (x) => [!(x.departamentos || []).length && "Departamento", !(x.clases || []).length && "Clase"].filter(Boolean).join(" y ");

const numAR = (t) => { const s = String(t ?? "").trim(); if (!s) return ""; const v = Number(s.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? String(v) : ""; };
const inicial = (arr) => ((arr || []).length ? arr.map((d) => ({ id: d.id, pct: String(d.pct ?? "").replace(".", ",") })) : [{ id: "", pct: "" }]);

export default function CompletarContables({ x, listas, onListo, onCancelar }) {
  const [dep, setDep] = useState(() => inicial(x.departamentos));
  const [cla, setCla] = useState(() => inicial(x.clases));
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const inp = "w-full border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";

  const control = (arr, nombre) => {
    const xs = arr.filter((y) => y.id);
    if (!xs.length) return `Elegí ${nombre}.`;
    if (new Set(xs.map((y) => y.id)).size !== xs.length) return `${nombre}: hay uno repetido.`;
    if (xs.length === 1) return null;
    const tot = xs.reduce((a, y) => a + (Number(numAR(y.pct)) || 0), 0);
    return Math.abs(tot - 100) > 0.01 ? `${nombre}: los porcentajes suman ${String(Math.round(tot * 100) / 100).replace(".", ",")} % y tienen que sumar 100 %.` : null;
  };
  const enviar = (arr) => arr.filter((y) => y.id).map((y, _i, xs) => ({ id: y.id, pct: xs.length === 1 ? "100" : numAR(y.pct) }));

  const guardar = async () => {
    const e = control(dep, "Departamento") || control(cla, "Clase");
    if (e) return setError(e);
    setOcupado(true); setError("");
    const { error: er } = await supabase.rpc("pi_completar_contables", { p_id: x.id, p_departamentos: enviar(dep), p_clases: enviar(cla) });
    setOcupado(false);
    if (er) return setError(friendlyError(er));
    onListo?.();
  };

  const reparto = (arr, setArr, listaK, titulo) => {
    const varios = arr.length > 1;
    const tot = arr.reduce((a, y) => a + (Number(numAR(y.pct)) || 0), 0);
    const opciones = listas.filter((l) => l.lista === listaK);
    return (
      <div className="space-y-1.5">
        <label className="block text-[12px] font-medium text-stone-600">{titulo}{varios && <span className={`ml-2 font-normal ${Math.abs(tot - 100) > 0.01 ? "text-red-700" : "text-emerald-700"}`}>suma {String(Math.round(tot * 100) / 100).replace(".", ",")} %</span>}</label>
        {arr.map((y, i) => (
          <div key={i} className="flex gap-1.5 items-center">
            <select value={y.id} onChange={(ev) => setArr(arr.map((z, j) => (j === i ? { ...z, id: ev.target.value } : z)))} className={inp}>
              <option value="">—</option>{opciones.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
            </select>
            {varios && <div className="relative w-24 shrink-0"><input inputMode="decimal" value={y.pct} onChange={(ev) => setArr(arr.map((z, j) => (j === i ? { ...z, pct: ev.target.value.replace(/[^\d,]/g, "") } : z)))} className={`${inp} pr-6 text-right`} /><span className="absolute right-2 top-1.5 text-stone-400 text-sm">%</span></div>}
            {varios && <button type="button" onClick={() => setArr(arr.filter((_, j) => j !== i))} title="Quitar" className="text-stone-400 hover:text-red-700 px-1">×</button>}
          </div>
        ))}
        <button type="button" onClick={() => setArr([...arr, { id: "", pct: "" }])} className="text-[12px] text-sky-700 underline">+ Repartir con otro {titulo.toLowerCase()}</button>
      </div>
    );
  };

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50/60 p-3 space-y-3">
      <div className="text-[13px] text-amber-900"><b>Completá los datos contables del pedido {x.numero}.</b> Se puede repartir en varios con porcentaje (tienen que sumar 100 %).</div>
      <div className="grid gap-3 sm:grid-cols-2">
        {reparto(dep, setDep, "departamento", "Departamento")}
        {reparto(cla, setCla, "clase", "Clase")}
      </div>
      {error && <div className="text-[12.5px] text-red-700">{error}</div>}
      <div className="flex gap-2">
        <button onClick={guardar} disabled={ocupado} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium disabled:opacity-60">{ocupado ? "Guardando…" : "Guardar"}</button>
        {onCancelar && <button onClick={onCancelar} className="px-3 py-1.5 text-[13px] text-stone-600">Cancelar</button>}
      </div>
    </div>
  );
}
