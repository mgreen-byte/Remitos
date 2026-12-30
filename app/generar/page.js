"use client";

import { leerRubro, plantaPasa } from "@/lib/rubro";
import BuscadorSelect from "@/components/BuscadorSelect";
import { confirmar } from "@/lib/confirmar";
import { descargarPdfDeRemito } from "@/lib/remitoPdfDatos";
import VistaPreviaAuto from "@/components/VistaPreviaAuto";
import { usePvAuto, pvTexto } from "@/lib/pvAuto";
import { EMPRESA_FISCAL } from "@/lib/remitoPdf";
import { gpsDeRemito, normalizarGps } from "@/lib/qr";
import { comprimirRangos, traerPallets, agruparPallets } from "@/lib/pallets";
import { useState, useEffect, useMemo, useRef } from "react";
import * as XLSX from "xlsx";
import PedidoExtra from "@/components/PedidoExtra";
import { descargarDetalleBolsones } from "@/lib/bolsonesPdf";
import ElegirBolsones from "@/components/ElegirBolsones";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import RemitoConCopias, { SelectorCopias, useCopias } from "@/components/CopiasImpresion";
import { supabase } from "@/lib/supabaseClient";
import { parseOrdenDeCarga, matchProducto, matchPlanta } from "@/lib/parseOrdenDeCarga";
import { IVA_DEFAULT, CALIBRACION_DEFAULT, MODALIDADES, EMPRESAS_DEFAULT, EMPRESAS_ETIQUETA, uid } from "@/lib/fieldCoords";
import { cuitValido } from "@/lib/cotArba";
import { nombreConPresentacion, norm, up, fmtNum, fmtFecha, hoyISO, friendlyError, fmtCuit, fmtDocChofer, PROVINCIAS, esBuenosAires, observacionesImpresas, ordenCargaImpresa, esConsignacion, LEYENDA_CONSIGNACION } from "@/lib/util";
import { calKey, calidadInfo } from "@/lib/calidad";

const patente = (v) => up(v).replace(/[\s.\-]/g, "");

// "1.500.000,50" / "1500000,50" / "1500000.50" → 1500000.5
const numImporte = (v) => {
  let t = String(v ?? "").trim();
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (!/^\d+\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "");
  return Number(t) || 0;
};
const i18Cat = (c) => (c === "maiz" ? "maíz" : c);
const itemVacio = () => ({ id: uid(), libre: false, productoId: "", loteId: "", precinto: "", precPref: "", precDesde: "", precHasta: "", cantidad: "", unidad: "", kgs: "", descripcion: "", kgUnidad: "", extra: "", hint: "", cotCat: "" });

function remitoVacio() {
  return {
    fecha: hoyISO(),
    numero: "",
    destinatario: "",
    cuit: "",
    domicilio: "",
    iva: IVA_DEFAULT[0],
    entregarEn: "",
    gps: "",
    transportistaId: "",
    transportista: "",
    transpCuit: "",
    transpDomicilio: "",
    choferId: "",
    chofer: "",
    choferDni: "",
    chasis: "",
    acoplado: "",
    totalKgs: "",
    observaciones: "",
    provincia: "",
    cot: "",
    cotImporte: "",
    ordenCarga: "",
  };
}

const inp = "w-full px-3 py-2 text-[14px]";
const lab = "campo-etiqueta";

function Paso({ n, titulo, ayuda, resumen, abierto, onToggle, children }) {
  return (
    <section className="panel overflow-hidden">
      <button type="button" onClick={onToggle} aria-expanded={abierto} className="w-full flex items-center gap-3 px-6 py-3.5 text-left hover:bg-emerald-50/40 transition">
        <span className="flex-shrink-0 w-6 h-6 rounded-full bg-emerald-50 text-emerald-700 text-[12px] font-semibold flex items-center justify-center">{n}</span>
        <h2 className="paso-titulo flex-shrink-0">{titulo}</h2>
        {!abierto && resumen ? <span className="text-[13px] text-stone-500 truncate min-w-0">{resumen}</span> : <span className="flex-1" />}
        <svg className={`ml-auto flex-shrink-0 text-stone-400 transition-transform ${abierto ? "rotate-180" : ""}`} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <div className={abierto ? "px-6 pb-6 pt-1" : "hidden"}>
        {ayuda && <p className="paso-ayuda mb-4">{ayuda}</p>}
        {children}
      </div>
    </section>
  );
}

// Completa con ceros a la izquierda hasta 8 dígitos (214 -> 00000214).
const num8 = (v) => {
  const d = String(v ?? "").replace(/\D/g, "").slice(0, 8);
  return d ? d.padStart(8, "0") : "";
};

export default function GenerarPage() {
  return <AuthGuard roles={["admin", "operador"]}>{(profile) => <GenerarInner profile={profile} />}</AuthGuard>;
}

