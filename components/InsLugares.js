"use client";
// Insumos agronómicos › Maestros: dónde se aplica.
// - Campos con lotes (Agronomía operativa, Producción soja): cada lote, en cada campaña, con su reparto fijo en %.
// - Localidades (Testing, Agronomía localidades): sin lotes ni reparto; la imputación sale del cultivo de la campaña.
import { useEffect, useMemo, useState } from "react";
import CrudTable from "@/components/CrudTable";
import { confirmar } from "@/lib/confirmar";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError } from "@/lib/util";

const inp = "border border-stone-300 rounded px-2 py-2 md:py-1.5 text-[16px] md:text-sm w-full bg-white"; // 16px en celular: evita el zoom al tocar
const alEditor = () => setTimeout(() => document.getElementById("ins-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
const btnP = "px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13.5px] font-medium disabled:opacity-50";
const btnS = "px-3 py-1.5 rounded-md border border-stone-300 text-[13.5px] bg-white hover:bg-stone-50 disabled:opacity-50";
const num = (v) => Number(String(v ?? "").replace(",", "."));
const fmt = (n) => String(Math.round(Number(n || 0) * 100) / 100).replace(".", ",");
const filaImp = () => ({ departamento_id: "", clase_id: "", porcentaje: "" });

// Maestros que usan las dos pantallas
function useMaestros() {
  const [m, setM] = useState({ campanias: [], areas: [], cultivos: [], deps: [], clases: [], subs: [], reglas: [], listo: false, error: "" });
  const cargar = async () => {
    const [c, a, cu, lc, rg] = await Promise.all([
      supabase.from("ins_campanias").select("id, nombre, activa").order("nombre", { ascending: false }),
      supabase.from("ins_areas").select("id, nombre, activa").order("nombre"),
      supabase.from("ins_cultivos").select("id, nombre, activo").order("nombre"),
      supabase.from("listas_contables").select("id, lista, nombre, activo").in("lista", ["departamento", "clase", "subsidiaria"]).order("nombre"),
      supabase.from("ins_imputacion_cultivo").select("cultivo_id, departamento_id, clase_id"),
    ]);
    const err = [c, a, cu, lc, rg].find((x) => x.error);
    const l = lc.data || [];
    setM({ campanias: c.data || [], areas: a.data || [], cultivos: cu.data || [], deps: l.filter((x) => x.lista === "departamento"), clases: l.filter((x) => x.lista === "clase"), subs: l.filter((x) => x.lista === "subsidiaria"), reglas: rg.data || [], listo: true, error: err ? friendlyError(err.error) : "" });
  };
  useEffect(() => { cargar(); }, []);
  const nom = (lista, id) => m[lista].find((x) => x.id === id)?.nombre || "—";
  return { m, nom, recargar: cargar };
}

function Areas({ valor, onChange, areas }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {areas.filter((a) => a.activa || valor.includes(a.id)).map((a) => (
        <label key={a.id} className="flex items-center gap-1.5 text-[13.5px]">
          <input type="checkbox" checked={valor.includes(a.id)} onChange={(e) => onChange(e.target.checked ? [...valor, a.id] : valor.filter((x) => x !== a.id))} /> {a.nombre}
        </label>
      ))}
    </div>
  );
}

function Campo({ label, children, className = "" }) {
  return <label className={`text-[13px] ${className}`}><span className="block text-stone-500 mb-1">{label}</span>{children}</label>;
}

// Campaña, área, búsqueda, copiar campaña y avisos (arriba de las dos pantallas)
function Barra({ m, nom, camp, setCamp, area, setArea, busca, setBusca, nuevo, nuevoTxt, msg, setMsg, ok, setOk }) {
  const [copia, setCopia] = useState(null);
  const copiar = async () => {
    if (!copia) return setMsg("Elegí la campaña a la que querés copiar.");
    const desde = nom("campanias", camp), hasta = nom("campanias", copia);
    if (!(await confirmar(`¿Copiar a la campaña ${hasta} todos los lotes y localidades activos de la ${desde}?\n\nSe copian con su cultivo, superficie, subsidiaria y reparto; después cambiás lo que haga falta. Lo que ya esté cargado en la ${hasta} no se toca.`))) return;
    const { data, error } = await supabase.rpc("ins_copiar_campania", { p_desde: camp, p_hasta: copia });
    if (error) return setMsg(friendlyError(error));
    setOk(`Copié ${data} lote${data === 1 ? "" : "s"} / localidad${data === 1 ? "" : "es"} a la campaña ${hasta}.`);
    setCopia(null);
    setCamp(copia);
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Campo label="Campaña">
          <select value={camp} onChange={(e) => setCamp(e.target.value)} className={inp + " min-w-[110px]"}>
            {!m.campanias.length && <option value="">—</option>}
            {m.campanias.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.activa ? "" : " (inactiva)"}</option>)}
          </select>
        </Campo>
        <Campo label="Área">
          <select value={area} onChange={(e) => setArea(e.target.value)} className={inp + " min-w-[160px]"}>
            <option value="">Todas</option>
            {m.areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
          </select>
        </Campo>
        <Campo label="Buscar" className="flex-1 min-w-[160px]"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nombre" className={inp} /></Campo>
        <button onClick={nuevo} className={btnP}>{nuevoTxt}</button>
        <button onClick={() => { setCopia(""); setMsg(""); setOk(""); }} disabled={!camp} className={btnS}>Copiar a otra campaña</button>
      </div>
      {copia !== null && (
        <div className="rounded-lg border border-stone-200 bg-white p-3 flex flex-wrap items-center gap-2 text-[13.5px]">
          <span>Copiar lotes y localidades activos de la <b>{nom("campanias", camp)}</b> a la campaña</span>
          <select value={copia} onChange={(e) => setCopia(e.target.value)} className={inp + " w-auto"}>
            <option value="">Elegí…</option>
            {m.campanias.filter((c) => c.id !== camp).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <button onClick={copiar} className={btnP}>Copiar</button>
          <button onClick={() => setCopia(null)} className={btnS}>Cancelar</button>
          {m.campanias.length < 2 && <span className="text-stone-500">Primero creá la campaña nueva en la pestaña Campañas.</span>}
        </div>
      )}
      {(msg || m.error) && <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-[13.5px] text-red-800">{msg || m.error}</div>}
      {ok && <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-[13.5px] text-emerald-900">{ok}</div>}
    </>
  );
}

// Datos de campaña: cultivo, superficie, subsidiaria y activo
function DatosCampania({ v, set, m }) {
  return (
    <>
      <Campo label="Campaña">
        <select value={v.campania_id} onChange={(e) => set("campania_id", e.target.value)} className={inp}>
          {m.campanias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </Campo>
      <Campo label="Cultivo">
        <select value={v.cultivo_id} onChange={(e) => set("cultivo_id", e.target.value)} className={inp}>
          <option value="">Elegí…</option>
          {m.cultivos.filter((c) => c.activo || c.id === v.cultivo_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </Campo>
      <Campo label="Superficie (ha)"><input value={v.superficie_ha} onChange={(e) => set("superficie_ha", e.target.value)} inputMode="decimal" placeholder="12" className={inp} /></Campo>
      <Campo label="Subsidiaria">
        <select value={v.subsidiaria_id} onChange={(e) => set("subsidiaria_id", e.target.value)} className={inp}>
          <option value="">Elegí…</option>
          {m.subs.filter((s) => s.activo || s.id === v.subsidiaria_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
        </select>
      </Campo>
      <label className="flex items-center gap-2 text-[13.5px] sm:mt-5"><input type="checkbox" checked={v.activo} onChange={(e) => set("activo", e.target.checked)} /> Activo en esta campaña (los operarios lo pueden elegir)</label>
    </>
  );
}

const versionVacia = (m, camp) => ({ id: null, campania_id: camp, cultivo_id: "", superficie_ha: "", subsidiaria_id: m.subs.length === 1 ? m.subs[0].id : "", activo: true });
const versionDe = (v) => ({ id: v.id, campania_id: v.campania_id, cultivo_id: v.cultivo_id, superficie_ha: String(v.superficie_ha).replace(".", ","), subsidiaria_id: v.subsidiaria_id, activo: v.activo });
const SELECT = "id, nombre, tipo, areas, activo, lotes:ins_lotes(id, nombre, activo, versiones:ins_lote_campanias(id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo, imputaciones:ins_lote_imputaciones(departamento_id, clase_id, porcentaje)))";

function useLugares(tipo) {
  const { m, nom, recargar } = useMaestros();
  const [camp, setCamp] = useState("");
  const [area, setArea] = useState("");
  const [busca, setBusca] = useState("");
  const [lista, setLista] = useState(null);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => { if (!camp && m.campanias.length) setCamp((m.campanias.find((x) => x.activa) || m.campanias[0]).id); }, [m.campanias, camp]);
  const cargar = async () => {
    const { data, error } = await supabase.from("ins_campos").select(SELECT).eq("tipo", tipo);
    if (error) setMsg(friendlyError(error));
    setLista((data || []).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true })));
  };
  useEffect(() => { cargar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const vis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista || []).filter((c) => (!area || (c.areas || []).includes(area)) && (!q || c.nombre.toLowerCase().includes(q) || (c.lotes || []).some((l) => l.nombre.toLowerCase().includes(q))));
  }, [lista, area, busca]);
  return { m, nom, recargar, camp, setCamp, area, setArea, busca, setBusca, lista, vis, cargar, msg, setMsg, ok, setOk };
}

// ═════════ Campos con lotes ═════════
export function InsCampos() {
  const L = useLugares("campo");
  const { m, nom, camp, vis, lista, setMsg, setOk } = L;
  const [campoEd, setCampoEd] = useState(null);
  const [loteEd, setLoteEd] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const abrirCampo = (c) => { alEditor(); setMsg(""); setOk(""); setLoteEd(null); setCampoEd(c ? { id: c.id, nombre: c.nombre, areas: c.areas || [], activo: c.activo } : { id: null, nombre: "", areas: L.area ? [L.area] : [], activo: true }); };
  const guardarCampo = async () => {
    setMsg(""); setGuardando(true);
    const { error } = await supabase.rpc("ins_guardar_campo", { p: { ...campoEd, tipo: "campo" } });
    setGuardando(false);
    if (error) return setMsg(friendlyError(error));
    setOk(campoEd.id ? "Campo actualizado." : "Campo creado. Ahora cargale sus lotes con “+ Lote”.");
    setCampoEd(null); L.cargar();
  };

  const abrirLote = (campo, lote, ver) => {
    alEditor(); setMsg(""); setOk(""); setCampoEd(null);
    setLoteEd({ campo, lote_id: lote?.id || null, lote_nombre: lote?.nombre || "", ...(ver ? versionDe(ver) : versionVacia(m, camp)), imputaciones: ver ? (ver.imputaciones || []).map((i) => ({ ...i, porcentaje: String(i.porcentaje).replace(".", ",") })) : [filaImp()] });
  };
  const setL = (k, v) => setLoteEd((e) => ({ ...e, [k]: v }));
  const setImp = (i, k, v) => setLoteEd((e) => ({ ...e, imputaciones: e.imputaciones.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const suma = loteEd ? loteEd.imputaciones.reduce((a, x) => a + (num(x.porcentaje) || 0), 0) : 0;
  const sumaOk = Math.abs(suma - 100) < 0.001;
  const guardarLote = async () => {
    setMsg("");
    if (!sumaOk) return setMsg(`Los porcentajes tienen que sumar 100 % (ahora suman ${fmt(suma)} %).`);
    setGuardando(true);
    const e = loteEd;
    const { error } = await supabase.rpc("ins_guardar_lote", { p: { id: e.id, campo_id: e.campo.id, lote_id: e.lote_id, lote_nombre: e.lote_nombre, campania_id: e.campania_id, cultivo_id: e.cultivo_id, superficie_ha: num(e.superficie_ha) || null, subsidiaria_id: e.subsidiaria_id, activo: e.activo, imputaciones: e.imputaciones.map((x) => ({ departamento_id: x.departamento_id, clase_id: x.clase_id, porcentaje: num(x.porcentaje) || null })) } });
    setGuardando(false);
    if (error) return setMsg(friendlyError(error));
    setOk(e.id ? "Lote actualizado. El reparto nuevo rige desde ahora." : "Lote guardado.");
    setLoteEd(null);
    if (e.campania_id !== camp) L.setCamp(e.campania_id);
    L.cargar();
  };

  return (
    <div className="space-y-4">
      <p className="text-[13.5px] text-stone-600">Campos de <b>Agronomía operativa</b> y <b>Producción soja</b>. Cada campo tiene sus lotes y cada lote, en cada campaña, su cultivo, superficie, subsidiaria y el <b>reparto fijo en %</b> por departamento y clase (suma 100 %). El operario elige el campo, después el lote, y nunca ve el reparto. Si cambiás el reparto, rige desde ese momento.</p>
      <Barra {...L} nuevo={() => abrirCampo(null)} nuevoTxt="+ Nuevo campo" />

      {campoEd && (
        <div id="ins-editor" className="rounded-lg border border-emerald-300 bg-white p-4 space-y-3 scroll-mt-20">
          <div className="font-semibold text-stone-900">{campoEd.id ? "Editar campo" : "Nuevo campo"}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Campo label="Nombre del campo"><input value={campoEd.nombre} onChange={(e) => setCampoEd((x) => ({ ...x, nombre: e.target.value.toUpperCase() }))} placeholder="LA ESPERANZA" className={inp} /></Campo>
            <label className="flex items-center gap-2 text-[13.5px] sm:mt-5"><input type="checkbox" checked={campoEd.activo} onChange={(e) => setCampoEd((x) => ({ ...x, activo: e.target.checked }))} /> Activo</label>
          </div>
          <div><div className="text-[13px] text-stone-500 mb-1">Áreas que lo usan</div><Areas valor={campoEd.areas} onChange={(v) => setCampoEd((x) => ({ ...x, areas: v }))} areas={m.areas} /></div>
          <div className="flex justify-end gap-2"><button onClick={() => setCampoEd(null)} className={btnS}>Cancelar</button><button onClick={guardarCampo} disabled={guardando} className={btnP}>{guardando ? "Guardando…" : "Guardar"}</button></div>
        </div>
      )}

      {loteEd && (
        <div id="ins-editor" className="rounded-lg border border-emerald-300 bg-white p-4 space-y-3 scroll-mt-20">
          <div className="font-semibold text-stone-900">{loteEd.lote_id ? "Lote" : "Nuevo lote"} · campo {loteEd.campo.nombre}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Campo label="Nombre del lote"><input value={loteEd.lote_nombre} onChange={(e) => setL("lote_nombre", e.target.value.toUpperCase())} placeholder="LOTE 7" className={inp} /></Campo>
            <DatosCampania v={loteEd} set={setL} m={m} />
          </div>
          {loteEd.lote_id && <div className="text-[12.5px] text-stone-500 -mt-1">Si cambiás el nombre del lote, cambia en todas las campañas.</div>}
          <div>
            <div className="text-[13px] font-medium text-stone-700 mb-1">Reparto contable</div>
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-stone-500"><th className="py-1 pr-2 font-medium">Departamento</th><th className="py-1 pr-2 font-medium">Clase</th><th className="py-1 pr-2 font-medium w-24 text-right">%</th><th className="w-8" /></tr></thead>
              <tbody>
                {loteEd.imputaciones.map((x, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-2"><select value={x.departamento_id} onChange={(e) => setImp(i, "departamento_id", e.target.value)} className={inp}><option value="">Elegí…</option>{m.deps.filter((d) => d.activo || d.id === x.departamento_id).map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select></td>
                    <td className="py-1 pr-2"><select value={x.clase_id} onChange={(e) => setImp(i, "clase_id", e.target.value)} className={inp}><option value="">Elegí…</option>{m.clases.filter((d) => d.activo || d.id === x.clase_id).map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select></td>
                    <td className="py-1 pr-2"><input value={x.porcentaje} onChange={(e) => setImp(i, "porcentaje", e.target.value)} inputMode="decimal" className={inp + " text-right"} /></td>
                    <td className="py-1 text-center">{loteEd.imputaciones.length > 1 && <button onClick={() => setL("imputaciones", loteEd.imputaciones.filter((_, j) => j !== i))} aria-label="Quitar" className="text-stone-400 hover:text-red-600 text-lg leading-none">×</button>}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1"><button onClick={() => setL("imputaciones", [...loteEd.imputaciones, filaImp()])} className="text-emerald-700 text-[13px] hover:underline">+ Agregar imputación</button></td>
                  <td className="py-1 pr-2 text-right font-medium">Total</td>
                  <td className={`py-1 pr-2 text-right font-semibold ${sumaOk ? "text-emerald-700" : "text-red-700"}`}>{fmt(suma)} %</td>
                  <td />
                </tr>
              </tbody>
            </table>
            {sumaOk && <div className="text-[12.5px] text-stone-500 mt-1">Ejemplo: si se aplican 10 L en este lote, se imputan {loteEd.imputaciones.map((x) => `${fmt(num(x.porcentaje) / 10)} L a ${nom("deps", x.departamento_id)} / ${nom("clases", x.clase_id)}`).join(" y ")}.</div>}
          </div>
          <div className="flex justify-end gap-2"><button onClick={() => setLoteEd(null)} className={btnS}>Cancelar</button><button onClick={guardarLote} disabled={guardando} className={btnP}>{guardando ? "Guardando…" : "Guardar"}</button></div>
        </div>
      )}

      {lista === null ? <div className="text-stone-400 text-[13.5px] py-6 text-center">Cargando…</div> : !vis.length ? (
        <div className="text-stone-400 text-[13.5px] py-6 text-center bg-white rounded-lg border border-stone-200">No hay campos cargados{L.area || L.busca ? " con ese filtro" : ""}.</div>
      ) : vis.map((c) => {
        const filas = (c.lotes || []).map((l) => ({ l, v: (l.versiones || []).find((v) => v.campania_id === camp) })).sort((a, b) => a.l.nombre.localeCompare(b.l.nombre, "es", { numeric: true }));
        const ha = filas.reduce((a, f) => a + Number(f.v?.superficie_ha || 0), 0);
        return (
          <div key={c.id} className={`bg-white rounded-lg border border-stone-200 overflow-hidden ${c.activo ? "" : "opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-stone-50 border-b border-stone-200">
              <span className="font-semibold text-stone-900">{c.nombre}</span>
              {!c.activo && <span className="text-[12px] text-stone-500">(inactivo)</span>}
              {(c.areas || []).map((a) => <span key={a} className="text-[11.5px] px-2 py-0.5 rounded bg-stone-200 text-stone-700">{nom("areas", a)}</span>)}
              <span className="ml-auto text-[13px] text-stone-500 w-full md:w-auto">{fmt(ha)} ha en {nom("campanias", camp)}</span>
              <button onClick={() => abrirCampo(c)} className="px-2 py-1 text-xs border border-stone-300 rounded bg-white hover:bg-stone-50">Editar campo</button>
              <button onClick={() => abrirLote(c, null, null)} className="px-2 py-1 text-xs rounded bg-emerald-700 text-white">+ Lote</button>
            </div>
            {/* Celular: una tarjeta por lote */}
            <div className="md:hidden divide-y divide-stone-100">
              {!filas.length && <div className="px-3 py-3 text-[13.5px] text-stone-400">Todavía no tiene lotes.</div>}
              {filas.map(({ l, v }) => (
                <button key={l.id} onClick={() => abrirLote(c, l, v)} className={`w-full text-left px-3 py-3 active:bg-stone-50 ${v && !v.activo ? "text-stone-400" : ""}`}>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[15px]">{l.nombre}</span>
                    {v && !v.activo && <span className="text-[12px]">(inactivo)</span>}
                    <span className="ml-auto text-[13px] text-emerald-700 font-medium">{v ? "Editar ›" : "Cargar ›"}</span>
                  </div>
                  {v ? (
                    <>
                      <div className="text-[13.5px] text-stone-700 mt-0.5">{nom("cultivos", v.cultivo_id)} · {fmt(v.superficie_ha)} ha · {nom("subs", v.subsidiaria_id)}</div>
                      <div className="text-[12.5px] text-stone-500 mt-0.5">{(v.imputaciones || []).map((i) => `${nom("deps", i.departamento_id)} / ${nom("clases", i.clase_id)} ${fmt(i.porcentaje)} %`).join(" · ") || "—"}</div>
                    </>
                  ) : <div className="text-[13px] text-amber-700 mt-0.5">Sin datos en la campaña {nom("campanias", camp)}</div>}
                </button>
              ))}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13.5px]">
                <thead className="text-left text-stone-500"><tr><th className="px-3 py-1.5 font-medium">Lote</th><th className="px-3 py-1.5 font-medium">Cultivo</th><th className="px-3 py-1.5 font-medium text-right">Ha</th><th className="px-3 py-1.5 font-medium">Subsidiaria</th><th className="px-3 py-1.5 font-medium">Reparto (departamento / clase)</th><th className="px-3 py-1.5 font-medium">Activo</th><th /></tr></thead>
                <tbody className="divide-y divide-stone-100">
                  {!filas.length && <tr><td colSpan={7} className="px-3 py-3 text-stone-400">Todavía no tiene lotes.</td></tr>}
                  {filas.map(({ l, v }) => (
                    <tr key={l.id} className={v && !v.activo ? "text-stone-400" : ""}>
                      <td className="px-3 py-1.5 font-medium">{l.nombre}</td>
                      {v ? (
                        <>
                          <td className="px-3 py-1.5">{nom("cultivos", v.cultivo_id)}</td>
                          <td className="px-3 py-1.5 text-right">{fmt(v.superficie_ha)}</td>
                          <td className="px-3 py-1.5">{nom("subs", v.subsidiaria_id)}</td>
                          <td className="px-3 py-1.5">{(v.imputaciones || []).map((i) => `${nom("deps", i.departamento_id)} / ${nom("clases", i.clase_id)} ${fmt(i.porcentaje)} %`).join(" · ") || "—"}</td>
                          <td className="px-3 py-1.5">{v.activo ? "Sí" : "No"}</td>
                        </>
                      ) : <td colSpan={5} className="px-3 py-1.5 text-amber-700">Sin datos en la campaña {nom("campanias", camp)}</td>}
                      <td className="px-3 py-1.5 text-right"><button onClick={() => abrirLote(c, l, v)} className="px-2 py-1 text-xs border border-stone-300 rounded hover:bg-stone-50">{v ? "Editar" : "Cargar"}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ═════════ Localidades ═════════
export function InsLocalidades() {
  const L = useLugares("localidad");
  const { m, nom, camp, vis, lista, setMsg, setOk } = L;
  const [ed, setEd] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const regla = (cultivo) => m.reglas.find((r) => r.cultivo_id === cultivo);

  const abrir = (c) => {
    alEditor(); setMsg(""); setOk("");
    const v = c ? (c.lotes || []).flatMap((l) => l.versiones || []).find((x) => x.campania_id === camp) : null;
    setEd({ campo_id: c?.id || null, nombre: c?.nombre || "", areas: c?.areas || (L.area ? [L.area] : []), campo_activo: c ? c.activo : true, ...(v ? versionDe(v) : versionVacia(m, camp)) });
  };
  const set = (k, v) => setEd((e) => ({ ...e, [k]: v }));
  const guardar = async () => {
    setMsg(""); setGuardando(true);
    const { data: id, error } = await supabase.rpc("ins_guardar_campo", { p: { id: ed.campo_id, nombre: ed.nombre, tipo: "localidad", areas: ed.areas, activo: ed.campo_activo } });
    if (error) { setGuardando(false); return setMsg(friendlyError(error)); }
    const { error: e2 } = await supabase.rpc("ins_guardar_lote", { p: { id: ed.id, campo_id: id, campania_id: ed.campania_id, cultivo_id: ed.cultivo_id, superficie_ha: num(ed.superficie_ha) || null, subsidiaria_id: ed.subsidiaria_id, activo: ed.activo } });
    setGuardando(false);
    if (e2) { L.cargar(); setEd((x) => ({ ...x, campo_id: id })); return setMsg(`La localidad quedó guardada, pero no sus datos de campaña: ${friendlyError(e2)}`); }
    setOk("Localidad guardada.");
    setEd(null);
    if (ed.campania_id !== camp) L.setCamp(ed.campania_id);
    L.cargar();
  };

  return (
    <div className="space-y-4">
      <p className="text-[13.5px] text-stone-600">Localidades de <b>Testing</b> y <b>Agronomía localidades</b>: no tienen lotes ni reparto. En cada campaña llevan cultivo, superficie y subsidiaria, y la imputación sale del <b>cultivo</b> (tabla de abajo). Una localidad puede ser de varias áreas. Si no tiene cultivo cargado en la campaña, no se le van a poder cargar consumos.</p>
      <Barra {...L} nuevo={() => abrir(null)} nuevoTxt="+ Nueva localidad" />

      {ed && (
        <div id="ins-editor" className="rounded-lg border border-emerald-300 bg-white p-4 space-y-3 scroll-mt-20">
          <div className="font-semibold text-stone-900">{ed.campo_id ? "Editar localidad" : "Nueva localidad"}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Campo label="Localidad"><input value={ed.nombre} onChange={(e) => set("nombre", e.target.value.toUpperCase())} placeholder="VENADO TUERTO" className={inp} /></Campo>
            <label className="flex items-center gap-2 text-[13.5px] sm:mt-5 sm:col-span-2"><input type="checkbox" checked={ed.campo_activo} onChange={(e) => set("campo_activo", e.target.checked)} /> Localidad activa</label>
          </div>
          <div><div className="text-[13px] text-stone-500 mb-1">Áreas que la usan</div><Areas valor={ed.areas} onChange={(v) => set("areas", v)} areas={m.areas} /></div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-stone-100"><DatosCampania v={ed} set={set} m={m} /></div>
          {ed.cultivo_id && <div className={`text-[12.5px] ${regla(ed.cultivo_id) ? "text-stone-500" : "text-amber-700"}`}>{regla(ed.cultivo_id) ? `Imputación: ${nom("deps", regla(ed.cultivo_id).departamento_id)} / ${nom("clases", regla(ed.cultivo_id).clase_id)} (100 %).` : `Falta cargar la imputación para ${nom("cultivos", ed.cultivo_id)} en la tabla de abajo.`}</div>}
          <div className="flex justify-end gap-2"><button onClick={() => setEd(null)} className={btnS}>Cancelar</button><button onClick={guardar} disabled={guardando} className={btnP}>{guardando ? "Guardando…" : "Guardar"}</button></div>
        </div>
      )}

      {/* Celular: una tarjeta por localidad */}
      <div className="md:hidden bg-white rounded-lg border border-stone-200 divide-y divide-stone-100">
        {lista === null ? <div className="px-3 py-6 text-center text-stone-400 text-[13.5px]">Cargando…</div> : !vis.length ? <div className="px-3 py-6 text-center text-stone-400 text-[13.5px]">No hay localidades cargadas{L.area || L.busca ? " con ese filtro" : ""}.</div> : vis.map((c) => {
          const v = (c.lotes || []).flatMap((l) => l.versiones || []).find((x) => x.campania_id === camp);
          const r = v && regla(v.cultivo_id);
          return (
            <button key={c.id} onClick={() => abrir(c)} className={`w-full text-left px-3 py-3 active:bg-stone-50 ${!c.activo || (v && !v.activo) ? "text-stone-400" : ""}`}>
              <div className="flex items-center gap-2"><span className="font-semibold text-[15px]">{c.nombre}</span><span className="ml-auto text-[13px] text-emerald-700 font-medium">{v ? "Editar ›" : "Cargar ›"}</span></div>
              <div className="text-[12.5px] text-stone-500">{(c.areas || []).map((a) => nom("areas", a)).join(" · ")}</div>
              {v ? (
                <>
                  <div className="text-[13.5px] text-stone-700 mt-0.5">{nom("cultivos", v.cultivo_id)} · {fmt(v.superficie_ha)} ha · {nom("subs", v.subsidiaria_id)}</div>
                  <div className={`text-[12.5px] mt-0.5 ${r ? "text-stone-500" : "text-amber-700"}`}>{r ? `${nom("deps", r.departamento_id)} / ${nom("clases", r.clase_id)}` : "Falta la imputación del cultivo"}</div>
                </>
              ) : <div className="text-[13px] text-amber-700 mt-0.5">Sin datos en la campaña {nom("campanias", camp)}</div>}
            </button>
          );
        })}
      </div>

      <div className="hidden md:block bg-white rounded-lg border border-stone-200 overflow-x-auto">
        <table className="w-full text-[13.5px]">
          <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="px-3 py-2 font-medium">Localidad</th><th className="px-3 py-2 font-medium">Áreas</th><th className="px-3 py-2 font-medium">Cultivo</th><th className="px-3 py-2 font-medium text-right">Ha</th><th className="px-3 py-2 font-medium">Subsidiaria</th><th className="px-3 py-2 font-medium">Imputación</th><th className="px-3 py-2 font-medium">Activa</th><th /></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {lista === null ? <tr><td colSpan={8} className="px-3 py-6 text-center text-stone-400">Cargando…</td></tr> : !vis.length ? <tr><td colSpan={8} className="px-3 py-6 text-center text-stone-400">No hay localidades cargadas{L.area || L.busca ? " con ese filtro" : ""}.</td></tr> : vis.map((c) => {
              const v = (c.lotes || []).flatMap((l) => l.versiones || []).find((x) => x.campania_id === camp);
              const r = v && regla(v.cultivo_id);
              return (
                <tr key={c.id} className={!c.activo || (v && !v.activo) ? "text-stone-400" : ""}>
                  <td className="px-3 py-2 font-medium">{c.nombre}</td>
                  <td className="px-3 py-2">{(c.areas || []).map((a) => nom("areas", a)).join(", ")}</td>
                  {v ? (
                    <>
                      <td className="px-3 py-2">{nom("cultivos", v.cultivo_id)}</td>
                      <td className="px-3 py-2 text-right">{fmt(v.superficie_ha)}</td>
                      <td className="px-3 py-2">{nom("subs", v.subsidiaria_id)}</td>
                      <td className={`px-3 py-2 ${r ? "" : "text-amber-700"}`}>{r ? `${nom("deps", r.departamento_id)} / ${nom("clases", r.clase_id)}` : "Falta la imputación del cultivo"}</td>
                      <td className="px-3 py-2">{c.activo && v.activo ? "Sí" : "No"}</td>
                    </>
                  ) : <td colSpan={5} className="px-3 py-2 text-amber-700">Sin datos en la campaña {nom("campanias", camp)}</td>}
                  <td className="px-3 py-2 text-right"><button onClick={() => abrir(c)} className="px-2 py-1 text-xs border border-stone-300 rounded hover:bg-stone-50">{v ? "Editar" : "Cargar"}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="pt-2">
        <h2 className="text-[16px] font-semibold text-stone-900 mb-2">Imputación de localidades por cultivo</h2>
        {m.listo && (
          <CrudTable table="ins_imputacion_cultivo" orderBy="created_at" canDelete onChange={L.recargar}
            help="Todo lo que se aplique en una localidad se imputa 100 % al departamento y clase de su cultivo en esa campaña (aplique Testing o Agronomía localidades). Una fila por cultivo."
            columns={[
              { key: "cultivo_id", label: "Cultivo", type: "select", options: m.cultivos.map((x) => ({ value: x.id, label: x.nombre })) },
              { key: "departamento_id", label: "Departamento", type: "select", options: m.deps.map((x) => ({ value: x.id, label: x.nombre })) },
              { key: "clase_id", label: "Clase", type: "select", options: m.clases.map((x) => ({ value: x.id, label: x.nombre })) },
            ]} />
        )}
      </div>
    </div>
  );
}
