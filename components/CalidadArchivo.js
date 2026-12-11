"use client";
// Calidad: actualizar el estado de las partidas desde un Excel (columnas PARTIDA y CALIDAD; la ubicación no se usa).
import { useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum, friendlyError, nombreConPresentacion } from "@/lib/util";
import { calidadInfo } from "@/lib/calidad";

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
// Estado del Excel → estado de la plataforma. "Bolsa rota" no es un estado de la partida: se ignora (se carga a mano).
const MAPA = { DISPONIBLE: "aprobado", "FUERA DE ESTANDAR": "no_aprobado", PENDIENTE: "pre_inspeccion" };
const esBolsaRota = (s) => /^BOLSA\s*ROTA/.test(sinTildes(s));
// Partida de un lote de la plataforma: maíz "CALIBRE - PARTIDA" → PARTIDA; si no tiene guion, el lote entero.
const numVal = (x) => { const t = String(x ?? "").replace("%", "").replace(",", ".").trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : null; };
const partidaDe = (lote) => { const s = sinTildes(lote); const i = s.lastIndexOf("-"); return i >= 0 ? s.slice(i + 1).trim() : s; };

export default function CalidadArchivo({ filas, onListo }) {
  const [prev, setPrev] = useState(null); // vista previa
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ver, setVer] = useState("");

  const leer = async (file) => {
    setMsg(null); setPrev(null);
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const porPartida = new Map(); // partida → { estados:Set, filasExcel, bolsaRota }
      let hojas = 0;
      for (const nom of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[nom], { header: 1, raw: false, defval: "" });
        const h = rows.findIndex((r) => r.some((c) => /^PARTIDA/.test(sinTildes(c))) && r.some((c) => sinTildes(c) === "CALIDAD"));
        if (h < 0) continue;
        hojas++;
        const cP = rows[h].findIndex((c) => /^PARTIDA/.test(sinTildes(c)));
        const cC = rows[h].findIndex((c) => sinTildes(c) === "CALIDAD");
        const cPG = rows[h].findIndex((c) => sinTildes(c) === "PG");
        const cCT = rows[h].findIndex((c) => sinTildes(c) === "CT");
        for (const r of rows.slice(h + 1)) {
          const p = sinTildes(r[cP]); if (!p) continue;
          const e = r[cC];
          let x = porPartida.get(p); if (!x) porPartida.set(p, (x = { estados: new Set(), bolsaRota: 0, desconocido: new Set(), pg: new Set(), ct: new Set() }));
          if (esBolsaRota(e)) { x.bolsaRota++; continue; }
          const pg = cPG >= 0 ? numVal(r[cPG]) : null, ct = cCT >= 0 ? numVal(r[cCT]) : null;
          if (pg != null) x.pg.add(pg);
          if (ct != null) x.ct.add(ct);
          let v = MAPA[sinTildes(e)];
          // Pendiente con PG o CT cargado → Pre inspección c/datos
          if (v === "pre_inspeccion" && (pg != null || ct != null)) v = "pre_inspeccion_datos";
          if (v) x.estados.add(v); else if (String(e).trim()) x.desconocido.add(String(e).trim());
        }
      }
      if (!hojas) return setMsg({ e: true, t: "No encontré las columnas PARTIDA y CALIDAD en el archivo." });
      // Lotes de la plataforma por partida
      const lotesPorPartida = new Map();
      for (const f of filas) { const p = partidaDe(f.lote); if (!lotesPorPartida.has(p)) lotesPorPartida.set(p, []); lotesPorPartida.get(p).push(f); }
      const cambios = [], iguales = [], noEstan = [], soloRota = [], conflicto = [], raros = [], valoresDistintos = [];
      for (const [p, x] of porPartida) {
        const ls = lotesPorPartida.get(p);
        if (!ls) { noEstan.push(p); continue; }
        if (x.desconocido.size) raros.push(`${p} (${[...x.desconocido].join(", ")})`);
        if (!x.estados.size) { if (x.bolsaRota) soloRota.push(p); continue; }
        if (x.estados.size > 1) { conflicto.push(`${p} (${[...x.estados].map((v) => calidadInfo(v).t).join(" / ")})`); continue; }
        const nuevo = [...x.estados][0];
        // PG / CT: si la partida trae valores distintos en varias filas, no se toman (se avisa)
        const pg = x.pg.size === 1 ? [...x.pg][0] : null, ct = x.ct.size === 1 ? [...x.ct][0] : null;
        if (x.pg.size > 1 || x.ct.size > 1) valoresDistintos.push(p);
        for (const f of ls) {
          const cambiaEst = f.estado !== nuevo, cambiaPg = pg != null && pg !== f.pg, cambiaCt = ct != null && ct !== f.ct;
          (cambiaEst || cambiaPg || cambiaCt ? cambios : iguales).push({ f, nuevo, pg, ct, cambiaEst, cambiaPg, cambiaCt, partida: p });
        }
      }
      setPrev({ archivo: file.name, total: porPartida.size, cambios, iguales, noEstan, soloRota, conflicto, raros, valoresDistintos });
    } catch (e) {
      setMsg({ e: true, t: `No se pudo leer el archivo: ${e.message}` });
    }
  };

  const aplicar = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("calidad_desde_archivo", { p_archivo: prev.archivo, p_filas: prev.cambios.map((c) => ({ producto_id: c.f.producto_id, lote: c.f.lote, estado: c.nuevo, pg: c.pg, ct: c.ct })) });
    setBusy(false);
    if (error) return setMsg({ e: true, t: /calidad_desde_archivo/.test(error.message || "") ? "Falta correr migration_114.sql en Supabase." : friendlyError(error) });
    setMsg({ t: `Listo: ${fmtNum(data ?? prev.cambios.length)} lote(s) cambiaron de estado. Quedó registrado en el historial.` });
    setPrev(null);
    onListo?.();
  };

  const lista = (k, xs) => ver === k && <div className="mt-1 max-h-48 overflow-auto rounded border border-stone-200 bg-white p-2 font-mono text-[12px] leading-5">{xs.join(" · ")}</div>;
  const btnVer = (k, n) => n > 0 && <button onClick={() => setVer(ver === k ? "" : k)} className="ml-1 text-[12px] text-sky-700 underline">{ver === k ? "ocultar" : "ver"}</button>;

  return (
    <div className="panel p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13.5px] font-medium text-stone-800">Actualizar desde archivo</span>
        <label className="text-[13px] px-3 py-1.5 rounded border border-stone-300 bg-white cursor-pointer hover:bg-stone-50">
          Elegir Excel…
          <input type="file" accept=".xlsx,.xls,.xlsb,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) leer(f); }} />
        </label>
        <span className="text-[12px] text-stone-500">Toma solo las columnas PARTIDA, CALIDAD, PG y CT (la ubicación no se usa). Disponible → Aprobado · Fuera de estándar → No aprobado · Pendiente → Pre inspección (con PG o CT: Pre inspección c/datos) · Bolsa rota no se toma (se carga a mano). PG o CT vacíos no borran lo cargado.</span>
      </div>
      {msg && <div className={`text-[13px] ${msg.e ? "text-red-700" : "text-emerald-700"}`}>{msg.t}</div>}
      {prev && (
        <div className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-2 text-[13px]">
          <div><b>{prev.archivo}</b> · {fmtNum(prev.total)} partidas en el archivo</div>
          <div>
            <b className="text-emerald-800">{fmtNum(prev.cambios.length)}</b> lote(s) cambian (estado, PG o CT)
            {prev.cambios.length > 0 && (
              <div className="mt-1 max-h-64 overflow-auto rounded border border-stone-200 bg-white">
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {prev.cambios.map((c, i) => (
                      <tr key={i} className="border-t border-stone-100">
                        <td className="px-2 py-1">{nombreConPresentacion(c.f.producto?.nombre, c.f.producto?.presentacion)}</td>
                        <td className="px-2 py-1 font-mono">{c.f.lote}</td>
                        <td className="px-2 py-1 whitespace-nowrap">{c.cambiaEst ? <><span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${calidadInfo(c.f.estado).cls}`}>{calidadInfo(c.f.estado).t}</span> → <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${calidadInfo(c.nuevo).cls}`}>{calidadInfo(c.nuevo).t}</span></> : <span className="text-stone-400 text-[12px]">estado igual</span>}</td>
                        <td className="px-2 py-1 whitespace-nowrap text-[12px]">{[c.cambiaPg && `PG ${c.f.pg ?? "—"} → ${c.pg}`, c.cambiaCt && `CT ${c.f.ct ?? "—"} → ${c.ct}`].filter(Boolean).join(" · ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="text-stone-600">{fmtNum(prev.iguales.length)} lote(s) ya estaban en ese estado.</div>
          <div className="text-stone-600">{fmtNum(prev.noEstan.length)} partida(s) no están en la plataforma (sin stock cargado): no se cargan.{btnVer("no", prev.noEstan.length)}{lista("no", prev.noEstan)}</div>
          {prev.soloRota.length > 0 && <div className="text-amber-700">{fmtNum(prev.soloRota.length)} partida(s) solo tienen filas "Bolsa rota": quedan como están (cargalas a mano).{btnVer("rota", prev.soloRota.length)}{lista("rota", prev.soloRota)}</div>}
          {prev.conflicto.length > 0 && <div className="text-red-700">{fmtNum(prev.conflicto.length)} partida(s) tienen estados distintos en el archivo: no se tocan.{btnVer("conf", prev.conflicto.length)}{lista("conf", prev.conflicto)}</div>}
          {prev.valoresDistintos.length > 0 && <div className="text-amber-700">{fmtNum(prev.valoresDistintos.length)} partida(s) traen PG o CT distintos en varias filas: ese valor no se toma.{btnVer("vd", prev.valoresDistintos.length)}{lista("vd", prev.valoresDistintos)}</div>}
          {prev.raros.length > 0 && <div className="text-red-700">{fmtNum(prev.raros.length)} fila(s) con un estado que no reconozco: no se toman.{btnVer("raros", prev.raros.length)}{lista("raros", prev.raros)}</div>}
          <div className="flex gap-2 pt-1">
            <button disabled={busy || !prev.cambios.length} onClick={aplicar} className="bg-emerald-700 text-white text-sm px-4 py-1.5 rounded disabled:opacity-40">{busy ? "Aplicando…" : `Aplicar ${fmtNum(prev.cambios.length)} cambio(s)`}</button>
            <button onClick={() => setPrev(null)} className="text-[13px] text-stone-500 underline">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
