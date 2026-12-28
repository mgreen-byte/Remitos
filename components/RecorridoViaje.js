"use client";
// Recorrido de un viaje compartido (varios pedidos en el mismo camión), mezclado en orden de ruta.
// modo: "logistica" (ordenar ↑↓ y guardar), "chofer" (marcar paradas y fotos), "publico" (link de seguimiento: solo lugar y estado).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { coordsDe, kmTramos, linkRecorrido, urlMaps } from "@/lib/rutas";
import { fmtNum, friendlyError } from "@/lib/util";
import { detalleParada, cargaTexto } from "@/lib/pedidosInternos";
import { armarViaje, ordenFinal, faltasViaje, segDeGrupo, colorViaje } from "@/lib/viaje";
import MarcaParada from "@/components/MarcaParada";

const fmt = (n) => fmtNum(Math.round(Number(n) || 0));

export default function RecorridoViaje({ data, modo = "chofer", onMarcar, onFoto, onGuardado }) {
  const miembros = data.miembros || [];
  const viaje = useMemo(() => armarViaje(miembros), [miembros]);
  const editable = modo === "logistica";
  const publico = modo === "publico";

  // Coordenadas de cada parada
  const firmaGps = viaje.grupos.map((g) => g.comps[0].gps).join("|");
  const [coords, setCoords] = useState(null);
  useEffect(() => {
    let vivo = true;
    (async () => {
      const out = {};
      for (const g of viaje.grupos) { const gps = g.comps.find((c) => c.gps)?.gps; out[g.id] = gps ? await coordsDe(gps).catch(() => null) : null; }
      if (vivo) setCoords(out);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmaGps]);

  const guardado = data.viaje?.paradas_orden;
  const [manual, setManual] = useState(null); // orden elegido a mano y todavía no guardado
  const base = useMemo(() => ordenFinal(viaje, guardado, coords || {}), [viaje, guardado, coords]);
  const orden = manual || base.orden;
  const grupoDe = (id) => viaje.grupos.find((g) => g.id === id);
  const faltas = faltasViaje(viaje, orden);
  const mover = (i, d) => { const o = [...orden]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; setManual(o); };

  // Km por tramo y total
  const [km, setKm] = useState({ tramo: [], total: null, cargando: true });
  const [link, setLink] = useState("");
  const firma = orden.join(",") + "|" + (coords ? orden.map((id) => (coords[id] ? `${coords[id].lat.toFixed(4)},${coords[id].lng.toFixed(4)}` : "x")).join(";") : "");
  useEffect(() => {
    if (!coords) return;
    let vivo = true;
    (async () => {
      const pts = []; const ref = [];
      orden.forEach((id, i) => { if (coords[id]) { pts.push(coords[id]); ref.push(i); } });
      const faltan = orden.length - pts.length;
      if (pts.length < 2) { if (vivo) setKm({ tramo: [], total: null, faltan, cargando: false }); return; }
      const r = await kmTramos(pts);
      if (!vivo) return;
      const tramo = orden.map(() => null);
      ref.forEach((i, k) => { if (k > 0) tramo[i] = r.tramos[k - 1]; });
      const total = r.tramos.reduce((a, b) => a + b, 0);
      setKm({ tramo, total, estimado: r.estimado, tierra: r.tierra, faltan, cargando: false });
      setLink(linkRecorrido(pts));
      // Km del viaje para la tarifa: se guardan solos si todavía no hay (solo Logística / Admin)
      if (editable && !manual && data.viaje?.km == null && !faltan && !r.estimado && total > 0) supabase.rpc("fijar_recorrido_viaje", { p_viaje: data.viaje.id, p_orden: null, p_km: total, p_auto: true }).then(() => {}, () => {});
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);

  const [msg, setMsg] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const guardar = async (auto) => {
    setGuardando(true); setMsg(null);
    const { error } = await supabase.rpc("fijar_recorrido_viaje", { p_viaje: data.viaje.id, p_orden: auto ? null : orden, p_km: km.faltan || km.estimado ? null : km.total, p_auto: false });
    setGuardando(false);
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setManual(null);
    setMsg({ t: "Recorrido guardado. Si el transporte ya estaba avisado, quedó para reavisar." });
    onGuardado?.();
  };

  const pasoDe = (g) => ({ clave: g.id, tipo: g.tipo, nombre: g.comps[0].nombre, coords: coords?.[g.id] || null });
  const segDe = (g) => {
    if (!onMarcar && !publico && modo !== "logistica") return null;
    const s = segDeGrupo(g, miembros);
    return { marcas: s.marcas, fotos: s.fotos, puedeMarcar: modo === "chofer" && g.comps.some((c) => !c.entregado), soloFotos: modo === "chofer", onMarcar: (p, ev) => onMarcar?.(g, ev), onFoto: onFoto ? () => onFoto(g) : null };
  };
  const pendientes = data.sin_pedido > 0;

  return (
    <div className="space-y-2">
      {!publico && (
        <div className="rounded-md border border-stone-200 bg-white p-3 text-[13px] space-y-1">
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <span>Pedidos: <b>{miembros.map((m) => (m.orden?.numero || m.interno?.numero) + (m.pedido?.entrega_at ? " ✓" : "")).join(" + ")}</b></span>
            <span>Kms del viaje: <b>{km.cargando ? "calculando…" : km.total != null ? `${fmt(km.total)} km${km.estimado ? " (estimado)" : ""}` : "—"}</b></span>
          </div>
          {link && <a href={link} target="_blank" rel="noreferrer" className="text-sky-700 underline">Ver todo el recorrido en Google Maps</a>}
          {km.faltan > 0 && !km.cargando && <div className="text-[12px] text-amber-700">{km.faltan} parada(s) sin ubicación de Maps: no entran en los km.</div>}
          {km.tierra && <div className="text-[12px] text-amber-700">Algún tramo no tiene salida por ruta: incluye camino de tierra.</div>}
          {pendientes && <div className="text-[12px] text-amber-700">{data.sin_pedido} pedido(s) del viaje todavía sin transporte asignado: no aparecen en el recorrido.</div>}
          {editable && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[12px] text-stone-500">{manual ? "Orden cambiado, sin guardar" : base.manual ? `Orden elegido a mano${data.viaje?.orden_por_nombre ? ` por ${data.viaje.orden_por_nombre}` : ""}` : "Orden automático (cada pedido en su orden, la parada más cercana primero)"}</span>
              {manual && <button disabled={guardando} onClick={() => guardar(false)} className="px-2.5 py-1 rounded-md bg-emerald-700 text-white text-[12.5px] disabled:opacity-60">Guardar orden</button>}
              {manual && <button onClick={() => setManual(null)} className="text-[12px] text-stone-500 underline">Descartar</button>}
              {!manual && base.manual && <button disabled={guardando} onClick={() => guardar(true)} className="text-[12px] text-sky-700 underline">Volver al automático</button>}
            </div>
          )}
          {msg && <div className={`text-[12.5px] ${msg.e ? "text-red-700" : "text-emerald-700"}`}>{msg.t}</div>}
        </div>
      )}
      {orden.map((id, i) => {
        const g = grupoDe(id); if (!g) return null;
        const c0 = g.comps[0];
        const carga = g.tipo === "carga";
        const seg = segDe(g);
        const listo = g.comps.every((c) => c.entregado);
        return (
          <div key={id} className={`rounded-md border p-3 text-[13px] ${faltas[id] ? "border-red-300 bg-white" : carga ? "border-sky-300 bg-sky-50" : "border-emerald-200 bg-white"} ${listo ? "opacity-70" : ""}`}>
            <div className="flex items-start gap-2">
              <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${carga ? "bg-sky-700" : "bg-emerald-700"}`}>{i + 1}</span>
              <div className="flex-1 space-y-0.5 min-w-0">
                <div className="font-semibold"><span className={carga ? "text-sky-800" : "text-emerald-800"}>{carga ? "CARGA" : "DESCARGA"}</span> · {publico ? c0.localidad || c0.nombre : c0.nombre}</div>
                {!publico && c0.domicilio && <div className="text-stone-600">{c0.domicilio}</div>}
                {!publico && (c0.contacto || c0.horario) && <div className="text-stone-600">{[c0.contacto && `Contacto: ${c0.contacto}`, c0.horario && `Horario: ${c0.horario}`].filter(Boolean).join(" · ")}</div>}
                {!publico && (c0.gps ? <a href={urlMaps(c0.gps)} target="_blank" rel="noreferrer" className="text-[12px] text-sky-700 underline">Ubicación en Maps</a> : <div className="text-[12px] text-red-700">sin ubicación</div>)}
                <div className="space-y-1 pt-1">
                  {g.comps.map((c) => (
                    <div key={c.mi + c.clave} className="rounded border border-stone-200 bg-white/80 px-2 py-1">
                      <div className="text-[12.5px]"><b className={`inline-block rounded px-1.5 py-px mr-0.5 ${colorViaje(c.mi).cls}`}>{c.numero}</b>{c.entregado ? <span className="text-emerald-700"> · ✓ entregado</span> : null}{!publico && <span className="text-stone-700"> · {detalleComp(c)}</span>}</div>
                      {!publico && c.descarga && <TablaDescarga pa={c.descarga} />}
                    </div>
                  ))}
                </div>
                {faltas[id] && <div className="text-[12px] text-red-700 font-medium">{faltas[id].join(" · ")}</div>}
                {seg && <MarcaParada paso={pasoDe(g)} seg={seg} />}
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                {km.tramo[i] != null && <span className="text-[11.5px] rounded-full bg-emerald-50 text-emerald-800 px-2 py-0.5">{fmt(km.tramo[i])} km</span>}
                {editable && orden.length > 2 && (
                  <span className="flex gap-1">
                    <button disabled={i === 0} onClick={() => mover(i, -1)} title="Antes" className="px-1.5 rounded border border-stone-300 bg-white disabled:opacity-30">↑</button>
                    <button disabled={i === orden.length - 1} onClick={() => mover(i, 1)} title="Después" className="px-1.5 rounded border border-stone-300 bg-white disabled:opacity-30">↓</button>
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function detalleComp(c) {
  if (c.carga) return `se carga ${fmt(c.carga.unidades)} u. · ${fmt(c.carga.kg)} kg${c.carga.para?.length ? ` · para ${c.carga.para.join(", ")}` : ""}`;
  if (c.extra) return c.extra.detalle ? `${c.tipo === "carga" ? "se carga" : "se descarga"}: ${c.extra.detalle}` : "parada extra";
  if (c.interno) {
    const p = c.interno.punto;
    const d = detalleParada(p);
    if (d) return d;
    return c.interno.esCargaPrincipal ? cargaTexto(c.interno.pi) || "carga" : c.tipo === "carga" ? "carga" : "descarga";
  }
  if (c.descarga) return `se descarga ${fmt(c.descarga.unidades)} u. · ${fmt(c.descarga.kg)} kg`;
  return "";
}

function TablaDescarga({ pa }) {
  const varios = pa.clientes.length > 1;
  const filas = pa.clientes.flatMap((cl) => cl.items.map((it) => ({ cliente: cl.cliente, ...it })));
  if (!filas.length) return null;
  return (
    <div className="mt-1 space-y-0.5 text-[12px]">
      {filas.map((f, i) => (
        <div key={i} className="border-t border-stone-100 pt-0.5 flex flex-wrap gap-x-2">
          {varios && <b>{f.cliente}</b>}
          <span>{f.producto}{f.lote ? <span className="text-stone-500"> · {f.lote}</span> : ""}</span>
          <span className="ml-auto whitespace-nowrap">{fmt(f.cantidad)} u.{f.kg ? ` · ${fmt(f.kg)} kg` : ""}</span>
        </div>
      ))}
    </div>
  );
}

// Panel para Logística / Admin: trae el viaje y permite ordenar el recorrido
export function PanelViaje({ viajeId }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const cargar = async () => {
    const { data, error } = await supabase.rpc("viaje_recorrido", { p_viaje: viajeId });
    if (error) return setErr(/viaje_recorrido/.test(error.message || "") ? "Falta correr migration_111.sql en Supabase." : friendlyError(error));
    setErr(""); setD(data);
  };
  useEffect(() => { cargar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [viajeId]);
  if (err) return <div className="text-[12.5px] text-red-700">{err}</div>;
  if (!d) return <div className="text-[12.5px] text-stone-500">Cargando el recorrido del viaje…</div>;
  if (!(d.miembros || []).length) return <div className="text-[12.5px] text-amber-700">Asigná el transporte para armar el recorrido del viaje.</div>;
  return <RecorridoViaje data={d} modo="logistica" onGuardado={cargar} />;
}
