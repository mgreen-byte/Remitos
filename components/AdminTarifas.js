"use client";
// Administración → Tarifas: acuerdos por transporte, tarifas propias de cada transporte (por km o fijas)
// y tarifarios por km (FETRA / CATAC / DAS: km → $ por tonelada).
import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import CrudTable from "@/components/CrudTable";
import { supabase } from "@/lib/supabaseClient";
import { fmtMonto, friendlyError } from "@/lib/util";

const SUB = [["acuerdos", "Acuerdos por transporte"], ["tarifas", "Tarifas por transporte"], ["tarifarios", "Tarifarios por km"]];

export default function AdminTarifas() {
  const [sub, setSub] = useState("acuerdos");
  const [transportes, setTransportes] = useState([]);
  const [tarifarios, setTarifarios] = useState([]);
  const cargar = () => {
    supabase.from("transportistas").select("id, nombre").order("nombre").then(({ data }) => setTransportes(data || []));
    supabase.from("tarifarios").select("id, nombre, vigente_desde, activo").order("vigente_desde", { ascending: false }).then(({ data }) => setTarifarios(data || []));
  };
  useEffect(cargar, [sub]);
  const optT = transportes.map((t) => ({ value: t.id, label: t.nombre }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5 text-[13px]">
        {SUB.map(([k, t]) => <button key={k} onClick={() => setSub(k)} className={`px-3 py-1.5 rounded-full border ${sub === k ? "bg-stone-800 text-white border-stone-800" : "bg-white border-stone-300 text-stone-700"}`}>{t}</button>)}
      </div>
      <div className="text-[12.5px] text-stone-600 bg-white border border-stone-200 rounded-md px-3 py-2">
        Cómo se calcula cada movimiento: <b>(( $/tn del tarifario × aforo ) + ( $/km × km ) + fijo + extra ) × (1 − descuento %) × N°</b>, más IVA 21 %.
        La tarifa sale sola: si el transporte tiene tarifario en su acuerdo, ese; si no, su única tarifa vigente. Aforo = el mayor entre el aforo del acuerdo (según el tipo de unidad pedida: equipo, chasis o bitren) y los kg enviados.
        Retira el cliente, desestimados y cancelados van sin costo. En cada movimiento el Admin puede cambiarlo.
      </div>
      {sub === "acuerdos" && (
        <CrudTable key="acuerdos" table="transporte_acuerdos" orderBy="transportista_id" canDelete buscador="Buscar por transporte, tarifario, notas…"
          help="Un renglón por transporte: qué tarifario por km usa (si tiene), el descuento pactado sobre ese tarifario (10 = 10 %; negativo = recargo) y el aforo (toneladas mínimas que se cobran). El aforo equipo es el general; si el pedido es Chasis, Bitren T1 o Bitren T2 y ese aforo está cargado, se usa ese (vacío = el general)."
          columns={[
            { key: "transportista_id", label: "Transporte", type: "select", options: optT },
            { key: "tarifario_id", label: "Tarifario por km", type: "select", nullable: true, options: tarifarios.map((t) => ({ value: t.id, label: t.nombre })) },
            { key: "descuento_pct", label: "Descuento %", type: "number" },
            { key: "aforo_tn", label: "Aforo equipo (tn)", type: "number" },
            { key: "aforo_chasis_tn", label: "Aforo chasis (tn)", type: "number" },
            { key: "aforo_bitren_t1_tn", label: "Aforo bitren T1 (tn)", type: "number" },
            { key: "aforo_bitren_t2_tn", label: "Aforo bitren T2 (tn)", type: "number" },
            { key: "notas", label: "Notas", type: "text", nullable: true },
          ]} />
      )}
      {sub === "tarifas" && (
        <CrudTable key="tarifas" table="tarifas" orderBy="nombre" canDelete buscador="Buscar por nombre, transporte, concepto / equipo…"
          help="Tarifas propias de cada transporte. Por km: el valor se multiplica por los km. Fija: un importe por viaje (movimientos cortos, mov. local). Cuando cambia el precio, cargá una nueva con su fecha y desactivá la anterior (los movimientos ya elegidos la conservan)."
          columns={[
            { key: "nombre", label: "Nombre", type: "text", placeholder: "Caballini - Dic26 / Ch/Ac" },
            { key: "transportista_id", label: "Transporte", type: "select", nullable: true, options: optT },
            { key: "concepto", label: "Concepto / equipo", type: "text", nullable: true },
            { key: "modo", label: "Tipo", type: "select", options: [{ value: "km", label: "Por km" }, { value: "fijo", label: "Fija por viaje" }] },
            { key: "valor", label: "Valor $", type: "number", miles: true },
            { key: "vigente_desde", label: "Vigente desde", type: "date" },
            { key: "activa", label: "Activa", type: "bool" },
          ]} />
      )}
      {sub === "tarifarios" && (
        <div className="space-y-3">
          <CrudTable key="tarifarios" table="tarifarios" orderBy="vigente_desde" canDelete buscador="Buscar tarifario…"
            help="Tarifarios por km (FETRA, CATAC, DAS). Cada versión es un renglón; los valores por km se suben abajo desde un Excel. Desactivá las versiones viejas."
            columns={[{ key: "nombre", label: "Nombre", type: "text", placeholder: "FETRA / Dic26" }, { key: "vigente_desde", label: "Vigente desde", type: "date" }, { key: "activo", label: "Activo", type: "bool" }]} />
          <ValoresTarifario tarifarios={tarifarios} />
        </div>
      )}
    </div>
  );
}

function ValoresTarifario({ tarifarios }) {
  const [t, setT] = useState("");
  const [n, setN] = useState(null);
  const [km, setKm] = useState("");
  const [valor, setValor] = useState(null);
  const [prev, setPrev] = useState(null);
  const [msg, setMsg] = useState(null);
  const [subiendo, setSubiendo] = useState(false);
  useEffect(() => {
    setN(null); setValor(null); setPrev(null);
    if (t) supabase.from("tarifario_km").select("km", { count: "exact", head: true }).eq("tarifario_id", t).then(({ count }) => setN(count ?? 0));
  }, [t]);
  const consultar = async () => {
    const k = Math.round(Number(String(km).replace(",", ".")));
    if (!t || !k) return;
    const { data } = await supabase.from("tarifario_km").select("km, valor").eq("tarifario_id", t).gte("km", k).order("km").limit(1);
    setValor(data?.[0] || null);
  };
  const leer = async (file) => {
    setMsg(null);
    try {
      const wb = XLSX.read(await file.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
      const out = [];
      for (const r of rows) {
        // Si la celda ya es número (lo normal en Excel), se usa tal cual: no hay que tocar el punto decimal
        // (antes un valor con 3 decimales, ej. 14718.265, se leía como 14718265).
        const a = typeof r[0] === "number" ? r[0] : Number(String(r[0] ?? "").replace(",", "."));
        const b = typeof r[1] === "number" ? r[1] : Number(String(r[1] ?? "").replace(/\$|\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
        if (Number.isInteger(a) && a > 0 && b >= 0 && !Number.isNaN(b)) out.push({ km: a, valor: b });
      }
      if (!out.length) return setMsg({ e: true, t: "No encontré filas con Km (columna A) y Valor (columna B)." });
      setPrev(out);
    } catch { setMsg({ e: true, t: "No pude leer el archivo." }); }
  };
  const guardar = async () => {
    setSubiendo(true);
    await supabase.from("tarifario_km").delete().eq("tarifario_id", t);
    for (let i = 0; i < prev.length; i += 500) {
      const { error } = await supabase.from("tarifario_km").insert(prev.slice(i, i + 500).map((r) => ({ ...r, tarifario_id: t })));
      if (error) { setSubiendo(false); return setMsg({ e: true, t: friendlyError(error) }); }
    }
    setSubiendo(false); setMsg({ t: `Listo: ${prev.length} valores guardados.` }); setPrev(null); setN(prev.length);
  };
  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-3 space-y-2.5 text-[13px]">
      <div className="font-medium text-stone-800">Valores por km</div>
      <div className="flex flex-wrap items-end gap-2">
        <select value={t} onChange={(e) => setT(e.target.value)} className={inp}><option value="">Elegí un tarifario…</option>{tarifarios.map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.activo ? "" : " (inactivo)"}</option>)}</select>
        {t && <span className="text-stone-500">{n == null ? "…" : `${n} valores cargados`}</span>}
      </div>
      {t && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-stone-600">Consultar:</span>
            <input value={km} onChange={(e) => setKm(e.target.value)} inputMode="numeric" placeholder="km" className={`${inp} w-24`} />
            <button onClick={consultar} className="px-3 py-1.5 rounded-md border border-stone-300">Ver valor</button>
            {valor && <span>{valor.km} km → <b>{fmtMonto(valor.valor)}</b> por tonelada</span>}
          </div>
          <div className="space-y-1">
            <div className="text-stone-600">Subir valores desde Excel: columna A = Km, columna B = $ por tonelada (reemplaza los cargados).</div>
            <input type="file" accept=".xlsx,.xls,.xlsb,.csv" onChange={(e) => e.target.files?.[0] && leer(e.target.files[0])} />
            {prev && (
              <div className="flex flex-wrap items-center gap-2">
                <span>{prev.length} filas · km {prev[0].km} → {fmtMonto(prev[0].valor)} … km {prev[prev.length - 1].km} → {fmtMonto(prev[prev.length - 1].valor)}</span>
                <button disabled={subiendo} onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white disabled:opacity-50">{subiendo ? "Guardando…" : "Reemplazar valores"}</button>
              </div>
            )}
          </div>
        </>
      )}
      {msg && <div className={msg.e ? "text-red-700" : "text-emerald-700"}>{msg.t}</div>}
    </div>
  );
}
