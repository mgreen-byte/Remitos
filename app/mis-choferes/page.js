"use client";
// Portal de transportes → Mis choferes: los choferes de mis razones sociales (no ve los de otros transportes).
// Se arma solo con lo que ya usó y se puede cargar de antemano; al cargar la unidad se eligen de esta lista.
import { useCallback, useEffect, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import OpcionesTipoUnidad from "@/components/OpcionesTipoUnidad";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, fmtCuit } from "@/lib/util";
import { confirmar } from "@/lib/confirmar";

export default function Page() {
  return <AuthGuard roles={["transportista"]}>{(profile) => <MisChoferes profile={profile} />}</AuthGuard>;
}

const inp = "border border-stone-300 rounded-md px-2.5 py-2 text-[14px] bg-white w-full";
const pat = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const sinTildes = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function MisChoferes({ profile }) {
  const [lista, setLista] = useState([]);
  const [misT, setMisT] = useState([]);
  const [busca, setBusca] = useState("");
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.rpc("mis_choferes");
    setCargando(false);
    if (error) return setMsg({ e: true, t: /mis_choferes/.test(error.message || "") ? "Falta actualizar la plataforma (migration_101)." : friendlyError(error) });
    setLista(data || []);
  }, []);
  useEffect(() => { cargar(); supabase.rpc("mis_transportes").then(({ data }) => setMisT(data || [])); }, [cargar]);

  const nuevo = () => { setMsg(null); setForm({ nuevo: true, rs: misT[0]?.id || "", nombre: "", doc: "", soloDni: false, tel: "", chasis: "", acoplado: "", tipo: "" }); };
  const editar = (c) => { setMsg(null); setForm({ rs: c.transportista_id, nombre: c.nombre || "", doc: c.dni || "", soloDni: /^\d{7,8}$/.test(c.dni || ""), tel: c.telefono || "", chasis: c.chasis || "", acoplado: c.acoplado || "", tipo: c.tipo_equipo || "" }); };
  const guardar = async () => {
    if (!form.rs) return setMsg({ e: true, t: "Elegí la razón social." });
    setGuardando(true);
    const { error } = await supabase.rpc("guardar_mi_chofer", { p_transportista: form.rs, p_nombre: form.nombre, p_doc: form.doc, p_tel: form.tel || null, p_chasis: form.chasis || null, p_acoplado: form.acoplado || null, p_tipo_equipo: form.tipo || null });
    setGuardando(false);
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setForm(null);
    setMsg({ t: `Chofer ${form.nombre.toUpperCase()} guardado.` });
    cargar();
  };
  const quitar = async (c) => {
    if (!(await confirmar(`¿Sacar a ${c.nombre} de tus choferes${misT.length > 1 ? ` (${c.transporte})` : ""}? Lo podés volver a cargar cuando quieras.`, { aceptar: "Sacar", peligro: true }))) return;
    const { error } = await supabase.rpc("quitar_mi_chofer", { p_transportista: c.transportista_id, p_chofer: c.chofer_id });
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    cargar();
  };

  const palabras = sinTildes(busca).split(/\s+/).filter(Boolean);
  const visibles = lista.filter((c) => { const t = sinTildes([c.nombre, c.dni, c.telefono, c.chasis, c.acoplado, c.tipo_equipo, c.transporte].join(" ")); return palabras.every((w) => t.includes(w)); });
  const varios = misT.length > 1;

  return (
    <NavBar profile={profile}>
      <div className="max-w-3xl mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[20px] font-semibold text-stone-800">Mis choferes</h1>
          <button onClick={nuevo} className="ml-auto px-3 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium">+ Agregar chofer</button>
        </div>
        <p className="text-[13px] text-stone-600">Tus choferes con sus camiones. Al cargar la unidad de un pedido los elegís de esta lista y se completan solos. Los que ya usaste aparecen acá; también podés cargarlos de antemano.</p>
        {msg && <div className={`rounded p-2.5 border text-[13px] ${msg.e ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.t}</div>}
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre, CUIL, patente…" className={inp} />
        {cargando ? <div className="text-stone-500 text-[13px]">Cargando…</div> : !visibles.length ? (
          <div className="text-stone-500 text-[13px]">{lista.length ? "No hay choferes con esa búsqueda." : "Todavía no tenés choferes cargados. Tocá “+ Agregar chofer”."}</div>
        ) : (
          <div className="space-y-2">
            {visibles.map((c) => (
              <div key={`${c.transportista_id}:${c.chofer_id}`} className="rounded-lg border border-stone-200 bg-white p-3 flex flex-wrap items-start gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-stone-800">{c.nombre}</div>
                  <div className="text-[12.5px] text-stone-600">{/^\d{11}$/.test(c.dni) ? `CUIL ${fmtCuit(c.dni)}` : `DNI ${c.dni}`}{c.telefono ? ` · ${c.telefono}` : " · sin celular"}</div>
                  <div className="text-[12.5px] text-stone-600 font-mono">{[c.chasis, c.acoplado].filter(Boolean).join(" / ") || "sin patentes"}{c.tipo_equipo ? <span className="font-sans"> · {c.tipo_equipo}</span> : null}</div>
                  {varios && <div className="text-[12px] text-stone-400">{c.transporte}</div>}
                </div>
                <div className="ml-auto flex gap-3 text-[13px]">
                  <button onClick={() => editar(c)} className="text-emerald-700">Editar</button>
                  <button onClick={() => quitar(c)} className="text-red-600">Sacar</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {form && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-2 sm:p-6 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) setForm(null); }}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-4 sm:p-5 space-y-3">
            <div className="flex items-start"><h3 className="text-[16px] font-semibold">{form.nuevo ? "Agregar chofer" : "Editar chofer"}</h3><button onClick={() => setForm(null)} className="ml-auto text-stone-500 text-lg leading-none" aria-label="Cerrar">✕</button></div>
            {msg?.e && <div className="rounded p-2 border bg-red-50 border-red-200 text-red-700 text-[13px]">{msg.t}</div>}
            <div className="grid gap-2 sm:grid-cols-2">
              {varios && (
                <div className="sm:col-span-2"><label className="campo-etiqueta">Razón social</label>
                  <select value={form.rs} onChange={(e) => setForm({ ...form, rs: e.target.value })} disabled={!form.nuevo} className={inp}>{misT.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select>
                </div>
              )}
              <div className="sm:col-span-2"><label className="campo-etiqueta">Nombre y apellido</label><input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value.toUpperCase() })} className={inp} /></div>
              <div>
                <label className="campo-etiqueta">{form.soloDni ? "DNI" : "CUIL"}</label>
                <input value={form.doc} inputMode="numeric" onChange={(e) => setForm({ ...form, doc: e.target.value.replace(/\D/g, "").slice(0, form.soloDni ? 8 : 11) })} placeholder={form.soloDni ? "7 u 8 dígitos" : "11 dígitos"} className={inp} />
                <label className="mt-1 flex items-center gap-1.5 text-[12px] text-stone-600"><input type="checkbox" checked={form.soloDni} onChange={(e) => setForm({ ...form, soloDni: e.target.checked, doc: form.doc.slice(0, e.target.checked ? 8 : 11) })} /> Solo tengo el DNI</label>
              </div>
              <div><label className="campo-etiqueta">Celular</label><input value={form.tel} type="tel" inputMode="tel" onChange={(e) => setForm({ ...form, tel: e.target.value.replace(/[^\d +()-]/g, "") })} placeholder="3462 15 123456" className={inp} /></div>
              <div><label className="campo-etiqueta">Patente chasis</label><input value={form.chasis} onChange={(e) => setForm({ ...form, chasis: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
              <div><label className="campo-etiqueta">Patente acoplado</label><input value={form.acoplado} onChange={(e) => setForm({ ...form, acoplado: pat(e.target.value) })} className={`${inp} font-mono`} /></div>
              <div className="sm:col-span-2"><label className="campo-etiqueta">Tipo de equipo</label>
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })} className={inp}><option value="">—</option><OpcionesTipoUnidad actual={form.tipo} /></select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setForm(null)} className="px-3 py-2 text-[14px] text-stone-500">Cancelar</button>
              <button disabled={guardando} onClick={guardar} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{guardando ? "Guardando…" : "Guardar"}</button>
            </div>
          </div>
        </div>
      )}
    </NavBar>
  );
}
