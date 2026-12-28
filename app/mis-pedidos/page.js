"use client";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";
import { cargarViajes, textoViaje, tituloViaje } from "@/lib/viajes";
// Portal de transportistas: sus pedidos de unidad. Aceptan (o rechazan) y, cuando la tienen, cargan la unidad:
// chofer, patentes y tipo de equipo (completa el camión de la orden).
import SubirConformeEntrega from "@/components/ConformeEntrega";
import LinkChofer from "@/components/LinkChofer";
import { resumenSeguimiento } from "@/lib/seguimiento";
import { subirConforme, comprimirImagen } from "@/lib/conformes";
import { registrarSW, esErrorRed, guardarDatos, leerDatos, encolar, pendientes, enviarPendientes } from "@/lib/offline";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import PedidoUnidad from "@/components/PedidoUnidad";
import RecorridoInterno from "@/components/RecorridoInterno";
import { nombrePunto, lugarTexto, cargaTexto, horaTexto, detalleParada } from "@/lib/pedidosInternos";
import { supabase } from "@/lib/supabaseClient";
import { confirmar } from "@/lib/confirmar";
import { fmtFecha, fmtNum, friendlyError, fmtDocChofer } from "@/lib/util";
import { tieneUnidad, lineasConDestino } from "@/lib/pedidosPortal";
import { agrupar, usePlegados, usePref, CabeceraGrupo, BarraGrupos } from "@/components/GruposPlegables";

export default function MisPedidosPage() {
  return <AuthGuard roles={["transportista"]}>{(profile) => <MisPedidos profile={profile} />}</AuthGuard>;
}

