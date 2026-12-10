"use client";
// Calculadora de fletes (Admin, Logística y solicitante). Se cotiza sobre el tipo de equipo, sin transporte.
// Recorrido: plantas, lugares o links de Maps en el orden en que se cargan → km por ruta (solo ida), editables.
// El solicitante ve un solo precio; Admin y Logística ven también el detalle. El Admin define equipos y tarifas.
import { useEffect, useMemo, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { coordsDe, kmTramos, linkRecorrido } from "@/lib/rutas";
import { fmtNum, friendlyError, norm } from "@/lib/util";

export default function CalculadoraPage() {
  return <AuthGuard roles={["admin", "logistica", "solicitante"]}>{(profile) => <Calculadora profile={profile} />}</AuthGuard>;
}

const pesos = (v) => `$ ${Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const aNum = (v) => String(v ?? "").replace(/\./g, "").replace(",", ".").trim();
const lab = "block text-[11.5px] text-stone-500 mb-0.5";
const inp = "border border-stone-300 rounded-md px-2 py-1.5 text-[13.5px] bg-white w-full";
let sec = 0;
const puntoVacio = () => ({ id: ++sec, texto: "" });

function Calculadora({ profile }) {
  const esAdmin = profile.rol === "admin", ve = profile.rol === "admin" || profile.rol === "logistica";
  const [lugares, setLugares] = useState([]);
  const [equipos, setEquipos] = useState([]);
  const [puntos, setPuntos] = useState([puntoVacio(), puntoVacio()]);
  const [tramos, setTramos] = useState(null); // {km:[...], estimado, faltan:[idx]}
  const [calc, setCalc] = useState(false);
  const [kmMano, setKmMano] = useState("");
  const [f, setF] = useState({ equipo: "", kg: "", camiones: "1" });
  const [res, setRes] = useState(null);
  const [msg, setMsg] = useState("");
  const [config, setConfig] = useState(false);

  const cargarEquipos = () => supabase.rpc("calc_equipos_lista").then(({ data, error }) => { if (error) setMsg(/calc_equipos/.test(error.message || "") ? "Falta correr migration_104.sql en Supabase." : friendlyError(error)); setEquipos(data || []); });
  useEffect(() => {
    Promise.all([
      supabase.from("plantas").select("id, nombre, domicilio, provincia, gps").eq("activa", true).order("nombre"),
      supabase.from("lugares").select("id, nombre, localidad, provincia, gps").eq("activo", true).order("nombre"),
    ]).then(([p, l]) => setLugares([
      ...(p.data || []).map((x) => ({ k: `p:${x.id}`, nombre: String(x.nombre).split("|")[0].trim(), det: x.provincia || "", gps: x.gps, tipo: "Planta" })),
      ...(l.data || []).map((x) => ({ k: `l:${x.id}`, nombre: x.nombre, det: [x.localidad, x.provincia].filter(Boolean).join(", "), gps: x.gps, tipo: "Lugar" })),
    ]));
    cargarEquipos();
  }, []);

  const etiqueta = (x) => `${x.nombre}${x.det ? ` · ${x.det}` : ""}`;
  const lugarDe = (t) => lugares.find((x) => etiqueta(x) === t || norm(x.nombre) === norm(t));
  const gpsDe = (t) => { const l = lugarDe(t); return l ? l.gps : t; };

  // Km por ruta en el orden cargado
  const firma = puntos.map((p) => gpsDe(p.texto)).join("|");
  useEffect(() => {
    const ps = puntos.filter((p) => p.texto.trim());
    setRes(null);
    if (ps.length < 2) { setTramos(null); return; }
    let vivo = true;
    setCalc(true);
    (async () => {
      const cs = await Promise.all(ps.map((p) => coordsDe(gpsDe(p.texto)).catch(() => null)));
      const faltan = cs.map((c, i) => (c ? null : i)).filter((x) => x != null);
      if (faltan.length) { if (vivo) { setTramos({ km: [], faltan, coords: cs }); setCalc(false); } return; }
      const r = await kmTramos(cs);
      if (vivo) { setTramos({ km: r.tramos, estimado: r.estimado, faltan: [], coords: cs }); setCalc(false); }
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma, lugares.length]);

  const kmRuta = tramos && !tramos.faltan.length ? Math.round(tramos.km.reduce((a, b) => a + b, 0)) : null;
  const km = kmMano !== "" ? Number(aNum(kmMano)) : kmRuta;
  const ps = puntos.filter((p) => p.texto.trim());

  const set = (id, texto) => setPuntos(puntos.map((p) => (p.id === id ? { ...p, texto } : p)));
  const mover = (i, d) => { const a = [...puntos]; [a[i], a[i + d]] = [a[i + d], a[i]]; setPuntos(a); };
  const calcular = async () => {
    setMsg(""); setRes(null);
    if (!f.equipo) return setMsg("Elegí el tipo de equipo.");
    if (!km || km <= 0) return setMsg("Faltan los km: cargá al menos dos puntos con ubicación o escribí los km.");
    const kg = aNum(f.kg);
    if (kg !== "" && isNaN(Number(kg))) return setMsg("Kg: escribí solo números.");
    const { data, error } = await supabase.rpc("calcular_flete", { p_equipo: f.equipo, p_km: km, p_kg: kg === "" ? null : Number(kg), p_camiones: Math.max(1, parseInt(f.camiones, 10) || 1) });
    if (error) return setMsg(friendlyError(error));
    setRes(data);
  };

  return (
    <NavBar profile={profile}>
      <div className="max-w-3xl mx-auto px-3 md:px-6 py-4 md:py-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-semibold text-stone-900">Calculadora de fletes</h1>
          {esAdmin && <button onClick={() => setConfig(!config)} className="ml-auto px-3 py-1.5 rounded-md border border-stone-300 bg-white text-[13px]">{config ? "Cerrar equipos y tarifas" : "⚙ Equipos y tarifas"}</button>}
        </div>
        <p className="text-[13px] text-stone-500">Costo estimado del flete según el tipo de equipo y los km del recorrido (solo ida). Es una referencia: el costo final depende del transporte asignado.</p>
        {config && <ConfigEquipos onCambio={cargarEquipos} />}

        <section className="rounded-lg border border-stone-200 bg-white p-4 space-y-3">
          <div className="text-[14px] font-semibold text-stone-800">1. Recorrido</div>
          <p className="text-[12.5px] text-stone-500">Elegí plantas o lugares, o pegá links de Google Maps. El recorrido se arma en este orden.</p>
          <datalist id="calc-lugares">{lugares.map((x) => <option key={x.k} value={etiqueta(x)}>{x.tipo}</option>)}</datalist>
          <div className="space-y-2">
            {puntos.map((p, i) => {
              const l = p.texto.trim() ? lugarDe(p.texto) : null;
              const idx = ps.indexOf(p);
              const sinUbic = tramos?.faltan?.includes(idx);
              return (
                <div key={p.id} className="flex items-start gap-2">
                  <span className={`mt-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white ${i === 0 ? "bg-sky-700" : i === puntos.length - 1 ? "bg-emerald-700" : "bg-stone-500"}`}>{i + 1}</span>
                  <div className="flex-1">
                    <input list="calc-lugares" value={p.texto} onChange={(e) => set(p.id, e.target.value)} placeholder={i === 0 ? "Origen: planta, lugar o link de Maps" : "Planta, lugar o link de Maps"} className={inp} />
                    <div className="text-[11.5px] mt-0.5">
                      {sinUbic ? <span className="text-red-700">{l ? `${l.tipo} sin ubicación cargada: pegá el link de Maps.` : "No se reconoce: elegí de la lista o pegá un link de Maps."}</span>
                        : l ? <span className="text-stone-500">{l.tipo}</span>
                        : p.texto.trim() ? <span className="text-stone-500">Link / coordenadas</span> : null}
                      {tramos?.km?.[idx - 1] != null && idx > 0 && <span className="text-stone-500"> · {fmtNum(Math.round(tramos.km[idx - 1]))} km desde el anterior</span>}
                    </div>
                  </div>
                  <div className="flex gap-1 pt-1">
                    <button type="button" disabled={i === 0} onClick={() => mover(i, -1)} className="w-7 h-7 rounded border border-stone-300 bg-white text-[13px] disabled:opacity-30" title="Subir">↑</button>
                    <button type="button" disabled={i === puntos.length - 1} onClick={() => mover(i, 1)} className="w-7 h-7 rounded border border-stone-300 bg-white text-[13px] disabled:opacity-30" title="Bajar">↓</button>
                    <button type="button" disabled={puntos.length <= 2} onClick={() => setPuntos(puntos.filter((x) => x.id !== p.id))} className="w-7 h-7 rounded border border-stone-300 bg-white text-[13px] text-stone-500 disabled:opacity-30" title="Quitar">✕</button>
                  </div>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={() => setPuntos([...puntos, puntoVacio()])} className="text-[13px] text-emerald-800 underline">+ Agregar otro punto</button>
          <div className="rounded-md bg-stone-50 border border-stone-200 px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13.5px]">
            <span>Km por ruta: <b>{calc ? "calculando…" : kmRuta != null ? `${fmtNum(kmRuta)} km` : "—"}</b>{tramos?.estimado && <span className="text-amber-700 text-[12px]"> (estimado en línea recta)</span>}</span>
            {tramos?.coords && !tramos.faltan.length && <a href={linkRecorrido(tramos.coords)} target="_blank" rel="noreferrer" className="text-[12.5px] text-sky-700 underline">Ver recorrido en Maps</a>}
            <label className="flex items-center gap-1.5 ml-auto text-[12.5px] text-stone-600">Km a mano <input value={kmMano} onChange={(e) => { setKmMano(e.target.value); setRes(null); }} inputMode="numeric" placeholder="opcional" className="border border-stone-300 rounded-md px-2 py-1 w-24 text-right" /></label>
          </div>
        </section>

        <section className="rounded-lg border border-stone-200 bg-white p-4 space-y-3">
          <div className="text-[14px] font-semibold text-stone-800">2. Carga</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div><label className={lab}>Tipo de equipo *</label><select value={f.equipo} onChange={(e) => { setF({ ...f, equipo: e.target.value }); setRes(null); }} className={inp}><option value="">Elegí…</option>{equipos.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select></div>
            <div><label className={lab}>Kg (opcional)</label><input value={f.kg} onChange={(e) => { setF({ ...f, kg: e.target.value }); setRes(null); }} inputMode="decimal" placeholder="Ej. 28000" className={`${inp} text-right`} /></div>
            <div><label className={lab}>Cantidad de camiones</label><input value={f.camiones} onChange={(e) => { setF({ ...f, camiones: e.target.value.replace(/\D/g, "") }); setRes(null); }} inputMode="numeric" className={`${inp} text-right`} /></div>
          </div>
          {!equipos.length && !msg && <div className="text-[12.5px] text-amber-700">Todavía no hay equipos para cotizar.{esAdmin ? " Cargalos en ⚙ Equipos y tarifas." : " Avisale a Logística."}</div>}
          <button onClick={calcular} disabled={calc} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">Calcular flete</button>
          {msg && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
        </section>

        {res && (
          <section className="rounded-lg border-2 border-emerald-600 bg-emerald-50/60 p-4 space-y-1">
            <div className="text-[13px] text-emerald-900">{res.equipo} · {fmtNum(res.km)} km{res.camiones > 1 ? ` · ${res.camiones} camiones` : ""}</div>
            <div className="text-[28px] font-bold text-stone-900">{pesos(res.neto)} <span className="text-[15px] font-medium text-stone-600">+ IVA</span></div>
            <div className="text-[13.5px] text-stone-700">Total con IVA: <b>{pesos(res.total)}</b></div>
            {ve && res.detalle && (
              <div className="text-[12.5px] text-stone-600 pt-1 border-t border-emerald-200 mt-2">
                {res.detalle.modo === "tarifario" ? `${res.detalle.tarifario}: ${pesos(res.detalle.valor)}/tn × ${Number(res.detalle.aforo_tn).toLocaleString("es-AR", { maximumFractionDigits: 2 })} tn (aforo mín. ${res.detalle.aforo_min ?? "—"} tn)`
                  : `${res.detalle.tarifario ? `${res.detalle.tarifario}: ` : ""}${res.detalle.modo === "km" ? `${pesos(res.detalle.valor)}/km × ${fmtNum(res.km)} km` : `importe fijo ${pesos(res.detalle.valor)}`}`}
                {Number(res.detalle.descuento_pct) > 0 ? ` · descuento ${res.detalle.descuento_pct} %` : ""}{res.camiones > 1 ? ` · × ${res.camiones} camiones` : ""}
              </div>
            )}
          </section>
        )}
      </div>
    </NavBar>
  );
}

// ---------- Admin: equipos y tarifas ----------
function ConfigEquipos({ onCambio }) {
  const [filas, setFilas] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [tarifarios, setTarifarios] = useState([]);
  const [tarifas, setTarifas] = useState([]);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState("");
  const cargar = async () => {
    const [e, t, r, ta] = await Promise.all([
      supabase.from("calc_equipos").select("*"),
      supabase.from("tipos_unidad").select("id, nombre, orden, activo").order("orden").order("nombre"),
      supabase.from("tarifarios").select("id, nombre").order("nombre"),
      supabase.from("tarifas").select("id, nombre, modo, valor, activa, vigente_desde").order("nombre"),
    ]);
    if (e.error) return setMsg(friendlyError(e.error));
    setFilas(e.data || []); setTipos(t.data || []); setTarifarios(r.data || []); setTarifas(ta.data || []);
  };
  useEffect(() => { cargar(); }, []);
  const nom = (id, xs) => xs.find((x) => x.id === id)?.nombre || "—";
  const libres = useMemo(() => tipos.filter((t) => t.activo && !filas.some((f) => f.tipo_unidad_id === t.id)), [tipos, filas]);

  const guardar = async () => {
    setMsg("");
    const d = edit;
    if (!d.tipo_unidad_id) return setMsg("Elegí el tipo de equipo.");
    if (d.modo === "tarifario" && !d.tarifario_id) return setMsg("Elegí el tarifario.");
    if (d.modo !== "tarifario" && !d.tarifa_id && aNum(d.valor) === "") return setMsg(d.modo === "km" ? "Elegí una tarifa por km o escribí el $ por km." : "Elegí una tarifa fija o escribí el importe.");
    const n = (v) => (aNum(v) === "" ? null : Number(aNum(v)));
    const fila = { tipo_unidad_id: d.tipo_unidad_id, modo: d.modo, tarifario_id: d.modo === "tarifario" ? d.tarifario_id : null, tarifa_id: d.modo !== "tarifario" && d.tarifa_id ? d.tarifa_id : null, valor: d.modo === "tarifario" || d.tarifa_id ? null : n(d.valor), aforo_tn: d.modo === "tarifario" ? n(d.aforo_tn) : null, descuento_pct: n(d.descuento_pct) || 0, activo: d.activo, updated_at: new Date().toISOString() };
    if ([fila.valor, fila.aforo_tn, fila.descuento_pct].some((x) => x != null && isNaN(x))) return setMsg("Escribí solo números en importes, aforo y descuento.");
    const { error } = d.id ? await supabase.from("calc_equipos").update(fila).eq("id", d.id) : await supabase.from("calc_equipos").insert(fila);
    if (error) return setMsg(friendlyError(error));
    setEdit(null); cargar(); onCambio();
  };
  const borrar = async (id) => { const { error } = await supabase.from("calc_equipos").delete().eq("id", id); if (error) return setMsg(friendlyError(error)); setEdit(null); cargar(); onCambio(); };

  const tarifaDe = (id) => tarifas.find((t) => t.id === id);
  const descr = (f) => {
    if (f.modo === "tarifario") return `${nom(f.tarifario_id, tarifarios)} · aforo mín. ${f.aforo_tn ?? "—"} tn` + (Number(f.descuento_pct) ? ` · desc. ${f.descuento_pct} %` : "");
    const t = f.tarifa_id ? tarifaDe(f.tarifa_id) : null;
    const v = t ? t.valor : f.valor;
    return (t ? `${t.nombre}${t.activa ? "" : " (INACTIVA)"} · ` : "") + (f.modo === "km" ? `${pesos(v)} por km` : `${pesos(v)} por viaje`) + (Number(f.descuento_pct) ? ` · desc. ${f.descuento_pct} %` : "");
  };
  return (
    <section className="rounded-lg border border-violet-200 bg-violet-50/40 p-4 space-y-3">
      <div className="flex items-center gap-2"><div className="text-[14px] font-semibold text-violet-900">Equipos y tarifas (solo Admin)</div><button onClick={() => setEdit({ modo: "tarifario", tipo_unidad_id: "", tarifario_id: "", tarifa_id: "", valor: "", aforo_tn: "", descuento_pct: "", activo: true })} disabled={!libres.length} className="ml-auto px-3 py-1 rounded-md border border-violet-600 text-violet-800 bg-white text-[12.5px] disabled:opacity-50">+ Equipo</button></div>
      <p className="text-[12px] text-stone-500">Los equipos salen de Administración → Tipos de unidad. Tarifario: $/tn del km más cercano × el mayor entre el aforo mínimo y los kg. $ por km o fijo: elegí una de las tarifas activas (se usa su valor actual) o escribí el valor. El solicitante solo ve el nombre del equipo y el precio final.</p>
      <div className="rounded-md border border-stone-200 bg-white divide-y divide-stone-100">
        {!filas.length && <div className="px-3 py-3 text-[13px] text-stone-500">Todavía no hay equipos.</div>}
        {filas.map((f) => <button key={f.id} onClick={() => setEdit({ ...f, tarifa_id: f.tarifa_id || "", valor: f.valor ?? "", aforo_tn: f.aforo_tn ?? "", descuento_pct: f.descuento_pct ?? "" })} className={`w-full text-left px-3 py-2 text-[13px] hover:bg-violet-50 ${f.activo ? "" : "text-stone-400"}`}><b>{nom(f.tipo_unidad_id, tipos)}</b> <span className="text-stone-600">· {descr(f)}</span>{!f.activo && " · inactivo"}</button>)}
      </div>
      {edit && (
        <div className="rounded-md border border-stone-300 bg-white p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[13px]">
          <div className="col-span-2"><label className={lab}>Tipo de equipo</label><select value={edit.tipo_unidad_id} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, tipo_unidad_id: e.target.value })} className={inp}><option value="">Elegí…</option>{(edit.id ? tipos.filter((t) => t.id === edit.tipo_unidad_id) : libres).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></div>
          <div className="col-span-2"><label className={lab}>Cómo se calcula</label><select value={edit.modo} onChange={(e) => setEdit({ ...edit, modo: e.target.value, tarifa_id: "" })} className={inp}><option value="tarifario">Tarifario por km ($/tn × aforo)</option><option value="km">$ por km</option><option value="fijo">Importe fijo por viaje</option></select></div>
          {edit.modo === "tarifario" ? <>
            <div className="col-span-2"><label className={lab}>Tarifario</label><select value={edit.tarifario_id || ""} onChange={(e) => setEdit({ ...edit, tarifario_id: e.target.value })} className={inp}><option value="">Elegí…</option>{tarifarios.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></div>
            <div><label className={lab}>Aforo mínimo (tn)</label><input value={edit.aforo_tn} onChange={(e) => setEdit({ ...edit, aforo_tn: e.target.value })} inputMode="decimal" placeholder="Ej. 28" className={`${inp} text-right`} /></div>
          </> : <>
            <div className="col-span-2"><label className={lab}>{edit.modo === "km" ? "Tarifa por km" : "Tarifa fija"} (activas)</label><select value={edit.tarifa_id || ""} onChange={(e) => setEdit({ ...edit, tarifa_id: e.target.value })} className={inp}><option value="">Escribir el valor a mano</option>{tarifas.filter((t) => t.modo === edit.modo && (t.activa || t.id === edit.tarifa_id)).map((t) => <option key={t.id} value={t.id}>{t.nombre} · {pesos(t.valor)}{edit.modo === "km" ? "/km" : ""}{t.activa ? "" : " (inactiva)"}</option>)}</select></div>
            {!edit.tarifa_id && <div><label className={lab}>{edit.modo === "km" ? "$ por km" : "$ por viaje"}</label><input value={edit.valor} onChange={(e) => setEdit({ ...edit, valor: e.target.value })} inputMode="decimal" className={`${inp} text-right`} /></div>}
          </>}
          <div><label className={lab}>Descuento %</label><input value={edit.descuento_pct} onChange={(e) => setEdit({ ...edit, descuento_pct: e.target.value })} inputMode="decimal" placeholder="0" className={`${inp} text-right`} /></div>
          <label className="col-span-2 sm:col-span-4 flex items-center gap-1.5"><input type="checkbox" checked={edit.activo} onChange={(e) => setEdit({ ...edit, activo: e.target.checked })} /> Activo (aparece en la calculadora)</label>
          <div className="col-span-2 sm:col-span-4 flex gap-2">
            <button onClick={guardar} className="px-3 py-1.5 rounded-md bg-violet-700 text-white text-[13px]">Guardar</button>
            <button onClick={() => setEdit(null)} className="px-3 py-1.5 rounded-md border border-stone-300 text-[13px]">Cancelar</button>
            {edit.id && <button onClick={() => borrar(edit.id)} className="ml-auto text-[12.5px] text-red-700 underline">Quitar equipo</button>}
          </div>
        </div>
      )}
      {msg && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
    </section>
  );
}
