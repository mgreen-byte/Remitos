"use client";
// Seguimiento del viaje (sin usuario, solo lectura): /s/<token>. Lo genera el Admin para alguien que no usa la plataforma.
// Muestra el viaje, el transporte, el chofer (solo nombre), las patentes y el recorrido con el estado de cada parada.
// Sin botones, sin teléfono del chofer, sin fotos del remito y sin clientes, contactos, ubicaciones ni mercadería (solo localidad y estado de cada parada). Deja de mostrar el viaje cuando se entrega.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha } from "@/lib/util";
import PedidoUnidad from "@/components/PedidoUnidad";
import RecorridoInterno from "@/components/RecorridoInterno";
import RecorridoViaje from "@/components/RecorridoViaje";
import { observarTablas } from "@/lib/tablaMovil";

const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) + " hs";

export default function SeguimientoViaje({ params }) {
  const token = params.token;
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [visto, setVisto] = useState(null);

  const cargar = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("seguimiento_viaje", { p_token: token });
    if (e) return setError("No se pudo abrir el seguimiento. Probá de nuevo en un rato.");
    setError(""); setD(data); setVisto(new Date());
  }, [token]);
  useEffect(() => { cargar(); }, [cargar]);
  // Se actualiza solo cada 2 minutos y al volver a la pestaña
  useEffect(() => {
    const t = setInterval(cargar, 120000);
    const v = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", v);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", v); };
  }, [cargar]);
  useEffect(() => observarTablas(), []);

  const marco = (hijos) => (
    <div className="min-h-screen bg-stone-100">
      <header className="bg-[#0d1a14] border-b-4 border-emerald-600 px-4 py-3 flex items-center justify-between">
        <img src="/logo-blanco.png" alt="Stine" className="h-8 w-auto" />
        <span className="text-emerald-200 text-[13px]">Seguimiento del viaje</span>
      </header>
      <main className="max-w-xl mx-auto px-3 py-4 space-y-3">{hijos}</main>
    </div>
  );
  const cartel = (t, s) => marco(<div className="rounded-lg bg-white border border-stone-200 p-5 text-center space-y-1"><div className="text-[16px] font-semibold text-stone-800">{t}</div>{s && <div className="text-[13.5px] text-stone-500">{s}</div>}</div>);

  if (error) return cartel("No se pudo abrir el seguimiento", error);
  if (!d) return cartel("Cargando…");
  if (d.estado === "entregado") return cartel("✓ Todo fue entregado", `El viaje se completó el ${fh(d.entrega_at)}. Este seguimiento ya finalizó.`);
  if (d.estado === "anulado") return cartel("Este link ya no está activo", "Pedí el link nuevo a quien te lo envió.");
  if (d.estado === "no_vigente") return cartel("Este viaje ya no está vigente", "Consultá con quien te envió el link.");
  if (d.estado !== "ok") return cartel("Link no válido", "Revisá que esté completo o pedí el link de nuevo.");

  if (d.tipo === "viaje") {
    const ms = d.miembros || [];
    const o1 = (ms.find((m) => !m.pedido?.entrega_at) || ms[0])?.orden || {};
    const salida = ms.map((m) => m.pedido?.salida_at).filter(Boolean).sort()[0];
    const ult = ms.flatMap((m) => m.marcas || []).sort((a, b) => new Date(b.at) - new Date(a.at))[0];
    const fechas = [...new Set(ms.map((m) => m.orden?.fecha_carga).filter(Boolean))].sort();
    return marco(<>
      <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h1 className="text-[18px] font-bold text-stone-900">{ms.map((m) => m.orden?.numero).join(" + ")}</h1>
          <span className={`text-[12px] font-medium rounded px-1.5 py-0.5 ${salida ? "bg-indigo-100 text-indigo-800" : "bg-emerald-100 text-emerald-800"}`}>{salida ? "En viaje" : "Programado"}</span>
        </div>
        <div className="text-[15px]"><span className="text-stone-500">Carga:</span> <b>{fechas.length ? fechas.map((f) => fmtFecha(f)).join(" / ") : "a definir"}</b></div>
        <div className="text-[13.5px] text-stone-600">{[d.transporte, o1.chofer?.nombre, [o1.chasis, o1.acoplado].filter(Boolean).join(" / "), o1.tipo_unidad].filter(Boolean).join(" · ")}</div>
        {salida && <div className="text-[13px] text-indigo-800">En viaje desde {fh(salida)}</div>}
        {ult && <div className="text-[13px] text-stone-600">Último movimiento: {fh(ult.at)}</div>}
      </section>
      <section className="rounded-lg bg-white border border-stone-200 p-3">
        <div className="text-[14px] font-medium text-stone-800 mb-2 px-1">Recorrido</div>
        <RecorridoViaje data={d} modo="publico" />
      </section>
      <p className="text-center text-[11.5px] text-stone-400 pb-4">
        Solo para ver: se actualiza solo{visto ? ` (última vez ${visto.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })})` : ""}. <button type="button" onClick={cargar} className="underline">Actualizar ahora</button>
      </p>
    </>);
  }
  const o = d.orden, p = d.pedido, pi = d.interno;
  const hora = pi ? pi.hora : o.hora_presentacion;
  const seg = { marcas: d.marcas || [], fotos: [], puedeMarcar: false };
  const ultima = [...(d.marcas || [])].sort((a, b) => new Date(b.at) - new Date(a.at))[0];
  return marco(<>
    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h1 className="text-[20px] font-bold text-stone-900">{o.numero}</h1>
        <span className={`text-[12px] font-medium rounded px-1.5 py-0.5 ${p.salida_at ? "bg-indigo-100 text-indigo-800" : "bg-emerald-100 text-emerald-800"}`}>{p.salida_at ? "En viaje" : "Programado"}</span>
      </div>
      <div className="text-[15px]"><span className="text-stone-500">Carga:</span> <b>{o.fecha_carga ? fmtFecha(o.fecha_carga) : "a definir"}</b>{hora ? <> · {String(hora).slice(0, 5)} hs</> : null}</div>
      <div className="text-[13.5px] text-stone-600">{[d.transporte, o.chofer?.nombre, [o.chasis, o.acoplado].filter(Boolean).join(" / "), p.tipo_equipo || o.tipo_unidad].filter(Boolean).join(" · ")}</div>
      {p.salida_at && <div className="text-[13px] text-indigo-800">En viaje desde {fh(p.salida_at)}</div>}
      {ultima && <div className="text-[13px] text-stone-600">Último movimiento: {fh(ultima.at)}</div>}
    </section>

    <section className="rounded-lg bg-white border border-stone-200 p-3">
      <div className="text-[14px] font-medium text-stone-800 mb-2 px-1">Recorrido</div>
      {pi ? <RecorridoInterno pi={{ ...pi, transporte: d.transporte }} seguimiento={seg} publico /> : <PedidoUnidad orden={o} lineas={d.lineas} plantas={d.plantas || []} soloLectura seguimiento={seg} publico />}
    </section>
    <p className="text-center text-[11.5px] text-stone-400 pb-4">
      Solo para ver: se actualiza solo{visto ? ` (última vez ${visto.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })})` : ""}. <button type="button" onClick={cargar} className="underline">Actualizar ahora</button>
    </p>
  </>);
}
