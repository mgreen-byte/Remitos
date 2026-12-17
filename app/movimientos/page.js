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
import NumFactura, { parseFactura, fmtFactura, facturaOk, errorFactura, coincideFactura } from "@/components/NumFactura";
import { useEtiquetas, Chips, CeldaEtiquetas, EditorEtiquetas, LoteEtiquetas, AdminEtiquetas, claveMov } from "@/components/EtiquetasMov";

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
    // Retira el cliente: la orden se cierra sola cuando está todo remitido (migration_132)
    if (x.retira_cliente) return x.orden_estado === "cerrada" ? "retirada" : x.remitos?.length ? "retira_parcial" : "retira";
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
  retira_parcial: ["Retira el cliente (con remitos, falta saldo)", "bg-emerald-50 text-emerald-800"],
  retirada: ["Retirado por el cliente", "bg-stone-200 text-stone-700"],
  desestimado: ["Desestimado", "bg-stone-100 text-stone-500"],
  suelto: ["Remito suelto", "bg-stone-100 text-stone-600"],
  cancelado: ["Cancelado", "bg-stone-100 text-stone-500"],
};
// Estado como en la planilla: Solicitado / Finalizado / Cancelado
const estadoPlanilla = (e) => (["finalizado", "despachada", "suelto", "retirada"].includes(e) ? "Finalizado" : ["cancelado", "desestimado"].includes(e) ? "Cancelado" : "Solicitado");
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const cargaTxt = (x) => (x.k === "i"
  ? [x.carga?.tipo, x.carga?.kg ? `${fmtNum(x.carga.kg)} kg` : "", x.carga?.bolsas ? `${fmtNum(x.carga.bolsas)} bolsas` : "", x.carga?.pallets ? `${fmtNum(x.carga.pallets)} pallets` : ""].filter(Boolean).join(" · ")
  : [x.carga?.productos, x.carga?.unidades ? `${fmtNum(x.carga.unidades)} u.` : "", x.carga?.kg ? `${fmtNum(Math.round(x.carga.kg))} kg` : ""].filter(Boolean).join(" · "));
