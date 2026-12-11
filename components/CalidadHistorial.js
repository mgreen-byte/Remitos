"use client";
// Historial de cambios de estado de calidad (a mano o desde archivo).
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, nombreConPresentacion } from "@/lib/util";
import { calidadInfo } from "@/lib/calidad";

const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export default function CalidadHistorial({ productos }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const cargar = async (texto) => {
    let qq = supabase.from("calidad_log").select("*").order("created_at", { ascending: false }).limit(500);
    if (texto.trim()) qq = qq.ilike("lote_key", `%${texto.trim().toUpperCase()}%`);
    const { data, error } = await qq;
    if (error) return setErr(friendlyError(error));
    setErr(""); setRows(data || []);
  };
  useEffect(() => { const t = setTimeout(() => cargar(q), 300); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q]);
  const chip = (v) => (v ? <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${calidadInfo(v).cls}`}>{calidadInfo(v).t}</span> : <span className="text-stone-400 text-[12px]">(sin estado)</span>);
  return (
    <div className="panel p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13.5px] font-medium text-stone-800">Historial de cambios</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar partida / lote…" className="border border-stone-300 rounded px-2 py-1 text-sm bg-white min-w-[220px]" />
        <span className="text-[12px] text-stone-500">Últimos 500 cambios{q ? " de esa partida" : ""}.</span>
      </div>
      {err && <div className="text-[13px] text-red-700">{err}</div>}
      {rows && !rows.length && <div className="text-[13px] text-stone-500">Sin cambios registrados.</div>}
      {rows && rows.length > 0 && (
        <div className="max-h-[420px] overflow-auto rounded border border-stone-200">
          <table className="w-full text-[12.5px]">
            <thead className="bg-stone-50 text-stone-500 text-[11.5px] sticky top-0"><tr><th className="text-left px-2 py-1.5">Fecha</th><th className="text-left px-2 py-1.5">Producto</th><th className="text-left px-2 py-1.5">Lote</th><th className="text-left px-2 py-1.5">Cambio</th><th className="text-left px-2 py-1.5">Origen</th><th className="text-left px-2 py-1.5">Usuario</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const p = productos[r.producto_id];
                return (
                  <tr key={r.id} className="border-t border-stone-100">
                    <td className="px-2 py-1 whitespace-nowrap">{fh(r.created_at)}</td>
                    <td className="px-2 py-1">{p ? nombreConPresentacion(p.nombre, p.presentacion) : "—"}</td>
                    <td className="px-2 py-1 font-mono whitespace-nowrap">{r.lote_key}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {r.estado_anterior !== r.estado_nuevo && <>{chip(r.estado_anterior)} → {chip(r.estado_nuevo)}</>}
                      {r.cambia_valores && <div className="text-[12px] text-stone-700">{[r.pg_antes !== r.pg_despues && `PG ${r.pg_antes ?? "—"} → ${r.pg_despues ?? "—"}`, r.ct_antes !== r.ct_despues && `CT ${r.ct_antes ?? "—"} → ${r.ct_despues ?? "—"}`].filter(Boolean).join(" · ")}</div>}
                    </td>
                    <td className="px-2 py-1">{r.origen === "archivo" ? <span title={r.archivo || ""}>📄 {r.archivo || "archivo"}</span> : "A mano"}</td>
                    <td className="px-2 py-1 text-stone-600">{r.usuario_nombre || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
