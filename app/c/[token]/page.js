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
import RecorridoViaje from "@/components/RecorridoViaje";
import { observarTablas } from "@/lib/tablaMovil";
import { ubicacion, horaCorta } from "@/lib/seguimiento";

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
    const confs = d.tipo === "viaje" ? (d.miembros || []).flatMap((m) => m.conformes || []) : d.conformes || [];
    if (paso === "entrega" && !confs.length && !(await confirmar("Todavía no subiste la foto del remito firmado. ¿Marcar entregado igual?", { aceptar: "Marcar entregado", cancelar: "Subir la foto" }))) return;
    if (paso === "entrega" && confs.length && !(await confirmar("¿Confirmás que entregaste? Después solo vas a poder subir fotos (hasta 7 días).", { aceptar: "Sí, entregué" }))) return;
    setGuardando(true);
    const { error: e } = d.tipo === "viaje" && paso === "entrega" ? await supabase.rpc("chofer_entregar_viaje", { p_token: token }) : await supabase.rpc("chofer_marcar", { p_token: token, p_paso: paso });
    setGuardando(false);
    if (e) return setAviso({ e: true, t: e.message });
    setAviso({ t: paso === "salida" ? "Listo: quedó marcado que saliste." : "¡Gracias! Quedó marcado como entregado." });
    cargar();
  };
  // Parada a la que va la próxima foto (y si después hay que marcarla como descargada)
  const fotoPara = useRef(null);
  const marcarParada = async (paso, evento, ndesc) => {
    if (evento === "fin" && paso.tipo === "descarga" && !(d.conformes || []).some((c) => c.parada === paso.clave)) {
      if (await confirmar(`Antes de marcar, sacale una foto al remito firmado de ${paso.nombre}.`, { aceptar: "📷 Sacar foto", cancelar: "Marcar sin foto" })) {
        fotoPara.current = { paso, ndesc };
        camara.current?.click();
        return;
      }
    }
    await enviarMarca(paso, evento, ndesc);
  };
  const enviarMarca = async (paso, evento, ndesc) => {
    const u = evento === "deshacer" ? null : await ubicacion();
    const { data, error: e } = await supabase.rpc("chofer_marcar_parada", { p_token: token, p_parada: paso.clave, p_nombre: paso.nombre, p_tipo: paso.tipo, p_evento: evento, p_descargas: ndesc, p_lat: u?.lat ?? null, p_lng: u?.lng ?? null, p_precision: u?.precision ?? null });
    if (e) return setAviso({ e: true, t: e.message });
    setAviso(data?.finalizado ? { t: "¡Listo! Terminaste todas las descargas: el viaje quedó entregado. Gracias." } : evento === "deshacer" ? { t: "Marca borrada." } : { t: `Marcado ${horaCorta(new Date())}.` });
    cargar();
  };
  const subir = async (files) => {
    const destino = fotoPara.current;
    fotoPara.current = null;
    if (!files?.length) return;
    setSubiendo(true); setAviso(null);
    let ok = 0;
    for (const f of files) {
      const cg = destino?.grupo ? destino.grupo.comps.find((c) => !c.entregado) || destino.grupo.comps[0] : null;
      const pid = cg ? cg.pedido_id : d.tipo === "viaje" ? (d.miembros.find((m) => !m.pedido?.entrega_at) || d.miembros[0]).pedido.id : d.pedido.id;
      const r = await subirConforme({ tipo: "chofer", token, pedido_id: pid, viaje: d.tipo === "viaje", ...(cg ? { parada: cg.clave, parada_nombre: cg.nombre } : destino?.paso ? { parada: destino.paso.clave, parada_nombre: destino.paso.nombre } : {}) }, f);
      if (r.error) { setAviso({ e: true, t: r.error }); break; }
      ok++;
    }
    setSubiendo(false);
    if (camara.current) camara.current.value = "";
    if (archivo.current) archivo.current.value = "";
    if (!ok) return;
    setAviso({ t: ok === 1 ? "Foto subida. ¡Gracias!" : `${ok} archivos subidos. ¡Gracias!` });
    if (destino?.grupo && destino.marcar) await enviarGrupo(destino.grupo, "fin");
    else if (destino?.ndesc != null) await enviarMarca(destino.paso, "fin", destino.ndesc);
    else cargar();
  };
  const fotoDe = (paso) => { fotoPara.current = { paso, ndesc: null }; camara.current?.click(); };

  // ── Viaje compartido: una parada puede ser de varios pedidos ──
  const itemsDe = (g) => g.comps.filter((c) => !c.entregado).map((c) => ({ pedido: c.pedido_id, parada: c.clave, nombre: c.nombre, tipo: c.tipo, descargas: c.ndesc }));
  const marcarGrupo = async (g, evento) => {
    const hayFoto = (d.miembros || []).some((m) => (m.conformes || []).some((f) => g.comps.some((c) => c.pedido_id === m.pedido?.id && c.clave === f.parada)));
    if (evento === "fin" && g.tipo === "descarga" && !hayFoto) {
      if (await confirmar(`Antes de marcar, sacale una foto al remito firmado de ${g.comps[0].nombre}.`, { aceptar: "📷 Sacar foto", cancelar: "Marcar sin foto" })) {
        fotoPara.current = { grupo: g, marcar: true };
        camara.current?.click();
        return;
      }
    }
    await enviarGrupo(g, evento);
  };
  const enviarGrupo = async (g, evento) => {
    const u = evento === "deshacer" ? null : await ubicacion();
    const { data, error: e } = await supabase.rpc("chofer_marcar_viaje", { p_token: token, p_items: itemsDe(g), p_evento: evento, p_lat: u?.lat ?? null, p_lng: u?.lng ?? null, p_precision: u?.precision ?? null });
    if (e) return setAviso({ e: true, t: e.message });
    setAviso(data?.todo ? { t: "¡Listo! Terminaste todas las descargas: el viaje quedó entregado. Gracias." } : data?.finalizados ? { t: "Pedido entregado. Seguí con las otras paradas." } : evento === "deshacer" ? { t: "Marca borrada." } : { t: `Marcado ${horaCorta(new Date())}.` });
    cargar();
  };
  const fotoGrupo = (g) => { fotoPara.current = { grupo: g, marcar: false }; camara.current?.click(); };

  const marco = (hijos) => (
    <div className="min-h-screen bg-stone-100">
      <header className="bg-[#0d1a14] border-b-4 border-emerald-600 px-4 py-3 flex items-center justify-between">
        <img src="/logo-blanco.png" alt="Stine" className="h-8 w-auto" />
        <a href="/ayuda/chofer" className="text-emerald-100 text-[13px] border border-emerald-400/60 rounded-full px-3 py-1">¿Cómo se usa?</a>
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

  const archivos = (
    <>
      <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => subir([...e.target.files])} />
      <input ref={archivo} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subir([...e.target.files])} />
      {subiendo && <div className="text-[13.5px] text-stone-600">Subiendo foto…</div>}
      {aviso && <div className={`text-[13.5px] font-medium ${aviso.e ? "text-red-700" : "text-emerald-700"}`}>{aviso.t}</div>}
    </>
  );
  if (d.tipo === "viaje") {
    const ms = d.miembros || [];
    const o1 = (ms.find((m) => !m.pedido?.entrega_at) || ms[0])?.orden || {};
    const salida = ms.map((m) => m.pedido?.salida_at).filter(Boolean).sort()[0];
    const fechas = [...new Set(ms.map((m) => m.orden?.fecha_carga).filter(Boolean))].sort();
    const horas = ms.map((m) => (m.interno ? m.interno.hora : m.orden?.hora_presentacion)).filter(Boolean).map((h) => String(h).slice(0, 5)).sort();
    const sueltos = ms.flatMap((m) => (m.conformes || []).filter((c) => !c.parada));
    return marco(<>
      <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h1 className="text-[18px] font-bold text-stone-900">{ms.map((m) => m.orden?.numero).join(" + ")}</h1>
          <span className={`text-[12px] font-medium rounded px-1.5 py-0.5 ${d.entregado ? "bg-stone-200 text-stone-700" : salida ? "bg-indigo-100 text-indigo-800" : "bg-emerald-100 text-emerald-800"}`}>{d.entregado ? "Entregado" : salida ? "En viaje" : "Programado"}</span>
        </div>
        <div className="text-[13px] text-indigo-800">🔗 Viaje compartido: {ms.length} pedidos en el mismo camión.</div>
        <div className="text-[15px]"><span className="text-stone-500">Carga:</span> <b>{fechas.length ? fechas.map((f) => fmtFecha(f)).join(" / ") : "a definir"}</b>{horas.length ? <> · presentarse <b>{horas[0]} hs</b></> : null}</div>
        <div className="text-[13.5px] text-stone-600">{[d.transporte, o1.chofer?.nombre, [o1.chasis, o1.acoplado].filter(Boolean).join(" / "), ms[0]?.pedido?.tipo_equipo || o1.tipo_unidad].filter(Boolean).join(" · ")}</div>
        {ms.filter((m) => m.orden?.observaciones_deposito).map((m) => <div key={m.mid} className="text-[13.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1"><b>{m.orden.numero}:</b> {m.orden.observaciones_deposito}</div>)}
      </section>
      <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-2">
        <div className="text-[14px] font-medium text-stone-800">Cómo usarlo</div>
        <div className="text-[13px] text-stone-600">Seguí las paradas en este orden. En cada una marcá <b>Llegué</b> al llegar y <b>Ya cargué</b> / <b>Descargué</b> al terminar. En cada descarga sacale una foto al remito firmado. Cada pedido queda entregado cuando terminás sus descargas.</div>
        {d.entregado ? <div className="text-[13px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">✓ Viaje entregado ({fh(d.entrega_at)}). Si te faltó la foto de algún remito firmado, la podés subir hasta 7 días después.</div>
          : salida && <div className="text-[13px] text-indigo-800">En viaje desde {fh(salida)}</div>}
        {archivos}
      </section>
      <section className="rounded-lg bg-white border border-stone-200 p-3">
        <div className="text-[14px] font-medium text-stone-800 mb-2 px-1">Recorrido, en este orden</div>
        <RecorridoViaje data={d} modo="chofer" onMarcar={marcarGrupo} onFoto={fotoGrupo} />
      </section>
      <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-2 text-[13px]">
        <div className="text-stone-600">¿Otro papel del viaje (remito sin parada, ticket de balanza)? {sueltos.length > 0 && <span className="text-emerald-800">✓ {sueltos.length} subido(s)</span>}</div>
        <button type="button" disabled={subiendo} onClick={() => { fotoPara.current = null; archivo.current?.click(); }} className="px-3 py-2 rounded-md border border-stone-300 bg-white disabled:opacity-60">Adjuntar foto o PDF</button>
        {!d.entregado && <div className="pt-2 border-t border-stone-100"><button type="button" disabled={guardando} onClick={() => marcar("entrega")} className="text-[12.5px] text-stone-500 underline">No puedo marcar las paradas: marcar todo el viaje como entregado</button></div>}
      </section>
      <p className="text-center text-[11.5px] text-stone-400 pb-4">Link personal del viaje: no lo compartas. Después de entregar, sirve 7 días más solo para subir fotos.</p>
    </>);
  }

  const o = d.orden, p = d.pedido, pi = d.interno;
  const hora = pi ? pi.hora : o.hora_presentacion;
  const conf = d.conformes || [];
  const seg = { marcas: d.marcas || [], fotos: conf.filter((c) => c.parada), puedeMarcar: !d.entregado, soloFotos: !!d.entregado, onMarcar: marcarParada, onFoto: fotoDe };
  return marco(<>
    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h1 className="text-[20px] font-bold text-stone-900">{o.numero}</h1>
        <span className={`text-[12px] font-medium rounded px-1.5 py-0.5 ${d.entregado ? "bg-stone-200 text-stone-700" : p.salida_at ? "bg-indigo-100 text-indigo-800" : "bg-emerald-100 text-emerald-800"}`}>{d.entregado ? "Entregado" : p.salida_at ? "En viaje" : "Programado"}</span>
      </div>
      <div className="text-[15px]"><span className="text-stone-500">Carga:</span> <b>{o.fecha_carga ? fmtFecha(o.fecha_carga) : "a definir"}</b>{hora ? <> · presentarse <b>{String(hora).slice(0, 5)} hs</b></> : null}</div>
      <div className="text-[13.5px] text-stone-600">{[d.transporte, o.chofer?.nombre, [o.chasis, o.acoplado].filter(Boolean).join(" / "), p.tipo_equipo || o.tipo_unidad].filter(Boolean).join(" · ")}</div>
      {o.observaciones_deposito && <div className="text-[13.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{o.observaciones_deposito}</div>}
    </section>

    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-2">
      <div className="text-[14px] font-medium text-stone-800">Cómo usarlo</div>
      <div className="text-[13px] text-stone-600">En cada parada del recorrido marcá <b>Llegué</b> al llegar y <b>Ya cargué</b> / <b>Descargué</b> al terminar. En cada descarga sacale una foto al remito firmado. Al marcar la última descarga el viaje queda entregado.</div>
      {d.entregado ? <div className="text-[13px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">✓ Viaje entregado ({fh(d.entrega_at)}). Si te faltó la foto de algún remito firmado, la podés subir hasta 7 días después.</div>
        : p.salida_at && <div className="text-[13px] text-indigo-800">En viaje desde {fh(p.salida_at)}</div>}
      <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => subir([...e.target.files])} />
      <input ref={archivo} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subir([...e.target.files])} />
      {subiendo && <div className="text-[13.5px] text-stone-600">Subiendo foto…</div>}
      {aviso && <div className={`text-[13.5px] font-medium ${aviso.e ? "text-red-700" : "text-emerald-700"}`}>{aviso.t}</div>}
    </section>

    <section className="rounded-lg bg-white border border-stone-200 p-3">
      <div className="text-[14px] font-medium text-stone-800 mb-2 px-1">Recorrido, ubicaciones y mercadería</div>
      {pi ? <RecorridoInterno pi={{ ...pi, transporte: d.transporte }} seguimiento={seg} /> : <PedidoUnidad orden={o} lineas={d.lineas} plantas={d.plantas || []} soloLectura seguimiento={seg} />}
    </section>
    <section className="rounded-lg bg-white border border-stone-200 p-4 space-y-2 text-[13px]">
      <div className="text-stone-600">¿Otro papel del viaje (remito sin parada, ticket de balanza)? {conf.filter((c) => !c.parada).length > 0 && <span className="text-emerald-800">✓ {conf.filter((c) => !c.parada).length} subido(s)</span>}</div>
      <button type="button" disabled={subiendo} onClick={() => { fotoPara.current = null; archivo.current?.click(); }} className="px-3 py-2 rounded-md border border-stone-300 bg-white disabled:opacity-60">Adjuntar foto o PDF</button>
      {!d.entregado && <div className="pt-2 border-t border-stone-100"><button type="button" disabled={guardando} onClick={() => marcar("entrega")} className="text-[12.5px] text-stone-500 underline">No puedo marcar las paradas: marcar todo el viaje como entregado</button></div>}
    </section>
    <p className="text-center text-[11.5px] text-stone-400 pb-4">Link personal del viaje: no lo compartas. Después de entregar, sirve 7 días más solo para subir fotos.</p>
  </>);
}