const pat = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const lugar = (l) => [l.localidad, l.provincia].filter(Boolean).join(", ") || l.domicilio || "";
const corto = (n) => String(n || "").split("|")[0].replace(/^(DEP[OÓ]SITO|PLANTA|ESTANCIA)\s+/i, "").replace(/["“”]/g, "").trim();
const ORDENES = { carga_desc: "Fecha de carga (más recientes arriba)", carga: "Fecha de carga (más viejas arriba)", numero: "Número de orden", estado: "Pendientes primero", transporte: "Transporte" };
const PESO = { asignado: 0, falta: 1, aceptado: 2, en_viaje: 3, rechazado: 4, finalizado: 5, cancelado: 6 };
const inp = "w-full border border-stone-300 rounded-md px-3 py-2 text-[15px] sm:text-sm bg-white";

function MisPedidos({ profile }) {
  const sv = !!profile.solo_lectura; // usuario de solo vista: ve todo, no modifica nada
  const [lista, setLista] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null); // { id, modo: "aceptar"|"rechazar", ... }
  const [ver, setVer] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [plantasD, setPlantasD] = useState([]);
  const [misT, setMisT] = useState([]); // razones sociales del usuario
  useEffect(() => { supabase.rpc("mis_transportes").then(({ data }) => setMisT(data || [])); }, []);
  const eligeRS = misT.length > 1;
  const [misChoferes, setMisChoferes] = useState([]); // choferes guardados de mis razones sociales
  useEffect(() => { supabase.rpc("mis_choferes").then(({ data, error: e }) => { if (!e) setMisChoferes(data || []); }); }, []);
  const [orden, setOrden] = useState(() => { try { return localStorage.getItem("misPedidosOrden2") || "carga_desc"; } catch { return "carga_desc"; } });

  const [viajes, setViajes] = useState({}); // viajes compartidos (mismo camión)
  const [guardadoA, setGuardadoA] = useState(null); // sin señal: hora de los datos guardados
  const [factA, setFactA] = useState({}); // pedido → a quién facturar (subsidiaria)
  const cargar = useCallback(async () => {
    let r0; try { r0 = await supabase.rpc("mis_pedidos"); } catch (x) { r0 = { error: x }; }
    const { data, error: e } = r0;
    setCargando(false);
    if (e) {
      const g = leerDatos(`p:${profile.id}`);
      if (esErrorRed(e) && g) { setLista(g.datos.lista || []); setMarcas(g.datos.marcas || { marcas: [], fotos: [] }); setGuardadoA(g.at); return; }
      return setError(esErrorRed(e) ? "Sin señal. Probá de nuevo cuando tengas señal." : friendlyError(e));
    }
    setGuardadoA(null);
    setLista(data || []);
    guardarDatos(`p:${profile.id}`, { lista: data || [], marcas: leerDatos(`p:${profile.id}`)?.datos?.marcas || { marcas: [], fotos: [] } });
    cargarViajes(supabase).then(setViajes);
    // A quién facturar cada pedido (si falta la migración, no rompe)
    const idsTodos = (data || []).map((x) => x.pedido?.id).filter(Boolean);
    if (idsTodos.length) supabase.rpc("mis_facturar_a", { p_pedidos: idsTodos }).then(({ data: fa, error: ef }) => { if (!ef) setFactA(Object.fromEntries((fa || []).map((r) => [r.pedido_id, r.facturar_a]))); });
    // Remitos conformados que ya subió (si falta la migración, no rompe)
    supabase.rpc("mis_conformes_entrega").then(({ data: cs, error: e2 }) => {
      if (e2) return;
      const m = {};
      for (const c of cs || []) (m[c.pedido_id] ||= []).push({ ...c, subido_por_nombre: c.subido_por, subido_por: undefined });
      setConfEnt(m);
    });
    // Marcas por parada (seguimiento del viaje)
    const idsP = (data || []).filter((x) => x.pedido?.estado === "aceptado").map((x) => x.pedido.id);
    if (idsP.length) supabase.rpc("marcas_viajes", { p_pedidos: idsP }).then(({ data: mv, error: e3 }) => { if (!e3 && mv) { setMarcas(mv); guardarDatos(`p:${profile.id}`, { lista: data || [], marcas: mv }); } });
    // Traslados: datos de la planta de destino (para mostrar a dónde va)
    const ids = [...new Set((data || []).map((x) => x.orden?.planta_destino_id).filter(Boolean))];
    if (ids.length) supabase.from("plantas").select("*").in("id", ids).then(({ data: pl }) => setPlantasD(pl || []));
  }, [profile.id]);
  // Sin señal: marcas y fotos por parada quedan guardadas en el celular y se mandan solas al volver la señal
  const scope = `p:${profile.id}`;
  const [pend, setPend] = useState([]);
  const refrescarCola = useCallback(async () => setPend(await pendientes(`p:${profile.id}`)), [profile.id]);
  const sincronizar = useCallback(async () => {
    const xs = await pendientes(`p:${profile.id}`);
    if (!xs.length) { setPend([]); return; }
    const r = await enviarPendientes(`p:${profile.id}`);
    await refrescarCola();
    if (r.errores.length) setError(`No se pudo registrar: ${r.errores.join(" · ")}`);
    if (r.enviados || r.errores.length) cargar();
  }, [profile.id, cargar, refrescarCola]);
  useEffect(() => { registrarSW(); cargar(); sincronizar(); }, [cargar, sincronizar]);
  useEffect(() => {
    const on = () => sincronizar();
    window.addEventListener("online", on);
    const t = setInterval(() => { if (navigator.onLine) sincronizar(); }, 30000);
    return () => { window.removeEventListener("online", on); clearInterval(t); };
  }, [sincronizar]);
  const sinSenal = () => (typeof navigator !== "undefined" && navigator.onLine === false) || pend.length > 0;

  const exportar = async () => {
    const XLSX = await import("xlsx");
    const filas = lista.map((x) => {
      const { pedido: p, orden: o } = x;
      const pi = x.tipo === "interno" ? x.interno : null;
      const ls = lineasConDestino(o, x.lineas, plantasD);
      return {
        "N°": o.numero, Tipo: pi ? "Interno" : o.modalidad === "traslado" ? "Traslado" : "Despacho", Estado: { asignado: "Para responder", falta: "Falta la unidad", aceptado: "Programado", en_viaje: "En viaje", finalizado: "Entregado", rechazado: "Rechazado", cancelado: "Cancelado por Stine" }[est(x)] || est(x),
        "Fecha de carga": o.fecha_carga ? fmtFecha(o.fecha_carga) : "",
        Carga: pi ? nombrePunto(pi.carga) : [...new Set(ls.map((l) => corto(l.planta_nombre)).filter(Boolean))].join(" / "),
        Destino: pi ? nombrePunto(pi.descarga) : [...new Set(ls.map(lugar).filter(Boolean))].join(" / "),
        Unidades: pi ? "" : ls.reduce((a, l) => a + Number(l.cantidad || 0), 0),
        Kg: pi ? "" : Math.round(ls.reduce((a, l) => a + Number(l.kilos || 0), 0)),
        "Tipo de unidad": o.tipo_unidad || "", Transporte: x.transporte || "", Chofer: o.chofer?.nombre || "", Chasis: o.chasis || "", Acoplado: o.acoplado || "",
        "Facturar a": factA[p.id] || "",
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Pedidos");
    XLSX.writeFile(wb, `Mis pedidos ${new Date().toLocaleDateString("es-AR").replace(/\//g, "-")}.xlsx`);
  };
  const est = (x) => (x.orden.estado === "cancelada" ? "cancelado" : x.pedido.entrega_at ? "finalizado" : x.pedido.salida_at ? "en_viaje"
    : x.pedido.estado === "aceptado" ? (tieneUnidad(x.pedido, x.orden) ? "aceptado" : "falta") : x.pedido.estado);
  const [confEnt, setConfEnt] = useState({}); // pedido_id -> remitos conformados subidos
  const [marcas, setMarcas] = useState({ marcas: [], fotos: [] }); // seguimiento parada por parada
  const pendM = pend.flatMap((it) => (it.marcas || []).map((m) => ({ ...m, pendiente: true })));
  const pendF = pend.flatMap((it) => (it.fotos || []).map((f) => ({ ...f, pendiente: true })));
  const marcasDe = (id) => [...marcas.marcas.filter((m) => m.pedido_id === id), ...pendM.filter((m) => m.pedido_id === id && !marcas.marcas.some((y) => y.pedido_id === id && y.parada === m.parada && y.evento === m.evento))];
  const fotoRef = useRef(null);
  const fotoPara = useRef(null);
  const segDe = (x, puede) => ({
    marcas: marcasDe(x.pedido.id),
    fotos: [...marcas.fotos, ...pendF].filter((f) => f.pedido_id === x.pedido.id),
    puedeMarcar: puede,
    onMarcar: async (paso, evento, ndesc) => {
      setError("");
      if (evento === "deshacer" && sinSenal()) return setError("Para deshacer una marca hace falta señal (y que se hayan enviado las guardadas).");
      const at = new Date().toISOString();
      const args = { p_at: at, p_pedido: x.pedido.id, p_parada: paso.clave, p_nombre: paso.nombre, p_tipo: paso.tipo, p_evento: evento, p_descargas: ndesc };
      const item = { tipo: "rpc", fn: "marcar_parada_con_hora", args, desc: paso.nombre, marcas: [{ pedido_id: x.pedido.id, parada: paso.clave, evento, at }] };
      const guardar = async () => { await encolar({ scope, ...item }); await refrescarCola(); };
      if (evento !== "deshacer" && sinSenal()) return guardar();
      let r; try { r = await supabase.rpc(item.fn, args); } catch (z) { r = { error: z }; }
      if (r.error && evento !== "deshacer" && esErrorRed(r.error)) return guardar();
      if (r.error) setError(friendlyError(r.error)); else cargar();
    },
    onFoto: (paso) => { fotoPara.current = { pedido_id: x.pedido.id, paso }; fotoRef.current?.click(); },
  });
  const subirFotoParada = async (files) => {
    const d = fotoPara.current; fotoPara.current = null;
    if (!d || !files?.length) return;
    for (const f0 of files) {
      const dest = { tipo: "entrega", pedido_id: d.pedido_id, parada: d.paso.clave, parada_nombre: d.paso.nombre };
      const f = await comprimirImagen(f0);
      const item = { tipo: "foto", destino: dest, blob: f, nombre: f0.name || f.name || "foto.jpg", mime: f.type, desc: "Foto del remito", fotos: [{ pedido_id: d.pedido_id, parada: d.paso.clave }] };
      if (sinSenal()) { await encolar({ scope, ...item }); continue; }
      const r = await subirConforme(dest, f);
      if (r.error && esErrorRed(r.error)) { await encolar({ scope, ...item }); continue; }
      if (r.error) { setError(r.error); break; }
    }
    await refrescarCola();
    if (fotoRef.current) fotoRef.current.value = "";
    cargar();
  };
  const [recordar, setRecordar] = useState(null); // pedido recién entregado: recordarle el remito conformado
  const [cierre, setCierre] = useState(null); // { id, remito, cpe, km, kg_descargados } (internos, al marcar "Entregué")
  const viaje = async (id, paso, datos) => {
    setError("");
    setGuardando(true);
    const { error: e } = await supabase.rpc("marcar_viaje", { p_pedido: id, p_paso: paso, p_datos: datos || {} });
    setGuardando(false);
    if (e) return setError(friendlyError(e));
    setCierre(null);
    if (paso === "entrega") { setRecordar(id); setAbiertos((s0) => new Set([...s0, id])); }
    cargar();
  };
  const varios = new Set(lista.map((x) => x.pedido.transportista_id)).size > 1;
  // Tablero: cantidades por estado y próximas cargas
  const [filtro, setFiltro] = useState(null); // null | estado | "hoy" | "manana" | "atrasadas" | id de razón social
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const manana = new Date(new Date(`${hoy}T12:00:00-03:00`).getTime() + 864e5).toISOString().slice(0, 10);
  const activos = (x) => !["rechazado", "cancelado", "finalizado"].includes(est(x));
  const pasa = (x, f) =>
    !f ? true
    : f === "hoy" ? activos(x) && x.orden.fecha_carga === hoy
    : f === "manana" ? activos(x) && x.orden.fecha_carga === manana
    : f === "atrasadas" ? ["asignado", "falta"].includes(est(x)) && x.orden.fecha_carga && x.orden.fecha_carga < hoy
    : f.startsWith("t:") ? x.pedido.transportista_id === f.slice(2)
    : est(x) === f;
  const cuenta = (f) => lista.filter((x) => pasa(x, f)).length;
  const porRS = useMemo(() => {
    const m = new Map();
    for (const x of lista) {
      const k = x.pedido.transportista_id;
      if (!m.has(k)) m.set(k, { id: k, nombre: x.transporte, total: 0, pend: 0 });
      const o = m.get(k); o.total++; if (["asignado", "falta"].includes(est(x))) o.pend++;
    }
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [lista]);
  const claveVj = (x) => (x.pedido.orden_id ? `o:${x.pedido.orden_id}` : `i:${x.pedido.interno_id}`);
  // Unidades y kg de un pedido (lo pendiente; si ya está todo remitido, lo pedido)
  const cargaDe = (x) => {
    if (x.tipo === "interno") return { u: 0, kg: 0 };
    const ls = lineasConDestino(x.orden, x.lineas, plantasD);
    const base = ls.some((l) => Number(l.saldo) > 0) ? ls.filter((l) => Number(l.saldo) > 0) : ls;
    return { u: base.reduce((a, l) => a + Number(l.cantidad || 0), 0), kg: base.reduce((a, l) => a + Number(l.kilos || 0), 0) };
  };
  const ordenada = useMemo(() => {
    const num = (v) => String(v || "").replace(/\d+/g, (d) => d.padStart(8, "0"));
    const k = (x) => orden === "numero" ? num(x.orden.numero) : orden === "estado" ? `${PESO[est(x)]}${x.orden.fecha_carga || "9999"}` : orden === "transporte" ? `${x.transporte || ""}${x.orden.fecha_carga || "9999"}` : x.orden.fecha_carga || "9999";
    const out = [...lista].sort((a, b) => k(a).localeCompare(k(b)) || num(a.orden.numero).localeCompare(num(b.orden.numero)));
    const f = (orden === "carga_desc" ? out.reverse() : out).filter((x) => pasa(x, filtro));
    // Los pedidos de un mismo viaje (mismo camión) van juntos, donde aparece el primero
    const res = [], usados = new Set();
    for (const x of f) {
      if (usados.has(x)) continue;
      const vj = viajes[claveVj(x)];
      const herm = vj ? f.filter((y) => viajes[claveVj(y)]?.viaje === vj.viaje) : [x];
      herm.forEach((h) => { usados.add(h); res.push(h); });
    }
    return res;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, orden, filtro, viajes]);
  const [abiertos, setAbiertos] = useState(() => new Set());
  const abrir = (id) => setAbiertos((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ETQ_EST = { asignado: "Para responder", falta: "Falta la unidad", aceptado: "Programados", en_viaje: "En viaje", rechazado: "Rechazados", finalizado: "Entregados", cancelado: "Cancelados por Stine" };
  const [agruparPor, setAgruparPor] = usePref("misPedidosAgrupar", "fecha");
  const pl = usePlegados("misPedidosPlegados");
  const grupos = useMemo(() => {
    if (agruparPor === "fecha" && !["carga", "carga_desc"].includes(orden)) return [{ k: "", t: "", xs: ordenada }];
    return agrupar(ordenada, agruparPor, { fechaDe: (x) => x.orden.fecha_carga, estadoDe: (x) => [est(x), ETQ_EST[est(x)] || est(x), PESO[est(x)] ?? 9] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordenada, agruparPor, orden]);
  const cambiarOrden = (v) => { setOrden(v); try { localStorage.setItem("misPedidosOrden2", v); } catch {} };

  const abrirUnidad = (x) => setForm({ id: x.pedido.id, modo: "unidad", nombre: x.orden.chofer?.nombre || "", doc: x.orden.chofer?.dni || "", tel: x.orden.chofer?.telefono || "", soloDni: /^\d{7,8}$/.test(x.orden.chofer?.dni || ""), chasis: x.orden.chasis || "", acoplado: x.orden.acoplado || "", tipo: x.pedido.tipo_equipo || x.orden.tipo_unidad || "", rs: x.pedido.transportista_id });
  // Si el chofer ya está cargado (por CUIL/DNI), completa nombre y celular
  const completarChofer = async (doc) => {
    if (!/^(\d{11}|\d{7,8})$/.test(doc)) return;
    const { data } = await supabase.from("choferes").select("nombre, telefono").eq("dni", doc).maybeSingle();
    if (data) setForm((f0) => (f0 && f0.doc === doc ? { ...f0, nombre: f0.nombre || data.nombre || "", tel: f0.tel || data.telefono || "" } : f0));
  };
  const responder = async (args) => {
    setError("");
    setGuardando(true);
    const { error: e } = await supabase.rpc("responder_pedido", args);
    setGuardando(false);
    if (e) return setError(friendlyError(e));
    setForm(null);
    cargar();
  };
  const aceptar = (x) => (eligeRS ? setForm({ id: x.pedido.id, modo: "aceptar", rs: x.pedido.transportista_id }) : responder({ p_pedido: x.pedido.id, p_acepta: true }));
  const enviar = async () => {
    if (form.modo === "unidad" && !String(form.tel || "").replace(/\D/g, "") && !(await confirmar("No cargaste el celular del chofer. Recordá compartirlo con Logística.", { aceptar: "Seguir sin celular", cancelar: "Cargar el celular" }))) return;
    return form.modo === "rechazar"
      ? responder({ p_pedido: form.id, p_acepta: false, p_motivo: form.motivo || "" })
      : form.modo === "aceptar"
      ? responder({ p_pedido: form.id, p_acepta: true, p_transportista: form.rs || null })
      : responder({ p_pedido: form.id, p_acepta: true, p_chofer_nombre: form.nombre, p_chofer_doc: form.doc, p_chasis: form.chasis, p_acoplado: form.acoplado, p_tipo_equipo: form.tipo, p_chofer_tel: form.tel || "", ...(eligeRS ? { p_transportista: form.rs || null } : {}) });
  };
  const selRS = (f) => eligeRS && (
    <div className="sm:col-span-2">
      <label className="campo-etiqueta">Razón social con la que hacés el viaje</label>
      <select value={f.rs || ""} onChange={(e) => setForm({ ...f, rs: e.target.value })} className={inp}>
        {misT.map((t) => <option key={t.id} value={t.id}>{t.nombre}{t.cuit ? ` · CUIT ${t.cuit}` : ""}</option>)}
      </select>
    </div>
  );

  return (
    <NavBar profile={profile}>
      {sv && <div className="mx-3 md:mx-6 mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[13px] text-sky-900">👁 Usuario de <b>solo vista</b>: ves los pedidos y viajes, pero no podés aceptar, cargar unidades ni marcar nada.</div>}
      {(guardadoA || pend.length > 0) && (
        <div className="mx-3 md:mx-6 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 space-y-1">
          {guardadoA && <div>📶 <b>Sin señal.</b> Mostrando lo guardado a las {new Date(guardadoA).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}. Podés marcar las paradas igual: se guarda en el celular.</div>}
          {pend.length > 0 && <div>⏳ <b>{pend.length === 1 ? "1 marca/foto" : `${pend.length} marcas/fotos`} por enviar.</b> Se mandan solas cuando vuelve la señal, con la hora en que las marcaste. <button type="button" onClick={sincronizar} className="underline">Reintentar ahora</button></div>}
        </div>
      )}
      <input ref={fotoRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => subirFotoParada([...e.target.files])} />
      <div className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <header>
          <div className="flex items-center gap-2">
            <h1 className="text-[20px] sm:text-[22px] font-semibold text-stone-900">Mis pedidos de unidad</h1>
            <a href="/mis-viajes" className="ml-auto px-3 py-1.5 rounded-md border border-stone-300 text-stone-700 text-[13px] bg-white">Historial de viajes</a>
            {lista.length > 0 && <button type="button" onClick={exportar} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 text-[13px] bg-white">Exportar Excel</button>}
          </div>
          <details className="text-stone-500 text-[13px] mt-0.5"><summary className="cursor-pointer select-none">¿Cómo funciona?</summary><p className="mt-1">Tocá cada viaje para ver el detalle. Revisá el recorrido y la carga, y <b>aceptá</b> o <b>rechazá</b> (con motivo). El chofer, las patentes y el tipo de equipo los podés cargar al aceptar o más tarde.</p></details>
        </header>
        {lista.length > 0 && (
          <section className="space-y-2">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {[
                ["asignado", "Para responder", "Aceptá o rechazá", "border-amber-300 bg-amber-50 text-amber-900"],
                ["falta", "Falta la unidad", "Cargá chofer y patentes", "border-lime-300 bg-lime-50 text-lime-900"],
                ["aceptado", "Programados", "Con unidad · marcá “Salí”", "border-emerald-300 bg-emerald-50 text-emerald-900"],
                ["en_viaje", "En viaje", "Marcá “Entregué”", "border-indigo-300 bg-indigo-50 text-indigo-900"],
                ["finalizado", "Entregados", "Últimos 7 días (los anteriores, en Historial de viajes)", "border-stone-300 bg-white text-stone-700"],
                ["rechazado", "Rechazados", "Por vos", "border-stone-300 bg-white text-stone-700"],
              ].map(([k, t, sub, cls]) => (
                <button key={k} onClick={() => setFiltro(filtro === k ? null : k)} title={sub} className={`text-left rounded-lg border px-2.5 py-2 ${cls} ${filtro === k ? "ring-2 ring-offset-1 ring-stone-700" : ""}`}>
                  <div className="text-[22px] leading-none font-semibold">{cuenta(k)}</div>
                  <div className="text-[12px] font-medium mt-1 leading-tight">{t}</div>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 text-[13px]">
              {[["atrasadas", "Atrasados sin resolver", "border-red-300 text-red-700"], ["hoy", "Cargan hoy", "border-stone-300 text-stone-700"], ["manana", "Cargan mañana", "border-stone-300 text-stone-700"]].map(([k, t, cls]) => (
                <button key={k} onClick={() => setFiltro(filtro === k ? null : k)} className={`rounded-full border bg-white px-3 py-1 ${cls} ${filtro === k ? "ring-2 ring-stone-700" : ""}`}>{t}: <b>{cuenta(k)}</b></button>
              ))}
              {porRS.length > 1 && porRS.map((t) => (
                <button key={t.id} onClick={() => setFiltro(filtro === `t:${t.id}` ? null : `t:${t.id}`)} className={`rounded-full border border-stone-300 bg-stone-50 px-3 py-1 text-stone-700 ${filtro === `t:${t.id}` ? "ring-2 ring-stone-700" : ""}`}>{t.nombre}: <b>{t.total}</b>{t.pend ? <span className="text-amber-700"> · {t.pend} pendientes</span> : null}</button>
              ))}
              {filtro && <button onClick={() => setFiltro(null)} className="px-2 py-1 text-sky-700 underline">Ver todos ({lista.length})</button>}
            </div>
          </section>
        )}
        {filtro && !ordenada.length && <div className="panel p-4 text-sm text-stone-500">No hay pedidos con ese filtro.</div>}
        {lista.length > 1 && (
          <label className="text-[13px] text-stone-500 flex items-center gap-1.5">Ordenar por
            <select value={orden} onChange={(e) => cambiarOrden(e.target.value)} className="border border-stone-300 rounded-md px-2 py-1.5 text-[14px] sm:text-[13px] bg-white text-stone-800">
              {Object.entries(ORDENES).filter(([k]) => k !== "transporte" || varios).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
        )}
        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {cargando && <div className="text-sm text-stone-500">Cargando…</div>}
        {!cargando && !lista.length && !error && <div className="panel p-5 text-sm text-stone-500">No tenés pedidos pendientes.</div>}

        {ordenada.length > 0 && <BarraGrupos por={agruparPor} setPor={setAgruparPor} grupos={grupos.filter((g) => g.k)} pl={pl} />}
        {ordenada.length > 0 && <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
          {grupos.map((gr) => (
          <div key={gr.k || "todo"}>
          {gr.k && <CabeceraGrupo g={gr} plegado={pl.plegados.has(gr.k)} onClick={() => pl.alternar(gr.k)} />}
          {!(gr.k && pl.plegados.has(gr.k)) && gr.xs.map((x, ix) => {
            const { pedido: p, orden: o } = x;
            // Viaje compartido: los pedidos del mismo camión van juntos; se responde y se carga la unidad en el primero
            const vjX = viajes[claveVj(x)];
            const herm = vjX ? gr.xs.filter((y) => viajes[claveVj(y)]?.viaje === vjX.viaje) : [];
            const enViaje = herm.length > 1;
            const lider = enViaje && herm[0] === x;
            const seguidor = enViaje && !lider;
            const ultimoVj = enViaje && herm[herm.length - 1] === x;
            const pi = x.tipo === "interno" ? x.interno : null;
            const ls = lineasConDestino(o, x.lineas, plantasD);
            const base = ls.some((l) => Number(l.saldo) > 0) ? ls.filter((l) => Number(l.saldo) > 0) : ls;
            const u = base.reduce((a, l) => a + Number(l.cantidad || 0), 0);
            const kg = base.reduce((a, l) => a + Number(l.kilos || 0), 0);
            const deps = [...new Set(base.map((l) => corto(l.planta_nombre)).filter(Boolean))];
            const dest = [...new Set(base.map(lugar).filter(Boolean))];
            const e = est(x);
            const etq = { aceptado: ["Programado", "bg-emerald-100 text-emerald-800"], falta: ["Falta la unidad", "bg-lime-100 text-lime-800"], rechazado: ["Rechazado", "bg-red-100 text-red-700"],
              en_viaje: ["En viaje", "bg-indigo-100 text-indigo-800"], finalizado: ["Entregado", "bg-stone-200 text-stone-700"], cancelado: ["CANCELADO por Stine", "bg-red-600 text-white"] }[e] || ["Para responder", "bg-amber-100 text-amber-800"];
            const cerrado = ["en_viaje", "finalizado", "cancelado"].includes(e);
            const f = form?.id === p.id ? form : null;
            const ab = abiertos.has(p.id) || !!f || cierre?.id === p.id;
            const fc = o.fecha_carga;
            const atras = fc && fc < hoy && ["asignado", "falta"].includes(e);
            const fechaTxt = (!fc ? "" : fc === hoy ? "HOY" : fc === manana ? "Mañana" : fmtFecha(fc)) + (o.hora_presentacion ? ` ${String(o.hora_presentacion).slice(0, 5)}` : "");
            const desde = pi ? nombrePunto(pi.carga) : (deps[0] || "—") + (deps.length > 1 ? ` +${deps.length - 1}` : "");
            const hasta = pi ? nombrePunto(pi.descarga) + ((pi.paradas || []).length ? ` (+${pi.paradas.length} parada${pi.paradas.length > 1 ? "s" : ""})` : "") : (dest[0] || "—") + (dest.length > 1 ? ` +${dest.length - 1}` : "");
            const cargaCorta = pi ? cargaTexto(pi) : `${fmtNum(u)} u.${kg ? ` · ${fmtNum(Math.round(kg))} kg` : ""}`;
            const barra = e === "asignado" ? "border-l-amber-400" : e === "falta" ? "border-l-lime-500" : e === "aceptado" ? "border-l-emerald-500" : e === "en_viaje" ? "border-l-indigo-500" : e === "cancelado" ? "border-l-red-500" : "border-l-transparent";
            const tot = lider ? herm.reduce((a, y) => { const c = cargaDe(y); return { u: a.u + c.u, kg: a.kg + c.kg }; }, { u: 0, kg: 0 }) : null;
            return (
              <div key={p.id} className={enViaje ? `bg-indigo-50/40 ${ultimoVj ? "border-b-2 border-indigo-300" : ""}` : ""}>
              {lider && (
                <div className="border-t-2 border-indigo-300 bg-indigo-50 px-3 py-2">
                  <div className="text-[14.5px] font-bold text-indigo-900">🚛 1 camión · {herm.length} órdenes: {herm.map((y) => y.orden.numero).join(" + ")}</div>
                  <div className="text-[13px] text-indigo-900">Carga total: <b>{fmtNum(tot.u)} u.{tot.kg ? ` · ${fmtNum(Math.round(tot.kg))} kg` : ""}</b></div>
                  <div className="text-[12.5px] text-indigo-800">Va todo en el mismo camión: un solo equipo y un solo chofer. Respondé y cargá la unidad en {o.numero} (la primera): vale para todas.</div>
                  {vjX.otros.length + 1 > herm.length && <div className="text-[12px] text-amber-800">Hay {vjX.otros.length + 1 - herm.length} orden(es) más de este camión que no se ven con el filtro actual.</div>}
                </div>
              )}
              <div className={`border-b border-stone-100 border-l-4 ${barra} ${ab ? "bg-stone-50/70" : ""}`}>
                <button type="button" onClick={() => abrir(p.id)} className="w-full text-left px-3 py-2.5 active:bg-stone-100 hover:bg-emerald-50/40 flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <b className="text-[15px] shrink-0">{o.numero}</b>
                      <span className={`text-[11px] font-medium rounded px-1.5 py-0.5 truncate ${etq[1]}`}>{etq[0]}</span>
                      {pi && <span className="shrink-0 text-[10.5px] rounded px-1 py-px bg-teal-100 text-teal-800">Interno</span>}
                      {o.modalidad === "traslado" && <span className="shrink-0 text-[10.5px] rounded px-1 py-px bg-violet-100 text-violet-800">Traslado</span>}
                      {!enViaje && viajes[p.orden_id ? `o:${p.orden_id}` : `i:${p.interno_id}`] && <span title={tituloViaje(viajes[p.orden_id ? `o:${p.orden_id}` : `i:${p.interno_id}`]) + ". Lo que respondas o cargues en uno vale para todos."} className="shrink-0 text-[10.5px] rounded px-1 py-px bg-indigo-100 text-indigo-800 truncate">{textoViaje(viajes[p.orden_id ? `o:${p.orden_id}` : `i:${p.interno_id}`])}</span>}
                      <span className={`ml-auto shrink-0 text-[13px] ${atras ? "text-red-700 font-semibold" : fc === hoy ? "text-emerald-700 font-semibold" : "text-stone-600"}`}>{fechaTxt}{pi ? horaTexto(pi) : ""}</span>
                    </div>
                    <div className="truncate text-[13.5px] text-stone-800 mt-0.5">{desde} <span className="text-stone-400">→</span> {hasta}</div>
                    <div className="truncate text-[12px] text-stone-500">{[cargaCorta, o.tipo_unidad, (varios || eligeRS) ? x.transporte : "", ["aceptado", "en_viaje"].includes(e) && o.chasis ? o.chasis : ""].filter(Boolean).join(" · ")}</div>
                    {(() => { const r = !["finalizado", "cancelado"].includes(e) && resumenSeguimiento(marcasDe(p.id)); return r ? <div className="truncate text-[12px] text-indigo-800">📍 {r.texto}{r.desc ? ` · ${r.desc} descarga${r.desc > 1 ? "s" : ""} hecha${r.desc > 1 ? "s" : ""}` : ""}</div> : null; })()}
                  </div>
                  <span className={`mt-1 text-stone-400 text-[11px] transition-transform ${ab ? "rotate-90" : ""}`}>▶</span>
                </button>
                {ab && (
                <div className="px-3 pb-3 space-y-2">
                <div className="text-[13.5px] rounded bg-stone-100 px-2 py-1 inline-block">Facturar a: <b>{factA[p.id] || "consultar a Logística"}</b></div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {o.fecha_carga && <span className="text-[13px] text-stone-700">Carga: <b>{fmtFecha(o.fecha_carga)}{pi ? horaTexto(pi) : o.hora_presentacion ? ` · presentarse ${String(o.hora_presentacion).slice(0, 5)} hs` : ""}</b></span>}
                  <span className="text-[13px] text-stone-500">{o.tipo_unidad || "unidad a definir"}</span>
                  {pi && <span className="text-[11px] font-medium rounded px-1.5 py-0.5 bg-teal-100 text-teal-800">Movimiento interno</span>}
                  {o.modalidad === "traslado" && <span className="text-[11px] font-medium rounded px-1.5 py-0.5 bg-violet-100 text-violet-800">Traslado</span>}
                  {(varios || eligeRS) && <span className="text-[12px] text-stone-600 bg-stone-100 rounded px-1.5 py-0.5">{p.estado === "aceptado" ? "Viaja con: " : ""}{x.transporte}</span>}
                </div>
                {pi ? (
                  <>
                    <div className="text-[13.5px]"><span className="text-stone-500">Carga en:</span> {nombrePunto(pi.carga)} <span className="text-stone-500">({lugarTexto(pi.carga)})</span></div>
                    {(pi.paradas || []).map((pa, i) => <div key={i} className="text-[13.5px]"><span className="text-stone-500">Parada {i + 1}{pa.accion ? ` (${pa.accion})` : ""}:</span> {nombrePunto(pa)} <span className="text-stone-500">({lugarTexto(pa)})</span>{detalleParada(pa) ? <span className="text-stone-600"> · {detalleParada(pa)}</span> : null}</div>)}
                    <div className="text-[13.5px]"><span className="text-stone-500">Descarga en:</span> {nombrePunto(pi.descarga)} <span className="text-stone-500">({lugarTexto(pi.descarga)})</span>{pi.descarga?.detalle ? <span className="text-stone-600"> · “{pi.descarga.detalle}”</span> : null}</div>
                    <div className="text-[13px] text-stone-700">{cargaTexto(pi) || "—"}</div>
                  </>
                ) : (
                  <>
                    <div className="text-[13.5px]"><span className="text-stone-500">Carga en:</span> {deps.join(" · ")}</div>
                    <div className="text-[13.5px]"><span className="text-stone-500">Destinos:</span> {dest.join(" · ")}</div>
                    <div className="text-[13px] text-stone-700">{fmtNum(u)} unidades{kg ? ` · ${fmtNum(Math.round(kg))} kg` : ""}</div>
                  </>
                )}
                {o.observaciones_deposito && <div className="text-[13px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{o.observaciones_deposito}</div>}
                {["aceptado", "en_viaje", "finalizado"].includes(e) && (
                  <div className="text-[13px] text-emerald-800">✓ Unidad: {o.chofer?.nombre || "—"}{o.chofer?.dni ? ` (${fmtDocChofer(o.chofer.dni)})` : ""}{o.chofer?.telefono ? ` · cel. ${o.chofer.telefono}` : ""} · {o.chasis || "—"} / {o.acoplado || "—"}{p.tipo_equipo ? ` · ${p.tipo_equipo}` : ""}</div>
                )}
                {e === "falta" && <div className="text-[13px] text-lime-800">Aceptado. Cuando tengas la unidad, cargá el chofer y las patentes.</div>}
                {p.estado === "rechazado" && <div className="text-[13px] text-red-700">Rechazado: {p.motivo_rechazo}</div>}

                {e === "cancelado" && <div className="text-[13px] text-red-700">Stine canceló este pedido{pi?.motivo_cancelacion ? `: ${pi.motivo_cancelacion}` : ""}. No hace falta hacer el viaje.</div>}
                {p.salida_at && <div className="text-[12.5px] text-indigo-800">Salió {new Date(p.salida_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{p.entrega_at ? ` · entregado ${new Date(p.entrega_at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}</div>}
                {!sv && !f && !cierre && ["aceptado", "en_viaje"].includes(e) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {e === "aceptado" && !seguidor && <button disabled={guardando} onClick={() => viaje(p.id, "salida")} className="px-3 py-2 rounded-md bg-indigo-700 text-white text-[14px] font-medium disabled:opacity-60">Salí (en viaje)</button>}
                    {e === "en_viaje" && <button disabled={guardando} onClick={() => (pi ? setCierre({ id: p.id, remito: pi.remito || "", cpe: pi.cpe || "", km: pi.km ?? "", kg_descargados: pi.kg_descargados ?? "" }) : viaje(p.id, "entrega"))} className="px-3 py-2 rounded-md bg-indigo-700 text-white text-[14px] font-medium disabled:opacity-60">Entregué</button>}
                    {e === "en_viaje" && <button disabled={guardando} onClick={() => viaje(p.id, "deshacer")} className="px-3 py-2 text-[13px] text-stone-500 underline">Deshacer “Salí”</button>}
                  </div>
                )}
                {!sv && !f && !cierre && !seguidor && ["aceptado", "en_viaje"].includes(e) && <LinkChofer pedidoId={p.id} numero={o.numero} fecha={o.fecha_carga} hora={pi ? pi.hora : o.hora_presentacion} chofer={o.chofer?.nombre} />}
                {!sv && (e === "en_viaje" || (e === "finalizado" && p.entrega_at && Date.now() - new Date(p.entrega_at).getTime() < 7 * 864e5)) && (e === "finalizado" || recordar === p.id || (confEnt[p.id] || []).length > 0) && (
                  <SubirConformeEntrega pedidoId={p.id} lista={confEnt[p.id] || []} recordar={recordar === p.id} onListo={cargar} onDespues={() => setRecordar(null)}
                    puedeBorrar={(c) => c.created_at && new Date(c.created_at).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }) === hoy} />
                )}
                {cierre?.id === p.id && (
                  <div className="rounded-md border border-indigo-200 bg-indigo-50/50 p-3 space-y-2">
                    <div className="text-[13px] text-stone-700">Datos del viaje (si los tenés; se pueden pasar después a Logística).</div>
                    <div className="grid gap-2 grid-cols-2">
                      <div><label className="campo-etiqueta">Remito</label><input value={cierre.remito} onChange={(ev) => setCierre({ ...cierre, remito: ev.target.value.toUpperCase() })} className={inp} /></div>
                      <div><label className="campo-etiqueta">CPE</label><input value={cierre.cpe} onChange={(ev) => setCierre({ ...cierre, cpe: ev.target.value.toUpperCase() })} className={inp} /></div>
                      <div><label className="campo-etiqueta">Km</label><input inputMode="decimal" value={cierre.km} onChange={(ev) => setCierre({ ...cierre, km: ev.target.value.replace(/[^\d.,]/g, "") })} className={inp} /></div>
                      <div><label className="campo-etiqueta">Kg descargados</label><input inputMode="decimal" value={cierre.kg_descargados} onChange={(ev) => setCierre({ ...cierre, kg_descargados: ev.target.value.replace(/[^\d.,]/g, "") })} className={inp} /></div>
                    </div>
                    <div className="flex gap-2">
                      <button disabled={guardando} onClick={() => viaje(p.id, "entrega", { remito: cierre.remito, cpe: cierre.cpe, km: String(cierre.km), kg_descargados: String(cierre.kg_descargados) })} className="px-3 py-2 rounded-md bg-indigo-700 text-white text-[14px] font-medium disabled:opacity-60">Confirmar entrega</button>
                      <button onClick={() => setCierre(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
                    </div>
                  </div>
                )}
                {sv && !cerrado && <button onClick={() => setVer(ver === p.id ? null : p.id)} className="px-1 text-[13px] text-sky-700 underline">{ver === p.id ? "Ocultar recorrido" : "Ver recorrido y carga"}</button>}
                {seguidor && !cerrado && <div className="text-[13px] text-indigo-900 bg-indigo-50 border border-indigo-200 rounded px-2 py-1">Va en el mismo camión que {herm[0].orden.numero}: la respuesta, la unidad y el link del chofer se cargan ahí y valen para esta también.</div>}
                {!sv && !f && !cerrado && seguidor && <button onClick={() => setVer(ver === p.id ? null : p.id)} className="px-1 text-[13px] text-sky-700 underline">{ver === p.id ? "Ocultar recorrido" : "Ver recorrido y carga"}</button>}
                {!sv && !f && !cerrado && !seguidor && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {p.estado !== "aceptado" && <button disabled={guardando} onClick={() => aceptar(x)} className="px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">Aceptar</button>}
                    <button onClick={() => abrirUnidad(x)} className={`px-3 py-2 rounded-md text-[14px] font-medium ${e === "falta" ? "bg-emerald-700 text-white" : "border border-emerald-600 text-emerald-800 bg-white"}`}>{e === "aceptado" ? "Cambiar la unidad" : p.estado === "aceptado" ? "Cargar la unidad" : "Aceptar y cargar la unidad"}</button>
                    {p.estado !== "rechazado" && <button onClick={() => setForm({ id: p.id, modo: "rechazar", motivo: "" })} className="px-3 py-2 rounded-md border border-stone-300 bg-white text-[14px]">Rechazar</button>}
                    <button onClick={() => setVer(ver === p.id ? null : p.id)} className="px-3 py-2 text-[13.5px] text-sky-700 underline">{ver === p.id ? "Ocultar recorrido" : ["aceptado", "en_viaje"].includes(e) ? "Recorrido · marcar paradas" : "Ver recorrido y carga"}</button>
                  </div>
                )}
                {f?.modo === "unidad" && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                    <div className="grid gap-2 sm:grid-cols-2">
                      {selRS(f)}
                      {misChoferes.length > 0 && (() => {
                        const propios = misChoferes.filter((c) => !f.rs || c.transportista_id === f.rs);
                        const opc = propios.length ? propios : misChoferes;
                        return (
                          <div className="sm:col-span-2">
                            <label className="campo-etiqueta">Elegir de mis choferes</label>
                            <select value="" onChange={(e) => { const c = opc.find((y) => y.chofer_id === e.target.value); if (c) setForm({ ...f, nombre: c.nombre || "", doc: c.dni || "", soloDni: /^\d{7,8}$/.test(c.dni || ""), tel: c.telefono || "", chasis: c.chasis || f.chasis, acoplado: c.acoplado || f.acoplado, tipo: c.tipo_equipo || f.tipo }); }} className={inp}>
                              <option value="">{f.nombre ? `Cambiar (ahora: ${f.nombre})…` : "Elegí un chofer guardado o completá abajo…"}</option>
                              {opc.map((c) => <option key={`${c.transportista_id}:${c.chofer_id}`} value={c.chofer_id}>{c.nombre}{c.chasis ? ` · ${c.chasis}` : ""}{c.acoplado ? ` / ${c.acoplado}` : ""}</option>)}
                            </select>
                          </div>
                        );
                      })()}
                      <div><label className="campo-etiqueta">Chofer (nombre y apellido)</label><input value={f.nombre} onChange={(e) => setForm({ ...f, nombre: e.target.value.toUpperCase() })} className={inp} /></div>
                      <div>
                        <label className="campo-etiqueta">{f.soloDni ? "DNI del chofer" : "CUIL del chofer"}</label>
                        <input value={f.doc} inputMode="numeric" onChange={(e) => { const doc = e.target.value.replace(/\D/g, "").slice(0, f.soloDni ? 8 : 11); setForm({ ...f, doc }); completarChofer(doc); }} placeholder={f.soloDni ? "7 u 8 dígitos" : "11 dígitos"} className={inp} />
                        <label className="mt-1 flex items-center gap-1.5 text-[12px] text-stone-600"><input type="checkbox" checked={f.soloDni} onChange={(e) => setForm({ ...f, soloDni: e.target.checked, doc: f.doc.slice(0, e.target.checked ? 8 : 11) })} /> Solo tengo el DNI</label>
                      </div>
                      <div className="sm:col-span-2"><label className="campo-etiqueta">Celular del chofer <span className="font-normal text-stone-400">(si lo tenés)</span></label><input value={f.tel || ""} type="tel" inputMode="tel" onChange={(e) => setForm({ ...f, tel: e.target.value.replace(/[^\d +()-]/g, "") })} placeholder="Con característica, ej. 3462 15 123456" className={inp} /></div>
                      <div><label className="campo-etiqueta">Patente chasis</label><input value={f.chasis} onChange={(e) => setForm({ ...f, chasis: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
                      <div><label className="campo-etiqueta">Patente acoplado</label><input value={f.acoplado} onChange={(e) => setForm({ ...f, acoplado: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
                      <div className="sm:col-span-2">
                        <label className="campo-etiqueta">Tipo de equipo</label>
                        <select value={f.tipo} onChange={(e) => setForm({ ...f, tipo: e.target.value })} className={inp}>
                          <option value="">Elegir…</option>
                          <OpcionesTipoUnidad actual={f.tipo} />
                        </select>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button disabled={guardando} onClick={enviar} className="px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{guardando ? "Guardando…" : "Confirmar"}</button>
                      <button onClick={() => setForm(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
                    </div>
                  </div>
                )}
                {f?.modo === "aceptar" && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                    <div className="grid gap-2 sm:grid-cols-2">{selRS(f)}</div>
                    <div className="flex gap-2">
                      <button disabled={guardando} onClick={enviar} className="px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{guardando ? "Guardando…" : "Aceptar"}</button>
                      <button onClick={() => setForm(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
                    </div>
                  </div>
                )}
                {f?.modo === "rechazar" && (
                  <div className="rounded-md border border-red-200 bg-red-50/50 p-3 space-y-2">
                    <label className="campo-etiqueta">Motivo del rechazo</label>
                    <input value={f.motivo} onChange={(e) => setForm({ ...f, motivo: e.target.value })} placeholder="Ej.: sin unidad disponible para esa fecha" className={inp} />
                    <div className="flex gap-2">
                      <button disabled={guardando} onClick={enviar} className="px-3 py-2 rounded-md bg-red-600 text-white text-[14px] font-medium disabled:opacity-60">Rechazar pedido</button>
                      <button onClick={() => setForm(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
                    </div>
                  </div>
                )}
                {cerrado && <button onClick={() => setVer(ver === p.id ? null : p.id)} className={e === "en_viaje" ? "px-3 py-2 rounded-md border border-indigo-600 text-indigo-800 text-[14px] font-medium" : "px-1 text-[13px] text-sky-700 underline"}>{ver === p.id ? "Ocultar recorrido" : e === "en_viaje" ? "Recorrido · marcar paradas" : "Ver recorrido"}</button>}
                {ver === p.id && (() => { const sg = !sv && p.estado === "aceptado" && tieneUnidad(p, o) ? segDe(x, !p.entrega_at) : null; return pi ? <RecorridoInterno pi={{ ...pi, transporte: x.transporte }} onCerrar={() => setVer(null)} seguimiento={sg} extra /> : <PedidoUnidad orden={o} lineas={x.lineas} plantas={plantasD} soloLectura onCerrar={() => setVer(null)} seguimiento={sg} />; })()}
                </div>
                )}
              </div>
              </div>
            );
          })}
          </div>
          ))}
        </div>}
      </div>
    </NavBar>
  );
}
