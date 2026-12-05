"use client";
// Movimientos: todos los viajes (órdenes a clientes, traslados, pedidos internos y remitos sueltos), con los datos de la
// planilla "Programación de movimientos". Vista Lista (una línea por viaje) o Planilla (columnas como el Excel).
// Al tocar un viaje se abre el detalle; el Admin lo edita con "Editar movimiento" (los estados salen solos del viaje).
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
import { horaCorta } from "@/lib/seguimiento";

export default function MovimientosPage() {
  return <AuthGuard roles={["admin", "logistica", "consulta"]}>{(profile) => <Movimientos profile={profile} />}</AuthGuard>;
}

const TIPO = { cliente: ["Cliente", "bg-emerald-100 text-emerald-800"], traslado: ["Traslado", "bg-violet-100 text-violet-800"], interno: ["Interno", "bg-teal-100 text-teal-800"], suelto: ["Remito suelto", "bg-stone-200 text-stone-700"] };
const CULTIVOS = ["Maiz", "Soja", "Trigo", "Maiz / Soja", "Otro"];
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
// Estado como en la planilla: Solicitado / Finalizado / Cancelado
const estadoPlanilla = (e) => (["finalizado", "despachada", "suelto"].includes(e) ? "Finalizado" : ["cancelado", "desestimado"].includes(e) ? "Cancelado" : "Solicitado");
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const cargaTxt = (x) => (x.k === "i"
  ? [x.carga?.tipo, x.carga?.kg ? `${fmtNum(x.carga.kg)} kg` : "", x.carga?.bolsas ? `${fmtNum(x.carga.bolsas)} bolsas` : "", x.carga?.pallets ? `${fmtNum(x.carga.pallets)} pallets` : ""].filter(Boolean).join(" · ")
  : [x.carga?.productos, x.carga?.unidades ? `${fmtNum(x.carga.unidades)} u.` : "", x.carga?.kg ? `${fmtNum(Math.round(x.carga.kg))} kg` : ""].filter(Boolean).join(" · "));
const remitosTxt = (x) => (x.remitos || []).map((r) => r.numero).join(", ");
const num = (v) => (v == null || v === "" ? null : Number(v));
// Camión: el de la orden / pedido; si no, el de los remitos
const camion = (x) => {
  const r = (x.remitos || []).find((y) => y.chasis) || {};
  return {
    transporte: x.transporte || x.pedido?.transporte || r.transporte || "",
    chofer: x.chofer?.nombre || r.chofer || "",
    doc: x.chofer?.dni ? fmtDocChofer(x.chofer.dni) : "",
    dni: x.chofer?.dni || "",
    chasis: x.chasis || r.chasis || "",
    acoplado: x.acoplado || r.acoplado || "",
  };
};
const kgEnviados = (x) => {
  const rs = (x.remitos || []).filter((r) => !r.externo && r.estado !== "anulado" && r.kg != null);
  if (rs.length) return rs.reduce((a, r) => a + Number(r.kg || 0), 0);
  return num(x.carga?.kg);
};
const kgDescargados = (x) => num(x.kg_descargados ?? x.carga?.kg_descargados);
const totalBolsas = (x) => Number(x.bolsas?.venta || 0) + Number(x.bolsas?.consig || 0) + Number(x.bolsas?.traslado || 0);

// Fila con las columnas de la planilla (mismo nombre y orden), para la vista Planilla y el Excel
function filaPlanilla(x) {
  const env = kgEnviados(x), desc = kgDescargados(x);
  return {
    Orden: x.numero, Estado: estadoPlanilla(x.est), "N°": Number(x.n_viaje ?? 1), "Fecha de pedido": x.fecha ? fmtFecha(x.fecha) : "", "Hora / Turno": x.hora || "",
    "Deposito carga": x.origen || "", "Localidad carga": x.loc_origen || "", "Deposito descarga": x.destino || x.clientes || "", "Localidad descarga": x.loc_destino || "",
    Comentarios: x.comentarios || "", Venta: num(x.bolsas?.venta) || "", Consig: num(x.bolsas?.consig) || "", Traslado: num(x.bolsas?.traslado) || "", "Total viaje": totalBolsas(x) || "",
    "Tipo de Carga": x.tipo_carga || "", Cultivo: x.cultivo || "", Solicitado: x.pedido ? "VERDADERO" : "FALSO",
    Remito: remitosTxt(x), CPE: x.cpe || "", Kms: num(x.km) ?? "", Recorrido: x.recorrido || "",
    "KG Enviados": env ?? "", "KG Descargados": desc ?? "", "Dif. Env/Desc": env != null && desc != null ? desc - env : "",
    Solicita: x.solicita || "N/A",
    Transporte: x.cam.transporte ? `${x.cam.transporte}${x.transporte_cuit ? ` - [${String(x.transporte_cuit).replace(/\D/g, "")}]` : ""}` : "",
    Chofer: x.cam.chofer ? `${x.cam.chofer}${x.cam.dni ? ` - [${String(x.cam.dni).replace(/\D/g, "")}]` : ""}` : "",
    Chasis: x.cam.chasis, Acoplado: x.cam.acoplado, Equipo: x.pedido?.tipo_equipo || "",
    "Categoria ": x.categoria || "", "Cuenta ": x.cuenta || "", Departamento: x.departamento || "", Clase: x.clase || "", Subsidiaria: x.subsidiaria || "",
    "Tipo de movimiento": x.tipo_movimiento || "", Observaciones: x.obs_mov || "",
    "Estado (plataforma)": ESTADO[x.est][0], Tipo: TIPO[x.tipo][0],
  };
}
// Columnas de la vista Planilla: [clave, ancho, alineado a la derecha]
const COLS_PLANILLA = [
  ["Estado", 90], ["N°", 44, 1], ["Fecha de pedido", 88], ["Hora / Turno", 54], ["Deposito carga", 170], ["Localidad carga", 140], ["Deposito descarga", 190], ["Localidad descarga", 150],
  ["Comentarios", 150], ["Venta", 60, 1], ["Consig", 60, 1], ["Traslado", 66, 1], ["Total viaje", 70, 1], ["Tipo de Carga", 90], ["Cultivo", 76], ["Remito", 140], ["CPE", 110], ["Kms", 60, 1],
  ["KG Enviados", 86, 1], ["KG Descargados", 96, 1], ["Dif. Env/Desc", 80, 1], ["Solicita", 100], ["Transporte", 220], ["Chofer", 200], ["Chasis", 80], ["Acoplado", 80], ["Equipo", 130],
  ["Categoria ", 120], ["Cuenta ", 220], ["Departamento", 170], ["Clase", 130], ["Subsidiaria", 160], ["Tipo de movimiento", 210], ["Observaciones", 200],
];

