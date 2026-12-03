"use client";
// Movimientos: todos los viajes (órdenes a clientes, traslados y pedidos internos) para seguir los despachos
// y, más adelante, controlar la facturación de los transportes. Una fila por viaje.
import { ListaConformesEntrega } from "@/components/ConformeEntrega";
import { conformesEntregaDe, docsMovimientos } from "@/lib/conformes";
import DocsMovimiento from "@/components/DocsMovimiento";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, fmtNum, fmtDocChofer, friendlyError, norm } from "@/lib/util";
import { agrupar, usePlegados, usePref, CabeceraGrupo, BarraGrupos } from "@/components/GruposPlegables";

export default function MovimientosPage() {
  return <AuthGuard roles={["admin", "logistica", "consulta"]}>{(profile) => <Movimientos profile={profile} />}</AuthGuard>;
}

const TIPO = { cliente: ["Cliente", "bg-emerald-100 text-emerald-800"], traslado: ["Traslado", "bg-violet-100 text-violet-800"], interno: ["Interno", "bg-teal-100 text-teal-800"], suelto: ["Remito suelto", "bg-stone-200 text-stone-700"] };
// Estado del viaje (mismo criterio que Pedidos de unidad)
function estadoMov(x) {
  if (x.k === "r") return "suelto";
  const pu = x.pedido;
  if (x.k === "i") {
    if (x.interno_estado === "cancelado") return "cancelado";
    if (x.interno_estado === "pendiente") return "por_confirmar";
  } else {
    if (x.retira_cliente) return "retira";
    if (x.desestimado && !pu) return "desestimado";
  }
  if (pu?.entrega_at) return "finalizado";
  if (pu?.salida_at) return "en_ejecucion";
  if (x.k === "o" && x.orden_estado === "cerrada") return "despachada";
  if (!pu) return x.remitos?.length ? "remitida" : "sin_asignar";
  if (pu.estado === "aceptado") return pu.unidad_at || x.chasis ? "programado" : "falta_unidad";
  return pu.estado === "rechazado" ? "rechazado" : "asignado";
}
const ESTADO = {
  por_confirmar: ["Por confirmar", "bg-amber-100 text-amber-800"],
  sin_asignar: ["Sin asignar", "bg-orange-100 text-orange-800"],
  asignado: ["Esperando transporte", "bg-sky-100 text-sky-800"],
  rechazado: ["Rechazado", "bg-red-100 text-red-700"],
  falta_unidad: ["Falta la unidad", "bg-lime-100 text-lime-800"],
  programado: ["Programado", "bg-emerald-100 text-emerald-800"],
  en_ejecucion: ["En ejecución", "bg-indigo-100 text-indigo-800"],
  remitida: ["Con remitos (en curso)", "bg-emerald-50 text-emerald-800"],
  despachada: ["Despachada (orden cerrada)", "bg-stone-200 text-stone-700"],
  finalizado: ["Finalizado", "bg-stone-200 text-stone-700"],
  retira: ["Retira el cliente", "bg-stone-100 text-stone-600"],
  desestimado: ["Desestimado", "bg-stone-100 text-stone-500"],
  suelto: ["Remito suelto", "bg-stone-100 text-stone-600"],
  cancelado: ["Cancelado", "bg-stone-100 text-stone-500"],
};
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const cargaTxt = (x) => (x.k === "i"
  ? [x.carga?.tipo, x.carga?.kg ? `${fmtNum(x.carga.kg)} kg` : "", x.carga?.bolsas ? `${fmtNum(x.carga.bolsas)} bolsas` : "", x.carga?.pallets ? `${fmtNum(x.carga.pallets)} pallets` : ""].filter(Boolean).join(" · ")
  : [x.carga?.productos, x.carga?.unidades ? `${fmtNum(x.carga.unidades)} u.` : "", x.carga?.kg ? `${fmtNum(Math.round(x.carga.kg))} kg` : ""].filter(Boolean).join(" · "));
