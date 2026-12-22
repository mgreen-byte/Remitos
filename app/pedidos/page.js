"use client";
import AvisoPendientesContables from "@/components/AvisoPendientesContables";
import { faltanContables, textoFaltan } from "@/components/CompletarContables";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";
import { confirmar } from "@/lib/confirmar";
import { cargarViajes, textoViaje, tituloViaje } from "@/lib/viajes";
// Pedidos de unidad (Admin y Logística): cada orden de carga activa a clientes se asigna a uno de los
// transportes del portal, que la acepta (cargando chofer y patentes) o la rechaza.
import { ListaConformesEntrega } from "@/components/ConformeEntrega";
import { puedeBorrar as puedeBorrarConf } from "@/lib/conformes";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import PedidoUnidad from "@/components/PedidoUnidad";
import RecorridoInterno from "@/components/RecorridoInterno";
import { resumenSeguimiento } from "@/lib/seguimiento";
import AsignacionPedido, { ESTADOS_PEDIDO } from "@/components/AsignacionPedido";
import HoraOrden from "@/components/HoraOrden";
import ParadasExtraOrden from "@/components/ParadasExtraOrden";
import { agrupar, usePlegados, usePref, CabeceraGrupo, BarraGrupos } from "@/components/GruposPlegables";
import { ccAvisos } from "@/components/AvisoOrden";
import { supabase } from "@/lib/supabaseClient";
import { traerPaginas } from "@/lib/traerPaginas";
import { traerTodo } from "@/lib/despachos";
import { fmtFecha, fmtNum, friendlyError, norm, urlBase } from "@/lib/util";
import { estadoInterno, nombrePunto, lugarTexto, cargaTexto, horaTexto, correoSolicitante, correoPlantaInterno } from "@/lib/pedidosInternos";
import { urlOutlookApp, urlOutlookWeb } from "@/lib/avisoOrden";
import { PEDIDOS_DESDE, estadoPedido, resumenOrden } from "@/lib/pedidosPortal";

export default function PedidosPage() {
  return <AuthGuard roles={["admin", "logistica"]}>{(profile) => <Pedidos profile={profile} />}</AuthGuard>;
}

const hoyAR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const ORDENES = {
  carga_desc: "Fecha de carga (más recientes arriba)",
  carga: "Fecha de carga (más viejas arriba)",
  numero: "Número de orden",
  creada: "Recién cargadas primero",
  transporte: "Transporte",
  asignado: "Fecha de asignación",
};
const TABS = ["por_confirmar", "sin", "asignado", "falta_unidad", "aceptado", "en_ejecucion", "finalizado", "rechazado", "remitida", "retira", "desestimado", "cancelado"];
const TABS_SEL = ["por_confirmar", "sin", "asignado", "rechazado", "desestimado"]; // pestañas con selección (confirmar internos / desestimar órdenes)
const TABS_UNIR = ["todos", "sin", "asignado", "falta_unidad", "aceptado", "rechazado"]; // pestañas donde se pueden unir pedidos en un viaje
const TIPOS = [["todos", "Todos"], ["clientes", "Clientes"], ["traslados", "Traslados"], ["internos", "Internos"]];
// Estado del interno → pestaña
const tabInterno = (e) => ({ pendiente: "por_confirmar", confirmado: "sin", programado: "aceptado" }[e] || e);