function Movimientos({ profile }) {
  const [f, setF] = useState({ desde: "", hasta: "", tipo: "", estado: "", texto: "", subsidiaria: "", tm: "" });
  const [rows, setRows] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const esAdmin = profile.rol === "admin";
  const [listas, setListas] = useState([]);
  const [tiposCarga, setTiposCarga] = useState([]);
  useEffect(() => {
    supabase.from("listas_contables").select("id, lista, nombre").eq("activo", true).order("nombre").then(({ data }) => setListas(data || []));
    supabase.from("tipos_carga").select("id, nombre").eq("activo", true).order("nombre").then(({ data }) => setTiposCarga(data || []));
  }, []);
  const [sel, setSel] = useState(new Set());
  const [lote, setLote] = useState({});
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState(null);
  const [vista, setVista] = usePref("movVista", "lista");
  const [abierto, setAbierto] = useState(null); // id del viaje en el panel de detalle

  const [confEnt, setConfEnt] = useState({});
  const [docs, setDocs] = useState({});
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
  const tiposMov = [...new Set(rows.map((x) => x.tipo_movimiento).filter(Boolean))].sort();
  const faltan = (x) => !["cancelado", "desestimado"].includes(x.est) && (!x.tipo_movimiento || (x.k !== "r" && (!x.subsidiaria || !x.cuenta || !x.categoria || (x.tipo === "interno" && (!x.departamento || !x.clase)))));
  const visibles = conEstado.filter((x) =>
    (!f.faltan || faltan(x)) && (!f.tipo || x.tipo === f.tipo) && (!f.estado || x.est === f.estado) && (!f.tm || (f.tm === "__sin" ? !x.tipo_movimiento : x.tipo_movimiento === f.tm)) &&
    (!f.subsidiaria || (f.subsidiaria === "__sin" ? !x.subsidiaria : x.subsidiaria === f.subsidiaria)) &&
    (!f.texto || [x.numero, x.origen, x.destino, x.clientes, x.cam.transporte, x.cam.chofer, x.cam.chasis, x.cam.acoplado, remitosTxt(x), x.cuenta, x.categoria, x.area, x.obs_mov, x.comentarios, x.tipo_movimiento, x.loc_origen, x.loc_destino, x.solicita, x.cpe].some((t) => norm(t).includes(norm(f.texto)))));
  const [agruparPor, setAgruparPor] = usePref("movAgrupar", "fecha");
  const pl = usePlegados("movPlegados");
  const ordenE = Object.keys(ESTADO);
  const ordenados = useMemo(() => [...visibles].sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")) || String(b.numero).localeCompare(String(a.numero))), [visibles]);
  const grupos = useMemo(() => agrupar(ordenados, agruparPor, { fechaDe: (x) => x.fecha, estadoDe: (x) => [x.est, ESTADO[x.est][0], ordenE.indexOf(x.est)] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ordenados, agruparPor]);
  const cuentaEst = (e) => conEstado.filter((x) => (!f.tipo || x.tipo === f.tipo) && x.est === e).length;
  const actual = abierto ? conEstado.find((x) => x.id === abierto) : null;

  // Atajos de período (fecha de carga)
  const periodo = (p) => {
    const h = hoy(); const [y, m] = h.split("-").map(Number);
    const ini = (yy, mm) => `${yy}-${String(mm).padStart(2, "0")}-01`;
    const fin = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
    if (p === "mes") return setF({ ...f, desde: ini(y, m), hasta: fin(y, m) });
    if (p === "pasado") { const yy = m === 1 ? y - 1 : y, mm = m === 1 ? 12 : m - 1; return setF({ ...f, desde: ini(yy, mm), hasta: fin(yy, mm) }); }
    if (p === "dic") return setF({ ...f, desde: "2026-12-01", hasta: "" });
    setF({ ...f, desde: "", hasta: "" });
  };

  const exportar = () => {
    const filas = ordenados.map((x) => {
      const r = filaPlanilla(x);
      return { ...r, "Remito conformado": [(confEnt[x.pedido?.id] || []).length && "transporte", docsDe(x).some((c) => c.doc === "remito_conformado") && "admin"].filter(Boolean).join(" + ") || "", "CPE adjunta": docsDe(x).some((c) => c.doc === "cpe") ? "Sí" : "", "Área": x.area || "", Empresa: x.empresa === "ms" ? "MS Technologies" : x.empresa === "stine" ? "Stine Seed" : "" };
    });
    const ws = XLSX.utils.json_to_sheet(filas);
    ws["!cols"] = Object.keys(filas[0] || { a: 1 }).map((k) => ({ wch: Math.min(40, Math.max(8, k.length + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Movimientos");
    XLSX.writeFile(wb, `movimientos_${f.desde || "inicio"}_a_${f.hasta || hoy()}.xlsx`);
  };

  // ——— Edición (solo Admin) ———
  const LISTAS = [["subsidiaria_id", "subsidiaria", "Subsidiaria"], ["cuenta_id", "cuenta", "Cuenta"], ["categoria_id", "categoria", "Categoría"], ["departamento_id", "departamento", "Departamento"], ["clase_id", "clase", "Clase"]];
  const opciones = (l) => listas.filter((y) => y.lista === l);
  const guardar = async (items, datos) => {
    if (!Object.keys(datos).length) { setMsg({ tipo: "error", texto: "No cambiaste ningún dato." }); return false; }
    setGuardando(true);
    const { data, error: e } = await supabase.rpc("editar_movimientos", { p_items: items.map((x) => ({ k: x.k, id: x.id })), p_datos: datos });
    setGuardando(false);
    if (e) { setMsg({ tipo: "error", texto: /tipo_movimiento|movimiento_datos/.test(e.message || "") ? "Falta correr migration_94.sql en Supabase." : friendlyError(e) }); return false; }
    setMsg({ tipo: "ok", texto: `Guardado en ${data} movimiento(s).` });
    await cargar();
    return true;
  };
  const guardarLote = async () => {
    const datos = Object.fromEntries(Object.entries(lote).filter(([, v]) => v !== "").map(([k, v]) => [k, v === "__vaciar" ? "" : v]));
    const elegidos = visibles.filter((x) => sel.has(x.id));
    const contables = Object.keys(datos).some((k) => !["tipo_movimiento_id", "tipo_carga_id", "cultivo"].includes(k));
    const items = contables ? elegidos.filter((x) => x.k !== "r") : elegidos;
    if (!items.length) return setMsg({ tipo: "error", texto: "Los remitos sueltos no llevan datos contables propios (usan la regla fija)." });
    if (await guardar(items, datos)) { setSel(new Set()); setLote({}); }
  };
  const alternar = (id) => setSel((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todosSel = visibles.length > 0 && visibles.every((x) => sel.has(x.id));

  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
  const lab = "block text-[11.5px] text-stone-500 mb-0.5";
  const hoyS = hoy();
  const nFaltan = conEstado.filter(faltan).length;
  return (
    <NavBar profile={profile}>
      <div className="max-w-[1600px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3">
        <header className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <h1 className="text-[22px] font-semibold text-stone-900">Movimientos</h1>
            <details className="text-stone-500 text-[13px] mt-0.5"><summary className="cursor-pointer select-none">¿Qué es?</summary>
              <p className="mt-1 max-w-3xl">Todos los viajes: órdenes a clientes, traslados, pedidos internos y remitos sueltos, con los mismos datos de la planilla de programación de movimientos. Los estados salen solos del viaje (pedido de unidad, link del chofer, remitos). Tipo de movimiento, cultivo y tipo de carga salen con un valor según la orden y se pueden corregir. {esAdmin ? "Tocá un viaje para ver el detalle y usá “Editar movimiento” para completar o corregir datos." : "Tocá un viaje para ver el detalle."} El Excel sale con las columnas de la planilla.</p>
            </details>
          </div>
          <div className="flex rounded-md border border-stone-300 overflow-hidden text-[13px]">
            {[["lista", "Lista"], ["planilla", "Planilla"]].map(([k, t]) => <button key={k} onClick={() => setVista(k)} className={`px-3 py-1.5 ${vista === k ? "bg-stone-800 text-white" : "bg-white text-stone-700"}`}>{t}</button>)}
          </div>
          <button onClick={exportar} disabled={!visibles.length} className="border border-emerald-700 text-emerald-800 text-[13px] px-3 py-1.5 rounded-md bg-white disabled:opacity-40">Exportar Excel ({visibles.length})</button>
        </header>

        <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <span className="text-stone-500">Período:</span>
            {[["todo", "Todo"], ["dic", "Desde 1/12/2026"], ["mes", "Este mes"], ["pasado", "Mes pasado"]].map(([k, t]) => (
              <button key={k} onClick={() => periodo(k)} className="px-2.5 py-1 rounded-full border border-stone-300 bg-white text-stone-700 hover:bg-stone-50">{t}</button>
            ))}
            {(f.desde || f.hasta) && <span className="text-stone-500">· carga {f.desde ? `desde ${fmtFecha(f.desde)}` : ""}{f.hasta ? ` hasta ${fmtFecha(f.hasta)}` : ""}</span>}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-2.5 max-sm:[&_input]:w-full max-sm:[&_select]:w-full">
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
            <div><label className={lab}>Tipo de movimiento</label>
              <select value={f.tm} onChange={(e) => setF({ ...f, tm: e.target.value })} className={`${inp} sm:max-w-[230px]`}>
                <option value="">Todos</option>{tiposMov.map((s) => <option key={s} value={s}>{s}</option>)}<option value="__sin">Sin tipo de movimiento</option>
              </select>
            </div>
            <div><label className={lab}>Subsidiaria</label>
              <select value={f.subsidiaria} onChange={(e) => setF({ ...f, subsidiaria: e.target.value })} className={inp}>
                <option value="">Todas</option>{subsidiarias.map((s) => <option key={s} value={s}>{s}</option>)}<option value="__sin">Sin subsidiaria</option>
              </select>
            </div>
            <div className="col-span-2 flex-1 sm:min-w-[220px]"><label className={lab}>Buscar</label><input value={f.texto} onChange={(e) => setF({ ...f, texto: e.target.value })} placeholder="Orden, cliente, localidad, transporte, patente, remito, CPE…" className={`${inp} w-full`} /></div>
            <button onClick={() => setF({ ...f, faltan: !f.faltan })} className={`col-span-2 sm:col-span-1 text-[13px] px-3 py-1.5 rounded-md border ${f.faltan ? "bg-amber-500 border-amber-500 text-white" : "bg-white border-amber-400 text-amber-800"}`}>Falta completar ({nFaltan})</button>
          </div>
        </div>

        {esAdmin && sel.size > 0 && (
          <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 space-y-2">
            <div className="text-[13px] font-medium text-sky-900">Completar {sel.size} movimiento(s) juntos <span className="font-normal text-sky-800">· solo cambia lo que elijas</span></div>
            <div className="flex flex-wrap items-end gap-2">
              <div><label className={lab}>Tipo de movimiento</label>
                <select value={lote.tipo_movimiento_id || ""} onChange={(e) => setLote({ ...lote, tipo_movimiento_id: e.target.value })} className={`${inp} max-w-[240px]`}>
                  <option value="">— no cambiar —</option>{opciones("tipo_movimiento").map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}<option value="__vaciar">(según la orden)</option>
                </select>
              </div>
              <div><label className={lab}>Cultivo</label>
                <select value={lote.cultivo || ""} onChange={(e) => setLote({ ...lote, cultivo: e.target.value })} className={inp}>
                  <option value="">— no cambiar —</option>{CULTIVOS.map((c) => <option key={c} value={c}>{c}</option>)}<option value="__vaciar">(según la orden)</option>
                </select>
              </div>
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

        {msg && <div className={`text-sm rounded p-3 border ${msg.tipo === "error" ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.texto} <button onClick={() => setMsg(null)} className="ml-2 underline opacity-70">ok</button></div>}
        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {cargando && <div className="text-sm text-stone-500">Cargando…</div>}

        {vista === "planilla" ? (
          <Planilla filas={ordenados} onAbrir={setAbierto} esAdmin={esAdmin} sel={sel} alternar={alternar} />
        ) : (
          <>
            {visibles.length > 0 && <BarraGrupos por={agruparPor} setPor={setAgruparPor} grupos={grupos} pl={pl} />}
            <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
              <div className="hidden lg:grid grid-cols-[22px_84px_150px_minmax(0,1fr)_170px_190px_130px] gap-3 px-3 py-2 bg-stone-50 border-b border-stone-200 text-[11px] font-semibold uppercase tracking-wide text-stone-500 items-center">
                <span>{esAdmin && <input type="checkbox" checked={todosSel} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((x) => x.id)) : new Set())} className="w-4 h-4 align-middle" title="Seleccionar todos los visibles" />}</span>
                <span>Carga</span><span>Movimiento</span><span>Recorrido · mercadería</span><span>Transporte</span><span>Contables</span><span>Estado</span>
              </div>
              {grupos.map((g) => (
                <div key={g.k}>
                  <CabeceraGrupo g={g} plegado={pl.plegados.has(g.k)} onClick={() => pl.alternar(g.k)} />
                  {!pl.plegados.has(g.k) && g.xs.map((x) => <FilaLista key={x.id} x={x} hoyS={hoyS} esAdmin={esAdmin} sel={sel} alternar={alternar} onAbrir={setAbierto} faltan={faltan} conf={(confEnt[x.pedido?.id] || []).length > 0 || docsDe(x).some((c) => c.doc === "remito_conformado")} activo={abierto === x.id} />)}
                </div>
              ))}
              {!cargando && !visibles.length && <div className="p-4 text-[13px] text-stone-500">No hay movimientos con esos filtros.</div>}
            </div>
          </>
        )}
      </div>

      {actual && (
        <Detalle key={actual.id} x={actual} profile={profile} esAdmin={esAdmin} onCerrar={() => setAbierto(null)} listas={listas} tiposCarga={tiposCarga}
          guardar={guardar} guardando={guardando} confEnt={confEnt[actual.pedido?.id] || []} docs={docsDe(actual)} recargarDocs={recargarDocs} recargar={cargar} setMsg={setMsg} />
      )}
    </NavBar>
  );
}

function FilaLista({ x, hoyS, esAdmin, sel, alternar, onAbrir, faltan, conf, activo }) {
  const [tt, tc] = TIPO[x.tipo];
  const [et, ec] = ESTADO[x.est];
  const falta = faltan(x);
  const bol = totalBolsas(x);
  return (
    <div onClick={() => onAbrir(x.id)} className={`cursor-pointer border-b border-stone-100 last:border-b-0 px-3 py-2 hover:bg-emerald-50/40 grid grid-cols-[22px_minmax(0,1fr)] lg:grid-cols-[22px_84px_150px_minmax(0,1fr)_170px_190px_130px] gap-x-3 gap-y-0.5 items-center text-[13px] ${activo ? "bg-emerald-50" : ""}`}>
      <span onClick={(e) => e.stopPropagation()}>{esAdmin && <input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} className="w-4 h-4 align-middle" />}</span>
      {/* Celular */}
      <div className="lg:hidden min-w-0">
        <div className="flex items-center gap-2 min-w-0"><b className="shrink-0">{x.numero}</b><span className={`shrink-0 text-[11px] rounded px-1.5 py-0.5 ${ec}`}>{et}</span><span className="ml-auto shrink-0 text-[12px] text-stone-500">{x.fecha ? fmtFecha(x.fecha).slice(0, 5) : ""}{x.hora ? ` ${x.hora}` : ""}</span></div>
        <div className="truncate text-stone-700 text-[12.5px]">{x.origen || "—"} → {x.destino || x.clientes || "—"}</div>
        <div className="truncate text-stone-500 text-[12px]">{[x.tipo_movimiento, x.cam.transporte, falta ? "⚠ falta completar" : ""].filter(Boolean).join(" · ")}</div>
      </div>
      {/* Escritorio */}
      <span className={`hidden lg:block tabular-nums ${x.fecha === hoyS ? "text-emerald-700 font-semibold" : "text-stone-700"}`}>{x.fecha ? fmtFecha(x.fecha) : "—"}{x.hora && <span className="block text-[11.5px] text-stone-500">{x.hora} hs</span>}</span>
      <span className="hidden lg:block min-w-0">
        <b className="block truncate">{x.numero}</b>
        <span className={`text-[10.5px] rounded px-1 py-px ${tc}`}>{x.k === "r" && x.orden_externa ? "Orden anterior" : tt}</span>
        <span className={`block truncate text-[11px] ${x.tipo_movimiento ? "text-stone-500" : "text-amber-700"}`} title={x.tipo_movimiento || ""}>{x.tipo_movimiento || "sin tipo de movimiento"}</span>
      </span>
      <span className="hidden lg:block min-w-0">
        <span className="block truncate" title={`${x.origen || ""} → ${x.destino || ""}`}>{x.origen || "—"} <span className="text-stone-400">→</span> {x.destino || x.clientes || "—"}</span>
        <span className="block truncate text-[11.5px] text-stone-500">{[x.loc_destino, x.cultivo, x.tipo_carga, bol ? `${fmtNum(bol)} u.` : cargaTxt(x), (x.remitos || []).length ? `${x.remitos.length} remito${x.remitos.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="hidden lg:block min-w-0">
        {x.cam.transporte ? <span className="block truncate" title={x.cam.transporte}>{x.cam.transporte}</span> : <span className="text-stone-400">—</span>}
        <span className="block truncate text-[11.5px] text-stone-500">{[x.cam.chasis, x.pedido?.tipo_equipo].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="hidden lg:block min-w-0">
        {x.subsidiaria || x.cuenta ? <>
          <span className="block truncate" title={x.cuenta || ""}>{x.cuenta || <span className="text-amber-700">sin cuenta</span>}</span>
          <span className="block truncate text-[11.5px] text-stone-500" title={[x.subsidiaria, x.categoria].filter(Boolean).join(" · ")}>{[x.subsidiaria, x.categoria].filter(Boolean).join(" · ")}{x.contables_manual ? " ✎" : ""}</span>
        </> : <span className="text-[12px] text-amber-700">{x.k === "r" ? "regla fija" : "sin datos contables"}</span>}
      </span>
      <span className="hidden lg:block min-w-0">
        <span className={`inline-block max-w-full truncate align-middle text-[11.5px] font-medium rounded px-1.5 py-0.5 ${ec}`} title={et}>{et}</span>
        {falta && <span className="block text-[11px] text-amber-700">⚠ falta completar</span>}
        {(x.obs_mov || x.comentarios) && <span className="block text-[11px] text-sky-700 truncate" title={[x.comentarios, x.obs_mov].filter(Boolean).join(" · ")}>📝 {[x.comentarios, x.obs_mov].filter(Boolean).join(" · ")}</span>}
        {conf && <span className="block text-[11px] text-emerald-700">📎 remito conformado</span>}
      </span>
    </div>
  );
}

// Vista Planilla: columnas como el Excel, encabezado y primera columna fijos
function Planilla({ filas, onAbrir, esAdmin, sel, alternar }) {
  const [max, setMax] = useState(300);
  if (!filas.length) return <div className="rounded-lg border border-stone-200 bg-white p-4 text-[13px] text-stone-500">No hay movimientos con esos filtros.</div>;
  const ancho = 140 + (esAdmin ? 28 : 0) + COLS_PLANILLA.reduce((a, c) => a + c[1], 0);
  return (
    <div className="rounded-lg border border-stone-200 bg-white">
      <div className="overflow-auto max-h-[75vh]">
        <table className="text-[12px] border-separate border-spacing-0" style={{ minWidth: ancho }}>
          <thead>
            <tr className="text-left text-[11px] text-stone-600">
              {esAdmin && <th className="sticky top-0 left-0 z-30 bg-stone-100 border-b border-stone-300" style={{ width: 28, minWidth: 28, maxWidth: 28 }} />}
              <th className="sticky top-0 z-30 bg-stone-100 border-b border-r border-stone-300 px-2 py-1.5 font-semibold" style={{ left: esAdmin ? 28 : 0, minWidth: 140 }}>Orden</th>
              {COLS_PLANILLA.map(([c, w, der]) => <th key={c} className={`sticky top-0 z-20 bg-stone-100 border-b border-stone-300 px-2 py-1.5 font-semibold whitespace-nowrap ${der ? "text-right" : ""}`} style={{ minWidth: w }}>{c.trim()}</th>)}
            </tr>
          </thead>
          <tbody>
            {filas.slice(0, max).map((x) => {
              const r = filaPlanilla(x);
              return (
                <tr key={x.id} onClick={() => onAbrir(x.id)} className="cursor-pointer hover:[&>td]:bg-emerald-50 [&>td]:bg-white">
                  {esAdmin && <td className="sticky left-0 z-10 border-b border-stone-100 text-center" style={{ width: 28, minWidth: 28, maxWidth: 28 }} onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} /></td>}
                  <td className="sticky z-10 border-b border-r border-stone-200 px-2 py-1 font-semibold whitespace-nowrap" style={{ left: esAdmin ? 28 : 0 }}>{x.numero}</td>
                  {COLS_PLANILLA.map(([c, w, der]) => {
                    const v = r[c];
                    const txt = typeof v === "number" ? fmtNum(v) : v;
                    const vacio = v === "" || v == null;
                    const falta = vacio && ["Tipo de movimiento", "Cuenta ", "Subsidiaria", "Categoria "].includes(c) && x.k !== "r";
                    return <td key={c} title={typeof v === "string" && v.length > 24 ? v : undefined} className={`border-b border-stone-100 px-2 py-1 whitespace-nowrap overflow-hidden text-ellipsis ${der ? "text-right tabular-nums" : ""} ${falta ? "!bg-amber-50" : ""}`} style={{ maxWidth: w + 40 }}>{c === "Estado" ? <span className={`rounded px-1 ${ESTADO[x.est][1]}`}>{txt}</span> : falta ? <span className="text-amber-700">—</span> : txt}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {filas.length > max && <div className="p-2 text-center border-t border-stone-200"><button onClick={() => setMax(max + 500)} className="text-[13px] text-sky-700 underline">Mostrar más ({filas.length - max} más)</button></div>}
    </div>
  );
}

// Bloques del detalle y del editor (fuera de los componentes para que los campos no pierdan el foco)
function Sec({ t, children }) { return <section className="space-y-1"><div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{t}</div><div className="rounded-md border border-stone-200 bg-white p-2.5 space-y-1 text-[13px]">{children}</div></section>; }
function D({ l, v, falta }) { return <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2"><span className="text-stone-500">{l}</span><span className={falta && (v == null || v === "") ? "text-amber-700" : "text-stone-800"}>{v == null || v === "" ? (falta ? "falta" : "—") : v}</span></div>; }
function Grupo({ t, children, nota }) { return <section className="space-y-1.5"><div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{t}</div><div className="rounded-md border border-stone-200 bg-white p-3 grid grid-cols-2 gap-2.5">{children}</div>{nota && <div className="text-[11.5px] text-stone-500">{nota}</div>}</section>; }

// Panel de detalle (y edición del Admin)
function Detalle({ x, profile, esAdmin, onCerrar, listas, tiposCarga, guardar, guardando, confEnt, docs, recargarDocs, recargar, setMsg }) {
  const [editando, setEditando] = useState(false);
  const [marcas, setMarcas] = useState([]);
  useEffect(() => {
    if (!x.pedido?.id) return;
    supabase.from("viaje_marcas").select("parada_nombre, tipo, evento, at, por_nombre").eq("pedido_id", x.pedido.id).order("at").then(({ data }) => setMarcas(data || []));
  }, [x.pedido?.id]);
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onCerrar]);
  const [tt, tc] = TIPO[x.tipo];
  const [et, ec] = ESTADO[x.est];
  const env = kgEnviados(x), desc = kgDescargados(x);
  const rem = x.remitos || [];
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-stone-900/30" onClick={onCerrar} />
      <aside className="relative h-full w-full sm:max-w-[600px] bg-stone-50 shadow-2xl flex flex-col">
        <div className="px-4 py-3 border-b border-stone-200 bg-white flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2"><b className="text-[17px]">{x.numero}</b><span className={`text-[11px] rounded px-1.5 py-0.5 ${tc}`}>{tt}</span><span className={`text-[11.5px] font-medium rounded px-1.5 py-0.5 ${ec}`}>{et}</span></div>
            <div className="text-[12.5px] text-stone-500 mt-0.5">{x.tipo_movimiento || <span className="text-amber-700">sin tipo de movimiento</span>} · carga {x.fecha ? fmtFecha(x.fecha) : "—"}{x.hora ? ` ${x.hora} hs` : ""}</div>
          </div>
          {esAdmin && !editando && <button onClick={() => setEditando(true)} className="shrink-0 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium">✏ Editar movimiento</button>}
          <button onClick={onCerrar} className="shrink-0 text-stone-400 hover:text-stone-700 text-[22px] leading-none px-1" aria-label="Cerrar">×</button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {editando ? (
            <Editor x={x} listas={listas} tiposCarga={tiposCarga} guardar={guardar} guardando={guardando} onListo={() => setEditando(false)} />
          ) : (
            <>
              <Sec t="Viaje">
                <D l="Recorrido" v={`${x.origen || "—"} → ${x.destino || x.clientes || "—"}`} />
                <D l="Localidades" v={[x.loc_origen, x.loc_destino].filter(Boolean).join(" → ")} />
                {x.clientes && <D l="Clientes" v={x.clientes} />}
                {x.area && <D l="Área" v={x.area} />}
                <D l="Solicita" v={x.solicita || (x.k === "i" ? "" : "N/A")} />
                <D l="Link recorrido" v={x.recorrido ? <a href={x.recorrido} target="_blank" rel="noreferrer" className="text-sky-700 underline break-all">{x.recorrido.replace(/^https?:\/\//, "")}</a> : ""} />
                <D l="Salida / entrega" v={[x.pedido?.salida_at ? `salió ${new Date(x.pedido.salida_at).toLocaleString("es-AR")}` : "", x.pedido?.entrega_at ? `entregó ${new Date(x.pedido.entrega_at).toLocaleString("es-AR")}` : ""].filter(Boolean).join(" · ")} />
                {marcas.length > 0 && (
                  <div className="pt-1 border-t border-stone-100 mt-1 space-y-0.5">
                    <div className="text-[11.5px] text-stone-500">Seguimiento del viaje</div>
                    {marcas.map((m, i) => <div key={i} className="text-[12.5px]">✓ {m.evento === "llegada" ? (m.tipo === "carga" ? "Esperando en" : "Llegó a") : m.tipo === "carga" ? "Cargó en" : "Descargó en"} <b>{String(m.parada_nombre || "").split("|")[0].trim()}</b> · {new Date(m.at).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })} {horaCorta(m.at)} <span className="text-stone-400">· {m.por_nombre}</span></div>)}
                  </div>
                )}
                <div className="pt-1">{x.k === "r" ? <span className="text-stone-500 text-[12.5px]">{x.orden_externa ? <>Orden <b>{x.orden_externa}</b> · anterior al sistema</> : "Remito sin orden de carga"}</span> : x.k === "o" ? <a href={`/ordenes?oc=${encodeURIComponent(x.numero)}`} className="text-sky-700 underline text-[12.5px]">Abrir la orden {x.numero}</a> : <a href="/pedidos?tipo=interno" className="text-sky-700 underline text-[12.5px]">Ver en Pedidos de unidad</a>}</div>
              </Sec>
              <Sec t="Carga">
                <D l="Tipo de movimiento" v={x.tipo_movimiento ? <>{x.tipo_movimiento}{!x.tipo_movimiento_manual && <span className="text-stone-400"> (según la orden)</span>}</> : ""} falta />
                <D l="Tipo de carga / cultivo" v={[x.tipo_carga, x.cultivo].filter(Boolean).join(" · ")} />
                <D l="Mercadería" v={cargaTxt(x)} />
                {(x.k === "o" || totalBolsas(x) > 0) && <D l="Venta / consig. / traslado" v={`${fmtNum(x.bolsas?.venta || 0)} / ${fmtNum(x.bolsas?.consig || 0)} / ${fmtNum(x.bolsas?.traslado || 0)} · total ${fmtNum(totalBolsas(x))}`} />}
                <D l="N° (parte del viaje)" v={Number(x.n_viaje ?? 1) === 1 ? "1 (viaje completo)" : String(x.n_viaje).replace(".", ",")} />
                <D l="Kg enviados / descargados" v={`${env != null ? fmtNum(Math.round(env)) : "—"} / ${desc != null ? fmtNum(Math.round(desc)) : "—"}${env != null && desc != null ? ` · dif. ${fmtNum(Math.round(desc - env))}` : ""}`} />
                <D l="Km" v={x.km != null ? `${fmtNum(x.km)} km` : ""} />
              </Sec>
              <Sec t="Transporte">
                <D l="Transporte" v={[x.cam.transporte, x.transporte_cuit ? `CUIT ${x.transporte_cuit}` : ""].filter(Boolean).join(" · ")} />
                <D l="Chofer" v={[x.cam.chofer, x.cam.doc].filter(Boolean).join(" · ")} />
                <D l="Patentes / equipo" v={[[x.cam.chasis, x.cam.acoplado].filter(Boolean).join(" / "), x.pedido?.tipo_equipo].filter(Boolean).join(" · ")} />
              </Sec>
              <Sec t="Documentación">
                <D l="Remitos" v={rem.length ? rem.map((r) => `${r.numero}${r.externo ? " (externo)" : r.fecha ? ` ${fmtFecha(r.fecha)}` : ""}`).join(" · ") : ""} />
                <D l="CPE" v={x.cpe} />
                <ListaConformesEntrega lista={confEnt} />
                {["admin", "logistica"].includes(profile.rol) && <DocsMovimiento x={x} lista={docs} esAdmin={esAdmin} onCambio={recargarDocs} />}
              </Sec>
              <Sec t="Contable">
                {x.k === "r" ? <div className="text-[12.5px] text-stone-500">Remito suelto: usa la regla fija.</div> : <>
                  <D l="Subsidiaria" v={x.subsidiaria} falta /><D l="Cuenta" v={x.cuenta} falta /><D l="Categoría" v={x.categoria} falta />
                  <D l="Departamento" v={x.departamento} falta={x.k === "i"} /><D l="Clase" v={x.clase} falta={x.k === "i"} />
                  <div className="text-[11.5px] text-stone-400">{x.k === "o" && !x.contables_manual ? "Según la regla fija (Administración → Reglas contables)." : x.contables_manual ? "Cargados a mano en este movimiento." : "Del pedido interno."}</div>
                </>}
              </Sec>
              <Sec t="Notas">
                <D l="Comentarios" v={x.comentarios} />
                <D l="Observaciones" v={x.obs_mov} />
                {x.observaciones && <D l="De la orden" v={x.observaciones} />}
                {(x.mov_editado_at || x.datos_editado_at) && <div className="text-[11.5px] text-stone-400">Editado por {x.datos_editado_por || x.mov_editado_por} · {new Date(x.datos_editado_at || x.mov_editado_at).toLocaleString("es-AR")}</div>}
              </Sec>
              <Sec t="Tarifa y facturación">
                <div className="text-[12.5px] text-stone-500">Próxima etapa: tarifa, aforo, importe, N° de factura / nota de crédito y aprobación.</div>
              </Sec>
              {x.k === "r" && esAdmin && <Sec t="N° de orden (remito suelto)"><OrdenSuelta x={x} onGuardado={recargar} setMsg={setMsg} /></Sec>}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function Editor({ x, listas, tiposCarga, guardar, guardando, onListo }) {
  const orig = {
    tipo_movimiento_id: x.tipo_movimiento_id || "", tipo_carga_id: x.tipo_carga_id || "", cultivo: x.cultivo_manual ? x.cultivo || "" : "", n_viaje: Number(x.n_viaje ?? 1) === 1 ? "1" : String(x.n_viaje).replace(".", ","),
    recorrido: x.recorrido || "", comentarios: x.comentarios || "", obs: x.obs_mov || "",
    subsidiaria_id: x.subsidiaria_id || "", cuenta_id: x.cuenta_id || "", categoria_id: x.categoria_id || "", departamento_id: x.departamento_id || "", clase_id: x.clase_id || "",
    km: x.km ?? "", cpe: x.cpe || "", kg_descargados: x.kg_descargados ?? x.carga?.kg_descargados ?? "", remito: x.remito_externo || "",
  };
  const [d, setD] = useState(orig);
  const set = (k, v) => setD((o) => ({ ...o, [k]: v }));
  const numAR = (v) => String(v ?? "").replace(/\./g, "").replace(",", ".").trim();
  const suelto = x.k === "r";
  const guardarTodo = async () => {
    const cambios = {};
    for (const k of Object.keys(d)) {
      if (suelto && !["tipo_movimiento_id", "tipo_carga_id", "cultivo", "n_viaje", "recorrido", "comentarios"].includes(k)) continue;
      if (String(d[k] ?? "") !== String(orig[k] ?? "")) cambios[k] = ["km", "kg_descargados", "n_viaje"].includes(k) ? numAR(d[k]) : d[k];
    }
    if (await guardar([x], cambios)) onListo();
  };
  const opciones = (l) => listas.filter((y) => y.lista === l);
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13.5px] bg-white w-full";
  const lab = "block text-[11.5px] text-stone-500 mb-0.5";
  return (
    <div className="space-y-3">
      <div className="text-[12.5px] rounded-md bg-sky-50 border border-sky-200 text-sky-900 px-3 py-2">El estado, las fechas, el transporte y el chofer salen solos del viaje (pedido de unidad, link del chofer y remitos): no se editan acá.</div>
      <Grupo t="Clasificación" nota="Vacío = el valor según la orden (clientes: Entrega clientes; traslados: Movimiento entre plantas/depositos).">
        <div className="col-span-2"><label className={lab}>Tipo de movimiento</label>
          <select value={d.tipo_movimiento_id} onChange={(e) => set("tipo_movimiento_id", e.target.value)} className={inp}>
            <option value="">{x.tipo_movimiento && !x.tipo_movimiento_manual ? `Según la orden (${x.tipo_movimiento})` : "—"}</option>
            {opciones("tipo_movimiento").map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
          </select>
        </div>
        <div><label className={lab}>Tipo de carga</label>
          <select value={d.tipo_carga_id} onChange={(e) => set("tipo_carga_id", e.target.value)} className={inp}>
            <option value="">{x.tipo_carga && !x.tipo_carga_id ? `Según la orden (${x.tipo_carga})` : "—"}</option>
            {tiposCarga.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
          </select>
        </div>
        <div><label className={lab}>Cultivo</label>
          <select value={d.cultivo} onChange={(e) => set("cultivo", e.target.value)} className={inp}>
            <option value="">{!x.cultivo_manual && x.cultivo ? `Según la orden (${x.cultivo})` : "—"}</option>
            {CULTIVOS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div><label className={lab}>N° (parte del viaje)</label><input value={d.n_viaje} onChange={(e) => set("n_viaje", e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder="1" className={inp} /></div>
        <div className="text-[11.5px] text-stone-500 self-end pb-1">1 = viaje completo; 0,5 si comparte el camión con otro movimiento.</div>
      </Grupo>
      {!suelto && (
        <Grupo t="Viaje">
          <div><label className={lab}>Km</label><input value={d.km} onChange={(e) => set("km", e.target.value)} inputMode="decimal" className={inp} /></div>
          <div><label className={lab}>CPE</label><input value={d.cpe} onChange={(e) => set("cpe", e.target.value)} className={inp} /></div>
          <div><label className={lab}>Kg descargados</label><input value={d.kg_descargados} onChange={(e) => set("kg_descargados", e.target.value)} inputMode="decimal" className={inp} /></div>
          <div><label className={lab}>Remito externo</label><input value={d.remito} onChange={(e) => set("remito", e.target.value)} placeholder="de otra empresa / a mano" className={inp} /></div>
          <div className="col-span-2"><label className={lab}>Link del recorrido (Google Maps)</label><input value={d.recorrido} onChange={(e) => set("recorrido", e.target.value)} placeholder="https://maps.app.goo.gl/…" className={inp} /></div>
        </Grupo>
      )}
      {suelto && <Grupo t="Viaje"><div className="col-span-2"><label className={lab}>Link del recorrido (Google Maps)</label><input value={d.recorrido} onChange={(e) => set("recorrido", e.target.value)} placeholder="https://maps.app.goo.gl/…" className={inp} /></div></Grupo>}
      {!suelto && (
        <Grupo t="Contable" nota={x.k === "o" ? "Subsidiaria, Cuenta y Categoría vacías = las de la regla fija. Lo que cargues vale solo para este movimiento." : null}>
          {[["subsidiaria_id", "subsidiaria", "Subsidiaria"], ["cuenta_id", "cuenta", "Cuenta"], ["categoria_id", "categoria", "Categoría"], ["departamento_id", "departamento", "Departamento"], ["clase_id", "clase", "Clase"]].map(([k, l, t]) => (
            <div key={k} className={k === "cuenta_id" ? "col-span-2" : ""}><label className={lab}>{t}</label>
              <select value={d[k]} onChange={(e) => set(k, e.target.value)} className={inp}>
                <option value="">{x.k === "o" && ["subsidiaria_id", "cuenta_id", "categoria_id"].includes(k) ? "— según la regla —" : "—"}</option>
                {opciones(l).map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
              </select>
            </div>
          ))}
        </Grupo>
      )}
      <Grupo t="Notas">
        <div className="col-span-2"><label className={lab}>Comentarios (ej.: 181 BS CONSIGNACIÓN, OC traspaso)</label><input value={d.comentarios} onChange={(e) => set("comentarios", e.target.value)} className={inp} /></div>
        {!suelto && <div className="col-span-2"><label className={lab}>Observaciones (control)</label><textarea value={d.obs} onChange={(e) => set("obs", e.target.value)} rows={2} className={inp} /></div>}
      </Grupo>
      <div className="sticky bottom-0 -mx-4 px-4 py-3 bg-stone-50 border-t border-stone-200 flex gap-2">
        <button disabled={guardando} onClick={guardarTodo} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-40">{guardando ? "Guardando…" : "Guardar cambios"}</button>
        <button onClick={onListo} className="px-3 py-2 text-[14px] text-stone-600">Cancelar</button>
      </div>
    </div>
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
      <div className="text-[11.5px] text-stone-500">Los remitos con el mismo N° se juntan en una fila. Si el número es de una orden cargada en el sistema, pasan a esa orden. Vacío = sin orden. Ojo: los adjuntos y datos cargados quedan con el N° anterior.</div>
      <button disabled={guardando} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-40">{guardando ? "Guardando…" : "Guardar"}</button>
    </div>
  );
}
