"use client";
// Página del chofer (sin usuario): /c/<token>. Ve el viaje (fecha, horario, recorrido, ubicaciones, contactos y mercadería),
// marca Salí / Entregué y sube la foto del remito firmado. Sirve hasta que el viaje se marca entregado.
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { subirConforme } from "@/lib/conformes";
import { confirmar } from "@/lib/confirmar";
import { fmtFecha } from "@/lib/util";
import PedidoUnidad from "@/components/PedidoUnidad";
import RecorridoInterno from "@/components/RecorridoInterno";
import { observarTablas } from "@/lib/tablaMovil";

const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function ViajeChofer({ params }) {
  const token = params.token;
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [aviso, setAviso] = useState(null);
  const camara = useRef(null);
  const archivo = useRef(null);

  const cargar = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("chofer_viaje", { p_token: token });
    if (e) return setError("No se pudo abrir el viaje. Probá de nuevo en un rato.");
    setD(data);
  }, [token]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => observarTablas(), []);

  const marcar = async (paso) => {
    if (paso === "entrega" && !(d.conformes || []).length && !(await confirmar("Todavía no subiste la foto del remito firmado. ¿Marcar entregado igual?", { aceptar: "Marcar entregado", cancelar: "Subir la foto" }))) return;
    if (paso === "entrega" && (d.conformes || []).length && !(await confirmar("¿Confirmás que entregaste? Después de esto el link deja de funcionar.", { aceptar: "Sí, entregué" }))) return;
    setGuardando(true);
    const { error: e } = await supabase.rpc("chofer_marcar", { p_token: token, p_paso: paso });
    setGuardando(false);
    if (e) return setAviso({ e: true, t: e.message });
    setAviso({ t: paso === "salida" ? "Listo: quedó marcado que saliste." : "¡Gracias! Quedó marcado como entregado." });
    cargar();
  };
  const subir = async (files) => {
    if (!files?.length) return;
    setSubiendo(true); setAviso(null);
    let ok = 0;
    for (const f of files) {
      const r = await subirConforme({ tipo: "chofer", token, pedido_id: d.pedido.id }, f);
      if (r.error) { setAviso({ e: true, t: r.error }); break; }
      ok++;
    }
    setSubiendo(false);
    if (camara.current) camara.current.value = "";
    if (archivo.current) archivo.current.value = "";
    if (ok) { setAviso({ t: ok === 1 ? "Foto subida. ¡Gracias!" : `${ok} archivos subidos. ¡Gracias!` }); cargar(); }
  };

  const marco = (hijos) => (
    <div className="min-h-screen bg-stone-100">
      <header className="bg-[#0d1a14] border-b-4 border-emerald-600 px-4 py-3 flex items-center justify-between">
        <img src="/logo-blanco.png" alt="Stine" className="h-8 w-auto" />
        <span className="text-emerald-200 text-[13px]">Viaje del chofer</span>
      </header>
      <main className="max-w-xl mx-auto px-3 py-4 space-y-3">{hijos}</main>
    </div>
  );
  const cartel = (t, s) => marco(<div className="rounded-lg bg-white border border-stone-200 p-5 text-center space-y-1"><div className="text-[16px] font-semibold text-stone-800">{t}</div>{s && <div className="text-[13.5px] text-stone-500">{s}</div>}</div>);

  if (error) return cartel("No se pudo abrir el viaje", error);
  if (!d) return cartel("Cargando…");
  if (d.estado === "entregado") return cartel("Viaje entregado", `Quedó marcado como entregado el ${fh(d.entrega_at)}. ¡Gracias! Este link ya no está activo.`);
  if (d.estado === "anulado") return cartel("Este link ya no está activo", "Pedile el link nuevo al transporte.");
  if (d.estado === "no_vigente") return cartel("Este viaje ya no está vigente", "Consultá con el transporte.");
  if (d.estado !== "ok") return cartel("Link no válido", "Revisá que esté completo o pedile el link de nuevo al transporte.");

  const o = d.orden, p = d.pedido, pi = d.interno;
  const hora = pi ? pi.hora : o.hora_presentacion;
  const conf = d.conformes || [];
  return marco(<>
    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h1 className="text-[20px] font-bold text-stone-900">{o.numero}</h1>
        <span className={`text-[12px] font-medium rounded px-1.5 py-0.5 ${p.salida_at ? "bg-indigo-100 text-indigo-800" : "bg-emerald-100 text-emerald-800"}`}>{p.salida_at ? "En viaje" : "Programado"}</span>
      </div>
      <div className="text-[15px]"><span className="text-stone-500">Carga:</span> <b>{o.fecha_carga ? fmtFecha(o.fecha_carga) : "a definir"}</b>{hora ? <> · presentarse <b>{String(hora).slice(0, 5)} hs</b></> : null}</div>
      <div className="text-[13.5px] text-stone-600">{[d.transporte, o.chofer?.nombre, [o.chasis, o.acoplado].filter(Boolean).join(" / "), p.tipo_equipo || o.tipo_unidad].filter(Boolean).join(" · ")}</div>
      {o.observaciones_deposito && <div className="text-[13.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{o.observaciones_deposito}</div>}
    </section>

    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-2.5">
      {p.salida_at && <div className="text-[13px] text-indigo-800">Saliste el {fh(p.salida_at)}</div>}
      <div className="flex flex-wrap gap-2">
        {!p.salida_at && <button disabled={guardando} onClick={() => marcar("salida")} className="flex-1 min-w-[140px] px-4 py-3 rounded-md bg-indigo-700 text-white text-[16px] font-semibold disabled:opacity-60">Salí</button>}
        <button disabled={guardando} onClick={() => marcar("entrega")} className={`flex-1 min-w-[140px] px-4 py-3 rounded-md text-[16px] font-semibold disabled:opacity-60 ${p.salida_at ? "bg-emerald-700 text-white" : "border border-stone-300 bg-white text-stone-800"}`}>Entregué</button>
      </div>
      <div className="border-t border-stone-100 pt-2.5 space-y-2">
        <div className="text-[14px] font-medium text-stone-800">Remito firmado por el cliente</div>
        {conf.length > 0 ? <div className="text-[13px] text-emerald-800">✓ {conf.length === 1 ? "1 archivo subido" : `${conf.length} archivos subidos`} (último {fh(conf[conf.length - 1].created_at)})</div> : <div className="text-[13px] text-stone-500">Al entregar, sacale una foto al remito firmado y subila acá.</div>}
        <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => subir([...e.target.files])} />
        <input ref={archivo} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subir([...e.target.files])} />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={subiendo} onClick={() => camara.current?.click()} className="px-4 py-2.5 rounded-md bg-emerald-700 text-white text-[15px] font-medium disabled:opacity-60">{subiendo ? "Subiendo…" : "📷 Sacar foto"}</button>
          <button type="button" disabled={subiendo} onClick={() => archivo.current?.click()} className="px-4 py-2.5 rounded-md border border-stone-300 bg-white text-[15px] disabled:opacity-60">Adjuntar foto o PDF</button>
        </div>
      </div>
      {aviso && <div className={`text-[13.5px] ${aviso.e ? "text-red-700" : "text-emerald-700"}`}>{aviso.t}</div>}
    </section>

    <section className="rounded-lg bg-white border border-stone-200 p-3">
      <div className="text-[14px] font-medium text-stone-800 mb-2 px-1">Recorrido, ubicaciones y mercadería</div>
      {pi ? <RecorridoInterno pi={{ ...pi, transporte: d.transporte }} /> : <PedidoUnidad orden={o} lineas={d.lineas} plantas={d.plantas || []} soloLectura />}
    </section>
    <p className="text-center text-[11.5px] text-stone-400 pb-4">Link personal del viaje: no lo compartas. Deja de funcionar cuando se marca entregado.</p>
  </>);
}