function GenerarInner({ profile }) {
  const pvAuto = usePvAuto();
  const esAdmin = profile.rol === "admin";
  // El administrador ve siempre todas las modalidades; el resto, las que tenga habilitadas en Administración → Usuarios.
  const modalidadesPermitidas = [...(profile.rol === "admin" || !profile.modalidades?.length ? ["soja", "maiz", "generico"] : profile.modalidades), "traslado"];

  const [modalidad, setModalidad] = useState(modalidadesPermitidas[0]);
  // Selector global de la franja (Soja / Maíz): define la modalidad por defecto al entrar.
  useEffect(() => {
    const r = leerRubro();
    if (r && modalidadesPermitidas.includes(r) && !new URLSearchParams(window.location.search).get("mod")) setModalidad(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Lo que despacha la planta (Administración → Plantas → Despacha) recorta las modalidades del usuario.
  const despachaOk = (m, pl) => !pl?.despacha || pl.despacha === "ambos" || (m !== "soja" && m !== "maiz") || m === pl.despacha;
  const [plantas, setPlantas] = useState([]);
  const [prefijos, setPrefijos] = useState([]);
  const [destinatarios, setDestinatarios] = useState([]);
  const [guardarDest, setGuardarDest] = useState(true);
  const [plantaId, setPlantaId] = useState(profile.planta?.id || "");
  const [productos, setProductos] = useState([]);
  const [lotes, setLotes] = useState([]);
  const [calMap, setCalMap] = useState({});
  const [datosMap, setDatosMap] = useState({}); // peso por bolsa y calibre por producto+lote (maíz)
  const [lotesPlanta, setLotesPlanta] = useState(""); // planta a la que pertenecen los lotes cargados
  const [ocPendiente, setOcPendiente] = useState(""); // carga de la orden esperando que lleguen los lotes de su planta
  const [ivaOptions, setIvaOptions] = useState(IVA_DEFAULT);
  const [empresas, setEmpresas] = useState(EMPRESAS_DEFAULT);
  const [transportistas, setTransportistas] = useState([]);
  const [choferes, setChoferes] = useState([]);
  const [calibracion, setCalibracion] = useState(CALIBRACION_DEFAULT);
  const [ocData, setOcData] = useState(null);
  const [clienteSel, setClienteSel] = useState("");
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");
  const [remito, setRemito] = useState(remitoVacio());
  const [items, setItems] = useState([itemVacio()]);
  // Traslado por pallets: rangos "desde-hasta" por tratamiento (numeración corrida).
  const [modoPallets, setModoPallets] = useState(false);
  const [rangos, setRangos] = useState([{ id: uid(), productoId: "", desde: "", hasta: "" }]);
  const [palletsPlanta, setPalletsPlanta] = useState(null);
  const [mostrarPreview, setMostrarPreview] = useState(false);
  const [mostrarGuia, setMostrarGuia] = useState(true);
  const [copias, setCopias] = useCopias();
  const [nuevoChofer, setNuevoChofer] = useState(null);
  const [errorChofer, setErrorChofer] = useState("");
  const [nuevoTransp, setNuevoTransp] = useState(null);
  // La orden tiene tildado "Retira el cliente" (lo decide Logística): aviso al depósito; se carga el transporte real
  // (CUIT, chofer, patente, va al COT) y en las observaciones sale "RETIRA CLIENTE". En Movimientos el viaje va a tarifa $0.
  const [retiraCliente, setRetiraCliente] = useState(false);
  const [errorTransp, setErrorTransp] = useState("");
  const [destinoId, setDestinoId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [emitido, setEmitido] = useState(null); // {id, pv, numero}
  // Renglones tal como se emitieron: después de emitir se recargan los lotes y los que quedaron en 0 desaparecen
  // de la lista (se perdían el LOTE y los kg en la impresión). La hoja impresa usa esta copia.
  const [itemsHoja, setItemsHoja] = useState(null);
  const [transpAtajo, setTranspAtajo] = useState(""); // Retira el cliente: "" | "chofer" (transporte = chofer) | "cliente" (transporte = el cliente)
  const [cotAuto, setCotAuto] = useState(null); // COT pedido a ARBA al emitir: { estado: pidiendo|ok|error, cot, msg }
  const [salidaOrden, setSalidaOrden] = useState(null); // traslado desde una orden: n° de salida (estimado antes de emitir, real después)
  const [abiertos, setAbiertos] = useState(["1"]); // secciones desplegadas
  const TODOS = ["1", "2", "3", "4", "5", "6"];
  const P = (id) => ({ abierto: abiertos.includes(id), onToggle: () => setAbiertos((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id])) });
  const [sugerido, setSugerido] = useState("");
  const [auto, setAuto] = useState(null); // info_autoimpresion: talonario de autoimpresión de la planta (PDF, número automático)
  const modoAuto = !!auto?.activo;
  const maxRen = modoAuto ? 40 : 15; // autoimpreso: varias hojas (OK del contador); preimpreso: 15 renglones del formulario
  const [tal, setTal] = useState(null); // respuesta de siguiente_numero cuando el control de talonarios está activo
  const fileInputRef = useRef(null);
  const previewRef = useRef(null);

  const choferSel = choferes.find((c) => c.id === remito.choferId);
  const patentesCambiadas = !!choferSel && (patente(choferSel.chasis) !== remito.chasis || patente(choferSel.acoplado) !== remito.acoplado);

  const planta0 = esAdmin ? plantas.find((p) => p.id === plantaId) : profile.planta;
  // Datos completos de la planta (empresa, provincia) desde la lista de plantas.
  const planta = plantas.find((p) => p.id === planta0?.id) || planta0;
  const puntoVenta = planta?.punto_venta || "";
  const modalidadesVisibles = modalidadesPermitidas.filter((m) => despachaOk(m, planta));
  useEffect(() => {
    // Si la planta no despacha la modalidad elegida, pasa a la primera que sí.
    if (planta && !modalidadesVisibles.includes(modalidad) && modalidadesVisibles.length) setModalidad(modalidadesVisibles[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planta?.id, planta?.despacha]);

  // ---------- carga de datos ----------
  useEffect(() => {
    (async () => {
      const [cfg, trans, chof, prods, pls, prefs, dests] = await Promise.all([
        supabase.from("configuracion").select("*"),
        supabase.from("transportistas").select("*").order("nombre"),
        supabase.from("choferes").select("*").order("nombre"),
        supabase.from("productos").select("*").eq("activo", true).order("nombre"),
        supabase.from("plantas").select("*").eq("activa", true).order("nombre"),
        supabase.from("prefijos_precinto").select("prefijo").eq("activo", true).order("prefijo"),
        supabase.from("destinatarios").select("*").eq("activo", true).order("nombre"),
      ]);
      if (dests.data) setDestinatarios(dests.data);
      if (prefs.data) setPrefijos(prefs.data.map((x) => x.prefijo));
      const iva = cfg.data?.find((c) => c.clave === "iva_options");
      const cal = cfg.data?.find((c) => c.clave === "calibracion_default");
      if (iva) setIvaOptions(iva.valor);
      const emp = cfg.data?.find((c) => c.clave === "empresas");
      if (emp?.valor) setEmpresas({ ...EMPRESAS_DEFAULT, ...emp.valor });
      // Solo se respetan posiciones guardadas de la misma versión de calibración.
      let calib = cal && cal.valor?.v === CALIBRACION_DEFAULT.v ? cal.valor : CALIBRACION_DEFAULT;
      try {
        const local = JSON.parse(localStorage.getItem("calibracion_local") || "null");
        if (local && local.v === CALIBRACION_DEFAULT.v) calib = local;
      } catch {}
      setCalibracion(calib);
      if (trans.data) setTransportistas(trans.data);
      if (chof.data) setChoferes(chof.data);
      if (prods.data) setProductos(prods.data);
      if (pls.data) {
        setPlantas(pls.data);
        if (esAdmin && !plantaId && pls.data[0]) setPlantaId(pls.data[0].id);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cargarLotes = async (pid) => {
    if (!pid) { setLotes([]); setLotesPlanta(""); return; }
    const { data } = await supabase
      .from("lotes")
      .select("id, lote, stock, danado, producto_id")
      .eq("planta_id", pid)
      .eq("activo", true)
      .gt("stock", 0)
      .order("lote");
    const { data: cal } = await supabase.from("calidad_lotes").select("producto_id, lote_key, estado, kg_unidad, calibre");
    const cm = {};
    const dm = {};
    (cal || []).forEach((c) => { cm[`${c.producto_id}||${c.lote_key}`] = c.estado; dm[`${c.producto_id}||${c.lote_key}`] = { kg: c.kg_unidad, calibre: c.calibre }; });
    setCalMap(cm);
    setDatosMap(dm);
    setLotes(data || []);
    setLotesPlanta(pid);
  };

  const pedidoSugerido = useRef(0); // descarta respuestas viejas si se cambió de planta mientras tanto
  const cargarSugerido = async (pv) => {
    const yo = ++pedidoSugerido.current;
    setSugerido("");
    setTal(null);
    const { data: ai } = await supabase.rpc("info_autoimpresion", { p_planta: esAdmin ? plantaId || null : null });
    if (yo !== pedidoSugerido.current) return;
    setAuto(ai || null);
    if (ai?.activo) return;
    if (!pv) return;
    const { data: sn } = await supabase.rpc("siguiente_numero", { p_planta: esAdmin ? plantaId || null : null });
    if (yo !== pedidoSugerido.current) return;
    if (sn?.control) {
      setTal(sn);
      setSugerido(sn.numero || "");
      return;
    }
    // El número es por empresa + punto de venta (dos empresas pueden tener el mismo PV)
    const { data } = await supabase.from("remitos").select("numero").eq("serie", `${planta?.empresa || "?"}|${pv}`).order("numero", { ascending: false }).limit(1);
    if (yo !== pedidoSugerido.current) return;
    const ult = data?.[0]?.numero;
    setSugerido(ult ? String(Number(ult) + 1).padStart(8, "0") : "00000001");
  };

  useEffect(() => {
    cargarLotes(plantaId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantaId]);

  // Se recalcula también al cambiar de planta: dos plantas pueden tener el mismo PV (ej. 0012 de Stine y 0012 de MS)
  useEffect(() => {
    cargarSugerido(puntoVenta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puntoVenta, planta?.id, planta?.empresa]);

  // Con el control de talonarios activo, el número se completa solo (se puede cambiar).
  useEffect(() => {
    if (tal?.numero && !emitido) setRemito((r) => (r.numero ? r : { ...r, numero: tal.numero }));
  }, [tal, emitido, remito.numero]);

  const productosDisponibles = useMemo(() => {
    const conStock = new Set(lotes.map((l) => l.producto_id));
    return productos.filter(
      (p) => (conStock.has(p.id) || (modalidad !== "traslado" && (p.grupo || "semilla") !== "semilla")) && (modalidad === "generico" || modalidad === "traslado" || p.categoria === modalidad || p.categoria === "otro")
        && (!p.granel || modalidad === "traslado") // granel (stock intermedio): solo se traslada
    );
  }, [productos, lotes, modalidad]);

  const cargarPallets = async (pid) => {
    if (!pid) return setPalletsPlanta(null);
    const { data } = await traerPallets(supabase, pid);
    setPalletsPlanta(agruparPallets(data));
  };
  useEffect(() => {
    if (modalidad === "traslado" && modoPallets) cargarPallets(plantaId || planta0?.id);
    else setPalletsPlanta(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalidad, modoPallets, plantaId, planta0?.id]);

  useEffect(() => {
    if (ocPendiente && lotesPlanta && lotesPlanta === plantaId) {
      setOcPendiente("");
      selectCliente(ocPendiente, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocPendiente, lotesPlanta, plantaId]);

  const datosDe = (l) => (l ? datosMap[calKey(l.producto_id, l.lote)] || {} : {});
  const calDe = (l) => calMap[calKey(l.producto_id, l.lote)] || "aprobado";
  const lotesDe = (productoId) => lotes.filter((l) => l.producto_id === productoId);
  const productoDe = (id) => productos.find((p) => p.id === id);
  const loteDe = (id) => lotes.find((l) => l.id === id);

  // ---------- ítems ----------
  // Modo genérico: tabla libre (Cantidad / Unidad / Descripción / Kgs), sin stock, lote ni precinto.
  const esGen = modalidad === "generico";
  // Precinto: prefijo (lista) + "desde" y "hasta". Si todavía no hay prefijos cargados se escribe a mano.
  const usaPrefijos = prefijos.length > 0;
  const numPrec = (v) => (/^\d+$/.test(String(v ?? "").trim()) ? Number(String(v).trim()) : null);
  const cantPrecintos = (it) => {
    const d = numPrec(it.precDesde);
    const h = String(it.precHasta ?? "").trim() === "" ? d : numPrec(it.precHasta);
    return d === null || h === null || h < d ? null : h - d + 1;
  };
  const pad4 = (v) => (String(v ?? "").trim() ? String(v).trim().padStart(4, "0") : ""); // 20 -> 0020, 120 -> 0120
  // Solo las semillas llevan precinto (y lote obligatorio); insumos y ensamblajes no.
  const esSemilla = (it) => { const p = productoDe(it.productoId); return !p || (p.grupo || "semilla") === "semilla"; };
  // El maíz en bolsas es semilla (lote obligatorio) pero no lleva precinto.
  // Despacho de planta: material y lote de un renglón que viene de una orden quedan fijos (solo puede bajar la cantidad).
  const fijoOrden = (it) => profile.rol === "operador" && !!it.ordenLineaId;
  const esMaiz = (it) => productoDe(it.productoId)?.categoria === "maiz";
  const esGranel = (it) => !it.libre && !!productoDe(it.productoId)?.granel; // bolsones del stock intermedio
  const llevaPrecinto = (it) => esSemilla(it) && !esMaiz(it);
  const precintoTxt = (it) => {
    if (!llevaPrecinto(it)) return "";
    if (!usaPrefijos) return up(it.precinto || "").trim();
    const d = pad4(it.precDesde);
    const h = pad4(it.precHasta);
    if (!it.precPref || !d) return "";
    return `${it.precPref} ${d}${h && h !== d ? ` AL ${h}` : ""}`;
  };
  // Renglón de la orden en consignación: la aclaración va en la descripción de ESE producto (no se puede borrar).
  const conConsig = (it, d) => (it.consig && d && !d.includes(LEYENDA_CONSIGNACION) ? `${d} – ${LEYENDA_CONSIGNACION}` : d);
  const descripcionDe = (it) => conConsig(it, descripcionBase(it));
  const descripcionBase = (it) => {
    if (it.libre || esGen) return up(it.descripcion);
    const p = productoDe(it.productoId);
    const l = loteDe(it.loteId);
    if (!p) return "";
    if (p.granel) return ["MAÍZ HÍBRIDO " + p.nombre, "GRANEL CALIBRADO", l ? `LOTE ${l.lote}` : "", it.extra].filter(Boolean).join(" · ").toUpperCase();
    const dl = datosDe(l);
    const kgLote = p.categoria === "maiz" && Number(dl.kg) ? `${fmtNum(dl.kg)} KG C/U` : "";
    return [nombreConPresentacion(p.nombre, p.presentacion), dl.calibre && !(l && up(l.lote).replace(/\s*-\s*/, "-").startsWith(`${up(dl.calibre)}-`)) ? `CALIBRE ${dl.calibre}` : "", l ? `LOTE ${l.lote}` : "", kgLote, precintoTxt(it) ? `PRECINTO ${precintoTxt(it)}` : "", (dl.calibre || (l && p.categoria === "maiz")) && /^CALIBRE\b/i.test(it.extra || "") ? "" : it.extra].filter(Boolean).join(" · ").toUpperCase();
  };
  const kgUnidadDe = (it) => (it.libre || esGen ? Number(it.kgUnidad) || null : it.bolsones?.length ? Math.round((it.bolsonesKg / it.bolsones.length) * 1000) / 1000 : Number(datosDe(loteDe(it.loteId)).kg) || Number(productoDe(it.productoId)?.kg_por_unidad) || null);

  // Maestro de destinatarios: el administrador puede guardarlo (o actualizarlo) desde el propio remito.
  const destGuardado = destinatarios.find((d) => up(d.nombre) === up(remito.destinatario).trim()) || null;
  const destPorGuardar =
    profile.rol === "admin" && modalidad !== "traslado" && !!remito.destinatario.trim() && !!remito.cuit.trim() &&
    (!destGuardado || (destGuardado.cuit || "") !== remito.cuit.trim() || (destGuardado.domicilio || "") !== remito.domicilio.trim() || (destGuardado.iva || "") !== remito.iva);

  const productosPallets = productos.filter((p) => p.por_pallets);
  const rangosCalc = rangos.map((r) => {
    const d = /^\d+$/.test(String(r.desde).trim()) ? Number(r.desde) : null;
    const h = String(r.hasta).trim() === "" ? d : /^\d+$/.test(String(r.hasta).trim()) ? Number(r.hasta) : null;
    const ok = d !== null && h !== null && d >= 1 && h >= d;
    const p = productoDe(r.productoId);
    const cant = ok ? h - d + 1 : 0;
    return { ...r, d, h, ok, cant, desc: p && ok ? `${nombreConPresentacion(p.nombre, p.presentacion)} · ${d === h ? "PALLET " + d : `PALLETS ${d} AL ${h}`}`.toUpperCase() : "" };
  });
  const itemsCalc = modalidad === "traslado" && modoPallets ? rangosCalc.map((r) => ({ id: r.id, productoId: r.productoId, desc: r.desc, kgu: null, cant: r.cant, kgTotal: 0, libre: false, loteId: "", precinto: "" })) : items.map((it) => {
    const cant = Number(it.cantidad) || 0;
    const kgu = kgUnidadDe(it);
    // Genérico: los kilos son los que se escribieron en la fila (si no, kilos por unidad × cantidad, p. ej. al leer un Excel).
    const kgTotal = esGen && String(it.kgs ?? "").trim() !== "" ? Number(String(it.kgs).replace(",", ".")) || 0 : kgu ? (esGen ? Math.round(cant * kgu * 100) / 100 : cant * kgu) : 0;
    return { ...it, desc: descripcionDe(it), kgu, cant, kgTotal, libre: it.libre || esGen };
  });
  // Genérico: total calculado de la fila (cantidad × kg unitario), redondeado a 2 decimales
  const kgsAuto = (it) => (it.kgu && it.cant ? String(Math.round(it.cant * it.kgu * 100) / 100) : "");
  const totalUnidades = itemsCalc.reduce((a, it) => a + it.cant, 0);
  const totalKgsAuto = itemsCalc.reduce((a, it) => a + it.kgTotal, 0);
  const todosConKg = modalidad === "traslado" && modoPallets ? false : esGen ? totalKgsAuto > 0 : itemsCalc.every((it) => it.cant === 0 || it.kgu);

  useEffect(() => {
    setRemito((r) => ({ ...r, totalKgs: totalKgsAuto && todosConKg ? String(Math.round(totalKgsAuto * 100) / 100) : "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(itemsCalc.map((i) => [i.cant, i.kgu, i.kgTotal]))]);

  const updItem = (id, patch) => setItems((arr) => arr.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  const selProducto = (id, productoId) => {
    const ls = lotesDe(productoId);
    const sem = (productoDe(productoId)?.grupo || "semilla") === "semilla";
    updItem(id, { productoId, loteId: (sem || modalidad === "traslado") && ls.length === 1 ? ls[0].id : "" });
  };

  // ---------- Excel ----------
  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParseError("");
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
        setOcData(parseOrdenDeCarga(rows));
        setClienteSel("");
      } catch (err) {
        setParseError(err.message || "No pude leer el archivo.");
        setOcData(null);
      }
    };
    reader.readAsArrayBuffer(file); // el archivo no se sube: se procesa solo en este navegador
  };

  // Grupos de la orden (cliente + depósito). El operador solo ve los que salen de su planta;
  // el administrador ve todos y, al elegir uno, se cambia a la planta del depósito.
  const grupos = useMemo(() => {
    const lista = (ocData?.clientes || []).map((c) => ({ ...c, plantaOc: matchPlanta(c.deposito, plantas, modalidad) }));
    if (esAdmin) return lista;
    return lista.filter((c) => !c.plantaOc || c.plantaOc.id === planta?.id);
  }, [ocData, plantas, esAdmin, planta?.id, modalidad]);
  const ocados = (ocData?.clientes.length || 0) - grupos.length;

  const selectCliente = (clave, yaEnPlanta = false) => {
    setClienteSel(clave);
    const c = grupos.find((x) => x.clave === clave);
    if (!c) return;
    // Si la carga sale de otra planta, primero se cambia de planta y recién cuando llegan sus lotes se arma el remito.
    if (!yaEnPlanta && esAdmin && c.plantaOc && c.plantaOc.id !== plantaId) {
      setOcPendiente(clave);
      setDestinoId("");
      setPlantaId(c.plantaOc.id);
      return;
    }
    aplicarGrupo(c, ocData?.ordenCarga);
  };

  // Arma el remito a partir de un grupo (cliente) de una orden: del Excel que se subió o de una orden guardada.
  const aplicarGrupo = (c, ordenNumero) => {
    const obs = [c.contacto ? `Contacto: ${c.contacto}` : "", c.telefono ? `Tel: ${c.telefono}` : ""].filter(Boolean).join(" — ");
    setRemito((r) => ({
      ...r,
      ordenCarga: ordenNumero || r.ordenCarga,
      destinatario: up(c.cliente),
      cuit: up(c.cuit),
      domicilio: up(c.domicilio),
      provincia: c.provincia || r.provincia,
      entregarEn: up(c.entregarEn),
      gps: c.gps || "",
      observaciones: up(obs),
    }));
    const nuevos = c.items.map((oc) => {
      const prod = (oc.productoId && productos.find((x) => x.id === oc.productoId)) || matchProducto(oc, productos, modalidad === "generico" ? null : modalidad);
      const hint = [oc.prio ? `PRIORIDAD ${oc.prio}` : "", oc.producto, oc.presentacion, oc.loteOc ? `lote OC: ${oc.loteOc}` : ""].filter(Boolean).join(" · ");
      if (!prod) {
        return {
          ...itemVacio(),
          libre: true,
          cantidad: String(oc.cantidad || ""),
          descripcion: up([nombreConPresentacion(oc.producto, oc.presentacion), oc.extra].filter(Boolean).join(" · ")),
          kgUnidad: oc.cantidad && oc.kilos ? String(Math.round((oc.kilos / oc.cantidad) * 1000) / 1000) : "",
          ordenLineaId: oc.lineaId || "",
          consig: !!oc.consig || esConsignacion(oc.ov),
          saldo: oc.lineaId ? oc.cantidad : null,
          hint: `Sin coincidencia en el catálogo: ${hint}${oc.lineaId ? ` · saldo de la orden: ${fmtNum(oc.cantidad)}` : ""}`,
        };
      }
      const ls = lotesDe(prod.id);
      const sinEsp = (t) => up(t).replace(/\s*-\s*/g, "-").trim(); // "R2C - X" y "R2C-X" son el mismo lote
      const porTexto = oc.loteOc ? ls.find((l) => sinEsp(l.lote) === sinEsp(oc.loteOc)) : null;
      return {
        ...itemVacio(),
        productoId: prod.id,
        loteId: porTexto ? porTexto.id : ls.length === 1 ? ls[0].id : "",
        cantidad: String(oc.cantidad || ""),
        extra: oc.extra || "",
        ordenLineaId: oc.lineaId || "",
        consig: !!oc.consig || esConsignacion(oc.ov),
        saldo: oc.lineaId ? oc.cantidad : null,
        hint: oc.lineaId ? `${hint} · saldo de la orden: ${fmtNum(oc.cantidad)}` : hint,
      };
    });
    setItems(nuevos.length ? nuevos : [itemVacio()]);
    setMostrarPreview(false);
  };

  // ---------- órdenes de carga guardadas (soja) ----------
  const [ocDb, setOcDb] = useState([]);
  const [ocDbSel, setOcDbSel] = useState("");
  const cargarOcDb = async (pid) => {
    if (!pid || (modalidad !== "soja" && modalidad !== "maiz" && modalidad !== "traslado")) return setOcDb([]);
    let q = supabase
      .from("v_ordenes_lineas_saldo")
      .select("*")
      .eq("planta_id", pid)
      .eq("orden_estado", "activa")
      .gt("saldo", 0);
    q = q.eq("orden_modalidad", modalidad); // soja, maíz o traslado: cada modalidad ve solo sus órdenes
    const { data } = await q.order("orden_numero").order("posicion", { nullsFirst: false }).order("prioridad", { nullsFirst: false }).order("cliente"); // posicion = orden del Excel (orden de carga del camión)
    setOcDb(data || []);
  };
  useEffect(() => {
    if (!emitido) cargarOcDb(plantaId); // al terminar un remito se recarga el saldo de las órdenes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emitido]);
  useEffect(() => {
    setOcDbSel("");
    setSalidaOrden(null);
    cargarOcDb(plantaId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantaId, modalidad]);

  const gruposDb = useMemo(() => {
    const m = new Map();
    for (const l of ocDb) {
      const k = `${l.orden_id}||${norm(l.cliente)}||${norm(l.domicilio)}||${norm(l.entregar_en)}`; // un remito por cliente Y por destino de entrega
      if (!m.has(k)) m.set(k, { clave: k, ordenId: l.orden_id, ordenNumero: l.orden_numero, cliente: l.cliente, cuit: l.cuit, contacto: l.contacto, telefono: l.telefono, domicilio: l.domicilio, provincia: l.provincia, entregarEn: l.entregar_en, gps: l.gps, items: [], total: 0 });
      const g = m.get(k);
      g.items.push({ consig: esConsignacion(l.ov), lineaId: l.id, productoId: l.producto_id, producto: l.producto_texto, presentacion: l.presentacion || "", loteOc: l.lote_texto, cantidad: Number(l.saldo), kilos: l.kilos && l.cantidad ? (Number(l.kilos) / Number(l.cantidad)) * Number(l.saldo) : null, extra: "" });
      g.total += Number(l.saldo);
    }
    return [...m.values()];
  }, [ocDb]);

  // Órdenes de traslado guardadas (una orden = un destino). Los renglones salen ordenados por prioridad (1 = más urgente).
  const gruposTr = useMemo(() => {
    if (modalidad !== "traslado") return [];
    const m = new Map();
    for (const l of ocDb) {
      if (!m.has(l.orden_id)) m.set(l.orden_id, { clave: l.orden_id, ordenNumero: l.orden_numero, destinoId: l.orden_planta_destino_id, cliente: "", items: [], total: 0 });
      const g = m.get(l.orden_id);
      g.items.push({ lineaId: l.id, productoId: l.producto_id, producto: l.producto_texto, presentacion: l.presentacion || "", loteOc: l.lote_texto, cantidad: Number(l.saldo), kilos: null, prio: l.prioridad });
      g.total += Number(l.saldo);
    }
    for (const g of m.values()) g.items.sort((a, b) => (a.prio ?? 9999) - (b.prio ?? 9999));
    return [...m.values()];
  }, [ocDb, modalidad]);

  const elegirOcTr = (clave) => {
    setOcDbSel(clave);
    const g = gruposTr.find((x) => x.clave === clave);
    if (!g) return;
    supabase.from("remitos").select("orden_salida").eq("orden_id", clave).not("orden_salida", "is", null).order("orden_salida", { ascending: false }).limit(1)
      .then(({ data }) => setSalidaOrden(((data && data[0] && data[0].orden_salida) || 0) + 1));
    aplicarGrupo({ ...g, cliente: empresaTraslado ? empresaTraslado.nombre : "", cuit: empresaTraslado ? String(empresaTraslado.cuit || "").replace(/\D/g, "") : "" }, g.ordenNumero);
    elegirDestino(g.destinoId);
    traerCamionOrden(clave);
  };

  const elegirOcDb = (clave) => {
    setOcDbSel(clave);
    const g = gruposDb.find((x) => x.clave === clave);
    if (!g) return;
    setClienteSel("");
    aplicarGrupo(g, g.ordenNumero);
    traerCamionOrden(g.ordenId);
  };

  // Camión asignado a la orden (transportista, chofer, patentes): se precarga en el remito.
  const ordenCamion = useRef(null); // { id, transportista_id, chofer_id, chasis, acoplado }
  const traerCamionOrden = async (ordenId) => {
    ordenCamion.current = ordenId ? { id: ordenId } : null;
    setRetiraCliente(false);
    if (!ordenId) return;
    const { data: o } = await supabase.from("ordenes_carga").select("id, transportista_id, chofer_id, chasis, acoplado, retira_cliente").eq("id", ordenId).maybeSingle();
    if (!o) return;
    ordenCamion.current = o;
    if (o.retira_cliente) {
      setRetiraCliente(true);
    }
    if (!o.transportista_id && !o.chofer_id && !o.chasis) return;
    const t = transportistas.find((x) => x.id === o.transportista_id);
    const c = choferes.find((x) => x.id === o.chofer_id);
    setRemito((r) => ({
      ...r,
      ...(t ? { transportistaId: t.id, transportista: up(t.nombre), transpCuit: fmtCuit(t.cuit), transpDomicilio: up(t.domicilio) } : {}),
      ...(c ? { choferId: c.id, chofer: up(c.nombre), choferDni: fmtCuit(c.dni) } : {}),
      chasis: o.chasis ? patente(o.chasis) : c ? patente(c.chasis) : r.chasis,
      acoplado: o.acoplado ? patente(o.acoplado) : c ? patente(c.acoplado) : r.acoplado,
    }));
  };

  // Pedido interno (remito Genérico): /generar?pi=<id> o elegido en el paso 1. Al emitir, el remito queda vinculado.
  const [pisRemitir, setPisRemitir] = useState([]);
  const [piSel, setPiSel] = useState("");
  const piDeLink = useRef(null);
  useEffect(() => {
    const pi = new URLSearchParams(window.location.search).get("pi");
    if (pi) piDeLink.current = pi;
    supabase.rpc("pedidos_internos_para_remito").then(({ data }) => setPisRemitir(data || []));
  }, []);
  const elegirPi = (id) => {
    setPiSel(id);
    const x = pisRemitir.find((y) => y.id === id);
    if (!x) return;
    if (esAdmin && x.carga_planta_id && x.carga_planta_id !== plantaId) setPlantaId(x.carga_planta_id);
    const d = x.descarga || {};
    const t = transportistas.find((y) => (x.transportista_id && y.id === x.transportista_id) || (y.nombre && x.transporte && up(y.nombre) === up(x.transporte)));
    const c = x.chofer_id ? choferes.find((y) => y.id === x.chofer_id) : null;
    setRemito((r) => ({
      ...r,
      destinatario: up(String(d.nombre || "").split("|")[0].trim()),
      domicilio: up([d.domicilio, d.localidad].filter(Boolean).join(" - ")),
      provincia: d.provincia ? up(d.provincia) : r.provincia,
      entregarEn: up([String(d.nombre || "").split("|")[0].trim(), d.localidad].filter(Boolean).join(" - ")),
      gps: d.gps || "",
      ordenCarga: x.numero,
      observaciones: [x.numero, x.comentarios].filter(Boolean).join(" · "),
      ...(t ? { transportistaId: t.id, transportista: up(t.nombre), transpCuit: fmtCuit(t.cuit), transpDomicilio: up(t.domicilio) } : {}),
      ...(c ? { choferId: c.id, chofer: up(c.nombre), choferDni: fmtCuit(c.dni) } : {}),
      chasis: x.chasis ? patente(x.chasis) : r.chasis,
      acoplado: x.acoplado ? patente(x.acoplado) : r.acoplado,
    }));
    const cant = Number(x.bolsas) || Number(x.pallets) || 1;
    setItems([{ ...itemVacio(), libre: true, cantidad: String(cant), unidad: x.bolsas ? "BOLSAS" : x.pallets ? "PALLETS" : "UNIDAD", descripcion: up(x.tipo_carga || ""), kgs: x.kg ? String(x.kg) : "" }]);
  };
  useEffect(() => {
    if (!piDeLink.current || !pisRemitir.length || !transportistas.length) return;
    const id = piDeLink.current;
    piDeLink.current = null;
    if (modalidadesPermitidas.includes("generico")) setModalidad("generico");
    if (pisRemitir.some((x) => x.id === id)) elegirPi(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pisRemitir, transportistas]);

  // Llegada desde Órdenes de carga → botón "Despachar": /generar?oc=<clave>&mod=soja|maiz&planta=<id>
  const ocDeLink = useRef(null);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const oc = sp.get("oc");
    if (!oc) return;
    ocDeLink.current = oc;
    const mod = sp.get("mod");
    if (mod && modalidadesPermitidas.includes(mod)) setModalidad(mod);
    const pl = sp.get("planta");
    if (pl && esAdmin) setPlantaId(pl);
    window.history.replaceState(null, "", window.location.pathname); // que un F5 no vuelva a precargar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ocDeLink.current || !gruposDb.some((g) => g.clave === ocDeLink.current)) return;
    if (!plantaId || lotesPlanta !== plantaId) return; // espera a tener el stock de la planta para elegir los lotes solo
    const clave = ocDeLink.current;
    ocDeLink.current = null;
    elegirOcDb(clave);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gruposDb, lotesPlanta, plantaId]);

  // ---------- transporte / chofer ----------
  const applyTransportista = (id) => {
    const t = transportistas.find((x) => x.id === id);
    setRemito((r) => ({
      ...r,
      transportistaId: t ? id : "",
      transportista: t ? up(t.nombre) : "",
      transpCuit: t ? fmtCuit(t.cuit) : "",
      transpDomicilio: t ? up(t.domicilio) : "",
    }));
  };
  const guardarNuevoTransp = async () => {
    setErrorTransp("");
    if (!nuevoTransp?.nombre?.trim()) return setErrorTransp("Completá el nombre o la razón social.");
    const cuit = (nuevoTransp.cuit || "").replace(/\D/g, "");
    if (cuit && cuit.length !== 11) return setErrorTransp("El CUIT tiene que tener 11 dígitos, sin guiones.");
    const { data, error } = await supabase
      .from("transportistas")
      .insert({ nombre: up(nuevoTransp.nombre).trim(), cuit: cuit || null, domicilio: up(nuevoTransp.domicilio).trim() || null })
      .select()
      .single();
    if (error) {
      if (error.code === "23505" && cuit) {
        const { data: ex } = await supabase.from("transportistas").select("*").eq("cuit", cuit).maybeSingle();
        if (ex) {
          setTransportistas((ts) => (ts.find((x) => x.id === ex.id) ? ts : [...ts, ex]));
          setNuevoTransp(null);
          setRemito((r) => ({ ...r, transportistaId: ex.id, transportista: up(ex.nombre), transpCuit: fmtCuit(ex.cuit), transpDomicilio: up(ex.domicilio) }));
          return;
        }
      }
      return setErrorTransp(friendlyError(error));
    }
    setTransportistas((ts) => [...ts, data].sort((a, b) => a.nombre.localeCompare(b.nombre)));
    setNuevoTransp(null);
    setRemito((r) => ({ ...r, transportistaId: data.id, transportista: up(data.nombre), transpCuit: fmtCuit(data.cuit), transpDomicilio: up(data.domicilio) }));
  };

  const applyChofer = (id) => {
    setNuevoChofer(null);
    setErrorChofer("");
    const c = choferes.find((x) => x.id === id);
    setRemito((r) => ({
      ...r,
      choferId: c ? id : "",
      chofer: c ? up(c.nombre) : "",
      choferDni: c ? fmtCuit(c.dni) : "",
      chasis: c ? patente(c.chasis) : "",
      acoplado: c ? patente(c.acoplado) : "",
    }));
  };
  const guardarNuevoChofer = async () => {
    setErrorChofer("");
    if (!nuevoChofer?.nombre?.trim()) return setErrorChofer("Completá el nombre.");
    const dni = (nuevoChofer.dni || "").replace(/\D/g, "");
    if (nuevoChofer.soloDni) {
      if (dni.length < 7 || dni.length > 8) return setErrorChofer("El DNI tiene que tener 7 u 8 dígitos, sin puntos.");
    } else if (dni.length !== 11) return setErrorChofer("El CUIL tiene que tener 11 dígitos numéricos. Si no lo tienen, marcá “Solo tengo el DNI”.");
    // Ya cargado (mismo número, o el DNI contenido en un CUIL): no se crea otro, se usa el existente y se avisa.
    const dniDe = (x) => { const d = String(x ?? "").replace(/\D/g, ""); return d.length === 11 ? d.slice(2, 10) : d.length >= 7 && d.length <= 8 ? d.padStart(8, "0") : null; };
    const yaEsta = choferes.find((c) => { const d = String(c.dni || "").replace(/\D/g, ""); return d === dni || (d.length !== dni.length && dniDe(d) && dniDe(d) === dniDe(dni)); });
    if (yaEsta) {
      setNuevoChofer(null);
      applyChofer(yaEsta.id);
      return setErrorChofer(`Esa persona ya está cargada (${fmtDocChofer(yaEsta.dni)}) a nombre de ${yaEsta.nombre}: la seleccioné de la lista. Si el nombre no es correcto, avisale al administrador.`);
    }
    const { data, error } = await supabase
      .from("choferes")
      .insert({ nombre: up(nuevoChofer.nombre), dni, chasis: up(nuevoChofer.chasis), acoplado: up(nuevoChofer.acoplado) })
      .select()
      .single();
    if (error) {
      if (error.code === "23505") {
        const { data: ex } = await supabase.from("choferes").select("*").eq("dni", dni).maybeSingle();
        if (ex) {
          setChoferes((cs) => (cs.find((x) => x.id === ex.id) ? cs : [...cs, ex]));
          setNuevoChofer(null);
          setRemito((r) => ({ ...r, choferId: ex.id, chofer: up(ex.nombre), choferDni: fmtCuit(ex.dni), chasis: up(ex.chasis), acoplado: up(ex.acoplado) }));
          return setErrorChofer("Ese CUIL ya estaba cargado: lo seleccioné de la lista.");
        }
      }
      return setErrorChofer(friendlyError(error));
    }
    setChoferes((cs) => [...cs, data]);
    applyChofer(data.id);
  };

  // ---------- modalidad / reinicio ----------
  const reiniciar = (m = modalidad) => {
    setModalidad(m);
    setOcData(null);
    setClienteSel("");
    setOcDbSel("");
    setPiSel("");
    setSalidaOrden(null);
    setFileName("");
    setParseError("");
    setRemito(remitoVacio());
    setDestinoId("");
    setItems([itemVacio()]);
    setMostrarPreview(false);
    setEmitido(null);
    setItemsHoja(null);
    setCotAuto(null);
    setTranspAtajo("");
    setError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const esTraslado = modalidad === "traslado";
  const plantasDestino = plantas.filter((p) => p.id !== plantaId);
  // Traslado entre depósitos propios: el destinatario es siempre la empresa de la planta de origen.
  const empresaTraslado = esTraslado && planta?.empresa ? empresas[planta.empresa] : null;
  const sinEmpresa = esTraslado && !!planta && !empresaTraslado;
  // Destino interno (pedido interno o "STINE SEED ARGENTINA SRL (…)" / MS Technologies): el CUIT es el de la empresa que emite
  const empresaPlanta = planta?.empresa ? empresas[planta.empresa] : null;
  const destInterno = !esTraslado && (!!piSel || /^(STINE SEED ARGENTINA|MS TECHNOLOGIES)/i.test(String(remito.destinatario || "").trim()));
  const empresaDest = /^STINE SEED ARGENTINA/i.test(String(remito.destinatario || "").trim()) ? empresas.stine
    : /^MS TECHNOLOGIES/i.test(String(remito.destinatario || "").trim()) ? empresas.ms : empresaPlanta;
  const cuitEmpresa = String(empresaDest?.cuit || "").replace(/\D/g, "");
  useEffect(() => {
    if (emitido || !destInterno || cuitEmpresa.length !== 11) return;
    if (String(remito.cuit || "").replace(/\D/g, "")) return;
    setRemito((r) => ({ ...r, cuit: cuitEmpresa }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destInterno, cuitEmpresa, remito.cuit, emitido]);
  useEffect(() => {
    if (!esTraslado) return;
    setRemito((r) => ({
      ...r,
      destinatario: empresaTraslado ? up(empresaTraslado.nombre) : "",
      cuit: empresaTraslado ? String(empresaTraslado.cuit || "").replace(/\D/g, "") : "",
      iva: empresaTraslado?.iva || r.iva,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esTraslado, empresaTraslado?.nombre, empresaTraslado?.cuit, empresaTraslado?.iva]);
  const elegirDestino = (id) => {
    setDestinoId(id);
    const d = plantas.find((p) => p.id === id);
    setRemito((r) => ({
      ...r,
      provincia: d?.provincia ? up(d.provincia) : "",
      domicilio: d?.domicilio ? up(d.domicilio) : r.domicilio,
      // ENTREGAR EN: el nombre de la planta de destino (se puede completar a mano).
      entregarEn: d?.nombre ? up(d.nombre) : "",
      gps: d?.gps || "",
    }));
  };

  // Retira el cliente: el transporte se completa solo con el chofer o con el cliente (y se mantiene al día si cambian)
  useEffect(() => {
    if (!retiraCliente) { if (transpAtajo) setTranspAtajo(""); return; }
    if (!transpAtajo) return;
    setRemito((r) => {
      const dig = (v) => String(v || "").replace(/\D/g, "");
      const n = transpAtajo === "chofer"
        ? { transportista: up(r.chofer || ""), transpCuit: dig(r.choferDni).length === 11 ? fmtCuit(dig(r.choferDni)) : "", transpDomicilio: "" }
        : { transportista: up(r.destinatario || ""), transpCuit: r.cuit ? fmtCuit(dig(r.cuit)) : "", transpDomicilio: up(r.domicilio || "") };
      if (!r.transportistaId && r.transportista === n.transportista && r.transpCuit === n.transpCuit && r.transpDomicilio === n.transpDomicilio) return r;
      return { ...r, transportistaId: "", ...n };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retiraCliente, transpAtajo, remito.chofer, remito.choferDni, remito.destinatario, remito.cuit, remito.domicilio]);

  // ---------- emitir ----------
  const obsFinal = retiraCliente && !/RETIRA CLIENTE/.test(remito.observaciones || "") ? ["RETIRA CLIENTE", remito.observaciones].filter(Boolean).join(" · ") : remito.observaciones;
  const renglonesHoja = () => itemsCalc.filter((i) => i.cant > 0).map((i) => ({ cantidad: i.cant, unidad: up(i.unidad), descripcion: i.desc, kgTotal: i.kgTotal > 0 ? i.kgTotal : null, kgUnidad: i.kgu || null }));
  const datosHoja = {
    fecha: remito.fecha,
    destinatario: remito.destinatario,
    cuit: remito.cuit,
    domicilio: remito.domicilio,
    iva: remito.iva,
    entregarEn: remito.entregarEn,
    gps: remito.gps,
    transportista: remito.transportista,
    transpCuit: remito.transpCuit,
    transpDomicilio: remito.transpDomicilio,
    chasis: remito.chasis,
    acoplado: remito.acoplado,
    chofer: remito.chofer,
    choferDni: remito.choferDni,
    items: emitido && itemsHoja ? itemsHoja : renglonesHoja(),
    totalUnidades,
    totalKgs: remito.totalKgs,
    observaciones: observacionesImpresas({ cot: remito.cot, observaciones: obsFinal }),
    ordenCarga: ordenCargaImpresa(remito.ordenCarga, esTraslado ? salidaOrden : null),
  };

  const validar = () => {
    if (!planta) return "No hay una planta asignada. Elegí una planta (o pedile al administrador que te asigne una).";
    if (modoAuto && !auto.leyenda_ok) return "Falta cargar la leyenda del CAI en el talonario de autoimpresión (Talonarios → Autoimpresión). Pedíselo al administrador.";
    if (!modoAuto && (!num8(remito.numero) || /^0+$/.test(num8(remito.numero)))) return "Falta el número de remito (el que viene impreso en la hoja).";
    if (esTraslado && sinEmpresa) return "Tu planta no tiene empresa asignada (MS Technologies o Stine Seed). Pedile al administrador que la complete en Administración → Plantas.";
    if (esTraslado && !destinoId) return "Elegí la planta de destino del traslado.";
    if (!remito.destinatario.trim()) return "Falta el destinatario.";
    if (!cuitValido(remito.cuit))
      return String(remito.cuit || "").replace(/\D/g, "")
        ? "El CUIT/CUIL del destinatario no es válido: tienen que ser 11 dígitos y el último (verificador) tiene que coincidir. Revisalo."
        : `Falta el CUIT/CUIL del destinatario (11 dígitos).${destInterno && cuitEmpresa.length !== 11 ? " Es un destino interno, pero tu planta no tiene empresa asignada: pedile al administrador que la complete en Administración → Plantas." : ""}`;
    if (retiraCliente && transpAtajo === "chofer" && String(remito.choferDni || "").replace(/\D/g, "").length !== 11)
      return "Retira el cliente: el transporte es el chofer, pero el chofer tiene solo DNI. Para el COT hace falta el CUIL (11 dígitos): cargalo en el chofer, o marcá que el transporte es el cliente.";
    if (retiraCliente && (!String(remito.transportista || "").trim() || String(remito.transpCuit || "").replace(/\D/g, "").length !== 11 || !String(remito.chofer || "").trim() || !String(remito.choferDni || "").replace(/\D/g, "") || !String(remito.chasis || "").trim()))
      return "Retira el cliente: cargá el transporte con el que viene (nombre y CUIT), el chofer (nombre y CUIL/DNI) y la patente del chasis.";
    if (!remito.provincia) return esTraslado ? "La planta de destino no tiene provincia cargada. Pedile al administrador que la complete en Administración → Plantas." : "Elegí la provincia de destino.";
    if (esTraslado && modoPallets) {
      const llenos = rangosCalc.filter((r) => r.productoId || String(r.desde).trim() || String(r.hasta).trim());
      if (!llenos.length) return "Cargá al menos un rango de pallets.";
      if (llenos.length > maxRen) return `El remito ${modoAuto ? "autoimpreso" : "preimpreso"} admite hasta ${maxRen} renglones. Dividilo en dos remitos.`;
      for (const [i, r] of llenos.entries()) {
        if (!r.productoId) return `Renglón ${i + 1}: elegí el tratamiento.`;
        if (!r.ok) return `Renglón ${i + 1}: completá "desde" y "hasta" con números (desde 1 en adelante; "hasta" no puede ser menor que "desde").`;
        for (const o of llenos.slice(0, i)) if (o.productoId === r.productoId && r.d <= o.h && r.h >= o.d) return `Renglón ${i + 1}: el rango se superpone con otro renglón del mismo tratamiento.`;
        const g = palletsPlanta?.[r.productoId];
        const libres = new Set(g?.libres || []);
        const faltan = [];
        for (let n = r.d; n <= r.h && faltan.length < 8; n++) if (!libres.has(n)) faltan.push(n);
        if (faltan.length) return `Renglón ${i + 1}: los pallets ${faltan.join(", ")}${r.h - r.d + 1 > 8 ? " (y quizás más)" : ""} no están disponibles en tu planta (no existen, están en otra planta o en tránsito).`;
      }
      return "";
    }
    if (esGen) {
      const sinCant = itemsCalc.findIndex((i) => i.cant <= 0 && (String(i.descripcion).trim() || String(i.kgs).trim() || String(i.unidad).trim()));
      if (sinCant >= 0) return `Fila ${sinCant + 1}: falta la cantidad.`;
      const sinKg = itemsCalc.findIndex((i) => i.cant > 0 && i.cotCat && !(i.kgTotal > 0));
      if (sinKg >= 0) return `Fila ${sinKg + 1}: va al COT (${i18Cat(itemsCalc[sinKg].cotCat)}): cargá los kilos.`;
      if (itemsCalc.some((i) => i.cant > 0 && i.cotCat) && !(numImporte(remito.cotImporte) > 0))
        return "Hay filas que van al COT: completá el importe para el COT (sin IVA).";
    }
    const validos = itemsCalc.filter((i) => i.cant > 0);
    if (!validos.length) return "Cargá al menos un ítem con cantidad.";
    if (validos.length > maxRen) return `El remito ${modoAuto ? "autoimpreso" : "preimpreso"} admite hasta ${maxRen} ítems. Dividilo en dos remitos.`;
    for (const [i, it] of validos.entries()) {
      if (!it.desc) return `Ítem ${i + 1}: falta el producto o la descripción.`;
      if (esTraslado && it.libre) return `Ítem ${i + 1}: en un traslado todo tiene que salir de un lote con stock.`;
      if (!it.libre) {
        if (profile.rol === "operador" && esTraslado && !modoPallets && !it.ordenLineaId)
          return `Ítem ${i + 1}: los traslados entre plantas solo se hacen desde una orden de traslado. Elegí la orden en "Orden de traslado guardada"; si no está, pedísela a Logística.`;
        if (profile.rol === "operador" && !esTraslado && !esGen && esSemilla(it) && !it.ordenLineaId)
          return `Ítem ${i + 1}: la semilla solo se despacha desde una orden de carga. Elegí la orden en "Orden de carga guardada"; si no está cargada, pedísela a Logística.`;
        if (!it.loteId && (esTraslado || esSemilla(it))) return `Ítem ${i + 1}: elegí el lote.`;
        if (esGranel(it) && !esTraslado) return `Ítem ${i + 1}: los bolsones del stock intermedio solo se mueven con un traslado.`;
        if (esGranel(it) && (it.bolsones?.length || 0) !== it.cant) return `Ítem ${i + 1}: tildá los bolsones que viajan (la cantidad sale de los bolsones elegidos).`;
        const lq = it.loteId ? loteDe(it.loteId) : null;
        if (lq && !esTraslado && calDe(lq) !== "aprobado") return `Ítem ${i + 1}: el lote ${lq.lote} está NO DISPONIBLE (estado de calidad: ${calidadInfo(calDe(lq)).t}). Elegí otro lote.`;
        if (llevaPrecinto(it) && !precintoTxt(it)) return `Ítem ${i + 1}: falta el precinto (es obligatorio).`;
        if (esMaiz(it) && it.loteId && !it.kgu) return `Ítem ${i + 1}: el lote ${loteDe(it.loteId)?.lote || ""} no tiene cargado el peso por bolsa. Cargalo en Stock (botón Calidad del lote).`;
        if (llevaPrecinto(it) && usaPrefijos) {
          if (!it.precPref) return `Ítem ${i + 1}: elegí el prefijo del precinto.`;
          const cp = cantPrecintos(it);
          if (cp === null) return `Ítem ${i + 1}: los números de precinto "desde" y "hasta" tienen que ser números, y "hasta" no puede ser menor que "desde".`;
          if (cp !== it.cant) return `Ítem ${i + 1}: los precintos cargados son ${fmtNum(cp)} y las unidades a despachar son ${fmtNum(it.cant)}. Tienen que coincidir (si los precintos no son seguidos, cargá otro renglón del mismo lote).`;
        }
        const l = loteDe(it.loteId);
        if (l && it.cant > Number(l.stock)) return `Ítem ${i + 1}: el lote ${l.lote} tiene ${fmtNum(l.stock)} disponibles y pedís ${fmtNum(it.cant)}.`;
      }
      if (it.ordenLineaId && !esAdmin) {
        const total = itemsCalc.filter((x) => x.ordenLineaId === it.ordenLineaId).reduce((a, x) => a + x.cant, 0);
        if (total > Number(it.saldo)) return `Ítem ${i + 1}: la orden de carga tiene un saldo de ${fmtNum(it.saldo)} y estás remitiendo ${fmtNum(total)}. No se puede remitir más de lo que dice la orden.`;
      }
    }
    return "";
  };

  const emitir = async (modoPedido = "papel") => {
    const modo = modoAuto ? "pdf" : modoPedido; // con autoimpresión el remito sale siempre en PDF
    setError("");
    const msg = validar();
    if (msg) {
      setAbiertos(TODOS); // para que se vea qué falta
      return setError(msg);
    }
    const libres = itemsCalc.filter((i) => i.cant > 0 && i.libre).length;
    if (libres && modalidad !== "generico" && !(await confirmar(`Hay ${libres} ítem(s) sin lote del stock: no descuentan stock. ¿Registrar de todas formas?`))) return;
    // COT: misma regla que la pantalla COT (soja o maíz, origen o destino en provincia de Buenos Aires, sin CABA; o la orden lo requiere)
    const llevaGrano = itemsCalc.some((i) => i.cant > 0 && ["soja", "maiz"].includes(esGen ? i.cotCat : productoDe(i.productoId)?.categoria));
    const provBA = esBuenosAires(remito.provincia) || esBuenosAires(planta?.provincia);
    let pedirCot = llevaGrano && provBA && !String(remito.cot || "").trim(); // se pide a ARBA solo, después de registrar
    // COT por orden (migration_109): si la orden toca Buenos Aires o el viaje pasa por Buenos Aires, todos sus remitos llevan COT
    const ocCot = ordenCamion.current?.id;
    if (llevaGrano && !pedirCot && ocCot && !String(remito.cot || "").trim()) {
      const { data: info } = await supabase.rpc("orden_cot_info", { p_orden: ocCot });
      if (info?.rige) {
        if (info.requiere) pedirCot = true;
        else if (info.transita === null) {
          const pasa = await confirmar("¿El camión pasa por la provincia de Buenos Aires en este viaje?\n\nSi pasa, la ley pide COT para toda la mercadería del camión: se pide para este remito y para todos los de la orden.", { aceptar: "Sí, pasa por Buenos Aires", cancelar: "No pasa", cierreNulo: true });
          if (pasa === null) return setError("Para registrar el remito, respondé si el camión pasa por la provincia de Buenos Aires.");
          const { error: eT } = await supabase.rpc("fijar_cot_transita", { p_orden: ocCot, p_valor: !!pasa });
          if (eT && pasa) return setError(friendlyError(eT));
          if (pasa) pedirCot = true;
        }
      }
    }
    if (esAdmin) {
      const porLinea = {};
      itemsCalc.filter((i) => i.ordenLineaId && i.cant > 0).forEach((i) => {
        porLinea[i.ordenLineaId] = { cant: (porLinea[i.ordenLineaId]?.cant || 0) + i.cant, saldo: Number(i.saldo) };
      });
      const pasa = Object.values(porLinea).filter((x) => x.cant > x.saldo).length;
      if (pasa && !(await confirmar(`Estás remitiendo más de lo que dice la orden de carga en ${pasa} renglón(es). ¿Registrar de todas formas?`))) return;
    }
    if (modo === "pdf" && !modoAuto) {
      // Se verifica ANTES de registrar, para no gastar un número si después no se puede armar el PDF.
      const pl = planta || planta0;
      if (!EMPRESA_FISCAL[pl?.empresa]) return setError("La planta no tiene empresa asignada (MS Technologies o Stine Seed): completá el campo Empresa en Administración → Plantas.");
      if (!pl?.domicilio_fiscal && !EMPRESA_FISCAL[pl.empresa].domicilioFiscal) return setError(`Falta la dirección fiscal de la planta ${pl?.nombre}: cargala en Administración → Plantas.`);
      const { data: tals } = await supabase.from("talonarios").select("id, imprenta_nombre").eq("planta_id", pl.id).eq("estado", "activo");
      if (!(tals || []).length) return setError("La planta no tiene un talonario activo: el PDF necesita el CAI del talonario (activá el control y cargá el talonario).");
      if ((tals || []).every((t) => !t.imprenta_nombre)) return setError("Faltan los datos de la imprenta en el talonario: completalos en Talonarios → Editar.");
    }
    setSaving(true);
    const payload = {
      punto_venta: modoAuto ? auto.punto_venta : puntoVenta,
      numero: modoAuto ? "" : num8(remito.numero),
      fecha: remito.fecha,
      modalidad,
      planta_id: esAdmin ? plantaId : undefined,
      planta_destino_id: esTraslado ? destinoId : undefined,
      cliente_nombre: remito.destinatario,
      cliente_cuit: remito.cuit,
      cliente_domicilio: remito.domicilio,
      cliente_iva: remito.iva,
      entregar_en: remito.entregarEn,
      transportista_id: remito.transportistaId || null,
      transportista_nombre: remito.transportista,
      transportista_cuit: remito.transpCuit,
      transportista_domicilio: remito.transpDomicilio,
      chofer_id: remito.choferId || null,
      chofer_nombre: remito.chofer,
      chofer_cuil: remito.choferDni,
      chasis: remito.chasis,
      acoplado: remito.acoplado,
      total_kgs: remito.totalKgs || null,
      observaciones: obsFinal,
      cliente_provincia: remito.provincia,
      cot: remito.cot,
      cot_importe: esGen && itemsCalc.some((i) => i.cant > 0 && i.cotCat) ? numImporte(remito.cotImporte) || null : undefined,
      orden_carga: remito.ordenCarga,
    };
    const lista = itemsCalc
      .filter((i) => i.cant > 0)
      .map((i) => ({
        producto_id: i.libre ? null : i.productoId,
        lote_id: i.libre ? null : i.loteId,
        precinto: i.libre ? null : precintoTxt(i),
        descripcion: i.desc,
        cantidad: i.cant,
        kg_unidad: i.kgu, // genérico: el "Kg unitario" que se cargó (si se dejó vacío, va solo el total)
        unidad: esGen ? up(i.unidad) || null : undefined,
        kg_total: esGen && i.kgTotal > 0 ? i.kgTotal : undefined,
        orden_linea_id: i.ordenLineaId || undefined,
        cot_categoria: esGen ? i.cotCat || null : undefined,
      }));
    // Con renglones de una orden de carga guardada se usa la función que controla el saldo y deja el vínculo.
    const deOrden = lista.some((x) => x.orden_linea_id);
    const llamada = esTraslado && modoPallets
      ? supabase.rpc("emitir_traslado_pallets", {
          p_remito: payload,
          p_pallets: rangosCalc.filter((r) => r.ok && r.productoId).map((r) => ({ producto_id: r.productoId, desde: r.d, hasta: r.h })),
        })
      : supabase.rpc(esTraslado ? (deOrden ? "emitir_traslado_oc" : "emitir_traslado") : deOrden ? "emitir_remito_oc" : esGen ? "emitir_remito_generico" : "emitir_remito", { p_remito: payload, p_items: lista });
    const { data, error: err } = await llamada;
    setSaving(false);
    if (err) return setError(friendlyError(err));
    if (patentesCambiadas) {
      const { error: errP } = await supabase.rpc("actualizar_patentes_chofer", { p_chofer: remito.choferId, p_chasis: remito.chasis || null, p_acoplado: remito.acoplado || null });
      if (errP) setError("El remito quedó registrado, pero no se pudieron actualizar las patentes del chofer. Corregilas desde Choferes.");
      else setChoferes((cs) => cs.map((c) => (c.id === remito.choferId ? { ...c, chasis: remito.chasis || null, acoplado: remito.acoplado || null } : c)));
    }
    // El camión con que se remitió queda como el camión de la orden (para el remanente).
    const oc = ordenCamion.current;
    if (deOrden && oc?.id && (remito.transportistaId || remito.choferId || remito.chasis)) {
      const cambio = (oc.transportista_id || "") !== (remito.transportistaId || "") || (oc.chofer_id || "") !== (remito.choferId || "") || patente(oc.chasis || "") !== (remito.chasis || "") || patente(oc.acoplado || "") !== (remito.acoplado || "");
      if (cambio) {
        const { error: errT } = await supabase.rpc("fijar_transporte_orden", { p_orden: oc.id, p_transportista: remito.transportistaId || null, p_chofer: remito.choferId || null, p_chasis: remito.chasis || null, p_acoplado: remito.acoplado || null });
        if (!errT) ordenCamion.current = { ...oc, transportista_id: remito.transportistaId || null, chofer_id: remito.choferId || null, chasis: remito.chasis || null, acoplado: remito.acoplado || null };
      }
    }
    if (destPorGuardar && guardarDest) {
      const { data: did } = await supabase.rpc("guardar_destinatario", { p_nombre: remito.destinatario, p_cuit: remito.cuit, p_domicilio: remito.domicilio, p_iva: remito.iva });
      if (did) supabase.from("destinatarios").select("*").eq("activo", true).order("nombre").then((r) => r.data && setDestinatarios(r.data));
    }
    if (esTraslado && deOrden) {
      const { data: rs } = await supabase.from("remitos").select("orden_salida").eq("id", data).maybeSingle();
      if (rs?.orden_salida) setSalidaOrden(rs.orden_salida);
    }
    let pvEmitido = puntoVenta;
    let numEmitido = num8(remito.numero);
    if (modoAuto) {
      const { data: rr } = await supabase.from("remitos").select("punto_venta, numero").eq("id", data).maybeSingle();
      pvEmitido = rr?.punto_venta || auto.punto_venta;
      numEmitido = rr?.numero || "";
    }
    // Stock intermedio: los bolsones elegidos quedan en tránsito con este traslado
    const idsBolsones = esTraslado ? items.flatMap((it) => (esGranel(it) ? it.bolsones || [] : [])) : [];
    if (idsBolsones.length && data) {
      const { error: eB } = await supabase.rpc("intermedio_en_transito", { p_remito: data, p_ids: idsBolsones });
      if (eB) setError(`El remito quedó registrado, pero no se pudieron marcar los bolsones en tránsito: ${friendlyError(eB)}. Avisale a Logística.`);
    }
    if (esGen && piSel && data) {
      const { error: eV } = await supabase.rpc("vincular_remito_interno", { p_interno: piSel, p_remito: data });
      if (eV) setError(`El remito quedó registrado, pero no se pudo vincular al pedido: ${friendlyError(eV)}`);
      else supabase.rpc("pedidos_internos_para_remito").then(({ data: d2 }) => setPisRemitir(d2 || []));
    }
    setItemsHoja(renglonesHoja());
    setEmitido({ id: data, pv: pvEmitido, numero: numEmitido, pdf: modo === "pdf", bolsones: idsBolsones.length });
    if (idsBolsones.length && data) descargarDetalleBolsones(supabase, data).catch(() => {});
    // COT automático: se espera la respuesta de ARBA para que el COT salga impreso
    let cotObtenido = "";
    if (pedirCot && data) {
      setCotAuto({ estado: "pidiendo" });
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const rr = await fetch("/api/cot-arba", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${session?.access_token || ""}` }, body: JSON.stringify({ remito_id: data, automatico: true }) });
        const j = await rr.json().catch(() => ({ error: "Respuesta inválida del servidor." }));
        if (j.ok && j.cot) {
          cotObtenido = j.cot;
          setRemito((r) => ({ ...r, cot: j.cot }));
          setCotAuto({ estado: "ok", cot: j.cot });
        } else {
          const det = j.faltan?.length ? j.faltan.join(" ") : j.errores?.length ? j.errores.map((x) => x.descripcion).join(" · ") : j.error || j.mensaje || "";
          setCotAuto({ estado: "error", msg: det });
        }
      } catch (e) {
        setCotAuto({ estado: "error", msg: e.message });
      }
    } else setCotAuto(null);
    cargarLotes(plantaId);
    if (modoPallets) cargarPallets(plantaId || planta0?.id);
    cargarSugerido(puntoVenta);
    cargarOcDb(plantaId);
    if (modo === "pdf") {
      const { error: eD } = modoAuto ? { error: null } : await supabase.rpc("marcar_remito_digital", { p_remito_id: data });
      if (eD) return setError(`El remito quedó registrado, pero no se pudo marcar como digital: ${friendlyError(eD)}`);
      await bajarPdf(data);
      return;
    }
    setMostrarPreview(true);
    setTimeout(() => window.print(), cotObtenido ? 400 : 200);
  };

  const bajarPdf = async (id) => {
    setError("");
    try {
      const { data: r, error: e1 } = await supabase.from("remitos").select("*, destino:plantas!planta_destino_id(gps), remito_items(*, linea:ordenes_carga_lineas(gps))").eq("id", id).single();
      if (e1) throw e1;
      await descargarPdfDeRemito(supabase, r, { gps: gpsDeRemito(r) || normalizarGps(remito.gps) });
    } catch (e) {
      setError(`El remito quedó registrado, pero no se pudo armar el PDF: ${e.message || friendlyError(e)}. Descargalo desde Historial cuando lo corrijas.`);
    }
  };

  const guardarCalibracion = (c) => {
    setCalibracion(c);
    try {
      localStorage.setItem("calibracion_local", JSON.stringify(c));
    } catch {}
  };

  const bloqueado = !!emitido;

  const abrirPreview = () => {
    setError("");
    setMostrarPreview(true);
    setTimeout(() => previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <NavBar profile={profile}>
      <div className="print-reset max-w-4xl mx-auto px-3 py-4 sm:px-6 sm:py-8 space-y-5">
        <header className="no-print mb-2">
          <h1 className="text-[22px] font-semibold text-stone-900">Nuevo remito</h1>
          <p className="text-stone-500 text-[13.5px]">Completá los datos de arriba hacia abajo. Al final podés ver cómo queda en el formulario antes de imprimir.</p>
        </header>

        {emitido && (
          <div className="no-print panel border-emerald-200 bg-emerald-50 p-5 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="font-semibold text-emerald-800">Remito {emitido.pv}-{emitido.numero} registrado</div>
              <div className="text-[13px] text-emerald-700">{esTraslado ? "La mercadería quedó en tránsito hasta que la planta de destino confirme la recepción. " : "El stock ya fue descontado. "}Si no salió la impresión, podés reimprimir.</div>
              {cotAuto?.estado === "pidiendo" && <div className="mt-1 text-[13px] text-sky-800">Pidiendo el COT a ARBA…</div>}
              {cotAuto?.estado === "ok" && <div className="mt-1 text-[13px] text-emerald-800 font-medium">COT {cotAuto.cot} otorgado por ARBA y cargado en el remito.</div>}
              {cotAuto?.estado === "error" && (
                <div className="mt-2 text-[13px] text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  <b>No se pudo obtener el COT de ARBA.</b> {cotAuto.msg} El remito quedó como <b>COT pendiente</b>: corregí lo que falte y pedilo de nuevo desde la pantalla <a href="/cot" className="underline">COT</a> (Archivo ARBA → Pedir COT a ARBA){emitido.pdf ? "" : ", y después reimprimí"}.
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {emitido.pdf ? (
                <button onClick={() => bajarPdf(emitido.id)} className="btn-secundario">Descargar PDF de nuevo</button>
              ) : (
                <button onClick={() => window.print()} className="btn-secundario">Imprimir de nuevo</button>
              )}
              {emitido.bolsones > 0 && <button onClick={() => descargarDetalleBolsones(supabase, emitido.id).catch((x) => setError(x.message))} className="btn-secundario">Detalle de bolsones (PDF)</button>}
              <button onClick={() => reiniciar()} className="btn-primario">Nuevo remito</button>
            </div>
          </div>
        )}

        <div className="no-print flex justify-end gap-4 text-[12.5px] -mb-2">
          <button type="button" onClick={() => setAbiertos(TODOS)} className="text-emerald-700 hover:underline">Desplegar todo</button>
          <button type="button" onClick={() => setAbiertos([])} className="text-stone-500 hover:underline">Contraer todo</button>
        </div>

        <fieldset disabled={bloqueado} className="no-print space-y-3 disabled:opacity-60 min-w-0">
          <Paso n="1" {...P("1")} resumen={`${MODALIDADES.find((m) => m.id === modalidad)?.label || ""}${planta?.nombre ? " · " + planta.nombre : ""}`} titulo="Origen" ayuda="Qué tipo de remito es y desde qué planta sale.">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <span className={lab}>Modalidad</span>
                <div className="flex gap-2">
                  {MODALIDADES.filter((m) => modalidadesVisibles.includes(m.id)).map((m) => (
                    <button
                      key={m.id}
                      onClick={() => reiniciar(m.id)}
                      className={`flex-1 px-3 py-2 rounded-md text-[13.5px] font-medium border transition ${
                        modalidad === m.id ? "bg-emerald-700 text-white border-emerald-700" : "bg-white text-stone-600 border-stone-300 hover:border-emerald-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={lab}>Planta</span>
                {esAdmin ? (
                  <select value={plantaId} onChange={(e) => { setPlantaId(e.target.value); setDestinoId(""); setItems([itemVacio()]); }} className={inp}>
                    {plantas.filter((p) => plantaPasa(leerRubro(), p) || p.id === plantaId).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre} ({pvTexto(p, pvAuto)})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input value={profile.planta ? `${profile.planta.nombre} (${pvTexto(profile.planta, pvAuto)})` : "Sin planta asignada"} readOnly className={inp} />
                )}
                {!planta && <div className="text-[12px] text-red-600 mt-1">Pedile al administrador que te asigne una planta.</div>}
              </div>
            </div>

            {esTraslado && (
              <div className="mt-5 pt-5 border-t border-stone-200 grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <span className={lab}>Orden de traslado guardada ({planta?.nombre || "tu planta"})</span>
                  {profile.rol === "operador" && !ocDbSel && !modoPallets && (
                    <div className="mb-2 rounded border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2">
                      Los traslados entre plantas solo se hacen desde una orden de traslado: elegila acá abajo. Si no aparece, pedile a Logística que la cree.
                    </div>
                  )}
                  <select value={ocDbSel} onChange={(e) => (e.target.value ? elegirOcTr(e.target.value) : (setOcDbSel(""), setSalidaOrden(null), setDestinoId(""), setItems([itemVacio()]), setRemito((r) => ({ ...r, ordenCarga: "" }))))} disabled={!!emitido} className={inp}>
                    <option value="">{gruposTr.length ? "Sin orden (traslado libre) o elegir una…" : "No hay órdenes de traslado con saldo pendiente en esta planta"}</option>
                    {gruposTr.map((g) => (
                      <option key={g.clave} value={g.clave}>
                        {g.ordenNumero} → {plantas.find((p) => p.id === g.destinoId)?.nombre || "?"} · {g.items.length} lote(s) · saldo {fmtNum(g.total)}
                      </option>
                    ))}
                  </select>
                  {ocDbSel && <div className="text-[12px] text-stone-500 mt-1">Los renglones vienen ordenados por prioridad (1 = más urgente). El destino lo fija la orden.</div>}
                </div>
                <div>
                  <span className={lab}>Planta de destino</span>
                  <select value={destinoId} onChange={(e) => elegirDestino(e.target.value)} disabled={!!ocDbSel} className={inp}>
                    <option value="">Elegir planta…</option>
                    {plantasDestino.map((p) => (
                      <option key={p.id} value={p.id}>{p.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="text-[12.5px] text-stone-500 self-end">
                  El stock sale de tu planta y queda <b>en tránsito</b> (sigue siendo de la empresa). Cuando el destino confirme la recepción, pasa a su stock y se puede despachar desde ahí.
                </div>
              </div>
            )}

            {esGen && (
              <div className="mt-5 pt-5 border-t border-stone-200">
                <span className={lab}>Pedido de unidad interno (opcional)</span>
                <select value={piSel} onChange={(e) => (e.target.value ? elegirPi(e.target.value) : setPiSel(""))} disabled={!!emitido} className={inp}>
                  <option value="">{pisRemitir.length ? "Sin pedido interno" : "No hay pedidos internos confirmados para remitir"}</option>
                  {pisRemitir.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.numero} · {fmtFecha(x.fecha_carga)} · {String(x.carga?.nombre || "").split("|")[0].trim()} → {String(x.descarga?.nombre || "").split("|")[0].trim()}{x.tipo_carga ? ` · ${x.tipo_carga}` : ""}
                    </option>
                  ))}
                </select>
                <div className="text-[12px] text-stone-400 mt-1">Completa el destino, el transporte y un renglón con la carga del pedido (todo se puede cambiar). Al registrar, el remito queda vinculado al pedido.</div>
                {piSel && <div className="mt-2 no-print"><PedidoExtra key={piSel} piId={piSel} /></div>}
              </div>
            )}

            {(modalidad === "soja" || modalidad === "maiz") && !esTraslado && (
              <div className="mt-5 pt-5 border-t border-stone-200">
                <span className={lab}>Orden de carga guardada ({planta?.nombre || "tu planta"})</span>
                {profile.rol === "operador" && !ocDbSel && (
                  <div className="mb-2 rounded border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2">
                    La semilla solo se despacha desde una orden de carga: elegí la orden acá abajo. Si no aparece, pedile a Logística que la cargue.
                  </div>
                )}
                <select value={ocDbSel} onChange={(e) => elegirOcDb(e.target.value)} disabled={!!emitido} className={inp}>
                  <option value="">{gruposDb.length ? "Elegir orden y cliente…" : "No hay órdenes con saldo pendiente en esta planta"}</option>
                  {gruposDb.map((g) => (
                    <option key={g.clave} value={g.clave}>
                      {g.ordenNumero} · {g.cliente}{g.domicilio ? ` → ${g.domicilio}` : ""} — saldo {fmtNum(g.total)} u.
                    </option>
                  ))}
                </select>
                <div className="text-[12px] text-stone-400 mt-1">Se completa todo desde la orden, con las cantidades pendientes. Solo falta el transporte, el chofer, el número de remito y los precintos. Podés remitir menos, pero no más de lo que dice la orden.</div>
              </div>
            )}

            {/* Leer un Excel de orden sin guardarlo: solo Administrador (y Logística). La planta despacha desde las órdenes guardadas. */}
            {modalidad !== "generico" && !esTraslado && (esAdmin || profile.rol === "logistica") && (
              <div className="mt-5 pt-5 border-t border-stone-200 grid gap-4 md:grid-cols-2 items-end">
                <div>
                  <span className={lab}>{modalidad === "soja" ? "O subir un Excel de orden de carga (opcional)" : "Orden de carga (Excel, opcional)"}</span>
                  <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.xlsb,.xlsm" onChange={handleFile} className="text-[13px] text-stone-600 file:mr-3 file:rounded-md file:border-0 file:bg-stone-100 file:px-3 file:py-2 file:text-[13px] file:text-stone-700 hover:file:bg-stone-200" />
                  {fileName && <div className="text-[12px] text-stone-400 mt-1">{fileName} · no se guarda, solo se lee en este navegador</div>}
                  {parseError && <div className="text-[12px] text-red-600 mt-1">{parseError}</div>}
                </div>
                <div>
                  {ocData ? (
                    <>
                      <span className={lab}>Cliente de la orden ({grupos.length})</span>
                      <select value={clienteSel} onChange={(e) => selectCliente(e.target.value)} className={inp}>
                        <option value="">Elegir cliente…</option>
                        {grupos.map((c) => (
                          <option key={c.clave} value={c.clave}>
                            {c.cliente}{c.domicilio ? ` → ${c.domicilio}` : ""}{c.deposito ? ` · ${c.deposito}` : ""} — {c.totalCantidad} u. / {c.totalKilos} kg
                          </option>
                        ))}
                      </select>
                      {grupos.length === 0 && (
                        <div className="text-[12px] text-amber-700 mt-1">
                          {ocData.clientes.length ? "Esta orden no tiene cargas que salgan de tu planta." : "La orden no trae clientes con cantidad para cargar."}
                        </div>
                      )}
                      {ocados > 0 && <div className="text-[12px] text-stone-400 mt-1">{ocados} carga(s) de otras plantas no se muestran.</div>}
                    </>
                  ) : (
                    <div className="text-[12.5px] text-stone-400">Sin Excel, cargá los datos a mano en los pasos siguientes.</div>
                  )}
                </div>
              </div>
            )}
          </Paso>

          <Paso n="2" {...P("2")} resumen={modoAuto ? `${auto.punto_venta}-${auto.siguiente} (automático) · ${fmtFecha(remito.fecha)}` : `${puntoVenta}${remito.numero ? "-" + num8(remito.numero) : ""} · ${fmtFecha(remito.fecha)}`} titulo="Datos del remito" ayuda="El número es el que viene impreso en la hoja del talonario.">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className={lab}>Punto de venta</label>
                <input value={modoAuto ? auto.punto_venta : puntoVenta} readOnly className={inp} />
              </div>
              {modoAuto ? (
              <div>
                <label className={lab}>Número de remito</label>
                <input value={`${auto.siguiente} (automático)`} readOnly className={`${inp} bg-stone-50 text-stone-600`} />
                <div className={`text-[12px] mt-1 ${auto.dias_vencimiento <= 15 || !auto.leyenda_ok ? "text-amber-700" : "text-stone-500"}`}>
                  Autoimpresión · CAI {auto.cai} · vence {fmtFecha(auto.cai_vencimiento)}
                  {auto.dias_vencimiento <= 15 && ` · el CAI vence en ${auto.dias_vencimiento} día(s): pedí el nuevo`}
                  
                </div>
              </div>
              ) : (
              <div>
                <label className={lab}>Número de remito</label>
                {auto?.vencido && <div className="text-[12px] text-red-600 mb-1">El CAI de autoimpresión venció el {fmtFecha(auto.cai_vencimiento)}.</div>}
                <input
                  value={remito.numero}
                  onChange={(e) => setRemito((r) => ({ ...r, numero: e.target.value.replace(/\D/g, "").slice(0, 8) }))}
                  onBlur={() => setRemito((r) => ({ ...r, numero: num8(r.numero) }))}
                  placeholder="Ej: 214 → 00000214"
                  inputMode="numeric"
                  className={inp}
                />
                {tal && !tal.numero && <div className="text-[12px] text-red-600 mt-1">{tal.motivo}</div>}
                {tal?.numero && (
                  <div className={`text-[12px] mt-1 ${tal.dias_vencimiento <= 15 || tal.total_disponibles <= 5 ? "text-amber-700" : "text-stone-500"}`}>
                    Talonario {tal.desde} a {tal.hasta} · CAI {tal.cai} · vence {fmtFecha(tal.cai_vencimiento)} · quedan {tal.total_disponibles}
                    {tal.dias_vencimiento <= 15 && ` · el CAI vence en ${tal.dias_vencimiento} día(s)`}
                    {tal.total_disponibles <= 5 && " · pedí el próximo talonario"}
                    {tal.huecos > 0 && ` · ${tal.huecos} número(s) salteados sin justificar`}
                  </div>
                )}
                {sugerido && num8(remito.numero) !== sugerido && (
                  <button type="button" onClick={() => setRemito((r) => ({ ...r, numero: sugerido }))} className="text-[12px] text-emerald-700 hover:underline mt-1">
                    Usar el siguiente: {sugerido}
                  </button>
                )}
              </div>
              )}
              <div>
                <label className={lab}>Fecha</label>
                <input type="date" value={remito.fecha} onChange={(e) => setRemito((r) => ({ ...r, fecha: e.target.value }))} className={inp} />
              </div>
            </div>
          </Paso>

          <Paso n="3" {...P("3")} resumen={[esTraslado ? "→ " + (plantas.find((x) => x.id === destinoId)?.nombre || "") : remito.destinatario, remito.provincia].filter(Boolean).join(" · ")} titulo="Destinatario">
            <div className="grid gap-4 md:grid-cols-3">
              {esTraslado && (
                <div className={`md:col-span-3 text-[12.5px] rounded-md px-3 py-2 border ${sinEmpresa ? "bg-red-50 border-red-200 text-red-700" : "bg-sky-50 border-sky-200 text-sky-800"}`}>
                  {sinEmpresa
                    ? "Tu planta no tiene empresa asignada. Pedile al administrador que la complete en Administración → Plantas."
                    : `Traslado entre depósitos propios: el destinatario es siempre ${empresaTraslado ? empresaTraslado.nombre : "la empresa"}${planta?.empresa ? ` (${EMPRESAS_ETIQUETA[planta.empresa]})` : ""}. Se completa solo.`}
                </div>
              )}
              <div className="md:col-span-2">
                <label className={lab}>Nombre o razón social</label>
                <input
                  value={remito.destinatario}
                  list="destinatarios-guardados"
                  onChange={(e) => {
                    const v = up(e.target.value);
                    const g = destinatarios.find((d) => up(d.nombre) === v);
                    setRemito((r) => ({ ...r, destinatario: v, ...(g ? { cuit: g.cuit || "", domicilio: g.domicilio || "", iva: g.iva && ivaOptions.includes(g.iva) ? g.iva : r.iva } : {}) }));
                  }}
                  className={inp}
                  disabled={esTraslado}
                />
                <datalist id="destinatarios-guardados">
                  {destinatarios.map((d) => <option key={d.id} value={d.nombre} />)}
                </datalist>
              </div>
              <div>
                <label className={lab}>CUIT</label>
                <input value={remito.cuit} onChange={(e) => setRemito((r) => ({ ...r, cuit: up(e.target.value) }))} inputMode="numeric" className={`${inp} ${String(remito.cuit || "").replace(/\D/g, "") && !cuitValido(remito.cuit) ? "border-red-400 bg-red-50" : ""}`} disabled={esTraslado} />
                {String(remito.cuit || "").replace(/\D/g, "") && !cuitValido(remito.cuit) && <div className="text-[12px] text-red-700 mt-0.5 no-print">CUIT/CUIL no válido (11 dígitos con verificador correcto).</div>}
                {destInterno && cuitEmpresa && String(remito.cuit || "").replace(/\D/g, "") === cuitEmpresa && <div className="text-[12px] text-stone-500 mt-0.5 no-print">Destino interno: CUIT de {empresaDest?.nombre}.</div>}
              </div>
              <div className="md:col-span-2">
                <label className={lab}>Domicilio</label>
                <input value={remito.domicilio} onChange={(e) => setRemito((r) => ({ ...r, domicilio: up(e.target.value) }))} className={inp} />
              </div>
              <div>
                <label className={lab}>Condición de IVA</label>
                <select value={remito.iva} onChange={(e) => setRemito((r) => ({ ...r, iva: e.target.value }))} className={inp} disabled={esTraslado}>
                  {ivaOptions.map((op) => (
                    <option key={op}>{op}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className={lab}>Entregar en</label>
                <input value={remito.entregarEn} onChange={(e) => setRemito((r) => ({ ...r, entregarEn: up(e.target.value) }))} className={inp} />
              </div>
              {(
                <div className="md:col-span-3">
                  <label className={lab}>Ubicación de entrega (link de Maps) · sale como QR en el remito{esTraslado ? " · viene de la planta de destino" : ""}</label>
                  <input value={remito.gps || ""} onChange={(e) => setRemito((r) => ({ ...r, gps: e.target.value }))} placeholder="https://maps.app.goo.gl/… (opcional)" className={inp} />
                  {remito.gps && !normalizarGps(remito.gps) && <div className="text-[12px] text-amber-700 mt-1">No parece un link de Google Maps: no se imprime el QR.</div>}
                </div>
              )}
              {destPorGuardar && (
                <label className="md:col-span-3 flex items-center gap-2 text-[13px] text-stone-700">
                  <input type="checkbox" checked={guardarDest} onChange={(e) => setGuardarDest(e.target.checked)} />
                  {destGuardado ? "Actualizar este destinatario guardado con los datos de este remito" : "Guardar para próximos remitos (se completa solo al escribir el nombre)"}
                </label>
              )}
              <div>
                <label className={lab}>Provincia de destino</label>
                <select value={remito.provincia} onChange={(e) => setRemito((r) => ({ ...r, provincia: e.target.value }))} className={inp} disabled={esTraslado}>
                  <option value="">Elegir…</option>
                  {PROVINCIAS.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={lab}>Orden de carga</label>
                <input value={remito.ordenCarga} onChange={(e) => setRemito((r) => ({ ...r, ordenCarga: up(e.target.value) }))} placeholder="OC-SF-143" className={inp} />
              </div>
              <div>
                <label className={lab}>COT (ARBA) <span className="text-stone-400 font-normal">· opcional</span></label>
                <input id="campo-cot" value={remito.cot} onChange={(e) => setRemito((r) => ({ ...r, cot: up(e.target.value) }))} className={inp} />
              </div>
              {(esBuenosAires(remito.provincia) || esBuenosAires(planta?.provincia)) && (
                <div className="md:col-span-3 text-[12.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  {esBuenosAires(remito.provincia) ? "El destino es la provincia de Buenos Aires" : "Tu planta está en la provincia de Buenos Aires"}: si lleva soja o maíz, este remito necesita COT.
                  Dejá el casillero vacío y <b>la plataforma lo pide a ARBA al emitir</b> (sale impreso). Si ARBA no responde o falta algún dato, el remito se emite igual, queda como <b>COT pendiente</b> y se pide de nuevo desde la pantalla <b>COT</b>. Completalo a mano solo si ya sacaste el COT por otro lado.
                </div>
              )}
            </div>
          </Paso>

          <Paso n="4" {...P("4")} resumen={[remito.transportista, remito.chofer, remito.chasis].filter(Boolean).join(" · ")} titulo="Transporte" ayuda="Elegí de la lista o cargá los datos a mano. Los choferes nuevos quedan guardados para todos.">
            {retiraCliente && (
              <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900">
                <b>RETIRA EL CLIENTE</b> (lo marcó Logística en la orden). Cargá el transporte con el que viene a retirar: nombre y CUIT (va al COT), chofer y patente. En el remito sale &quot;RETIRA CLIENTE&quot; en las observaciones.
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={transpAtajo === "chofer"} onChange={(e) => { setNuevoTransp(null); setTranspAtajo(e.target.checked ? "chofer" : ""); }} />
                    El transporte es el mismo chofer
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={transpAtajo === "cliente"} onChange={(e) => { setNuevoTransp(null); setTranspAtajo(e.target.checked ? "cliente" : ""); }} />
                    El transporte es el cliente (camión propio)
                  </label>
                </div>
              </div>
            )}
            <div className="grid gap-8 md:grid-cols-2">
              {transpAtajo ? (
                <div className="space-y-1">
                  <label className={lab}>Transportista</label>
                  <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-[13px]">
                    <div className="font-medium">{remito.transportista || (transpAtajo === "chofer" ? "Cargá el chofer →" : "Falta el destinatario")}</div>
                    <div className="text-stone-500">CUIT {remito.transpCuit || (transpAtajo === "chofer" ? "— (el chofer necesita CUIL)" : "—")}{remito.transpDomicilio ? ` · ${remito.transpDomicilio}` : ""}</div>
                    <div className="text-[12px] text-stone-400 mt-0.5">{transpAtajo === "chofer" ? "Se completa con el nombre y el CUIL del chofer." : "Se completa con la razón social, CUIT y domicilio del cliente."}</div>
                  </div>
                </div>
              ) : (
              <div className="space-y-3">
                <div>
                  <label className={lab}>Transportista</label>
                  <BuscadorSelect
                    value={remito.transportistaId}
                    onChange={(v) => {
                      if (v === "__nuevo__") {
                        setNuevoTransp({ nombre: "", cuit: "", domicilio: "" });
                        setRemito((r) => ({ ...r, transportistaId: "" }));
                      } else {
                        setNuevoTransp(null);
                        setErrorTransp("");
                        applyTransportista(v);
                      }
                    }}
                    options={transportistas.map((t) => ({ value: t.id, label: t.nombre, sub: t.cuit ? fmtCuit(t.cuit) : "", buscar: t.domicilio || "" }))}
                    extras={[{ value: "", label: "Cargar a mano…" }, { value: "__nuevo__", label: "+ Agregar transporte nuevo…", alFinal: true }]}
                    placeholder="Escribí nombre o CUIT…"
                    className={inp}
                  />
                </div>
                {nuevoTransp && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                    <input value={nuevoTransp.nombre} onChange={(e) => setNuevoTransp((n) => ({ ...n, nombre: e.target.value }))} placeholder="Nombre o razón social" className={`${inp} uppercase`} />
                    <div className="grid grid-cols-2 gap-2">
                      <input value={nuevoTransp.cuit} onChange={(e) => setNuevoTransp((n) => ({ ...n, cuit: e.target.value.replace(/\D/g, "").slice(0, 11) }))} placeholder="CUIT (11 dígitos)" inputMode="numeric" className={inp} />
                      <input value={nuevoTransp.domicilio} onChange={(e) => setNuevoTransp((n) => ({ ...n, domicilio: e.target.value }))} placeholder="Domicilio" className={`${inp} uppercase`} />
                    </div>
                    {errorTransp && <div className="text-[12px] text-amber-700">{errorTransp}</div>}
                    <div className="flex gap-2">
                      <button type="button" onClick={guardarNuevoTransp} className="btn-primario !py-1.5">Guardar transporte</button>
                      <button type="button" onClick={() => { setNuevoTransp(null); setErrorTransp(""); }} className="btn text-stone-500 !py-1.5">Cancelar</button>
                    </div>
                  </div>
                )}
                {!remito.transportistaId && !nuevoTransp ? (
                  <>
                    <input value={remito.transportista} onChange={(e) => setRemito((r) => ({ ...r, transportista: up(e.target.value) }))} placeholder="Nombre o razón social" className={inp} />
                    <div className="grid grid-cols-2 gap-3">
                      <input value={remito.transpCuit} onChange={(e) => setRemito((r) => ({ ...r, transpCuit: up(e.target.value) }))} placeholder="CUIT" className={inp} />
                      <input value={remito.transpDomicilio} onChange={(e) => setRemito((r) => ({ ...r, transpDomicilio: up(e.target.value) }))} placeholder="Domicilio" className={inp} />
                    </div>
                  </>
                ) : nuevoTransp ? null : (
                  <div className="text-[12.5px] text-stone-500">
                    CUIT {remito.transpCuit || "—"} · {remito.transpDomicilio || "sin domicilio"}
                  </div>
                )}
              </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className={lab}>Chofer</label>
                  <BuscadorSelect
                    value={remito.choferId}
                    onChange={(v) => {
                      if (v === "__nuevo__") {
                        setNuevoChofer({ nombre: "", dni: "", chasis: "", acoplado: "" });
                        setRemito((r) => ({ ...r, choferId: "" }));
                      } else applyChofer(v);
                    }}
                    options={choferes.map((c) => ({ value: c.id, label: c.nombre, sub: fmtCuit(c.dni), buscar: `${c.chasis || ""} ${c.acoplado || ""}` }))}
                    extras={[{ value: "", label: "Cargar a mano…" }, { value: "__nuevo__", label: "+ Agregar chofer nuevo…", alFinal: true }]}
                    placeholder="Escribí nombre, CUIL o patente…"
                    className={inp}
                  />
                </div>
                {nuevoChofer && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                    <input value={nuevoChofer.nombre} onChange={(e) => setNuevoChofer((n) => ({ ...n, nombre: e.target.value }))} placeholder="Nombre y apellido" className={`${inp} uppercase`} />
                    <input
                      value={nuevoChofer.dni}
                      onChange={(e) => setNuevoChofer((n) => ({ ...n, dni: e.target.value.replace(/\D/g, "").slice(0, n.soloDni ? 8 : 11) }))}
                      placeholder={nuevoChofer.soloDni ? "DNI (7 u 8 dígitos)" : "CUIL (11 dígitos)"}
                      inputMode="numeric"
                      className={inp}
                    />
                    <label className="flex items-center gap-1.5 text-[12px] text-stone-600 cursor-pointer">
                      <input type="checkbox" checked={!!nuevoChofer.soloDni} onChange={(e) => setNuevoChofer((n) => ({ ...n, soloDni: e.target.checked, dni: String(n.dni || "").slice(0, e.target.checked ? 8 : 11) }))} />
                      Solo tengo el DNI (último recurso)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input value={nuevoChofer.chasis} onChange={(e) => setNuevoChofer((n) => ({ ...n, chasis: e.target.value }))} placeholder="Patente chasis" className={`${inp} uppercase`} />
                      <input value={nuevoChofer.acoplado} onChange={(e) => setNuevoChofer((n) => ({ ...n, acoplado: e.target.value }))} placeholder="Patente acoplado" className={`${inp} uppercase`} />
                    </div>
                    {errorChofer && <div className="text-[12px] text-amber-700">{errorChofer}</div>}
                    <div className="flex gap-2">
                      <button type="button" onClick={guardarNuevoChofer} className="btn-primario !py-1.5">Guardar chofer</button>
                      <button type="button" onClick={() => { setNuevoChofer(null); setErrorChofer(""); }} className="btn text-stone-500 !py-1.5">Cancelar</button>
                    </div>
                  </div>
                )}
                {!remito.choferId && !nuevoChofer && (
                  <>
                    <input value={remito.chofer} onChange={(e) => setRemito((r) => ({ ...r, chofer: up(e.target.value) }))} placeholder="Nombre y apellido" className={inp} />
                    <input value={remito.choferDni} onChange={(e) => setRemito((r) => ({ ...r, choferDni: up(e.target.value) }))} placeholder="CUIL" className={inp} />
                    <div className="grid grid-cols-2 gap-3">
                      <input value={remito.chasis} onChange={(e) => setRemito((r) => ({ ...r, chasis: up(e.target.value) }))} placeholder="Patente chasis" className={inp} />
                      <input value={remito.acoplado} onChange={(e) => setRemito((r) => ({ ...r, acoplado: up(e.target.value) }))} placeholder="Patente acoplado" className={inp} />
                    </div>
                  </>
                )}
                {remito.choferId && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={lab}>Patente chasis</label>
                        <input value={remito.chasis} onChange={(e) => setRemito((r) => ({ ...r, chasis: patente(e.target.value) }))} className={inp} />
                      </div>
                      <div>
                        <label className={lab}>Patente acoplado</label>
                        <input value={remito.acoplado} onChange={(e) => setRemito((r) => ({ ...r, acoplado: patente(e.target.value) }))} className={inp} />
                      </div>
                    </div>
                    {patentesCambiadas && (
                      <div className="text-[12.5px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                        Las patentes son distintas de las guardadas para este chofer. Al registrar el remito se actualizan también en el chofer.
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </Paso>

          <Paso n="5" {...P("5")} resumen={itemsCalc.some((i) => i.cant > 0) ? `${itemsCalc.filter((i) => i.cant > 0).length} línea(s) · ${fmtNum(totalUnidades)} unidades` : ""} titulo="Mercadería" ayuda={esGen ? "Escribí las filas del remito: cantidad, unidad, descripción y kilos (kg unitario × cantidad, o escribí el total directo). No descuenta stock." : "Elegí el producto y el lote de tu planta. El stock se descuenta al registrar el remito."}>
            {esTraslado && productosPallets.length > 0 && (
              <label className="flex items-center gap-2 text-[13.5px] text-stone-700 mb-3 cursor-pointer">
                <input type="checkbox" checked={modoPallets} onChange={(e) => setModoPallets(e.target.checked)} />
                <span><b>Traslado por pallets</b> (numeración corrida por tratamiento: cargás “desde – hasta” y se calcula la cantidad)</span>
              </label>
            )}
            {esTraslado && modoPallets ? (
              <div>
                <div className="hidden md:grid grid-cols-[minmax(0,2fr)_110px_110px_90px_28px] gap-2 mb-1">
                  <span className={lab}>Tratamiento</span>
                  <span className={lab}>Pallet desde</span>
                  <span className={lab}>Pallet hasta</span>
                  <span className={lab}>Cantidad</span>
                  <span />
                </div>
                <div className="space-y-2">
                  {rangosCalc.map((r, idx) => {
                    const g = palletsPlanta?.[r.productoId];
                    const upd = (patch) => setRangos((a) => a.map((x) => (x.id === r.id ? { ...x, ...patch } : x)));
                    return (
                      <div key={r.id} className="space-y-1">
                        <div className="grid grid-cols-[1fr_1fr_28px] md:grid-cols-[minmax(0,2fr)_110px_110px_90px_28px] gap-2 items-center">
                          <select value={r.productoId} onChange={(e) => upd({ productoId: e.target.value })} aria-label={`Tratamiento, renglón ${idx + 1}`} className={`${inp} col-span-3 md:col-span-1`}>
                            <option value="">Elegí el tratamiento…</option>
                            {productosPallets.map((p) => <option key={p.id} value={p.id}>{nombreConPresentacion(p.nombre, p.presentacion)}</option>)}
                          </select>
                          <input value={r.desde} onChange={(e) => upd({ desde: e.target.value.replace(/\D/g, "") })} placeholder="Desde" inputMode="numeric" aria-label={`Desde, renglón ${idx + 1}`} className={`${inp} text-right`} />
                          <input value={r.hasta} onChange={(e) => upd({ hasta: e.target.value.replace(/\D/g, "") })} placeholder="Hasta" inputMode="numeric" aria-label={`Hasta, renglón ${idx + 1}`} className={`${inp} text-right`} />
                          <div className="text-right text-[14px] font-semibold tabular-nums col-span-1 hidden md:block">{r.ok ? fmtNum(r.cant) : "—"}</div>
                          {rangos.length > 1 ? (
                            <button type="button" onClick={() => setRangos((a) => a.filter((x) => x.id !== r.id))} className="text-stone-400 hover:text-red-600 text-lg leading-none justify-self-end" aria-label={`Quitar renglón ${idx + 1}`}>×</button>
                          ) : <span />}
                        </div>
                        {r.productoId && palletsPlanta && (
                          <div className="text-[12px] text-stone-500">
                            Disponibles en tu planta: {g?.libres?.length ? <b className="text-stone-700">{comprimirRangos(g.libres)}</b> : "ninguno"}
                            {g?.transito?.length ? ` · en tránsito: ${comprimirRangos(g.transito)}` : ""}
                            {r.ok && <span className="md:hidden"> · cantidad: <b>{fmtNum(r.cant)}</b></span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-4 flex-wrap">
                  <button type="button" disabled={rangos.length >= 15} onClick={() => setRangos((a) => [...a, { id: uid(), productoId: "", desde: "", hasta: "" }])} className="text-[13.5px] font-medium text-emerald-700 hover:text-emerald-800 disabled:text-stone-300">
                    + Agregar rango
                  </button>
                  <span className="text-[12px] text-stone-400">{rangos.length} de 15 renglones · si es un solo pallet dejá “hasta” vacío o igual a “desde” · el sistema verifica que cada número esté en tu planta</span>
                </div>
              </div>
            ) : esGen ? (
              <div>
                <div className="hidden md:grid grid-cols-[84px_110px_minmax(0,1fr)_90px_100px_140px_28px] gap-2 mb-1">
                  <span className={lab}>Cantidad</span>
                  <span className={lab}>Unidad</span>
                  <span className={lab}>Descripción / Artículo</span>
                  <span className={lab}>Kg unitario</span>
                  <span className={lab}>Kgs (total)</span>
                  <span className={lab}>COT</span>
                  <span />
                </div>
                <datalist id="unidades-sugeridas">
                  {["KG", "BOLSA", "BIG BAG", "BULTO", "CAJA", "LITROS", "PALLET", "UNIDAD"].map((u) => <option key={u} value={u} />)}
                </datalist>
                <div className="space-y-2">
                  {itemsCalc.map((it, idx) => {
                    const alFinal = (e) => {
                      if (e.key === "Enter" && idx === items.length - 1 && items.length < maxRen) {
                        e.preventDefault();
                        setItems((a) => [...a, itemVacio()]);
                        setTimeout(() => document.querySelector(`[data-fila="${idx + 1}"][data-col="0"]`)?.focus(), 60);
                      }
                    };
                    return (
                      <div key={it.id} className="grid grid-cols-[84px_minmax(0,1fr)_28px] md:grid-cols-[84px_110px_minmax(0,1fr)_90px_100px_140px_28px] gap-2 items-center">
                        <input data-fila={idx} data-col="0" value={it.cantidad} onChange={(e) => updItem(it.id, { cantidad: e.target.value.replace(",", ".") })} placeholder="0" inputMode="decimal" aria-label={`Cantidad, fila ${idx + 1}`} className={`${inp} text-right`} />
                        <input data-fila={idx} data-col="1" list="unidades-sugeridas" value={it.unidad} onChange={(e) => updItem(it.id, { unidad: up(e.target.value) })} placeholder="Unidad" aria-label={`Unidad, fila ${idx + 1}`} className={`${inp} hidden md:block`} />
                        <input data-fila={idx} data-col="2" value={it.descripcion} onChange={(e) => updItem(it.id, { descripcion: up(e.target.value) })} placeholder="Descripción / Artículo" aria-label={`Descripción, fila ${idx + 1}`} className={inp} />
                        <input data-fila={idx} data-col="3" value={it.kgUnidad} onChange={(e) => updItem(it.id, { kgUnidad: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} placeholder="Kg x u." inputMode="decimal" aria-label={`Kg unitario, fila ${idx + 1}`} title="Kg por unidad: el total de la fila es cantidad × kg unitario" className={`${inp} text-right hidden md:block`} />
                        <input data-fila={idx} data-col="4" value={it.kgs} onChange={(e) => updItem(it.id, { kgs: e.target.value.replace(",", ".") })} onKeyDown={alFinal} placeholder={kgsAuto(it) || "Kgs"} inputMode="decimal" aria-label={`Kgs total, fila ${idx + 1}`} title={kgsAuto(it) ? "Calculado: cantidad × kg unitario. Si escribís un total, se usa ese." : "Escribí el total o cargá el kg unitario"} className={`${inp} text-right hidden md:block ${kgsAuto(it) ? "placeholder:!text-stone-800" : ""}`} />
                        <select value={it.cotCat || ""} onChange={(e) => updItem(it.id, { cotCat: e.target.value })} aria-label={`COT, fila ${idx + 1}`} title="Si es soja o maíz, la fila va al COT de ARBA" className={`${inp} hidden md:block ${it.cotCat ? "!border-amber-400 bg-amber-50" : ""}`}>
                          <option value="">No va al COT</option>
                          <option value="soja">Soja</option>
                          <option value="maiz">Maíz</option>
                        </select>
                        {items.length > 1 ? (
                          <button type="button" onClick={() => setItems((a) => a.filter((x) => x.id !== it.id))} className="text-stone-400 hover:text-red-600 text-lg leading-none justify-self-end" aria-label={`Quitar fila ${idx + 1}`}>×</button>
                        ) : (
                          <span />
                        )}
                        <div className="md:hidden col-span-3 grid grid-cols-2 gap-2">
                          <input list="unidades-sugeridas" value={it.unidad} onChange={(e) => updItem(it.id, { unidad: up(e.target.value) })} placeholder="Unidad" className={inp} />
                          <input value={it.kgUnidad} onChange={(e) => updItem(it.id, { kgUnidad: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") })} placeholder="Kg unitario" inputMode="decimal" className={`${inp} text-right`} />
                          <input value={it.kgs} onChange={(e) => updItem(it.id, { kgs: e.target.value.replace(",", ".") })} placeholder={kgsAuto(it) || "Kgs total"} inputMode="decimal" className={`${inp} text-right ${kgsAuto(it) ? "placeholder:!text-stone-800" : ""}`} />
                          <select value={it.cotCat || ""} onChange={(e) => updItem(it.id, { cotCat: e.target.value })} className={inp}>
                            <option value="">Sin COT</option>
                            <option value="soja">COT: Soja</option>
                            <option value="maiz">COT: Maíz</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-4 flex-wrap">
                  <button type="button" disabled={items.length >= maxRen} onClick={() => setItems((a) => [...a, itemVacio()])} className="text-[13.5px] font-medium text-emerald-700 hover:text-emerald-800 disabled:text-stone-400">
                    + Agregar fila
                  </button>
                  <span className="text-[12px] text-stone-400">{items.length} de {maxRen} filas · Enter en Kgs agrega una fila nueva · todo se escribe a mano, no usa el stock</span>
                </div>
                {items.some((i) => i.cotCat) && (
                  <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900 flex flex-wrap items-center gap-3">
                    <label className="font-medium" htmlFor="cot-importe">Importe para el COT (sin IVA, $)</label>
                    <input id="cot-importe" value={remito.cotImporte} onChange={(e) => setRemito((r) => ({ ...r, cotImporte: e.target.value.replace(/[^\d.,]/g, "") }))} placeholder="0,00" inputMode="decimal" className={`${inp} !w-44 text-right`} />
                    <span className="text-[12px]">Va al COT solo lo marcado como Soja o Maíz, con sus kilos. Lo demás no se informa a ARBA.</span>
                  </div>
                )}
              </div>
            ) : (
              <>
            <div className="hidden md:grid grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_96px_28px] gap-3 mb-1">
              <span className={lab}>Producto</span>
              <span className={lab}>Lote</span>
              <span className={lab}>Cantidad</span>
              <span />
            </div>
            <div className="divide-y divide-stone-200">
              {itemsCalc.map((it, idx) => {
                const ls = lotesDe(it.productoId);
                const l = loteDe(it.loteId);
                return (
                  <div key={it.id} className="py-3 first:pt-0">
                    <div className="grid grid-cols-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_96px_28px] gap-3 items-center">
                      {it.libre ? (
                        <>
                          <input value={it.descripcion} onChange={(e) => updItem(it.id, { descripcion: up(e.target.value) })} placeholder="Descripción" className={`${inp} col-span-2 md:col-span-1`} />
                          <input value={it.kgUnidad} onChange={(e) => updItem(it.id, { kgUnidad: e.target.value.replace(",", ".") })} placeholder="Kg por unidad" inputMode="decimal" className={inp} />
                        </>
                      ) : (
                        <>
                          <select value={it.productoId} onChange={(e) => selProducto(it.id, e.target.value)} disabled={fijoOrden(it)} title={fijoOrden(it) ? "Material de la orden: desde la planta no se cambia" : undefined} className={`${inp} col-span-2 md:col-span-1 ${fijoOrden(it) ? "bg-stone-100" : ""}`}>
                            <option value="">Elegir producto…</option>
                            {[["semilla", "Semillas"], ["insumo", "Insumos"], ["ensamblaje", "Ensamblajes"]].map(([g, titulo]) => {
                              const delGrupo = productosDisponibles.filter((p) => (p.grupo || "semilla") === g);
                              return delGrupo.length ? (
                                <optgroup key={g} label={titulo}>
                                  {delGrupo.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {nombreConPresentacion(p.nombre, p.presentacion)}
                                    </option>
                                  ))}
                                </optgroup>
                              ) : null;
                            })}
                            {it.productoId && !productosDisponibles.find((p) => p.id === it.productoId) && productoDe(it.productoId) && (
                              <option value={it.productoId}>{productoDe(it.productoId).nombre} (sin stock)</option>
                            )}
                          </select>
                          <select value={it.loteId} onChange={(e) => updItem(it.id, { loteId: e.target.value })} className={`${inp} ${fijoOrden(it) && it.loteId ? "bg-stone-100" : ""}`} disabled={!it.productoId || (fijoOrden(it) && !!it.loteId)} title={fijoOrden(it) ? "Lote de la orden: desde la planta no se cambia" : undefined}>
                            <option value="">{!esSemilla(it) && modalidad !== "traslado" ? "Sin lote (opcional)" : it.productoId && !ls.length ? "Sin lotes con stock" : "Elegir lote…"}</option>
                            {ls.map((x) => (
                              <option key={x.id} value={x.id} disabled={calDe(x) !== "aprobado" && modalidad !== "traslado"}>
                                {x.lote} · {calDe(x) !== "aprobado" && modalidad !== "traslado" ? `NO DISPONIBLE (${calidadInfo(calDe(x)).t})` : `${datosDe(x).calibre ? `cal. ${datosDe(x).calibre} · ` : ""}${fmtNum(Number(x.stock) - Number(x.danado || 0))} disp.${Number(x.danado) > 0 ? ` (${fmtNum(x.danado)} dañadas)` : ""}`}
                              </option>
                            ))}
                          </select>
                        </>
                      )}
                      <input value={it.cantidad} onChange={(e) => updItem(it.id, { cantidad: e.target.value.replace(",", ".") })} readOnly={esGranel(it)} title={esGranel(it) ? "Sale de los bolsones elegidos" : undefined} placeholder="0" inputMode="decimal" className={`${inp} text-right ${esGranel(it) ? "bg-stone-100" : ""}`} />
                      {items.length > 1 ? (
                        <button type="button" onClick={() => setItems((a) => a.filter((x) => x.id !== it.id))} className="text-stone-400 hover:text-red-600 text-lg leading-none justify-self-end" aria-label={`Quitar ítem ${idx + 1}`}>
                          ×
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                    {esGranel(it) && l && esTraslado && (
                      <ElegirBolsones planta={plantaId || planta0?.id} productoId={it.productoId} lote={l.lote} elegidos={it.bolsones || []}
                        onCambio={(ids, kg) => updItem(it.id, { bolsones: ids, bolsonesKg: kg, cantidad: ids.length ? String(ids.length) : "" })} />
                    )}
                    <div className="mt-2 flex items-center justify-between gap-3 flex-wrap text-[12px]">
                      <div className="text-stone-400 min-w-0">
                        {l && (
                          <span className="mr-2 inline-flex flex-wrap items-center gap-1 align-middle">
                            <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${calidadInfo(calDe(l)).cls}`}>{calidadInfo(calDe(l)).t}</span>
                            {datosDe(l).calibre && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">Calibre {datosDe(l).calibre}</span>}
                            {Number(datosDe(l).kg) > 0 && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">{fmtNum(datosDe(l).kg)} kg c/u</span>}
                            {Number(l.danado) > 0 && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-orange-100 text-orange-800">{fmtNum(l.danado)} dañadas</span>}
                          </span>
                        )}
                        {it.consig && <span className="mr-2 text-[11px] font-semibold rounded bg-violet-100 text-violet-800 px-1.5 py-0.5">CONSIGNACIÓN · sale aclarado en el remito</span>}
                        {it.hint && <span className="text-amber-700 mr-2">{it.hint}</span>}
                        {it.cant > 0 && l && it.cant > Number(l.stock) - Number(l.danado || 0) && <span className="text-red-600 mr-2">Supera lo disponible del lote ({fmtNum(Number(l.stock) - Number(l.danado || 0))}).</span>}
                        {it.desc && <span>Se imprime: {it.desc}</span>}
                        {it.kgu > 0 && it.cant > 0 && <span className="ml-2 font-medium text-stone-700">{fmtNum(it.cant * it.kgu)} kg</span>}
                      </div>
                      <div className="flex gap-x-4 gap-y-1 flex-wrap">
                        {!it.libre && (
                          <>
                            {!llevaPrecinto(it) ? null : usaPrefijos ? (
                              <span className="flex items-center gap-1.5 flex-wrap">
                                <select value={it.precPref} onChange={(e) => updItem(it.id, { precPref: e.target.value })} className={`px-2 py-1 text-[12px] ${!it.precPref && it.cant > 0 ? "!border-red-400" : ""}`}>
                                  <option value="">Prefijo del precinto…</option>
                                  {prefijos.map((x) => <option key={x} value={x}>{x}</option>)}
                                </select>
                                <input value={it.precDesde} onChange={(e) => updItem(it.id, { precDesde: e.target.value.replace(/\D/g, "") })} onBlur={() => updItem(it.id, { precDesde: pad4(it.precDesde) })} inputMode="numeric" placeholder="Desde" className={`px-2 py-1 text-[12px] w-20 ${!it.precDesde && it.cant > 0 ? "!border-red-400" : ""}`} />
                                <input value={it.precHasta} onChange={(e) => updItem(it.id, { precHasta: e.target.value.replace(/\D/g, "") })} onBlur={() => updItem(it.id, { precHasta: pad4(it.precHasta) })} inputMode="numeric" placeholder="Hasta" className="px-2 py-1 text-[12px] w-20" />
                                {it.precDesde && it.cant > 0 && (cantPrecintos(it) === it.cant
                                  ? <span className="text-emerald-700">{fmtNum(cantPrecintos(it))} precintos ✓</span>
                                  : <span className="text-red-600">{cantPrecintos(it) === null ? "Revisá los números" : `${fmtNum(cantPrecintos(it))} precintos ≠ ${fmtNum(it.cant)} unidades`}</span>)}
                              </span>
                            ) : (
                              <input
                                value={it.precinto}
                                onChange={(e) => updItem(it.id, { precinto: up(e.target.value) })}
                                placeholder="Precinto (obligatorio)"
                                className={`px-2 py-1 text-[12px] w-48 ${!it.precinto.trim() && it.cant > 0 ? "!border-red-400" : ""}`}
                              />
                            )}
                            <input value={it.extra} onChange={(e) => updItem(it.id, { extra: up(e.target.value) })} placeholder="Otro detalle (opcional)" className="px-2 py-1 text-[12px] w-44" />
                          </>
                        )}
                        {!it.libre && it.loteId && items.length < maxRen && (
                          <button
                            type="button"
                            title="Para precintos no consecutivos: crea otro renglón del mismo lote (y de la misma orden)"
                            onClick={() => setItems((a) => { const i = a.findIndex((x) => x.id === it.id); const copia = { ...itemVacio(), productoId: it.productoId, loteId: it.loteId, ordenLineaId: it.ordenLineaId, consig: it.consig, saldo: it.saldo, hint: it.hint }; return [...a.slice(0, i + 1), copia, ...a.slice(i + 1)]; })}
                            className="text-emerald-700 hover:underline"
                          >
                            Dividir renglón
                          </button>
                        )}
                        {!esTraslado && (
                          <button type="button" onClick={() => updItem(it.id, { libre: !it.libre, productoId: "", loteId: "" })} className="text-emerald-700 hover:underline">
                            {it.libre ? "Elegir del stock" : "Cargar sin stock"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={() => setItems((a) => [...a, itemVacio()])} className="mt-3 text-[13.5px] font-medium text-emerald-700 hover:text-emerald-800">
              + Agregar ítem
            </button>
              </>
            )}
          </Paso>

          <Paso n="6" {...P("6")} resumen={[remito.cot && `COT ${remito.cot}`, remito.ordenCarga && `OC ${remito.ordenCarga}`, remito.totalKgs && `${fmtNum(remito.totalKgs)} kg`].filter(Boolean).join(" · ")} titulo="Totales y observaciones">
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
              <div>
                <label className={lab}>Total de unidades</label>
                <input value={fmtNum(totalUnidades)} readOnly className={inp} />
              </div>
              <div>
                <label className={lab}>Total de kg</label>
                <input value={remito.totalKgs} onChange={(e) => setRemito((r) => ({ ...r, totalKgs: e.target.value.replace(",", ".") }))} className={inp} />
              </div>
              <div className="sm:col-span-2">
                <label className={lab}>Observaciones</label>
                <textarea value={remito.observaciones} onChange={(e) => setRemito((r) => ({ ...r, observaciones: up(e.target.value) }))} rows={2} className={inp} />
              </div>
            </div>
          </Paso>
        </fieldset>

        {error && <div className="no-print rounded-lg bg-red-50 border border-red-200 text-red-700 text-[13.5px] p-4">{error}</div>}

        {!bloqueado && (
          <div className="no-print flex justify-end pt-1">
            <button onClick={abrirPreview} className="btn-primario px-8 py-2.5">
              Vista previa
            </button>
          </div>
        )}

        <div ref={previewRef} className="print-reset space-y-4" style={{ display: mostrarPreview ? "block" : "none" }}>
          <div className="no-print flex items-end justify-between flex-wrap gap-3 pt-2">
            <div>
              <h2 className="text-[17px] font-semibold text-stone-900">Vista previa</h2>
              <p className="text-[13px] text-stone-500">{modoAuto ? `Así sale el remito ${auto.punto_venta}-${auto.siguiente || "…"} (copia Original). Al registrar se descarga el PDF con Original, Duplicado y Triplicado.` : "Así se imprime sobre el remito preimpreso. Revisá los datos antes de registrar."}</p>
              {!modoAuto && <>
              <label className="flex items-center gap-2 mt-2 text-[13px] text-stone-600 cursor-pointer select-none">
                <input type="checkbox" checked={mostrarGuia} onChange={(e) => setMostrarGuia(e.target.checked)} className="accent-emerald-700" />
                Mostrar el boceto del formulario de fondo (no se imprime)
              </label>
              <div className="mt-2">
                <SelectorCopias copias={copias} onChange={setCopias} />
                {copias > 1 && <span className="no-print text-[12px] text-stone-400 ml-2">se imprimen {copias} hojas iguales, una tras otra</span>}
              </div>
              </>}
            </div>
            {!bloqueado && (
              <div className="flex gap-2">
                <button onClick={() => { setMostrarPreview(false); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="btn-secundario">
                  Volver a editar
                </button>
                {modoAuto ? (
                  <button onClick={() => emitir("pdf")} disabled={saving} className="btn-primario">
                    {saving ? "Registrando…" : "Registrar y descargar PDF"}
                  </button>
                ) : esAdmin && (
                  <button onClick={() => emitir("pdf")} disabled={saving} className="btn-secundario" title="Registra el remito y descarga el PDF digital: ese número del talonario queda usado y el formulario preimpreso no se usa.">
                    Registrar sin papel (PDF)
                  </button>
                )}
                {!modoAuto && (
                <button onClick={() => emitir()} disabled={saving} className="btn-primario">
                  {saving ? "Registrando…" : "Registrar e imprimir"}
                </button>
                )}
              </div>
            )}
          </div>
          <div className="print-reset bg-stone-200 rounded-xl p-6 overflow-x-auto flex justify-center">
            {modoAuto ? (
              <VistaPreviaAuto
                visible={mostrarPreview}
                d={{ ...datosHoja, observaciones: obsFinal || "", cot: remito.cot || "" }}
                o={{ pv: auto.punto_venta, numero: auto.siguiente || "00000000", empresa: planta?.empresa, planta: planta?.nombre, domicilioPlanta: planta?.domicilio_fiscal || planta?.domicilio, cai: auto.cai, caiVencimiento: auto.cai_vencimiento }}
              />
            ) : (
              <RemitoConCopias d={datosHoja} calibracion={calibracion} visible={mostrarPreview} guia={mostrarGuia} copias={copias} />
            )}
          </div>
          {!modoAuto && <details className="no-print panel p-5">
            <summary className="cursor-pointer text-[13.5px] font-medium text-stone-700">Ajustar posición de impresión</summary>
            <p className="paso-ayuda mt-2">Se guarda en este navegador. Imprimí una prueba y ajustá hasta que el texto caiga sobre las líneas.</p>
            <div className="grid gap-4 md:grid-cols-3 mt-3">
              {[
                ["offsetX", "Horizontal (mm)", -10, 10, 0.5],
                ["offsetY", "Vertical (mm)", -10, 10, 0.5],
                ["fontSize", "Tamaño de letra (pt)", 7, 13, 0.5],
              ].map(([k, label, min, max, step]) => (
                <label key={k} className={lab}>
                  {label}: <span className="text-stone-800">{calibracion[k]}</span>
                  <input type="range" min={min} max={max} step={step} value={calibracion[k]} onChange={(e) => guardarCalibracion({ ...calibracion, [k]: Number(e.target.value) })} className="w-full accent-emerald-700" />
                </label>
              ))}
            </div>
            <button onClick={() => guardarCalibracion(CALIBRACION_DEFAULT)} className="text-[12.5px] text-stone-500 hover:underline mt-3 mr-4">
              Restablecer valores de fábrica
            </button>
            {esAdmin && (
              <button
                onClick={async () => {
                  await supabase.from("configuracion").upsert({ clave: "calibracion_default", valor: calibracion });
                }}
                className="text-[12.5px] text-emerald-700 hover:underline mt-3"
              >
                Guardar como posición predeterminada para todos
              </button>
            )}
          </details>}
        </div>
      </div>
    </NavBar>
  );
}
