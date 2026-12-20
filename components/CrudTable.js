"use client";

import { confirmar } from "@/lib/confirmar";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, up } from "@/lib/util";
import ImportarCatalogo from "@/components/ImportarCatalogo";
import ImportarTabla from "@/components/ImportarTabla";

const inputCls = "border border-stone-300 rounded px-2 py-1 text-sm w-full";

// Tabla editable genérica.
// columns: [{key, label, type: text|number|select|bool|multi|list, options, upper, width, placeholder}]
export default function CrudTable({ table, columns, orderBy = "created_at", canAdd = true, canDelete = false, nuevoDefault = {}, select = "*", help, importarCatalogo = false, multiDelete = false, deleteRpc = null, importar = null, buscador = false, onChange = null }) {
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState(null); // {id|null, data}
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [importando, setImportando] = useState(false);
  const [sel, setSel] = useState({}); // ids tildados para eliminar en bloque
  const [orden, setOrden] = useState(null); // {key, dir}: orden elegido tocando el título de una columna
  const [busca, setBusca] = useState(""); // buscador (prop buscador): busca en todas las columnas, sin tildes

  const valorOrden = (r, c) => {
    const v = r[c.key];
    if (c.type === "select") return String(c.options?.find((o) => o.value === v)?.label ?? v ?? "");
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "boolean") return v ? "1" : "0";
    return v ?? "";
  };
  const sinTildes = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabras = sinTildes(busca).split(/\s+/).filter(Boolean);
  const filtradas = !palabras.length
    ? rows
    : rows.filter((r) => {
        const t = sinTildes(columns.map((c) => valorOrden(r, c)).join(" "));
        return palabras.every((w) => t.includes(w));
      });
  const ordenadas = !orden
    ? filtradas
    : [...filtradas].sort((a, b) => {
        const c = columns.find((x) => x.key === orden.key);
        const va = valorOrden(a, c);
        const vb = valorOrden(b, c);
        const vacioA = va === "" || va === null;
        const vacioB = vb === "" || vb === null;
        if (vacioA !== vacioB) return vacioA ? 1 : -1; // los vacíos siempre al final
        const r = c.type === "number" ? Number(va) - Number(vb) : String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" });
        return orden.dir === "desc" ? -r : r;
      });
  const ordenarPor = (key) => setOrden((o) => (o?.key === key ? (o.dir === "asc" ? { key, dir: "desc" } : null) : { key, dir: "asc" }));

  const cargar = async () => {
    const { data, error } = await supabase.from(table).select(select).order(orderBy);
    setLoading(false);
    if (error) setMsg(friendlyError(error));
    setRows(data || []);
  };
  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  const vacio = () => {
    const d = { ...nuevoDefault };
    columns.forEach((c) => {
      // Una lista obligatoria arranca en su primera opción (ej. Despacha → "Soja y maíz"), para no guardar un valor vacío.
      if (d[c.key] === undefined) d[c.key] = c.type === "bool" ? true : c.type === "multi" || c.type === "list" ? [] : c.type === "select" && !c.nullable && c.options?.length ? c.options[0].value : "";
    });
    return d;
  };

  const limpiar = (d) => {
    const out = {};
    columns.forEach((c) => {
      let v = d[c.key];
      if (c.type === "number") v = v === "" || v === null ? null : Number(String(v).replace(",", "."));
      else if (c.type === "text") {
        v = c.upper ? up(v).trim() : (v ?? "").toString().trim();
        if (c.nullable && v === "") v = null; // campo opcional vacío = sin dato
      }
      else if (c.type === "select" && c.nullable && v === "") v = null;
      else if (c.type === "date") v = v || null;
      out[c.key] = v;
    });
    return out;
  };

  const guardar = async () => {
    setMsg("");
    const payload = limpiar(edit.data);
    const req = edit.id ? supabase.from(table).update(payload).eq("id", edit.id) : supabase.from(table).insert(payload);
    const { error } = await req;
    if (error) return setMsg(friendlyError(error));
    setEdit(null);
    cargar(); onChange?.();
  };

  const borrar = async (id) => {
    if (!(await confirmar("¿Borrar este registro?"))) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) return setMsg(friendlyError(error));
    cargar(); onChange?.();
  };

  const idsSel = Object.keys(sel).filter((k) => sel[k]);
  const borrarSel = async () => {
    if (!idsSel.length) return;
    if (!(await confirmar(`¿Eliminar ${idsSel.length} registro${idsSel.length === 1 ? "" : "s"}? Esta acción no se puede deshacer.`))) return;
    setMsg("");
    const fallidos = [];
    if (deleteRpc) {
      const { data, error } = await supabase.rpc(deleteRpc, { p_ids: idsSel });
      if (error) return setMsg(friendlyError(error));
      setSel({});
      await cargar(); onChange?.();
      const rech = data?.rechazados || [];
      return setMsg(`Se eliminaron ${data?.eliminados ?? 0} de ${idsSel.length}.${rech.length ? ` No se pudieron eliminar: ${rech.map((r) => `${r.nombre} (${r.motivo})`).join(" · ")}. Para esos, desactivalos (columna Activo).` : ""}`);
    }
    for (const id of idsSel) {
      const { error } = await supabase.from(table).delete().eq("id", id);
      if (error) {
        const r = rows.find((x) => x.id === id);
        fallidos.push(`${r?.nombre || id}: ${friendlyError(error)}`);
      }
    }
    setSel({});
    await cargar(); onChange?.();
    const ok = idsSel.length - fallidos.length;
    setMsg(`Se eliminaron ${ok} de ${idsSel.length}.${fallidos.length ? ` No se pudieron eliminar (si tienen lotes u otros datos asociados, desactivalos en su lugar): ${fallidos.join(" · ")}` : ""}`);
  };

  const celda = (c, d, set) => {
    const v = d[c.key];
    if (c.type === "bool")
      return <input type="checkbox" checked={!!v} onChange={(e) => set(c.key, e.target.checked)} />;
    if (c.type === "select")
      return (
        <select value={v ?? ""} onChange={(e) => set(c.key, e.target.value)} className={inputCls}>
          {c.nullable && <option value="">—</option>}
          {c.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    if (c.type === "multi")
      return (
        <div className="flex gap-2 flex-wrap">
          {c.options.map((o) => (
            <label key={o.value} className="text-xs flex items-center gap-1">
              <input
                type="checkbox"
                checked={(v || []).includes(o.value)}
                onChange={(e) => set(c.key, e.target.checked ? [...(v || []), o.value] : (v || []).filter((x) => x !== o.value))}
              />
              {o.label}
            </label>
          ))}
        </div>
      );
    if (c.type === "list")
      return (
        <input
          value={Array.isArray(v) ? v.join(", ") : v ?? ""}
          onChange={(e) => set(c.key, e.target.value.split(",").map((x) => x.trim()).filter((x, i, a) => x || i < a.length - 1))}
          onBlur={(e) => set(c.key, e.target.value.split(",").map((x) => x.trim()).filter(Boolean))}
          placeholder={c.placeholder}
          className={inputCls}
        />
      );
    return (
      <input
        value={v ?? ""}
        onChange={(e) => set(c.key, c.upper ? up(e.target.value) : c.digits ? e.target.value.replace(/\D/g, "").slice(0, c.digits) : e.target.value)}
        type={c.type === "date" ? "date" : undefined}
        inputMode={c.type === "number" || c.digits ? "decimal" : undefined}
        placeholder={c.placeholder}
        className={inputCls}
      />
    );
  };

  const mostrar = (c, r) => {
    const v = r[c.key];
    if (c.type === "bool") return v ? "Sí" : "No";
    if (c.type === "select") return c.options.find((o) => o.value === v)?.label ?? "—";
    if (c.type === "multi") return (v || []).map((x) => c.options?.find((o) => o.value === x)?.label ?? x).join(", ") || "—";
    if (c.type === "list") return (v || []).join(", ") || "—";
    if (c.type === "date" && v) return String(v).slice(0, 10).split("-").reverse().join("/");
    if (c.type === "number" && v != null && v !== "" && c.miles) return Number(v).toLocaleString("es-AR", { maximumFractionDigits: 2 });
    return v === null || v === undefined || v === "" ? "—" : String(v);
  };

  useEffect(() => {
    if (!edit) return;
    const esc = (e) => { if (e.key === "Escape") setEdit(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [edit]);

  const setField = (k, v) => setEdit((e) => ({ ...e, data: { ...e.data, [k]: v } }));

  return (
    <div className="space-y-3">
      {help && <div className="text-xs text-stone-500">{help}</div>}
      {buscador && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={typeof buscador === "string" ? buscador : "Buscar por nombre, dirección, localidad, provincia…"} className="border border-stone-300 rounded-md px-3 py-1.5 text-[13px] bg-white w-full sm:w-96" />
          {busca && <span className="text-[12px] text-stone-500">{ordenadas.length} de {rows.length}</span>}
          {busca && <button onClick={() => setBusca("")} className="text-[12px] text-stone-500 underline">Limpiar</button>}
        </div>
      )}
      {msg && !edit && <div className="text-sm bg-red-50 border border-red-300 text-red-700 rounded p-2">{msg}</div>}
      {importarCatalogo && (importando ? (
        <ImportarCatalogo existentes={rows} onClose={() => setImportando(false)} onDone={cargar} />
      ) : (
        <div><button onClick={() => setImportando(true)} className="btn-secundario">Cargar catálogo desde Excel</button></div>
      ))}
      {importar && (importando ? (
        <ImportarTabla table={table} columns={columns} existentes={rows} titulo={importar.titulo} clave={importar.clave} ejemplo={importar.ejemplo || []} onClose={() => setImportando(false)} onDone={cargar} />
      ) : (
        <div><button onClick={() => setImportando(true)} className="btn-secundario">Importar desde Excel</button></div>
      ))}
      {multiDelete && canDelete && (
        <div className="flex items-center gap-3 text-sm">
          <button disabled={!idsSel.length} onClick={borrarSel} className="bg-red-600 text-white text-xs px-3 py-1.5 rounded disabled:opacity-40">
            Eliminar seleccionados ({idsSel.length})
          </button>
          {idsSel.length > 0 && <button onClick={() => setSel({})} className="text-xs text-stone-500 underline">Limpiar selección</button>}
        </div>
      )}
      <div className="panel overflow-x-auto">
        {/* Primera columna (y la de selección) fija a la izquierda y "Editar" fija a la derecha, para ubicarse al mover la tabla */}
        <table className="tabla-movil w-full text-sm">
          <thead className="text-xs text-stone-500 bg-stone-50">
            <tr>
              {multiDelete && canDelete && (
                <th className="p-2 pl-4 w-[44px] md:sticky md:left-0 md:z-[2] bg-stone-50">
                  <input type="checkbox" title="Seleccionar todos" checked={ordenadas.length > 0 && ordenadas.every((r) => sel[r.id])}
                    onChange={(e) => setSel(e.target.checked ? Object.fromEntries(ordenadas.map((r) => [r.id, true])) : {})} />
                </th>
              )}
              {columns.map((c, ci) => (
                <th key={c.key} className={`text-left p-2 first:pl-4 align-bottom leading-tight min-w-[80px] max-w-[190px] cursor-pointer select-none hover:text-stone-800 ${ci === 0 ? `md:sticky md:z-[2] bg-stone-50 md:shadow-[inset_-1px_0_0_#e7e5e4] ${multiDelete && canDelete ? "md:left-[44px]" : "md:left-0 md:pl-4"}` : ""}`} onClick={() => ordenarPor(c.key)} title="Tocá para ordenar">
                  {c.label}
                  <span className="ml-1 text-emerald-700">{orden?.key === c.key ? (orden.dir === "asc" ? "▲" : "▼") : ""}</span>
                </th>
              ))}
              <th className="p-2 md:sticky md:right-0 md:z-[2] bg-stone-50"></th>
            </tr>
          </thead>
          <tbody>
            {canAdd && (
              <tr className="border-t border-stone-100">
                <td colSpan={columns.length + 1 + (multiDelete && canDelete ? 1 : 0)} className="p-2 pl-4">
                  <button onClick={() => { setMsg(""); setEdit({ id: null, data: vacio() }); }} className="text-emerald-700 text-sm font-medium md:sticky md:left-4">
                    + Agregar
                  </button>
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan={columns.length + 1 + (multiDelete && canDelete ? 1 : 0)} className="p-4 text-center text-stone-400">
                  Cargando…
                </td>
              </tr>
            )}
            {ordenadas.map((r) => { const fondo = edit?.id === r.id ? "bg-amber-50" : sel[r.id] ? "bg-red-50" : "bg-white"; return (
                <tr key={r.id} className={`border-t border-stone-100 ${sel[r.id] ? "bg-red-50" : ""} ${edit?.id === r.id ? "bg-amber-50" : ""}`}>
                  {multiDelete && canDelete && (
                    <td className={`p-2 pl-4 w-[44px] md:sticky md:left-0 md:z-[1] ${fondo}`}><input type="checkbox" checked={!!sel[r.id]} onChange={(e) => setSel({ ...sel, [r.id]: e.target.checked })} /></td>
                  )}
                  {columns.map((c, ci) => (
                    <td key={c.key} className={`p-2 first:pl-4 whitespace-nowrap max-w-[300px] overflow-hidden text-ellipsis ${ci === 0 ? `md:sticky md:z-[1] ${fondo} md:shadow-[inset_-1px_0_0_#e7e5e4] ${multiDelete && canDelete ? "md:left-[44px]" : "md:left-0 md:pl-4"}` : ""}`} title={typeof r[c.key] === "string" && r[c.key].length > 30 ? r[c.key] : undefined}>
                      {mostrar(c, r)}
                    </td>
                  ))}
                  <td className={`p-2 whitespace-nowrap text-right md:sticky md:right-0 md:z-[1] ${fondo} md:shadow-[inset_1px_0_0_#e7e5e4]`}>
                    <button onClick={() => { setMsg(""); setEdit({ id: r.id, data: { ...vacio(), ...r }, fila: r }); }} className="text-xs text-emerald-700 hover:underline mr-2">
                      Editar
                    </button>
                    {canDelete && (
                      <button onClick={() => borrar(r.id)} className="text-xs text-red-600 hover:underline">
                        Borrar
                      </button>
                    )}
                  </td>
                </tr>
              ); })}
          </tbody>
        </table>
      </div>
      {edit && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-2 sm:p-6 overflow-y-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) setEdit(null); }}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-4 sm:p-5" role="dialog" aria-modal="true">
            <div className="flex items-start gap-3 mb-3">
              <h3 className="text-[16px] font-semibold text-stone-800">
                {edit.id ? "Editar" : "Agregar"}
                {edit.id && edit.fila ? <span className="font-normal text-stone-500"> · {mostrar(columns[0], edit.fila)}</span> : null}
              </h3>
              <button onClick={() => setEdit(null)} className="ml-auto text-stone-500 text-lg leading-none" aria-label="Cerrar">✕</button>
            </div>
            {msg && <div className="mb-3 text-sm bg-red-50 border border-red-300 text-red-700 rounded p-2">{msg}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
              {columns.map((c) => {
                const ancho = c.ancho || ["multi", "list"].includes(c.type) || /domicilio|direcc|gps|ubicaci|correo|mail|observ|link|alias|descrip/i.test(`${c.key} ${c.label}`);
                const soloVer = edit.id && c.readOnlyOnEdit;
                if (c.type === "bool" && !soloVer)
                  return (
                    <label key={c.key} className={`flex items-center gap-2 text-[13px] text-stone-700 ${ancho ? "sm:col-span-2" : ""} sm:pt-5`}>
                      {celda(c, edit.data, setField)} {c.label}
                    </label>
                  );
                return (
                  <div key={c.key} className={ancho ? "sm:col-span-2" : ""}>
                    <div className="text-[12px] text-stone-500 mb-1">{c.label}</div>
                    {soloVer ? <div className="text-[13.5px] text-stone-700 py-1.5">{mostrar(c, edit.fila || edit.data)}</div> : celda(c, edit.data, setField)}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setEdit(null)} className="px-3 py-1.5 rounded-md border border-stone-300 text-[13px]">Cancelar</button>
              <button onClick={guardar} className="px-4 py-1.5 rounded-md bg-emerald-700 text-white text-[13px]">Guardar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
