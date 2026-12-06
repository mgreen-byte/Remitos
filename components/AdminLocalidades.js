"use client";
// Administración → Localidades: códigos postales por localidad (para el COT automático de ARBA).
// La base se carga una vez desde el archivo de Correo Argentino incluido en la plataforma; después se corrige o agrega a mano.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { PROVINCIAS, friendlyError } from "@/lib/util";
import { confirmar } from "@/lib/confirmar";

const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";

export default function AdminLocalidades() {
  const [total, setTotal] = useState(null);
  const [cargando, setCargando] = useState("");
  const [msg, setMsg] = useState(null);
  const [q, setQ] = useState({ texto: "", provincia: "" });
  const [res, setRes] = useState([]);
  const [nueva, setNueva] = useState({ provincia: "BUENOS AIRES", localidad: "", cp: "" });
  const [edit, setEdit] = useState(null);

  const contar = () => supabase.from("codigos_postales").select("id", { count: "exact", head: true }).then(({ count, error }) => setTotal(error ? -1 : count ?? 0));
  useEffect(() => { contar(); }, []);

  const buscar = async () => {
    if (!q.texto.trim() && !q.provincia) return setRes([]);
    let r = supabase.from("codigos_postales").select("id, provincia, localidad, cp, manual").order("localidad").limit(60);
    if (q.texto.trim()) r = r.ilike("localidad", `%${q.texto.trim().toUpperCase()}%`);
    if (q.provincia) r = r.eq("provincia", q.provincia);
    const { data, error } = await r;
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setRes(data || []);
  };
  useEffect(() => { const t = setTimeout(buscar, 300); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q]);

  // Carga la base de Correo Argentino (public/data/codigos_postales.csv); no pisa lo cargado a mano
  const cargarBase = async () => {
    setMsg(null);
    setCargando("Leyendo el archivo…");
    try {
      const txt = await (await fetch("/data/codigos_postales.csv")).text();
      const filas = txt.trim().split(/\r?\n/).slice(1).map((l) => { const [provincia, localidad, cp] = l.split(","); return { provincia, localidad, cp }; }).filter((x) => /^\d{4}$/.test(x.cp));
      for (let i = 0; i < filas.length; i += 1000) {
        setCargando(`Cargando ${Math.min(i + 1000, filas.length).toLocaleString("es-AR")} de ${filas.length.toLocaleString("es-AR")}…`);
        const { error } = await supabase.from("codigos_postales").upsert(filas.slice(i, i + 1000), { onConflict: "provincia,localidad", ignoreDuplicates: true });
        if (error) throw error;
      }
      setCargando("Completando las plantas…");
      const { data: pl, error: e2 } = await supabase.rpc("completar_cp_plantas");
      if (e2) throw e2;
      setMsg({ t: `Base cargada. Plantas completadas: ${pl.completadas}.${pl.faltan?.length ? ` Sin código postal (completalas en Plantas: localidad y código postal): ${pl.faltan.join(", ")}.` : ""}` });
    } catch (e) {
      setMsg({ e: true, t: /codigos_postales|completar_cp/.test(e.message || "") ? "Falta correr migration_96.sql en Supabase." : friendlyError(e) });
    }
    setCargando("");
    contar();
  };
  const completarPlantas = async () => {
    const { data: pl, error } = await supabase.rpc("completar_cp_plantas");
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setMsg({ t: `Plantas completadas: ${pl.completadas}.${pl.faltan?.length ? ` Sin código postal: ${pl.faltan.join(", ")} (cargalo a mano en Plantas).` : ""}` });
  };
  const agregar = async () => {
    if (!nueva.localidad.trim() || !/^\d{4}$/.test(nueva.cp)) return setMsg({ e: true, t: "Completá localidad y código postal (4 dígitos)." });
    const { error } = await supabase.from("codigos_postales").upsert({ provincia: nueva.provincia, localidad: nueva.localidad.trim().toUpperCase(), cp: nueva.cp, manual: true }, { onConflict: "provincia,localidad" });
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setMsg({ t: `Guardado: ${nueva.localidad.toUpperCase()} (${nueva.provincia}) → ${nueva.cp}.` });
    setQ({ texto: nueva.localidad, provincia: nueva.provincia }); setNueva({ ...nueva, localidad: "", cp: "" }); contar();
  };
  const guardarEdit = async () => {
    if (!/^\d{4}$/.test(edit.cp)) return setMsg({ e: true, t: "El código postal tiene 4 dígitos." });
    const { error } = await supabase.from("codigos_postales").update({ cp: edit.cp, manual: true }).eq("id", edit.id);
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    setEdit(null); buscar();
  };
  const borrar = async (x) => {
    if (!(await confirmar(`¿Borrar ${x.localidad} (${x.provincia})?`, { aceptar: "Borrar", peligro: true }))) return;
    const { error } = await supabase.from("codigos_postales").delete().eq("id", x.id);
    if (error) return setMsg({ e: true, t: friendlyError(error) });
    buscar(); contar();
  };

  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-stone-600">Código postal de cada localidad, para el COT automático de ARBA (valida que el código postal corresponda a la provincia). Se busca por la localidad del destino o dentro del domicilio. Si una localidad no está o el código no es el correcto, cargalo acá y queda para siempre.</p>
      <div className="rounded-lg border border-stone-200 bg-white p-3 flex flex-wrap items-center gap-3">
        <span>{total == null ? "…" : total < 0 ? "Falta correr migration_96.sql." : <><b>{total.toLocaleString("es-AR")}</b> localidades cargadas</>}</span>
        <button disabled={!!cargando} onClick={cargarBase} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white disabled:opacity-60">{cargando || (total ? "Volver a cargar la base de Correo Argentino" : "Cargar la base de Correo Argentino (20.500 localidades)")}</button>
        <button disabled={!!cargando} onClick={completarPlantas} className="px-3 py-1.5 rounded-md border border-stone-300">Completar código postal de las plantas</button>
        <span className="text-[12px] text-stone-500">Volver a cargar no pisa lo que corregiste a mano.</span>
      </div>
      {msg && <div className={`rounded p-2.5 border ${msg.e ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.t}</div>}
      <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2">
        <div className="flex flex-wrap gap-2">
          <input value={q.texto} onChange={(e) => setQ({ ...q, texto: e.target.value })} placeholder="Buscar localidad…" className={`${inp} w-56`} />
          <select value={q.provincia} onChange={(e) => setQ({ ...q, provincia: e.target.value })} className={inp}><option value="">Todas las provincias</option>{PROVINCIAS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
        </div>
        {res.length > 0 && (
          <table className="tabla-movil w-full text-[13px]">
            <thead><tr className="text-left text-[11.5px] text-stone-500 border-b"><th className="py-1">Localidad</th><th>Provincia</th><th>Código postal</th><th /></tr></thead>
            <tbody>
              {res.map((x) => (
                <tr key={x.id} className="border-b border-stone-100">
                  <td className="py-1">{x.localidad}{x.manual && <span className="ml-1 text-[11px] text-sky-700">(a mano)</span>}</td>
                  <td>{x.provincia}</td>
                  <td>{edit?.id === x.id ? <span className="flex gap-1"><input value={edit.cp} onChange={(e) => setEdit({ ...edit, cp: e.target.value.replace(/\D/g, "").slice(0, 4) })} className={`${inp} w-20`} /><button onClick={guardarEdit} className="text-emerald-700 underline">Guardar</button></span> : <b>{x.cp}</b>}</td>
                  <td className="text-right whitespace-nowrap">{edit?.id !== x.id && <><button onClick={() => setEdit({ id: x.id, cp: x.cp })} className="text-emerald-700 mr-2">Editar</button><button onClick={() => borrar(x)} className="text-red-600">Borrar</button></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(q.texto || q.provincia) && !res.length && <div className="text-stone-500">No hay localidades con esa búsqueda{q.texto ? ` (“${q.texto}”)` : ""}.</div>}
      </div>
      <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2">
        <div className="font-medium text-stone-800">Agregar o corregir una localidad</div>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={nueva.provincia} onChange={(e) => setNueva({ ...nueva, provincia: e.target.value })} className={inp}>{PROVINCIAS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          <input value={nueva.localidad} onChange={(e) => setNueva({ ...nueva, localidad: e.target.value })} placeholder="Localidad" className={`${inp} w-56`} />
          <input value={nueva.cp} onChange={(e) => setNueva({ ...nueva, cp: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="CP" inputMode="numeric" className={`${inp} w-20`} />
          <button onClick={agregar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white">Guardar</button>
        </div>
      </div>
    </div>
  );
}
