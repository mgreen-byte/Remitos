"use client";
// Vista previa del archivo del COT automático de ARBA para un remito (no envía nada).
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { datosCotArba } from "@/lib/cotArbaDatos";
import { confirmar } from "@/lib/confirmar";

export default function ArchivoArba({ remitoId, puedePedir, onClose, onListo }) {
  const [res, setRes] = useState(null);
  const [error, setError] = useState("");
  const [verTxt, setVerTxt] = useState(false);

  const [envios, setEnvios] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const [resp, setResp] = useState(null);

  const cargar = useCallback(async () => {
    try {
      setRes(await datosCotArba(supabase, remitoId));
      const { data } = await supabase.from("cot_envios").select("id, created_at, ok, cot, errores, usuario_nombre, archivo_nombre, automatico").eq("remito_id", remitoId).order("created_at", { ascending: false }).limit(20);
      setEnvios(data || []);
    } catch (e) {
      setError(/cp_buscar|cp_en_texto/.test(e?.message || "") ? "Falta correr migration_96.sql." : e?.message || "No se pudo armar el archivo.");
    }
  }, [remitoId]);
  useEffect(() => { cargar(); }, [cargar]);

  const pedir = async () => {
    if (!(await confirmar(`¿Pedir el COT del remito ${res.r.punto_venta}-${res.r.numero} a ARBA? Es un pedido real.`, { aceptar: "Pedir COT" }))) return;
    setEnviando(true); setResp(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch("/api/cot-arba", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${session?.access_token || ""}` }, body: JSON.stringify({ remito_id: remitoId }) });
      const j = await r.json().catch(() => ({ error: "Respuesta inválida del servidor." }));
      setResp(j);
      if (j.ok) onListo?.();
    } catch (e) {
      setResp({ error: e.message });
    }
    setEnviando(false);
    cargar();
  };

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
            {resp && (
              <div className={`rounded p-2.5 border ${resp.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}>
                {resp.ok ? <>ARBA dio el COT <b>{resp.cot}</b>. Ya quedó cargado en el remito.{resp.aviso ? ` ${resp.aviso}` : ""}</> : <><b>ARBA no dio el COT.</b> {resp.error || (resp.errores?.length ? "" : resp.mensaje)}</>}
                {resp.faltan?.length > 0 && <ul className="list-disc ml-5 mt-1">{resp.faltan.map((x) => <li key={x}>{x}</li>)}</ul>}
                {!resp.ok && resp.errores?.length > 0 && <ul className="list-disc ml-5 mt-1">{resp.errores.map((x, i) => <li key={i}>{x.codigo ? `(${x.codigo}) ` : ""}{x.descripcion}</li>)}</ul>}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {puedePedir && !resp?.ok && <button disabled={enviando || res.faltan.length > 0} onClick={pedir} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white disabled:opacity-50">{enviando ? "Pidiendo a ARBA…" : "Pedir COT a ARBA"}</button>}
              <button onClick={() => setVerTxt(!verTxt)} className="px-3 py-1.5 rounded-md border border-stone-300">{verTxt ? "Ocultar el archivo" : "Ver el archivo tal cual"}</button>
              <button onClick={bajar} className="px-3 py-1.5 rounded-md border border-stone-300">Descargar .txt</button>
            </div>
            {verTxt && (
              <div>
                <div className="font-mono text-[11.5px] text-stone-500 mb-1">{res.nombre}</div>
                <pre className="bg-stone-50 border border-stone-200 rounded p-2 text-[11.5px] overflow-x-auto whitespace-pre">{res.contenido}</pre>
              </div>
            )}
            {envios.length > 0 && (
              <div className="border-t border-stone-200 pt-2">
                <div className="font-medium text-stone-700 mb-1">Pedidos a ARBA de este remito</div>
                {envios.map((x) => (
                  <div key={x.id} className="text-[12px] text-stone-600 py-0.5">
                    {new Date(x.created_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })} · {x.usuario_nombre}{x.automatico ? " (al emitir)" : ""} ·{" "}
                    {x.ok ? <b className="text-emerald-700">COT {x.cot}</b> : <span className="text-red-700">rechazado: {(x.errores || []).map((e) => e.descripcion).join(" · ") || "sin respuesta"}</span>}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
