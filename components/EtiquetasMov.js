"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";

// Etiquetas propias para marcar viajes (migration_120). Admin y Logística.
export const COLORES = {
  sky: ["Celeste", "bg-sky-100 text-sky-800 border-sky-300"],
  emerald: ["Verde", "bg-emerald-100 text-emerald-800 border-emerald-300"],
  amber: ["Amarillo", "bg-amber-100 text-amber-900 border-amber-300"],
  orange: ["Naranja", "bg-orange-100 text-orange-800 border-orange-300"],
  red: ["Rojo", "bg-red-100 text-red-800 border-red-300"],
  pink: ["Rosa", "bg-pink-100 text-pink-800 border-pink-300"],
  violet: ["Violeta", "bg-violet-100 text-violet-800 border-violet-300"],
  stone: ["Gris", "bg-stone-200 text-stone-800 border-stone-300"],
};
const cls = (c) => (COLORES[c] || COLORES.sky)[1];
export const claveMov = (x) => `${x.k}|${x.id}`;

// Carga etiquetas y asignaciones. Devuelve { etiquetas, asig (Map clave → [{etiqueta_id, nota, por, at}]), recargar, falta }
export function useEtiquetas(activo) {
  const [etiquetas, setEtiquetas] = useState([]);
  const [asig, setAsig] = useState({});
  const [falta, setFalta] = useState(false);
  const recargar = async () => {
    const [a, b] = await Promise.all([
      supabase.from("mov_etiquetas").select("*").order("nombre"),
      supabase.from("mov_etiqueta_asig").select("*"),
    ]);
    if (a.error) { setFalta(/mov_etiquetas/.test(a.error.message || "")); return; }
    setEtiquetas(a.data || []);
    const m = {};
    (b.data || []).forEach((r) => { (m[`${r.mov_k}|${r.mov_id}`] ||= []).push(r); });
    setAsig(m);
  };
  useEffect(() => { if (activo) recargar(); }, [activo]); // eslint-disable-line react-hooks/exhaustive-deps
  return { etiquetas, asig, recargar, falta };
}

export function Chip({ e, nota, chico }) {
  if (!e) return null;
  return <span title={nota || undefined} className={`inline-flex items-center rounded-full border ${chico ? "px-1.5 text-[10.5px]" : "px-2 py-0.5 text-[11.5px]"} leading-[1.4] whitespace-nowrap ${cls(e.color)}`}>{e.nombre}{nota ? " ✎" : ""}</span>;
}

export function Chips({ lista, etiquetas, chico }) {
  if (!lista?.length) return null;
  const porId = Object.fromEntries(etiquetas.map((e) => [e.id, e]));
  return <span className="inline-flex flex-wrap gap-0.5">{lista.map((a) => <Chip key={a.etiqueta_id} e={porId[a.etiqueta_id]} nota={a.nota} chico={chico} />)}</span>;
}

// Elegir las etiquetas de un viaje (se guarda al tildar; la nota al salir del campo)
export function EditorEtiquetas({ x, etiquetas, lista, quien, onCambio }) {
  const [err, setErr] = useState("");
  const tiene = Object.fromEntries((lista || []).map((a) => [a.etiqueta_id, a]));
  const alternar = async (e) => {
    setErr("");
    const r = tiene[e.id]
      ? await supabase.from("mov_etiqueta_asig").delete().match({ mov_k: x.k, mov_id: String(x.id), etiqueta_id: e.id })
      : await supabase.from("mov_etiqueta_asig").insert({ mov_k: x.k, mov_id: String(x.id), etiqueta_id: e.id, por: quien });
    if (r.error) setErr(r.error.message); else onCambio();
  };
  const nota = async (e, v) => {
    if ((tiene[e.id]?.nota || "") === v) return;
    const r = await supabase.from("mov_etiqueta_asig").update({ nota: v.trim() || null, por: quien, at: new Date().toISOString() }).match({ mov_k: x.k, mov_id: String(x.id), etiqueta_id: e.id });
    if (r.error) setErr(r.error.message); else onCambio();
  };
  const activas = etiquetas.filter((e) => e.activa || tiene[e.id]);
  if (!activas.length) return <div className="text-[12.5px] text-stone-500">Todavía no hay etiquetas. Creálas con el botón “Etiquetas”.</div>;
  return (
    <div className="space-y-1">
      {activas.map((e) => (
        <div key={e.id} className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 min-w-[150px] cursor-pointer"><input type="checkbox" checked={!!tiene[e.id]} onChange={() => alternar(e)} /><Chip e={e} /></label>
          {tiene[e.id] && <input defaultValue={tiene[e.id].nota || ""} onBlur={(ev) => nota(e, ev.target.value)} onKeyDown={(ev) => ev.key === "Enter" && ev.currentTarget.blur()} placeholder="Nota (opcional)" className="flex-1 min-w-0 border border-stone-300 rounded px-2 py-1 text-[12.5px]" />}
        </div>
      ))}
      {err && <div className="text-[12px] text-red-700">{err}</div>}
    </div>
  );
}

