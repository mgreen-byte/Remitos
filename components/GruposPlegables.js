"use client";
// Grupos plegables (por fecha de carga o por estado) para las listas de viajes:
// Pedidos de unidad, Movimientos y el portal del transportista. Lo plegado se recuerda en el navegador.
import { useEffect, useState } from "react";
import { fmtFecha } from "@/lib/util";

export const hoyAR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
export const mananaAR = () => new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

// Etiqueta del grupo por fecha de carga
export function grupoFecha(f, hoy = hoyAR(), manana = mananaAR()) {
  if (!f) return { k: "~sin", t: "Sin fecha de carga", tono: "gris" };
  if (f === hoy) return { k: f, t: `Hoy · ${fmtFecha(f)}`, tono: "verde" };
  if (f === manana) return { k: f, t: `Mañana · ${fmtFecha(f)}`, tono: "normal" };
  if (f < hoy) return { k: f, t: `${fmtFecha(f)} · ya pasó`, tono: "gris" };
  return { k: f, t: fmtFecha(f), tono: "normal" };
}

// Arma los grupos en el orden en que aparecen los ítems (la lista ya viene ordenada).
// por = "fecha" | "estado"; fechaDe(x) y estadoDe(x) -> [clave, etiqueta, orden]
export function agrupar(items, por, { fechaDe, estadoDe }) {
  const m = new Map();
  for (const x of items) {
    let g;
    if (por === "estado") { const [k, t, o] = estadoDe(x); g = { k: `e:${k}`, t, tono: "normal", o }; }
    else g = { ...grupoFecha(fechaDe(x)), o: 0 };
    if (!m.has(g.k)) m.set(g.k, { ...g, xs: [] });
    m.get(g.k).xs.push(x);
  }
  const out = [...m.values()];
  return por === "estado" ? out.sort((a, b) => a.o - b.o) : out;
}

export function usePlegados(clave) {
  const [plegados, setPlegados] = useState(() => new Set());
  useEffect(() => { try { setPlegados(new Set(JSON.parse(localStorage.getItem(clave) || "[]"))); } catch {} }, [clave]);
  const guardar = (s) => { setPlegados(s); try { localStorage.setItem(clave, JSON.stringify([...s].slice(-200))); } catch {} };
  const alternar = (k) => { const n = new Set(plegados); n.has(k) ? n.delete(k) : n.add(k); guardar(n); };
  const todos = (ks, plegar) => { const n = new Set(plegados); ks.forEach((k) => (plegar ? n.add(k) : n.delete(k))); guardar(n); };
  return { plegados, alternar, todos };
}

const TONOS = { verde: "bg-emerald-50 text-emerald-800", gris: "bg-stone-100 text-stone-500", normal: "bg-stone-50 text-stone-700", rojo: "bg-red-50 text-red-700" };

export function CabeceraGrupo({ g, plegado, onClick }) {
  return (
    <button type="button" onClick={onClick} className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12px] font-semibold border-b border-stone-200 hover:brightness-95 ${TONOS[g.tono] || TONOS.normal}`}>
      <span className={`text-[10px] transition-transform ${plegado ? "" : "rotate-90"}`}>▶</span>
      <span>{g.t}</span>
      <span className="font-normal opacity-70">({g.xs.length})</span>
      {plegado && <span className="ml-auto font-normal text-[11px] opacity-70">tocá para ver</span>}
    </button>
  );
}

// Barra: agrupar por fecha/estado + desplegar/plegar todo
export function BarraGrupos({ por, setPor, grupos, pl }) {
  const ks = grupos.map((g) => g.k);
  const algunoAbierto = ks.some((k) => !pl.plegados.has(k));
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      <span className="text-stone-500">Agrupar por</span>
      {[["fecha", "Fecha"], ["estado", "Estado"]].map(([k, t]) => (
        <button key={k} type="button" onClick={() => setPor(k)} className={`px-2.5 py-1 rounded-full border ${por === k ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-300"}`}>{t}</button>
      ))}
      {ks.length > 1 && <button type="button" onClick={() => pl.todos(ks, algunoAbierto)} className="ml-1 px-2 py-1 text-sky-700 underline">{algunoAbierto ? "Plegar todo" : "Desplegar todo"}</button>}
    </div>
  );
}

// Preferencia recordada (agrupar por)
export function usePref(clave, inicial) {
  const [v, setV] = useState(inicial);
  useEffect(() => { try { const g = localStorage.getItem(clave); if (g) setV(g); } catch {} }, [clave]);
  const set = (x) => { setV(x); try { localStorage.setItem(clave, x); } catch {} };
  return [v, set];
}
