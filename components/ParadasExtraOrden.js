"use client";
// Paradas extra de una orden (un solo viaje): p. ej. la orden sale de la planta al cliente y en el medio recarga en un distribuidor.
// Las cargan Logística y Admin. Van en el recorrido después de la última carga en planta (se pueden mover con ↑↓ en el recorrido).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import BuscadorSelect from "@/components/BuscadorSelect";
import { friendlyError } from "@/lib/util";
import { tipoLugarLabel } from "@/lib/pedidosInternos";

const inp = "w-full border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
const lab = "block text-[11.5px] text-stone-500 mb-0.5";
const vacia = { ref: "", accion: "carga", detalle: "", contacto: "", telefono: "" };
const refDe = (x) => (x.planta_id ? `p:${x.planta_id}` : x.lugar_id ? `l:${x.lugar_id}` : "");

export default function ParadasExtraOrden({ orden, plantas = [], puede, onCambio }) {
  const actuales = Array.isArray(orden.paradas_extra) ? orden.paradas_extra : [];
  const [edit, setEdit] = useState(null);
  const [lugares, setLugares] = useState([]);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (edit === null || lugares.length) return;
    supabase.from("lugares").select("id, nombre, tipo, localidad, provincia, domicilio").eq("activo", true).order("nombre").then(({ data }) => setLugares(data || []));
  }, [edit, lugares.length]);
  const opciones = useMemo(() => [
    ...lugares.map((l) => ({ value: `l:${l.id}`, label: l.nombre, sub: `${tipoLugarLabel(l.tipo)} · ${[l.localidad, l.provincia].filter(Boolean).join(", ")}`, buscar: `${l.domicilio || ""} ${l.localidad || ""}` })),
    ...plantas.map((p) => ({ value: `p:${p.id}`, label: String(p.nombre).split("|")[0].trim(), sub: `Planta · ${String(p.nombre).split("|")[1]?.trim() || p.provincia || ""}`, buscar: p.nombre })),
  ], [lugares, plantas]);
  const empezar = () => setEdit(actuales.length ? actuales.map((x) => ({ ref: refDe(x), accion: x.accion || "carga", detalle: x.detalle || "", contacto: x.contacto_pedido || "", telefono: x.telefono_pedido || "" })) : [{ ...vacia }]);
  const guardar = async () => {
    setError("");
    const lista = edit.filter((x) => x.ref).map((x) => ({ planta_id: x.ref[0] === "p" ? x.ref.slice(2) : null, lugar_id: x.ref[0] === "l" ? x.ref.slice(2) : null, accion: x.accion, detalle: x.detalle, contacto: x.contacto, telefono: x.telefono }));
    setGuardando(true);
    const { error: e } = await supabase.rpc("fijar_paradas_orden", { p_orden: orden.id, p_paradas: lista });
    setGuardando(false);
    if (e) return setError(/fijar_paradas_orden/.test(e.message || "") ? "Falta correr migration_88.sql en Supabase." : friendlyError(e));
    setEdit(null);
    onCambio && onCambio();
  };

  if (edit === null) {
    if (!actuales.length && !puede) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="text-stone-500">Paradas extra:</span>
        {actuales.length ? actuales.map((x, i) => (
          <span key={i} className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900">
            {x.accion === "descarga" ? "Descarga" : "Recarga"} en <b>{String(x.nombre || "").split("|")[0].trim()}</b>{x.detalle ? ` · ${x.detalle}` : ""}{!x.gps ? <span className="text-red-700"> · sin ubicación</span> : null}
          </span>
        )) : <span className="text-stone-400">ninguna</span>}
        {puede && orden.estado === "activa" && <button type="button" onClick={empezar} className="px-2 py-0.5 rounded-md border border-stone-300 bg-white text-stone-700">{actuales.length ? "Cambiar" : "+ Agregar parada (distribuidor, etc.)"}</button>}
      </div>
    );
  }
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50/40 p-3 space-y-2">
      <div className="text-[13px] font-medium text-stone-800">Paradas extra del viaje <span className="font-normal text-stone-500">· van después de la carga en planta y antes de las entregas (en el recorrido se pueden mover con ↑↓)</span></div>
      {edit.map((x, i) => {
        const set = (v) => setEdit(edit.map((y, j) => (j === i ? { ...y, ...v } : y)));
        return (
          <div key={i} className="rounded border border-stone-200 bg-white p-2 space-y-1.5">
            <div className="flex gap-2 items-end">
              <div className="w-32 shrink-0"><label className={lab}>En esta parada</label>
                <select value={x.accion} onChange={(e) => set({ accion: e.target.value })} className={inp}><option value="carga">Recarga</option><option value="descarga">Descarga</option></select>
              </div>
              <div className="flex-1 min-w-0"><label className={lab}>Lugar</label>
                <BuscadorSelect value={x.ref} onChange={(v) => set({ ref: v })} options={opciones} className={inp} placeholder="Buscar lugar o planta (los lugares se crean en Administración → Lugares)…" />
              </div>
              <button type="button" onClick={() => setEdit(edit.filter((_, j) => j !== i))} className="text-[12px] text-stone-500 underline pb-1.5">Quitar</button>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-3">
              <div className="sm:col-span-3"><label className={lab}>{x.accion === "descarga" ? "Qué se descarga" : "Qué se carga"}</label><input value={x.detalle} onChange={(e) => set({ detalle: e.target.value })} placeholder="Ej.: 40 bolsas de fertilizante del distribuidor" className={inp} /></div>
              <div><label className={lab}>Contacto (si no, el del lugar)</label><input value={x.contacto} onChange={(e) => set({ contacto: e.target.value })} className={inp} /></div>
              <div><label className={lab}>Teléfono</label><input value={x.telefono} onChange={(e) => set({ telefono: e.target.value })} className={inp} /></div>
            </div>
          </div>
        );
      })}
      <button type="button" onClick={() => setEdit([...edit, { ...vacia }])} className="text-[12.5px] text-sky-700 underline">+ Otra parada</button>
      {error && <div className="text-[12.5px] text-red-700">{error}</div>}
      <div className="flex gap-2">
        <button type="button" disabled={guardando} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-40">{guardando ? "Guardando…" : "Guardar paradas"}</button>
        <button type="button" onClick={() => { setEdit(null); setError(""); }} className="px-2 py-1.5 text-[13px] text-stone-500 underline">Cancelar</button>
      </div>
      <div className="text-[11.5px] text-stone-500">Si ya se le avisó al transporte, el pedido vuelve a "sin avisar" para reavisar.</div>
    </div>
  );
}