// Celda de la planilla: muestra las etiquetas y, al tocarla, abre el editor
export function CeldaEtiquetas({ x, etiquetas, lista, quien, onCambio, w }) {
  const [ab, setAb] = useState(null); // posición del cuadro (fija en pantalla, para que no lo corte el scroll)
  const ref = useRef(null);
  const abrir = () => {
    const r = ref.current.getBoundingClientRect();
    const arriba = r.bottom + 260 > window.innerHeight;
    setAb({ left: Math.min(r.left, window.innerWidth - 350), ...(arriba ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  };
  useEffect(() => {
    if (!ab) return;
    const fuera = (e) => { if (ref.current && !ref.current.contains(e.target)) setAb(null); };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [ab]);
  return (
    <td ref={ref} className="relative border-b border-stone-100 px-1.5 py-0.5" style={{ minWidth: w, maxWidth: w + 80 }} onClick={(e) => { e.stopPropagation(); if (!ab) abrir(); }}>
      <div className="flex flex-wrap gap-0.5 min-h-[18px] cursor-pointer">{lista?.length ? <Chips lista={lista} etiquetas={etiquetas} chico /> : <span className="text-stone-300 text-[11px]">+ marcar</span>}</div>
      {ab && (
        <div className="fixed z-50 w-[340px] rounded-lg border border-stone-300 bg-white shadow-xl p-3 text-[12.5px] whitespace-normal font-normal" style={ab} onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center mb-1.5"><b>Etiquetas · {x.numero}</b><button onClick={() => setAb(null)} className="ml-auto text-stone-500">✕</button></div>
          <EditorEtiquetas x={x} etiquetas={etiquetas} lista={lista} quien={quien} onCambio={onCambio} />
        </div>
      )}
    </td>
  );
}

// Poner o quitar una etiqueta a varios viajes elegidos
export function LoteEtiquetas({ elegidos, etiquetas, quien, onListo, setMsg }) {
  const [et, setEt] = useState("");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const aplicar = async (poner) => {
    if (!et) return;
    setOcupado(true);
    const filas = elegidos.map((x) => ({ mov_k: x.k, mov_id: String(x.id), etiqueta_id: et }));
    let r;
    if (poner) r = await supabase.from("mov_etiqueta_asig").upsert(filas.map((f) => ({ ...f, por: quien, ...(nota.trim() ? { nota: nota.trim() } : {}) })), { onConflict: "mov_k,mov_id,etiqueta_id" });
    else {
      r = { error: null };
      for (const f of filas) { const q = await supabase.from("mov_etiqueta_asig").delete().match(f); if (q.error) { r = q; break; } }
    }
    setOcupado(false);
    if (r.error) return setMsg({ tipo: "error", texto: r.error.message });
    const e = etiquetas.find((y) => y.id === et);
    setMsg({ tipo: "ok", texto: `Etiqueta “${e?.nombre}” ${poner ? "puesta en" : "quitada de"} ${elegidos.length} viaje(s).` });
    onListo();
  };
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
  return (
    <div className="rounded-lg border border-violet-300 bg-violet-50 p-3 flex flex-wrap items-end gap-2 text-[13px]">
      <div className="text-[13px] font-medium text-violet-900 w-full">Etiquetar {elegidos.length} viaje(s)</div>
      <select value={et} onChange={(e) => setEt(e.target.value)} className={inp}><option value="">Elegí la etiqueta…</option>{etiquetas.filter((e) => e.activa).map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select>
      <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)" className={`${inp} w-56`} />
      <button disabled={!et || ocupado} onClick={() => aplicar(true)} className="px-3 py-1.5 rounded-md bg-violet-700 text-white disabled:opacity-40">Poner</button>
      <button disabled={!et || ocupado} onClick={() => aplicar(false)} className="px-3 py-1.5 rounded-md border border-violet-400 text-violet-800 bg-white disabled:opacity-40">Quitar</button>
    </div>
  );
}

// Crear y administrar las etiquetas
export function AdminEtiquetas({ etiquetas, asig, onCambio, onCerrar }) {
  const [nueva, setNueva] = useState({ nombre: "", color: "sky" });
  const [err, setErr] = useState("");
  const usos = {};
  Object.values(asig).forEach((l) => l.forEach((a) => { usos[a.etiqueta_id] = (usos[a.etiqueta_id] || 0) + 1; }));
  const ok = (r) => { if (r.error) { setErr(/duplicate|unique/.test(r.error.message) ? "Ya existe una etiqueta con ese nombre." : r.error.message); return false; } setErr(""); onCambio(); return true; };
  const crear = async () => { if (!nueva.nombre.trim()) return; if (ok(await supabase.from("mov_etiquetas").insert({ nombre: nueva.nombre.trim(), color: nueva.color }))) setNueva({ nombre: "", color: nueva.color }); };
  const cambiar = async (e, datos) => ok(await supabase.from("mov_etiquetas").update(datos).eq("id", e.id));
  const borrar = async (e) => {
    if (!(await confirmar(`¿Borrar la etiqueta “${e.nombre}”?${usos[e.id] ? ` Se quita de ${usos[e.id]} viaje(s).` : ""}`, { aceptar: "Borrar", peligro: true }))) return;
    ok(await supabase.from("mov_etiquetas").delete().eq("id", e.id));
  };
  const inp = "border border-stone-300 rounded-md px-2 py-1.5 text-[13px] bg-white";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onCerrar}>
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl p-4 space-y-3 max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center"><b className="text-[15px]">Etiquetas de viajes</b><button onClick={onCerrar} className="ml-auto text-stone-500 text-lg">✕</button></div>
        <div className="text-[12.5px] text-stone-500">Marcá viajes para revisarlos o analizarlos después (ej.: Revisar, Reclamo al transporte, Diferencia de km). Filtrá por etiqueta en Movimientos y mirá los totales.</div>
        <div className="flex flex-wrap gap-2 items-center">
          <input value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} onKeyDown={(e) => e.key === "Enter" && crear()} placeholder="Nombre de la etiqueta" className={`${inp} flex-1 min-w-[160px]`} />
          <select value={nueva.color} onChange={(e) => setNueva({ ...nueva, color: e.target.value })} className={inp}>{Object.entries(COLORES).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}</select>
          <button onClick={crear} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px]">Crear</button>
        </div>
        {err && <div className="text-[12.5px] text-red-700">{err}</div>}
        <div className="divide-y divide-stone-100">
          {etiquetas.map((e) => (
            <div key={e.id} className="flex items-center gap-2 py-1.5">
              <Chip e={e} />
              <input defaultValue={e.nombre} onBlur={(ev) => ev.target.value.trim() && ev.target.value.trim() !== e.nombre && cambiar(e, { nombre: ev.target.value.trim() })} className={`${inp} flex-1 min-w-0 py-1`} />
              <select value={e.color} onChange={(ev) => cambiar(e, { color: ev.target.value })} className={`${inp} py-1`}>{Object.entries(COLORES).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}</select>
              <label className="flex items-center gap-1 text-[12px] text-stone-600" title="Las inactivas no se ofrecen para marcar, pero quedan en los viajes"><input type="checkbox" checked={e.activa} onChange={(ev) => cambiar(e, { activa: ev.target.checked })} />Activa</label>
              <span className="text-[11.5px] text-stone-400 w-12 text-right">{usos[e.id] || 0} viaje{usos[e.id] === 1 ? "" : "s"}</span>
              <button onClick={() => borrar(e)} className="text-stone-400 hover:text-red-700 text-[13px]" title="Borrar">🗑</button>
            </div>
          ))}
          {!etiquetas.length && <div className="py-2 text-[12.5px] text-stone-500">Todavía no hay etiquetas.</div>}
        </div>
      </div>
    </div>
  );
}
