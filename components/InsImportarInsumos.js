"use client";
// Alta masiva de insumos desde el Excel "Stock actual" que baja del sistema contable (tal cual, sin tocarlo).
// Toma Artículo (código), Nombre para mostrar (nombre), Unidad de Medida y Categoría. No toma las cantidades.
import { useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError } from "@/lib/util";

const limpio = (v) => String(v ?? "").replace(/\u00a0/g, " ").trim();
const clave = (v) => limpio(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function leerExcelInsumos(rows) {
  const h = rows.findIndex((r) => r.some((c) => clave(c) === "articulo"));
  if (h < 0) throw new Error("No encontré la columna “Artículo”. ¿Es el Excel de Stock actual del sistema?");
  const cab = rows[h].map(clave);
  const col = (...nombres) => cab.findIndex((c) => nombres.includes(c));
  const iCod = col("articulo"), iNom = col("nombre para mostrar"), iUni = col("unidad de medida", "unidad"), iCat = col("categoria");
  const faltan = [[iNom, "Nombre para mostrar"], [iUni, "Unidad de Medida"], [iCat, "Categoría"]].filter(([i]) => i < 0).map(([, n]) => n);
  if (faltan.length) throw new Error(`Faltan columnas: ${faltan.join(", ")}.`);
  return rows.slice(h + 1)
    .map((r) => ({ codigo: limpio(r[iCod]), nombre: limpio(r[iNom]), unidad: limpio(r[iUni]), categoria: limpio(r[iCat]) }))
    .filter((f) => f.codigo);
}

export default function InsImportarInsumos({ onClose, onDone }) {
  const [filas, setFilas] = useState(null);
  const [res, setRes] = useState(null);
  const [msg, setMsg] = useState("");
  const [trabajando, setTrabajando] = useState(false);

  const leer = async (file) => {
    setMsg(""); setRes(null); setFilas(null);
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "", raw: true });
      const f = leerExcelInsumos(rows);
      if (!f.length) throw new Error("El archivo no tiene artículos.");
      setFilas(f);
      setTrabajando(true);
      const { data, error } = await supabase.rpc("ins_importar_insumos", { p_filas: f, p_aplicar: false });
      setTrabajando(false);
      if (error) throw error;
      setRes(data);
    } catch (e) {
      setTrabajando(false);
      setMsg(e.message ? friendlyError(e) : String(e));
    }
  };

  const aplicar = async () => {
    setTrabajando(true);
    const { data, error } = await supabase.rpc("ins_importar_insumos", { p_filas: filas, p_aplicar: true });
    setTrabajando(false);
    if (error) return setMsg(friendlyError(error));
    setRes(data);
    onDone?.();
  };

  const n = res ? res.nuevos.length + res.cambios.length : 0;
  return (
    <div className="rounded-lg border border-emerald-300 bg-white p-4 space-y-3 text-[13.5px]">
      <div className="flex items-center gap-2">
        <div className="font-semibold text-stone-900">Importar insumos desde Excel</div>
        <button onClick={onClose} className="ml-auto px-2 py-1 text-xs border border-stone-300 rounded">Cerrar</button>
      </div>
      <p className="text-stone-600">Subí el Excel <b>Stock actual</b> tal cual sale del sistema. Se toman <b>Artículo</b> (código), <b>Nombre para mostrar</b> (lo que ve el operario), <b>Unidad de Medida</b> y <b>Categoría</b>; las cantidades no se usan. Si el artículo ya existe, se actualizan nombre, unidad y categoría. Las categorías que falten se crean (después cargales la cuenta).</p>
      <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => leer(e.target.files?.[0])} className="text-[13px]" />
      {trabajando && <div className="text-stone-500">Revisando…</div>}
      {msg && <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">{msg}</div>}
      {res && (
        <div className="space-y-2">
          {res.aplicado ? (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-900">Listo: {res.nuevos.length} insumo{res.nuevos.length === 1 ? "" : "s"} nuevo{res.nuevos.length === 1 ? "" : "s"} y {res.cambios.length} actualizado{res.cambios.length === 1 ? "" : "s"}{res.categorias_nuevas.length ? `; categorías creadas: ${res.categorias_nuevas.join(", ")} (cargales la cuenta)` : ""}.</div>
          ) : (
            <div className="text-stone-700">{filas.length} artículos en el archivo: <b>{res.nuevos.length}</b> nuevos, <b>{res.cambios.length}</b> con cambios, {res.iguales} sin cambios{res.errores.length ? <>, <b className="text-red-700">{res.errores.length} con errores</b></> : ""}.</div>
          )}
          {!res.aplicado && res.categorias_nuevas.length > 0 && <div className="text-amber-800">Se van a crear las categorías: {res.categorias_nuevas.join(", ")}.</div>}
          {!res.aplicado && [["Nuevos", res.nuevos.map((x) => `${x.nombre} · ${x.codigo} (${x.unidad}, ${x.categoria})`)], ["Con cambios", res.cambios.map((x) => `${x.codigo}: ${x.cambio}`)], ["Con errores (no se importan)", res.errores.map((x) => `${x.codigo || "sin artículo"}: ${x.error}`)]].filter(([, l]) => l.length).map(([t, l]) => (
            <details key={t} open={l.length <= 12} className="border border-stone-200 rounded">
              <summary className="px-3 py-1.5 cursor-pointer font-medium">{t} ({l.length})</summary>
              <ul className="px-5 pb-2 list-disc text-stone-700 max-h-64 overflow-auto">{l.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </details>
          ))}
          {!res.aplicado && <div className="flex justify-end"><button onClick={aplicar} disabled={trabajando || !n} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white font-medium disabled:opacity-50">{n ? `Importar ${n} insumo${n === 1 ? "" : "s"}` : "No hay nada para importar"}</button></div>}
        </div>
      )}
    </div>
  );
}
