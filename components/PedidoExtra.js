"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";
import { fmtNum } from "@/lib/util";
import { ACEPTA, verExtra, subirAdjunto, borrarAdjunto, guardarExtra, fmtTam, esImagen } from "@/lib/piExtra";

// Detalle de la carga, instrucciones para el transporte y adjuntos de un pedido interno.
//  <PedidoExtra piId=… />                  ve (y modifica, si tiene permiso)
//  <PedidoExtra piId=… chofer={token} />   ve desde el link del chofer
//  <PedidoExtra borrador={b} onBorrador={fn} />  pedido nuevo: se carga en el formulario y se guarda al crearlo
export default function PedidoExtra({ piId, chofer, borrador, onBorrador }) {
  const [x, setX] = useState(null);
  const [error, setError] = useState("");
  const [editando, setEditando] = useState(null); // { instrucciones, detalle }
  const [ocupado, setOcupado] = useState("");

  const cargar = async () => {
    try {
      const { pedidos } = await verExtra(chofer ? { chofer } : { ids: [piId] });
      setX(pedidos.find((p) => p.id === piId) || { vacio: true });
      setError("");
    } catch (e) { setError(e.message); setX({ vacio: true }); }
  };
  useEffect(() => { if (piId && !borrador) cargar(); }, [piId, chofer]); // eslint-disable-line react-hooks/exhaustive-deps

  if (borrador) return <Editor valor={borrador} onCambio={onBorrador} archivosNuevos titulo />;
  if (!x) return null;

  const det = (x.detalle || []), adj = (x.adjuntos || []);
  const hayAlgo = !!(x.instrucciones || det.length || adj.length);
  if (!hayAlgo && !x.puede_editar) return error ? <div className="text-[12px] text-red-700">{error}</div> : null;

  const guardar = async () => {
    setOcupado("guardar"); setError("");
    try { await guardarExtra(piId, editando); setEditando(null); await cargar(); } catch (e) { setError(e.message); }
    setOcupado("");
  };
  const subir = async (files) => {
    setOcupado("subir"); setError("");
    try { for (const f of files) await subirAdjunto(piId, f); } catch (e) { setError(e.message); }
    await cargar(); setOcupado("");
  };
  const quitar = async (a) => {
    if (!(await confirmar(`¿Quitar el adjunto "${a.nombre}"?`, { aceptar: "Quitar", peligro: true }))) return;
    setOcupado("quitar"); setError("");
    try { await borrarAdjunto(a.id); } catch (e) { setError(e.message); }
    await cargar(); setOcupado("");
  };

  return (
    <div className="rounded-md border border-stone-200 bg-white p-3 text-[13px] space-y-2.5">
      <div className="flex items-center gap-2">
        <div className="font-semibold text-stone-800">Detalle de la carga</div>
        {x.puede_editar && !editando && (
          <button type="button" onClick={() => setEditando({ instrucciones: x.instrucciones || "", detalle: det.map((r) => ({ ...r, bolsas: r.bolsas != null ? String(r.bolsas) : "", kg: r.kg != null ? String(r.kg).replace(".", ",") : "" })) })}
            className="ml-auto text-[12.5px] text-sky-700 underline">{x.instrucciones || det.length ? "Modificar" : "+ Agregar detalle o instrucciones"}</button>
        )}
      </div>
      {error && <div className="text-[12.5px] text-red-700">{error}</div>}

      {editando ? (
        <>
          <Editor valor={editando} onCambio={setEditando} />
          <div className="flex gap-2">
            <button type="button" disabled={!!ocupado} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium disabled:opacity-60">{ocupado === "guardar" ? "Guardando…" : "Guardar"}</button>
            <button type="button" onClick={() => setEditando(null)} className="px-3 py-1.5 text-[13px] text-stone-600">Cancelar</button>
          </div>
        </>
      ) : (
        <Vista instrucciones={x.instrucciones} detalle={det} />
      )}

      <Adjuntos adjuntos={adj} onQuitar={x.puede_editar ? quitar : null} />
      {x.puede_editar && (
        <label className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-stone-300 text-[12.5px] text-stone-700 cursor-pointer hover:bg-stone-50 ${ocupado ? "opacity-60 pointer-events-none" : ""}`}>
          📎 {ocupado === "subir" ? "Subiendo…" : "Adjuntar fotos o archivos"}
          <input type="file" multiple accept={ACEPTA} className="hidden" onChange={(e) => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) subir(fs); }} />
        </label>
      )}
      {x.editado_por && <div className="text-[11.5px] text-stone-400">Última modificación: {x.editado_por}</div>}
    </div>
  );
}

function Vista({ instrucciones, detalle }) {
  const tb = detalle.reduce((a, r) => a + (Number(r.bolsas) || 0), 0), tk = detalle.reduce((a, r) => a + (Number(r.kg) || 0), 0);
  return (
    <>
      {instrucciones && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-amber-800">Instrucciones para el transporte</div>
          <div className="whitespace-pre-wrap text-stone-900">{instrucciones}</div>
        </div>
      )}
      {detalle.length > 0 && (
        <div className="overflow-x-auto">
          <table className="min-w-full text-[12.5px]">
            <thead><tr className="text-left text-stone-500 border-b border-stone-200"><th className="py-1 pr-3 font-medium">Producto</th><th className="py-1 pr-3 font-medium">Lote / partida</th><th className="py-1 pr-3 font-medium text-right">Bolsas</th><th className="py-1 pr-3 font-medium text-right">Kg</th><th className="py-1 font-medium">Nota</th></tr></thead>
            <tbody>
              {detalle.map((r, i) => (
                <tr key={i} className="border-b border-stone-100">
                  <td className="py-1 pr-3 font-medium text-stone-800">{r.producto || "—"}</td>
                  <td className="py-1 pr-3">{r.lote || "—"}</td>
                  <td className="py-1 pr-3 text-right">{r.bolsas != null ? fmtNum(r.bolsas) : ""}</td>
                  <td className="py-1 pr-3 text-right">{r.kg != null ? fmtNum(r.kg) : ""}</td>
                  <td className="py-1 text-stone-600">{r.nota || ""}</td>
                </tr>
              ))}
              {detalle.length > 1 && (tb > 0 || tk > 0) && (
                <tr className="font-semibold"><td className="py-1 pr-3">Total</td><td /><td className="py-1 pr-3 text-right">{tb ? fmtNum(tb) : ""}</td><td className="py-1 pr-3 text-right">{tk ? fmtNum(tk) : ""}</td><td /></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Adjuntos({ adjuntos, onQuitar }) {
  if (!adjuntos.length) return null;
  const imgs = adjuntos.filter((a) => esImagen(a.tipo)), otros = adjuntos.filter((a) => !esImagen(a.tipo));
  return (
    <div className="space-y-2">
      {imgs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {imgs.map((a) => (
            <div key={a.id} className="relative">
              <a href={a.url || "#"} target="_blank" rel="noreferrer" title={a.nombre}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.url || ""} alt={a.nombre} className="h-24 w-24 object-cover rounded-md border border-stone-200 bg-stone-100" />
              </a>
              {onQuitar && <button type="button" onClick={() => onQuitar(a)} title="Quitar" className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border border-stone-300 text-[11px] text-stone-600 leading-none">✕</button>}
            </div>
          ))}
        </div>
      )}
      {otros.map((a) => (
        <div key={a.id} className="flex items-center gap-2">
          <span aria-hidden>{/pdf/.test(a.tipo || "") ? "📄" : /sheet|excel|csv/.test(a.tipo || "") ? "📊" : "📎"}</span>
          <a href={a.url || "#"} target="_blank" rel="noreferrer" className="text-sky-700 underline break-all">{a.nombre}</a>
          <span className="text-[11.5px] text-stone-400">{fmtTam(a.tamano)}</span>
          {onQuitar && <button type="button" onClick={() => onQuitar(a)} className="text-[11.5px] text-stone-500 underline">Quitar</button>}
        </div>
      ))}
    </div>
  );
}

let catalogo = null;
function useCatalogo() {
  const [c, setC] = useState(catalogo || []);
  useEffect(() => {
    if (catalogo) return;
    supabase.from("productos").select("id, nombre").eq("activo", true).order("nombre").then(({ data }) => { catalogo = data || []; setC(catalogo); });
  }, []);
  return c;
}

const filaVacia = () => ({ producto: "", producto_id: null, lote: "", bolsas: "", kg: "", nota: "" });

function Editor({ valor, onCambio, archivosNuevos, titulo }) {
  const cat = useCatalogo();
  const idLista = useRef(`prods-${Math.random().toString(36).slice(2, 8)}`).current;
  const det = valor.detalle || [];
  const set = (k, v) => onCambio({ ...valor, [k]: v });
  const setFila = (i, campo, v) => {
    const n = det.map((r, j) => (j === i ? { ...r, [campo]: v } : r));
    if (campo === "producto") { const p = cat.find((q) => q.nombre.toLowerCase() === v.trim().toLowerCase()); n[i].producto_id = p ? p.id : null; }
    set("detalle", n);
  };
  const inp = "w-full border border-stone-300 rounded px-2 py-1.5 text-[13px]";
  const lab = "block text-[12px] text-stone-500 mb-0.5";
  return (
    <div className={titulo ? "panel p-4 space-y-3" : "space-y-3"}>
      {titulo && (
        <div>
          <div className="text-[13px] font-semibold text-stone-800">Detalle de la carga y adjuntos</div>
          <div className="text-[12px] text-stone-500">Opcional. Lo ven la planta que carga, el transporte y el chofer.</div>
        </div>
      )}
      <div>
        <label className={lab}>Instrucciones para el transporte</label>
        <textarea rows={2} value={valor.instrucciones || ""} onChange={(e) => set("instrucciones", e.target.value)} placeholder="Ej.: llevar lona · carga con autoelevador · presentarse en portería 2" className={inp} />
      </div>
      <div>
        <label className={lab}>Qué se carga (producto, lote, cantidades)</label>
        <datalist id={idLista}>{cat.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
        <div className="space-y-1.5">
          {det.map((r, i) => (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-[2fr_1.3fr_0.7fr_0.8fr_1.6fr_auto] gap-1.5 items-center">
              <input list={idLista} value={r.producto || ""} onChange={(e) => setFila(i, "producto", e.target.value)} placeholder="Producto" className={`${inp} col-span-2 sm:col-span-1`} />
              <input value={r.lote || ""} onChange={(e) => setFila(i, "lote", e.target.value.toUpperCase())} placeholder="Lote / partida" className={inp} />
              <input inputMode="numeric" value={r.bolsas || ""} onChange={(e) => setFila(i, "bolsas", e.target.value.replace(/\D/g, ""))} placeholder="Bolsas" className={inp} />
              <input inputMode="decimal" value={r.kg || ""} onChange={(e) => setFila(i, "kg", e.target.value.replace(/[^\d,]/g, ""))} placeholder="Kg" className={inp} />
              <input value={r.nota || ""} onChange={(e) => setFila(i, "nota", e.target.value)} placeholder="Nota" className={inp} />
              <button type="button" onClick={() => set("detalle", det.filter((_, j) => j !== i))} title="Quitar renglón" className="text-stone-400 hover:text-red-700 px-1">✕</button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => set("detalle", [...det, filaVacia()])} className="mt-1.5 text-[12.5px] text-sky-700 underline">+ Agregar renglón</button>
      </div>
      {archivosNuevos && (
        <div>
          <label className={lab}>Adjuntos (fotos, PDF, Excel, Word · hasta 15 MB cada uno)</label>
          <div className="flex flex-wrap gap-2 items-center">
            {(valor.archivos || []).map((f, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 rounded-full border border-stone-300 bg-stone-50 px-2.5 py-1 text-[12px]">
                {esImagen(f.type) ? "🖼️" : "📎"} {f.name} <span className="text-stone-400">{fmtTam(f.size)}</span>
                <button type="button" onClick={() => set("archivos", valor.archivos.filter((_, j) => j !== i))} className="text-stone-500">✕</button>
              </span>
            ))}
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-stone-300 text-[12.5px] text-stone-700 cursor-pointer hover:bg-stone-50">
              📎 Adjuntar fotos o archivos
              <input type="file" multiple accept={ACEPTA} className="hidden" onChange={(e) => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) set("archivos", [...(valor.archivos || []), ...fs]); }} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

// Link del chofer: instrucciones, detalle y adjuntos de los pedidos internos de su viaje
export function ExtraChofer({ token }) {
  const [ps, setPs] = useState([]);
  useEffect(() => { verExtra({ chofer: token }).then(({ pedidos }) => setPs(pedidos || [])).catch(() => {}); }, [token]);
  const con = ps.filter((x) => x.instrucciones || (x.detalle || []).length || (x.adjuntos || []).length);
  if (!con.length) return null;
  return (
    <div className="space-y-2">
      {con.map((x) => (
        <div key={x.id} className="rounded-md border border-stone-200 bg-white p-3 text-[13px] space-y-2.5">
          <div className="font-semibold text-stone-800">Detalle de la carga{con.length > 1 ? ` · ${x.numero}` : ""}</div>
          <Vista instrucciones={x.instrucciones} detalle={x.detalle || []} />
          <Adjuntos adjuntos={x.adjuntos || []} onQuitar={null} />
        </div>
      ))}
    </div>
  );
}
