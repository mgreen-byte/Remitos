"use client";

import { confirmar } from "@/lib/confirmar";
import { Fragment, useState, useEffect } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { traerTodo } from "@/lib/despachos";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum, up, norm, friendlyError, nombreConPresentacion } from "@/lib/util";
import ImportarStock from "@/components/ImportarStock";
import CalidadLote from "@/components/CalidadLote";
import { calKey, ESTADOS_CALIDAD } from "@/lib/calidad";
import { comprimirRangos, traerPallets, agruparPallets } from "@/lib/pallets";
import { useRubro, plantaPasa } from "@/lib/rubro";

const inputCls = "border border-stone-300 rounded px-2 py-1.5 text-sm";

export default function StockPage() {
  return <AuthGuard>{(profile) => <StockInner profile={profile} />}</AuthGuard>;
}

function StockInner({ profile }) {
  const esAdmin = (profile.rol === "admin" || profile.rol === "consulta" || profile.rol === "logistica") && !profile.consultaPlanta; // elige planta
  const soloLectura = profile.rol === "consulta";
  // La planta no ajusta stock: las novedades las carga Logística o el administrador.
  const puedeAjustar = profile.rol === "admin" || profile.rol === "logistica";
  const puedeCargar = profile.rol === "admin"; // solo el admin carga stock
  const puedeSumar = profile.rol === "admin" || profile.rol === "logistica"; // ajustes positivos
  const [plantas, setPlantas] = useState([]);
  const [plantaId, setPlantaId] = useState(profile.planta?.id || "");
  const [productos, setProductos] = useState([]);
  const [lotes, setLotes] = useState([]);
  const [inicialPorLote, setInicialPorLote] = useState({}); // lote_id -> suma de ingresos, ajustes positivos y traslados recibidos
  const [tipR, setTipR] = useState(null); // cartel flotante del remito de un movimiento: {x, y, titulo, lineas}
  const [tip, setTip] = useState(null); // cartel flotante de Comprometido: {x, y, titulo, items, total}
  const [ocLineas, setOcLineas] = useState([]); // líneas de órdenes activas con saldo (comprometido)
  const [verAgotados, setVerAgotados] = useState(false);
  const [form, setForm] = useState({ productoId: "", lote: "", cantidad: "", motivo: "", kg: "", calibre: "" });
  const [msg, setMsg] = useState({ tipo: "", texto: "" });
  const [abiertos, setAbiertos] = useState({}); // productos desplegados
  const [busqueda, setBusqueda] = useState("");
  const [sel, setSel] = useState({}); // lotes tildados para eliminar
  const [calMap, setCalMap] = useState({});
  const [datosMap, setDatosMap] = useState({});
  const [fCat, setFCat] = useRubro(); // filtro soja / maíz = selector global de la franja // filtro rápido: soja / maíz
  const [fCal, setFCal] = useState(""); // filtro rápido: estado de calidad
  const [menuLote, setMenuLote] = useState(null); // lote con el menú "Acciones" abierto
  const [calAbierta, setCalAbierta] = useState(null); // lote con el panel de calidad abierto // peso por bolsa y calibre por producto+lote (maíz)
  const [reasig, setReasig] = useState(null); // {loteId, productoId}
  const [ajuste, setAjuste] = useState(null); // {loteId, delta, motivo}
  const [transito, setTransito] = useState([]);
  const [importando, setImportando] = useState(false);
  const [todasPlantas, setTodasPlantas] = useState([]);
  const [movs, setMovs] = useState({ loteId: null, rows: [] });

  useEffect(() => {
    (async () => {
      const [p, pl] = await Promise.all([
        supabase.from("productos").select("*").eq("activo", true).order("categoria").order("nombre"),
        supabase.from("plantas").select("*").eq("activa", true).order("nombre"),
      ]);
      setProductos((p.data || []).filter((x) => !x.granel)); // el granel (bolsones) se maneja en Stock intermedio
      setPlantas(pl.data || []);
      setTodasPlantas(pl.data || []);
      if (esAdmin && !plantaId && pl.data?.[0]) setPlantaId(pl.data[0].id);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [pallets, setPallets] = useState({});
  const [pf, setPf] = useState({ modo: "ingreso", productoId: "", desde: "", hasta: "", motivo: "" });
  const esPal = (l) => l.lote === "PALLETS" && !!l.producto?.por_pallets;
  const productosPallets = productos.filter((p) => p.por_pallets);
  const cargarPallets = async () => {
    if (!plantaId) return setPallets({});
    const { data } = await traerPallets(supabase, plantaId);
    setPallets(agruparPallets(data));
  };
  useEffect(() => {
    cargarPallets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantaId]);
  const aplicarPallets = async (e) => {
    e.preventDefault();
    setMsg({ tipo: "", texto: "" });
    const d = Number(pf.desde);
    const h = pf.hasta === "" ? d : Number(pf.hasta);
    const args = { p_producto_id: pf.productoId, p_desde: d, p_hasta: h, p_planta_id: plantaId, p_motivo: pf.motivo || null };
    const { error } = await supabase.rpc(pf.modo === "ingreso" ? "cargar_pallets" : "eliminar_pallets", args);
    if (error) return fail(error);
    ok(pf.modo === "ingreso" ? `Se ingresaron los pallets ${d} a ${h} (${fmtNum(h - d + 1)}).` : `Se dieron de baja los pallets ${d} a ${h} (${fmtNum(h - d + 1)}).`);
    setPf({ ...pf, desde: "", hasta: "", motivo: "" });
    cargar();
    cargarPallets();
  };

  // Planilla de recuento físico (PDF o Excel) con todo el stock de la planta, incluidos los lotes en cero.
  const planillaRecuento = async (tipo) => {
    const hayPallets = lotes.some((l) => esPal(l) && Number(l.stock) > 0);
    const incluirPallets = hayPallets ? await confirmar("Esta planta tiene pallets numerados. ¿Los incluyo en la planilla de recuento?", { aceptar: "Incluir pallets", cancelar: "No incluir" }) : false;
    const pl = plantas.find((p) => p.id === plantaId) || profile.planta;
    const { recuentoPdf, recuentoExcel } = await import("@/lib/recuentoStock");
    await (tipo === "pdf" ? recuentoPdf : recuentoExcel)({ planta: pl, lotes, incluirPallets });
  };

  const cargar = async () => {
    if (!plantaId) return setLotes([]);
    const { data } = await supabase
      .from("lotes")
      .select("id, lote, stock, danado, producto_id, producto:productos(nombre, presentacion, categoria, kg_por_unidad, por_pallets, granel)")
      .eq("planta_id", plantaId)
      .order("lote");
    setLotes(data || []);
    const { data: cal } = await supabase.from("calidad_lotes").select("producto_id, lote_key, estado, kg_unidad, calibre");
    const cm = {};
    const dm = {};
    (cal || []).forEach((c) => { cm[`${c.producto_id}||${c.lote_key}`] = c.estado; dm[`${c.producto_id}||${c.lote_key}`] = { kg: c.kg_unidad, calibre: c.calibre }; });
    setCalMap(cm);
    setDatosMap(dm);
    const { data: ln } = await supabase
      .from("v_ordenes_lineas_saldo")
      .select("id, producto_id, lote_texto, planta_id, saldo, orden_numero, cliente")
      .eq("planta_id", plantaId)
      .eq("orden_estado", "activa")
      .gt("saldo", 0);
    setOcLineas(ln || []);
    try {
      const movs = await traerTodo(() =>
        supabase.from("movimientos_stock").select("id, lote_id, cantidad, lote:lotes!inner(planta_id)").eq("lote.planta_id", plantaId).in("tipo", ["ingreso", "ajuste", "traslado_ingreso"]).gt("cantidad", 0).order("id")
      );
      const m = {};
      for (const x of movs) m[x.lote_id] = (m[x.lote_id] || 0) + Number(x.cantidad);
      setInicialPorLote(m);
    } catch { setInicialPorLote({}); }
  };
  const cargarTransito = async () => {
    if (!plantaId) return setTransito([]);
    const { data } = await supabase.from("v_stock_en_transito").select("*").or(`planta_id.eq.${plantaId},planta_destino_id.eq.${plantaId}`);
    setTransito(data || []);
  };
  useEffect(() => {
    cargarTransito();
    cargar();
    setMovs({ loteId: null, rows: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantaId]);

  const ok = (texto) => setMsg({ tipo: "ok", texto });
  const fail = (e) => setMsg({ tipo: "error", texto: friendlyError(e) });

  // Maíz en bolsas: el peso por bolsa y el calibre se cargan con el lote (si el lote ya los tiene, no hace falta repetirlos).
  const formMaiz = productos.find((p) => p.id === form.productoId)?.categoria === "maiz";
  const formDatos = datosMap[calKey(form.productoId, form.lote)] || {};
  const ingresar = async (e) => {
    e.preventDefault();
    setMsg({ tipo: "", texto: "" });
    const { error } = await supabase.rpc("cargar_stock", {
      p_producto_id: form.productoId,
      p_lote: form.lote,
      p_cantidad: Number(form.cantidad),
      p_planta_id: esAdmin ? plantaId : null,
      p_motivo: form.motivo || null,
    });
    if (error) return fail(error);
    if (formMaiz && (form.kg || form.calibre)) {
      const kg = Number(String(form.kg).replace(",", ".")) || formDatos.kg || null;
      const { error: e2 } = await supabase.rpc("definir_datos_lote", { p_producto: form.productoId, p_lote: form.lote, p_kg: kg, p_calibre: form.calibre || formDatos.calibre || null });
      if (e2) { cargar(); return fail(e2); }
    }
    ok(`Se ingresaron ${fmtNum(form.cantidad)} unidades al lote ${up(form.lote)}.`);
    setForm({ productoId: form.productoId, lote: "", cantidad: "", motivo: "", kg: "", calibre: "" });
    cargar();
  };

  const aplicarAjuste = async () => {
    setMsg({ tipo: "", texto: "" });
    const { error } = await supabase.rpc("ajustar_stock", {
      p_lote_id: ajuste.loteId,
      p_delta: Number(ajuste.delta),
      p_motivo: ajuste.motivo,
    });
    if (error) return fail(error);
    ok("Ajuste registrado.");
    setAjuste(null);
    cargar();
  };

  const aplicarReasignacion = async () => {
    setMsg({ tipo: "", texto: "" });
    const { error } = await supabase.rpc("reasignar_lote_producto", { p_lote_id: reasig.loteId, p_producto_id: reasig.productoId });
    if (error) return fail(error);
    ok("Lote reasignado al nuevo producto.");
    setReasig(null);
    cargar();
  };

  const eliminarSel = async () => {
    const ids = Object.keys(sel).filter((k) => sel[k]);
    if (!ids.length) return;
    if (!(await confirmar(`¿Eliminar ${ids.length} lote(s) cargado(s) por error? Se borran con su stock y su historial. No se puede deshacer.`))) return;
    setMsg({ tipo: "", texto: "" });
    const { data, error } = await supabase.rpc("eliminar_lotes", { p_ids: ids });
    if (error) return fail(error);
    ok(`Se eliminaron ${data} lote(s).`);
    setSel({});
    cargar();
  };

  const eliminarMov = async (m, loteId) => {
    if (!(await confirmar(`¿Eliminar este ${m.tipo} de ${fmtNum(m.cantidad)} unidades? El stock del lote se corrige en ${fmtNum(-m.cantidad)}.`))) return;
    const motivo = window.prompt("Motivo (opcional, queda registrado):", "Carga duplicada");
    if (motivo === null) return;
    setMsg({ tipo: "", texto: "" });
    const { error } = await supabase.rpc("eliminar_movimiento_stock", { p_mov_id: m.id, p_motivo: motivo });
    if (error) return fail(error);
    ok("Movimiento eliminado y stock corregido.");
    await cargar();
    await cargarMovs(loteId);
  };

  const verMovs = async (loteId) => {
    if (movs.loteId === loteId) return setMovs({ loteId: null, rows: [] });
    await cargarMovs(loteId);
  };
  const cargarMovs = async (loteId) => {
    const { data } = await supabase
      .from("movimientos_stock")
      .select("*, remito:remitos(punto_venta, numero, tipo, estado, cliente_nombre, orden_carga, orden_salida, origen:plantas!planta_id(nombre), destino:plantas!planta_destino_id(nombre))")
      .eq("lote_id", loteId)
      .order("created_at", { ascending: false })
      .limit(50);
    setMovs({ loteId, rows: data || [] });
  };

  // Comprometido = saldo pendiente de las órdenes de carga activas (no toca el stock). Se asocia por planta + producto + lote.
  const loteKey = (pid, lote) => `${pid}|${norm(lote)}`;
  const clavesLotes = new Set(lotes.map((l) => loteKey(l.producto_id, l.lote)));
  const compPorLote = {};
  const compSinLote = {}; // producto -> saldo de líneas que no encajan con ningún lote
  let compSinProducto = 0;
  for (const ln of ocLineas) {
    const sal = Number(ln.saldo) || 0;
    if (!ln.producto_id) compSinProducto += sal;
    else if (ln.lote_texto && clavesLotes.has(loteKey(ln.producto_id, ln.lote_texto))) compPorLote[loteKey(ln.producto_id, ln.lote_texto)] = (compPorLote[loteKey(ln.producto_id, ln.lote_texto)] || 0) + sal;
    else compSinLote[ln.producto_id] = (compSinLote[ln.producto_id] || 0) + sal;
  }
  const datosDe = (l) => datosMap[calKey(l.producto_id, l.lote)] || {};
  // Kg por unidad: el del lote (maíz en bolsas) o, si no tiene, el fijo del producto.
  const kgDe = (l) => Number(datosDe(l).kg) || Number(l.producto?.kg_por_unidad) || 0;
  const esMaizL = (l) => l.producto?.categoria === "maiz";
  const calDe = (l) => calMap[calKey(l.producto_id, l.lote)] || "aprobado";
  const aprobadoL = (l) => calDe(l) === "aprobado";
  const puedeCalidad = profile.rol === "admin" || profile.rol === "logistica";
  // Disponible: solo lotes aprobados; se descuentan las unidades dañadas y lo comprometido.
  const dispDe = (l) => (aprobadoL(l) ? Number(l.stock) - Number(l.danado || 0) - compDe(l) : 0);
  const compDe = (l) => compPorLote[loteKey(l.producto_id, l.lote)] || 0;
  const iniDe = (l) => Number(inicialPorLote[l.id] || 0);
  // Detalle del comprometido: una línea por orden/cliente (saldo pendiente).
  const detalleLote = (l) => ocLineas.filter((ln) => ln.producto_id === l.producto_id && ln.lote_texto && norm(ln.lote_texto) === norm(l.lote)).map((ln) => ({ orden: ln.orden_numero, cliente: ln.cliente, n: Number(ln.saldo) || 0 }));
  const detalleProducto = (g) => ocLineas.filter((ln) => ln.producto_id === g.id).map((ln) => ({
    orden: ln.orden_numero, cliente: ln.cliente, n: Number(ln.saldo) || 0,
    lote: ln.lote_texto && clavesLotes.has(loteKey(ln.producto_id, ln.lote_texto)) ? ln.lote_texto : "",
  }));
  const mostrarTip = (e, titulo, items, fijar) => {
    if (!items.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = { x: Math.min(r.right, window.innerWidth - 12), y: r.bottom + 6, titulo, items, total: items.reduce((a, i) => a + i.n, 0) };
    setTip((prev) => (fijar && prev && prev.titulo === titulo ? null : t));
  };
  const lineasRemito = (rm) => {
    if (!rm) return [];
    const out = [];
    if (rm.tipo === "traslado") {
      out.push(["Traslado entre plantas", ""]);
      out.push(["Origen", rm.origen?.nombre || "—"]);
      out.push(["Destino", rm.destino?.nombre || "—"]);
      if (rm.orden_carga) out.push(["Orden de traslado", rm.orden_carga + (rm.orden_salida ? ` · salida ${rm.orden_salida}` : "")]);
    } else {
      out.push(["Cliente", rm.cliente_nombre || "—"]);
      out.push(["Orden de carga", rm.orden_carga || "sin orden"]);
    }
    if (rm.estado === "anulado") out.push(["Estado", "Remito anulado"]);
    return out;
  };
  const mostrarTipR = (e, m, fijar) => {
    if (!m.remito) return;
    const r = e.currentTarget.getBoundingClientRect();
    const titulo = `Remito ${m.remito.punto_venta}-${m.remito.numero}`;
    const t = { x: Math.min(r.right, window.innerWidth - 12), y: r.bottom + 6, titulo, lineas: lineasRemito(m.remito) };
    setTipR((prev) => (fijar && prev && prev.titulo === titulo ? null : t));
  };
  const q = norm(busqueda);
  const visibles = lotes
    .filter((l) => verAgotados || Number(l.stock) > 0)
    .filter((l) => !fCat || l.producto?.categoria === fCat)
    .filter((l) => !fCal || (fCal === "danado" ? Number(l.danado) > 0 : calDe(l) === fCal))
    .filter((l) => !q || norm(`${l.producto?.nombre || ""} ${l.producto?.presentacion || ""} ${l.lote}`).includes(q));
  // Agrupados por producto: producto -> lotes -> movimientos.
  const grupos = [];
  for (const l of visibles) {
    let g = grupos.find((x) => x.id === l.producto_id);
    if (!g) {
      g = { id: l.producto_id, producto: l.producto, lotes: [], unidades: 0, inicial: 0, kg: 0, comp: 0, disp: 0, sinLote: compSinLote[l.producto_id] || 0 };
      grupos.push(g);
    }
    g.lotes.push(l);
    g.unidades += Number(l.stock);
    g.inicial += iniDe(l);
    g.comp += aprobadoL(l) ? compDe(l) : 0;
    g.disp += dispDe(l);
    g.kg += Number(l.stock) * kgDe(l);
  }
  grupos.sort((a, b) => nombreConPresentacion(a.producto?.nombre, a.producto?.presentacion).localeCompare(nombreConPresentacion(b.producto?.nombre, b.producto?.presentacion)));
  const abierto = (g) => !!q || !!abiertos[g.id];
  const totalUnidades = visibles.reduce((a, l) => a + Number(l.stock), 0);
  const totalDisp = grupos.reduce((a, g) => a + g.disp - g.sinLote, 0);
  const totalComp = grupos.reduce((a, g) => a + g.comp + g.sinLote, 0);
  const totalKg = visibles.reduce((a, l) => a + Number(l.stock) * kgDe(l), 0);

  return (
    <NavBar profile={profile}>
      <div className="max-w-[1400px] mx-auto px-3 py-4 sm:p-6 space-y-5">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-lg font-semibold">Stock por lote</h1>
          {!esAdmin && <span className="text-sm text-stone-500">{profile.planta?.nombre}</span>}
        </div>
        {esAdmin && (
          // Plantas como botones (azul = Stine, verde = MS Technologies)
          <div className="flex flex-wrap gap-1.5">
            {plantas.filter((p) => plantaPasa(fCat, p) || p.id === plantaId).map((p) => {
              const sel = p.id === plantaId;
              const c = p.empresa === "ms"
                ? ["bg-emerald-700 border-emerald-700 text-white", "bg-white border-emerald-300 text-emerald-800 hover:bg-emerald-50"]
                : p.empresa === "stine"
                  ? ["bg-sky-700 border-sky-700 text-white", "bg-white border-sky-300 text-sky-800 hover:bg-sky-50"]
                  : ["bg-stone-700 border-stone-700 text-white", "bg-white border-stone-300 text-stone-700 hover:bg-stone-50"];
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPlantaId(p.id)}
                  className={`px-3 py-1.5 rounded-md border text-[13px] font-medium transition ${sel ? c[0] : c[1]}`}
                >
                  {p.nombre}
                </button>
              );
            })}
          </div>
        )}

        {puedeCargar && (
          <div>
            {importando ? (
              <ImportarStock profile={profile} plantas={todasPlantas} productos={productos} onClose={() => setImportando(false)} onDone={cargar} />
            ) : (
              <button onClick={() => setImportando(true)} className="btn-secundario">Cargar stock desde Excel</button>
            )}
          </div>
        )}

        {profile.rol === "operador" && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13.5px] px-4 py-2.5">
            El stock de la planta no se ajusta desde acá. <b>Cualquier novedad (faltantes, sobrantes, roturas), avisale a Logística</b> para que la cargue.
          </div>
        )}
        {plantaId && (
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="text-stone-500">Planilla de recuento:</span>
            <button type="button" onClick={() => planillaRecuento("pdf")} className="btn-secundario">Descargar PDF</button>
            <button type="button" onClick={() => planillaRecuento("excel")} className="btn-secundario">Descargar Excel</button>
          </div>
        )}

        {!plantaId && <div className="text-sm text-red-600">Tu usuario no tiene una planta asignada.</div>}

        {msg.texto && (
          <div className={`text-sm rounded p-3 border ${msg.tipo === "ok" ? "bg-emerald-50 border-emerald-300 text-emerald-800" : "bg-red-50 border-red-300 text-red-700"}`}>{msg.texto}</div>
        )}

        {transito.length > 0 && (
          <div className="panel p-4 space-y-2 border-amber-200 bg-amber-50/50">
            <div className="text-xs font-semibold text-amber-800 uppercase">Mercadería en tránsito (sigue siendo de la empresa)</div>
            <div className="divide-y divide-amber-100">
              {(() => {
                const m = new Map();
                for (const t of transito) {
                  if (!m.has(t.remito_id)) m.set(t.remito_id, { ...t, items: [], u: 0 });
                  const g = m.get(t.remito_id); g.items.push(t); g.u += Number(t.cantidad || 0);
                }
                return [...m.values()].map((g) => (
                  <details key={g.remito_id} className="group">
                    <summary className="cursor-pointer list-none py-2 flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[13px]">
                      <span className="text-stone-400 group-open:rotate-90 transition-transform">▸</span>
                      <span className="font-mono font-semibold">{g.punto_venta}-{g.numero}</span>
                      <span className="text-stone-600">{g.planta_id === plantaId ? `hacia ${g.planta_destino}` : `desde ${g.planta_origen}`}</span>
                      <span className="ml-auto font-semibold whitespace-nowrap">{fmtNum(g.u)} u.<span className="text-stone-400 font-normal"> · {g.items.length} {g.items.length === 1 ? "renglón" : "renglones"}</span></span>
                    </summary>
                    <div className="pl-6 pb-2 space-y-1">
                      {g.items.map((t, i) => (
                        <div key={i} className="flex justify-between gap-3 text-[13px]">
                          <span className="min-w-0 break-words">{t.descripcion} <span className="font-mono text-[12px] text-stone-500">· {t.lote}</span></span>
                          <span className="font-semibold shrink-0">{fmtNum(t.cantidad)}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                ));
              })()}
            </div>
            <div className="text-xs text-stone-500">Lo que viene desde otra planta se suma a tu stock cuando confirmás la recepción en Traslados.</div>
          </div>
        )}

        {!puedeCargar && !soloLectura && puedeAjustar && (
          <div className="text-xs text-stone-500 bg-stone-50 border border-stone-200 rounded p-3">
            {puedeSumar ? "El stock nuevo lo carga el administrador o llega por traslados. Acá podés ajustar (sumar o restar) con motivo." : "El stock de tu planta lo carga el administrador o llega por traslados. Acá podés registrar bajas (mermas, roturas) con un ajuste negativo."}
          </div>
        )}

        {puedeCargar && (
        <details className="panel group">
          <summary className="p-4 cursor-pointer select-none text-xs font-semibold text-stone-500 uppercase flex items-center gap-2"><span className="text-stone-400 group-open:rotate-90 transition-transform">▸</span>Ingresar stock de un lote</summary>
        <form onSubmit={ingresar} className="px-4 pb-4 space-y-3">
          <div className="flex gap-2 flex-wrap">
            <select required value={form.productoId} onChange={(e) => setForm({ ...form, productoId: e.target.value })} className={`${inputCls} flex-1 min-w-[220px]`}>
              <option value="">Producto…</option>
              {productos.map((p) => (
                <option key={p.id} value={p.id}>
                  {((p.grupo || "semilla") === "semilla" ? p.categoria : p.grupo).toUpperCase()} · {nombreConPresentacion(p.nombre, p.presentacion)}
                </option>
              ))}
            </select>
            <input required value={form.lote} onChange={(e) => { const lote = up(e.target.value); const pre = lote.includes("-") ? lote.split("-")[0].trim() : ""; setForm({ ...form, lote, calibre: formMaiz && (!form.calibre || form.calibre === (form.lote.includes("-") ? form.lote.split("-")[0].trim() : "")) ? pre : form.calibre }); }} placeholder={formMaiz ? "Lote (CALIBRE - PARTIDA)" : "N° de lote"} className={`${inputCls} ${formMaiz ? "w-52" : "w-36"}`} />
            <input required value={form.cantidad} onChange={(e) => setForm({ ...form, cantidad: e.target.value.replace(",", ".") })} placeholder="Unidades" inputMode="decimal" className={`${inputCls} w-28`} />
            {formMaiz && (
              <>
                <input required={!formDatos.kg} value={form.kg} onChange={(e) => setForm({ ...form, kg: e.target.value.replace(",", ".") })} placeholder={formDatos.kg ? `Kg por bolsa (${fmtNum(formDatos.kg)})` : "Kg por bolsa"} inputMode="decimal" className={`${inputCls} w-36`} />
                <input required={!formDatos.calibre} value={form.calibre} onChange={(e) => setForm({ ...form, calibre: up(e.target.value) })} placeholder={formDatos.calibre ? `Calibre (${formDatos.calibre})` : "Calibre"} className={`${inputCls} w-32`} />
              </>
            )}
            <input value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} placeholder="Nota (opcional)" className={`${inputCls} flex-1 min-w-[140px]`} />
            <button className="bg-emerald-700 text-white text-sm px-4 py-1.5 rounded">Ingresar</button>
          </div>
          <div className="text-xs text-stone-400">Si el lote ya existe, la cantidad se suma al stock actual.</div>
        </form>
        </details>
        )}

        {(Object.keys(pallets).length > 0 || (puedeCargar && productosPallets.length > 0)) && (
          <details className="panel group">
            <summary className="p-4 cursor-pointer select-none text-xs font-semibold text-stone-500 uppercase flex items-center gap-2"><span className="text-stone-400 group-open:rotate-90 transition-transform">▸</span>Pallets numerados en esta planta{Object.keys(pallets).length > 0 && <span className="normal-case font-normal text-stone-400">· {Object.keys(pallets).length} tratamiento(s)</span>}</summary>
          <div className="px-4 pb-4 space-y-3">
            {Object.keys(pallets).length === 0 && <div className="text-[13px] text-stone-500">No hay pallets en esta planta.</div>}
            {Object.entries(pallets).map(([pid, g]) => {
              const pr = productos.find((x) => x.id === pid);
              return (
                <div key={pid} className="text-[13.5px]">
                  <b>{pr ? nombreConPresentacion(pr.nombre, pr.presentacion) : "—"}</b>
                  <span className="text-stone-500"> · {fmtNum(g.libres.length)} disponibles</span>
                  {g.libres.length > 0 && <div className="font-mono text-[12.5px] text-stone-700 break-words">{comprimirRangos(g.libres)}</div>}
                  {g.transito.length > 0 && <div className="text-[12.5px] text-amber-800">En tránsito ({fmtNum(g.transito.length)}): <span className="font-mono">{comprimirRangos(g.transito)}</span></div>}
                </div>
              );
            })}
            {puedeCargar && productosPallets.length > 0 && (
              <form onSubmit={aplicarPallets} className="border-t border-stone-100 pt-3 space-y-2">
                <div className="flex gap-2 flex-wrap">
                  <select value={pf.modo} onChange={(e) => setPf({ ...pf, modo: e.target.value })} className={`${inputCls} w-40`}>
                    <option value="ingreso">Ingresar pallets</option>
                    <option value="baja">Dar de baja</option>
                  </select>
                  <select required value={pf.productoId} onChange={(e) => setPf({ ...pf, productoId: e.target.value })} className={`${inputCls} flex-1 min-w-[180px]`}>
                    <option value="">Tratamiento…</option>
                    {productosPallets.map((x) => <option key={x.id} value={x.id}>{nombreConPresentacion(x.nombre, x.presentacion)}</option>)}
                  </select>
                  <input required value={pf.desde} onChange={(e) => setPf({ ...pf, desde: e.target.value.replace(/\D/g, "") })} placeholder="Desde" inputMode="numeric" className={`${inputCls} w-24 text-right`} />
                  <input value={pf.hasta} onChange={(e) => setPf({ ...pf, hasta: e.target.value.replace(/\D/g, "") })} placeholder="Hasta" inputMode="numeric" className={`${inputCls} w-24 text-right`} />
                  <input required={pf.modo === "baja"} value={pf.motivo} onChange={(e) => setPf({ ...pf, motivo: e.target.value })} placeholder={pf.modo === "baja" ? "Motivo (obligatorio)" : "Nota (opcional)"} className={`${inputCls} flex-1 min-w-[140px]`} />
                  <button className="bg-emerald-700 text-white text-sm px-4 py-1.5 rounded">{pf.modo === "ingreso" ? "Ingresar" : "Dar de baja"}</button>
                </div>
                <div className="text-xs text-stone-400">La numeración es única por tratamiento. Cada número está en una sola planta; para moverlos usá un traslado por pallets.</div>
              </form>
            )}
          </div>
          </details>
        )}

        <div className="panel">
          <div className="p-4 flex items-center justify-between flex-wrap gap-2">
            <div className="text-sm text-stone-600">
              {visibles.length} lotes · <b>{fmtNum(totalUnidades)}</b> unidades · <b>{fmtNum(totalKg)}</b> kg · comprometido <b>{fmtNum(totalComp)}</b> · disponible <b className={totalDisp < 0 ? "text-red-600" : ""}>{fmtNum(totalDisp)}</b>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar variedad o lote…" className={`${inputCls} w-56`} />
              <button type="button" onClick={() => setAbiertos(Object.fromEntries(grupos.map((g) => [g.id, true])))} className="text-xs text-emerald-700 hover:underline">Abrir todo</button>
              <button type="button" onClick={() => setAbiertos({})} className="text-xs text-emerald-700 hover:underline">Cerrar todo</button>
            </div>
            <label className="text-xs text-stone-500 flex items-center gap-1">
              <input type="checkbox" checked={verAgotados} onChange={(e) => setVerAgotados(e.target.checked)} /> Mostrar agotados
            </label>
          </div>
          <div className="px-4 pb-3 flex flex-wrap gap-1.5 items-center text-[12.5px]">
            {[["", "Todo"], ["soja", "Soja"], ["maiz", "Maíz"]].map(([v, t]) => (
              <button key={v || "t"} type="button" onClick={() => setFCat(v)} className={`px-2.5 py-1 rounded-full border ${fCat === v ? "bg-emerald-700 text-white border-emerald-700" : "border-stone-300 text-stone-600 hover:bg-stone-50"}`}>{t}</button>
            ))}
            <span className="mx-1 text-stone-300">|</span>
            {[["", "Cualquier calidad"], ...ESTADOS_CALIDAD.map((e) => [e.v, e.t]), ["danado", "Con dañados"]].map(([v, t]) => (
              <button key={v || "c"} type="button" onClick={() => setFCal(v)} className={`px-2.5 py-1 rounded-full border ${fCal === v ? "bg-stone-800 text-white border-stone-800" : "border-stone-300 text-stone-600 hover:bg-stone-50"}`}>{t}</button>
            ))}
          </div>
          {compSinProducto > 0 && (
            <div className="px-4 pb-2 text-xs text-amber-800">Hay {fmtNum(compSinProducto)} unidades en órdenes de carga de esta planta sin producto identificado: no se descuentan de ningún lote.</div>
          )}
          <div className="md:hidden border-t border-stone-200 divide-y divide-stone-200">
            {profile.rol === "admin" && Object.values(sel).some(Boolean) && (
              <div className="px-4 py-2 bg-red-50"><button onClick={eliminarSel} className="text-sm text-red-700 font-semibold underline">Eliminar seleccionados ({Object.values(sel).filter(Boolean).length})</button></div>
            )}
            {visibles.length === 0 && <div className="p-6 text-center text-stone-400 text-sm">No hay lotes cargados.</div>}
            {grupos.map((g) => {
              const disp = g.disp - g.sinLote;
              return (
                <div key={g.id}>
                  <button type="button" onClick={() => setAbiertos({ ...abiertos, [g.id]: !abiertos[g.id] })} className="w-full text-left px-4 py-3 bg-stone-50/70 active:bg-stone-100">
                    <div className="flex items-start gap-2">
                      <span className="text-stone-400 mt-0.5">{abierto(g) ? "▾" : "▸"}</span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[14px] break-words">{nombreConPresentacion(g.producto?.nombre, g.producto?.presentacion)}</div>
                        <div className="text-[12px] text-stone-500 mt-0.5">{g.lotes.length} lote{g.lotes.length === 1 ? "" : "s"}{g.inicial > 0 ? ` · inicial ${fmtNum(g.inicial)}` : ""}{g.producto?.kg_por_unidad ? ` · ${fmtNum(g.kg)} kg` : ""}</div>
                      </div>
                      <div className="text-right shrink-0 text-[12px] leading-snug">
                        <div><b className="text-[15px]">{fmtNum(g.unidades)}</b> <span className="text-stone-400">stock</span></div>
                        <div className="text-amber-800 underline decoration-dotted" onClick={(e) => { e.stopPropagation(); mostrarTip(e, nombreConPresentacion(g.producto?.nombre, g.producto?.presentacion), detalleProducto(g), true); }}>{g.comp + g.sinLote > 0 ? `${fmtNum(g.comp + g.sinLote)} compr.` : ""}</div>
                        <div className={`font-semibold ${disp < 0 ? "text-red-600" : "text-emerald-800"}`}>{fmtNum(disp)} disp.</div>
                      </div>
                    </div>
                    {g.sinLote > 0 && <div className="text-[11px] text-amber-700 mt-1 pl-5">{fmtNum(g.sinLote)} comprometidas sin lote asignado</div>}
                  </button>
                  {abierto(g) && g.lotes.map((l) => {
                    const dl = dispDe(l);
                    return (
                      <div key={l.id} className="pl-9 pr-4 py-2.5 border-t border-stone-100 space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <button type="button" onClick={() => verMovs(l.id)} className="font-mono text-[13px] text-left py-1">
                            <span className="text-stone-400 mr-1">{movs.loteId === l.id ? "▾" : "▸"}</span>{l.lote}
                          </button>
                          <div className="text-[12.5px] text-right whitespace-nowrap">
                            {iniDe(l) > 0 && <span className="text-stone-400">ini {fmtNum(iniDe(l))} · </span>}<b className={Number(l.stock) === 0 ? "text-stone-300" : ""}>{fmtNum(l.stock)}</b>
                            {compDe(l) > 0 && <button type="button" className="text-amber-800 underline decoration-dotted" onClick={(e) => mostrarTip(e, `Lote ${l.lote}`, detalleLote(l), true)}> · {fmtNum(compDe(l))} compr.</button>}
                            {aprobadoL(l) ? <span className={dl < 0 ? "text-red-600 font-semibold" : "text-emerald-800"}> · {fmtNum(dl)} disp.</span> : <span className="text-stone-500"> · no disponible</span>}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          {puedeAjustar && !esPal(l) && !l.producto?.granel && <button onClick={() => setAjuste({ loteId: l.id, delta: "", motivo: "" })} className="text-[13px] text-emerald-700 py-1">Ajustar</button>}
                          {profile.rol === "admin" && !esPal(l) && <button onClick={() => setReasig({ loteId: l.id, productoId: "" })} className="text-[13px] text-emerald-700 py-1">Cambiar producto</button>}
                          {profile.rol === "admin" && !esPal(l) && (
                            <label className="text-[13px] text-red-700 py-1 flex items-center gap-1">
                              <input type="checkbox" checked={!!sel[l.id]} onChange={(e) => setSel({ ...sel, [l.id]: e.target.checked })} /> Eliminar
                            </label>
                          )}
                        </div>
                        <CalidadLote lote={l} estado={calDe(l)} puede={puedeCalidad} onCambio={cargar} datos={datosDe(l)} esMaiz={esMaizL(l)} />
                        {ajuste && ajuste.loteId === l.id && (
                          <div className="bg-amber-50 rounded p-3 space-y-2 -ml-3">
                            <input value={ajuste.delta} onChange={(e) => setAjuste({ ...ajuste, delta: e.target.value.replace(",", ".") })} placeholder={puedeSumar ? "+/− unidades" : "− unidades (baja)"} className={`${inputCls} w-full`} />
                            <input value={ajuste.motivo} onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} placeholder="Motivo del ajuste (obligatorio)" className={`${inputCls} w-full`} />
                            <div className="flex gap-3 items-center">
                              <button onClick={aplicarAjuste} className="bg-emerald-700 text-white text-sm px-4 py-2 rounded">Aplicar</button>
                              <button onClick={() => setAjuste(null)} className="text-sm text-stone-500">Cancelar</button>
                            </div>
                            <div className="text-xs text-stone-500">Ej.: −5 por bolsa dañada, +10 por conteo físico.</div>
                          </div>
                        )}
                        {reasig && reasig.loteId === l.id && (
                          <div className="bg-amber-50 rounded p-3 space-y-2 -ml-3">
                            <div className="text-sm">Pasar el lote <b className="font-mono">{l.lote}</b> a:</div>
                            <select value={reasig.productoId} onChange={(e) => setReasig({ ...reasig, productoId: e.target.value })} className={`${inputCls} w-full`}>
                              <option value="">Elegir producto…</option>
                              {productos.filter((p) => p.activo !== false).map((p) => (
                                <option key={p.id} value={p.id}>{nombreConPresentacion(p.nombre, p.presentacion)}{p.kg_por_unidad ? ` · ${fmtNum(p.kg_por_unidad)} kg` : ""}</option>
                              ))}
                            </select>
                            <div className="flex gap-3 items-center">
                              <button disabled={!reasig.productoId} onClick={aplicarReasignacion} className="bg-emerald-700 text-white text-sm px-4 py-2 rounded disabled:opacity-50">Reasignar</button>
                              <button onClick={() => setReasig(null)} className="text-sm text-stone-500">Cancelar</button>
                            </div>
                          </div>
                        )}
                        {movs.loteId === l.id && (
                          <div className="bg-stone-50 rounded p-2 -ml-3 space-y-1.5">
                            {movs.rows.map((m) => (
                              <div key={m.id} className="text-[12px] border-b border-stone-100 pb-1">
                                <div className="flex justify-between gap-2">
                                  <span className="uppercase text-stone-600">{String(m.tipo).replace("traslado_", "traslado ")}</span>
                                  <span><b className={m.cantidad < 0 ? "text-red-600" : "text-emerald-700"}>{fmtNum(m.cantidad)}</b> <span className="text-stone-500">→ {fmtNum(m.stock_resultante)}</span></span>
                                </div>
                                <div className="text-stone-500">{m.remito ? <button type="button" className="underline decoration-dotted" onClick={(e) => mostrarTipR(e, m, true)}>{`Remito ${m.remito.punto_venta}-${m.remito.numero}`}</button> : m.motivo || ""}</div>
                                <div className="text-stone-400">{new Date(m.created_at).toLocaleString("es-AR")} · {m.usuario_nombre}</div>
                                {profile.rol === "admin" && !m.remito_id && ["ingreso", "ajuste"].includes(m.tipo) && (
                                  <button onClick={() => eliminarMov(m, l.id)} className="text-red-700 py-1">Eliminar movimiento</button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div className="overflow-x-auto hidden md:block">
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500 bg-stone-50">
                <tr>
                  <th className="text-left p-2 pl-4">Producto</th>
                  <th className="text-left p-2">Lote</th>
                  <th className="text-right p-2 hidden md:table-cell">Kg x unidad</th>
                  <th className="text-right p-2" title="Total ingresado al lote: ingresos, ajustes positivos y traslados recibidos (sin contar reintegros por anulaciones o correcciones).">Inicial</th>
                  <th className="text-right p-2">Stock (u.)</th>
                  <th className="text-right p-1.5 md:p-2" title="Saldo pendiente de las órdenes de carga activas. No modifica el stock."><span className="md:hidden">Compr.</span><span className="hidden md:inline">Comprometido</span></th>
                  <th className="text-right p-2">Disponible</th>
                  <th className="text-right p-2 hidden md:table-cell">Kg</th>
                  <th className="p-2 text-right">{profile.rol === "admin" && Object.values(sel).some(Boolean) ? <button onClick={eliminarSel} className="text-xs text-red-700 font-semibold underline">Eliminar ({Object.values(sel).filter(Boolean).length})</button> : null}</th>
                </tr>
              </thead>
              <tbody>
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-stone-400">
                      No hay lotes cargados.
                    </td>
                  </tr>
                )}
                {grupos.map((g) => (
                  <Fragment key={g.id}>
                    <tr className="border-t border-stone-200 bg-stone-50/70 cursor-pointer hover:bg-stone-100" onClick={() => setAbiertos({ ...abiertos, [g.id]: !abiertos[g.id] })}>
                      <td className="p-2 pl-3 md:pl-4 md:whitespace-nowrap font-medium">
                        <span className="inline-block w-4 text-stone-400">{abierto(g) ? "▾" : "▸"}</span>
                        <span className="text-[10px] uppercase text-stone-400 mr-1">{g.producto?.categoria}</span>
                        {nombreConPresentacion(g.producto?.nombre, g.producto?.presentacion)}
                      </td>
                      <td className="p-2 text-stone-500 text-xs">{g.lotes.length} lote{g.lotes.length === 1 ? "" : "s"}</td>
                      <td className="p-2 text-right text-stone-600 hidden md:table-cell">{g.producto?.kg_por_unidad ? fmtNum(g.producto.kg_por_unidad) : "—"}</td>
                      <td className="p-2 text-right text-stone-600">{g.inicial > 0 ? fmtNum(g.inicial) : "—"}</td>
                      <td className="p-2 text-right font-semibold">{fmtNum(g.unidades)}</td>
                      <td className={`p-2 text-right text-amber-800 ${g.comp + g.sinLote > 0 ? "cursor-help" : ""}`} onMouseEnter={(e) => mostrarTip(e, nombreConPresentacion(g.producto?.nombre, g.producto?.presentacion), detalleProducto(g))} onMouseLeave={() => setTip(null)} title={g.sinLote ? `Incluye ${fmtNum(g.sinLote)} de órdenes sin lote asignado (no coinciden con ningún lote de esta planta)` : ""}>
                        {g.comp + g.sinLote > 0 ? fmtNum(g.comp + g.sinLote) : "—"}
                        {g.sinLote > 0 && <div className="text-[10.5px] text-amber-700 font-normal">{fmtNum(g.sinLote)} sin lote asignado</div>}
                      </td>
                      <td className={`p-2 text-right font-semibold ${g.disp - g.sinLote < 0 ? "text-red-600" : "text-emerald-800"}`}>{fmtNum(g.disp - g.sinLote)}</td>
                      <td className="p-2 text-right hidden md:table-cell">{g.kg > 0 ? fmtNum(g.kg) : "—"}</td>
                      <td className="p-2"></td>
                    </tr>
                    {abierto(g) && g.lotes.map((l) => (
                  <Fragment key={l.id}>
                    <tr className="border-t border-stone-100">
                      <td className="p-2 pl-6 md:pl-10 text-xs text-stone-400">lote</td>
                      <td className="p-2 font-mono whitespace-nowrap cursor-pointer hover:underline" onClick={() => verMovs(l.id)} title="Ver movimientos">
                        <span className="inline-block w-4 text-stone-400">{movs.loteId === l.id ? "▾" : "▸"}</span>
                        {l.lote}
                        <div className="font-sans" onClick={(e) => e.stopPropagation()}><CalidadLote compacto sinBoton abiertoCtl={calAbierta === l.id} onToggle={(v) => setCalAbierta(v ? l.id : null)} lote={l} estado={calDe(l)} puede={puedeCalidad} onCambio={cargar} datos={datosDe(l)} esMaiz={esMaizL(l)} /></div>
                      </td>
                      <td className="p-2 text-right text-stone-600 hidden md:table-cell">{kgDe(l) ? fmtNum(kgDe(l)) : "—"}</td>
                      <td className="p-2 text-right text-stone-500">{iniDe(l) > 0 ? fmtNum(iniDe(l)) : "—"}</td>
                      <td className={`p-2 text-right font-semibold ${Number(l.stock) === 0 ? "text-stone-300" : ""}`}>{fmtNum(l.stock)}</td>
                      <td className={`p-2 text-right text-amber-800 ${compDe(l) > 0 ? "cursor-help" : ""}`} onMouseEnter={(e) => mostrarTip(e, `Lote ${l.lote}`, detalleLote(l))} onMouseLeave={() => setTip(null)}>{compDe(l) > 0 ? fmtNum(compDe(l)) : "—"}</td>
                      <td className={`p-2 text-right ${dispDe(l) < 0 ? "text-red-600 font-semibold" : aprobadoL(l) ? "text-emerald-800" : "text-stone-400"}`}>{aprobadoL(l) ? fmtNum(dispDe(l)) : "—"}</td>
                      <td className="p-2 text-right hidden md:table-cell">{kgDe(l) ? fmtNum(l.stock * kgDe(l)) : "—"}</td>
                      <td className="p-2 text-right md:whitespace-nowrap relative">
                        {sel[l.id] && <span className="text-[11px] text-red-700 mr-2">tildado para eliminar</span>}
                        <button type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const abajo = window.innerHeight - r.bottom < 220; setMenuLote(menuLote?.id === l.id ? null : { id: l.id, right: Math.max(8, window.innerWidth - r.right), top: abajo ? undefined : r.bottom + 4, bottom: abajo ? window.innerHeight - r.top + 4 : undefined }); }} className="text-xs border border-stone-300 rounded px-2.5 py-1 text-stone-700 hover:bg-stone-50">Acciones ▾</button>
                        {menuLote?.id === l.id && (
                          <>
                            <div className="fixed inset-0 z-10" onClick={() => setMenuLote(null)} />
                            <div style={{ position: "fixed", right: menuLote.right, top: menuLote.top, bottom: menuLote.bottom }} className="z-20 w-56 bg-white border border-stone-200 rounded-md shadow-lg py-1 text-left text-[13px] whitespace-normal">
                              <button className="block w-full text-left px-3 py-1.5 hover:bg-stone-50" onClick={() => { setMenuLote(null); verMovs(l.id); }}>Ver movimientos</button>
                              {puedeAjustar && !esPal(l) && <button className="block w-full text-left px-3 py-1.5 hover:bg-stone-50" onClick={() => { setMenuLote(null); setAjuste({ loteId: l.id, delta: "", motivo: "" }); }}>Ajustar stock</button>}
                              {puedeCalidad && !esPal(l) && <button className="block w-full text-left px-3 py-1.5 hover:bg-stone-50" onClick={() => { setMenuLote(null); setCalAbierta(l.id); }}>Calidad y bolsas dañadas{esMaizL(l) ? " · peso y calibre" : ""}</button>}
                              {profile.rol === "admin" && !esPal(l) && <button className="block w-full text-left px-3 py-1.5 hover:bg-stone-50" onClick={() => { setMenuLote(null); setReasig({ loteId: l.id, productoId: "" }); }}>Cambiar producto</button>}
                              {profile.rol === "admin" && !esPal(l) && <button className="block w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-700" onClick={() => { setMenuLote(null); setSel({ ...sel, [l.id]: !sel[l.id] }); }}>{sel[l.id] ? "Destildar (no eliminar)" : "Tildar para eliminar"}</button>}
                            </div>
                          </>
                        )}
                      </td>
                    </tr>
                    {ajuste && ajuste.loteId === l.id && (
                      <tr className="bg-amber-50">
                        <td colSpan={9} className="p-3">
                          <div className="flex gap-2 flex-wrap items-center">
                            <input value={ajuste.delta} onChange={(e) => setAjuste({ ...ajuste, delta: e.target.value.replace(",", ".") })} placeholder={puedeSumar ? "+/− unidades" : "− unidades (baja)"} className={`${inputCls} w-32`} />
                            <input value={ajuste.motivo} onChange={(e) => setAjuste({ ...ajuste, motivo: e.target.value })} placeholder="Motivo del ajuste (obligatorio)" className={`${inputCls} flex-1 min-w-[200px]`} />
                            <button onClick={aplicarAjuste} className="bg-emerald-700 text-white text-sm px-3 py-1.5 rounded">
                              Aplicar
                            </button>
                            <button onClick={() => setAjuste(null)} className="text-sm text-stone-500">
                              Cancelar
                            </button>
                          </div>
                          <div className="text-xs text-stone-500 mt-1">Ej.: −5 por bolsa dañada, +10 por conteo físico. Queda registrado quién lo hizo.</div>
                        </td>
                      </tr>
                    )}
                    {reasig && reasig.loteId === l.id && (
                      <tr className="bg-amber-50">
                        <td colSpan={9} className="p-3">
                          <div className="flex gap-2 flex-wrap items-center">
                            <span className="text-sm">Pasar el lote <b className="font-mono">{l.lote}</b> a:</span>
                            <select value={reasig.productoId} onChange={(e) => setReasig({ ...reasig, productoId: e.target.value })} className={`${inputCls} min-w-[280px]`}>
                              <option value="">Elegir producto…</option>
                              {productos.filter((p) => p.activo !== false).map((p) => (
                                <option key={p.id} value={p.id}>
                                  {nombreConPresentacion(p.nombre, p.presentacion)}{p.kg_por_unidad ? ` · ${fmtNum(p.kg_por_unidad)} kg` : ""}
                                </option>
                              ))}
                            </select>
                            <button disabled={!reasig.productoId} onClick={aplicarReasignacion} className="bg-emerald-700 text-white text-sm px-3 py-1.5 rounded disabled:opacity-50">
                              Reasignar
                            </button>
                            <button onClick={() => setReasig(null)} className="text-sm text-stone-500">
                              Cancelar
                            </button>
                          </div>
                          <div className="text-xs text-stone-500 mt-1">El lote conserva su stock y su historial; los remitos ya emitidos no cambian.</div>
                        </td>
                      </tr>
                    )}
                    {movs.loteId === l.id && (
                      <tr className="bg-stone-50">
                        <td colSpan={9} className="p-3">
                          <table className="w-full text-xs">
                            <tbody>
                              {movs.rows.map((m) => (
                                <tr key={m.id} className="border-b border-stone-100">
                                  <td className="py-1 pr-2 text-stone-400">{new Date(m.created_at).toLocaleString("es-AR")}</td>
                                  <td className="pr-2 uppercase">{String(m.tipo).replace("traslado_", "traslado ")}</td>
                                  <td className={`pr-2 text-right font-semibold ${m.cantidad < 0 ? "text-red-600" : "text-emerald-700"}`}>{fmtNum(m.cantidad)}</td>
                                  <td className="pr-2 text-right text-stone-500">→ {fmtNum(m.stock_resultante)}</td>
                                  <td className={`pr-2 ${m.remito ? "cursor-help" : ""}`} onMouseEnter={(e) => mostrarTipR(e, m)} onMouseLeave={() => setTipR(null)}>{m.remito ? <span className="underline decoration-dotted">{`Remito ${m.remito.punto_venta}-${m.remito.numero}`}</span> : m.motivo || ""}</td>
                                  <td className="text-stone-400">{m.usuario_nombre}</td>
                                  <td className="pl-2 text-right">
                                    {profile.rol === "admin" && !m.remito_id && ["ingreso", "ajuste"].includes(m.tipo) && (
                                      <button onClick={() => eliminarMov(m, l.id)} className="text-red-700 hover:underline">Eliminar</button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {tipR && (
        <div className="fixed z-50 bg-white border border-stone-300 rounded-lg shadow-lg p-3 text-[12.5px] max-w-[min(360px,calc(100vw-24px))]" style={{ top: Math.min(tipR.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 40), left: Math.max(12, tipR.x - 360) }} onClick={() => setTipR(null)}>
          <div className="font-semibold text-stone-800 mb-1.5 break-words">{tipR.titulo}</div>
          <div className="space-y-1">
            {tipR.lineas.map(([k, v], i) => (
              <div key={i} className="flex gap-3"><span className="text-stone-500 whitespace-nowrap">{k}</span><b className="min-w-0 break-words">{v}</b></div>
            ))}
          </div>
        </div>
      )}
      {tip && (
        <div className="fixed z-50 bg-white border border-stone-300 rounded-lg shadow-lg p-3 text-[12.5px] max-w-[min(360px,calc(100vw-24px))]" style={{ top: Math.min(tip.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 40), left: Math.max(12, tip.x - 360) }} onClick={() => setTip(null)}>
          <div className="font-semibold text-stone-800 mb-1.5 break-words">Comprometido · {tip.titulo}</div>
          <div className="space-y-1">
            {tip.items.map((i, k) => (
              <div key={k} className="flex justify-between gap-4">
                <span className="min-w-0 break-words"><b className="font-mono">{i.orden}</b> · {i.cliente}{i.lote === "" ? <span className="text-amber-700"> (sin lote asignado)</span> : i.lote ? <span className="text-stone-400 font-mono"> · {i.lote}</span> : null}</span>
                <b className="whitespace-nowrap">{fmtNum(i.n)}</b>
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-4 border-t border-stone-200 mt-2 pt-1.5 font-semibold"><span>Total</span><span>{fmtNum(tip.total)}</span></div>
        </div>
      )}
    </NavBar>
  );
}
