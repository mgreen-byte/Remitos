"use client";
// Comparar transportes (Admin y Logística): cotizador para un viaje y tabla de tarifas por distancia.
// Usa las tarifas vigentes de cada transporte con las mismas reglas que Movimientos (migration_138).
import { useEffect, useMemo, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum, friendlyError } from "@/lib/util";

const pesos = (n) => (n == null ? "—" : "$ " + Math.round(Number(n)).toLocaleString("es-AR"));
const num = (t) => Number(String(t ?? "").replace(/\./g, "").replace(",", ".")) || 0;
const KMS_TABLA = [50, 100, 200, 300, 400, 500, 700, 1000];
const EQ = "Equipo completo"; // semi o chasis con acoplado

// Tipo de equipo, para comparar peras con peras. Tarifarios por tn: la unidad del aforo; tarifas propias: el concepto.
function equipoDe(r) {
  // "Equipo completo" = semi o chasis con acoplado (≈ 28 tn): son comparables entre sí.
  if (r.fuente === "tarifario") return r.equipo === "Semi" ? EQ : /bitren/i.test(r.equipo) ? "Bitren" : r.equipo;
  const t = String(r.equipo || "").toLowerCase();
  if (/ch(asis)?\s*\/\s*ac|chasis\s*(y|\/)\s*acop/.test(t)) return EQ;
  if (/utilitario/.test(t)) return "Utilitario";
  if (/carret/.test(t)) return "Carretón";
  if (/camilla/.test(t)) return "Camilla";
  if (/balanc/.test(t)) return "Balancín";
  if (/chasis/.test(t)) return "Chasis";
  if (/equipo|semi/.test(t)) return EQ;
  return "Otros";
}

export default function ComparativoPage() {
  return <AuthGuard roles={["admin", "logistica"]}>{(profile) => <Comparativo profile={profile} />}</AuthGuard>;
}

