"use client";
import PedidoExtra from "@/components/PedidoExtra";
import { borradorVacio, borradorConDatos, guardarBorrador } from "@/lib/piExtra";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";
// Nuevo pedido interno (o editar uno: ?id=). Solicitante (su área), Administración y Logística (eligen el área).
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import BuscadorSelect from "@/components/BuscadorSelect";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, hoyISO, PROVINCIAS } from "@/lib/util";
import { TIPOS_LUGAR, tipoLugarLabel } from "@/lib/pedidosInternos";
import { urlMaps } from "@/lib/rutas";

export default function PedidoInternoPage() {
  return <AuthGuard roles={["solicitante", "admin", "logistica"]}>{(profile) => <Formulario profile={profile} />}</AuthGuard>;
}

const inp = "w-full border border-stone-300 rounded-md px-3 py-2 text-[15px] sm:text-sm bg-white";
const lab = "block text-[12px] font-medium text-stone-600 mb-1";
const vacioPunto = { ref: "", contacto: "", telefono: "", tipo: "descarga", bolsas: "", kilos: "", detalle: "" };
// Números escritos en formato argentino (1.500,5) → texto que entiende la base (1500.5)
const numAR = (x) => { const t = String(x ?? "").trim(); if (!t) return ""; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? String(v) : ""; };
const fmtAR = (v) => (v === null || v === undefined || v === "" ? "" : String(v).replace(".", ","));
const refDe = (planta, lugar) => (planta ? `p:${planta}` : lugar ? `l:${lugar}` : "");

