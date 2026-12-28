"use client";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";
import { PanelViaje } from "@/components/RecorridoViaje";
// Pedido de unidad de una orden (Admin y Logística): asignar / reasignar el transporte del portal, avisarle por Outlook,
// marcar "Retira el cliente" y cargar la unidad en nombre del transporte. Se usa en Pedidos de unidad y dentro de la orden.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";
import BuscadorSelect from "@/components/BuscadorSelect";
import CompartirCamion from "@/components/CompartirCamion";
import LinkChofer from "@/components/LinkChofer";
import LinkSeguimiento from "@/components/LinkSeguimiento";
import { listasTransporte } from "@/components/TransporteOrden";
import { ccAvisos } from "@/components/AvisoOrden";
import { correoPedido, estadoPedido, tieneUnidad, textoRetira } from "@/lib/pedidosPortal";
import { correoTransporteInterno } from "@/lib/pedidosInternos";
import { urlOutlookApp, urlOutlookWeb } from "@/lib/avisoOrden";
import { friendlyError, fmtDocChofer, urlBase } from "@/lib/util";

let cacheT = null;
const transportesPortal = () => {
  if (!cacheT) cacheT = supabase.from("transportistas").select("id, nombre, cuit, portal, correos_aviso").order("nombre").then(({ data }) => data || []);
  return cacheT;
};
export const ESTADOS_PEDIDO = {
  sin: ["Sin asignar", "bg-amber-100 text-amber-800"],
  asignado: ["Esperando respuesta", "bg-sky-100 text-sky-800"],
  falta_unidad: ["Aceptado · falta la unidad", "bg-lime-100 text-lime-800"],
  aceptado: ["Programado (con unidad)", "bg-emerald-100 text-emerald-800"],
  en_ejecucion: ["En ejecución", "bg-indigo-100 text-indigo-800"],
  finalizado: ["Finalizado", "bg-stone-200 text-stone-700"],
  por_confirmar: ["Por confirmar (internos)", "bg-amber-100 text-amber-800"],
  cancelado: ["Cancelados (internos)", "bg-stone-200 text-stone-500"],
  rechazado: ["Rechazado · reasignar", "bg-red-100 text-red-700"],
  retira: ["Retira el cliente / sin pedido", "bg-stone-200 text-stone-700"],
  remitida: ["Remitidas sin pedido", "bg-stone-200 text-stone-700"],
  desestimado: ["Desestimados", "bg-stone-200 text-stone-600"],
};
const pat = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const fh = (x) => (x ? new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const inp = "w-full border border-stone-300 rounded px-2 py-1.5 text-[13px] bg-white";
const btn = "text-[12.5px] px-2.5 py-1 rounded-md border";

// pedido / transportes / cc: opcionales (si no vienen, los trae). conTitulo: encabezado propio (dentro de la orden).
// interno: pedido interno completo (pedidos_internos_lista). En ese caso "orden" se arma desde el interno.
export default function AsignacionPedido({ orden: ordenProp, interno = null, lineas = [], plantas = [], profile, pedido: pedidoProp, transportes: transProp, cc: ccProp, onCambio, conTitulo = false, viaje: vjComp = null, onSeparar = null }) {
  const orden = interno
    ? { id: interno.id, numero: interno.numero, modalidad: "interno", estado: interno.estado === "confirmado" ? "activa" : interno.estado, transportista_id: interno.transportista_id, chofer: interno.chofer, chasis: interno.chasis, acoplado: interno.acoplado, tipo_unidad: null }
    : ordenProp;
  const [pedidoLocal, setPedidoLocal] = useState(null);
  const [transLocal, setTransLocal] = useState([]);
  const [ccLocal, setCcLocal] = useState("");
  const [elegido, setElegido] = useState("");
  const [unidad, setUnidad] = useState(null); // formulario de carga de la unidad
  const [choferes, setChoferes] = useState([]);
  const [msg, setMsg] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const propio = pedidoProp === undefined;

  const traer = useCallback(async () => {
    if (!propio) return;
    const { data } = await supabase.from("pedidos_unidad").select("*").eq(interno ? "interno_id" : "orden_id", orden.id).maybeSingle();
    setPedidoLocal(data || null);
  }, [orden.id, propio, interno]);
  useEffect(() => { traer(); }, [traer]);
  useEffect(() => { if (!transProp) transportesPortal().then(setTransLocal); if (ccProp === undefined) ccAvisos().then(setCcLocal); }, [transProp, ccProp]);

  const p = propio ? pedidoLocal : pedidoProp;
  const transportes = transProp || transLocal;
  const cc = ccProp === undefined ? ccLocal : ccProp;
  const delPortal = transportes.filter((t) => t.portal);
  const sinPortal = transportes.filter((t) => !t.portal);
  const conPortal = (id) => !!transportes.find((t) => t.id === id)?.portal;
  const [asignadoA, setAsignadoA] = useState(""); // transporte sin portal recién asignado: se abre la carga de la unidad sin recargar la lista
  const nomT = (id) => transportes.find((t) => t.id === id)?.nombre || "—";
  const est = interno ? (p?.entrega_at ? "finalizado" : p?.salida_at ? "en_ejecucion" : !p ? "sin" : p.estado === "aceptado" ? (tieneUnidad(p, orden) ? "aceptado" : "falta_unidad") : p.estado) : estadoPedido(orden, p);
  const listo = async (texto) => {
    if (texto) setMsg({ tipo: "ok", texto });
    await traer();
    onCambio && onCambio();
  };
  const rpc = async (fn, args) => {
    setMsg(null);
    setGuardando(true);
    const { error } = await supabase.rpc(fn, args);
    setGuardando(false);
    if (error) { setMsg({ tipo: "error", texto: friendlyError(error) }); return false; }
    return true;
  };

  const asignar = async () => {
    const t = elegido || (p && p.estado !== "rechazado" ? p.transportista_id : "");
    if (!t) return setMsg({ tipo: "error", texto: "Elegí el transporte." });
    const ok = interno ? await rpc("asignar_interno", { p_id: orden.id, p_transportista: t }) : await rpc("asignar_pedido", { p_orden: orden.id, p_transportista: t });
    if (ok) {
      setElegido("");
      if (conPortal(t)) listo(`Asignado a ${nomT(t)}. Avisale por Outlook.`);
      else {
        // Sin portal: se abre la carga de la unidad acá mismo; la lista se actualiza al guardar (o al cancelar)
        setAsignadoA(t);
        setMsg({ tipo: "ok", texto: `Asignado a ${nomT(t)} (sin portal): cargá la unidad y queda Programado.` });
        abrirUnidad();
      }
    }
  };
  const quitar = async () => { if (interno ? await rpc("quitar_interno", { p_id: orden.id }) : await rpc("quitar_pedido", { p_orden: orden.id })) listo(); };
  const desestimar = async (v) => { if (await rpc("desestimar_pedidos", { p_ordenes: [orden.id], p_valor: v })) listo(); };
  const retira = async (v) => { if (await rpc("fijar_retira_cliente", { p_orden: orden.id, p_valor: v })) listo(); };
  const [verViaje, setVerViaje] = useState(false);
  const avisar = async (web) => {
    const t = transportes.find((x) => x.id === p?.transportista_id);
    const m = interno
      ? correoTransporteInterno({ pi: interno, transporte: t, cc, usuario: profile.nombre, url: `${urlBase()}/mis-pedidos` })
      : correoPedido({ orden, lineas, plantas, transporte: t, cc, usuario: profile.nombre, url: `${urlBase()}/mis-pedidos` });
    if (vjComp && m.cuerpo) m.cuerpo = `VIAJE COMPARTIDO: este pedido va en el MISMO CAMIÓN que ${vjComp.otros.join(" y ")}. Es un solo equipo y un solo chofer para todos. En el portal aparecen juntos: respondan y carguen la unidad una sola vez y vale para todos.\n\n` + m.cuerpo;
    if (!m.para) return setMsg({ tipo: "error", texto: `${m.nombre || "El transporte"} no tiene correos cargados (Pedidos de unidad → “Transportes del portal”).` });
    if (web) window.open(urlOutlookWeb(m), "_blank"); else window.location.href = urlOutlookApp(m);
    if (interno) await supabase.rpc("marcar_interno_avisado", { p_id: orden.id, p_a: "transporte" });
    else await supabase.rpc("marcar_pedido_avisado", { p_orden: orden.id });
    listo();
  };

  const abrirUnidad = async () => {
    setMsg(null);
    const mismo = orden.transportista_id === p?.transportista_id;
    const doc = mismo ? orden.chofer?.dni || "" : "";
    setUnidad({ nombre: mismo ? orden.chofer?.nombre || "" : "", doc, tel: mismo ? orden.chofer?.telefono || "" : "", soloDni: /^\d{7,8}$/.test(doc), chasis: mismo ? orden.chasis || "" : "", acoplado: mismo ? orden.acoplado || "" : "", tipo: p?.tipo_equipo || orden.tipo_unidad || "" });
    const l = await listasTransporte();
    setChoferes(l.choferes);
  };
  const elegirChofer = (id) => {
    const c = choferes.find((x) => x.id === id);
    if (c) setUnidad((u) => ({ ...u, nombre: c.nombre || "", doc: c.dni || "", tel: c.telefono || "", soloDni: /^\d{7,8}$/.test(c.dni || ""), chasis: pat(c.chasis) || u.chasis, acoplado: pat(c.acoplado) || u.acoplado }));
  };
  const guardarUnidad = async () => {
    const u = unidad;
    if (!String(u.tel || "").replace(/\D/g, "") && !(await confirmar("No cargaste el celular del chofer. Si lo conseguís, cargalo después con “Cambiar la unidad”.", { aceptar: "Seguir sin celular", cancelar: "Cargar el celular" }))) return;
    const args = { p_chofer_nombre: u.nombre, p_chofer_doc: u.doc, p_chasis: u.chasis, p_acoplado: u.acoplado, p_tipo_equipo: u.tipo, p_chofer_tel: u.tel || "" };
    if (interno ? await rpc("cargar_unidad_interno", { p_id: orden.id, ...args }) : await rpc("cargar_unidad_pedido", { p_orden: orden.id, ...args })) {
      setUnidad(null);
      setAsignadoA("");
      listo(interno ? "Unidad cargada: el pedido quedó Programado." : "Unidad cargada: ya quedó como camión de la orden.");
    }
  };

  // Seguimiento del viaje (Logística también puede marcarlo)
  const [cierre, setCierre] = useState(null); // { paso, remito, cpe, km, kg_descargados } (internos)
  const viaje = async (paso, datos) => { if (await rpc("marcar_viaje", { p_pedido: p.id, p_paso: paso, p_datos: datos || {} })) { setCierre(null); listo(); } };
  const abrirCierre = (paso) => setCierre({ paso, remito: interno?.remito || "", cpe: interno?.cpe || "", km: interno?.km ?? "", kg_descargados: interno?.kg_descargados ?? "" });

  const [et, cls] = ESTADOS_PEDIDO[est];
  const activa = orden.estado === "activa";

  return (
    <div className={conTitulo ? "rounded-md border border-stone-200" : ""}>
      {conTitulo && (
        <div className="px-3 py-2 bg-stone-50 border-b border-stone-200 text-[13px] flex flex-wrap items-center gap-2">
          <span className="font-semibold text-stone-800">🚛 Pedido de unidad al transporte</span>
          <span className={`text-[11px] font-medium rounded px-1.5 py-0.5 ${cls}`}>{et}</span>
        </div>
      )}
      <div className={conTitulo ? "px-3 py-2.5 space-y-2" : "space-y-2"}>
        {vjComp && (
          <div className="text-[12.5px] rounded-md border border-indigo-200 bg-indigo-50 text-indigo-900 px-2.5 py-1.5 flex flex-wrap items-center gap-2">
            <span>🔗 <b>Viaje compartido</b> con {vjComp.otros.join(", ")}: lo que hagas acá se copia {vjComp.otros.length > 1 ? "a los otros pedidos" : "al otro pedido"}. El chofer recibe un solo link con todo el recorrido. Avisale al transporte en cada pedido.</span>
            <button onClick={() => setVerViaje((v) => !v)} className="text-[12px] text-indigo-800 underline">{verViaje ? "Ocultar recorrido del viaje" : "Recorrido del viaje"}</button>
            {onSeparar && <button onClick={() => onSeparar(vjComp)} className="text-[12px] text-indigo-800 underline">Separar</button>}
          </div>
        )}
        {vjComp && verViaje && <PanelViaje viajeId={vjComp.viaje} />}
        {orden.pedido_desestimado_at && !orden.retira_cliente && est === "desestimado" ? (
          <div className="text-[12.5px] text-stone-600 flex flex-wrap items-center gap-2">
            <span>Desestimado: no se pide unidad por la plataforma{orden.pedido_desestimado_por ? ` (lo marcó ${orden.pedido_desestimado_por}, ${fh(orden.pedido_desestimado_at)})` : ""}.</span>
            {activa && <button disabled={guardando} onClick={() => desestimar(false)} className="text-[12px] text-sky-700 underline">Volver a pendientes</button>}
          </div>
        ) : orden.retira_cliente ? (
          <div className="text-[12.5px] text-stone-600">{orden.modalidad === "traslado" ? "No se pide unidad para este traslado." : "El cliente retira con su transporte: no se pide unidad."} La planta completa el transporte y el chofer en el remito.</div>
        ) : (
          <>
            {p && (
              <div className="text-[12.5px] text-stone-700">
                <b>{nomT(p.transportista_id)}</b> · asignado {fh(p.asignado_at)} por {p.asignado_por_nombre}
                {p.estado !== "rechazado" && (p.avisado_at ? <span className="text-stone-500"> · avisado {fh(p.avisado_at)}</span> : <span className="text-amber-700"> · sin avisar</span>)}
                {p.estado === "aceptado" && (
                  <span className="block text-emerald-800">
                    ✓ Aceptado {fh(p.respondido_at)}
                    {tieneUnidad(p, orden)
                      ? <> · {orden.chofer?.nombre || "—"}{orden.chofer?.dni ? ` (${fmtDocChofer(orden.chofer.dni)})` : ""}{orden.chofer?.telefono ? ` · cel. ${orden.chofer.telefono}` : ""} · {orden.chasis || "—"} / {orden.acoplado || "—"}{p.tipo_equipo ? ` · ${p.tipo_equipo}` : ""}{p.unidad_por_nombre ? <span className="text-stone-500"> · cargó {p.unidad_por_nombre}</span> : null}</>
                      : <span className="text-lime-800"> · la unidad (chofer y patentes) todavía no está cargada</span>}
                  </span>
                )}
                {["aceptado"].includes(p.estado) && tieneUnidad(p, orden) && ["admin", "logistica"].includes(profile?.rol) && (
                  <div className="mt-1.5 flex flex-wrap items-start gap-1.5">
                    {!p.entrega_at && <LinkChofer pedidoId={p.id} numero={orden.numero} fecha={interno ? interno.fecha_carga : orden.fecha_carga} hora={interno ? interno.hora : orden.hora_presentacion} chofer={orden.chofer?.nombre} />}
                    {!p.entrega_at && profile?.rol === "admin" && <LinkSeguimiento pedidoId={p.id} numero={orden.numero} fecha={interno ? interno.fecha_carga : orden.fecha_carga} />}
                    <CompartirCamion
                      empresa={plantas.find((x) => x.id === (orden.modalidad === "traslado" ? orden.planta_origen_id : lineas[0]?.planta_id))?.empresa || "stine"}
                      datos={{ transporte: nomT(p.transportista_id), cuit: transportes.find((t) => t.id === p.transportista_id)?.cuit || "", chofer: orden.chofer?.nombre || "", doc: orden.chofer?.dni || "", telefono: orden.chofer?.telefono || "", chasis: orden.chasis || "", acoplado: orden.acoplado || "", tipo: p.tipo_equipo || orden.tipo_unidad || "" }}
                    />
                  </div>
                )}
                {p.estado === "rechazado" && <span className="block text-red-700">✕ Rechazado {fh(p.respondido_at)}: {p.motivo_rechazo}</span>}
                {p.salida_at && <span className="block text-indigo-800">▶ En ejecución desde {fh(p.salida_at)} ({p.salida_por_nombre})</span>}
                {p.entrega_at && <span className="block text-stone-700">■ Finalizado {fh(p.entrega_at)} ({p.entrega_por_nombre})</span>}
                {interno && (interno.remito || interno.cpe || interno.km || interno.kg_descargados) && (
                  <span className="block text-stone-600">{[interno.remito && `Remito ${interno.remito}`, interno.cpe && `CPE ${interno.cpe}`, interno.km && `${interno.km} km`, interno.kg_descargados && `${interno.kg_descargados} kg descargados`].filter(Boolean).join(" · ")}</span>
                )}
              </div>
            )}
            {p && p.estado === "aceptado" && !unidad && !cierre && (activa || p.salida_at) && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-stone-500">Viaje:</span>
                {!p.salida_at && tieneUnidad(p, orden) && <button disabled={guardando} onClick={() => viaje("salida")} className={`${btn} bg-indigo-700 border-indigo-700 text-white`}>Marcar salida (en ejecución)</button>}
                {!p.entrega_at && (p.salida_at || tieneUnidad(p, orden)) && <button disabled={guardando} onClick={() => (interno ? abrirCierre("entrega") : viaje("entrega"))} className={`${btn} bg-white border-stone-400 text-stone-800`}>Marcar entregado (finalizado)</button>}
                {interno && (p.salida_at || p.entrega_at) && <button onClick={() => abrirCierre("datos")} className={`${btn} bg-white border-stone-300 text-stone-700`}>Remito / CPE / km / kg</button>}
                {(p.salida_at || p.entrega_at) && <button disabled={guardando} onClick={() => viaje("deshacer")} className="text-[12px] text-stone-500 underline px-1">Deshacer último paso</button>}
              </div>
            )}
            {cierre && (
              <div className="rounded-md border border-stone-300 bg-stone-50 p-3 space-y-2">
                <div className="text-[12.5px] text-stone-600">{cierre.paso === "entrega" ? "Marcar entregado. Si los tenés, completá los datos del viaje (se pueden cargar después)." : "Datos del viaje"}</div>
                <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
                  <div><label className="campo-etiqueta">Remito</label><input value={cierre.remito} onChange={(e) => setCierre({ ...cierre, remito: e.target.value.toUpperCase() })} className={inp} /></div>
                  <div><label className="campo-etiqueta">CPE</label><input value={cierre.cpe} onChange={(e) => setCierre({ ...cierre, cpe: e.target.value.toUpperCase() })} className={inp} /></div>
                  <div><label className="campo-etiqueta">Km</label><input inputMode="decimal" value={cierre.km} onChange={(e) => setCierre({ ...cierre, km: e.target.value.replace(/[^\d.,]/g, "") })} className={inp} /></div>
                  <div><label className="campo-etiqueta">Kg descargados</label><input inputMode="decimal" value={cierre.kg_descargados} onChange={(e) => setCierre({ ...cierre, kg_descargados: e.target.value.replace(/[^\d.,]/g, "") })} className={inp} /></div>
                </div>
                <div className="flex gap-2">
                  <button disabled={guardando} onClick={() => viaje(cierre.paso, { remito: cierre.remito, cpe: cierre.cpe, km: String(cierre.km), kg_descargados: String(cierre.kg_descargados) })} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px]">{cierre.paso === "entrega" ? "Marcar entregado" : "Guardar"}</button>
                  <button onClick={() => setCierre(null)} className="px-3 py-1.5 text-[13px] text-stone-500">Cancelar</button>
                </div>
              </div>
            )}
            {activa && !unidad && !p?.salida_at && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(!p || p.estado !== "aceptado") && (
                  <>
                    <select value={elegido || (p && p.estado === "asignado" ? p.transportista_id : "")} onChange={(e) => setElegido(e.target.value)} className="border border-stone-300 rounded-md px-2 py-1 text-[13px] bg-white">
                      <option value="">Elegir transporte…</option>
                      {delPortal.length > 0 && sinPortal.length > 0 ? (
                        <>
                          <optgroup label="Con portal">
                            {delPortal.filter((t) => !(p?.estado === "rechazado" && t.id === p.transportista_id)).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                          </optgroup>
                          <optgroup label="Sin portal (cargás vos la unidad)">
                            {sinPortal.filter((t) => !(p?.estado === "rechazado" && t.id === p.transportista_id)).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                          </optgroup>
                        </>
                      ) : (
                        transportes.filter((t) => !(p?.estado === "rechazado" && t.id === p.transportista_id)).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)
                      )}
                    </select>
                    <button disabled={guardando} onClick={asignar} className={`${btn} bg-emerald-700 border-emerald-700 text-white disabled:opacity-60`}>{p ? "Reasignar" : "Asignar"}</button>
                  </>
                )}
                {p && p.estado !== "rechazado" && conPortal(p.transportista_id) && (
                  <>
                    <button onClick={() => avisar(false)} className={`${btn} ${p.avisado_at ? "bg-white border-stone-300 text-stone-700" : "bg-sky-700 border-sky-700 text-white"}`}>{p.avisado_at ? "Volver a avisar (Outlook)" : "Avisar por Outlook"}</button>
                    <button onClick={() => avisar(true)} className={`${btn} bg-white border-stone-300 text-stone-700`}>Outlook web</button>
                  </>
                )}
                {p && p.estado !== "rechazado" && (
                  <button onClick={abrirUnidad} className={`${btn} bg-white border-emerald-600 text-emerald-800`}>{tieneUnidad(p, orden) ? "Cambiar la unidad" : "Cargar la unidad"}</button>
                )}
                {p && <button disabled={guardando} onClick={quitar} className="text-[12px] text-stone-500 underline px-1">Quitar asignación</button>}
                {!interno && (!p || p.estado !== "aceptado") && <button disabled={guardando} onClick={() => desestimar(true)} className="text-[12px] text-stone-500 underline px-1" title="Ya se resolvió por fuera (no es Retira el cliente)">Desestimar</button>}
              </div>
            )}
            {unidad && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                <div className="text-[12.5px] text-stone-600">Cargás la unidad en nombre de <b>{nomT(asignadoA || p?.transportista_id)}</b>. {interno ? "El pedido queda Programado." : "Queda como camión de la orden (la planta igual puede cambiarlo al hacer el remito)."}</div>
                {choferes.length > 0 && (
                  <div>
                    <label className="campo-etiqueta">Chofer ya cargado (opcional)</label>
                    <BuscadorSelect value="" onChange={elegirChofer} className={inp} options={choferes.map((c) => ({ value: c.id, label: c.nombre, sub: c.dni || "", buscar: `${c.chasis || ""} ${c.acoplado || ""}` }))} placeholder="Buscar por nombre, CUIL o patente…" />
                  </div>
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                  <div><label className="campo-etiqueta">Chofer (nombre y apellido)</label><input value={unidad.nombre} onChange={(e) => setUnidad({ ...unidad, nombre: e.target.value.toUpperCase() })} className={inp} /></div>
                  <div>
                    <label className="campo-etiqueta">{unidad.soloDni ? "DNI del chofer" : "CUIL del chofer"}</label>
                    <input value={unidad.doc} inputMode="numeric" onChange={(e) => setUnidad({ ...unidad, doc: e.target.value.replace(/\D/g, "").slice(0, unidad.soloDni ? 8 : 11) })} placeholder={unidad.soloDni ? "7 u 8 dígitos" : "11 dígitos"} className={inp} />
                    <label className="mt-1 flex items-center gap-1.5 text-[12px] text-stone-600"><input type="checkbox" checked={unidad.soloDni} onChange={(e) => setUnidad({ ...unidad, soloDni: e.target.checked, doc: unidad.doc.slice(0, e.target.checked ? 8 : 11) })} /> Solo tengo el DNI</label>
                  </div>
                  <div className="sm:col-span-2"><label className="campo-etiqueta">Celular del chofer <span className="font-normal text-stone-400">(recomendado)</span></label><input value={unidad.tel || ""} type="tel" inputMode="tel" onChange={(e) => setUnidad({ ...unidad, tel: e.target.value.replace(/[^\d +()-]/g, "") })} placeholder="Con característica, ej. 3462 15 123456" className={inp} /></div>
                  <div><label className="campo-etiqueta">Patente chasis</label><input value={unidad.chasis} onChange={(e) => setUnidad({ ...unidad, chasis: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
                  <div><label className="campo-etiqueta">Patente acoplado</label><input value={unidad.acoplado} onChange={(e) => setUnidad({ ...unidad, acoplado: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
                  <div className="sm:col-span-2">
                    <label className="campo-etiqueta">Tipo de equipo</label>
                    <select value={unidad.tipo} onChange={(e) => setUnidad({ ...unidad, tipo: e.target.value })} className={inp}>
                      <option value="">Elegir…</option>
                      <OpcionesTipoUnidad actual={unidad.tipo} />
                    </select>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button disabled={guardando} onClick={guardarUnidad} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium disabled:opacity-60">{guardando ? "Guardando…" : "Guardar unidad"}</button>
                  <button onClick={() => { setUnidad(null); if (asignadoA) { setAsignadoA(""); listo(); } }} className="px-3 py-1.5 text-[13px] text-stone-500">Cancelar</button>
                </div>
              </div>
            )}
          </>
        )}
        {activa && !interno && est !== "desestimado" && (
          <label className={`flex items-center gap-2 text-[12.5px] ${p ? "text-stone-400" : "text-stone-700"}`} title={p ? "Primero quitá la asignación al transporte" : ""}>
            <input type="checkbox" disabled={!!p || guardando} checked={!!orden.retira_cliente} onChange={(e) => retira(e.target.checked)} />
            {orden.modalidad === "traslado" ? textoRetira(orden) : "Retira el cliente (no hace falta pedir unidad)"}{p ? " · para tildarlo, primero quitá la asignación" : ""}
          </label>
        )}
        {msg && <div className={`text-[12.5px] ${msg.tipo === "error" ? "text-red-700" : "text-emerald-700"}`}>{msg.texto}</div>}
      </div>
    </div>
  );
}