function Comparativo({ profile }) {
  const [tab, setTab] = useState("cotizar");
  return (
    <NavBar profile={profile}>
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <header>
          <h1 className="text-[20px] sm:text-[22px] font-semibold text-stone-900">Comparar transportes</h1>
          <p className="text-stone-500 text-[13px]">Con las tarifas vigentes de cada transporte (tarifario por tonelada con su aforo y descuento, o tarifa propia por km / monto fijo). Importes sin IVA, con el total con IVA al lado.</p>
        </header>
        <div className="flex gap-1.5 text-[13.5px]">
          {[["cotizar", "Cotizar un viaje"], ["tabla", "Tabla de tarifas"]].map(([k, t]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-3.5 py-1.5 rounded-md border ${tab === k ? "bg-emerald-700 text-white border-emerald-700" : "bg-white text-stone-700 border-stone-300"}`}>{t}</button>
          ))}
        </div>
        {tab === "cotizar" ? <Cotizar /> : <Tabla />}
      </div>
    </NavBar>
  );
}

function useTarifas(kms, kg) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const clave = JSON.stringify([kms, kg]);
  useEffect(() => {
    if (!kms.length || kms.some((k) => !(k > 0))) { setRows(null); return; }
    let vivo = true;
    const t = setTimeout(() => {
      supabase.rpc("comparar_tarifas", { p_kms: kms, p_kg: kg > 0 ? kg : null }).then(({ data, error: e }) => {
        if (!vivo) return;
        if (e) { setError(/comparar_tarifas/.test(e.message || "") ? "Falta correr la migration_138 en Supabase." : friendlyError(e)); setRows([]); return; }
        setError("");
        setRows((data || []).map((r) => ({ ...r, cat: equipoDe(r) })));
      });
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [clave]); // eslint-disable-line react-hooks/exhaustive-deps
  return [rows, error];
}

const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-sm bg-white";

function Filtros({ cats, cat, setCat, fijos, setFijos, hayFijos }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
      <span className="text-stone-500 mr-1" title="Equipo completo = semi o chasis con acoplado">Equipo:</span>
      {[...cats.filter((c) => c === EQ), ...cats.filter((c) => c !== EQ), "Todos"].map((c) => (
        <button key={c} onClick={() => setCat(c)} className={`px-2.5 py-1 rounded-full border ${cat === c ? "bg-stone-800 text-white border-stone-800" : "bg-white text-stone-700 border-stone-300"}`}>{c}</button>
      ))}
      {hayFijos && <label className="ml-2 flex items-center gap-1.5 text-stone-600 cursor-pointer"><input type="checkbox" checked={fijos} onChange={(e) => setFijos(e.target.checked)} /> incluir montos fijos (movimientos locales / cortos)</label>}
    </div>
  );
}

function Cotizar() {
  const [km, setKm] = useState("");
  const [kg, setKg] = useState("");
  const [cat, setCat] = useState(EQ);
  const [fijos, setFijos] = useState(false);
  const kmN = Math.round(num(km)), kgN = num(kg);
  const [rows, error] = useTarifas(kmN > 0 ? [kmN] : [], kgN);
  const cats = useMemo(() => [...new Set((rows || []).filter((r) => fijos || r.modo !== "fijo").map((r) => r.cat))].sort(), [rows, fijos]);
  const vis = useMemo(() => (rows || [])
    .filter((r) => (fijos || r.modo !== "fijo") && (cat === "Todos" || r.cat === cat))
    .map((r) => ({ ...r, c: r.costos?.[0] || {} }))
    .sort((a, b) => (a.c.subtotal ?? Infinity) - (b.c.subtotal ?? Infinity)), [rows, cat, fijos]);
  const min = vis.find((r) => r.c.subtotal != null)?.c.subtotal;
  const max = [...vis].reverse().find((r) => r.c.subtotal != null)?.c.subtotal;
  const tn = (r) => (kgN > 0 ? kgN / 1000 : r.aforo || null);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label className="text-stone-500">Km del recorrido<br /><input value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder="350" className={`${inp} w-32`} /></label>
        <label className="text-stone-500">Kg a cargar (opcional)<br /><input value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder="28000" className={`${inp} w-36`} /></label>
        <div className="text-[12px] text-stone-500 max-w-md pb-1">En los tarifarios por tonelada se cobra el mayor entre el aforo de la unidad y los kg cargados. Sin kg, se usa el aforo.</div>
      </div>
      {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
      {!(kmN > 0) && <div className="panel p-5 text-sm text-stone-500">Poné los km del recorrido para comparar.</div>}
      {kmN > 0 && rows === null && <div className="text-sm text-stone-500">Calculando…</div>}
      {kmN > 0 && rows && (
        <>
          <Filtros cats={cats} cat={cat} setCat={setCat} fijos={fijos} setFijos={setFijos} hayFijos={(rows || []).some((r) => r.modo === "fijo")} />
          {min != null && max != null && vis.length > 1 && <div className="text-[13px] text-stone-600">Del más barato al más caro: <b>{pesos(min)}</b> → <b>{pesos(max)}</b> · diferencia <b>{Math.round(((max - min) / min) * 100)} %</b></div>}
          <div className="panel overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-stone-50 text-stone-500 text-[11.5px] uppercase tracking-wide">
                <tr><th className="text-left p-2">#</th><th className="text-left p-2">Transporte</th>{cat === "Todos" && <th className="text-left p-2">Equipo</th>}<th className="text-left p-2">Tarifa</th><th className="text-right p-2">Base</th><th className="text-right p-2">Viaje sin IVA</th><th className="text-right p-2">Con IVA</th><th className="text-right p-2">$/km</th><th className="text-right p-2">$/tn</th><th className="text-right p-2">vs. más barato</th></tr>
              </thead>
              <tbody>
                {vis.map((r, i) => {
                  const s = r.c.subtotal;
                  return (
                    <tr key={i} className={`border-t border-stone-100 ${s != null && s === min ? "bg-emerald-50" : ""}`}>
                      <td className="p-2 text-stone-400">{s != null ? i + 1 : ""}</td>
                      <td className="p-2 font-medium">{r.transporte}</td>
                      {cat === "Todos" && <td className="p-2">{r.cat}</td>}
                      <td className="p-2 text-stone-600">{r.tarifa}{r.descuento > 0 && <span className="text-stone-400 whitespace-nowrap"> · −{fmtNum(r.descuento)} %</span>}{r.fuente === "tarifario" && r.equipo !== "Semi" && <span className="text-stone-400"> · aforo {r.equipo}</span>}</td>
                      <td className="p-2 text-right text-stone-600 whitespace-nowrap">
                        {r.modo === "tn" ? <>{pesos(r.c.valor)}/tn × {fmtNum(Math.round((r.aforo || 0) * 100) / 100)} tn</> : r.modo === "km" ? <>{pesos(r.c.valor)}/km</> : <>monto fijo</>}
                      </td>
                      <td className="p-2 text-right font-semibold whitespace-nowrap">{s != null ? pesos(s) : <span className="text-amber-700 font-normal">{r.c.falta || "—"}</span>}</td>
                      <td className="p-2 text-right text-stone-600 whitespace-nowrap">{s != null ? pesos(s * 1.21) : ""}</td>
                      <td className="p-2 text-right text-stone-600 whitespace-nowrap">{s != null ? pesos(s / kmN) : ""}</td>
                      <td className="p-2 text-right text-stone-600 whitespace-nowrap">{s != null && tn(r) ? pesos(s / tn(r)) : ""}</td>
                      <td className="p-2 text-right whitespace-nowrap">{s != null && min ? (s === min ? <span className="text-emerald-700 font-medium">el más barato</span> : `+${Math.round(((s - min) / min) * 100)} %`) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="text-[12px] text-stone-500">$/tn: en los tarifarios, sobre las tn que se cobran (aforo o kg cargados); en las tarifas por km, sobre los kg que cargaste (sin kg no se calcula).</div>
        </>
      )}
    </div>
  );
}

function Tabla() {
  const [kmsTxt, setKmsTxt] = useState(KMS_TABLA.join(", "));
  const [kg, setKg] = useState("");
  const [cat, setCat] = useState(EQ);
  const [fijos, setFijos] = useState(false);
  const [ver, setVer] = useState("viaje"); // viaje | tn | km
  const kms = useMemo(() => [...new Set(kmsTxt.split(/[^\d]+/).map((x) => parseInt(x, 10)).filter((x) => x > 0))].sort((a, b) => a - b).slice(0, 20), [kmsTxt]);
  const kgN = num(kg);
  const [rows, error] = useTarifas(kms, kgN);
  const cats = useMemo(() => [...new Set((rows || []).filter((r) => fijos || r.modo !== "fijo").map((r) => r.cat))].sort(), [rows, fijos]);
  const vis = useMemo(() => (rows || []).filter((r) => (fijos || r.modo !== "fijo") && (cat === "Todos" || r.cat === cat))
    .sort((a, b) => (a.costos?.[Math.floor(kms.length / 2)]?.subtotal ?? Infinity) - (b.costos?.[Math.floor(kms.length / 2)]?.subtotal ?? Infinity)), [rows, cat, fijos, kms.length]);
  const valor = (r, j) => {
    const s = r.costos?.[j]?.subtotal;
    if (s == null) return null;
    if (ver === "km") return s / kms[j];
    if (ver === "tn") { const t = kgN > 0 ? kgN / 1000 : r.aforo; return t ? s / t : null; }
    return s;
  };
  const minCol = kms.map((_, j) => Math.min(...vis.map((r) => valor(r, j)).filter((x) => x != null)));

  const exportar = async () => {
    const XLSX = await import("xlsx");
    const filas = vis.map((r) => {
      const o = { Transporte: r.transporte, Equipo: r.cat, Tarifa: r.tarifa, "Descuento %": r.descuento || 0, "Aforo tn": r.aforo ?? "" };
      kms.forEach((k, j) => { const v = valor(r, j); o[`${k} km`] = v == null ? "" : Math.round(v); });
      return o;
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Tarifas");
    XLSX.writeFile(wb, `Comparativo transportes (${ver === "viaje" ? "viaje sin IVA" : ver === "tn" ? "$ por tn" : "$ por km"}).xlsx`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label className="text-stone-500">Distancias (km)<br /><input value={kmsTxt} onChange={(e) => setKmsTxt(e.target.value)} className={`${inp} w-80`} /></label>
        <label className="text-stone-500">Kg a cargar (opcional)<br /><input value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder="28000" className={`${inp} w-36`} /></label>
        <label className="text-stone-500">Mostrar<br />
          <select value={ver} onChange={(e) => setVer(e.target.value)} className={inp}><option value="viaje">Costo del viaje (sin IVA)</option><option value="tn">$ por tonelada</option><option value="km">$ por km</option></select>
        </label>
        {vis.length > 0 && <button onClick={exportar} className="ml-auto px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 text-[13px] bg-white">Exportar Excel</button>}
      </div>
      {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
      {rows === null && kms.length > 0 && <div className="text-sm text-stone-500">Calculando…</div>}
      {rows && (
        <>
          <Filtros cats={cats} cat={cat} setCat={setCat} fijos={fijos} setFijos={setFijos} hayFijos={(rows || []).some((r) => r.modo === "fijo")} />
          <div className="panel overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-stone-50 text-stone-500 text-[11px] uppercase tracking-wide">
                <tr><th className="text-left p-2">Transporte</th>{cat === "Todos" && <th className="text-left p-2">Equipo</th>}<th className="text-left p-2">Tarifa</th>{kms.map((k) => <th key={k} className="text-right p-2 whitespace-nowrap">{fmtNum(k)} km</th>)}</tr>
              </thead>
              <tbody>
                {vis.map((r, i) => (
                  <tr key={i} className="border-t border-stone-100">
                    <td className="p-2 font-medium whitespace-nowrap">{r.transporte}</td>
                    {cat === "Todos" && <td className="p-2 whitespace-nowrap">{r.cat}</td>}
                    <td className="p-2 text-stone-500 whitespace-nowrap">{r.tarifa}{r.descuento > 0 ? ` · −${fmtNum(r.descuento)} %` : ""}</td>
                    {kms.map((k, j) => { const v = valor(r, j); return <td key={k} className={`p-2 text-right whitespace-nowrap ${v != null && v === minCol[j] ? "bg-emerald-50 text-emerald-800 font-semibold" : ""}`}>{v == null ? "—" : pesos(v)}</td>; })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[12px] text-stone-500">En verde, el más barato de cada distancia. Valores sin IVA. Los tarifarios toman el tramo de km más cercano.</div>
        </>
      )}
    </div>
  );
}
