"use client";
// Vista previa del archivo del COT automático de ARBA para un remito (no envía nada).
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { armarCotArba } from "@/lib/cotArba";

export default function ArchivoArba({ remitoId, monto, onClose }) {
  const [res, setRes] = useState(null);
  const [error, setError] = useState("");
  const [verTxt, setVerTxt] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data: r, error: e1 } = await supabase.from("remitos").select("*").eq("id", remitoId).single();
        if (e1) throw e1;
        const ids = [r.planta_id, r.planta_destino_id].filter(Boolean);
        const [{ data: pls }, { data: its }, { data: cfg }] = await Promise.all([
          supabase.from("plantas").select("*").in("id", ids),
          supabase.from("remito_items").select("orden, descripcion, cantidad, kg_unidad, kg_total, orden_linea_id, producto:productos(categoria, nombre)").eq("remito_id", remitoId).order("orden"),
          supabase.from("configuracion").select("clave, valor").in("clave", ["empresas", "cot_arba"]),
        ]);
        const pl = (pls || []).find((p) => p.id === r.planta_id) || {};
        const pd = (pls || []).find((p) => p.id === r.planta_destino_id);
        const empresas = cfg?.find((c) => c.clave === "empresas")?.valor || {};
        const empKey = String(r.serie || "").split("|")[0] || pl.empresa;
        const lineaIds = [...new Set((its || []).map((i) => i.orden_linea_id).filter(Boolean))];
        let linea = null;
        if (lineaIds.length) {
          const { data: ls } = await supabase.from("ordenes_carga_lineas").select("localidad, provincia, domicilio, entregar_en").in("id", lineaIds).limit(1);
          linea = ls?.[0] || null;
        }
        const traslado = r.tipo === "traslado";
        let destino;
        if (traslado && pd) {
          destino = { domicilio: pd.domicilio, localidad: pd.localidad || String(pd.nombre || "").split("|")[1], cp: pd.codigo_postal, provincia: pd.provincia };
        } else {
          const provincia = r.cliente_provincia || linea?.provincia || "";
          let localidad = linea?.localidad || "", cp = "";
          if (localidad) {
            const { data } = await supabase.rpc("cp_buscar", { p_localidad: localidad, p_provincia: provincia });
            cp = data || "";
          }
          if (!cp) {
            const { data } = await supabase.rpc("cp_en_texto", { p_texto: [r.entregar_en, r.cliente_domicilio].filter(Boolean).join(" "), p_provincia: provincia });
            if (data) { localidad = data.localidad; cp = data.cp; }
          }
          destino = { domicilio: r.cliente_domicilio || linea?.domicilio, localidad, cp, provincia };
        }
        const items = (its || []).map((i) => ({
          categoria: i.producto?.categoria,
          producto: i.producto?.nombre,
          descripcion: i.descripcion,
          kg: Number(i.kg_total ?? Number(i.cantidad) * Number(i.kg_unidad || 0)),
        }));
        setRes({
          r,
          ...armarCotArba({
            remito: r,
            items,
            empresa: empresas[empKey],
            origen: { domicilio: pl.domicilio, localidad: pl.localidad || String(pl.nombre || "").split("|")[1], cp: pl.codigo_postal, provincia: pl.provincia },
            destino,
            monto,
            traslado,
            cfg: cfg?.find((c) => c.clave === "cot_arba")?.valor,
          }),
        });
      } catch (e) {
        setError(/cp_buscar|cp_en_texto/.test(e?.message || "") ? "Falta correr migration_96.sql." : e?.message || "No se pudo armar el archivo.");
      }
    })();
  }, [remitoId, monto]);

  const bajar = () => {
    const blob = new Blob([res.contenido], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = res.nombre;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-2 sm:p-6 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl p-4 sm:p-5 space-y-3 text-[13px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div>
            <h3 className="text-[16px] font-semibold">Archivo para ARBA {res ? `· remito ${res.r.punto_venta}-${res.r.numero}` : ""}</h3>
            <p className="text-stone-500 text-[12px]">Vista previa: todavía no se envía nada a ARBA. Revisá que los datos sean correctos.</p>
          </div>
          <button onClick={onClose} className="ml-auto text-stone-500 text-lg leading-none">✕</button>
        </div>
        {!res && !error && <div className="text-stone-500">Armando…</div>}
        {error && <div className="rounded p-2.5 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {res && (
          <>
            {res.faltan.length > 0 ? (
              <div className="rounded p-2.5 border bg-red-50 border-red-200 text-red-800">
                <b>Falta para poder pedir el COT:</b>
                <ul className="list-disc ml-5 mt-1">{res.faltan.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            ) : (
              <div className="rounded p-2.5 border bg-emerald-50 border-emerald-200 text-emerald-800">Datos completos. Así iría a ARBA.</div>
            )}
            {res.avisos.map((x) => <div key={x} className="rounded p-2.5 border bg-amber-50 border-amber-200 text-amber-800">{x}</div>)}
            <table className="w-full">
              <tbody>
                {res.campos.map(([k, v, ok]) => (
                  <tr key={k} className="border-b border-stone-100 align-top">
                    <td className="py-1 pr-3 text-stone-500 whitespace-nowrap">{k}</td>
                    <td className={`py-1 ${ok ? "" : "text-red-700"}`}>{ok ? "" : "⚠ "}{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setVerTxt(!verTxt)} className="px-3 py-1.5 rounded-md border border-stone-300">{verTxt ? "Ocultar el archivo" : "Ver el archivo tal cual"}</button>
              <button onClick={bajar} className="px-3 py-1.5 rounded-md border border-stone-300">Descargar .txt</button>
            </div>
            {verTxt && (
              <div>
                <div className="font-mono text-[11.5px] text-stone-500 mb-1">{res.nombre}</div>
                <pre className="bg-stone-50 border border-stone-200 rounded p-2 text-[11.5px] overflow-x-auto whitespace-pre">{res.contenido}</pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