const remitosTxt = (x) => (x.remitos || []).map((r) => r.numero).join(", ");
// Camión: el de la orden / pedido; si no, el de los remitos
const camion = (x) => {
  const r = (x.remitos || []).find((y) => y.chasis) || {};
  return {
    transporte: x.transporte || x.pedido?.transporte || r.transporte || "",
    chofer: x.chofer?.nombre || r.chofer || "",
    doc: x.chofer?.dni ? fmtDocChofer(x.chofer.dni) : "",
    chasis: x.chasis || r.chasis || "",
    acoplado: x.acoplado || r.acoplado || "",
  };
};

function Movimientos({ profile }) {
  const [f, setF] = useState({ desde: "", hasta: "", tipo: "", estado: "", texto: "", subsidiaria: "" });
  const [rows, setRows] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const puedeEditar = ["admin", "logistica"].includes(profile.rol);
  const esAdmin = profile.rol === "admin";
  const [abiertos, setAbiertos] = useState(() => new Set());
  const abrir = (id) => setAbiertos((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const [listas, setListas] = useState([]);
  useEffect(() => { supabase.from("listas_contables").select("id, lista, nombre").eq("activo", true).order("nombre").then(({ data }) => setListas(data || [])); }, []);
  const [sel, setSel] = useState(new Set());
  const [lote, setLote] = useState({});
  const [edit, setEdit] = useState({}); // id -> datos en edición
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState(null);

  const [confEnt, setConfEnt] = useState({}); // pedido de unidad -> remitos conformados que subió el transporte
  const [docs, setDocs] = useState({}); // "k|id" -> documentación que adjuntó el Admin (remito conformado, CPE)
  const docsDe = (x) => docs[`${x.k}|${x.id}`] || [];
  const recargarDocs = () => docsMovimientos().then(setDocs).catch(() => {});
  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    const { data, error: e } = await supabase.rpc("movimientos", { p_desde: f.desde || null, p_hasta: f.hasta || null });
    setCargando(false);
    if (e) return setError(/movimientos/.test(e.message || "") ? "Falta correr migration_76.sql en Supabase." : friendlyError(e));
    setRows(data || []);
    if (["admin", "logistica"].includes(profile.rol)) conformesEntregaDe((data || []).map((x) => x.pedido?.id)).then(setConfEnt).catch(() => {});
    if (["admin", "logistica"].includes(profile.rol)) docsMovimientos().then(setDocs).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.desde, f.hasta]);
  useEffect(() => { cargar(); }, [cargar]);

  const conEstado = useMemo(() => rows.map((x) => ({ ...x, est: estadoMov(x), cam: camion(x) })), [rows]);
  const subsidiarias = [...new Set(rows.map((x) => x.subsidiaria).filter(Boolean))].sort();
  const faltan = (x) => !x.subsidiaria || !x.cuenta || !x.categoria || (x.tipo === "interno" && (!x.departamento || !x.clase));
  const visibles = conEstado.filter((x) =>
    (!f.faltan || (faltan(x) && !["cancelado", "desestimado"].includes(x.est))) && (!f.tipo || x.tipo === f.tipo) && (!f.estado || x.est === f.estado) && (!f.subsidiaria || (f.subsidiaria === "__sin" ? !x.subsidiaria : x.subsidiaria === f.subsidiaria)) &&
    (!f.texto || [x.numero, x.origen, x.destino, x.clientes, x.cam.transporte, x.cam.chofer, x.cam.chasis, x.cam.acoplado, remitosTxt(x), x.cuenta, x.categoria, x.area, x.obs_mov].some((t) => norm(t).includes(norm(f.texto)))));
  const [agruparPor, setAgruparPor] = usePref("movAgrupar", "fecha");
  const pl = usePlegados("movPlegados");
  const ordenE = Object.keys(ESTADO);
  const grupos = useMemo(() => agrupar([...visibles].sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")) || String(b.numero).localeCompare(String(a.numero))), agruparPor, { fechaDe: (x) => x.fecha, estadoDe: (x) => [x.est, ESTADO[x.est][0], ordenE.indexOf(x.est)] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibles, agruparPor]);
  const cuentaEst = (e) => conEstado.filter((x) => (!f.tipo || x.tipo === f.tipo) && x.est === e).length;

  const exportar = () => {
    const filas = visibles.map((x) => ({
      Tipo: TIPO[x.tipo][0], Número: x.numero, "Fecha de carga": x.fecha ? fmtFecha(x.fecha) : "", Estado: ESTADO[x.est][0],
      Origen: x.origen || "", Destino: x.destino || "", Clientes: x.clientes || "", Área: x.area || "",
      Carga: cargaTxt(x), Unidades: x.carga?.unidades != null ? Number(x.carga.unidades) : "", Kg: x.carga?.kg != null ? Number(x.carga.kg) : "",
      "Kg descargados": (x.kg_descargados ?? x.carga?.kg_descargados) != null ? Number(x.kg_descargados ?? x.carga.kg_descargados) : "",
      Transporte: x.cam.transporte, Chofer: x.cam.chofer, "CUIL/DNI": x.cam.doc, Chasis: x.cam.chasis, Acoplado: x.cam.acoplado,
      "Tipo de equipo": x.pedido?.tipo_equipo || "",
      Remitos: remitosTxt(x), CPE: x.cpe || "", Km: x.km != null ? Number(x.km) : "",
      Salida: x.pedido?.salida_at ? new Date(x.pedido.salida_at).toLocaleString("es-AR") : "", Entrega: x.pedido?.entrega_at ? new Date(x.pedido.entrega_at).toLocaleString("es-AR") : "",
      Subsidiaria: x.subsidiaria || "", Cuenta: x.cuenta || "", Categoría: x.categoria || "", Departamento: x.departamento || "", Clase: x.clase || "",
      "Contables a mano": x.contables_manual ? "Sí" : "", "Observaciones (control)": x.obs_mov || "", "Remito conformado": [(confEnt[x.pedido?.id] || []).length && "transporte", docsDe(x).some((c) => c.doc === "remito_conformado") && "admin"].filter(Boolean).join(" + ") || "", "CPE adjunta": docsDe(x).some((c) => c.doc === "cpe") ? "Sí" : "",
      Empresa: x.empresa === "ms" ? "MS Technologies" : x.empresa === "stine" ? "Stine Seed" : "",
    }));
    const ws = XLSX.utils.json_to_sheet(filas);
    ws["!cols"] = Object.keys(filas[0] || { a: 1 }).map((k) => ({ wch: Math.min(40, Math.max(10, k.length + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Movimientos");
    XLSX.writeFile(wb, `movimientos_${f.desde || "inicio"}_a_${f.hasta || hoy()}.xlsx`);
  };

  // ——— Edición ———
  const LISTAS = [["subsidiaria_id", "subsidiaria", "Subsidiaria"], ["cuenta_id", "cuenta", "Cuenta"], ["categoria_id", "categoria", "Categoría"], ["departamento_id", "departamento", "Departamento"], ["clase_id", "clase", "Clase"]];
  const opciones = (l) => listas.filter((y) => y.lista === l);
  const guardar = async (items, datos) => {
    if (!Object.keys(datos).length) return setMsg({ tipo: "error", texto: "No cambiaste ningún dato." });
    setGuardando(true);
    const { data, error: e } = await supabase.rpc("editar_movimientos", { p_items: items.map((x) => ({ k: x.k, id: x.id })), p_datos: datos });
    setGuardando(false);
    if (e) return setMsg({ tipo: "error", texto: /editar_movimientos/.test(e.message || "") ? "Falta correr migration_79.sql en Supabase." : friendlyError(e) });
    setMsg({ tipo: "ok", texto: `Guardado en ${data} viaje(s).` });
    await cargar();
    return true;
  };
  const datosDe = (x) => edit[x.id] || {
    subsidiaria_id: x.subsidiaria_id || "", cuenta_id: x.cuenta_id || "", categoria_id: x.categoria_id || "", departamento_id: x.departamento_id || "", clase_id: x.clase_id || "",
    km: x.km ?? "", cpe: x.cpe || "", kg_descargados: x.kg_descargados ?? x.carga?.kg_descargados ?? "", remito: x.remito_externo || "", obs: x.obs_mov || "",
  };
  const cambiar = (x, k, v) => setEdit((e0) => ({ ...e0, [x.id]: { ...datosDe(x), [k]: v } }));
  const numAR = (v) => String(v ?? "").replace(/\./g, "").replace(",", ".").trim();
  const guardarUno = async (x) => {
    const d = datosDe(x);
    const o = { subsidiaria_id: x.subsidiaria_id || "", cuenta_id: x.cuenta_id || "", categoria_id: x.categoria_id || "", departamento_id: x.departamento_id || "", clase_id: x.clase_id || "",
      km: x.km ?? "", cpe: x.cpe || "", kg_descargados: x.kg_descargados ?? x.carga?.kg_descargados ?? "", remito: x.remito_externo || "", obs: x.obs_mov || "" };
    const cambios = {};
    for (const k of Object.keys(d)) if (String(d[k] ?? "") !== String(o[k] ?? "")) cambios[k] = ["km", "kg_descargados"].includes(k) ? numAR(d[k]) : d[k];
    if (await guardar([x], cambios)) setEdit((e0) => { const n = { ...e0 }; delete n[x.id]; return n; });
  };
  const guardarLote = async () => {
    const datos = Object.fromEntries(Object.entries(lote).filter(([, v]) => v !== "").map(([k, v]) => [k, v === "__vaciar" ? "" : v]));
    const items = visibles.filter((x) => sel.has(x.id) && x.k !== "r");
    if (!items.length) return setMsg({ tipo: "error", texto: "Los remitos sueltos no llevan datos contables propios (usan la regla fija)." });
    if (await guardar(items, datos)) { setSel(new Set()); setLote({}); }
  };
  const alternar = (id) => setSel((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todosSel = visibles.length > 0 && visibles.every((x) => sel.has(x.id));

  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
  const lab = "block text-[11.5px] text-stone-500 mb-0.5";
  const COLS = "grid-cols-[22px_80px_120px_minmax(0,1fr)_160px_180px_125px_14px]";
  const hoyS = hoy();
  return (
    <NavBar profile={profile}>
      <div className="max-w-[1500px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3">
        <header>
          <h1 className="text-[22px] font-semibold text-stone-900">Movimientos</h1>
          <details className="text-stone-500 text-[13px] mt-0.5"><summary className="cursor-pointer select-none">¿Qué es?</summary>
            <p className="mt-1">Todos los viajes, desde siempre: órdenes a clientes, traslados, pedidos internos y remitos sueltos (sin orden del sistema, agrupados por el N° de orden escrito en el remito). Con las fechas vacías se ve todo; filtrá por fecha de carga si querés acotar. Muestra estado, recorrido, carga, camión, remitos y datos contables. Una línea por viaje; tocála para ver el detalle{puedeEditar ? " y completar o corregir datos" : ""}. Datos contables: los internos usan los del pedido; órdenes y traslados, los de Administración → Reglas contables, salvo que se carguen a mano en el viaje. Base para el control de facturación de los transportes.</p>
          </details>
        </header>

        <div className="rounded-lg border border-stone-200 bg-white p-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-3 max-sm:[&_input]:w-full max-sm:[&_select]:w-full">
          <div><label className={lab}>Carga desde</label><input type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} className={inp} /></div>
          <div><label className={lab}>Hasta</label><input type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} className={inp} /></div>
          <div><label className={lab}>Tipo</label>
            <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={inp}>
              <option value="">Todos</option><option value="cliente">Clientes</option><option value="traslado">Traslados</option><option value="interno">Internos</option><option value="suelto">Remitos sueltos</option>
            </select>
          </div>
          <div><label className={lab}>Estado</label>
            <select value={f.estado} onChange={(e) => setF({ ...f, estado: e.target.value })} className={inp}>
              <option value="">Todos</option>
              {Object.entries(ESTADO).map(([k, [t]]) => <option key={k} value={k}>{t} ({cuentaEst(k)})</option>)}
            </select>
          </div>
          <div><label className={lab}>Subsidiaria</label>
            <select value={f.subsidiaria} onChange={(e) => setF({ ...f, subsidiaria: e.target.value })} className={inp}>
              <option value="">Todas</option>{subsidiarias.map((s) => <option key={s} value={s}>{s}</option>)}<option value="__sin">Sin subsidiaria</option>
            </select>
          </div>
          <div className="col-span-2 flex-1 sm:min-w-[220px]"><label className={lab}>Buscar</label><input value={f.texto} onChange={(e) => setF({ ...f, texto: e.target.value })} placeholder="Número, cliente, destino, transporte, patente, remito…" className={`${inp} w-full`} /></div>
          <button onClick={() => setF({ ...f, faltan: !f.faltan })} className={`text-[13px] px-3 py-1.5 rounded-md border ${f.faltan ? "bg-amber-500 border-amber-500 text-white" : "bg-white border-amber-400 text-amber-800"}`}>Faltan datos contables ({conEstado.filter((x) => faltan(x) && !["cancelado", "desestimado"].includes(x.est)).length})</button>
          <button onClick={exportar} disabled={!visibles.length} className="border border-emerald-700 text-emerald-800 text-[13px] px-3 py-1.5 rounded-md disabled:opacity-40">Exportar Excel ({visibles.length})</button>
        </div>

        {puedeEditar && sel.size > 0 && (
          <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 space-y-2">
            <div className="text-[13px] font-medium text-sky-900">Completar datos contables en {sel.size} viaje(s) <span className="font-normal text-sky-800">· solo cambia lo que elijas</span></div>
            <div className="flex flex-wrap items-end gap-2">
              {LISTAS.map(([k, l, t]) => (
                <div key={k}><label className={lab}>{t}</label>
                  <select value={lote[k] || ""} onChange={(e) => setLote({ ...lote, [k]: e.target.value })} className={`${inp} max-w-[220px]`}>
                    <option value="">— no cambiar —</option>{opciones(l).map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}<option value="__vaciar">(vaciar)</option>
                  </select>
                </div>
              ))}
              <button disabled={guardando || !Object.values(lote).some(Boolean)} onClick={guardarLote} className="px-3 py-1.5 rounded-md bg-sky-700 text-white text-[13px] disabled:opacity-40">{guardando ? "Guardando…" : "Aplicar"}</button>
              <button onClick={() => { setSel(new Set()); setLote({}); }} className="px-2 py-1.5 text-[13px] text-stone-600 underline">Cancelar</button>
            </div>
          </div>
        )}

        {msg && <div className={`text-sm rounded p-3 border ${msg.tipo === "error" ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.texto}</div>}
        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {cargando && <div className="text-sm text-stone-500">Cargando…</div>}

        {visibles.length > 0 && <BarraGrupos por={agruparPor} setPor={setAgruparPor} grupos={grupos} pl={pl} />}
        <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
          <div className={`hidden lg:grid ${COLS} gap-3 px-3 py-2 bg-stone-50 border-b border-stone-200 text-[11px] font-semibold uppercase tracking-wide text-stone-500 items-center`}>
            <span>{puedeEditar && <input type="checkbox" checked={todosSel} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((x) => x.id)) : new Set())} className="w-4 h-4 align-middle" title="Seleccionar todos los visibles" />}</span>
            <span>Carga</span><span>Viaje</span><span>Recorrido · mercadería</span><span>Transporte</span><span>Contables</span><span>Estado</span><span />
          </div>
          {grupos.map((g) => (
            <div key={g.k}>
            <CabeceraGrupo g={g} plegado={pl.plegados.has(g.k)} onClick={() => pl.alternar(g.k)} />
            {!pl.plegados.has(g.k) && g.xs.map((x) => {
            const [tt, tc] = TIPO[x.tipo];
            const [et, ec] = ESTADO[x.est];
            const ab = abiertos.has(x.id);
            const falta = faltan(x) && !["cancelado", "desestimado"].includes(x.est);
            const rem = (x.remitos || []);
            return (
              <div key={x.id} className={`border-b border-stone-100 last:border-b-0 ${ab ? "bg-stone-50/70" : ""}`}>
                <div onClick={() => abrir(x.id)} className={`cursor-pointer px-3 py-2 hover:bg-emerald-50/40 grid grid-cols-[22px_minmax(0,1fr)_14px] lg:grid-cols-[22px_80px_120px_minmax(0,1fr)_160px_180px_125px_14px] gap-x-3 gap-y-0.5 items-center text-[13px]`}>
                  <span onClick={(e) => e.stopPropagation()}>{puedeEditar && <input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} className="w-4 h-4 align-middle" />}</span>
                  <div className="lg:hidden min-w-0">
                    <div className="flex items-center gap-2 min-w-0"><b className="shrink-0">{x.numero}</b><span className={`shrink-0 text-[11px] rounded px-1.5 py-0.5 ${ec}`}>{et}</span><span className="text-[12px] text-stone-500">{x.fecha ? fmtFecha(x.fecha).slice(0, 5) : ""}</span></div>
                    <div className="truncate text-stone-600 text-[12.5px]">{x.origen || "—"} → {x.destino || "—"}{x.cam.transporte ? ` · ${x.cam.transporte}` : ""}</div>
                  </div>
                  <span className={`hidden lg:block tabular-nums ${x.fecha === hoyS ? "text-emerald-700 font-semibold" : "text-stone-700"}`}>{x.fecha ? fmtFecha(x.fecha) : "—"}</span>
                  <span className="hidden lg:block min-w-0">
                    <b className="block truncate">{x.numero}</b>
                    <span className={`text-[10.5px] rounded px-1 py-px ${tc}`}>{x.k === "r" && x.orden_externa ? "Orden anterior" : tt}</span>{x.area && <span className="text-[11px] text-stone-500"> {x.area}</span>}
                  </span>
                  <span className="hidden lg:block min-w-0">
                    <span className="block truncate" title={`${x.origen || ""} → ${x.destino || ""}`}>{x.origen || "—"} <span className="text-stone-400">→</span> {x.destino || "—"}</span>
                    <span className="block truncate text-[11.5px] text-stone-500" title={[cargaTxt(x), x.clientes].filter(Boolean).join(" · ")}>{[cargaTxt(x), rem.length ? `${rem.length} remito${rem.length > 1 ? "s" : ""}` : "", x.clientes].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="hidden lg:block min-w-0">
                    {x.cam.transporte ? <span className="block truncate" title={x.cam.transporte}>{x.cam.transporte}</span> : <span className="text-stone-400">—</span>}
                    <span className="block truncate text-[11.5px] text-stone-500">{x.cam.chasis || x.pedido?.tipo_equipo || ""}</span>
                  </span>
                  <span className="hidden lg:block min-w-0">
                    {x.subsidiaria || x.cuenta ? <>
                      <span className="block truncate" title={x.cuenta || ""}>{x.cuenta || <span className="text-amber-700">sin cuenta</span>}</span>
                      <span className="block truncate text-[11.5px] text-stone-500" title={[x.subsidiaria, x.categoria].filter(Boolean).join(" · ")}>{[x.subsidiaria, x.categoria].filter(Boolean).join(" · ")}{x.contables_manual ? " ✎" : ""}</span>
                    </> : <span className="text-[12px] text-amber-700">sin datos contables</span>}
                    {falta && (x.subsidiaria || x.cuenta) && <span className="block text-[11px] text-amber-700">faltan datos</span>}
                  </span>
                  <span className="hidden lg:block min-w-0"><span className={`inline-block max-w-full truncate align-middle text-[11.5px] font-medium rounded px-1.5 py-0.5 ${ec}`} title={et}>{et}</span>{x.obs_mov && <span className="block text-[11px] text-sky-700 truncate" title={x.obs_mov}>📝 {x.obs_mov}</span>}{((confEnt[x.pedido?.id] || []).length > 0 || docsDe(x).some((c) => c.doc === "remito_conformado")) && <span className="block text-[11px] text-emerald-700">📎 remito conformado</span>}{docsDe(x).some((c) => c.doc === "cpe") && <span className="block text-[11px] text-emerald-700">📎 CPE</span>}</span>
                  <span className={`text-stone-400 text-[11px] transition-transform ${ab ? "rotate-90" : ""}`}>▶</span>
                </div>
                {ab && (
                  <div className="mx-3 mb-3 rounded-md border border-stone-200 bg-white p-3 grid lg:grid-cols-2 gap-4 text-[13px]">
                    <div className="space-y-1.5">
                      <div>{x.k === "r" ? <span className="text-stone-600">{x.orden_externa ? <>Orden <b>{x.orden_externa}</b> · anterior al sistema (no está cargada)</> : "Remito sin orden de carga"}</span> : x.k === "o" ? <a href={`/ordenes?oc=${encodeURIComponent(x.numero)}`} className="text-sky-700 underline">Abrir la orden {x.numero}</a> : <a href="/pedidos?tipo=interno" className="text-sky-700 underline">Ver en Pedidos de unidad</a>}</div>
                      <div><span className="text-stone-500">Recorrido:</span> {x.origen || "—"} → {x.destino || "—"}</div>
                      {x.clientes && <div><span className="text-stone-500">Clientes:</span> {x.clientes}</div>}
                      <div><span className="text-stone-500">Carga:</span> {cargaTxt(x) || "—"}</div>
                      <div><span className="text-stone-500">Camión:</span> {x.cam.transporte || "—"}{x.cam.chofer ? ` · ${x.cam.chofer}` : ""}{x.cam.doc ? ` (${x.cam.doc})` : ""}{x.cam.chasis ? ` · ${x.cam.chasis}` : ""}{x.cam.acoplado ? ` / ${x.cam.acoplado}` : ""}{x.pedido?.tipo_equipo ? ` · ${x.pedido.tipo_equipo}` : ""}</div>
                      {(x.pedido?.salida_at || x.pedido?.entrega_at) && <div><span className="text-stone-500">Viaje:</span> {x.pedido?.salida_at ? `salió ${new Date(x.pedido.salida_at).toLocaleString("es-AR")}` : ""}{x.pedido?.entrega_at ? ` · entregó ${new Date(x.pedido.entrega_at).toLocaleString("es-AR")}` : ""}</div>}
                      <ListaConformesEntrega lista={confEnt[x.pedido?.id] || []} />
                      {["admin", "logistica"].includes(profile.rol) && <DocsMovimiento x={x} lista={docsDe(x)} esAdmin={esAdmin} onCambio={recargarDocs} />}
                      <div><span className="text-stone-500">Remitos:</span> {rem.length ? rem.map((r) => `${r.numero}${r.externo ? " (externo)" : r.fecha ? ` ${fmtFecha(r.fecha)}` : ""}`).join(" · ") : "—"}</div>
                      {(x.km != null || x.cpe) && <div><span className="text-stone-500">Km / CPE:</span> {x.km != null ? `${fmtNum(x.km)} km` : "—"} · {x.cpe || "—"}</div>}
                      <div><span className="text-stone-500">Contables:</span> {[x.subsidiaria, x.cuenta, x.categoria, x.departamento, x.clase].filter(Boolean).join(" · ") || "—"}{x.k === "o" && !x.contables_manual ? <span className="text-stone-400"> (regla fija)</span> : x.contables_manual ? <span className="text-stone-400"> (cargados a mano)</span> : null}</div>
                      {x.observaciones && <div className="text-[12.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{x.observaciones}</div>}
                      {x.mov_editado_at && <div className="text-[11.5px] text-stone-400">Editado por {x.mov_editado_por} · {new Date(x.mov_editado_at).toLocaleString("es-AR")}</div>}
                    </div>
                    {x.k === "r" ? (
                      esAdmin ? <OrdenSuelta x={x} onGuardado={cargar} setMsg={setMsg} /> : <div className="text-[12.5px] text-stone-500">Remito sin orden del sistema. El N° de orden de carga lo puede escribir o corregir el administrador.</div>
                    ) : puedeEditar ? (
                      <div className="space-y-2">
                        <div className="font-medium text-stone-700">Completar / corregir</div>
                        <div className="grid grid-cols-2 gap-2">
                          {LISTAS.map(([k, l, t]) => (
                            <div key={k}><label className={lab}>{t}</label>
                              <select value={datosDe(x)[k]} onChange={(e) => cambiar(x, k, e.target.value)} className={`${inp} w-full`}>
                                <option value="">{x.k === "o" && ["subsidiaria_id", "cuenta_id", "categoria_id"].includes(k) ? "— según la regla —" : "—"}</option>
                                {opciones(l).map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                              </select>
                            </div>
                          ))}
                          <div><label className={lab}>Km</label><input value={datosDe(x).km} onChange={(e) => cambiar(x, "km", e.target.value)} inputMode="decimal" className={`${inp} w-full`} /></div>
                          <div><label className={lab}>CPE</label><input value={datosDe(x).cpe} onChange={(e) => cambiar(x, "cpe", e.target.value)} className={`${inp} w-full`} /></div>
                          <div><label className={lab}>Kg descargados</label><input value={datosDe(x).kg_descargados} onChange={(e) => cambiar(x, "kg_descargados", e.target.value)} inputMode="decimal" className={`${inp} w-full`} /></div>
                          <div><label className={lab}>Remito externo</label><input value={datosDe(x).remito} onChange={(e) => cambiar(x, "remito", e.target.value)} placeholder="de otra empresa / a mano" className={`${inp} w-full`} /></div>
                        </div>
                        <div><label className={lab}>Observaciones (control)</label><textarea value={datosDe(x).obs} onChange={(e) => cambiar(x, "obs", e.target.value)} rows={2} className={`${inp} w-full`} /></div>
                        {x.k === "o" && <div className="text-[11.5px] text-stone-500">Subsidiaria, Cuenta y Categoría vacías = las de la regla fija. Lo que cargues acá vale solo para este viaje.</div>}
                        <div className="flex gap-2">
                          <button disabled={guardando || !edit[x.id]} onClick={() => guardarUno(x)} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-40">{guardando ? "Guardando…" : "Guardar"}</button>
                          {edit[x.id] && <button onClick={() => setEdit((e0) => { const n = { ...e0 }; delete n[x.id]; return n; })} className="px-2 py-1.5 text-[13px] text-stone-600 underline">Descartar cambios</button>}
                        </div>
                      </div>
                    ) : <div />}
                  </div>
                )}
              </div>
            );
          })}
            </div>
          ))}
          {!cargando && !visibles.length && <div className="p-4 text-[13px] text-stone-500">No hay movimientos con esos filtros.</div>}
        </div>
      </div>
    </NavBar>
  );
}

// Remitos sueltos: el Admin escribe o corrige el N° de orden de carga (órdenes anteriores al sistema)
function OrdenSuelta({ x, onGuardado, setMsg }) {
  const [orden, setOrden] = useState(x.orden_externa || "");
  const [elegidos, setElegidos] = useState(() => new Set((x.remitos || []).map((r) => r.id)));
  const [guardando, setGuardando] = useState(false);
  const rem = x.remitos || [];
  const guardar = async () => {
    if (!elegidos.size) return setMsg({ tipo: "error", texto: "Elegí al menos un remito." });
    setGuardando(true);
    const { data, error } = await supabase.rpc("fijar_orden_remitos", { p_remitos: [...elegidos], p_orden: orden });
    setGuardando(false);
    if (error) return setMsg({ tipo: "error", texto: /fijar_orden_remitos/.test(error.message || "") ? "Falta correr migration_81.sql en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: `N° de orden guardado en ${data} remito(s).` });
    onGuardado();
  };
  return (
    <div className="space-y-2">
      <div className="font-medium text-stone-700">N° de orden de carga (anterior al sistema)</div>
      <input value={orden} onChange={(e) => setOrden(e.target.value.toUpperCase())} placeholder="Ej.: OC-MI-450" className="border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white w-full font-mono" />
      {rem.length > 1 && (
        <div className="space-y-1">
          <div className="text-[11.5px] text-stone-500">Aplicar a:</div>
          {rem.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={elegidos.has(r.id)} onChange={() => setElegidos((s0) => { const n = new Set(s0); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })} />
              <span className="font-mono">{r.numero}</span><span className="text-stone-500">{r.fecha ? fmtFecha(r.fecha) : ""} · {r.cliente || ""}</span>
            </label>
          ))}
        </div>
      )}
      <div className="text-[11.5px] text-stone-500">Los remitos con el mismo N° se juntan en una fila. Si el número es de una orden cargada en el sistema, pasan a esa orden. Queda guardado en el remito (sale si se vuelve a imprimir). Vacío = sin orden.</div>
      <button disabled={guardando} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-40">{guardando ? "Guardando…" : "Guardar"}</button>
    </div>
  );
}
