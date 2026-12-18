"use client";

import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, friendlyError } from "@/lib/util";

const inputCls = "border border-stone-300 rounded px-2 py-1.5 text-sm";
const EMPRESAS = { ms: "M.S. Technologies Argentina S.R.L.", stine: "Stine Seed Argentina S.R.L." };
const ESTADO = {
  cargado: ["Cargado · sin activar", "bg-sky-50 text-sky-800 border-sky-200"],
  activo: ["Activo · emite en PDF", "bg-emerald-50 text-emerald-800 border-emerald-200"],
  pausado: ["Pausado · usa el preimpreso", "bg-amber-50 text-amber-800 border-amber-200"],
  cerrado: ["Dado de baja", "bg-stone-100 text-stone-500 border-stone-200"],
};

// Talonarios de autoimpresión (migration_135): un CAI se carga para varias plantas, cada una con su punto de venta.
// Quedan "cargados" y se activan de a una. Activo = la planta emite el remito nuevo en PDF (número automático);
// pausado = vuelve al preimpreso.
export default function TalonariosAuto({ esAdmin }) {
  const [rows, setRows] = useState([]);
  const [plantas, setPlantas] = useState([]);
  const [nuevo, setNuevo] = useState(null); // { empresa, cai, venc, sel: { planta_id: pv } }
  const [edit, setEdit] = useState(null); // { id, cai, venc }
  const [baja, setBaja] = useState(null); // { id, motivo }
  const [confirmar, setConfirmar] = useState(null); // id a activar
  const [msg, setMsg] = useState({ tipo: "", texto: "" });
  const [verBajas, setVerBajas] = useState(false);

  const cargar = useCallback(async () => {
    const [{ data }, { data: pl }] = await Promise.all([
      supabase.from("talonarios_autoimpresion").select("*").order("created_at", { ascending: false }),
      supabase.from("plantas").select("id, nombre, empresa, activa, domicilio, domicilio_fiscal").order("nombre"),
    ]);
    setRows(data || []);
    setPlantas(pl || []);
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const run = async (fn, texto, despues) => {
    setMsg({ tipo: "", texto: "" });
    const { data, error } = await fn();
    if (error) return setMsg({ tipo: "error", texto: /cargar_cai_auto|activar_talonario_auto|pausar_talonario_auto/.test(error.message || "") ? "Falta correr la migration_135 en Supabase." : friendlyError(error) });
    setMsg({ tipo: "ok", texto: typeof texto === "function" ? texto(data) : texto });
    despues?.();
    cargar();
  };

  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
  const dias = (v) => Math.round((new Date(v + "T00:00:00Z") - new Date(hoy + "T00:00:00Z")) / 86400000);
  const pl = (id) => plantas.find((p) => p.id === id);
  const conTalonario = new Set(rows.filter((t) => t.estado !== "cerrado").map((t) => t.planta_id));
  const visibles = rows.filter((t) => verBajas || t.estado !== "cerrado");
  if (!esAdmin && !visibles.some((t) => t.estado === "activo")) return null;

  const selN = nuevo ? Object.keys(nuevo.sel).length : 0;
  const guardarNuevo = (e) => {
    e.preventDefault();
    const lista = Object.entries(nuevo.sel).map(([planta_id, pv]) => ({ planta_id, pv }));
    if (!lista.length) return setMsg({ tipo: "error", texto: "Tildá al menos una planta." });
    if (lista.some((x) => !String(x.pv).trim())) return setMsg({ tipo: "error", texto: "Completá el punto de venta de cada planta tildada." });
    run(() => supabase.rpc("cargar_cai_auto", { p_cai: nuevo.cai, p_vencimiento: nuevo.venc, p_plantas: lista }), (n) => `Listo: ${n} talonario(s) cargado(s) sin activar. Activá cada planta cuando quieras arrancar.`, () => setNuevo(null));
  };

  return (
    <section className="panel p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="font-semibold text-stone-800 text-[14.5px]">Autoimpresión (remito en PDF, sin formulario preimpreso)</div>
          <div className="text-[12.5px] text-stone-500 max-w-3xl">Un CAI vale para varias plantas: cada una con su punto de venta, numerado solo desde 00000001. Al cargarlo queda <b>sin activar</b> (la planta sigue con el preimpreso). Cuando la activás, emite el remito nuevo en PDF; si la pausás, vuelve al preimpreso.</div>
        </div>
        {esAdmin && !nuevo && <button onClick={() => { setMsg({ tipo: "", texto: "" }); setNuevo({ empresa: "ms", cai: "", venc: "", sel: {} }); }} className="btn-secundario">+ Cargar CAI</button>}
      </div>

      {msg.texto && <div className={`text-sm rounded p-2.5 border ${msg.tipo === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{msg.texto}</div>}

      {nuevo && (
        <form onSubmit={guardarNuevo} className="border border-stone-200 rounded-lg p-4 space-y-3 bg-stone-50/50">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-[12px] text-stone-500">Empresa (la del CAI)
              <select value={nuevo.empresa} onChange={(e) => setNuevo({ ...nuevo, empresa: e.target.value, sel: {} })} className={`${inputCls} w-full mt-0.5`}>
                {Object.entries(EMPRESAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="text-[12px] text-stone-500">N° de CAI (14 números)
              <input required value={nuevo.cai} onChange={(e) => setNuevo({ ...nuevo, cai: e.target.value.replace(/\D/g, "").slice(0, 14) })} inputMode="numeric" className={`${inputCls} w-full mt-0.5 font-mono`} />
            </label>
            <label className="text-[12px] text-stone-500">Vencimiento del CAI
              <input required type="date" value={nuevo.venc} onChange={(e) => setNuevo({ ...nuevo, venc: e.target.value })} className={`${inputCls} w-full mt-0.5`} />
            </label>
          </div>
          <div>
            <div className="text-[12.5px] text-stone-600 mb-1.5">Tildá las plantas de la constancia y poné el <b>punto de venta</b> de cada una:</div>
            <div className="border border-stone-200 rounded bg-white divide-y divide-stone-100">
              {plantas.filter((p) => p.empresa === nuevo.empresa).map((p) => {
                const tiene = conTalonario.has(p.id);
                const on = nuevo.sel[p.id] !== undefined;
                return (
                  <div key={p.id} className={`flex items-center gap-3 px-3 py-2 text-[13px] ${tiene ? "opacity-50" : ""}`}>
                    <input type="checkbox" disabled={tiene} checked={on} onChange={(e) => { const sel = { ...nuevo.sel }; if (e.target.checked) sel[p.id] = ""; else delete sel[p.id]; setNuevo({ ...nuevo, sel }); }} />
                    <div className="flex-1 min-w-0">
                      <b>{p.nombre}</b>{!p.activa && <span className="text-red-700"> · desactivada</span>}
                      <div className="text-[11.5px] text-stone-500 truncate">{p.domicilio_fiscal || p.domicilio || "sin domicilio"}</div>
                    </div>
                    {tiene ? <span className="text-[12px] text-stone-500">ya tiene talonario</span> : on && (
                      <label className="text-[12px] text-stone-500 flex items-center gap-1.5">PV
                        <input autoFocus value={nuevo.sel[p.id]} onChange={(e) => setNuevo({ ...nuevo, sel: { ...nuevo.sel, [p.id]: e.target.value.replace(/\D/g, "").slice(0, 4) } })} inputMode="numeric" placeholder="39" className={`${inputCls} w-20 font-mono`} />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {selN > 0 && (
            <div className="text-[12.5px] text-stone-600 bg-white border border-stone-200 rounded p-2.5">
              <b>Resumen:</b> CAI <span className="font-mono">{nuevo.cai || "—"}</span> · vence {nuevo.venc ? fmtFecha(nuevo.venc) : "—"} ·{" "}
              {Object.entries(nuevo.sel).map(([id, pv]) => `${pl(id)?.nombre} → PV ${pv ? pv.padStart(4, "0") : "?"}`).join(" · ")}
            </div>
          )}
          <div className="flex gap-2">
            <button className="btn-primario">Guardar {selN ? `(${selN} planta${selN === 1 ? "" : "s"})` : ""}</button>
            <button type="button" onClick={() => setNuevo(null)} className="btn-secundario">Cancelar</button>
          </div>
        </form>
      )}

      {visibles.length === 0 && <div className="text-sm text-stone-400">No hay talonarios de autoimpresión cargados.</div>}
      {visibles.map((t) => {
        const d = dias(t.cai_vencimiento);
        const vencido = d < 0;
        const [etq, cls] = ESTADO[t.estado] || [t.estado, ""];
        const p = pl(t.planta_id);
        return (
          <div key={t.id} className={`border rounded-lg p-3 text-[13.5px] space-y-2 ${t.estado === "cerrado" ? "opacity-70 border-stone-200" : t.estado === "activo" && vencido ? "border-red-300 bg-red-50/50" : t.estado === "activo" && d <= 15 ? "border-amber-300 bg-amber-50/50" : "border-stone-200"}`}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <b>{p?.nombre || "—"}</b> · PV <span className="font-mono">{t.punto_venta}</span> · CAI <span className="font-mono">{t.cai}</span>
                <span className={`ml-2 text-[11.5px] rounded border px-1.5 py-0.5 ${cls}`}>{etq}</span>
                <div className="text-[12.5px] text-stone-600">
                  Vence {fmtFecha(t.cai_vencimiento)}
                  {t.estado !== "cerrado" && (vencido ? <b className="text-red-700"> · VENCIDO</b> : d <= 15 ? <b className="text-amber-700"> · vence en {d} día(s): pedí el CAI nuevo</b> : ` · quedan ${d} días`)}
                  {t.estado === "activo" && t.activado_at && ` · activado el ${fmtFecha(String(t.activado_at).slice(0, 10))}${t.activado_por_nombre ? ` por ${t.activado_por_nombre}` : ""}`}
                  {t.estado === "cerrado" && ` · ${t.motivo_cierre || ""}`}
                </div>
              </div>
              {esAdmin && t.estado !== "cerrado" && (
                <div className="flex gap-3 text-[13px] items-center">
                  {(t.estado === "cargado" || t.estado === "pausado") && <button onClick={() => setConfirmar(t.id)} className="px-3 py-1 rounded-md bg-emerald-700 text-white">Activar</button>}
                  {t.estado === "activo" && <button onClick={() => run(() => supabase.rpc("pausar_talonario_auto", { p_id: t.id }), `${p?.nombre}: pausado. Vuelve a emitir con el preimpreso.`)} className="text-amber-700 hover:underline">Pausar</button>}
                  <button onClick={() => setEdit({ id: t.id, cai: t.cai, venc: t.cai_vencimiento })} className="text-emerald-700 hover:underline">Editar</button>
                  <button onClick={() => setBaja({ id: t.id, motivo: "" })} className="text-red-700 hover:underline">Dar de baja</button>
                </div>
              )}
            </div>
            {confirmar === t.id && (
              <div className="rounded border border-emerald-300 bg-emerald-50 p-3 text-[13px] space-y-2">
                <div>Desde que lo actives, <b>{p?.nombre}</b> emite sus remitos en el formato nuevo (PDF), numerados desde <b className="font-mono">{t.punto_venta}-00000001</b>, y deja de usar el talonario preimpreso. ¿Activar?</div>
                <div className="flex gap-2">
                  <button onClick={() => run(() => supabase.rpc("activar_talonario_auto", { p_id: t.id }), `${p?.nombre}: autoimpresión activa.`, () => setConfirmar(null))} className="btn-primario">Sí, activar</button>
                  <button onClick={() => setConfirmar(null)} className="btn-secundario">Cancelar</button>
                </div>
              </div>
            )}
            {edit?.id === t.id && (
              <form onSubmit={(e) => { e.preventDefault(); run(() => supabase.rpc("editar_talonario_auto", { p_id: t.id, p_cai: edit.cai, p_vencimiento: edit.venc, p_leyenda: null }), "Cambios guardados.", () => setEdit(null)); }} className="space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <input required value={edit.cai} onChange={(e) => setEdit({ ...edit, cai: e.target.value.replace(/\D/g, "").slice(0, 14) })} className={`${inputCls} font-mono`} placeholder="CAI" />
                  <input required type="date" value={edit.venc} onChange={(e) => setEdit({ ...edit, venc: e.target.value })} className={inputCls} />
                </div>
                <div className="text-[12px] text-stone-400">Los cambios valen para los remitos que se emitan desde ahora (los ya emitidos conservan su CAI).</div>
                <div className="flex gap-2"><button className="btn-primario">Guardar</button><button type="button" onClick={() => setEdit(null)} className="btn-secundario">Cancelar</button></div>
              </form>
            )}
            {baja?.id === t.id && (
              <form onSubmit={(e) => { e.preventDefault(); run(() => supabase.rpc("cerrar_talonario_auto", { p_id: t.id, p_motivo: baja.motivo }), "Talonario dado de baja.", () => setBaja(null)); }} className="flex gap-2 flex-wrap items-center">
                <input required value={baja.motivo} onChange={(e) => setBaja({ ...baja, motivo: e.target.value })} placeholder="Motivo (ej. CAI reemplazado)" className={`${inputCls} flex-1 min-w-[200px]`} />
                <button className="btn-primario">Confirmar baja</button>
                <button type="button" onClick={() => setBaja(null)} className="btn-secundario">Cancelar</button>
              </form>
            )}
          </div>
        );
      })}
      {rows.some((t) => t.estado === "cerrado") && (
        <label className="flex items-center gap-2 text-[12.5px] text-stone-500 cursor-pointer">
          <input type="checkbox" checked={verBajas} onChange={(e) => setVerBajas(e.target.checked)} /> Ver dados de baja
        </label>
      )}
    </section>
  );
}
