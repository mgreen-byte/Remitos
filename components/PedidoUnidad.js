"use client";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, urlBase } from "@/lib/util";
import { coordsDe, kmTramos, linkRecorrido, urlMaps } from "@/lib/rutas";
import { lineasConDestino } from "@/lib/pedidosPortal";
import { armarPedido, textoPedido, descargarPedidoPdf, domPlanta, ordenarRecorrido, faltaCargar, resumenCarga } from "@/lib/pedidoUnidad";
import MarcaParada from "@/components/MarcaParada";

const EMPRESA_NOMBRE = { ms: "MS Technologies", stine: "Stine Seed" };
const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });

// Pedido de unidad al transporte (solo administrador): depósitos de carga (uno o varios),
// paradas de descarga (clientes agrupados por ubicación), km de todo el recorrido.
export default function PedidoUnidad({ orden, lineas: lineasIn, plantas, productos = [], onCerrar, soloLectura = false, seguimiento = null, publico = false }) {
  // Traslados: la descarga es la planta de destino (se lee con las demás plantas)
  const [destT, setDestT] = useState(null);
  useEffect(() => {
    if (orden.modalidad !== "traslado" || !orden.planta_destino_id) return;
    supabase.from("plantas").select("*").eq("id", orden.planta_destino_id).maybeSingle().then(({ data }) => data && setDestT(data));
  }, [orden.modalidad, orden.planta_destino_id]);
  const lineas = useMemo(() => lineasConDestino(orden, lineasIn, destT ? [destT, ...plantas] : plantas), [orden, lineasIn, destT, plantas]);
  const base = useMemo(() => armarPedido(lineas, productos), [lineas, productos]);
  const { paradas, pendiente } = base;
  const [tipo, setTipo] = useState(orden.tipo_unidad || "");
  const [obs, setObs] = useState("");
  const [msg, setMsg] = useState("");
  // Plantas leídas de nuevo al abrir (contacto, horario y ubicación al día)
  const [frescas, setFrescas] = useState({});
  const idsDep = base.depositos.map((d) => d.planta_id).join(",");
  useEffect(() => {
    const ids = base.depositos.map((d) => d.planta_id).filter(Boolean);
    if (!ids.length) return;
    supabase.from("plantas").select("*").in("id", ids).then(({ data }) => setFrescas(Object.fromEntries((data || []).map((p) => [p.id, p]))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsDep]);
  const plantaDe = (id) => frescas[id] || plantas.find((p) => p.id === id) || null;

  // Paradas extra (p. ej. recargar en un distribuidor): las agrega Logística en la orden
  const extras = useMemo(() => (Array.isArray(orden.paradas_extra) ? orden.paradas_extra : []), [orden.paradas_extra]);
  // Coordenadas de depósitos y paradas
  const [cd, setCd] = useState(null); // { dep: {planta_id: coords}, par: [coords], ex: [coords] }
  useEffect(() => {
    let vivo = true;
    (async () => {
      const dep = {};
      for (const d of base.depositos) dep[d.planta_id] = await coordsDe(plantaDe(d.planta_id)?.gps);
      const par = await Promise.all(paradas.map((p) => coordsDe(p.gps)));
      const ex = await Promise.all(extras.map((p) => (p.gps ? coordsDe(p.gps).catch(() => null) : null)));
      if (vivo) setCd({ dep, par, ex });
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsDep, Object.keys(frescas).length, paradas.map((p) => p.gps).join("|"), extras.map((p) => p.gps).join("|")]);

  // Recorrido: cargas y descargas intercaladas. Automático (respeta el orden de descarga de la orden y
  // carga cada depósito antes de la primera descarga que lo necesita, con la menor distancia) o a mano (↑↓).
  const [manual, setManual] = useState(null);
  useEffect(() => setManual(null), [extras.length]);
  const auto = useMemo(() => {
    const o = ordenarRecorrido(base.depositos, paradas, cd);
    if (!extras.length) return o;
    // Las paradas extra van después de la última carga en planta (antes de las descargas a clientes)
    let ult = -1; o.forEach((k, i) => { if (k[0] === "d") ult = i; });
    return [...o.slice(0, ult + 1), ...extras.map((_, i) => `x:${i}`), ...o.slice(ult + 1)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cd, idsDep, paradas, extras]);
  const claves = manual || auto;
  const depDe = (id) => ({ ...base.depositos.find((d) => d.planta_id === id), planta: plantaDe(id) });
  const faltas = faltaCargar(claves, paradas);
  const mover = (i, delta) => {
    const o = [...claves];
    const j = i + delta;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    setManual(o);
  };
  const ptDe = (k) => (k[0] === "d" ? cd?.dep?.[k.slice(2)] : k[0] === "x" ? cd?.ex?.[Number(k.slice(2))] : cd?.par?.[Number(k.slice(2))]);

  // Km de cada tramo del recorrido. Puntos sin ubicación no entran.
  const [km, setKm] = useState({ tramo: [], total: null, estimado: false, faltan: 0, cargando: true });
  const [recorrido, setRecorrido] = useState("");
  // Incluye las coordenadas: si llegan después (p. ej. la planta se lee más tarde en el portal), se recalcula.
  const firmaRuta = claves.join(",") + "|" + (cd ? claves.map((k) => { const c = ptDe(k); return c ? `${c.lat.toFixed(5)},${c.lng.toFixed(5)}` : "x"; }).join(";") : "");
  useEffect(() => {
    if (!cd) return;
    let vivo = true;
    (async () => {
      const pts = []; const ref = [];
      claves.forEach((k, i) => { const c = ptDe(k); if (c) { pts.push(c); ref.push(i); } });
      const faltan = claves.length - pts.length;
      if (pts.length < 2) { if (vivo) { setKm({ tramo: [], total: null, estimado: false, faltan, cargando: false }); setRecorrido(""); } return; }
      const r = await kmTramos(pts);
      if (!vivo) return;
      const tramo = claves.map(() => null);
      ref.forEach((i, k) => { if (k > 0) tramo[i] = r.tramos[k - 1]; });
      setKm({ tramo, total: r.tramos.reduce((a, b) => a + b, 0), estimado: r.estimado, tierra: r.tierra, osrm: r.fuente === "osrm", faltan, cargando: false });
      // Km para la tarifa: se guarda solo si el viaje no tiene (Logística/Admin; para otros no hace nada)
      const tot = r.tramos.reduce((a, b) => a + b, 0);
      if (!soloLectura && orden.id && orden.km == null && !faltan && !r.estimado && tot > 0) supabase.rpc("fijar_km_auto", { p_k: "o", p_id: orden.id, p_km: tot }).then(() => {}, () => {});
      setRecorrido(linkRecorrido(pts));
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmaRuta]);

  // Link corto del recorrido (https://<plataforma>/r/CODIGO): queda mejor en el PDF y en WhatsApp
  const [corto, setCorto] = useState("");
  useEffect(() => {
    setCorto("");
    if (!recorrido) return;
    let vivo = true;
    supabase.rpc("crear_link_corto", { p_url: recorrido }).then(({ data, error }) => { if (vivo && !error && data) setCorto(`${urlBase()}/r/${data}`); });
    return () => { vivo = false; };
  }, [recorrido]);

  // Para qué clientes es cada carga (se muestra si hay más de un depósito)
  const paraDe = (id) => [...new Set(paradas.flatMap((pa) => pa.clientes.filter((c) => c.items.some((it) => it.planta_id === id)).map((c) => c.cliente)))];
  const pasos = claves.map((k, i) => (k[0] === "d"
    ? { tipo: "carga", clave: k, dep: depDe(k.slice(2)), km: km.tramo[i], para: paraDe(k.slice(2)) }
    : k[0] === "x" ? { tipo: "extra", clave: k, ex: extras[Number(k.slice(2))], km: km.tramo[i] }
    : { tipo: "descarga", clave: k, pa: paradas[Number(k.slice(2))], km: km.tramo[i] }));
  const depositos = base.depositos.map((d) => depDe(d.planta_id));
  // Seguimiento (marcas por parada): tipo y nombre de cada paso
  const pasoSeg = (x) => x.tipo === "carga"
    ? { clave: x.clave, tipo: "carga", nombre: x.dep.planta?.nombre || x.dep.nombre || "Carga", coords: ptDe(x.clave) }
    : x.tipo === "extra"
    ? { clave: x.clave, tipo: x.ex?.accion === "descarga" ? "descarga" : "carga", nombre: String(x.ex?.nombre || "Parada").split("|")[0].trim(), coords: ptDe(x.clave) }
    : { clave: x.clave, tipo: "descarga", nombre: x.pa.clientes.map((c) => c.cliente).join(", ") || [x.pa.localidad, x.pa.provincia].filter(Boolean).join(", "), coords: ptDe(x.clave) };
  const segConTotal = seguimiento && { ...seguimiento, onMarcar: (paso, ev) => seguimiento.onMarcar(paso, ev, pasos.filter((y) => pasoSeg(y).tipo === "descarga").length) };
  const nCarga = Object.fromEntries(pasos.map((x, i) => [x.tipo === "carga" ? x.dep.planta_id : "", i + 1]).filter((x) => x[0]));
  const totU = paradas.reduce((a, p) => a + p.unidades, 0);
  const totKg = paradas.reduce((a, p) => a + p.kg, 0);
  const empresa = plantaDe(claves.find((k) => k[0] === "d")?.slice(2))?.empresa;
  const resumen = resumenCarga(pasos);
  const datos = { orden, depositos, paradas, pasos, km, recorrido: corto || recorrido, tipoUnidad: tipo, obs, totU, totKg, empresa, empresaNombre: EMPRESA_NOMBRE[empresa] };

  const guardarTipo = async (v) => {
    setTipo(v);
    const { error } = await supabase.rpc("fijar_tipo_unidad", { p_orden: orden.id, p_tipo: v });
    if (error) setMsg(friendlyError(error));
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(textoPedido(datos)); setMsg("Texto copiado: pegalo en WhatsApp o en el mail."); }
    catch { setMsg("No se pudo copiar automáticamente. Usá el PDF."); }
  };

  const lab = "block text-[12px] text-stone-500 mb-1";
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13.5px] bg-white w-full";
  const kmTxt = (v) => (km.cargando ? "…" : v != null ? `${fmt(v)} km` : "—");
  // Link de seguimiento (público): solo el orden de las paradas, la localidad y el estado. Sin clientes, contactos, ubicaciones ni mercadería.
  if (publico) {
    const lugar = (...xs) => xs.filter(Boolean).join(", ");
    return (
      <div className="space-y-2">
        {pasos.map((x, i) => {
          const pl = x.tipo === "carga" ? x.dep.planta || {} : null;
          const ex = x.tipo === "extra" ? x.ex || {} : null;
          const t = x.tipo === "carga" ? { lbl: "CARGA", c: "sky", txt: String(pl.nombre || x.dep.nombre || "Depósito").split("|")[0].trim() + (pl.localidad ? ` · ${lugar(pl.localidad, pl.provincia)}` : "") }
            : x.tipo === "extra" ? { lbl: ex.accion === "descarga" ? "DESCARGA" : "CARGA", c: "amber", txt: lugar(ex.localidad, ex.provincia) || "Parada en el camino" }
            : { lbl: "DESCARGA", c: "emerald", txt: lugar(x.pa.localidad, x.pa.provincia) || "Destino" };
          const col = { sky: ["border-sky-200 bg-sky-50/60", "bg-sky-700", "text-sky-800"], amber: ["border-amber-300 bg-amber-50/60", "bg-amber-600", "text-amber-800"], emerald: ["border-stone-200 bg-white", "bg-emerald-600", "text-emerald-800"] }[t.c];
          return (
            <div key={x.clave} className={`rounded border p-3 text-[13px] ${col[0]}`}>
              <div className="flex items-start gap-2">
                <span className={`mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full text-white text-[11px] font-semibold ${col[1]}`}>{i + 1}</span>
                <div className="flex-1">
                  <div className="font-medium"><span className={col[2]}>{t.lbl}</span> · {t.txt}</div>
                  {segConTotal && <MarcaParada paso={pasoSeg(x)} seg={segConTotal} />}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50/50 p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[15px] font-semibold text-stone-800">{soloLectura ? "Recorrido y carga" : "Pedido de unidad"} · {orden.numero}</div>
        {onCerrar && <button onClick={onCerrar} className="ml-auto text-[13px] text-stone-500 underline">Cerrar</button>}
      </div>

      {soloLectura ? (
        <div className="text-[13px]">Tipo de unidad: <b>{tipo || "a definir"}</b>{orden.observaciones_deposito ? <span className="block mt-1 text-stone-700">Observaciones: {orden.observaciones_deposito}</span> : null}</div>
      ) : (
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <label className={lab}>Tipo de unidad</label>
          <select value={tipo} onChange={(e) => guardarTipo(e.target.value)} className={inp}>
            <option value="">A definir</option>
            <OpcionesTipoUnidad actual={tipo} />
          </select>
        </div>
        <div className="md:col-span-2">
          <label className={lab}>Observaciones para el transporte (opcional, no se guardan)</label>
          <input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ej.: llevar lona, cargar a primera hora…" className={inp} />
        </div>
      </div>
      )}

      <div className="rounded border border-stone-200 bg-white p-3 text-[13px] flex flex-wrap gap-x-6 gap-y-1">
        <div>Fecha de carga: <b>{orden.fecha_carga ? String(orden.fecha_carga).slice(0, 10).split("-").reverse().join("/") : "—"}{orden.hora_presentacion ? ` · ${String(orden.hora_presentacion).slice(0, 5)} hs` : ""}</b></div>
        <div>Carga: <b>{fmt(totU)} u. · {fmt(totKg)} kg</b>{!pendiente && <span className="text-stone-500"> (ya remitida: se muestra lo pedido)</span>}</div>
        <div>Kms: {km.cargando ? <span className="text-stone-500">calculando…</span> : km.total != null ? <b>{fmt(km.total)} km{km.estimado ? " (estimado)" : ""}</b> : "—"}</div>
        {recorrido && <a href={corto || recorrido} target="_blank" rel="noreferrer" className="text-sky-700 underline">Ver recorrido en Google Maps{corto ? ` · ${corto.replace(/^https?:\/\//, "")}` : ""}</a>}
        {km.estimado && <div className="basis-full text-[12px] text-amber-700">No respondió el servicio de rutas: es una estimación en línea recta + 30%.</div>}
        {km.tierra && <div className="basis-full text-[12px] text-amber-700">Algún tramo no tiene salida por ruta: incluye camino de tierra.</div>}
        {km.osrm && <div className="basis-full text-[12px] text-amber-700">Calculado con el servicio de respaldo: puede incluir caminos de tierra.</div>}
        {km.faltan > 0 && !km.cargando && <div className="basis-full text-[12px] text-amber-700">{km.faltan} punto(s) sin ubicación de Maps: no entran en el cálculo.</div>}
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wide text-stone-500 font-semibold mb-1">
          Recorrido, en este orden
          <span className="normal-case font-normal"> · {manual ? "orden elegido a mano" : depositos.length > 1 ? "automático: cada depósito se carga antes de la primera descarga que lo necesita, por el camino más corto" : "automático"}</span>
          {manual && <button onClick={() => setManual(null)} className="ml-2 normal-case font-normal text-sky-700 underline">volver al automático</button>}
        </div>
        <div className="space-y-2">
          {pasos.map((x, i) => {
            const flechas = (
              <span className="flex gap-1">
                <button disabled={i === 0} onClick={() => mover(i, -1)} title="Antes" className="px-1.5 rounded border border-stone-300 bg-white disabled:opacity-30">↑</button>
                <button disabled={i === pasos.length - 1} onClick={() => mover(i, 1)} title="Después" className="px-1.5 rounded border border-stone-300 bg-white disabled:opacity-30">↓</button>
              </span>
            );
            if (x.tipo === "carga") {
              const pl = x.dep.planta || {};
              return (
                <div key={x.clave} className="rounded border border-sky-200 bg-sky-50/60 p-3 text-[13px] space-y-0.5">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-700 text-white text-[11px] font-semibold">{i + 1}</span>
                    <div className="font-medium flex-1"><span className="text-sky-800">CARGA</span> · {pl.nombre || x.dep.nombre}</div>
                    {i > 0 && <span className="text-[12px] text-emerald-800 bg-emerald-50 rounded-full px-2">{kmTxt(x.km)}</span>}
                    {pasos.length > 2 && !soloLectura && flechas}
                  </div>
                  <div className="text-stone-600">{domPlanta(pl) || "Sin domicilio"}</div>
                  {pl.gps ? <a href={urlMaps(pl.gps)} target="_blank" rel="noreferrer" className="text-sky-700 underline">Ubicación en Maps</a> : <div className="text-red-700">Sin ubicación de Maps (Administración → Plantas)</div>}
                  <div>Contacto: {[pl.contacto_nombre, pl.contacto_telefono].filter(Boolean).join(" · ") || <span className="text-amber-700">sin cargar</span>} · Horario: {pl.horario_atencion || <span className="text-amber-700">sin cargar</span>}</div>
                  <div className="font-medium">Se carga: {fmt(x.dep.unidades)} u. · {fmt(x.dep.kg)} kg{depositos.length > 1 && x.para.length ? <span className="font-normal text-stone-500"> · para {x.para.join(", ")}</span> : null}</div>
                  {segConTotal && <MarcaParada paso={pasoSeg(x)} seg={segConTotal} />}
                </div>
              );
            }
            if (x.tipo === "extra") {
              const ex = x.ex || {};
              return (
                <div key={x.clave} className="rounded border border-amber-300 bg-amber-50/60 p-3 text-[13px] space-y-0.5">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-600 text-white text-[11px] font-semibold">{i + 1}</span>
                    <div className="font-medium flex-1"><span className="text-amber-800">{ex.accion === "descarga" ? "DESCARGA" : "RECARGA"}</span> · {String(ex.nombre || "").split("|")[0].trim()} <span className="font-normal text-[11.5px] text-stone-500">parada extra</span></div>
                    {i > 0 && <span className="text-[12px] text-emerald-800 bg-emerald-50 rounded-full px-2">{kmTxt(x.km)}</span>}
                    {pasos.length > 2 && !soloLectura && flechas}
                  </div>
                  <div className="text-stone-600">{[ex.domicilio, ex.localidad, ex.provincia].filter(Boolean).join(", ") || "Sin domicilio"}</div>
                  {ex.gps ? <a href={urlMaps(ex.gps)} target="_blank" rel="noreferrer" className="text-sky-700 underline">Ubicación en Maps</a> : <div className="text-red-700">Sin ubicación de Maps</div>}
                  {(ex.contacto || ex.telefono || ex.horario) && <div>Contacto: {[ex.contacto, ex.telefono].filter(Boolean).join(" · ") || "—"}{ex.horario ? ` · Horario: ${ex.horario}` : ""}</div>}
                  {ex.detalle && <div className="font-medium">{ex.accion === "descarga" ? "Se descarga" : "Se carga"}: {ex.detalle}</div>}
                  {segConTotal && <MarcaParada paso={pasoSeg(x)} seg={segConTotal} />}
                </div>
              );
            }
            const pa = x.pa;
            const falta = faltas[x.clave];
            return (
              <div key={x.clave} className={`rounded border bg-white text-[13px] ${falta ? "border-red-300" : "border-stone-200"}`}>
                <div className="p-3 flex items-start gap-2">
                  <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-semibold">{i + 1}</span>
                  <div className="flex-1">
                    <div className="font-medium"><span className="text-emerald-800">DESCARGA</span> · {[pa.localidad, pa.provincia].filter(Boolean).join(", ") || pa.domicilio}</div>
                    <div className="text-stone-500 text-[12px]">{pa.domicilio}</div>
                    {pa.contactos.length ? <div className="text-[12px]">Contacto: {pa.contactos.join(" / ")}</div> : <div className="text-[12px] text-amber-700">sin contacto</div>}
                    {pa.gps ? <a href={urlMaps(pa.gps)} target="_blank" rel="noreferrer" className="text-[12px] text-sky-700 underline">Ubicación en Maps</a> : <div className="text-[12px] text-red-700">sin ubicación</div>}
                    {falta && <div className="text-[12px] text-red-700 font-medium">Antes hay que cargar en {falta.map((id) => depDe(id).planta?.nombre || "otro depósito").join(" y ")}.</div>}
                    {segConTotal && <MarcaParada paso={pasoSeg(x)} seg={segConTotal} />}
                  </div>
                  {i > 0 && <span className="text-[12px] text-emerald-800 bg-emerald-50 rounded-full px-2">{kmTxt(x.km)}</span>}
                  {pasos.length > 2 && !soloLectura && flechas}
                </div>
                <div className="overflow-x-auto border-t border-stone-100">
                  <table className="tabla-movil w-full text-[12.5px]">
                    <thead className="bg-stone-50 text-[11.5px] text-stone-500">
                      <tr><th className="p-1.5 pl-3 text-left">Cliente</th><th className="p-1.5 text-left">Material / Variedad · lote</th><th className="p-1.5 text-left">O/V</th>{depositos.length > 1 && <th className="p-1.5 text-left">Cargado en</th>}<th className="p-1.5 text-right">Cant.</th><th className="p-1.5 pr-3 text-right">Kg</th></tr>
                    </thead>
                    <tbody>
                      {pa.clientes.flatMap((c) => c.items.map((it, k) => (
                        <tr key={c.cliente + k} className="border-t border-stone-100">
                          <td className="p-1.5 pl-3 font-medium">{k === 0 ? c.cliente : ""}</td>
                          <td className="p-1.5">{it.producto}{it.lote ? <span className="text-stone-500"> · {it.lote}</span> : ""}</td>
                          <td className="p-1.5">{it.ov}</td>
                          {depositos.length > 1 && <td className="p-1.5 text-sky-800 whitespace-nowrap">{nCarga[it.planta_id] ? `${nCarga[it.planta_id]}. ` : ""}{it.cargaEn}</td>}
                          <td className="p-1.5 text-right">{fmt(it.cantidad)}</td>
                          <td className="p-1.5 pr-3 text-right">{it.kg ? fmt(it.kg) : "—"}</td>
                        </tr>
                      )))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
        <div className="text-[12px] text-stone-500 mt-1">Las descargas siguen el orden de la orden de carga (la primera es el último renglón). Los clientes con la misma ubicación de Maps se agrupan en una sola descarga.</div>
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wide text-stone-500 font-semibold mb-1">Resumen de carga por depósito</div>
        <div className="grid gap-2 md:grid-cols-2">
          {resumen.map((r) => (
            <div key={r.dep.planta_id} className="rounded border border-sky-200 bg-white text-[13px]">
              <div className="px-3 py-2 flex items-center gap-2 border-b border-sky-100 bg-sky-50/60">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-700 text-white text-[11px] font-semibold">{r.n}</span>
                <span className="font-medium flex-1">{r.dep.planta?.nombre || r.dep.nombre}</span>
                <span className="text-[12px] font-semibold text-stone-600">{fmt(r.unidades)} u. · {fmt(r.kg)} kg</span>
              </div>
              <table className="w-full text-[12.5px]">
                <thead className="text-[11.5px] text-stone-500"><tr><th className="p-1.5 pl-3 text-left">Material / Variedad</th><th className="p-1.5 text-left">Lote</th><th className="p-1.5 text-right">Cant.</th><th className="p-1.5 pr-3 text-right">Kg</th></tr></thead>
                <tbody>
                  {r.filas.map((f) => (
                    <tr key={f.producto + f.lote} className="border-t border-stone-100">
                      <td className="p-1.5 pl-3 font-medium">{f.producto}</td>
                      <td className="p-1.5 font-mono text-[12px]">{f.lote || "—"}</td>
                      <td className="p-1.5 text-right">{fmt(f.cantidad)}</td>
                      <td className="p-1.5 pr-3 text-right">{f.kg ? fmt(f.kg) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <button disabled={km.cargando} onClick={() => descargarPedidoPdf(datos)} className="bg-emerald-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-50">Descargar PDF</button>
        <button disabled={km.cargando} onClick={copiar} className="border border-stone-300 bg-white text-sm px-4 py-1.5 rounded disabled:opacity-50">Copiar texto (WhatsApp / mail)</button>
        {msg && <span className="text-[13px] text-stone-600">{msg}</span>}
      </div>
    </div>
  );
}
