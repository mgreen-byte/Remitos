"use client";

import { confirmar } from "@/lib/confirmar";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, up, norm, fmtCuit, fmtDocChofer, esDni } from "@/lib/util";
import ImportarExcel from "@/components/ImportarExcel";

// Directorio compartido (transportes, choferes). Todos los usuarios ven, agregan y editan;
// solo el admin borra. columns: [{key, label, upper, digits, format, span, placeholder, required, dniAlternativo}]
// dniAlternativo: CUIL de 11 dígitos o, como último recurso ("Solo tengo el DNI"), DNI de 7 u 8 dígitos.
export default function Directorio({ table, titulo, singular, ayuda, columns, profile, vacioTexto, claveUnica }) {
  const esAdmin = profile?.rol === "admin";
  const soloLectura = profile?.rol === "consulta";
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(null); // {id|null, data}
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [importando, setImportando] = useState(false);
  const [soloConDni, setSoloConDni] = useState(false);
  const colDni = columns.find((c) => c.dniAlternativo);
  const conDni = colDni ? rows.filter((r) => esDni(r[colDni.key])).length : 0;
  const maxDig = (c) => (c.dniAlternativo && form?.soloDni ? 8 : c.digits);

  const cargar = async () => {
    // Supabase devuelve como máximo 1000 filas por consulta: se piden de a tandas.
    let todo = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabase.from(table).select("*").order("nombre").range(desde, desde + 999);
      if (error) {
        setError(friendlyError(error));
        break;
      }
      todo = todo.concat(data || []);
      if (!data || data.length < 1000) break;
    }
    setLoading(false);
    setRows(todo);
  };
  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  const visibles = useMemo(() => {
    const n = norm(q);
    const base = soloConDni && colDni ? rows.filter((r) => esDni(r[colDni.key])) : rows;
    if (!n) return base;
    return base.filter((r) => columns.some((c) => norm(r[c.key]).includes(n) || String(r[c.key] ?? "").replace(/\D/g, "").includes(n.replace(/\D/g, "") || "§")));
  }, [rows, q, columns, soloConDni, colDni]);

  const vacio = () => Object.fromEntries(columns.map((c) => [c.key, ""]));

  const guardar = async () => {
    setError("");
    setAviso("");
    const payload = {};
    for (const c of columns) {
      let v = (form.data[c.key] ?? "").toString().trim();
      if (c.upper) v = up(v);
      if (c.compact) v = v.replace(/[\s.\-]/g, "");
      if (c.digits) v = v.replace(/\D/g, "");
      if (c.required && !v) return setError(`Completá: ${c.dniAlternativo && form.soloDni ? "DNI" : c.label}.`);
      if (c.dniAlternativo && form.soloDni) {
        if (!/^\d{7,8}$/.test(v)) return setError("DNI: tienen que ser 7 u 8 dígitos, sin puntos.");
        payload[c.key] = v;
        continue;
      }
      if (c.digits && c.exact && v && v.length !== c.digits) return setError(`${c.label}: tienen que ser ${c.digits} dígitos, sin guiones.${c.dniAlternativo ? " Si no tienen el CUIL, marcá “Solo tengo el DNI”." : ""}`);
      if (c.digits && c.exact && c.required && v.length !== c.digits) return setError(`${c.label}: tienen que ser ${c.digits} dígitos, sin guiones.`);
      payload[c.key] = v === "" ? null : v;
    }
    // CUIL / CUIT repetido: se compara solo por dígitos y se dice a quién está asignado.
    if (claveUnica && payload[claveUnica]) {
      const dig = String(payload[claveUnica]).replace(/\D/g, "");
      // Mismo número, o misma persona: un DNI contenido en un CUIL (y al revés)
      const dniDe = (x) => { const d = String(x ?? "").replace(/\D/g, ""); return d.length === 11 ? d.slice(2, 10) : d.length >= 7 && d.length <= 8 ? d.padStart(8, "0") : null; };
      const otro = rows.find((r) => {
        if (r.id === form.id) return false;
        const d = String(r[claveUnica] ?? "").replace(/\D/g, "");
        return d === dig || (colDni && d.length !== dig.length && dniDe(d) && dniDe(d) === dniDe(dig));
      });
      if (otro) {
        const col = columns.find((c) => c.key === claveUnica);
        const doc = colDni ? fmtDocChofer(otro[claveUnica]) : `${col?.label || "El dato"} ${fmtCuit(dig)}`;
        return setError(colDni
          ? `Esa persona ya está cargada (${doc}) a nombre de ${otro.nombre}${otro.chasis ? `, chasis ${otro.chasis}` : ""}. Buscala en la lista y editala si hace falta.`
          : `${doc} ya está cargado a nombre de ${otro.nombre}${otro.chasis ? ` (chasis ${otro.chasis})` : ""}. No se puede cargar de nuevo: buscalo en la lista y editalo si hace falta.`);
      }
    }
    const req = form.id ? supabase.from(table).update(payload).eq("id", form.id) : supabase.from(table).insert(payload);
    const { error: err } = await req;
    if (err) return setError(friendlyError(err));
    setAviso(form.id ? "Cambios guardados." : `${singular} agregado.`);
    setForm(null);
    cargar();
  };

  const borrar = async (r) => {
    if (!(await confirmar(`¿Borrar a ${r.nombre}? Los remitos ya emitidos no se modifican.`))) return;
    const { error: err } = await supabase.from(table).delete().eq("id", r.id);
    if (err) return setError(friendlyError(err));
    setAviso("Registro borrado.");
    cargar();
  };

  const campo = (c, extra = "") => (
    <input
      value={form.data[c.key] ?? ""}
      onChange={(e) => {
        let v = e.target.value;
        if (c.upper) v = up(v);
        if (c.compact) v = v.replace(/[\s.\-]/g, "");
        if (c.digits) v = v.replace(/\D/g, "").slice(0, maxDig(c));
        setForm((f) => ({ ...f, data: { ...f.data, [c.key]: v } }));
      }}
      onKeyDown={(e) => { if (e.key === "Enter") guardar(); if (e.key === "Escape") { setForm(null); setError(""); } }}
      placeholder={c.dniAlternativo && form.soloDni ? "DNI, 7 u 8 dígitos" : c.placeholder}
      inputMode={c.digits ? "numeric" : undefined}
      className={`w-full px-2.5 py-1.5 text-[13.5px] ${extra}`}
    />
  );
  // Casilla "Solo tengo el DNI" (último recurso, cuando no tienen el CUIL)
  const casillaDni = (c) =>
    c.dniAlternativo && (
      <label className="mt-1 flex items-center gap-1.5 text-[12px] text-stone-500 cursor-pointer">
        <input
          type="checkbox"
          checked={!!form.soloDni}
          onChange={(e) => {
            const si = e.target.checked;
            setForm((f) => ({ ...f, soloDni: si, data: { ...f.data, [c.key]: String(f.data[c.key] ?? "").replace(/\D/g, "").slice(0, si ? 8 : c.digits) } }));
          }}
        />
        Solo tengo el DNI
      </label>
    );

  const mostrar = (c, r) => {
    const v = r[c.key];
    if (v === null || v === undefined || v === "") return <span className="text-stone-300">—</span>;
    if (c.dniAlternativo && esDni(v)) return <span>{fmtDocChofer(v)} <span className="ml-1 text-[11px] rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">sin CUIL</span></span>;
    return c.format === "cuit" ? fmtCuit(v) : v;
  };

  return (
    <div className="print-reset max-w-[1400px] mx-auto px-4 md:px-6 py-8 space-y-5">
      <header className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-[22px] font-semibold text-stone-900">{titulo}</h1>
          <p className="text-stone-500 text-[13.5px] max-w-xl">{ayuda}</p>
        </div>
        {!form && !importando && !soloLectura && (
          <div className="flex gap-2">
            <button onClick={() => { setError(""); setAviso(""); setImportando(true); }} className="btn-secundario">
              Importar desde Excel
            </button>
            <button onClick={() => { setError(""); setAviso(""); setForm({ id: null, data: vacio() }); }} className="btn-primario">
              Agregar {singular.toLowerCase()}
            </button>
          </div>
        )}
      </header>

      {(() => {
        // Registros que ya comparten el mismo CUIL / CUIT (cargados antes de este control): para revisar y unificar.
        if (!claveUnica) return null;
        const m = {};
        for (const r of rows) { const d = String(r[claveUnica] ?? "").replace(/\D/g, ""); if (d) (m[d] ||= []).push(r.nombre); }
        const rep = Object.entries(m).filter(([, ns]) => ns.length > 1);
        if (!rep.length) return null;
        return (
          <div className="rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[13.5px] px-4 py-3">
            <b>Hay {rep.length} {rep.length === 1 ? "CUIL/CUIT cargado" : "CUIL/CUIT cargados"} más de una vez</b> (de antes de este control). Conviene dejar uno solo y borrar o corregir los otros:
            <ul className="mt-1 list-disc pl-5">{rep.map(([d, ns]) => <li key={d}>{fmtCuit(d)}: {ns.join(" · ")}</li>)}</ul>
          </div>
        );
      })()}
      {aviso && <div className="rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13.5px] px-4 py-3">{aviso}</div>}

      {importando && (
        <ImportarExcel table={table} singular={singular} columns={columns} claveUnica={claveUnica} existentes={rows} onClose={() => setImportando(false)} onDone={cargar} />
      )}

      {form && !form.id && (
        <section className="panel p-6">
          <h2 className="paso-titulo mb-4">{form.id ? `Editar ${singular.toLowerCase()}` : `Nuevo ${singular.toLowerCase()}`}</h2>
          <div className="grid gap-4 md:grid-cols-6">
            {columns.map((c) => (
              <div key={c.key} className={c.span === 2 ? "md:col-span-3" : c.span === 3 ? "md:col-span-6" : "md:col-span-2"}>
                <label className={"campo-etiqueta"}>
                  {c.label}
                  {c.required ? "" : " (opcional)"}
                </label>
                <input
                  value={form.data[c.key] ?? ""}
                  onChange={(e) => {
                    let v = e.target.value;
                    if (c.upper) v = up(v);
                    if (c.compact) v = v.replace(/[\s.\-]/g, "");
                    if (c.digits) v = v.replace(/\D/g, "").slice(0, maxDig(c));
                    setForm((f) => ({ ...f, data: { ...f.data, [c.key]: v } }));
                  }}
                  placeholder={c.dniAlternativo && form.soloDni ? "DNI, 7 u 8 dígitos" : c.placeholder}
                  inputMode={c.digits ? "numeric" : undefined}
                  className="w-full px-3 py-2 text-[14px]"
                />
                {casillaDni(c)}
                {c.dniAlternativo && form.soloDni && <div className="mt-1 text-[11.5px] text-amber-700">Usalo solo si no hay forma de conseguir el CUIL. En el remito sale “DNI”.</div>}
              </div>
            ))}
          </div>
          {error && <div className="mt-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[13.5px] px-4 py-3">{error}</div>}
          <div className="mt-5 flex gap-2">
            <button onClick={guardar} className="btn-primario">Guardar</button>
            <button onClick={() => { setForm(null); setError(""); }} className="btn text-stone-500 hover:text-stone-800">Cancelar</button>
          </div>
        </section>
      )}

      {(!form || form.id) && error && <div className="rounded-lg bg-red-50 border border-red-200 text-red-700 text-[13.5px] px-4 py-3">{error}</div>}

      <section className="panel">
        <div className="p-4 flex items-center justify-between gap-3 flex-wrap border-b border-stone-200">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre, CUIT/CUIL o patente…" className="px-3 py-2 text-[14px] w-full sm:w-80" />
          {colDni && (conDni > 0 || soloConDni) && (
            <button onClick={() => setSoloConDni((x) => !x)} className={`text-[12.5px] px-3 py-1.5 rounded-md border ${soloConDni ? "bg-amber-600 border-amber-600 text-white" : "bg-white border-amber-300 text-amber-800 hover:bg-amber-50"}`}>
              Con DNI, sin CUIL ({conDni})
            </button>
          )}
          <span className="text-[12.5px] text-stone-400 sm:ml-auto">
            {visibles.length} {visibles.length === 1 ? "registro" : "registros"}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="tabla-movil w-full text-[13.5px]">
            <thead className="text-[12px] text-stone-500 bg-stone-50">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className="text-left font-medium px-4 py-2.5">{c.label}</th>
                ))}
                <th className="px-4 py-2.5 text-left font-medium">Cargado por</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={columns.length + 2} className="p-8 text-center text-stone-400">Cargando…</td>
                </tr>
              )}
              {!loading && visibles.length === 0 && (
                <tr>
                  <td colSpan={columns.length + 2} className="p-8 text-center text-stone-400">
                    {q ? "No hay resultados para esa búsqueda." : vacioTexto}
                  </td>
                </tr>
              )}
              {visibles.map((r) => form?.id === r.id ? (
                <tr key={r.id} className="border-t border-stone-100 bg-amber-50/70">
                  {columns.map((c, i) => (
                    <td key={c.key} className="px-2 py-2 align-top">{campo(c, i === 0 ? "font-medium" : "")}{casillaDni(c)}</td>
                  ))}
                  <td className="px-4 py-2 text-[12.5px] text-stone-400 align-top">{r.creado_por_nombre || "—"}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap align-top">
                    <button onClick={guardar} className="btn-primario !py-1.5 !px-3 mr-2">Guardar</button>
                    <button onClick={() => { setForm(null); setError(""); }} className="text-stone-500 hover:text-stone-800 text-[13px]">Cancelar</button>
                  </td>
                </tr>
              ) : (
                <tr key={r.id} className="border-t border-stone-100 hover:bg-stone-50/60">
                  {columns.map((c, i) => (
                    <td key={c.key} className={`px-4 py-3 whitespace-nowrap ${i === 0 ? "font-medium text-stone-800" : "text-stone-600"}`}>{mostrar(c, r)}</td>
                  ))}
                  <td className="px-4 py-3 text-[12.5px] text-stone-400 whitespace-nowrap">
                    {r.creado_por_nombre || "—"}
                    {r.modificado_por_nombre && <span> · editó {r.modificado_por_nombre}</span>}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {!soloLectura && (
                      <button onClick={() => { setError(""); setAviso(""); setForm({ id: r.id, soloDni: !!colDni && esDni(r[colDni.key]), data: { ...vacio(), ...Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? ""])) } }); }} className="text-emerald-700 hover:underline text-[13px] mr-3">
                        Editar
                      </button>
                    )}
                    {esAdmin && (
                      <button onClick={() => borrar(r)} className="text-stone-400 hover:text-red-600 text-[13px]">
                        Borrar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