function Formulario({ profile }) {
  const router = useRouter();
  const [editId] = useState(() => (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("id") : null));
  const esLog = profile.rol === "admin" || profile.rol === "logistica";
  const [plantas, setPlantas] = useState([]);
  const [lugares, setLugares] = useState([]);
  const [areas, setAreas] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [listas, setListas] = useState([]);
  const [f, setF] = useState({ fecha_carga: "", hora: "", area_id: "", camiones: 1, tipo_carga_id: "", kg: "", bolsas: "", pallets: "", comentarios: "", departamentos: [{ id: "", pct: "" }], clases: [{ id: "", pct: "" }], subsidiaria_id: "", cuenta_id: "", categoria_id: "", tipo_unidad: "", traspaso: false });
  const [carga, setCarga] = useState(vacioPunto);
  const [descarga, setDescarga] = useState(vacioPunto);
  const [paradas, setParadas] = useState([]);
  const [avisoEntregado, setAvisoEntregado] = useState(false);
  const [nuevoLugar, setNuevoLugar] = useState(null); // { para: "carga"|"descarga"|índice de parada, ...datos }
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [numero, setNumero] = useState("");
  const [extra, setExtra] = useState(borradorVacio);

  const cargarLugares = () => supabase.from("lugares").select("*").eq("activo", true).order("nombre").then(({ data }) => setLugares(data || []));
  useEffect(() => {
    supabase.from("plantas").select("id, nombre, domicilio, provincia, gps, contacto_nombre, contacto_telefono, horario_atencion, activa").eq("activa", true).order("nombre").then(({ data }) => setPlantas(data || []));
    cargarLugares();
    supabase.from("areas").select("id, nombre").eq("activa", true).order("nombre").then(({ data }) => setAreas(data || []));
    supabase.from("tipos_carga").select("id, nombre").eq("activo", true).order("nombre").then(({ data }) => setTipos(data || []));
    supabase.from("listas_contables").select("id, lista, nombre").eq("activo", true).order("nombre").then(({ data }) => setListas(data || []));
  }, []);

  // Editar: trae el pedido
  useEffect(() => {
    if (!editId) return;
    supabase.rpc("pedidos_internos_lista", { p_desde: "2000-01-01" }).then(({ data, error: e }) => {
      if (e) return setError(friendlyError(e));
      const x = (data || []).find((y) => y.id === editId);
      if (!x) return setError("No encontré el pedido.");
      if (!x.editable) setError(profile.rol === "solicitante" ? "Este pedido ya fue asignado a un transporte: los cambios pedíselos a Logística." : x.estado === "cancelado" ? "El pedido está cancelado." : "El pedido ya se entregó: solo el administrador lo puede modificar.");
      if (x.editable && x.pedido?.entrega_at) setAvisoEntregado(true);
      setNumero(x.numero);
      setF({ fecha_carga: x.fecha_carga || "", hora: x.hora || "", area_id: x.area_id || "", camiones: 1, tipo_carga_id: x.tipo_carga_id || "", kg: fmtAR(x.kg), bolsas: x.bolsas ?? "", pallets: x.pallets ?? "", tipo_unidad: x.tipo_unidad || "", traspaso: !!x.traspaso, comentarios: x.comentarios || "",
        departamentos: (x.departamentos || []).length ? x.departamentos.map((d) => ({ id: d.id, pct: fmtAR(d.pct) })) : [{ id: x.departamento_id || "", pct: "" }],
        clases: (x.clases || []).length ? x.clases.map((d) => ({ id: d.id, pct: fmtAR(d.pct) })) : [{ id: x.clase_id || "", pct: "" }],
        subsidiaria_id: x.subsidiaria_id || "", cuenta_id: x.cuenta_id || "", categoria_id: x.categoria_id || "" });
      setCarga({ ...vacioPunto, ref: refDe(x.carga_planta_id, x.carga_lugar_id), contacto: x.carga_contacto || "", telefono: x.carga_telefono || "" });
      setDescarga({ ...vacioPunto, ref: refDe(x.descarga_planta_id, x.descarga_lugar_id), contacto: x.descarga_contacto || "", telefono: x.descarga_telefono || "", detalle: x.descarga?.detalle || "" });
      setParadas((x.paradas_ids || []).map((p) => ({ ...vacioPunto, ref: refDe(p.planta_id, p.lugar_id), contacto: p.contacto || "", telefono: p.telefono || "", tipo: p.tipo || "descarga", bolsas: p.bolsas ?? "", kilos: fmtAR(p.kilos), detalle: p.detalle || "" })));
    });
  }, [editId, profile.rol]);

  const opciones = useMemo(() => [
    ...plantas.map((p) => ({ value: `p:${p.id}`, label: String(p.nombre).split("|")[0].trim(), sub: `Planta · ${String(p.nombre).split("|")[1]?.trim() || p.provincia || ""}`, buscar: p.nombre })),
    ...lugares.map((l) => ({ value: `l:${l.id}`, label: l.nombre, sub: `${tipoLugarLabel(l.tipo)} · ${[l.localidad, l.provincia].filter(Boolean).join(", ")}`, buscar: `${l.domicilio || ""} ${l.localidad || ""}` })),
  ], [plantas, lugares]);
  const datoDe = (ref) => {
    if (!ref) return null;
    const id = ref.slice(2);
    if (ref[0] === "p") { const p = plantas.find((x) => x.id === id); return p && { contacto: p.contacto_nombre, telefono: p.contacto_telefono, gps: p.gps, horario: p.horario_atencion, domicilio: p.domicilio }; }
    const l = lugares.find((x) => x.id === id); return l && { contacto: l.contacto, telefono: l.telefono, gps: l.gps, horario: l.horario, domicilio: [l.domicilio, l.localidad].filter(Boolean).join(" - ") };
  };
  const aIds = (pt) => ({ planta_id: pt.ref[0] === "p" ? pt.ref.slice(2) : null, lugar_id: pt.ref[0] === "l" ? pt.ref.slice(2) : null });

  const guardarLugar = async () => {
    setError("");
    const { para, ...datos } = nuevoLugar;
    const { data, error: e } = await supabase.rpc("crear_lugar", { p: datos });
    if (e) return setError(friendlyError(e));
    await cargarLugares();
    const ref = `l:${data}`;
    if (para === "carga") setCarga({ ...carga, ref }); else if (para === "descarga") setDescarga({ ...descarga, ref });
    else setParadas(paradas.map((p, i) => (i === para ? { ...p, ref } : p)));
    setNuevoLugar(null);
  };

  // Departamento / Clase: uno solo (100 %) o repartido; los % tienen que sumar 100
  const repartoOk = (arr, nombre) => {
    const xs = arr.filter((x) => x.id);
    if (!xs.length) return `Elegí ${nombre}.`;
    if (new Set(xs.map((x) => x.id)).size !== xs.length) return `${nombre}: hay uno repetido.`;
    if (xs.length === 1) return null;
    const tot = xs.reduce((a, x) => a + (Number(numAR(x.pct)) || 0), 0);
    return Math.abs(tot - 100) > 0.01 ? `${nombre}: los porcentajes suman ${String(Math.round(tot * 100) / 100).replace(".", ",")} % y tienen que sumar 100 %.` : null;
  };
  const repartoEnviar = (arr) => arr.filter((x) => x.id).map((x, _i, xs) => ({ id: x.id, pct: xs.length === 1 ? "100" : numAR(x.pct) }));

  const guardar = async () => {
    setError("");
    // Admin puede dejar Departamento / Clase vacíos: los completa el área después (migration_127)
    const vacio = (arr) => !arr.some((x) => x.id);
    const eR = (profile.rol === "admin" && vacio(f.departamentos) ? null : repartoOk(f.departamentos, "Departamento"))
      || (profile.rol === "admin" && vacio(f.clases) ? null : repartoOk(f.clases, "Clase"));
    if (eR) return setError(eR);
    // Ubicaciones cambiadas en los lugares: se guardan primero (quedan para los próximos pedidos)
    for (const pt of [carga, ...paradas, descarga]) {
      if (!String(pt.ref).startsWith("l:") || pt.gpsEdit === undefined) continue;
      const d0 = datoDe(pt.ref);
      if (String(pt.gpsEdit).trim() === String(d0?.gps || "").trim() || !String(pt.gpsEdit).trim()) continue;
      const { error: eU } = await supabase.rpc("actualizar_ubicacion_lugar", { p_lugar: pt.ref.slice(2), p_gps: pt.gpsEdit.trim() });
      if (eU) return setError(`Ubicación de ${lugares.find((l) => l.id === pt.ref.slice(2))?.nombre || "un lugar"}: ${friendlyError(eU)}`);
    }
    const c = aIds(carga), d = aIds(descarga);
    const p = {
      ...f, camiones: Number(f.camiones || 1), kg: numAR(f.kg),
      carga_planta_id: c.planta_id, carga_lugar_id: c.lugar_id, carga_contacto: carga.contacto, carga_telefono: carga.telefono,
      descarga_planta_id: d.planta_id, descarga_lugar_id: d.lugar_id, descarga_contacto: descarga.contacto, descarga_telefono: descarga.telefono, descarga_detalle: descarga.detalle,
      paradas: paradas.filter((x) => x.ref).map((x) => ({ ...aIds(x), contacto: x.contacto, telefono: x.telefono, tipo: x.tipo, bolsas: x.bolsas, kilos: x.kilos, detalle: x.detalle })),
      departamentos: repartoEnviar(f.departamentos), clases: repartoEnviar(f.clases),
    };
    if (!esLog) { delete p.area_id; delete p.cuenta_id; delete p.categoria_id; delete p.traspaso; }
    setGuardando(true);
    const { data, error: e } = editId ? await supabase.rpc("editar_pedido_interno", { p_id: editId, p }) : await supabase.rpc("crear_pedido_interno", { p });
    setGuardando(false);
    if (e) await cargarLugares();
    if (e) return setError(friendlyError(e));
    const nums = editId ? numero : (data || []).join(", ");
    // Detalle, instrucciones y adjuntos del pedido nuevo: se guardan en cada pedido creado
    if (!editId && borradorConDatos(extra)) {
      setGuardando(true);
      try {
        // La lista filtra por fecha de CREACIÓN (no de carga): se busca entre lo creado desde ayer.
        const ayer = new Date(Date.now() - 2 * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
        const { data: lst } = await supabase.rpc("pedidos_internos_lista", { p_desde: ayer });
        const nuevos = new Set((data || []).map(String));
        const ids = (lst || []).filter((y) => nuevos.has(String(y.numero)) || nuevos.has(String(y.id))).map((y) => y.id);
        if (!ids.length) throw new Error("no encontré el pedido creado");
        await guardarBorrador(ids, extra);
      } catch (x) {
        setGuardando(false);
        return setError(`El pedido ${nums} quedó creado, pero no se pudo guardar el detalle o los adjuntos (${x.message}). Abrilo desde la lista y cargalos ahí.`);
      }
      setGuardando(false);
    }
    router.push(esLog ? `/pedidos?tipo=interno&ok=${encodeURIComponent(nums)}` : `/solicitudes?ok=${encodeURIComponent(nums)}`);
  };

  // (función, no componente: así los campos no pierden el foco al escribir)
  // Reordenar el recorrido: la primera parada tiene que ser una carga y la última una descarga
  const recorrido = () => [{ ...carga, tipo: "carga" }, ...paradas, { ...descarga, tipo: "descarga" }];
  const puedeMover = (i, dir) => {
    const arr = recorrido(), j = i + dir;
    if (j < 0 || j >= arr.length) return false;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    return arr[0].tipo === "carga" && arr[arr.length - 1].tipo !== "carga";
  };
  const mover = (i, dir) => {
    if (!puedeMover(i, dir)) return;
    const arr = recorrido(), j = i + dir;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setCarga(arr[0]); setParadas(arr.slice(1, -1)); setDescarga(arr[arr.length - 1]);
  };
  const flechas = (i) => {
    const b = (dir, txt, t) => <button type="button" onClick={() => mover(i, dir)} disabled={!puedeMover(i, dir)} title={t} className="w-7 h-7 rounded border border-stone-300 bg-white text-[13px] text-stone-700 disabled:opacity-30 disabled:cursor-not-allowed">{txt}</button>;
    return <div className="flex gap-1">{b(-1, "↑", "Subir")}{b(1, "↓", "Bajar")}</div>;
  };
  const punto = ({ key, titulo, pt, set, para, quitar, pos }) => {
    const d = datoDe(pt.ref);
    return (
      <div key={key} className="rounded-md border border-stone-200 bg-white p-3 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-stone-800">{titulo}</span>
          <div className="ml-auto flex items-center gap-3">
            {quitar && <button type="button" onClick={quitar} className="text-[12px] text-stone-500 underline">Quitar</button>}
            {paradas.length > 0 && !f.traspaso && flechas(pos)}
          </div>
        </div>
        <BuscadorSelect value={pt.ref} onChange={(v) => (v === "__nuevo" ? setNuevoLugar({ para, nombre: "", tipo: "campo", domicilio: "", localidad: "", provincia: "", gps: "", contacto: "", telefono: "", horario: "" }) : set({ ...pt, ref: v }))} options={opciones} className={inp} placeholder="Buscar planta o lugar (nombre, localidad)…"
          extras={[{ value: "__nuevo", label: "+ No está en la lista: crear un lugar nuevo", alFinal: true }]} />
        {d && (d.domicilio || d.horario) && (
          <div className="text-[12px] text-stone-500">
            {d.domicilio && <div>{d.domicilio}</div>}
            {d.horario && <div>Horario: {d.horario}</div>}
          </div>
        )}
        {typeof para === "number" && (
          <div className="grid gap-2 grid-cols-2">
            <div><label className={lab}>Bolsas</label><input inputMode="numeric" value={pt.bolsas} onChange={(e) => set({ ...pt, bolsas: e.target.value.replace(/\D/g, "") })} className={inp} /></div>
            <div><label className={lab}>Kilos</label><input inputMode="decimal" value={pt.kilos} onChange={(e) => set({ ...pt, kilos: e.target.value.replace(/[^\d,]/g, "") })} className={inp} /></div>
          </div>
        )}
        {(typeof para === "number" || para === "descarga") && (
          <div><label className={lab}>{pt.tipo === "carga" && typeof para === "number" ? "Qué se carga acá" : "Qué se descarga acá"}</label>
            <input value={pt.detalle || ""} onChange={(e) => set({ ...pt, detalle: e.target.value })} placeholder="Ej.: 200 bolsas de semilla / 2 pallets de insumos" className={inp} /></div>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          <div><label className={lab}>Contacto</label><input value={pt.contacto} onChange={(e) => set({ ...pt, contacto: e.target.value })} placeholder={d?.contacto || "Nombre"} className={inp} /></div>
          <div><label className={lab}>Teléfono</label><input value={pt.telefono} onChange={(e) => set({ ...pt, telefono: e.target.value })} placeholder={d?.telefono || ""} className={inp} /></div>
          <div><label className={lab}>Ubicación (link de Maps){d?.gps && <a href={urlMaps(pt.gpsEdit !== undefined && pt.gpsEdit.trim() ? pt.gpsEdit : d.gps)} target="_blank" rel="noreferrer" className="ml-1.5 font-normal text-sky-700 underline">ver</a>}</label>
            {String(pt.ref).startsWith("l:")
              ? <input value={pt.gpsEdit !== undefined ? pt.gpsEdit : d?.gps || ""} onChange={(e) => set({ ...pt, gpsEdit: e.target.value })} placeholder="Pegá el link de Google Maps" className={`${inp} ${pt.gpsEdit !== undefined && pt.gpsEdit.trim() !== String(d?.gps || "").trim() ? "border-amber-400 bg-amber-50" : ""}`} />
              : <input value={d?.gps || ""} readOnly disabled placeholder={pt.ref ? "La carga Logística (Plantas)" : "Elegí el lugar"} className={`${inp} bg-stone-50 text-stone-500`} />}
          </div>
        </div>
        {pt.gpsEdit !== undefined && String(pt.ref).startsWith("l:") && pt.gpsEdit.trim() !== String(d?.gps || "").trim() && pt.gpsEdit.trim() && <div className="text-[11.5px] text-amber-800">La ubicación nueva queda guardada en el lugar para los próximos pedidos (y para los pedidos abiertos que van ahí).</div>}
        {d && !d.gps && !(pt.gpsEdit || "").trim() && <div className="text-[11.5px] text-amber-700">Este lugar no tiene ubicación de Maps (no entra en el cálculo de km).</div>}
        {d?.contacto && !pt.contacto && <div className="text-[11.5px] text-stone-400">Si lo dejás vacío va el contacto cargado del lugar.</div>}
      </div>
    );
  };
  const lista = (k) => listas.filter((x) => x.lista === k);
  // Departamento / Clase: uno o varios con porcentaje (suman 100 %)
  const reparto = (campo, listaK, titulo) => {
    const arr = f[campo];
    const setArr = (v) => setF({ ...f, [campo]: v });
    const varios = arr.length > 1;
    const tot = arr.reduce((a, x) => a + (Number(numAR(x.pct)) || 0), 0);
    return (
      <div className="space-y-1.5">
        <label className={lab}>{titulo} {profile.rol === "admin" ? <span className="font-normal text-stone-400">(si lo dejás vacío, lo completa el área)</span> : "*"}{varios && <span className={`ml-2 font-normal ${Math.abs(tot - 100) > 0.01 ? "text-red-700" : "text-emerald-700"}`}>suma {String(Math.round(tot * 100) / 100).replace(".", ",")} %</span>}</label>
        {arr.map((x, i) => (
          <div key={i} className="flex gap-1.5 items-center">
            <select value={x.id} onChange={(e) => setArr(arr.map((y, j) => (j === i ? { ...y, id: e.target.value } : y)))} className={inp}>
              <option value="">—</option>{lista(listaK).map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
            </select>
            {varios && <div className="relative w-24 shrink-0"><input inputMode="decimal" value={x.pct} onChange={(e) => setArr(arr.map((y, j) => (j === i ? { ...y, pct: e.target.value.replace(/[^\d,]/g, "") } : y)))} className={`${inp} pr-6 text-right`} /><span className="absolute right-2 top-2 text-stone-400 text-sm">%</span></div>}
            {varios && <button type="button" onClick={() => setArr(arr.filter((_, j) => j !== i))} title="Quitar" className="text-stone-400 hover:text-red-700 px-1">×</button>}
          </div>
        ))}
        <button type="button" onClick={() => setArr(arr.length === 1 ? [{ ...arr[0], pct: arr[0].pct || "" }, { id: "", pct: "" }] : [...arr, { id: "", pct: "" }])} className="text-[12px] text-sky-700 underline">+ Repartir con otro {titulo.toLowerCase()}</button>
      </div>
    );
  };

  return (
    <NavBar profile={profile}>
      <div className="max-w-3xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <header>
          <h1 className="text-[20px] sm:text-[22px] font-semibold text-stone-900">{editId ? `Modificar pedido ${numero}` : "Nuevo pedido de unidad"}</h1>
          <p className="text-stone-500 text-[13px]">Movimientos internos (no entregas a clientes). Logística lo confirma y lo asigna a un transporte; lo seguís en “Mis pedidos”.</p>
        </header>
        {avisoEntregado && <div className="text-[13px] rounded p-3 border bg-amber-50 border-amber-300 text-amber-900">Este pedido <b>ya se entregó</b>. Lo que cambies es para que el sistema refleje lo que pasó realmente: queda en el historial qué cambió, quién y cuándo. No se le vuelve a avisar al transporte.</div>}

        <section className="panel p-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className={lab}>Fecha de carga *</label><input type="date" min={editId ? undefined : hoyISO()} value={f.fecha_carga} onChange={(e) => setF({ ...f, fecha_carga: e.target.value })} className={inp} /></div>
            <div><label className={lab}>Hora (opcional)</label><input type="time" value={f.hora} onChange={(e) => setF({ ...f, hora: e.target.value })} className={inp} /></div>
            {esLog ? (
              <div><label className={lab}>Área que pide *</label>
                <select value={f.area_id} onChange={(e) => setF({ ...f, area_id: e.target.value })} className={inp}>
                  <option value="">Elegir…</option>{areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
                </select>
              </div>
            ) : !profile.area_id ? <div className="text-[12.5px] text-red-700 self-end">Tu usuario no tiene área asignada: pedile a Administración que te la asigne.</div> : null}
          </div>
        </section>

        <section className="panel p-4 space-y-3">
          <div className="text-[13px] font-semibold text-stone-800">Recorrido</div>
          {punto({ key: "c", titulo: "Carga *", pt: carga, set: setCarga, para: "carga", pos: 0 })}
          {esLog && (
            <label className="flex items-start gap-2 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-[13px]">
              <input type="checkbox" checked={f.traspaso} onChange={(e) => { setF({ ...f, traspaso: e.target.checked }); if (e.target.checked && carga.ref) setDescarga({ ...descarga, ref: carga.ref }); }} className="mt-0.5" />
              <span><b>Traspaso de stock</b>: carga y descarga en el mismo lugar (no se calculan km). Solo Logística.</span>
            </label>
          )}
          {paradas.map((p, i) => {
            const nDesc = paradas.slice(0, i + 1).filter((x) => x.tipo !== "carga").length;
            const nCarga = paradas.slice(0, i + 1).filter((x) => x.tipo === "carga").length + 1;
            return punto({ key: `p${i}`, titulo: p.tipo === "carga" ? `Carga ${nCarga}` : `Descarga ${nDesc}`, pt: p, set: (v) => setParadas(paradas.map((x, j) => (j === i ? v : x))), para: i, quitar: () => setParadas(paradas.filter((_, j) => j !== i)), pos: i + 1 });
          })}
          {punto({ key: "d", titulo: paradas.some((x) => x.tipo !== "carga") ? `Descarga ${paradas.filter((x) => x.tipo !== "carga").length + 1} (última) *` : "Descarga *", pt: descarga, set: setDescarga, para: "descarga", pos: paradas.length + 1 })}
          <div className="flex flex-wrap gap-4">
            <button type="button" onClick={() => setParadas([...paradas, { ...vacioPunto, tipo: "descarga" }])} className="text-[13px] text-sky-700 underline">+ Agregar otra descarga</button>
            <button type="button" onClick={() => setParadas([...paradas, { ...vacioPunto, tipo: "carga" }])} className="text-[13px] text-sky-700 underline">+ Agregar otra carga en el camino</button>
          </div>
          <div className="text-[11.5px] text-stone-500">El camión hace el recorrido en este orden, de arriba hacia abajo. Con ↑ ↓ cambiás el orden de las paradas (siempre empieza con una carga y termina con una descarga).</div>

          <div className="border-t border-stone-200 pt-3 text-[13px] font-semibold text-stone-800">Mercadería</div>
        {nuevoLugar && (
          <section className="panel p-4 space-y-3 border-sky-300">
            <div className="font-semibold text-[14px]">Lugar nuevo</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className={lab}>Nombre *</label><input value={nuevoLugar.nombre} onChange={(e) => setNuevoLugar({ ...nuevoLugar, nombre: e.target.value.toUpperCase() })} className={inp} /></div>
              <div><label className={lab}>Tipo</label><select value={nuevoLugar.tipo} onChange={(e) => setNuevoLugar({ ...nuevoLugar, tipo: e.target.value })} className={inp}>{TIPOS_LUGAR.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></div>
              <div><label className={lab}>Dirección</label><input value={nuevoLugar.domicilio} onChange={(e) => setNuevoLugar({ ...nuevoLugar, domicilio: e.target.value.toUpperCase() })} placeholder="Ruta, km, calle…" className={inp} /></div>
              <div><label className={lab}>Localidad *</label><input value={nuevoLugar.localidad} onChange={(e) => setNuevoLugar({ ...nuevoLugar, localidad: e.target.value.toUpperCase() })} className={inp} /></div>
              <div><label className={lab}>Provincia</label><select value={nuevoLugar.provincia} onChange={(e) => setNuevoLugar({ ...nuevoLugar, provincia: e.target.value })} className={inp}><option value="">—</option>{PROVINCIAS.map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
              <div><label className={lab}>Ubicación (link de Google Maps)</label><input value={nuevoLugar.gps} onChange={(e) => setNuevoLugar({ ...nuevoLugar, gps: e.target.value })} placeholder="https://maps.app.goo.gl/…" className={inp} /></div>
              <div><label className={lab}>Contacto</label><input value={nuevoLugar.contacto} onChange={(e) => setNuevoLugar({ ...nuevoLugar, contacto: e.target.value })} className={inp} /></div>
              <div><label className={lab}>Teléfono</label><input value={nuevoLugar.telefono} onChange={(e) => setNuevoLugar({ ...nuevoLugar, telefono: e.target.value })} className={inp} /></div>
              <div className="sm:col-span-2"><label className={lab}>Horario</label><input value={nuevoLugar.horario} onChange={(e) => setNuevoLugar({ ...nuevoLugar, horario: e.target.value })} placeholder="Ej.: lunes a viernes de 8 a 17" className={inp} /></div>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={guardarLugar} className="px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px]">Guardar lugar</button>
              <button type="button" onClick={() => setNuevoLugar(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
            </div>
          </section>
        )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2"><label className={lab}>Tipo de carga *</label>
              <select value={f.tipo_carga_id} onChange={(e) => setF({ ...f, tipo_carga_id: e.target.value })} className={inp}>
                <option value="">Elegir…</option>{tipos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><label className={lab}>Tipo de unidad *</label>
              <select value={f.tipo_unidad} onChange={(e) => setF({ ...f, tipo_unidad: e.target.value })} className={inp}>
                <option value="">Elegir…</option>
                <OpcionesTipoUnidad actual={f.tipo_unidad} />
              </select>
            </div>
            {!editId && <div><label className={lab}>Cantidad de camiones</label><input type="number" min={1} max={30} value={f.camiones} onChange={(e) => setF({ ...f, camiones: e.target.value })} className={inp} /></div>}
            <div><label className={lab}>Kg</label><input inputMode="decimal" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value.replace(/[^\d,]/g, "") })} placeholder="Ej.: 28000" className={inp} /></div>
            <div><label className={lab}>Bolsas</label><input inputMode="numeric" value={f.bolsas} onChange={(e) => setF({ ...f, bolsas: e.target.value.replace(/\D/g, "") })} className={inp} /></div>
            <div><label className={lab}>Pallets</label><input inputMode="numeric" value={f.pallets} onChange={(e) => setF({ ...f, pallets: e.target.value.replace(/\D/g, "") })} className={inp} /></div>
            <div className="sm:col-span-3"><label className={lab}>Comentarios</label><textarea rows={2} value={f.comentarios} onChange={(e) => setF({ ...f, comentarios: e.target.value })} className={inp} /></div>
          </div>
          {Number(f.camiones) > 1 && <div className="text-[12.5px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-2 py-1">Se van a crear {f.camiones} pedidos iguales (uno por camión).</div>}
        </section>

        {editId ? <PedidoExtra piId={editId} /> : <PedidoExtra borrador={extra} onBorrador={setExtra} />}

        <section className="panel p-4 space-y-3">
          <div className="text-[13px] font-semibold text-stone-800">Datos contables</div>
          <div className="grid gap-3 sm:grid-cols-2">
            {reparto("departamentos", "departamento", "Departamento")}
            {reparto("clases", "clase", "Clase")}
            <div><label className={lab}>Subsidiaria *</label>
              <select value={f.subsidiaria_id} onChange={(e) => setF({ ...f, subsidiaria_id: e.target.value })} className={inp}>
                <option value="">—</option>{lista("subsidiaria").map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
              </select>
            </div>
            {esLog && ["categoria", "cuenta"].map((k) => (
              <div key={k}><label className={lab}>{k === "cuenta" ? "Cuenta" : "Categoría"} (Logística · obligatoria para confirmar)</label>
                <select value={f[`${k}_id`]} onChange={(e) => setF({ ...f, [`${k}_id`]: e.target.value })} className={inp}>
                  <option value="">—</option>{lista(k).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </div>
            ))}
          </div>
        </section>

        <div className="text-[12px] text-stone-500">* Obligatorios. La hora es opcional.{esLog ? "" : " La categoría y la cuenta contable las completa Logística."}</div>
        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        <div className="flex gap-2">
          <button disabled={guardando} onClick={guardar} className="px-4 py-2.5 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{guardando ? "Guardando…" : editId ? "Guardar cambios" : "Enviar pedido"}</button>
          <button onClick={() => router.back()} className="px-4 py-2.5 text-[14px] text-stone-500">Volver</button>
        </div>
      </div>
    </NavBar>
  );
}
