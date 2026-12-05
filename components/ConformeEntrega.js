"use client";
// Remito conformado por el cliente (comprobante de entrega). El transporte lo sube desde el portal (no es obligatorio);
// Logística y Admin lo ven en Pedidos de unidad y Movimientos.
import { useRef, useState } from "react";
import { subirConforme, abrirConforme, borrarConforme } from "@/lib/conformes";

export function ListaConformesEntrega({ lista, onBorrado, puedeBorrar }) {
  const [msg, setMsg] = useState("");
  if (!lista?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      <span className="text-stone-500">📎 Remito conformado:</span>
      {lista.map((c, i) => (
        <span key={c.id} className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5">
          <button type="button" onClick={async () => { const r = await abrirConforme(c.path); if (r.error) setMsg(r.error); }} className="text-emerald-800 underline">
            {c.tipo === "application/pdf" ? "PDF" : "Foto"} {i + 1}{c.parada_nombre ? ` · ${String(c.parada_nombre).slice(0, 30)}` : ""}
          </button>
          <span className="text-[11px] text-stone-400">{new Date(c.created_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{c.subido_por_nombre ? ` · ${c.subido_por_nombre}` : ""}</span>
          {puedeBorrar && puedeBorrar(c) && (
            <button type="button" title="Borrar" onClick={async () => { if (!window.confirm("¿Borrar este archivo?")) return; const r = await borrarConforme(c); if (r.error) setMsg(r.error); else onBorrado && onBorrado(); }} className="text-stone-400 hover:text-red-700 px-0.5">×</button>
          )}
        </span>
      ))}
      {msg && <span className="text-red-700">{msg}</span>}
    </div>
  );
}

// Portal: subir (cámara o archivo) + recordatorio después de "Entregué"
export default function SubirConformeEntrega({ pedidoId, lista, recordar, onListo, onDespues, puedeBorrar }) {
  const camara = useRef(null);
  const archivo = useRef(null);
  const [subiendo, setSubiendo] = useState(false);
  const [msg, setMsg] = useState(null);
  const subir = async (files) => {
    if (!files?.length) return;
    setSubiendo(true);
    setMsg(null);
    let ok = 0;
    for (const f of files) {
      const r = await subirConforme({ tipo: "entrega", pedido_id: pedidoId }, f);
      if (r.error) { setMsg({ tipo: "error", texto: r.error }); break; }
      ok++;
    }
    setSubiendo(false);
    if (camara.current) camara.current.value = "";
    if (archivo.current) archivo.current.value = "";
    if (ok) { setMsg({ tipo: "ok", texto: ok === 1 ? "Remito subido. ¡Gracias!" : `${ok} archivos subidos. ¡Gracias!` }); onListo && onListo(); }
  };
  const tiene = (lista || []).length > 0;
  return (
    <div className={`rounded-md border p-3 space-y-2 ${recordar && !tiene ? "border-amber-300 bg-amber-50" : "border-stone-200 bg-white"}`}>
      {recordar && !tiene ? (
        <div className="text-[14px] text-amber-900"><b>¿Tenés el remito firmado por el cliente?</b> Sacale una foto y subila acá. No es obligatorio, pero nos ayuda a cerrar el viaje.</div>
      ) : (
        <div className="text-[13px] font-medium text-stone-700">Remito conformado por el cliente <span className="font-normal text-stone-400">(opcional · hasta 7 días después de entregar)</span></div>
      )}
      <ListaConformesEntrega lista={lista} onBorrado={onListo} puedeBorrar={puedeBorrar} />
      <div className="flex flex-wrap gap-2">
        <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => subir([...e.target.files])} />
        <input ref={archivo} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subir([...e.target.files])} />
        <button type="button" disabled={subiendo} onClick={() => camara.current?.click()} className="px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{subiendo ? "Subiendo…" : "📷 Sacar foto"}</button>
        <button type="button" disabled={subiendo} onClick={() => archivo.current?.click()} className="px-3 py-2 rounded-md border border-stone-300 bg-white text-[14px] disabled:opacity-60">Adjuntar foto o PDF</button>
        {recordar && !tiene && <button type="button" onClick={onDespues} className="px-2 py-2 text-[13px] text-stone-500 underline">Después</button>}
      </div>
      {msg && <div className={`text-[12.5px] ${msg.tipo === "error" ? "text-red-700" : "text-emerald-700"}`}>{msg.texto}</div>}
    </div>
  );
}
