"use client";
// Insumos agronómicos › Maestros › Lotes: cada campo con su versión por campaña (cultivo, superficie,
// subsidiaria y reparto por departamento / clase). El reparto lo ven solo Logística y Administración.
import { useEffect, useMemo, useState } from "react";
import { confirmar } from "@/lib/confirmar";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError } from "@/lib/util";

const inp = "border border-stone-300 rounded px-2 py-1.5 text-sm w-full bg-white";
const num = (v) => Number(String(v ?? "").replace(",", "."));
const fmt = (n) => String(Math.round(Number(n || 0) * 100) / 100).replace(".", ",");
const nuevaFila = () => ({ departamento_id: "", clase_id: "", porcentaje: "" });

export default function InsLotes() {
  const [maestros, setMaestros] = useState({ campanias: [], areas: [], cultivos: [], campos: [], deps: [], clases: [], subs: [] });
  const [camp, setCamp] = useState("");
  const [area, setArea] = useState("");
  const [busca, setBusca] = useState("");
  const [lotes, setLotes] = useState(null);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [copia, setCopia] = useState(null); // campaña destino al copiar

  const cargarMaestros = async () => {
    const [c, a, cu, ca, lc] = await Promise.all([
      supabase.from("ins_campanias").select("id, nombre, activa").order("nombre", { ascending: false }),
      supabase.from("ins_areas").select("id, nombre, activa").order("nombre"),
      supabase.from("ins_cultivos").select("id, nombre, activo").order("nombre"),
      supabase.from("ins_campos").select("id, nombre, area_id, activo").order("nombre"),
      supabase.from("listas_contables").select("id, lista, nombre, activo").in("lista", ["departamento", "clase", "subsidiaria"]).order("nombre"),
    ]);
    const err = [c, a, cu, ca, lc].find((x) => x.error);
    if (err) setMsg(friendlyError(err.error));
    const l = lc.data || [];
    const m = { campanias: c.data || [], areas: a.data || [], cultivos: cu.data || [], campos: ca.data || [], deps: l.filter((x) => x.lista === "departamento"), clases: l.filter((x) => x.lista === "clase"), subs: l.filter((x) => x.lista === "subsidiaria") };
    setMaestros(m);
    setCamp((v) => v || (m.campanias.find((x) => x.activa) || m.campanias[0])?.id || "");
  };
  useEffect(() => { cargarMaestros(); }, []);

  const cargarLotes = async () => {
    if (!camp) { setLotes([]); return; }
    setLotes(null);
    const { data, error } = await supabase.from("ins_lotes")
      .select("id, campo_id, campania_id, cultivo_id, superficie_ha, subsidiaria_id, activo, campo:ins_campos(id, nombre, area_id), imputaciones:ins_lote_imputaciones(departamento_id, clase_id, porcentaje)")
      .eq("campania_id", camp);
    if (error) setMsg(friendlyError(error));
    setLotes((data || []).sort((a, b) => (a.campo?.nombre || "").localeCompare(b.campo?.nombre || "", "es", { numeric: true })));
  };
  useEffect(() => { cargarLotes(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [camp]);

  const nom = (lista, id) => maestros[lista].find((x) => x.id === id)?.nombre || "—";
  const vis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lotes || []).filter((l) => (!area || l.campo?.area_id === area) && (!q || (l.campo?.nombre || "").toLowerCase().includes(q)));
  }, [lotes, area, busca]);
  const haTotal = vis.reduce((a, l) => a + Number(l.superficie_ha || 0), 0);

  const abrirNuevo = () => { setOk(""); setMsg(""); setEdit({ id: null, campo_id: "", campo_nombre: "", area_id: area || "", campania_id: camp, cultivo_id: "", superficie_ha: "", subsidiaria_id: maestros.subs.length === 1 ? maestros.subs[0].id : "", activo: true, imputaciones: [nuevaFila()] }); };
  const abrir = (l) => { setOk(""); setMsg(""); setEdit({ id: l.id, campo_id: l.campo_id, campo_nombre: "", area_id: l.campo?.area_id || "", campania_id: l.campania_id, cultivo_id: l.cultivo_id, superficie_ha: String(l.superficie_ha).replace(".", ","), subsidiaria_id: l.subsidiaria_id, activo: l.activo, imputaciones: (l.imputaciones || []).map((i) => ({ ...i, porcentaje: String(i.porcentaje).replace(".", ",") })) }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  const setImp = (i, k, v) => setEdit((e) => ({ ...e, imputaciones: e.imputaciones.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const suma = edit ? edit.imputaciones.reduce((a, x) => a + (num(x.porcentaje) || 0), 0) : 0;
  const sumaOk = Math.abs(suma - 100) < 0.001;

  const guardar = async () => {
    setMsg(""); setOk("");
    if (!edit.campo_id && !edit.campo_nombre.trim()) return setMsg("Elegí un lote existente o escribí el nombre del lote nuevo.");
    if (!edit.campo_id && !edit.area_id) return setMsg("Elegí el área del lote.");
    if (!sumaOk) return setMsg(`Los porcentajes tienen que sumar 100 % (ahora suman ${fmt(suma)} %).`);
    setGuardando(true);
    const { error } = await supabase.rpc("ins_guardar_lote", {
      p: {
        id: edit.id, campo_id: edit.campo_id || null, campo_nombre: edit.campo_nombre, area_id: edit.area_id, campania_id: edit.campania_id,
        cultivo_id: edit.cultivo_id, superficie_ha: num(edit.superficie_ha) || null, subsidiaria_id: edit.subsidiaria_id, activo: edit.activo,
        imputaciones: edit.imputaciones.map((x) => ({ departamento_id: x.departamento_id, clase_id: x.clase_id, porcentaje: num(x.porcentaje) || null })),
      },
    });
    setGuardando(false);
    if (error) return setMsg(friendlyError(error));
    setOk(edit.id ? "Lote actualizado. El reparto nuevo rige desde ahora." : "Lote guardado.");
    setEdit(null);
    if (edit.campania_id !== camp) setCamp(edit.campania_id);
    await cargarMaestros();
    cargarLotes();
  };

  const alternarActivo = async (l) => {
    const { error } = await supabase.from("ins_lotes").update({ activo: !l.activo, updated_at: new Date().toISOString() }).eq("id", l.id);
    if (error) return setMsg(friendlyError(error));
    cargarLotes();
  };

  const copiar = async () => {
    const desde = nom("campanias", camp), hasta = nom("campanias", copia);
    if (!copia || copia === camp) return setMsg("Elegí la campaña a la que querés copiar los lotes.");
    if (!(await confirmar(`¿Copiar los lotes activos de la campaña ${desde} a la ${hasta}?\n\nSe copian con su cultivo, superficie, subsidiaria y reparto; después cambiás lo que haga falta. Los lotes que ya estén en la ${hasta} no se tocan.`))) return;
    const { data, error } = await supabase.rpc("ins_copiar_campania", { p_desde: camp, p_hasta: copia });
    if (error) return setMsg(friendlyError(error));
    setOk(`Copié ${data} lote${data === 1 ? "" : "s"} a la campaña ${hasta}.`);
    setCopia(null);
    setCamp(copia);
  };

  const camposArea = maestros.campos.filter((c) => !edit?.area_id || c.area_id === edit.area_id);
  const sinBase = !maestros.campanias.length || !maestros.areas.length || !maestros.cultivos.length;

  return (
    <div className="space-y-4">
      <p className="text-[13.5px] text-stone-600">Cada lote / campo es de un área y tiene una versión por campaña: cultivo, superficie, subsidiaria y el reparto en % por departamento y clase (suma 100 %). Los operarios eligen el lote y nunca ven el reparto. Si cambiás el reparto, rige desde ese momento: lo ya cargado conserva el suyo. Las localidades se cargan como lotes.</p>
      {sinBase && <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] text-amber-900">Antes de cargar lotes, cargá al menos un área, una campaña y un cultivo.</div>}

      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[13px]"><span className="block text-stone-500 mb-1">Campaña</span>
          <select value={camp} onChange={(e) => setCamp(e.target.value)} className={inp + " min-w-[110px]"}>
            {!maestros.campanias.length && <option value="">—</option>}
            {maestros.campanias.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.activa ? "" : " (inactiva)"}</option>)}
          </select>
        </label>
        <label className="text-[13px]"><span className="block text-stone-500 mb-1">Área</span>
          <select value={area} onChange={(e) => setArea(e.target.value)} className={inp + " min-w-[160px]"}>
            <option value="">Todas</option>
            {maestros.areas.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
          </select>
        </label>
        <label className="text-[13px] flex-1 min-w-[160px]"><span className="block text-stone-500 mb-1">Buscar</span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nombre del lote" className={inp} />
        </label>
        <button onClick={abrirNuevo} disabled={sinBase} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13.5px] font-medium disabled:opacity-50">+ Nuevo lote</button>
        <button onClick={() => { setCopia(""); setMsg(""); setOk(""); }} disabled={!camp} className="px-3 py-1.5 rounded-md border border-stone-300 text-[13.5px] disabled:opacity-50">Copiar a otra campaña</button>
      </div>

      {copia !== null && (
        <div className="rounded-lg border border-stone-200 bg-white p-3 flex flex-wrap items-center gap-2 text-[13.5px]">
          <span>Copiar los lotes activos de la <b>{nom("campanias", camp)}</b> a la campaña</span>
          <select value={copia} onChange={(e) => setCopia(e.target.value)} className={inp + " w-auto"}>
            <option value="">Elegí…</option>
            {maestros.campanias.filter((c) => c.id !== camp).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <button onClick={copiar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white font-medium">Copiar</button>
          <button onClick={() => setCopia(null)} className="px-3 py-1.5 rounded-md border border-stone-300">Cancelar</button>
          {maestros.campanias.length < 2 && <span className="text-stone-500">Primero creá la campaña nueva en la pestaña Campañas.</span>}
        </div>
      )}

      {msg && <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-[13.5px] text-red-800">{msg}</div>}
      {ok && <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-[13.5px] text-emerald-900">{ok}</div>}

      {edit && (
        <div className="rounded-lg border border-emerald-300 bg-white p-4 space-y-3">
          <div className="font-semibold text-stone-900">{edit.id ? "Editar lote" : "Nuevo lote"}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
            <label><span className="block text-stone-500 mb-1">Área</span>
              <select value={edit.area_id} disabled={!!edit.campo_id} onChange={(e) => setEdit((x) => ({ ...x, area_id: e.target.value, campo_id: "" }))} className={inp}>
                <option value="">Elegí…</option>
                {maestros.areas.filter((a) => a.activa || a.id === edit.area_id).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </select>
            </label>
            <label><span className="block text-stone-500 mb-1">Lote / campo</span>
              <select value={edit.campo_id || "__nuevo"} onChange={(e) => { const v = e.target.value === "__nuevo" ? "" : e.target.value; const c = maestros.campos.find((x) => x.id === v); setEdit((x) => ({ ...x, campo_id: v, area_id: c ? c.area_id : x.area_id })); }} className={inp}>
                <option value="__nuevo">+ Lote nuevo…</option>
                {camposArea.map((c) => <option key={c.id} value={c.id}>{c.nombre}{edit.area_id ? "" : ` · ${nom("areas", c.area_id)}`}</option>)}
              </select>
            </label>
            {!edit.campo_id ? (
              <label><span className="block text-stone-500 mb-1">Nombre del lote nuevo</span>
                <input value={edit.campo_nombre} onChange={(e) => set("campo_nombre", e.target.value.toUpperCase())} placeholder="LOTE 7 – ENSAYO NORTE" className={inp} />
              </label>
            ) : <div />}
            <label><span className="block text-stone-500 mb-1">Campaña</span>
              <select value={edit.campania_id} onChange={(e) => set("campania_id", e.target.value)} className={inp}>
                {maestros.campanias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
            <label><span className="block text-stone-500 mb-1">Cultivo</span>
              <select value={edit.cultivo_id} onChange={(e) => set("cultivo_id", e.target.value)} className={inp}>
                <option value="">Elegí…</option>
                {maestros.cultivos.filter((c) => c.activo || c.id === edit.cultivo_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
            <label><span className="block text-stone-500 mb-1">Superficie (ha)</span>
              <input value={edit.superficie_ha} onChange={(e) => set("superficie_ha", e.target.value)} inputMode="decimal" placeholder="12" className={inp} />
            </label>
            <label><span className="block text-stone-500 mb-1">Subsidiaria</span>
              <select value={edit.subsidiaria_id} onChange={(e) => set("subsidiaria_id", e.target.value)} className={inp}>
                <option value="">Elegí…</option>
                {maestros.subs.filter((s) => s.activo || s.id === edit.subsidiaria_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 mt-5"><input type="checkbox" checked={edit.activo} onChange={(e) => set("activo", e.target.checked)} /> Activo (los operarios lo pueden elegir)</label>
          </div>

          <div>
            <div className="text-[13px] font-medium text-stone-700 mb-1">Reparto contable</div>
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-stone-500"><th className="py-1 pr-2 font-medium">Departamento</th><th className="py-1 pr-2 font-medium">Clase</th><th className="py-1 pr-2 font-medium w-24 text-right">%</th><th className="w-8" /></tr></thead>
              <tbody>
                {edit.imputaciones.map((x, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-2"><select value={x.departamento_id} onChange={(e) => setImp(i, "departamento_id", e.target.value)} className={inp}><option value="">Elegí…</option>{maestros.deps.filter((d) => d.activo || d.id === x.departamento_id).map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select></td>
                    <td className="py-1 pr-2"><select value={x.clase_id} onChange={(e) => setImp(i, "clase_id", e.target.value)} className={inp}><option value="">Elegí…</option>{maestros.clases.filter((d) => d.activo || d.id === x.clase_id).map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}</select></td>
                    <td className="py-1 pr-2"><input value={x.porcentaje} onChange={(e) => setImp(i, "porcentaje", e.target.value)} inputMode="decimal" className={inp + " text-right"} /></td>
                    <td className="py-1 text-center">{edit.imputaciones.length > 1 && <button onClick={() => set("imputaciones", edit.imputaciones.filter((_, j) => j !== i))} aria-label="Quitar" className="text-stone-400 hover:text-red-600 text-lg leading-none">×</button>}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1"><button onClick={() => set("imputaciones", [...edit.imputaciones, nuevaFila()])} className="text-emerald-700 text-[13px] hover:underline">+ Agregar imputación</button></td>
                  <td className="py-1 pr-2 text-right font-medium">Total</td>
                  <td className={`py-1 pr-2 text-right font-semibold ${sumaOk ? "text-emerald-700" : "text-red-700"}`}>{fmt(suma)} %</td>
                  <td />
                </tr>
              </tbody>
            </table>
            {num(edit.superficie_ha) > 0 && sumaOk && <div className="text-[12.5px] text-stone-500 mt-1">Ejemplo: si se aplican 10 L en este lote, se imputan {edit.imputaciones.map((x) => `${fmt(num(x.porcentaje) / 10)} L a ${nom("clases", x.clase_id)}`).join(" y ")}.</div>}
          </div>

          <div className="flex justify-end gap-2">
            <button onClick={() => setEdit(null)} className="px-3 py-1.5 rounded-md border border-stone-300 text-[13.5px]">Cancelar</button>
            <button onClick={guardar} disabled={guardando} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13.5px] font-medium disabled:opacity-50">{guardando ? "Guardando…" : "Guardar"}</button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-lg border border-stone-200 overflow-x-auto">
        <table className="w-full text-[13.5px]">
          <thead className="bg-stone-50 text-left text-stone-500">
            <tr><th className="px-3 py-2 font-medium">Lote / campo</th><th className="px-3 py-2 font-medium">Área</th><th className="px-3 py-2 font-medium">Cultivo</th><th className="px-3 py-2 font-medium text-right">Ha</th><th className="px-3 py-2 font-medium">Subsidiaria</th><th className="px-3 py-2 font-medium">Reparto (departamento / clase)</th><th className="px-3 py-2 font-medium">Activo</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {lotes === null ? (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-stone-400">Cargando…</td></tr>
            ) : !vis.length ? (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-stone-400">{camp ? "No hay lotes cargados en esta campaña." : "Creá primero una campaña."}</td></tr>
            ) : vis.map((l) => (
              <tr key={l.id} className={l.activo ? "" : "text-stone-400"}>
                <td className="px-3 py-2 font-medium">{l.campo?.nombre}</td>
                <td className="px-3 py-2">{nom("areas", l.campo?.area_id)}</td>
                <td className="px-3 py-2">{nom("cultivos", l.cultivo_id)}</td>
                <td className="px-3 py-2 text-right">{fmt(l.superficie_ha)}</td>
                <td className="px-3 py-2">{nom("subs", l.subsidiaria_id)}</td>
                <td className="px-3 py-2">{(l.imputaciones || []).map((i) => `${nom("deps", i.departamento_id)} / ${nom("clases", i.clase_id)} ${fmt(i.porcentaje)} %`).join(" · ") || "—"}</td>
                <td className="px-3 py-2"><button onClick={() => alternarActivo(l)} className="underline decoration-dotted">{l.activo ? "Sí" : "No"}</button></td>
                <td className="px-3 py-2 text-right"><button onClick={() => abrir(l)} className="px-2 py-1 text-xs border border-stone-300 rounded hover:bg-stone-50">Editar</button></td>
              </tr>
            ))}
          </tbody>
          {vis.length > 0 && <tfoot><tr className="bg-stone-50 text-stone-600"><td className="px-3 py-2" colSpan={3}>{vis.length} lote{vis.length === 1 ? "" : "s"}</td><td className="px-3 py-2 text-right font-medium">{fmt(haTotal)}</td><td colSpan={4} /></tr></tfoot>}
        </table>
      </div>
    </div>
  );
}