function Pedidos({ profile }) {
  const esAdmin = profile.rol === "admin";
  const [ordenes, setOrdenes] = useState([]);
  const [lineas, setLineas] = useState({});
  const [pedidos, setPedidos] = useState({});
  const [confEnt, setConfEnt] = useState({}); // pedido de unidad -> remitos conformados que subió el transporte
  const [marcas, setMarcas] = useState({}); // pedido de unidad -> marcas por parada (Llegó / Cargó / Descargó)
  const segVer = (pid) => (pid && (marcas[pid] || []).length ? { marcas: marcas[pid], fotos: (confEnt[pid] || []).filter((c) => c.parada), puedeMarcar: false, onMarcar: () => {} } : null);
  const [transportes, setTransportes] = useState([]);
  const [plantas, setPlantas] = useState([]);
  const [productos, setProductos] = useState([]);
  const [cc, setCc] = useState("");
  const [tab, setTab] = useState("sin");
  const [busca, setBusca] = useState("");
  const [orden, setOrden] = useState(() => { try { return localStorage.getItem("pedidosOrden2") || "carga_desc"; } catch { return "carga_desc"; } });
  const [abierto, setAbierto] = useState(null); // orden con el recorrido desplegado
  const [cargando, setCargando] = useState(true);
  const [msg, setMsg] = useState(null);
  const [verConfig, setVerConfig] = useState(false);
  const [internos, setInternos] = useState([]);
  const [tipo, setTipo] = useState(() => { try { return new URLSearchParams(window.location.search).get("tipo") === "interno" ? "internos" : localStorage.getItem("pedidosTipo") || "todos"; } catch { return "todos"; } });
  const [cancelarPi, setCancelarPi] = useState(null); // { id, motivo }
  const [viajes, setViajes] = useState({}); // "o:id" / "i:id" -> { viaje, otros: [números] }
  const puedeUnir = ["admin", "logistica"].includes(profile.rol);
  useEffect(() => {
    const ok = new URLSearchParams(window.location.search).get("ok");
    if (ok) { setMsg({ tipo: "ok", texto: `Pedido interno guardado: ${ok}.` }); setTab("por_confirmar"); }
  }, []);

  const cargar = useCallback(async () => {
    const [o, p, t, pl, pr, pi] = await Promise.all([
      traerPaginas(() => supabase.from("ordenes_carga").select("*, transportista:transportistas(nombre, cuit), chofer:choferes(nombre, dni, telefono)").eq("estado", "activa").gte("created_at", PEDIDOS_DESDE).order("fecha_carga", { ascending: true, nullsFirst: false }).order("id")),
      traerPaginas(() => supabase.from("pedidos_unidad").select("*").order("id")),
      supabase.from("transportistas").select("id, nombre, cuit, portal, correos_aviso").order("nombre"),
      supabase.from("plantas").select("*").order("nombre"),
      supabase.from("productos").select("id, kg_por_unidad"),
      supabase.rpc("pedidos_internos_lista", { p_desde: PEDIDOS_DESDE.slice(0, 10) }),
    ]);
    setInternos(pi.error ? [] : pi.data || []);
    cargarViajes(supabase).then(setViajes);
    if (p.error) { setCargando(false); return setMsg({ tipo: "error", texto: /pedidos_unidad/.test(p.error.message || "") ? "Falta correr migration_69.sql en Supabase." : friendlyError(p.error) }); }
    const ords = o.data || [];
    const ids = ords.map((x) => x.id);
    const ls = {};
    for (let i = 0; i < ids.length; i += 150) {
      const lote = ids.slice(i, i + 150);
      const rows = await traerTodo(() => supabase.from("v_ordenes_lineas_saldo").select("*").in("orden_id", lote).order("id"));
      for (const l of rows) (ls[l.orden_id] ||= []).push(l);
    }
    setOrdenes(ords);
    setLineas(ls);
    setPedidos(Object.fromEntries((p.data || []).filter((x) => x.orden_id).map((x) => [x.orden_id, x])));
    setTransportes(t.data || []);
    traerPaginas(() => supabase.from("entrega_conformes").select("id, pedido_id, path, nombre, tipo, created_at, subido_por, subido_por_nombre, parada, parada_nombre").order("created_at").order("id")).then(({ data: ce, error: ee }) => {
      if (ee) return;
      const m = {};
      for (const c of ce || []) (m[c.pedido_id] ||= []).push(c);
      setConfEnt(m);
    });
    traerPaginas(() => supabase.from("viaje_marcas").select("pedido_id, parada, parada_nombre, tipo, evento, at, por_nombre, lat, lng").order("at").order("id")).then(({ data: vm, error: ev }) => {
      if (ev) return;
      const m = {};
      for (const x of vm || []) (m[x.pedido_id] ||= []).push(x);
      setMarcas(m);
    });
    setPlantas(pl.data || []);
    setProductos(pr.data || []);
    setCargando(false);
  }, []);
  useEffect(() => { cargar(); ccAvisos().then(setCc); }, [cargar]);

  // Tipo de movimiento (para Movimientos): Admin lo puede dejar elegido al pedir la unidad
  const [tiposMov, setTiposMov] = useState([]);
  const [movTipo, setMovTipo] = useState({}); // "o:<id>" / "i:<id>" → tipo_movimiento_id
  const cargarTiposMov = useCallback(async () => {
    if (profile.rol !== "admin") return;
    const [{ data: tl }, { data: md }] = await Promise.all([
      supabase.from("listas_contables").select("id, nombre, activo").eq("lista", "tipo_movimiento").order("nombre"),
      traerPaginas(() => supabase.from("movimiento_datos").select("mov_k, mov_id, tipo_movimiento_id").in("mov_k", ["o", "i"]).not("tipo_movimiento_id", "is", null).order("mov_k").order("mov_id")),
    ]);
    setTiposMov((tl || []).filter((x) => x.activo !== false));
    setMovTipo(Object.fromEntries((md || []).map((x) => [`${x.mov_k}:${x.mov_id}`, x.tipo_movimiento_id])));
  }, [profile.rol]);
  useEffect(() => { cargarTiposMov(); }, [cargarTiposMov]);
  const selTipoMov = (k, id) => {
    if (profile.rol !== "admin" || !tiposMov.length) return null;
    const v = movTipo[`${k}:${id}`] || "";
    return (
      <select
        value={v}
        onChange={async (e) => {
          const nuevo = e.target.value;
          const { error } = await supabase.rpc("editar_movimientos", { p_items: [{ k, id }], p_datos: { tipo_movimiento_id: nuevo } });
          if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
          setMovTipo((m) => ({ ...m, [`${k}:${id}`]: nuevo }));
        }}
        title="Tipo de movimiento (sale en Movimientos)"
        className={`border rounded-md px-2 py-0.5 text-[12.5px] bg-white max-w-[260px] ${v ? "border-stone-300" : "border-stone-200 text-stone-500"}`}
      >
        <option value="">Tipo de movimiento: automático</option>
        {tiposMov.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
      </select>
    );
  };

  const delPortal = transportes.filter((t) => t.portal);
  const nomT = (id) => transportes.find((t) => t.id === id)?.nombre || "";

  const filas = useMemo(() => ordenes.map((o) => {
    const r = resumenOrden(lineas[o.id] || [], o, plantas);
    const p = pedidos[o.id];
    let estado = estadoPedido(o, p);
    // Ya remitida entera (sin saldo) y sin transporte pedido por la plataforma: no hay nada que asignar
    const sinSaldo = (lineas[o.id] || []).length > 0 && (lineas[o.id] || []).every((l) => Number(l.saldo) <= 0);
    if (sinSaldo && (estado === "sin" || estado === "rechazado")) estado = "remitida";
    return { o, ...r, estado };
  }).filter((f) => f.ls.length), [ordenes, lineas, pedidos, plantas]);

  // Órdenes e internos juntos, filtrados por tipo
  // Filtro por transporte (el del pedido; si no hay pedido, el camión cargado en la orden / interno)
  const [fTransp, setFTransp] = useState(() => { try { return localStorage.getItem("pedidosTransp") || ""; } catch { return ""; } });
  const cambiarTransp = (v) => { setFTransp(v); try { localStorage.setItem("pedidosTransp", v); } catch {} };
  const transpDe = (x) => (x.k === "o" ? pedidos[x.f.o.id]?.transportista_id || x.f.o.transportista_id : x.pi.pedido?.transportista_id || x.pi.transportista_id) || "";
  const itemsTipo = useMemo(() => [
    ...filas.map((f) => ({ k: "o", id: f.o.id, estado: f.estado, f, tipo: f.o.modalidad === "traslado" ? "traslados" : "clientes" })),
    ...internos.map((pi) => ({ k: "i", id: pi.id, estado: tabInterno(estadoInterno(pi)), pi, tipo: "internos" })),
  ].filter((x) => tipo === "todos" || x.tipo === tipo), [filas, internos, tipo]);
  const CERRADOS = ["finalizado", "cancelado", "desestimado", "remitida", "retira"];
  const opcionesTransp = useMemo(() => {
    const m = new Map();
    for (const x of itemsTipo) {
      const id = transpDe(x) || "__sin";
      const e = m.get(id) || { id, nombre: id === "__sin" ? "Sin transporte" : nomT(id) || "(transporte)", total: 0, pend: 0 };
      e.total++;
      if (!CERRADOS.includes(x.estado)) e.pend++;
      m.set(id, e);
    }
    return [...m.values()].sort((a, b) => (a.id === "__sin") - (b.id === "__sin") || a.nombre.localeCompare(b.nombre));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsTipo, pedidos, transportes]);
  const items = useMemo(() => (!fTransp ? itemsTipo : itemsTipo.filter((x) => (transpDe(x) || "__sin") === fTransp)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemsTipo, fTransp, pedidos]);
  const cuenta = (e) => items.filter((x) => x.estado === e).length;
  const datos = (x) => (x.k === "o"
    ? { numero: x.f.o.numero, creada: x.f.o.created_at, fecha: x.f.o.fecha_carga, p: pedidos[x.f.o.id] }
    : { numero: x.pi.numero, creada: x.pi.created_at, fecha: x.pi.fecha_carga, p: x.pi.pedido });
  const ordenar = (xs) => {
    const k = (x) => {
      const d = datos(x);
      if (orden === "numero") return d.numero;
      if (orden === "creada") return d.creada;
      if (orden === "transporte") return nomT(d.p?.transportista_id) || "~";
      if (orden === "asignado") return d.p?.asignado_at || "~";
      return d.fecha || "9999";
    };
    const num = (x) => String(x).replace(/\d+/g, (d) => d.padStart(8, "0"));
    const out = [...xs].sort((a, b) => num(k(a)).localeCompare(num(k(b))) || num(datos(a).numero).localeCompare(num(datos(b).numero)));
    return orden === "carga_desc" || orden === "creada" ? out.reverse() : out;
  };
  const textoBusca = (x) => (x.k === "o"
    ? [x.f.o.numero, ...x.f.clientes, ...x.f.dest, ...x.f.deps, nomT(pedidos[x.f.o.id]?.transportista_id)]
    : [x.pi.numero, x.pi.area, x.pi.solicitante_nombre, x.pi.carga?.nombre, x.pi.descarga?.nombre, lugarTexto(x.pi.carga), lugarTexto(x.pi.descarga), x.pi.tipo_carga, nomT(x.pi.pedido?.transportista_id)]);
  const visibles = ordenar(items.filter((x) => (tab === "todos" || x.estado === tab) && (!busca || textoBusca(x).some((t) => norm(t).includes(norm(busca))))));
  const [sel, setSel] = useState(new Set());
  useEffect(() => setSel(new Set()), [tab]);
  const conSel = TABS_SEL.includes(tab) || (puedeUnir && TABS_UNIR.includes(tab));
  const alternar = (id) => setSel((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todosSel = visibles.length > 0 && visibles.every((x) => sel.has(x.id));
  const [cuentas, setCuentas] = useState([]);
  const [cuentaLote, setCuentaLote] = useState("");
  useEffect(() => { supabase.from("listas_contables").select("id, nombre").eq("lista", "cuenta").eq("activo", true).order("nombre").then(({ data }) => setCuentas(data || [])); }, []);
  const [cuentaDe, setCuentaDe] = useState({}); // id interno -> cuenta elegida en la tarjeta
  // Categoría: como la Cuenta, la completa Logística (obligatoria para confirmar)
  const [categorias, setCategorias] = useState([]);
  const [categoriaLote, setCategoriaLote] = useState("");
  const [categoriaDe, setCategoriaDe] = useState({});
  useEffect(() => { supabase.from("listas_contables").select("id, nombre").eq("lista", "categoria").eq("activo", true).order("nombre").then(({ data }) => setCategorias(data || [])); }, []);
  const fijarCategoria = async (pi, cat) => {
    setCategoriaDe((x) => ({ ...x, [pi.id]: cat }));
    if (pi.estado === "pendiente") return; // se guarda al confirmar
    const { error } = await supabase.rpc("fijar_categoria_interno", { p_id: pi.id, p_categoria: cat || null });
    if (error) return setMsg({ tipo: "error", texto: /fijar_categoria_interno/.test(error.message || "") ? "Falta correr migration_87.sql en Supabase." : friendlyError(error) });
    cargar();
  };
  const fijarCuenta = async (pi, cuenta) => {
    setCuentaDe((x) => ({ ...x, [pi.id]: cuenta }));
    if (pi.estado === "pendiente") return; // se guarda al confirmar
    const { error } = await supabase.rpc("fijar_cuenta_interno", { p_id: pi.id, p_cuenta: cuenta || null });
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    cargar();
  };
  const confirmarSel = async (ids, cuenta, categoria) => {
    // Cuenta elegida en cada tarjeta (si cambió) y, para los que no tienen, la del lote
    for (const id of ids) {
      const pi = internos.find((y) => y.id === id);
      const c = cuentaDe[id];
      if (pi && c && c !== pi.cuenta_id) {
        const { error } = await supabase.rpc("fijar_cuenta_interno", { p_id: id, p_cuenta: c });
        if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
      }
      const k = categoriaDe[id];
      if (pi && k && k !== pi.categoria_id) {
        const { error } = await supabase.rpc("fijar_categoria_interno", { p_id: id, p_categoria: k });
        if (error) return setMsg({ tipo: "error", texto: /fijar_categoria_interno/.test(error.message || "") ? "Falta correr migration_87.sql en Supabase." : friendlyError(error) });
      }
    }
    const { data, error } = await supabase.rpc("confirmar_pedidos_internos", { p_ids: ids, p_cuenta: cuenta || null, p_categoria: categoria || null });
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    setMsg({ tipo: "ok", texto: `${data} pedido(s) confirmados: ya se pueden asignar (pestaña Sin asignar).` });
    setSel(new Set());
    cargar();
  };
  const unirSel = async () => {
    const xs = visibles.filter((x) => sel.has(x.id));
    if (xs.length < 2) return;
    const asign = xs.filter((x) => (x.k === "o" ? pedidos[x.f.o.id] : x.pi.pedido)?.transportista_id);
    const nums = xs.map((x) => (x.k === "o" ? x.f.o.numero : x.pi.numero)).join(" + ");
    const ok = await confirmar(
      `Unir en un viaje compartido\n\n${nums} van a ir en el mismo camión.\n\nLo que hagas en el pedido de unidad de uno (asignar, reasignar, cargar la unidad, aceptar / rechazar) se copia a los demás. El chofer recibe un solo link con el recorrido completo. En Movimientos el viaje se reparte según los kg de cada pedido (se puede editar).` + (asign.length ? "\n\nHay pedidos ya asignados: van a quedar todos con el mismo transporte y unidad, y hay que volver a avisarle al transporte de cada uno." : ""),
      { aceptar: "Unir" });
    if (!ok) return;
    const { error } = await supabase.rpc("unir_viaje", { p_items: xs.map((x) => ({ k: x.k, id: x.id })) });
    if (error) return setMsg({ tipo: "error", texto: /unir_viaje/.test(error.message || "") ? "Falta correr migration_110.sql en Supabase." : friendlyError(error) });
    setSel(new Set());
    setMsg({ tipo: "ok", texto: `Viaje compartido: ${nums}.` + (asign.length ? " Avisale al transporte de nuevo (en cada pedido)." : "") });
    cargar();
  };
  const separarViaje = async (vj, numero) => {
    const ok = await confirmar(`¿Separar el viaje compartido?\n\n${numero} y ${vj.otros.join(", ")} vuelven a ser pedidos independientes. Cada uno queda con el transporte y la unidad que tiene ahora.`, { aceptar: "Separar" });
    if (!ok) return;
    const { error } = await supabase.rpc("separar_viaje", { p_viaje: vj.viaje });
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    setMsg({ tipo: "ok", texto: "Viaje separado." });
    cargar();
  };
  const desestimarSel = async () => {
    if (tab === "por_confirmar") return confirmarSel(visibles.filter((x) => x.k === "i" && sel.has(x.id)).map((x) => x.id), cuentaLote, categoriaLote);
    const ids = visibles.filter((x) => x.k === "o" && sel.has(x.id)).map((x) => x.id);
    if (!ids.length) return setMsg({ tipo: "error", texto: "Desestimar es solo para órdenes de carga. Un pedido interno se cancela." });
    const volver = tab === "desestimado";
    const { data, error } = await supabase.rpc("desestimar_pedidos", { p_ordenes: ids, p_valor: !volver });
    if (error) return setMsg({ tipo: "error", texto: /desestimar_pedidos/.test(error.message || "") ? "Falta correr migration_73.sql en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: volver ? `${data} orden(es) volvieron a pendientes.` : `${data} orden(es) desestimadas: ya no aparecen como pendientes.` });
    setSel(new Set());
    cargar();
  };
  const cambiarOrden = (v) => { setOrden(v); try { localStorage.setItem("pedidosOrden2", v); } catch {} };
  const cambiarTipo = (v) => { setTipo(v); try { localStorage.setItem("pedidosTipo", v); } catch {} };
  const cancelarInterno = async () => {
    const { error } = await supabase.rpc("cancelar_pedido_interno", { p_id: cancelarPi.id, p_motivo: cancelarPi.motivo || "" });
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    setCancelarPi(null);
    setMsg({ tipo: "ok", texto: "Pedido cancelado. Avisale al solicitante si hace falta." });
    cargar();
  };
  const avisarSolicitante = async (pi, web) => {
    const m = correoSolicitante({ pi, usuario: profile.nombre, url: `${urlBase()}/solicitudes` });
    if (!m.para) return setMsg({ tipo: "error", texto: "No encuentro el correo del solicitante." });
    if (web) window.open(urlOutlookWeb(m), "_blank"); else window.location.href = urlOutlookApp(m);
    await supabase.rpc("marcar_interno_avisado", { p_id: pi.id, p_a: "solicitante" });
    cargar();
  };

  // Remitos vinculados a un pedido interno: generar uno nuevo (Genérico) o vincular uno ya emitido.
  const [vinc, setVinc] = useState(null); // { id, q, res, buscando }
  const buscarRemitos = async () => {
    const q = String(vinc?.q || "").trim();
    if (!q) return;
    setVinc((v) => ({ ...v, buscando: true }));
    const m = q.match(/^(\d+)\s*-\s*(\d+)$/);
    let qq = supabase.from("remitos").select("id, punto_venta, numero, fecha, cliente_nombre, estado, pedido_interno_id").order("fecha", { ascending: false }).limit(15);
    qq = m ? qq.eq("punto_venta", Number(m[1])).eq("numero", Number(m[2])) : /^\d+$/.test(q) ? qq.eq("numero", Number(q)) : qq.ilike("cliente_nombre", `%${q}%`);
    const { data, error } = await qq;
    if (error) { setVinc((v) => ({ ...v, buscando: false })); return setMsg({ tipo: "error", texto: friendlyError(error) }); }
    setVinc((v) => ({ ...v, buscando: false, res: data || [] }));
  };
  const vincularRemito = async (pi, r) => {
    const { error } = await supabase.rpc("vincular_remito_interno", { p_interno: pi.id, p_remito: r.id });
    if (error) return setMsg({ tipo: "error", texto: /vincular_remito_interno/.test(error.message || "") ? "Falta correr migration_78.sql en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: `Remito ${r.punto_venta}-${r.numero} vinculado a ${pi.numero}.` });
    setVinc(null);
    cargar();
  };
  const desvincularRemito = async (pi, r) => {
    if (!window.confirm(`¿Quitar el remito ${r.numero} del pedido ${pi.numero}? El remito no se anula.`)) return;
    const { error } = await supabase.rpc("desvincular_remito_interno", { p_remito: r.id });
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    cargar();
  };
  const pad = (n, k) => String(n ?? "").padStart(k, "0");

  // Planta asignada al pedido interno (hace el remito y recibe el aviso)
  const asignarPlanta = async (pi, planta) => {
    const { error } = await supabase.rpc("asignar_planta_interno", { p_id: pi.id, p_planta: planta || null });
    if (error) return setMsg({ tipo: "error", texto: /asignar_planta_interno/.test(error.message || "") ? "Falta correr migration_80.sql en Supabase." : friendlyError(error) });
    cargar();
  };
  const avisarPlanta = async (pi, web) => {
    const pl = plantas.find((x) => x.id === pi.planta_id);
    const m = correoPlantaInterno({ pi, planta: pl, cc, usuario: profile.nombre, url: `${urlBase()}/ordenes?pi=${encodeURIComponent(pi.numero)}` });
    if (!m.para) return setMsg({ tipo: "error", texto: `La planta ${pl?.nombre || ""} no tiene correos de aviso: cargalos en Administración → Plantas.` });
    if (web) window.open(urlOutlookWeb(m), "_blank"); else window.location.href = urlOutlookApp(m);
    await supabase.rpc("marcar_interno_avisado", { p_id: pi.id, p_a: "planta" });
    cargar();
  };

  const guardarT = async (t, cambios) => {
    const { error } = await supabase.from("transportistas").update(cambios).eq("id", t.id);
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    setTransportes((xs) => xs.map((x) => (x.id === t.id ? { ...x, ...cambios } : x)));
  };

  const detalleInterno = (x) => {
    const pi = x.pi;
    const e = estadoInterno(pi);
    const contables = [pi.departamento, pi.clase, pi.categoria, pi.subsidiaria].filter(Boolean);
    const cuentaSel = cuentaDe[pi.id] ?? pi.cuenta_id ?? "";
    const categoriaSel = categoriaDe[pi.id] ?? pi.categoria_id ?? "";
    const fhs = (t) => (t ? new Date(t).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
          <span className="rounded px-1.5 py-0.5 bg-teal-100 text-teal-800 font-medium">Interno · {pi.area || "sin área"}</span>
          {faltanContables(pi) && <span className="rounded px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-medium" title="Lo completan los solicitantes del área">Pendiente: {textoFaltan(pi)}</span>}
          {pi.grupo_total > 1 && <span className="text-stone-500">camión {pi.grupo_n} de {pi.grupo_total}</span>}
          <span className="text-stone-600">{pi.tipo_unidad || "unidad a definir"}</span>
          {selTipoMov("i", pi.id)}
          {pi.traspaso && <span className="rounded px-1.5 py-0.5 bg-stone-200 text-stone-700">Traspaso de stock</span>}
          <span className="text-stone-700">{cargaTexto(pi)}</span>
        </div>
        <div className="text-[13px] text-stone-700"><span className="text-stone-500">Carga en:</span> {nombrePunto(pi.carga)} <span className="text-stone-500">({lugarTexto(pi.carga)})</span>{(pi.paradas || []).map((pa, i) => <span key={i}> <span className="text-stone-400">→</span> {nombrePunto(pa)}</span>)} <span className="text-stone-400">→</span> <span className="text-stone-500">Descarga:</span> {nombrePunto(pi.descarga)} <span className="text-stone-500">({lugarTexto(pi.descarga)})</span></div>
        <div className="text-[12px] text-stone-500">Pidió {pi.solicitante_nombre || "—"} · {fhs(pi.created_at)}{contables.length ? ` · ${contables.join(" · ")}` : ""}{pi.confirmado_por_nombre ? ` · confirmó ${pi.confirmado_por_nombre}` : ""}</div>
        {pi.comentarios && <div className="text-[12.5px] bg-sky-50 border border-sky-200 rounded px-2 py-1">{pi.comentarios}</div>}
        {e === "cancelado" && <div className="text-[12.5px] text-stone-500">Cancelado por {pi.cancelado_por_nombre} ({fhs(pi.cancelado_at)}): {pi.motivo_cancelacion}</div>}
        {e !== "cancelado" && (
          <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
            <label className={`flex items-center gap-1 ${pi.planta_id ? "text-stone-600" : "text-amber-800"}`}>Planta que hace el remito:
              <select value={pi.planta_id || ""} onChange={(ev) => asignarPlanta(pi, ev.target.value)} className={`border rounded-md px-1.5 py-1 text-[12.5px] bg-white max-w-[240px] ${pi.planta_id ? "border-stone-300" : "border-amber-400"}`}>
                <option value="">— sin planta —</option>
                {plantas.filter((p0) => p0.activa !== false).map((p0) => <option key={p0.id} value={p0.id}>{String(p0.nombre).split("|")[0].trim()}</option>)}
              </select>
            </label>
            {pi.planta_id && e !== "pendiente" && <>
              <button onClick={() => avisarPlanta(pi, false)} className={`px-2.5 py-1 rounded-md border ${pi.avisado_planta_at ? "bg-white border-stone-300 text-stone-700" : "bg-sky-700 border-sky-700 text-white"}`}>{pi.avisado_planta_at ? "✉ Volver a avisar a la planta" : "✉ Avisar a la planta"}</button>
              <button onClick={() => avisarPlanta(pi, true)} className="text-[12px] text-stone-500 underline px-1">Outlook web</button>
              <span className={`text-[11.5px] ${pi.avisado_planta_at ? "text-stone-400" : "text-amber-700"}`}>{pi.avisado_planta_at ? `avisada ${fhs(pi.avisado_planta_at)}${pi.avisado_planta_por ? ` por ${pi.avisado_planta_por}` : ""}` : "planta sin avisar"}</span>
            </>}
          </div>
        )}
        {e !== "pendiente" && e !== "cancelado" && (
          <>
          <AsignacionPedido interno={pi} viaje={viajes[`i:${pi.id}`]} onSeparar={puedeUnir ? (vj) => separarViaje(vj, pi.numero) : null} profile={profile} pedido={pi.pedido || null} transportes={transportes} cc={cc} onCambio={cargar} />
          <ListaConformesEntrega lista={confEnt[pi.pedido?.id] || []} onBorrado={cargar} puedeBorrar={(c) => puedeBorrarConf(c, profile)} />
          </>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {e !== "cancelado" && (
            <label className={`flex items-center gap-1 text-[12.5px] ${!cuentaSel ? "text-amber-800" : "text-stone-600"}`}>Cuenta:
              <select value={cuentaSel} onChange={(ev) => fijarCuenta(pi, ev.target.value)} className={`border rounded-md px-1.5 py-1 text-[12.5px] bg-white ${!cuentaSel ? "border-amber-400" : "border-stone-300"}`}>
                <option value="">{e === "pendiente" ? "elegir para confirmar…" : "—"}</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
          )}
          {e !== "cancelado" && (
            <label className={`flex items-center gap-1 text-[12.5px] ${!categoriaSel ? "text-amber-800" : "text-stone-600"}`}>Categoría:
              <select value={categoriaSel} onChange={(ev) => fijarCategoria(pi, ev.target.value)} className={`border rounded-md px-1.5 py-1 text-[12.5px] bg-white ${!categoriaSel ? "border-amber-400" : "border-stone-300"}`}>
                <option value="">{e === "pendiente" ? "elegir para confirmar…" : "—"}</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
          )}
          {e === "pendiente" && <button onClick={() => confirmarSel([pi.id])} className="text-[12.5px] px-2.5 py-1 rounded-md border bg-emerald-700 border-emerald-700 text-white">Confirmar</button>}
          {pi.editable && <a href={`/pedido-interno?id=${pi.id}`} className="text-[12.5px] px-2.5 py-1 rounded-md border bg-white border-stone-300 text-stone-700">Modificar</a>}
          {pi.editable && <button onClick={() => setCancelarPi({ id: pi.id, motivo: "" })} className="text-[12.5px] px-2.5 py-1 rounded-md border bg-white border-stone-300 text-red-700">Cancelar pedido</button>}
          <button onClick={() => avisarSolicitante(pi, false)} className="text-[12.5px] px-2.5 py-1 rounded-md border bg-white border-stone-300 text-stone-700" title="Abre el correo armado en Outlook">✉ Avisar al solicitante</button>
          <button onClick={() => avisarSolicitante(pi, true)} className="text-[12px] text-stone-500 underline px-1">Outlook web</button>
          {pi.avisado_solicitante_at && <span className="text-[11.5px] text-stone-400">avisado {fhs(pi.avisado_solicitante_at)}</span>}
          <button onClick={() => setAbierto(abierto === pi.id ? null : pi.id)} className="text-[12px] text-sky-700 underline px-1 ml-auto">{abierto === pi.id ? "Ocultar recorrido" : "Ver recorrido"}</button>
        </div>
        {cancelarPi?.id === pi.id && (
          <div className="rounded-md border border-red-200 bg-red-50/50 p-3 space-y-2">
            <label className="block text-[12px] font-medium text-stone-600">Motivo de la cancelación</label>
            <input value={cancelarPi.motivo} onChange={(ev) => setCancelarPi({ ...cancelarPi, motivo: ev.target.value })} className="w-full border border-stone-300 rounded-md px-3 py-2 text-sm bg-white" />
            <div className="flex gap-2">
              <button onClick={cancelarInterno} className="px-3 py-1.5 rounded-md bg-red-600 text-white text-[13px]">Cancelar el pedido</button>
              <button onClick={() => setCancelarPi(null)} className="px-3 py-1.5 text-[13px] text-stone-500">Volver</button>
            </div>
          </div>
        )}
        {e !== "pendiente" && e !== "cancelado" && (
          <div className="rounded-md border border-stone-200 bg-stone-50/60 px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="font-medium text-stone-700">Remitos:</span>
              {!(pi.remitos_vinc || []).length && !pi.remito && <span className="text-stone-400">ninguno</span>}
              {(pi.remitos_vinc || []).map((r) => (
                <span key={r.id} className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 bg-white ${r.estado === "anulado" ? "border-red-200 text-red-700 line-through" : "border-stone-300 text-stone-800"}`}>
                  <b>{r.numero}</b>
                  <span className="text-stone-400">{fmtFecha(r.fecha)}{r.planta ? ` · ${r.planta}` : ""}</span>
                  <button onClick={() => desvincularRemito(pi, r)} title="Quitar del pedido" className="text-stone-400 hover:text-red-700 px-0.5">×</button>
                </span>
              ))}
              {pi.remito && <span className="rounded border border-dashed border-stone-300 px-1.5 py-0.5 text-stone-600" title="Remito externo cargado a mano">{pi.remito} (externo)</span>}
              <a href={`/generar?pi=${pi.id}&mod=generico`} className="ml-auto px-2.5 py-1 rounded-md bg-emerald-700 text-white">+ Generar remito</a>
              <button onClick={() => setVinc(vinc?.id === pi.id ? null : { id: pi.id, q: "", res: null })} className="px-2.5 py-1 rounded-md border border-stone-300 bg-white text-stone-700">Vincular remito emitido</button>
            </div>
            {vinc?.id === pi.id && (
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <input autoFocus value={vinc.q} onChange={(ev) => setVinc({ ...vinc, q: ev.target.value })} onKeyDown={(ev) => ev.key === "Enter" && buscarRemitos()} placeholder="Número (0005-00001234 o 1234) o destinatario" className="flex-1 border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white" />
                  <button onClick={buscarRemitos} className="px-3 py-1.5 rounded-md bg-stone-800 text-white text-[13px]">{vinc.buscando ? "Buscando…" : "Buscar"}</button>
                </div>
                {vinc.res && !vinc.res.length && <div className="text-[12.5px] text-stone-500">No encontré remitos con eso.</div>}
                {(vinc.res || []).map((r) => {
                  const ya = r.pedido_interno_id === pi.id, otro = r.pedido_interno_id && !ya;
                  return (
                    <div key={r.id} className="flex flex-wrap items-center gap-2 text-[12.5px] bg-white border border-stone-200 rounded px-2 py-1">
                      <b>{pad(r.punto_venta, 4)}-{pad(r.numero, 8)}</b>
                      <span className="text-stone-500">{fmtFecha(r.fecha)}</span>
                      <span className="text-stone-700">{r.cliente_nombre}</span>
                      {r.estado === "anulado" && <span className="text-red-700">anulado</span>}
                      <span className="ml-auto">
                        {ya ? <span className="text-emerald-700">ya vinculado</span>
                          : otro ? <span className="text-amber-700">vinculado a otro pedido</span>
                          : r.estado === "anulado" ? null
                          : <button onClick={() => vincularRemito(pi, r)} className="px-2 py-0.5 rounded border border-emerald-600 text-emerald-800">Vincular</button>}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {(pi.historial || []).length > 0 && (
          <details className="text-[12px] text-stone-600">
            <summary className="cursor-pointer select-none text-stone-500">Historial ({pi.historial.length})</summary>
            <ul className="mt-1 space-y-0.5 pl-3 border-l-2 border-stone-200">
              {[...pi.historial].reverse().map((h, i) => <li key={i}><span className="text-stone-400">{h.at ? new Date(h.at).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""} · {h.por}</span> — {h.evento}</li>)}
            </ul>
          </details>
        )}
        {abierto === pi.id && <RecorridoInterno pi={pi} onCerrar={() => setAbierto(null)} seguimiento={segVer(pi.pedido?.id)} guardarKm extra />}
      </div>
    );
  };

  // ——— Lista: una línea por viaje; al tocarla se despliega el detalle ———
  const [abiertos, setAbiertos] = useState(() => new Set());
  const abrir = (id) => setAbiertos((s0) => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const hoy = hoyAR();
  const manana = new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const cerrado = (x) => ["finalizado", "cancelado", "remitida", "retira", "desestimado"].includes(x.estado);
  const [agruparPor, setAgruparPor] = usePref("pedidosAgrupar", "fecha");
  const [vista, setVista] = usePref("pedidosVista", "lista");
  const [ancho, setAncho] = useState(false); // la planilla solo en pantallas anchas
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    setAncho(m.matches);
    const h = (e) => setAncho(e.matches);
    m.addEventListener("change", h);
    return () => m.removeEventListener("change", h);
  }, []);
  const enPlanilla = vista === "planilla" && ancho;
  const pl = usePlegados("pedidosPlegados");
  const grupos = useMemo(() => {
    if (agruparPor === "fecha" && !["carga", "carga_desc"].includes(orden)) return [{ k: "", t: "", xs: visibles }];
    return agrupar(visibles, agruparPor, { fechaDe: (x) => datos(x).fecha, estadoDe: (x) => [x.estado, (ESTADOS_PEDIDO[x.estado] || [x.estado])[0], TABS.indexOf(x.estado)] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibles, orden, agruparPor]);
  const mas = (xs) => (xs.length > 1 ? ` +${xs.length - 1}` : "");
  const resumenFila = (x) => {
    if (x.k === "o") {
      const { f } = x; const o = f.o; const p = pedidos[o.id];
      return {
        numero: o.numero, chip: o.modalidad === "traslado" ? ["Traslado", "bg-violet-100 text-violet-800"] : null,
        origen: (f.deps[0] || "—") + mas(f.deps), destino: (f.dest[0] || "—") + mas(f.dest),
        sub: f.clientes.length ? f.clientes[0] + mas(f.clientes) : "",
        carga: `${fmtNum(f.u)} u.`, kg: f.kg ? `${fmtNum(Math.round(f.kg))} kg` : "",
        transp: nomT(p?.transportista_id) || o.transportista?.nombre || "", patente: o.chasis || "",
        sinAvisar: p && (p.estado === "asignado" || (p.estado === "aceptado" && viajes[`o:${o.id}`])) && !p.avisado_at && !!transportes.find((t) => t.id === p.transportista_id)?.portal, unidad: o.tipo_unidad,
      };
    }
    const pi = x.pi;
    return {
      numero: pi.numero, chip: ["Interno", "bg-teal-100 text-teal-800"],
      origen: nombrePunto(pi.carga) || "—", destino: (nombrePunto(pi.descarga) || "—") + ((pi.paradas || []).length ? ` (+${pi.paradas.length} parada${pi.paradas.length > 1 ? "s" : ""})` : ""),
      sub: [pi.area, pi.solicitante_nombre].filter(Boolean).join(" · "),
      carga: pi.tipo_carga || "—", kg: pi.kg ? `${fmtNum(pi.kg)} kg` : pi.bolsas ? `${fmtNum(pi.bolsas)} bolsas` : "",
      transp: nomT(pi.pedido?.transportista_id) || pi.transporte || "", patente: pi.chasis || "",
      sinAvisar: pi.pedido && (pi.pedido.estado === "asignado" || (pi.pedido.estado === "aceptado" && viajes[`i:${pi.id}`])) && !pi.pedido.avisado_at && !!transportes.find((t) => t.id === pi.pedido.transportista_id)?.portal, unidad: pi.tipo_unidad,
    };
  };
  const fila = (x) => {
    const r = resumenFila(x);
    const f = datos(x).fecha;
    const [et, cls] = ESTADOS_PEDIDO[x.estado] || ["", ""];
    const etCorta = { por_confirmar: "Por confirmar", falta_unidad: "Falta la unidad", aceptado: "Programado", rechazado: "Rechazado", retira: "Retira / sin pedido", remitida: "Remitida", desestimado: "Desestimado", cancelado: "Cancelado" }[x.estado] || et;
    const abierta = abiertos.has(x.id);
    const atras = f && f < hoy && !cerrado(x);
    const pidX = x.k === "o" ? pedidos[x.f.o.id]?.id : x.pi?.pedido?.id;
    const seg = pidX && !(x.k === "o" ? pedidos[x.f.o.id]?.entrega_at : x.pi?.pedido?.entrega_at) ? resumenSeguimiento(marcas[pidX] || []) : null;
    return (
      <div key={x.id} className={`border-b border-stone-100 last:border-b-0 ${abierta ? "bg-stone-50/70" : ""}`}>
        <div onClick={() => abrir(x.id)} className={`cursor-pointer px-3 py-2 hover:bg-emerald-50/40 grid grid-cols-[22px_minmax(0,1fr)_14px] lg:grid-cols-[22px_86px_190px_minmax(0,2fr)_120px_minmax(200px,1fr)_190px_14px] gap-x-3 gap-y-0.5 items-center text-[13px] ${atras ? "border-l-[3px] border-l-red-400" : "border-l-[3px] border-l-transparent"}`}>
          <span onClick={(ev) => ev.stopPropagation()}>{conSel && <input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} className="w-4 h-4 align-middle" />}</span>
          {/* Celular: todo en una celda */}
          <div className="lg:hidden min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <b className="shrink-0">{r.numero}</b>
              <span className={`shrink-0 text-[11px] rounded px-1.5 py-0.5 ${cls}`}>{etCorta}</span>
              <span className={`shrink-0 text-[12px] ${atras ? "text-red-700 font-medium" : f === hoy ? "text-emerald-700 font-medium" : "text-stone-500"}`}>{f ? (f === hoy ? "HOY" : fmtFecha(f).slice(0, 5)) : ""}{x.k === "o" && x.f.o.hora_presentacion ? ` ${String(x.f.o.hora_presentacion).slice(0, 5)}` : ""}</span>
            </div>
            <div className="truncate text-stone-600 text-[12.5px]">{r.origen} → {r.destino}{r.transp ? ` · ${r.transp}` : ""}</div>
            {viajes[`${x.k}:${x.id}`] && <div className="truncate text-[12px] text-indigo-800">{textoViaje(viajes[`${x.k}:${x.id}`])}</div>}
            {seg && <div className="truncate text-[12px] text-indigo-800">📍 {seg.texto}</div>}
          </div>
          {/* Escritorio: columnas */}
          <span className={`hidden lg:block tabular-nums ${atras ? "text-red-700 font-semibold" : f === hoy ? "text-emerald-700 font-semibold" : "text-stone-700"}`}>{f ? (f === hoy ? "HOY" : fmtFecha(f)) : "—"}{x.k === "o" && x.f.o.hora_presentacion ? <span className="block text-[11.5px] font-normal text-stone-600">{String(x.f.o.hora_presentacion).slice(0, 5)} hs</span> : null}</span>
          <span className="hidden lg:flex items-center gap-1.5 min-w-0">
            <b className="whitespace-nowrap">{r.numero}</b>
            {r.chip && <span className={`shrink-0 text-[10.5px] rounded px-1 py-px ${r.chip[1]}`}>{r.chip[0]}</span>}
          </span>
          <span className="hidden lg:block min-w-0">
            <span className="block">{r.origen} <span className="text-stone-400">→</span> {r.destino}</span>
            {r.sub && <span className="block text-[11.5px] text-stone-500">{r.sub}</span>}
          </span>
          <span className="hidden lg:block text-right min-w-0">
            <span className="block truncate" title={r.carga}>{r.carga}</span>
            {r.kg && <span className="block text-[11.5px] text-stone-500">{r.kg}</span>}
          </span>
          <span className="hidden lg:block min-w-0">
            {r.transp ? <span className="block">{r.transp}</span> : <span className="text-stone-400">—</span>}
            <span className="block truncate text-[11.5px] text-stone-500">{r.patente || r.unidad || ""}</span>
          </span>
          <span className="hidden lg:flex flex-col items-start gap-0.5">
            <span className={`text-[11.5px] font-medium rounded px-1.5 py-0.5 ${cls}`}>{etCorta}</span>
            {r.sinAvisar && <span className="text-[11px] text-amber-700">✉ sin avisar</span>}
            {viajes[`${x.k}:${x.id}`] && <span title={tituloViaje(viajes[`${x.k}:${x.id}`])} className="text-[11px] text-indigo-800 leading-tight">{textoViaje(viajes[`${x.k}:${x.id}`])}</span>}
            {(confEnt[x.k === "o" ? pedidos[x.f.o.id]?.id : x.pi.pedido?.id] || []).length > 0 && <span className="text-[11px] text-emerald-700">📎 remito conformado</span>}
            {seg && <span className="text-[11px] text-indigo-800 leading-tight" title={seg.texto}>📍 {seg.texto}</span>}
          </span>
          <span className={`text-stone-400 text-[11px] transition-transform ${abierta ? "rotate-90" : ""}`}>▶</span>
        </div>
        {abierta && <div className="mx-3 mb-3 rounded-md border border-stone-200 bg-white p-3">{x.k === "i" ? detalleInterno(x) : detalleOrden(x)}</div>}
      </div>
    );
  };
  // Vista Planilla: una fila por viaje con todas las columnas, el texto baja de renglón (no se corta)
  const datosPlanilla = (x) => {
    const r = resumenFila(x);
    if (x.k === "o") {
      const { f } = x; const o = f.o;
      return { ...r, tipo: o.modalidad === "traslado" ? "Traslado" : "Cliente", origenes: f.deps.join(" / ") || "—", destinos: f.dest.join(" / ") || "—", quien: f.clientes.join(" / "), u: f.u ? `${fmtNum(f.u)} u.` : "", kgN: f.kg ? `${fmtNum(Math.round(f.kg))}` : "", hora: o.hora_presentacion ? String(o.hora_presentacion).slice(0, 5) : "" };
    }
    const pi = x.pi;
    const paradas = (pi.paradas || []).map((p) => nombrePunto(p)).filter(Boolean);
    return { ...r, tipo: "Interno", origenes: nombrePunto(pi.carga) || "—", destinos: [...paradas, nombrePunto(pi.descarga)].filter(Boolean).join(" / ") || "—", quien: [pi.area, pi.solicitante_nombre].filter(Boolean).join(" · "), u: [pi.tipo_carga, pi.bolsas ? `${fmtNum(pi.bolsas)} bolsas` : ""].filter(Boolean).join(" · "), kgN: pi.kg ? fmtNum(pi.kg) : "", hora: pi.hora ? String(pi.hora).slice(0, 5) : "" };
  };
  const COLS_PLANILLA = 11;
  const filaPlanilla = (x) => {
    const r = datosPlanilla(x);
    const f = datos(x).fecha;
    const [et0, cls] = ESTADOS_PEDIDO[x.estado] || ["", ""];
    const et = { por_confirmar: "Por confirmar", falta_unidad: "Falta la unidad", aceptado: "Programado", rechazado: "Rechazado", retira: "Retira / sin pedido", remitida: "Remitida", desestimado: "Desestimado", cancelado: "Cancelado" }[x.estado] || et0;
    const abierta = abiertos.has(x.id);
    const atras = f && f < hoy && !cerrado(x);
    const pidX = x.k === "o" ? pedidos[x.f.o.id]?.id : x.pi?.pedido?.id;
    const seg = pidX && !(x.k === "o" ? pedidos[x.f.o.id]?.entrega_at : x.pi?.pedido?.entrega_at) ? resumenSeguimiento(marcas[pidX] || []) : null;
    const vj = viajes[`${x.k}:${x.id}`];
    const td = "px-2 py-1.5 align-top";
    return (
      <Fragment key={x.id}>
        <tr onClick={() => abrir(x.id)} className={`cursor-pointer border-t border-stone-100 hover:bg-emerald-50/40 ${abierta ? "bg-stone-50" : ""}`}>
          <td className={`${td} ${atras ? "border-l-[3px] border-l-red-400" : "border-l-[3px] border-l-transparent"}`} onClick={(ev) => ev.stopPropagation()}>{conSel && <input type="checkbox" checked={sel.has(x.id)} onChange={() => alternar(x.id)} className="w-4 h-4 align-middle" />}</td>
          <td className={`${td} whitespace-nowrap tabular-nums ${atras ? "text-red-700 font-semibold" : f === hoy ? "text-emerald-700 font-semibold" : ""}`}>{f ? (f === hoy ? "HOY" : fmtFecha(f)) : "—"}{r.hora && <div className="text-[11.5px] font-normal text-stone-600">{r.hora} hs</div>}</td>
          <td className={`${td} whitespace-nowrap`}><b>{r.numero}</b><div><span className={`text-[10.5px] rounded px-1 py-px ${r.tipo === "Traslado" ? "bg-violet-100 text-violet-800" : r.tipo === "Interno" ? "bg-teal-100 text-teal-800" : "bg-stone-100 text-stone-700"}`}>{r.tipo}</span></div></td>
          <td className={`${td} min-w-[130px]`}>{r.origenes}</td>
          <td className={`${td} min-w-[170px]`}>{r.destinos}</td>
          <td className={`${td} min-w-[170px] text-stone-600`}>{r.quien}</td>
          <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{r.u}{r.kgN && <div className="text-[11.5px] text-stone-500">{r.kgN} kg</div>}</td>
          <td className={`${td} min-w-[160px]`}>{r.transp || <span className="text-stone-400">—</span>}</td>
          <td className={`${td} whitespace-nowrap`}>{r.patente || "—"}{r.unidad && <div className="text-[11.5px] text-stone-500 whitespace-normal min-w-[90px]">{r.unidad}</div>}</td>
          <td className={`${td} whitespace-nowrap`}><span className={`text-[11.5px] font-medium rounded px-1.5 py-0.5 ${cls}`}>{et}</span></td>
          <td className={`${td} text-[11.5px] space-y-0.5 min-w-[150px]`}>
            {r.sinAvisar && <div className="text-amber-700">✉ sin avisar</div>}
            {vj && <div className="text-indigo-800" title={tituloViaje(vj)}>🔗 con {vj.otros.join(", ")}</div>}
            {(confEnt[pidX] || []).length > 0 && <div className="text-emerald-700">📎 remito conformado</div>}
            {seg && <div className="text-indigo-800">📍 {seg.texto}</div>}
          </td>
        </tr>
        {abierta && (
          <tr><td colSpan={COLS_PLANILLA} className="px-3 pb-3 bg-stone-50"><div className="rounded-md border border-stone-200 bg-white p-3">{x.k === "i" ? detalleInterno(x) : detalleOrden(x)}</div></td></tr>
        )}
      </Fragment>
    );
  };
  const detalleOrden = (x) => {
    const { f } = x;
    const { o } = f;
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12.5px]">
          <a href={`/ordenes?oc=${encodeURIComponent(o.numero)}`} className="text-sky-700 underline">Abrir la orden {o.numero}</a>
          {profile.rol === "admin" && f.estado !== "remitida" ? (
            <select
              value={o.tipo_unidad || ""}
              onChange={async (e) => {
                const { error } = await supabase.rpc("fijar_tipo_unidad", { p_orden: o.id, p_tipo: e.target.value });
                if (error) setMsg({ tipo: "error", texto: friendlyError(error) });
                else cargar();
              }}
              title="Tipo de unidad que se pide al transporte"
              className={`border rounded-md px-2 py-0.5 text-[12.5px] bg-white ${o.tipo_unidad ? "border-stone-300" : "border-amber-400 text-amber-800"}`}
            >
              <option value="">Unidad a definir…</option>
              <OpcionesTipoUnidad actual={o.tipo_unidad} />
            </select>
          ) : (
            <span className="text-stone-600">{o.tipo_unidad || "unidad a definir"}</span>
          )}
          {selTipoMov("o", o.id)}
          <span className="text-stone-700">{fmtNum(f.u)} u.{f.kg ? ` · ${fmtNum(Math.round(f.kg))} kg` : ""}</span>
        </div>
        <div className="text-[13px] text-stone-700"><span className="text-stone-500">Carga en:</span> {f.deps.join(" · ")} <span className="text-stone-400">→</span> <span className="text-stone-500">Destinos:</span> {f.dest.join(" · ")}</div>
        <div className="text-[12px] text-stone-500">{f.clientes.join(" · ")}</div>
        {f.estado !== "remitida" && <HoraOrden orden={o} puede={["admin", "logistica"].includes(profile.rol)} onCambio={cargar} />}
        {f.estado !== "remitida" && <ParadasExtraOrden orden={o} plantas={plantas} puede={["admin", "logistica"].includes(profile.rol)} onCambio={cargar} />}
        {f.estado === "remitida" ? (
          <div className="text-[12.5px] text-stone-600">Ya está remitida entera y no tiene transporte pedido por la plataforma (por ejemplo, retiró el cliente). No hace falta asignar nada.</div>
        ) : (
          <>
          <AsignacionPedido orden={o} viaje={viajes[`o:${o.id}`]} onSeparar={puedeUnir ? (vj) => separarViaje(vj, o.numero) : null} lineas={lineas[o.id] || []} plantas={plantas} profile={profile} pedido={pedidos[o.id] || null} transportes={transportes} cc={cc} onCambio={cargar} />
          <ListaConformesEntrega lista={confEnt[pedidos[o.id]?.id] || []} onBorrado={cargar} puedeBorrar={(c) => puedeBorrarConf(c, profile)} />
          </>
        )}
        <div className="flex"><button onClick={() => setAbierto(abierto === o.id ? null : o.id)} className="text-[12px] text-sky-700 underline px-1 ml-auto">{abierto === o.id ? "Ocultar recorrido" : "Ver recorrido"}</button></div>
        {abierto === o.id && <PedidoUnidad orden={o} lineas={lineas[o.id] || []} plantas={plantas} productos={productos} onCerrar={() => setAbierto(null)} seguimiento={segVer(pedidos[o.id]?.id)} />}
      </div>
    );
  };

  return (
    <NavBar profile={profile}>
      <div className="max-w-[1700px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3">
        <header className="relative">
          <a href="/pedido-interno" className="float-right ml-3 px-3 py-2 rounded-md bg-emerald-700 text-white text-[13px] font-medium">+ Pedido interno</a>
          <h1 className="text-[22px] font-semibold text-stone-900">Pedidos de unidad</h1>
          <details className="text-stone-500 text-[13px] mt-0.5"><summary className="cursor-pointer select-none text-stone-500">¿Cómo funciona?</summary><p className="mt-1">Cada orden de carga activa, a clientes o de traslado (cargada desde el {fmtFecha(PEDIDOS_DESDE.slice(0, 10))}) se asigna a un transporte. El transporte la ve en su portal y la acepta o la rechaza; el chofer y las patentes los carga él (cuando los tenga) o Logística. Si retira el cliente, tildalo y sale de los pendientes. Los pedidos internos (de las áreas) primero se confirman y después se asignan igual.</p></details>
        </header>
        <AvisoPendientesContables internos={internos} />
        <div className="flex flex-wrap gap-1.5 items-center text-[13px]">
          <span className="text-stone-500 mr-1">Tipo:</span>
          {TIPOS.map(([k, t]) => (
            <button key={k} onClick={() => cambiarTipo(k)} className={`px-3 py-1 rounded-full border ${tipo === k ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-300"}`}>{t}</button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1">
          {["todos", ...TABS.filter((k) => cuenta(k) > 0 || ["sin", "asignado", "aceptado"].includes(k) || k === tab)].map((k) => [k, k === "todos" ? ["Todos"] : ESTADOS_PEDIDO[k]]).map(([k, [t]]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-2.5 py-1.5 rounded-md text-[12.5px] font-medium border ${tab === k ? "bg-emerald-700 text-white border-emerald-700" : "bg-white text-stone-700 border-stone-300"}`}>
              {t} ({k === "todos" ? items.length : cuenta(k)})
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar orden, cliente, destino, transporte…" className="border border-stone-300 rounded-md px-3 py-2 text-sm w-full sm:w-80" />
          <select value={fTransp} onChange={(e) => cambiarTransp(e.target.value)} className={`border rounded-md px-2 py-2 text-[13px] w-full sm:w-auto sm:max-w-[320px] ${fTransp ? "border-emerald-600 bg-emerald-50 text-emerald-900 font-medium" : "border-stone-300 bg-white text-stone-800"}`}>
            <option value="">Todos los transportes</option>
            {fTransp && !opcionesTransp.some((t) => t.id === fTransp) && <option value={fTransp}>{fTransp === "__sin" ? "Sin transporte" : nomT(fTransp) || "(transporte)"} · 0</option>}
            {opcionesTransp.map((t) => <option key={t.id} value={t.id}>{t.nombre} · {t.pend} pendiente{t.pend === 1 ? "" : "s"}{t.total > t.pend ? ` (${t.total} en total)` : ""}</option>)}
          </select>
          {fTransp && <button onClick={() => cambiarTransp("")} className="text-[12.5px] text-stone-500 underline">Quitar filtro</button>}
          <label className="text-[13px] text-stone-500 flex items-center gap-1.5 sm:ml-auto w-full sm:w-auto min-w-0">Ordenar por
            <select value={orden} onChange={(e) => cambiarOrden(e.target.value)} className="border border-stone-300 rounded-md px-2 py-1.5 text-[13px] bg-white text-stone-800 min-w-0 flex-1 sm:flex-none">
              {Object.entries(ORDENES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
        </div>

        {conSel && visibles.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-[13px] rounded-md border border-stone-200 bg-white px-3 py-1.5">
            <label className="flex items-center gap-2"><input type="checkbox" checked={todosSel} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((x) => x.id)) : new Set())} /> Seleccionar todas ({visibles.length})</label>
            <span className="text-stone-500">{sel.size} seleccionada(s)</span>
            {tab === "por_confirmar" && (
              <label className="flex items-center gap-1.5">Cuenta para los que no tienen:
                <select value={cuentaLote} onChange={(e) => setCuentaLote(e.target.value)} className="border border-stone-300 rounded-md px-2 py-1 text-[13px] bg-white">
                  <option value="">—</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
            )}
            {tab === "por_confirmar" && (
              <label className="flex items-center gap-1.5">Categoría para los que no tienen:
                <select value={categoriaLote} onChange={(e) => setCategoriaLote(e.target.value)} className="border border-stone-300 rounded-md px-2 py-1 text-[13px] bg-white">
                  <option value="">—</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
            )}
            {puedeUnir && TABS_UNIR.includes(tab) && (
              <button disabled={sel.size < 2} onClick={unirSel} title="Varios pedidos que van en el mismo camión (p. ej. una orden y un traslado). Se reparten el viaje en partes iguales." className="px-3 py-1 rounded-md border border-indigo-700 bg-indigo-700 text-white disabled:opacity-40">🔗 Unir en un viaje</button>
            )}
            {TABS_SEL.includes(tab) && <button disabled={!sel.size} onClick={desestimarSel} title={tab !== "desestimado" && tab !== "por_confirmar" ? "Desestimar = no se pide unidad por la plataforma (p. ej. movimientos ya asignados por fuera). No es “Retira el cliente”. Se puede deshacer en la pestaña Desestimados." : undefined} className="ml-auto px-3 py-1 rounded-md border border-stone-400 bg-stone-700 text-white disabled:opacity-40">
              {tab === "desestimado" ? "Volver a pendientes" : tab === "por_confirmar" ? "Confirmar seleccionados" : "Desestimar seleccionadas"}
            </button>}
            
          </div>
        )}
        {msg && <div className={`text-sm rounded p-3 border ${msg.tipo === "error" ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.texto}</div>}
        {!delPortal.length && !cargando && <div className="text-sm rounded p-3 border bg-amber-50 border-amber-200 text-amber-800">Todavía no marcaste cuáles son los transportes del portal: abajo, en “Transportes del portal”.</div>}
        {cargando && <div className="text-sm text-stone-500">Cargando…</div>}
        {!cargando && !visibles.length && <div className="panel p-5 text-sm text-stone-500">No hay pedidos en esta pestaña.</div>}

        {visibles.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-0"><BarraGrupos por={agruparPor} setPor={setAgruparPor} grupos={grupos.filter((g) => g.k)} pl={pl} /></div>
            <div className="hidden lg:inline-flex rounded-md border border-stone-300 overflow-hidden text-[13px]">
              {[["lista", "Lista"], ["planilla", "Planilla"]].map(([k, t]) => <button key={k} onClick={() => setVista(k)} className={`px-3 py-1.5 ${vista === k ? "bg-stone-800 text-white" : "bg-white text-stone-700"}`}>{t}</button>)}
            </div>
          </div>
        )}
        {visibles.length > 0 && enPlanilla && (
          <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto">
            <table className="w-full min-w-[1150px] text-[12.5px]">
              <thead className="sticky top-0 z-10">
                <tr className="bg-stone-50 border-b border-stone-200 text-left text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                  {["", "Carga", "Pedido", "Origen", "Destino", "Cliente / área", "Mercadería", "Transporte", "Patente · unidad", "Estado", "Avisos"].map((h, i) => <th key={i} className={`px-2 py-2 whitespace-nowrap ${h === "Mercadería" ? "text-right" : ""}`}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {grupos.map((g) => (
                  <Fragment key={g.k || "todo"}>
                    {g.k && <tr><td colSpan={COLS_PLANILLA} className="p-0"><CabeceraGrupo g={g} plegado={pl.plegados.has(g.k)} onClick={() => pl.alternar(g.k)} /></td></tr>}
                    {!(g.k && pl.plegados.has(g.k)) && g.xs.map((x) => filaPlanilla(x))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {visibles.length > 0 && !enPlanilla && (
          <div className="rounded-lg border border-stone-200 bg-white overflow-hidden">
            <div className="hidden lg:grid grid-cols-[22px_86px_190px_minmax(0,2fr)_120px_minmax(200px,1fr)_190px_14px] gap-3 px-3 py-2 bg-stone-50 border-b border-stone-200 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
              <span />
              <span>Carga</span>
              <span>Pedido</span>
              <span>Recorrido</span>
              <span className="text-right">Mercadería</span>
              <span>Transporte</span>
              <span>Estado</span>
              <span />
            </div>
            {grupos.map((g) => (
              <div key={g.k || "todo"}>
                {g.k && <CabeceraGrupo g={g} plegado={pl.plegados.has(g.k)} onClick={() => pl.alternar(g.k)} />}
                {!(g.k && pl.plegados.has(g.k)) && g.xs.map((x) => fila(x))}
              </div>
            ))}
          </div>
        )}

        <div className="panel p-4">
          <button onClick={() => setVerConfig(!verConfig)} className="text-[14px] font-semibold text-stone-800">{verConfig ? "▾" : "▸"} Transportes del portal ({delPortal.length})</button>
          {verConfig && (
            <div className="mt-3 space-y-2">
              <p className="text-[12.5px] text-stone-500">Marcá los transportes a los que se les asignan pedidos y sus correos para el aviso. {esAdmin ? "" : "Solo el administrador puede cambiarlos."} Los usuarios del portal se crean en Administración → Usuarios (rol “Transportista”).</p>
              {transportes.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center gap-2 text-[13px] border-t border-stone-100 pt-2">
                  <label className="flex items-center gap-2 w-72">
                    <input type="checkbox" disabled={!esAdmin} checked={!!t.portal} onChange={(e) => guardarT(t, { portal: e.target.checked })} />
                    <span className={t.portal ? "font-medium" : "text-stone-600"}>{t.nombre}</span>
                  </label>
                  {t.portal && (
                    <input
                      defaultValue={t.correos_aviso || ""}
                      disabled={!esAdmin}
                      onBlur={(e) => e.target.value !== (t.correos_aviso || "") && guardarT(t, { correos_aviso: e.target.value.trim() || null })}
                      placeholder="correos para avisos, separados por coma"
                      className="flex-1 min-w-[260px] border border-stone-300 rounded px-2 py-1"
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </NavBar>
  );
}