const remitosTxt = (x) => (x.remitos || []).map((r) => r.numero).join(", ");
const num = (v) => (v == null || v === "" ? null : Number(v));
// Camión: el de la orden / pedido; si no, el de los remitos
const camion = (x) => {
  const r = (x.remitos || []).find((y) => y.chasis) || (x.remitos || [])[0] || {};
  const transpAsig = x.transporte || x.pedido?.transporte;
  const chofAsig = x.chofer?.nombre;
  const dni = chofAsig ? x.chofer?.dni || "" : r.chofer ? r.chofer_cuil || "" : "";
  return {
    transporte: transpAsig || r.transporte || "",
    // CUIT del transporte asignado (maestro); si el camión sale del remito, el CUIT escrito en el remito
    cuit: transpAsig ? x.transporte_cuit || "" : r.transporte ? r.transporte_cuit || "" : "",
    chofer: chofAsig || r.chofer || "",
    doc: dni ? fmtDocChofer(dni) : "",
    dni,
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

const pesos = (v) => (v == null || v === "" ? "" : `$ ${Number(v).toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`);
const APROBACIONES = ["Factura pendiente", "Ok", "Controlado", "Rechazada", "N/A"];
// Estimado (total con IVA) que se compara con lo facturado: el que quedó fijo al aprobar o el calculado ahora
const estimadoDe = (x) => (x.tarifa?.fact?.estimado_fijo ?? x.tarifa?.total ?? null);
// Facturado: el escrito a mano o, si no hay, el calculado con los km facturados (migration_117)
const facturadoDe = (x) => { const f = x.tarifa?.fact; const v = f?.facturado ?? f?.facturado_ef ?? null; return v != null ? Number(v) : null; };
// Precio unitario con el que se multiplica: el del cálculo con km facturados (si hay) o el del estimado
const unitarioDe = (x) => {
  const t = x.tarifa || {}, f = t.fact || {};
  const usa = f.km_fact != null && f.calc_valor != null;
  const v = usa ? f.calc_valor : t.valor;
  if (v == null || v === "") return null;
  const tipo = usa ? f.calc_tipo : t.tipo, modo = usa ? f.calc_modo : t.modo;
  return { v: Number(v), u: tipo === "tarifario" ? "/tn" : modo === "fijo" ? " fijo" : modo === "km" ? "/km" : "", aforo: tipo === "tarifario" ? (usa ? f.calc_aforo : t.aforo) : null, desc: usa ? f.calc_desc : t.descuento, km: usa ? f.km_fact : t.km, deFact: usa, tipo, modo };
};
const unitarioTitulo = (u) => u && [u.deFact ? `Con ${fmtNum(u.km)} km facturados` : "Del estimado (no hay km facturados)", u.aforo != null ? `× ${fmtNum(u.aforo)} tn` : u.modo === "km" ? `× ${fmtNum(u.km)} km` : "", u.desc ? `− ${fmtNum(u.desc)} %` : ""].filter(Boolean).join(" ");
const difDe = (x) => (facturadoDe(x) != null && estimadoDe(x) != null ? facturadoDe(x) - Number(estimadoDe(x)) : null);
// Estado de facturación para filtros y chips
function factEstado(x) {
  const t = x.tarifa;
  if (!t) return null;
  const a = t.fact?.aprobacion;
  if (a === "Rechazada") return "rechazada";
  if (a === "Ok" || a === "Controlado") return difDe(x) && Math.abs(difDe(x)) >= 1 ? "diferencia" : "ok";
  if (a === "N/A" || t.tipo === "sin" || t.tipo === "comparte" || ["cancelado", "desestimado"].includes(x.est)) return "na";
  if (t.falta) return "sin_tarifa";
  return "pendiente";
}
const FACT = { pendiente: ["Factura pendiente", "text-amber-700"], sin_tarifa: ["Falta tarifa", "text-red-700"], ok: ["Facturado ok", "text-emerald-700"], diferencia: ["Facturado con diferencia", "text-orange-700"], rechazada: ["Factura rechazada", "text-red-700"], na: ["Sin costo / N/A", "text-stone-500"] };

// Fila con las columnas de la planilla (mismo nombre y orden), para la vista Planilla y el Excel
function filaPlanilla(x, plata = false) {
  const env = kgEnviados(x), desc = kgDescargados(x);
  const t = x.tarifa || {};
  const p = plata ? {
    "N° FC": t.fact?.n_fc || "", "N° NC": t.fact?.n_nc || "", Aprobacion: t.fact?.aprobacion || (factEstado(x) === "na" ? "N/A" : "Factura pendiente"),
  } : {};
  const p2 = plata ? {
    Tarifa: t.nombre || (t.falta ? `(${t.falta})` : ""), Kms2: t.modo === "fijo" ? 1 : t.km ?? "", "Aforo (Tn.)": t.tipo === "tarifario" ? t.aforo ?? "" : "",
    "Importe calculado": t.tipo === "tarifario" ? Number(t.valor) : 0, "Importe Kms.": t.modo === "km" ? Number(t.valor) : t.modo === "fijo" ? Number(t.valor) : 0, "Importe fijo": t.extra ? Number(t.extra) : "",
    "Desc tarifa %": t.descuento ? Number(t.descuento) / 100 : "", NC: "", Subtotal: t.subtotal != null ? Number(t.subtotal) : "", "Total (IVA incluido)": t.total != null ? Number(t.total) : "",
    "$ / Kms": t.por_km != null ? Number(t.por_km) : "", "$ / TN Final": t.por_tn != null ? Number(t.por_tn) : "",
    "Km facturados": t.fact?.km_fact != null ? Number(t.fact.km_fact) : "", "Precio unitario": unitarioDe(x)?.v ?? "", "Facturado": facturadoDe(x) ?? "", "Diferencia": difDe(x) != null ? difDe(x) : "",
  } : {};
  return {
    ...(plata ? { Etiquetas: x.etqTxt || "" } : {}),
    Orden: x.numero, Estado: estadoPlanilla(x.est), "N°": Number(x.n_viaje ?? 1), "Fecha de pedido": x.fecha ? fmtFecha(x.fecha) : "", "Hora / Turno": x.hora || "",
    "Deposito carga": x.origen || "", "Localidad carga": x.loc_origen || "", "Deposito descarga": x.destino || x.clientes || "", "Localidad descarga": x.loc_destino || "",
    Comentarios: x.comentarios || "", Venta: num(x.bolsas?.venta) || "", Consig: num(x.bolsas?.consig) || "", Traslado: num(x.bolsas?.traslado) || "", "Total viaje": totalBolsas(x) || "",
    "Tipo de Carga": x.tipo_carga || "", Cultivo: x.cultivo || "", Solicitado: x.pedido ? "VERDADERO" : "FALSO",
    Remito: remitosTxt(x), CPE: x.cpe || "", Kms: num(x.km) ?? "", Recorrido: x.recorrido || "",
    "KG Enviados": env ?? "", "KG Descargados": desc ?? "", "Dif. Env/Desc": env != null && desc != null ? desc - env : "",
    Solicita: x.solicita || "N/A",
    Transporte: x.cam.transporte ? `${x.cam.transporte}${x.cam.cuit ? ` - [${String(x.cam.cuit).replace(/\D/g, "")}]` : ""}` : "",
    Chofer: x.cam.chofer ? `${x.cam.chofer}${x.cam.dni ? ` - [${String(x.cam.dni).replace(/\D/g, "")}]` : ""}` : "",
    Chasis: x.cam.chasis, Acoplado: x.cam.acoplado, Equipo: x.pedido?.tipo_equipo || "",
    ...p,
    "Categoria ": x.categoria || "", "Cuenta ": x.cuenta || "", Departamento: x.departamento || "", Clase: x.clase || "", Subsidiaria: x.subsidiaria || "",
    "Tipo de movimiento": x.tipo_movimiento || "", Observaciones: x.obs_mov || "",
    ...p2,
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
const COLS_PLATA = [["Tarifa", 210], ["Kms2", 56, 1], ["Aforo (Tn.)", 70, 1], ["Importe calculado", 100, 1], ["Importe Kms.", 90, 1], ["Importe fijo", 86, 1], ["Desc tarifa %", 76, 1], ["Subtotal", 110, 1], ["Total (IVA incluido)", 120, 1], ["Km facturados", 84, 1], ["Precio unitario", 110, 1], ["Facturado", 120, 1], ["Diferencia", 100, 1], ["N° FC", 214], ["N° NC", 214], ["Aprobacion", 130]];
// Columnas que se suman en la fila de totales
const SUMAR = new Set(["Venta", "Consig", "Traslado", "Total viaje", "Kms", "KG Enviados", "KG Descargados", "Dif. Env/Desc", "Kms2", "Aforo (Tn.)", "Importe fijo", "Subtotal", "Total (IVA incluido)", "Km facturados", "Facturado", "Diferencia"]);
const PLATA_COLS = new Set(["Importe fijo", "Subtotal", "Total (IVA incluido)", "Facturado", "Diferencia"]);
// Columnas que se cargan en la línea (Admin y Logística), como en Excel: Enter baja al viaje siguiente
const EDIT_LINEA = { "Km facturados": "km_fact", Facturado: "facturado", "N° FC": "n_fc", "N° NC": "n_nc", Aprobacion: "aprobacion" };

function Movimientos({ profile }) {
  const [f, setF] = useState({ desde: "", hasta: "", tipo: "", estado: "", texto: "", subsidiaria: "", tm: "", transp: "", fact: "", etq: "", fc: "" });
  const [rows, setRows] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const esAdmin = profile.rol === "admin";
  const plata = ["admin", "logistica"].includes(profile.rol); // ven importes y cargan facturas
  const [listas, setListas] = useState([]);
  const [tarifasL, setTarifasL] = useState({ tarifas: [], tarifarios: [] });
  const [tiposCarga, setTiposCarga] = useState([]);
  useEffect(() => {
    supabase.from("listas_contables").select("id, lista, nombre").eq("activo", true).order("nombre").then(({ data }) => setListas(data || []));
    supabase.from("tipos_carga").select("id, nombre").eq("activo", true).order("nombre").then(({ data }) => setTiposCarga(data || []));
    if (profile.rol === "admin") Promise.all([
      supabase.from("tarifas").select("id, nombre, modo, valor, activa, transportista:transportistas(nombre)").order("nombre"),
      supabase.from("tarifarios").select("id, nombre, activo").order("vigente_desde", { ascending: false }),
    ]).then(([a, b]) => setTarifasL({ tarifas: a.data || [], tarifarios: b.data || [] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  // Después de cargar algo en la línea: se trae de nuevo solo ese viaje (para el facturado calculado)
  const actualizarFila = async (x) => {
    const { data } = await supabase.rpc("movimientos", { p_desde: x.fecha || f.desde || null, p_hasta: x.fecha || f.hasta || null });
    const nuevo = (data || []).find((y) => y.k === x.k && y.id === x.id);
    if (nuevo) setRows((rs) => rs.map((y) => (y.k === x.k && y.id === x.id ? nuevo : y)));
  };

  const et = useEtiquetas(plata);
  const [verEtq, setVerEtq] = useState(false);
  const etqPorId = useMemo(() => Object.fromEntries(et.etiquetas.map((e) => [e.id, e])), [et.etiquetas]);
  const conEstado = useMemo(() => rows.map((x) => {
    const etq = et.asig[claveMov(x)] || [];
    return { ...x, est: estadoMov(x), cam: camion(x), etq, etqTxt: etq.map((a) => etqPorId[a.etiqueta_id]?.nombre).filter(Boolean).join(", ") };
  }), [rows, et.asig, etqPorId]);
  const subsidiarias = [...new Set(rows.map((x) => x.subsidiaria).filter(Boolean))].sort();
  const tiposMov = [...new Set(rows.map((x) => x.tipo_movimiento).filter(Boolean))].sort();
  const transportesL = [...new Set(conEstado.map((x) => x.cam.transporte).filter(Boolean))].sort();
  const faltan = (x) => !["cancelado", "desestimado"].includes(x.est) && (!x.tipo_movimiento || (x.k !== "r" && (!x.subsidiaria || !x.cuenta || !x.categoria || (x.tipo === "interno" && (!x.departamento || !x.clase)))));
  const visibles = conEstado.filter((x) =>
    (!f.faltan || faltan(x)) && (!f.tipo || x.tipo === f.tipo) && (!f.estado || x.est === f.estado) && (!f.tm || (f.tm === "__sin" ? !x.tipo_movimiento : x.tipo_movimiento === f.tm)) &&
    (!f.subsidiaria || (f.subsidiaria === "__sin" ? !x.subsidiaria : x.subsidiaria === f.subsidiaria)) &&
    (!f.transp || x.cam.transporte === f.transp) && (!f.fact || factEstado(x) === f.fact) &&
    (!f.etq || (f.etq === "__sin" ? !x.etq.length : f.etq === "__con" ? x.etq.length > 0 : x.etq.some((a) => a.etiqueta_id === f.etq))) &&
    (!f.fc.trim() || [x.tarifa?.fact?.n_fc, x.tarifa?.fact?.n_nc].some((v) => coincideFactura(v, f.fc))) &&
    (!f.texto || [x.numero, x.origen, x.destino, x.clientes, x.cam.transporte, x.cam.chofer, x.cam.chasis, x.cam.acoplado, remitosTxt(x), x.cuenta, x.categoria, x.area, x.obs_mov, x.comentarios, x.tipo_movimiento, x.loc_origen, x.loc_destino, x.solicita, x.cpe, x.etqTxt, x.tarifa?.fact?.n_fc, x.tarifa?.fact?.n_nc].some((t) => norm(t).includes(norm(f.texto)))));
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
      const r = filaPlanilla(x, plata);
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
          {plata && <button onClick={() => setVerEtq(true)} className="border border-violet-400 text-violet-800 text-[13px] px-3 py-1.5 rounded-md bg-white">🏷 Etiquetas</button>}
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
            <div><label className={lab}>Transporte</label>
              <select value={f.transp} onChange={(e) => setF({ ...f, transp: e.target.value })} className={`${inp} sm:max-w-[220px]`}>
                <option value="">Todos</option>{transportesL.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {plata && <div><label className={lab}>Facturación</label>
              <select value={f.fact} onChange={(e) => setF({ ...f, fact: e.target.value })} className={inp}>
                <option value="">Todas</option>{Object.entries(FACT).map(([k, [t]]) => <option key={k} value={k}>{t} ({conEstado.filter((x) => factEstado(x) === k).length})</option>)}
              </select>
            </div>}
            {plata && <div><label className={lab}>Etiqueta</label>
              <select value={f.etq} onChange={(e) => setF({ ...f, etq: e.target.value })} className={`${inp} sm:max-w-[200px]`}>
                <option value="">Todas</option><option value="__con">Con alguna etiqueta ({conEstado.filter((x) => x.etq.length).length})</option>
                {et.etiquetas.map((e) => <option key={e.id} value={e.id}>{e.nombre} ({conEstado.filter((x) => x.etq.some((a) => a.etiqueta_id === e.id)).length})</option>)}
                <option value="__sin">Sin etiqueta</option>
              </select>
            </div>}
            {plata && <div><label className={lab}>N° factura / NC</label><input value={f.fc} onChange={(e) => setF({ ...f, fc: e.target.value })} placeholder="5489 o A-0002-00005489" className={`${inp} sm:w-[190px]`} /></div>}
            <div className="col-span-2 flex-1 sm:min-w-[220px]"><label className={lab}>Buscar</label><input value={f.texto} onChange={(e) => setF({ ...f, texto: e.target.value })} placeholder="Orden, cliente, localidad, transporte, patente, remito, CPE…" className={`${inp} w-full`} /></div>
            <button onClick={() => setF({ ...f, faltan: !f.faltan })} className={`col-span-2 sm:col-span-1 text-[13px] px-3 py-1.5 rounded-md border ${f.faltan ? "bg-amber-500 border-amber-500 text-white" : "bg-white border-amber-400 text-amber-800"}`}>Falta completar ({nFaltan})</button>
          </div>
        </div>

        {plata && sel.size > 0 && et.etiquetas.length > 0 && <LoteEtiquetas elegidos={visibles.filter((x) => sel.has(x.id))} etiquetas={et.etiquetas} quien={profile.nombre} onListo={et.recargar} setMsg={setMsg} />}
        {plata && sel.size > 0 && <LoteFactura elegidos={visibles.filter((x) => sel.has(x.id))} onListo={() => { setSel(new Set()); cargar(); }} setMsg={setMsg} />}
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

        {et.falta && plata && <div className="text-sm rounded p-3 border bg-amber-50 border-amber-200 text-amber-800">Para usar etiquetas falta correr migration_120.sql en Supabase.</div>}
        {visibles.length > 0 && <Resumen filas={ordenados} plata={plata} />}
        {vista === "planilla" ? (
          <Planilla filas={ordenados} onAbrir={setAbierto} esAdmin={plata} plata={plata} sel={sel} alternar={alternar} todos={(si) => setSel(si ? new Set(ordenados.map((x) => x.id)) : new Set())} onFila={actualizarFila} et={et} quien={profile.nombre} />
        ) : (
          <>
            {visibles.length > 0 && <BarraGrupos por={agruparPor} setPor={setAgruparPor} grupos={grupos} pl={pl} />}
            <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
              <div className="hidden lg:grid grid-cols-[22px_84px_150px_minmax(0,1fr)_170px_190px_130px] gap-3 px-3 py-2 bg-stone-50 border-b border-stone-200 text-[11px] font-semibold uppercase tracking-wide text-stone-500 items-center">
                <span>{plata && <input type="checkbox" checked={todosSel} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((x) => x.id)) : new Set())} className="w-4 h-4 align-middle" title="Seleccionar todos los visibles" />}</span>
                <span>Carga</span><span>Movimiento</span><span>Recorrido · mercadería</span><span>Transporte</span><span>Contables</span><span>Estado</span>
              </div>
              {grupos.map((g) => (
                <div key={g.k}>
                  <CabeceraGrupo g={g} plegado={pl.plegados.has(g.k)} onClick={() => pl.alternar(g.k)} />
                  {!pl.plegados.has(g.k) && g.xs.map((x) => <FilaLista key={x.id} x={x} etiquetas={et.etiquetas} hoyS={hoyS} esAdmin={plata} sel={sel} alternar={alternar} onAbrir={setAbierto} faltan={faltan} conf={(confEnt[x.pedido?.id] || []).length > 0 || docsDe(x).some((c) => c.doc === "remito_conformado")} activo={abierto === x.id} />)}
                </div>
              ))}
              {!cargando && !visibles.length && <div className="p-4 text-[13px] text-stone-500">No hay movimientos con esos filtros.</div>}
            </div>
          </>
        )}
      </div>

      {verEtq && <AdminEtiquetas etiquetas={et.etiquetas} asig={et.asig} onCambio={et.recargar} onCerrar={() => setVerEtq(false)} />}
      {actual && (
        <Detalle key={actual.id} x={actual} etq={et} profile={profile} esAdmin={esAdmin} plata={plata} tarifasL={tarifasL} onCerrar={() => setAbierto(null)} listas={listas} tiposCarga={tiposCarga}
          guardar={guardar} guardando={guardando} confEnt={confEnt[actual.pedido?.id] || []} docs={docsDe(actual)} recargarDocs={recargarDocs} recargar={cargar} setMsg={setMsg} />
      )}
    </NavBar>
  );
}

function FilaLista({ x, etiquetas, hoyS, esAdmin, sel, alternar, onAbrir, faltan, conf, activo }) {
  const [tt, tc] = TIPO[x.tipo];
  const [et, ec] = ESTADO[x.est];
  const falta = faltan(x);
  const bol = totalBolsas(x);
  return (
    <div onClick={() => onAbrir(x.id)} className={`cursor-pointer border-b border-stone-100 last:border-b-0 px-3 py-2 hover:bg-emerald-50/40 grid grid-cols-[22px_minmax(0,1fr)] lg:grid-cols-[22px_84px_150px_minmax(0,1fr)_170px_190px_130px] gap-x-3 gap-y-0.5 items-center text-[13px] ${activo ? "bg-emerald-50" : ""}`}>
      <span onClick={(e) => e.stopPropagation()}>{esAdmin && <input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} className="w-4 h-4 align-middle" />}</span>
      {/* Celular */}
      <div className="lg:hidden min-w-0">
        <div className="flex items-center gap-2 min-w-0"><b className="shrink-0">{x.numero}</b>{x.viaje_id && <span title="Viaje compartido (mismo camión que otro pedido)" className="shrink-0 text-[11px]">🔗</span>}<span className={`shrink-0 text-[11px] rounded px-1.5 py-0.5 ${ec}`}>{et}</span><span className="ml-auto shrink-0 text-[12px] text-stone-500">{x.fecha ? fmtFecha(x.fecha).slice(0, 5) : ""}{x.hora ? ` ${x.hora}` : ""}</span></div>
        <div className="truncate text-stone-700 text-[12.5px]">{x.origen || "—"} → {x.destino || x.clientes || "—"}</div>
        <div className="truncate text-stone-500 text-[12px]">{[x.tipo_movimiento, x.cam.transporte, falta ? "⚠ falta completar" : ""].filter(Boolean).join(" · ")}</div>
      </div>
      {/* Escritorio */}
      <span className={`hidden lg:block tabular-nums ${x.fecha === hoyS ? "text-emerald-700 font-semibold" : "text-stone-700"}`}>{x.fecha ? fmtFecha(x.fecha) : "—"}{x.hora && <span className="block text-[11.5px] text-stone-500">{x.hora} hs</span>}</span>
      <span className="hidden lg:block min-w-0">
        <b className="block truncate">{x.numero}{x.viaje_id && <span title="Viaje compartido (mismo camión que otro pedido)" className="ml-1 text-[11px]">🔗</span>}</b>
        {x.etq?.length > 0 && <span className="block"><Chips lista={x.etq} etiquetas={etiquetas || []} chico /></span>}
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
        {x.tarifa && (() => { const fe = factEstado(x); return fe && fe !== "na" ? <span className={`block text-[11px] ${FACT[fe][1]}`}>{x.tarifa.total != null ? pesos(x.tarifa.total) + " · " : ""}{FACT[fe][0]}</span> : null; })()}
      </span>
    </div>
  );
}

// Vista Planilla: columnas como el Excel, encabezado y primera columna fijos
// Cantidad de viajes y totales de lo que se está viendo (con los filtros aplicados)
function Resumen({ filas, plata }) {
  const s = (fn) => filas.reduce((a, x) => a + (Number(fn(x)) || 0), 0);
  const km = s((x) => x.tarifa?.km ?? x.km), kmF = s((x) => x.tarifa?.fact?.km_fact);
  const est = s((x) => estimadoDe(x)), fac = s((x) => facturadoDe(x)), dif = s((x) => difDe(x));
  const conFac = filas.filter((x) => facturadoDe(x) != null).length;
  const it = (l, v, c = "") => <span className="whitespace-nowrap"><span className="text-stone-500">{l}</span> <b className={`tabular-nums ${c}`}>{v}</b></span>;
  return (
    <div className="rounded-lg border border-stone-200 bg-white px-3 py-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
      {it("Viajes", fmtNum(filas.length))}
      {it("Km", fmtNum(Math.round(km)))}
      {it("Bolsas", fmtNum(s(totalBolsas)))}
      {it("Kg enviados", fmtNum(Math.round(s(kgEnviados))))}
      {plata && it("Km facturados", fmtNum(Math.round(kmF)))}
      {plata && it("Estimado (c/IVA)", pesos(est))}
      {plata && it(`Facturado (${conFac})`, pesos(fac))}
      {plata && it("Diferencia", `${dif > 0 ? "+" : dif < 0 ? "−" : ""}${pesos(Math.abs(dif))}`, Math.abs(dif) >= 1 ? "text-orange-700" : "")}
    </div>
  );
}

function Planilla({ filas, onAbrir, esAdmin, plata, sel, alternar, todos, onFila, et, quien }) {
  const [max, setMax] = useState(300);
  const COLS = plata ? [["Etiquetas", 150], ...COLS_PLANILLA, ...COLS_PLATA] : COLS_PLANILLA;
  const filasP = useMemo(() => filas.map((x) => [x, filaPlanilla(x, plata)]), [filas, plata]);
  const tot = useMemo(() => {
    const t = {};
    COLS.forEach(([c]) => { if (SUMAR.has(c)) t[c] = filasP.reduce((a, [, r]) => a + (typeof r[c] === "number" ? r[c] : 0), 0); });
    return t;
  }, [filasP]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!filas.length) return <div className="rounded-lg border border-stone-200 bg-white p-4 text-[13px] text-stone-500">No hay movimientos con esos filtros.</div>;
  const ancho = 140 + (esAdmin ? 28 : 0) + COLS.reduce((a, c) => a + c[1], 0);
  return (
    <div className="rounded-lg border border-stone-200 bg-white">
      <div className="overflow-auto max-h-[75vh]">
        <table className="text-[12px] border-separate border-spacing-0" style={{ minWidth: ancho }}>
          <thead>
            <tr className="text-[11.5px] text-stone-800">
              {esAdmin && <th className="sticky top-0 left-0 z-30 bg-amber-50 border-b border-stone-200" style={{ width: 28, minWidth: 28, maxWidth: 28, height: 26 }} />}
              <th className="sticky top-0 z-30 bg-amber-50 border-b border-r border-stone-200 px-2 text-left font-semibold whitespace-nowrap" style={{ left: esAdmin ? 28 : 0, minWidth: 140, height: 26 }}>Total · {fmtNum(filas.length)} viajes</th>
              {COLS.map(([c, w]) => <th key={c} className="sticky top-0 z-20 bg-amber-50 border-b border-stone-200 px-2 text-right font-semibold tabular-nums whitespace-nowrap" style={{ minWidth: w, height: 26 }}>{c in tot ? (PLATA_COLS.has(c) ? pesos(tot[c]) : fmtNum(Math.round(tot[c] * 100) / 100)) : ""}</th>)}
            </tr>
            <tr className="text-left text-[11px] text-stone-600">
              {esAdmin && <th className="sticky left-0 z-30 bg-stone-100 border-b border-stone-300 text-center" style={{ top: 26, width: 28, minWidth: 28, maxWidth: 28 }}>
                <input type="checkbox" className="w-3.5 h-3.5 align-middle" title="Seleccionar todos (los que se ven con los filtros)"
                  checked={filas.length > 0 && filas.every((x) => sel.has(x.id))}
                  ref={(el) => { if (el) el.indeterminate = sel.size > 0 && !filas.every((x) => sel.has(x.id)); }}
                  onChange={(e) => todos?.(e.target.checked)} />
              </th>}
              <th className="sticky z-30 bg-stone-100 border-b border-r border-stone-300 px-2 py-1.5 font-semibold" style={{ top: 26, left: esAdmin ? 28 : 0, minWidth: 140 }}>Orden</th>
              {COLS.map(([c, w, der]) => <th key={c} className={`sticky z-20 bg-stone-100 border-b border-stone-300 px-2 py-1.5 font-semibold whitespace-nowrap ${der ? "text-right" : ""}`} style={{ top: 26, minWidth: w }}>{c.trim()}</th>)}
            </tr>
          </thead>
          <tbody>
            {filasP.slice(0, max).map(([x, r]) => {
              return (
                <tr key={x.id} onClick={() => onAbrir(x.id)} className="cursor-pointer hover:[&>td]:bg-emerald-50 [&>td]:bg-white">
                  {esAdmin && <td className="sticky left-0 z-10 border-b border-stone-100 text-center" style={{ width: 28, minWidth: 28, maxWidth: 28 }} onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} /></td>}
                  <td className="sticky z-10 border-b border-r border-stone-200 px-2 py-1 font-semibold whitespace-nowrap" style={{ left: esAdmin ? 28 : 0 }}>{x.numero}{x.viaje_id && <span title="Viaje compartido (mismo camión que otro pedido)" className="ml-1">🔗</span>}</td>
                  {COLS.map(([c, w, der]) => {
                    const v = r[c];
                    const txt = c === "Desc tarifa %" && typeof v === "number" ? `${fmtNum(v * 100)} %` : typeof v === "number" ? fmtNum(Math.round(v * 100) / 100) : v;
                    const vacio = v === "" || v == null;
                    const falta = vacio && ["Tipo de movimiento", "Cuenta ", "Subsidiaria", "Categoria "].includes(c) && x.k !== "r";
                    if (plata && c === "Etiquetas") return <CeldaEtiquetas key={c} x={x} etiquetas={et.etiquetas} lista={x.etq} quien={quien} onCambio={et.recargar} w={w} />;
                    if (plata && (c === "N° FC" || c === "N° NC")) return <CeldaFactura key={c} x={x} campo={EDIT_LINEA[c]} w={w} onFila={onFila} />;
                    if (plata && EDIT_LINEA[c]) return <CeldaFact key={c} x={x} col={c} campo={EDIT_LINEA[c]} w={w} der={der} onFila={onFila} />;
                    if (c === "Precio unitario") { const u = unitarioDe(x); return <td key={c} title={unitarioTitulo(u)} className={`border-b border-stone-100 px-2 py-1 whitespace-nowrap text-right tabular-nums ${u && !u.deFact ? "text-stone-400" : ""}`}>{u ? `${pesos(u.v)}${u.u}` : ""}</td>; }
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

// N° FC / NC en la línea: letra - punto de venta - número. Guarda al salir de la celda o con Enter (y baja).
function CeldaFactura({ x, campo, w, onFila }) {
  const guardado = x.tarifa?.fact?.[campo] || "";
  const inicial = parseFactura(guardado);
  const [p, setP] = useState(inicial || { l: "", pv: "", n: "" });
  const [st, setSt] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { setP(parseFactura(guardado) || { l: "", pv: "", n: "" }); }, [guardado]);
  const guardar = async () => {
    const txt = fmtFactura(p);
    if (txt === guardado) { setErr(""); return true; }
    if (!facturaOk(p)) { setErr(errorFactura(p)); setSt("error"); return false; }
    setSt("guardando"); setErr("");
    const { error } = await supabase.rpc("facturar_movimientos", { p_items: [{ k: x.k, id: x.id, estimado: x.tarifa?.total ?? null }], p_datos: { [campo]: txt } });
    if (error) { setSt("error"); setErr(error.message); return false; }
    setSt("ok"); onFila?.(x); setTimeout(() => setSt(""), 1500);
    return true;
  };
  const bajar = (e) => {
    const td = e.target.closest("td"); const tr = td?.parentElement; const i = [...tr.children].indexOf(td);
    const sig = tr?.nextElementSibling?.children?.[i]?.querySelector("select,input");
    if (sig) sig.focus();
  };
  return (
    <td className={`border-b border-stone-100 px-1 py-0.5 !bg-sky-50/40 whitespace-nowrap ${st === "ok" ? "!bg-emerald-50" : ""}`} style={{ minWidth: w }} onClick={(e) => e.stopPropagation()}
      title={err || (inicial === null && guardado ? `Cargado antes como "${guardado}": completalo con el formato nuevo` : undefined)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) guardar(); }}>
      <NumFactura valor={p} onCambio={(v) => { setP(v); if (st === "error") setSt(""); }} chico error={st === "error" || (inicial === null && !!guardado)}
        onEnter={async (e) => { const t = e.target; if (await guardar()) bajar({ target: t }); }} onEsc={() => { setP(inicial || { l: "", pv: "", n: "" }); setErr(""); setSt(""); }} />
    </td>
  );
}

// Celda que se carga en la línea (facturación). Guarda al salir o con Enter (y baja al viaje siguiente). Esc deshace.
function CeldaFact({ x, col, campo, w, der, onFila }) {
  const f = x.tarifa?.fact || {};
  const inicial = campo === "km_fact" ? (f.km_fact != null ? String(f.km_fact).replace(".", ",") : "")
    : campo === "facturado" ? (f.facturado != null ? String(Math.round(Number(f.facturado) * 100) / 100).replace(".", ",") : "")
    : campo === "aprobacion" ? f.aprobacion || "" : f[campo] || "";
  const [v, setV] = useState(inicial);
  const [st, setSt] = useState(""); // guardando | ok | error
  const [err, setErr] = useState("");
  useEffect(() => { setV(inicial); }, [inicial]);
  const guardar = async (valor = v) => {
    if (valor === inicial) return;
    const num = (t) => String(t).replace(/\./g, "").replace(",", ".");
    const dato = campo === "km_fact" || campo === "facturado" ? (valor === "" ? "" : num(valor)) : valor;
    setSt("guardando"); setErr("");
    const { error } = await supabase.rpc("facturar_movimientos", { p_items: [{ k: x.k, id: x.id, estimado: x.tarifa?.total ?? null }], p_datos: { [campo]: dato } });
    if (error) { setSt("error"); setErr(/km_fact|Dato desconocido/.test(error.message || "") ? "Falta correr migration_117.sql" : error.message); return; }
    setSt("ok");
    onFila?.(x);
    setTimeout(() => setSt(""), 1500);
  };
  const bajar = (e) => {
    const td = e.currentTarget.closest("td"); const tr = td?.parentElement; const i = [...tr.children].indexOf(td);
    const sig = tr?.nextElementSibling?.children?.[i]?.querySelector("input,select");
    if (sig) { sig.focus(); sig.select?.(); }
  };
  const calc = campo === "facturado" && f.facturado == null && f.calc != null;
  const cls = `w-full bg-transparent px-1 py-0.5 rounded border ${st === "error" ? "border-red-400" : st === "ok" ? "border-emerald-400" : "border-transparent hover:border-stone-300 focus:border-sky-500"} focus:bg-white outline-none text-[12px] ${der ? "text-right tabular-nums" : ""}`;
  return (
    <td className="border-b border-stone-100 px-1 py-0.5 !bg-sky-50/40" style={{ minWidth: w }} onClick={(e) => e.stopPropagation()} title={err || (calc ? "Calculado con los km facturados y el acuerdo del transporte. Escribí otro importe si se facturó distinto." : campo === "facturado" && f.facturado != null && f.calc != null ? `A mano. Calculado: $ ${fmtNum(Math.round(f.calc))}` : undefined)}>
      {campo === "aprobacion" ? (
        <select value={v} onChange={(e) => { setV(e.target.value); guardar(e.target.value); }} className={cls}>
          <option value="">—</option>
          {APROBACIONES.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      ) : (
        <input value={v} placeholder={calc ? fmtNum(Math.round(f.calc * 100) / 100) : campo === "km_fact" && x.tarifa?.km ? String(x.tarifa.km) : ""}
          onChange={(e) => setV(campo === "km_fact" || campo === "facturado" ? e.target.value.replace(/[^\d.,]/g, "") : e.target.value)}
          onBlur={() => guardar()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); guardar(); bajar(e); } if (e.key === "Escape") { setV(inicial); e.currentTarget.blur(); } }}
          className={`${cls} ${calc ? "placeholder:text-sky-800 placeholder:italic" : "placeholder:text-stone-300"}`} />
      )}
    </td>
  );
}

// Bloques del detalle y del editor (fuera de los componentes para que los campos no pierdan el foco)
function Sec({ t, children }) { return <section className="space-y-1"><div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{t}</div><div className="rounded-md border border-stone-200 bg-white p-2.5 space-y-1 text-[13px]">{children}</div></section>; }
function D({ l, v, falta }) { return <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2"><span className="text-stone-500">{l}</span><span className={falta && (v == null || v === "") ? "text-amber-700" : "text-stone-800"}>{v == null || v === "" ? (falta ? "falta" : "—") : v}</span></div>; }
function Grupo({ t, children, nota }) { return <section className="space-y-1.5"><div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{t}</div><div className="rounded-md border border-stone-200 bg-white p-3 grid grid-cols-2 gap-2.5">{children}</div>{nota && <div className="text-[11.5px] text-stone-500">{nota}</div>}</section>; }

// Panel de detalle (y edición del Admin)
function Detalle({ x, etq: ETQ, profile, esAdmin, plata, tarifasL, onCerrar, listas, tiposCarga, guardar, guardando, confEnt, docs, recargarDocs, recargar, setMsg }) {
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
            <div className="flex flex-wrap items-center gap-2"><b className="text-[17px]">{x.numero}</b>{x.viaje_id && <span className="text-[11px] rounded px-1.5 py-0.5 bg-indigo-100 text-indigo-800">🔗 Viaje compartido{x.viaje_kg_total ? ` · ${fmtNum(Math.round(x.viaje_kg || 0))} de ${fmtNum(Math.round(x.viaje_kg_total))} kg del camión (${fmtNum(Math.round((x.viaje_kg || 0) / x.viaje_kg_total * 1000) / 10)} %)` : ""}: la tarifa es la del viaje completo × esta parte</span>}<span className={`text-[11px] rounded px-1.5 py-0.5 ${tc}`}>{tt}</span><span className={`text-[11.5px] font-medium rounded px-1.5 py-0.5 ${ec}`}>{et}</span></div>
            <div className="text-[12.5px] text-stone-500 mt-0.5">{x.tipo_movimiento || <span className="text-amber-700">sin tipo de movimiento</span>} · carga {x.fecha ? fmtFecha(x.fecha) : "—"}{x.hora ? ` ${x.hora} hs` : ""}</div>
          </div>
          {esAdmin && !editando && <button onClick={() => setEditando(true)} className="shrink-0 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] font-medium">✏ Editar movimiento</button>}
          <button onClick={onCerrar} className="shrink-0 text-stone-400 hover:text-stone-700 text-[22px] leading-none px-1" aria-label="Cerrar">×</button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {editando ? (
            <Editor x={x} listas={listas} tiposCarga={tiposCarga} tarifasL={tarifasL} guardar={guardar} guardando={guardando} onListo={() => setEditando(false)} />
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
                <D l="Transporte" v={[x.cam.transporte, x.cam.cuit ? `CUIT ${x.cam.cuit}` : ""].filter(Boolean).join(" · ")} />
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
              {plata && ETQ && !ETQ.falta && (
                <Sec t="Etiquetas">
                  <EditorEtiquetas x={x} etiquetas={ETQ.etiquetas} lista={x.etq} quien={profile.nombre} onCambio={ETQ.recargar} />
                </Sec>
              )}
              {plata && x.tarifa && (
                <Sec t="Tarifa y facturación">
                  <TarifaDetalle x={x} esAdmin={esAdmin} onEditar={() => setEditando(true)} />
                  <FacturaForm x={x} onListo={recargar} setMsg={setMsg} />
                </Sec>
              )}
              {x.k === "r" && esAdmin && <Sec t="N° de orden (remito suelto)"><OrdenSuelta x={x} onGuardado={recargar} setMsg={setMsg} /></Sec>}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function Editor({ x, listas, tiposCarga, tarifasL = { tarifas: [], tarifarios: [] }, guardar, guardando, onListo }) {
  const t = x.tarifa || {};
  const orig = {
    tarifa_ref: t.auto ? "" : t.ref || "", km_fact: t.km_manual ? String(t.km ?? "") : "", aforo_tn: t.aforo_manual ? String(t.aforo ?? "").replace(".", ",") : "",
    descuento_pct: t.descuento_manual ? String(t.descuento ?? "").replace(".", ",") : "", importe_extra: t.extra != null ? String(t.extra) : "",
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
      if (suelto && !["tipo_movimiento_id", "tipo_carga_id", "cultivo", "n_viaje", "recorrido", "comentarios", "tarifa_ref", "km_fact", "aforo_tn", "descuento_pct", "importe_extra"].includes(k)) continue;
      if (String(d[k] ?? "") !== String(orig[k] ?? "")) cambios[k] = ["km", "kg_descargados", "n_viaje", "km_fact", "aforo_tn", "descuento_pct", "importe_extra"].includes(k) ? numAR(d[k]) : d[k];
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
      {x.tarifa && (
        <Grupo t="Tarifa" nota="Vacío = lo que sale solo (acuerdo del transporte, km del recorrido, aforo = el mayor entre el del acuerdo (según la unidad pedida: equipo, chasis o bitren) y los kg enviados; con CPE, los kg descargados).">
          <div className="col-span-2"><label className={lab}>Tarifa</label>
            <select value={d.tarifa_ref} onChange={(e) => set("tarifa_ref", e.target.value)} className={inp}>
              <option value="">{t.auto && t.nombre ? `Automática (${t.nombre})` : t.auto ? `Automática (${t.falta || "sin tarifa"})` : "Automática"}</option>
              {(() => {
                const propias = tarifasL.tarifas.filter((y) => y.transportista?.nombre && y.transportista.nombre === x.cam.transporte);
                const otras = tarifasL.tarifas.filter((y) => !propias.includes(y));
                const opt = (y) => <option key={y.id} value={`tarifa:${y.id}`}>{y.nombre} · {y.modo === "km" ? `$ ${fmtNum(y.valor)}/km` : `$ ${fmtNum(y.valor)} fijo`}{y.activa ? "" : " (inactiva)"}</option>;
                return <>
                  {propias.length > 0 && <optgroup label={`Tarifas de ${x.cam.transporte}`}>{propias.map(opt)}</optgroup>}
                  <optgroup label="Tarifarios por km">{tarifasL.tarifarios.map((y) => <option key={y.id} value={`tarifario:${y.id}`}>{y.nombre}{y.activo ? "" : " (inactivo)"}</option>)}</optgroup>
                  <optgroup label="Especiales"><option value="comparte">Comparte factura ($ 0)</option><option value="sin">Sin costo (N/A)</option></optgroup>
                  {otras.length > 0 && <optgroup label="Otras tarifas">{otras.map(opt)}</optgroup>}
                </>;
              })()}
            </select>
          </div>
          <div><label className={lab}>Km facturados</label><input value={d.km_fact} onChange={(e) => set("km_fact", e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder={t.km != null ? String(t.km) : "km"} className={inp} /></div>
          <div><label className={lab}>Aforo (tn)</label><input value={d.aforo_tn} onChange={(e) => set("aforo_tn", e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder={t.aforo != null ? String(t.aforo).replace(".", ",") : "tn"} className={inp} /></div>
          <div><label className={lab}>Descuento %</label><input value={d.descuento_pct} onChange={(e) => set("descuento_pct", e.target.value.replace(/[^\d.,-]/g, ""))} inputMode="decimal" placeholder={t.descuento != null ? String(t.descuento) : "0"} className={inp} /></div>
          <div><label className={lab}>Importe extra $ (estadía, etc.)</label><input value={d.importe_extra} onChange={(e) => set("importe_extra", e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder="0" className={inp} /></div>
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

// Estimado de la tarifa (solo lectura)
function TarifaDetalle({ x, esAdmin, onEditar }) {
  const t = x.tarifa;
  const fila = (l, v) => <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2"><span className="text-stone-500">{l}</span><span>{v}</span></div>;
  const calc = t.tipo === "tarifario"
    ? `${pesos(t.valor)}/tn × ${fmtNum(t.aforo)} tn${t.extra ? ` + ${pesos(t.extra)}` : ""}`
    : t.modo === "km" ? `${pesos(t.valor)}/km × ${fmtNum(t.km)} km${t.extra ? ` + ${pesos(t.extra)}` : ""}`
    : t.modo === "fijo" ? `${pesos(t.valor)} fijo${t.extra ? ` + ${pesos(t.extra)}` : ""}` : t.extra ? pesos(t.extra) : "$ 0";
  return (
    <div className="space-y-1">
      {fila("Tarifa", <>{t.nombre || <span className="text-red-700">{t.falta || "sin tarifa"}</span>}{t.auto && t.nombre ? <span className="text-stone-400"> (automática)</span> : null}</>)}
      {t.tipo && fila("Km / aforo", `${t.km != null ? `${fmtNum(t.km)} km${t.km_manual ? " (a mano)" : ""}` : "— km"}${t.tipo === "tarifario" ? ` · ${t.aforo != null ? `${fmtNum(t.aforo)} tn${t.aforo_manual ? " (a mano)" : t.aforo_unidad ? ` (aforo ${String(t.unidad || "").toLowerCase()})` : ""}` : "— tn"}` : ""}`)}
      {t.subtotal != null && fila("Cálculo", `${calc}${t.descuento ? ` − ${fmtNum(t.descuento)} %` : ""}${Number(t.n) !== 1 ? ` × ${String(t.n).replace(".", ",")}` : ""}`)}
      {t.falta && t.tipo && fila("Falta", <span className="text-red-700">{t.falta}</span>)}
      {fila("Estimado", t.subtotal != null ? <b>{pesos(t.subtotal)} + IVA = {pesos(t.total)}</b> : "—")}
      {t.fact?.estimado_fijo != null && Math.abs(Number(t.fact.estimado_fijo) - Number(t.total || 0)) >= 1 && fila("Estimado al aprobar", pesos(t.fact.estimado_fijo))}
      {t.fact?.km_fact != null && fila(`Calculado con ${fmtNum(Number(t.fact.km_fact))} km facturados`, t.fact.calc != null ? <>{pesos(t.fact.calc)}{t.fact.calc_valor != null && <span className="text-stone-500"> · {pesos(t.fact.calc_valor)}{t.fact.calc_tipo === "tarifario" ? `/tn × ${fmtNum(t.fact.calc_aforo)} tn` : t.fact.calc_modo === "km" ? "/km" : " fijo"}{t.fact.calc_desc ? ` − ${fmtNum(t.fact.calc_desc)} %` : ""} + IVA</span>}</> : t.fact.falta_calc || "—")}
      {esAdmin && <button onClick={onEditar} className="text-[12.5px] text-sky-700 underline">Cambiar tarifa, km, aforo o descuento</button>}
    </div>
  );
}

// Factura del transporte (Logística y Admin): N° FC / NC, aprobación e importe facturado
function FacturaForm({ x, onListo, setMsg }) {
  const fa = x.tarifa?.fact || {};
  const est = estimadoDe(x);
  const [d, setD] = useState({ n_fc: parseFactura(fa.n_fc) || { l: "", pv: "", n: "" }, n_nc: parseFactura(fa.n_nc) || { l: "", pv: "", n: "" }, aprobacion: fa.aprobacion || "", facturado: fa.facturado != null ? String(fa.facturado).replace(".", ",") : "" });
  const [guardando, setGuardando] = useState(false);
  const num = (v) => (v === "" ? "" : String(v).replace(/\./g, "").replace(",", "."));
  const dif = d.facturado !== "" && est != null ? Number(num(d.facturado)) - Number(est) : null;
  const guardar = async (extra = {}) => {
    if (!facturaOk(d.n_fc)) return setMsg({ tipo: "error", texto: `N° factura: ${errorFactura(d.n_fc)}.` });
    if (!facturaOk(d.n_nc)) return setMsg({ tipo: "error", texto: `N° nota de crédito: ${errorFactura(d.n_nc)}.` });
    const datos = { n_fc: fmtFactura(d.n_fc), n_nc: fmtFactura(d.n_nc), aprobacion: d.aprobacion, facturado: num(d.facturado), ...extra };
    setGuardando(true);
    const { error } = await supabase.rpc("facturar_movimientos", { p_items: [{ k: x.k, id: x.id, estimado: x.tarifa?.total ?? null }], p_datos: datos });
    setGuardando(false);
    if (error) return setMsg({ tipo: "error", texto: /facturar_movimientos/.test(error.message || "") ? "Falta correr migration_95.sql en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: "Facturación guardada." });
    onListo();
  };
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white w-full";
  const lab = "block text-[11.5px] text-stone-500 mb-0.5";
  return (
    <div className="mt-2 pt-2 border-t border-stone-100 space-y-2">
      <div className="font-medium text-stone-700 text-[12.5px]">Factura del transporte</div>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><label className={lab}>N° factura (letra - punto de venta - número){fa.n_fc && !parseFactura(fa.n_fc) ? <span className="text-amber-700"> · antes: {fa.n_fc}</span> : null}</label><NumFactura valor={d.n_fc} onCambio={(v) => setD({ ...d, n_fc: v })} error={!facturaOk(d.n_fc)} /></div>
        <div className="col-span-2"><label className={lab}>N° nota de crédito{fa.n_nc && !parseFactura(fa.n_nc) ? <span className="text-amber-700"> · antes: {fa.n_nc}</span> : null}</label><NumFactura valor={d.n_nc} onCambio={(v) => setD({ ...d, n_nc: v })} error={!facturaOk(d.n_nc)} /></div>
        <div><label className={lab}>Aprobación</label>
          <select value={d.aprobacion} onChange={(e) => setD({ ...d, aprobacion: e.target.value })} className={inp}>
            <option value="">—</option>{APROBACIONES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div><label className={lab}>Facturado $ (total con IVA)</label>
          <div className="flex gap-1"><input value={d.facturado} onChange={(e) => setD({ ...d, facturado: e.target.value.replace(/[^\d.,]/g, "") })} inputMode="decimal" placeholder={est != null ? String(Math.round(est)) : ""} className={inp} />
            {est != null && <button type="button" title="Igual al estimado" onClick={() => setD({ ...d, facturado: String(Math.round(est * 100) / 100).replace(".", ",") })} className="shrink-0 px-2 rounded-md border border-stone-300 text-[12px]">= est.</button>}</div>
        </div>
      </div>
      {dif != null && <div className={`text-[12.5px] ${Math.abs(dif) < 1 ? "text-emerald-700" : "text-orange-700"}`}>{Math.abs(dif) < 1 ? "Coincide con el estimado." : `Diferencia con el estimado: ${dif > 0 ? "+" : "−"}${pesos(Math.abs(dif))} (facturó ${dif > 0 ? "de más" : "de menos"}).`}</div>}
      <div className="flex flex-wrap gap-2">
        <button disabled={guardando} onClick={() => guardar()} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-50">{guardando ? "Guardando…" : "Guardar factura"}</button>
        {fa.por && <span className="self-center text-[11.5px] text-stone-400">Última carga: {fa.por} · {new Date(fa.at).toLocaleString("es-AR")}</span>}
      </div>
      <div className="text-[11.5px] text-stone-500">Si el transporte facturó distinto: &quot;Ok&quot; y el importe facturado acepta la diferencia; &quot;Rechazada&quot; si se le devuelve la factura. Al aprobar, el estimado queda fijo como referencia.</div>
    </div>
  );
}

// Cargar la misma factura a varios movimientos (Logística y Admin)
function LoteFactura({ elegidos, onListo, setMsg }) {
  const [d, setD] = useState({ n_fc: { l: "", pv: "", n: "" }, aprobacion: "Ok", igual: true });
  const [guardando, setGuardando] = useState(false);
  const total = elegidos.reduce((a, x) => a + Number(x.tarifa?.total || 0), 0);
  const sinTarifa = elegidos.filter((x) => x.tarifa?.total == null).length;
  const guardar = async () => {
    if (!facturaOk(d.n_fc)) return setMsg({ tipo: "error", texto: `N° factura: ${errorFactura(d.n_fc)}.` });
    setGuardando(true);
    const fc = fmtFactura(d.n_fc);
    const datos = { aprobacion: d.aprobacion, ...(fc ? { n_fc: fc } : {}), ...(d.igual ? { facturado: "estimado" } : {}) };
    const { data, error } = await supabase.rpc("facturar_movimientos", { p_items: elegidos.map((x) => ({ k: x.k, id: x.id, estimado: x.tarifa?.total ?? null })), p_datos: datos });
    setGuardando(false);
    if (error) return setMsg({ tipo: "error", texto: /facturar_movimientos/.test(error.message || "") ? "Falta correr migration_95.sql en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: `Factura cargada en ${data} movimiento(s).` });
    onListo();
  };
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
  return (
    <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 space-y-2">
      <div className="text-[13px] font-medium text-emerald-900">Cargar factura a {elegidos.length} movimiento(s) · estimado total {pesos(total)}{sinTarifa ? <span className="font-normal text-orange-700"> · {sinTarifa} sin tarifa</span> : null}</div>
      <div className="flex flex-wrap items-end gap-2 text-[13px]">
        <div><label className="block text-[11.5px] text-stone-500 mb-0.5">N° factura</label><NumFactura valor={d.n_fc} onCambio={(v) => setD({ ...d, n_fc: v })} error={!facturaOk(d.n_fc)} /></div>
        <div><label className="block text-[11.5px] text-stone-500 mb-0.5">Aprobación</label>
          <select value={d.aprobacion} onChange={(e) => setD({ ...d, aprobacion: e.target.value })} className={inp}>{APROBACIONES.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        </div>
        <label className="flex items-center gap-1.5 pb-1.5"><input type="checkbox" checked={d.igual} onChange={(e) => setD({ ...d, igual: e.target.checked })} /> Facturado = estimado de cada uno</label>
        <button disabled={guardando} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white disabled:opacity-50">{guardando ? "Guardando…" : "Aplicar"}</button>
      </div>
      <div className="text-[11.5px] text-stone-600">Si alguno vino con otro importe, abrilo y cargá el facturado a mano.</div>
    </div>
  );
}
