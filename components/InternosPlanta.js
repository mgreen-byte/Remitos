"use client";
// Órdenes de carga → Pedidos internos: los pedidos internos asignados a la planta (la que hace el remito).
// Logística y Admin ven todos (con filtro por planta). Botón "Generar remito" → Nuevo remito Genérico con el pedido precargado.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import RecorridoInterno from "@/components/RecorridoInterno";
import { fmtFecha, fmtDocChofer, friendlyError } from "@/lib/util";
import { nombrePunto, lugarTexto, cargaTexto, horaTexto } from "@/lib/pedidosInternos";
import { hoyAR } from "@/components/GruposPlegables";

export function useInternosPlanta() {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const cargar = async () => {
    const { data, error: e } = await supabase.rpc("pedidos_internos_para_remito");
    if (e) { setError(friendlyError(e)); setLista([]); return; }
    setLista(data || []);
  };
  useEffect(() => { cargar(); }, []);
  return { lista, error, cargar };
}

export default function InternosPlanta({ profile, datos, resaltar, desde = "", hasta = "" }) {
  const { lista, error } = datos;
  const puedeRemitir = ["admin", "logistica", "operador"].includes(profile.rol);
  const verTodas = ["admin", "logistica", "consulta"].includes(profile.rol) && !profile.consultaPlanta;
  const [planta, setPlanta] = useState("");
  const [abiertos, setAbiertos] = useState(() => new Set());
  useEffect(() => {
    if (!resaltar || !lista) return;
    const x = lista.find((y) => y.numero === resaltar || y.id === resaltar);
    if (x) setAbiertos(new Set([x.id]));
  }, [resaltar, lista]);
  const abrir = (id) => setAbiertos((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const plantas = useMemo(() => {
    const m = new Map();
    for (const x of lista || []) { const k = x.planta_id || ""; m.set(k, { id: k, nombre: x.planta || "Sin planta asignada", n: (m.get(k)?.n || 0) + 1 }); }
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [lista]);
  const visibles = (lista || []).filter((x) => (!planta || (x.planta_id || "") === planta) && (!(desde || hasta) || (x.fecha_carga && (!desde || x.fecha_carga >= desde) && (!hasta || x.fecha_carga <= hasta))));
  const hoy = hoyAR();

  if (lista === null) return <div className="text-sm text-stone-500">Cargando…</div>;
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-stone-500">
        Movimientos internos (pedidos de las áreas) que Logística asignó {verTodas ? "a cada planta" : "a tu planta"} para preparar la carga y hacer el remito. Se ven desde que Logística los confirma y hasta que se entregan.
      </p>
      {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{/pedidos_internos_para_remito/.test(error) ? "Falta correr migration_80.sql en Supabase." : error}</div>}
      {verTodas && plantas.length > 1 && (
        <div className="flex flex-wrap gap-1.5 text-[13px]">
          <button onClick={() => setPlanta("")} className={`px-3 py-1 rounded-full border ${!planta ? "bg-stone-800 text-white border-stone-800" : "bg-white border-stone-300 text-stone-700"}`}>Todas · {lista.length}</button>
          {plantas.map((p) => (
            <button key={p.id || "sin"} onClick={() => setPlanta(p.id)} className={`px-3 py-1 rounded-full border ${planta === p.id ? "bg-stone-800 text-white border-stone-800" : "bg-white border-stone-300 text-stone-700"}`}>{p.nombre} · {p.n}</button>
          ))}
        </div>
      )}
      {!visibles.length && <div className="panel p-5 text-sm text-stone-500">No hay pedidos internos asignados{verTodas ? "" : " a tu planta"}.</div>}
      {visibles.length > 0 && (
        <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
          {visibles.map((x) => {
            const ab = abiertos.has(x.id);
            const rem = (x.remitos_vinc || []).filter((r) => r.estado !== "anulado");
            const atras = x.fecha_carga < hoy && !rem.length;
            return (
              <div key={x.id} className={`border-b border-stone-100 last:border-b-0 border-l-4 ${rem.length ? "border-l-emerald-500" : atras ? "border-l-red-400" : "border-l-amber-400"} ${ab ? "bg-stone-50/70" : ""}`}>
                <div onClick={() => abrir(x.id)} className="cursor-pointer px-3 py-2.5 hover:bg-emerald-50/40 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <b className="text-[14.5px]">{x.numero}</b>
                      <span className="text-[10.5px] rounded px-1 py-px bg-teal-100 text-teal-800">Interno{x.area ? ` · ${x.area}` : ""}</span>
                      <span className={`text-[13px] ${atras ? "text-red-700 font-semibold" : x.fecha_carga === hoy ? "text-emerald-700 font-semibold" : "text-stone-600"}`}>carga {x.fecha_carga === hoy ? "HOY" : fmtFecha(x.fecha_carga)}{horaTexto(x)}</span>
                      {verTodas && <span className="text-[12px] text-stone-500">{x.planta || <span className="text-amber-700">sin planta</span>}</span>}
                      {rem.length > 0 ? <span className="text-[11.5px] rounded px-1.5 py-0.5 bg-emerald-100 text-emerald-800">Remito {rem.map((r) => r.numero).join(", ")}</span> : <span className="text-[11.5px] rounded px-1.5 py-0.5 bg-amber-100 text-amber-800">Sin remito</span>}
                    </div>
                    <div className="truncate text-[13.5px] text-stone-800 mt-0.5">{nombrePunto(x.carga)} <span className="text-stone-400">→</span> {nombrePunto(x.descarga)}{(x.paradas || []).length ? ` (+${x.paradas.length} parada${x.paradas.length > 1 ? "s" : ""})` : ""}</div>
                    <div className="truncate text-[12px] text-stone-500">{[cargaTexto(x), x.tipo_unidad, x.transporte, x.chasis].filter(Boolean).join(" · ")}</div>
                  </div>
                  {puedeRemitir && (
                    <a href={`/generar?pi=${x.id}&mod=generico`} onClick={(e) => e.stopPropagation()} className="shrink-0 self-center px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium">{rem.length ? "+ Otro remito" : "Generar remito"}</a>
                  )}
                  <span className={`self-center text-stone-400 text-[11px] transition-transform ${ab ? "rotate-90" : ""}`}>▶</span>
                </div>
                {ab && (
                  <div className="px-3 pb-3 space-y-2 text-[13px]">
                    <div><span className="text-stone-500">Carga en:</span> {nombrePunto(x.carga)} <span className="text-stone-500">({lugarTexto(x.carga)})</span></div>
                    <div><span className="text-stone-500">Descarga en:</span> {nombrePunto(x.descarga)} <span className="text-stone-500">({lugarTexto(x.descarga)})</span></div>
                    <div><span className="text-stone-500">Carga:</span> {cargaTexto(x) || "—"} · <span className="text-stone-500">Unidad:</span> {x.tipo_unidad || "—"}</div>
                    {(x.transporte || x.chasis) && <div><span className="text-stone-500">Transporte:</span> {x.transporte || "—"}{x.chofer?.nombre ? ` · ${x.chofer.nombre}` : ""}{x.chofer?.dni ? ` (${fmtDocChofer(x.chofer.dni)})` : ""}{x.chasis ? ` · ${x.chasis}` : ""}{x.acoplado ? ` / ${x.acoplado}` : ""}</div>}
                    {x.solicitante_nombre && <div className="text-stone-500">Pidió {x.solicitante_nombre}</div>}
                    {x.comentarios && <div className="text-[12.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{x.comentarios}</div>}
                    <RecorridoInterno pi={x} extra />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
