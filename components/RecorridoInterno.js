"use client";
// Recorrido de un pedido interno: carga → paradas → descarga, con km por tramo, link (corto) de Maps, PDF y texto.
import PedidoExtra from "@/components/PedidoExtra";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { coordsDe, kmTramos, linkRecorrido, urlMaps } from "@/lib/rutas";
import MarcaParada from "@/components/MarcaParada";
import { urlBase, fmtFecha, fmtNum } from "@/lib/util";
import { puntosDe, nombrePunto, lugarTexto, cargaTexto, horaTexto, textoInterno, descargarInternoPdf, tipoLugarLabel, detalleParada } from "@/lib/pedidosInternos";

export default function RecorridoInterno({ pi, onCerrar, seguimiento = null, guardarKm = false, publico = false, extra = false }) {
  const pts = puntosDe(pi);
  const firma = pts.map((p) => p.gps || "").join("|");
  const [km, setKm] = useState({ tramo: [], total: null, estimado: false, faltan: 0, cargando: true });
  const [link, setLink] = useState("");
  const [corto, setCorto] = useState("");
  const [msg, setMsg] = useState("");
  const [coords, setCoords] = useState([]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const cs = await Promise.all(pts.map((p) => (p.gps ? coordsDe(p.gps).catch(() => null) : null)));
      if (vivo) setCoords(cs);
      if (pi.traspaso) { if (vivo) { setKm({ tramo: [], total: 0, estimado: false, faltan: 0, cargando: false }); setLink(""); } return; }
      const ok = []; const ref = [];
      cs.forEach((c, i) => { if (c) { ok.push(c); ref.push(i); } });
      const faltan = pts.length - ok.length;
      if (ok.length < 2) { if (vivo) { setKm({ tramo: [], total: null, estimado: false, faltan, cargando: false }); setLink(""); } return; }
      const r = await kmTramos(ok);
      if (!vivo) return;
      const tramo = pts.map(() => null);
      ref.forEach((i, k) => { if (k > 0) tramo[i] = r.tramos[k - 1]; });
      setKm({ tramo, total: r.tramos.reduce((a, b) => a + b, 0), estimado: r.estimado, tierra: r.tierra, osrm: r.fuente === "osrm", faltan, cargando: false });
      const tot = r.tramos.reduce((a, b) => a + b, 0);
      if (guardarKm && pi.id && pi.km == null && !faltan && !r.estimado && tot > 0) supabase.rpc("fijar_km_auto", { p_k: "i", p_id: pi.id, p_km: tot }).then(() => {}, () => {});
      setLink(linkRecorrido(ok));
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);
  useEffect(() => {
    setCorto("");
    if (!link || publico) return;
    let vivo = true;
    supabase.rpc("crear_link_corto", { p_url: link }).then(({ data, error }) => { if (vivo && !error && data) setCorto(`${urlBase()}/r/${data}`); });
    return () => { vivo = false; };
  }, [link]);
  const linkFinal = corto || link;

  const copiar = async () => {
    try { await navigator.clipboard.writeText(textoInterno(pi, km, linkFinal)); setMsg("Texto copiado."); } catch { setMsg("No se pudo copiar."); }
  };

  // Link de seguimiento (público): solo el orden de las paradas, el lugar y el estado. Sin contactos, ubicaciones ni carga.
  if (publico) return (
    <div className="space-y-2">
      {pts.map((p, i) => {
        const az = p.paso === "CARGA", ve = p.paso === "DESCARGA";
        const pasoSeg = { clave: `i:${i}`, tipo: az ? "carga" : "descarga", nombre: nombrePunto(p), coords: coords[i] || null };
        return (
          <div key={i} className={`rounded-md border p-3 text-[13px] ${az ? "border-sky-300 bg-sky-50" : ve ? "border-emerald-200 bg-white" : "border-stone-200 bg-white"}`}>
            <div className="flex items-start gap-2">
              <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${az ? "bg-sky-700" : ve ? "bg-emerald-700" : "bg-stone-500"}`}>{i + 1}</span>
              <div className="flex-1 space-y-0.5">
                <div className="font-semibold"><span className={az ? "text-sky-800" : ve ? "text-emerald-800" : "text-stone-600"}>{p.paso}</span> · {[nombrePunto(p), lugarTexto(p)].filter(Boolean).join(" · ")}</div>
                {seguimiento && <MarcaParada paso={pasoSeg} seg={seguimiento} />}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-2">
        <div className="font-semibold text-stone-800">Recorrido · {pi.numero}</div>
        {onCerrar && <button onClick={onCerrar} className="ml-auto text-[12.5px] text-stone-500 underline">Cerrar</button>}
      </div>
      <div className="rounded-md border border-stone-200 bg-white p-3 text-[13px] space-y-1">
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <span>Fecha de carga: <b>{fmtFecha(pi.fecha_carga)}{horaTexto(pi)}</b></span>
          <span>Unidad: <b>{pi.tipo_unidad || "—"}</b></span>
          <span>Carga: <b>{cargaTexto(pi) || "—"}</b></span>
          <span>Kms: <b>{km.cargando ? "calculando…" : km.total != null ? `${fmtNum(Math.round(km.total))} km${km.estimado ? " (estimado)" : ""}` : "—"}</b></span>
        </div>
        {pi.traspaso && <div className="text-[12.5px] text-stone-700"><b>Traspaso de stock</b>: carga y descarga en el mismo lugar.</div>}
        {linkFinal && <a href={linkFinal} target="_blank" rel="noreferrer" className="text-sky-700 underline break-all">Ver recorrido en Google Maps · {linkFinal.replace(/^https?:\/\//, "")}</a>}
        {km.faltan > 0 && !km.cargando && <div className="text-[12px] text-amber-700">{km.faltan} punto(s) sin ubicación de Maps: no entran en el cálculo.</div>}
        {km.estimado && <div className="text-[12px] text-amber-700">No respondió el servicio de rutas: es una estimación en línea recta + 30%.</div>}
        {km.tierra && <div className="text-[12px] text-amber-700">Algún tramo no tiene salida por ruta: incluye camino de tierra.</div>}
        {km.osrm && <div className="text-[12px] text-amber-700">Calculado con el servicio de respaldo: puede incluir caminos de tierra.</div>}
        {pi.comentarios && <div className="text-[12.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{pi.comentarios}</div>}
      </div>
      {extra && !publico && pi.id && <PedidoExtra piId={pi.id} />}
      <div className="space-y-2">
        {pts.map((p, i) => {
          const az = p.paso === "CARGA", ve = p.paso === "DESCARGA";
          const pasoSeg = { clave: `i:${i}`, tipo: az ? "carga" : "descarga", nombre: nombrePunto(p), coords: coords[i] || null };
          return (
            <div key={i} className={`rounded-md border p-3 text-[13px] ${az ? "border-sky-300 bg-sky-50" : ve ? "border-emerald-200 bg-white" : "border-stone-200 bg-white"}`}>
              <div className="flex items-start gap-2">
                <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${az ? "bg-sky-700" : ve ? "bg-emerald-700" : "bg-stone-500"}`}>{i + 1}</span>
                <div className="flex-1 space-y-0.5">
                  <div className="font-semibold"><span className={az ? "text-sky-800" : ve ? "text-emerald-800" : "text-stone-600"}>{p.paso}</span> · {nombrePunto(p)} <span className="font-normal text-[11.5px] text-stone-400">{tipoLugarLabel(p.tipo)}</span>{detalleParada(p) && <span className="font-normal text-stone-700"> · {detalleParada(p)}</span>}</div>
                  {(p.domicilio || p.localidad) && <div className="text-stone-600">{[p.domicilio, lugarTexto(p)].filter(Boolean).join(" - ")}</div>}
                  {(p.contacto || p.telefono || p.horario) && <div className="text-stone-600">{[p.contacto && `Contacto: ${p.contacto}`, p.telefono, p.horario && `Horario: ${p.horario}`].filter(Boolean).join(" · ")}</div>}
                  {p.gps ? <a href={urlMaps(p.gps)} target="_blank" rel="noreferrer" className="text-[12px] text-sky-700 underline">Ubicación en Maps</a> : <div className="text-[12px] text-red-700">sin ubicación</div>}
                  {seguimiento && <MarcaParada paso={pasoSeg} seg={{ ...seguimiento, onMarcar: (ps, ev) => seguimiento.onMarcar(ps, ev, pts.filter((q) => q.paso !== "CARGA").length) }} />}
                </div>
                {km.tramo[i] != null && <span className="text-[11.5px] rounded-full bg-emerald-50 text-emerald-800 px-2 py-0.5">{fmtNum(Math.round(km.tramo[i]))} km</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => descargarInternoPdf(pi, km, linkFinal)} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px]">Descargar PDF</button>
        <button onClick={copiar} className="px-3 py-1.5 rounded-md border border-stone-300 bg-white text-[13px]">Copiar texto (WhatsApp / mail)</button>
        {msg && <span className="text-[12.5px] text-emerald-700 self-center">{msg}</span>}
      </div>
    </div>
  );
}
