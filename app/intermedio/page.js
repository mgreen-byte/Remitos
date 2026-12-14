"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum, norm, friendlyError } from "@/lib/util";
import { leerSatus, esStine, loteDe, claveLote, plantaDe } from "@/lib/satusExcel";

// Stock intermedio de maíz (desgranado y calibrado, sin curar ni embolsar), bolsón por bolsón (migration_122).
// Se actualiza subiendo el Excel de existencias de Satus. También compara los pallets de Satus con el stock de la plataforma.
export default function IntermedioPage() {
  return <AuthGuard roles={["admin", "logistica", "consulta"]}>{(profile) => <Intermedio profile={profile} />}</AuthGuard>;
}

const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-[13px] bg-white";
const lab = "block text-[11.5px] text-stone-500 mb-0.5";
const kgTxt = (n) => `${fmtNum(Math.round(Number(n || 0)))} kg`;
const nroDe = (b) => [b.letra, b.numero].filter(Boolean).join("-");

function Intermedio({ profile }) {
  const opera = ["admin", "logistica"].includes(profile.rol);
  const [bs, setBs] = useState([]);
  const [plantas, setPlantas] = useState([]);
  const [imps, setImps] = useState([]);
  const [falta, setFalta] = useState(false);
  const [msg, setMsg] = useState({ tipo: "", texto: "" });
  const [f, setF] = useState({ planta: "", hibrido: "", campania: "", q: "" });
  const [abiertos, setAbiertos] = useState(new Set());
  const [archivo, setArchivo] = useState(null); // { nombre, filas }

  const cargar = async () => {
    const todos = [];
    for (let d = 0; ; d += 1000) {
      const { data, error } = await supabase.from("intermedio_bolsones").select("*").eq("estado", "stock").order("id").range(d, d + 999);
      if (error) { if (/intermedio_bolsones/.test(error.message || "")) setFalta(true); else setMsg({ tipo: "error", texto: friendlyError(error) }); return; }
      todos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const [pl, im] = await Promise.all([
      supabase.from("plantas").select("id, nombre").eq("activa", true).order("nombre"),
      supabase.from("intermedio_importes").select("*").order("at", { ascending: false }).limit(30),
    ]);
    setBs(todos); setPlantas(pl.data || []); setImps(im.data || []);
  };
  useEffect(() => { cargar(); }, []);

  const plPorId = useMemo(() => Object.fromEntries(plantas.map((p) => [p.id, p.nombre])), [plantas]);
  const vis = useMemo(() => bs.filter((b) => (!f.planta || b.planta_id === f.planta) && (!f.hibrido || b.hibrido === f.hibrido) && (!f.campania || b.campania === f.campania)
    && (!f.q.trim() || norm(`${b.id_sip} ${nroDe(b)} ${b.lote} ${b.hibrido} ${b.campo} ${b.lote_campo}`).includes(norm(f.q)))), [bs, f]);
  const grupos = useMemo(() => {
    const m = new Map();
    vis.forEach((b) => {
      const k = `${b.planta_id}|${b.hibrido}|${b.lote}|${b.campania || ""}`;
      if (!m.has(k)) m.set(k, { k, planta_id: b.planta_id, hibrido: b.hibrido, lote: b.lote, campania: b.campania, bs: [] });
      m.get(k).bs.push(b);
    });
    const out = [...m.values()];
    out.forEach((g) => g.bs.sort((a, b) => String(a.numero).localeCompare(String(b.numero), undefined, { numeric: true })));
    return out.sort((a, b) => (plPorId[a.planta_id] || "").localeCompare(plPorId[b.planta_id] || "") || a.hibrido.localeCompare(b.hibrido) || a.lote.localeCompare(b.lote));
  }, [vis, plPorId]);
  const kgVis = vis.reduce((a, b) => a + Number(b.kg), 0);
  const hibridos = [...new Set(bs.map((b) => b.hibrido))].sort();
  const campanias = [...new Set(bs.map((b) => b.campania).filter(Boolean))].sort();

  const elegirArchivo = async (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    setMsg({ tipo: "", texto: "" });
    try {
      const r = await leerSatus(file);
      if (r.error) return setMsg({ tipo: "error", texto: r.error });
      setArchivo({ nombre: file.name, filas: r.filas });
    } catch (x) { setMsg({ tipo: "error", texto: `No pude leer el archivo: ${x.message}` }); }
  };

  const exportar = () => {
    const filas = vis.map((b) => ({ Planta: plPorId[b.planta_id] || "", Híbrido: b.hibrido, Lote: b.lote, Calibre: b.calibre, Batch: b.batch, Campaña: b.campania, "ID SIP": b.id_sip, "N°": nroDe(b), Kg: Number(b.kg), Formato: b.formato, CUP: b.cup, Campo: b.campo, "Lote campo": b.lote_campo }));
    const res = grupos.map((g) => ({ Planta: plPorId[g.planta_id] || "", Híbrido: g.hibrido, Lote: g.lote, Campaña: g.campania, Bolsones: g.bs.length, Kg: g.bs.reduce((a, b) => a + Number(b.kg), 0) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res), "Resumen");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Bolsones");
    XLSX.writeFile(wb, `Stock intermedio ${new Date().toLocaleDateString("es-AR").replace(/\//g, "-")}.xlsx`);
  };

  return (
    <NavBar profile={profile}>
      <main className="max-w-[1500px] mx-auto px-3 py-4 md:p-6 space-y-4 min-w-0">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <h1 className="text-xl font-semibold text-stone-900">Stock intermedio</h1>
            <div className="text-[13px] text-stone-500">Maíz desgranado y calibrado, en bolsones, todavía sin curar ni embolsar. Se actualiza con el Excel de existencias de Satus.</div>
          </div>
          <div className="ml-auto flex gap-2">
            {opera && !falta && (
              <label className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] cursor-pointer">
                Subir Excel de Satus
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={elegirArchivo} />
              </label>
            )}
            <button onClick={exportar} disabled={!vis.length} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 text-[13px] disabled:opacity-40">Exportar Excel</button>
          </div>
        </div>

        {falta && <div className="text-sm rounded p-3 border bg-amber-50 border-amber-200 text-amber-800">Falta correr migration_122.sql en Supabase.</div>}
        {msg.texto && <div className={`text-sm rounded p-3 border ${msg.tipo === "error" ? "bg-red-50 border-red-200 text-red-800" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}>{msg.texto}</div>}

        {archivo && <Importar archivo={archivo} plantas={plantas} onCerrar={() => setArchivo(null)} onListo={(t) => { setMsg({ tipo: "ok", texto: t }); cargar(); }} setMsg={setMsg} />}

        <div className="panel p-3 flex flex-wrap items-end gap-3">
          <div><label className={lab}>Planta</label><select value={f.planta} onChange={(e) => setF({ ...f, planta: e.target.value })} className={inp}><option value="">Todas</option>{plantas.filter((p) => bs.some((b) => b.planta_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></div>
          <div><label className={lab}>Híbrido</label><select value={f.hibrido} onChange={(e) => setF({ ...f, hibrido: e.target.value })} className={inp}><option value="">Todos</option>{hibridos.map((h) => <option key={h}>{h}</option>)}</select></div>
          <div><label className={lab}>Campaña</label><select value={f.campania} onChange={(e) => setF({ ...f, campania: e.target.value })} className={inp}><option value="">Todas</option>{campanias.map((h) => <option key={h}>{h}</option>)}</select></div>
          <div><label className={lab}>Buscar</label><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="ID SIP, N°, lote, campo…" className={`${inp} w-60`} /></div>
          <div className="ml-auto text-[13px] text-stone-600"><b>{fmtNum(vis.length)}</b> bolsones · <b>{kgTxt(kgVis)}</b> · {fmtNum(grupos.length)} lotes</div>
        </div>

        <div className="panel overflow-x-auto">
          <table className="min-w-full text-[13px]">
            <thead><tr className="text-left text-[11.5px] text-stone-500 border-b border-stone-200 bg-stone-50 whitespace-nowrap">
              <th className="px-3 py-2 font-medium">Planta</th><th className="px-3 py-2 font-medium">Híbrido</th><th className="px-3 py-2 font-medium">Lote</th><th className="px-3 py-2 font-medium">Campaña</th>
              <th className="px-3 py-2 font-medium text-right">Bolsones</th><th className="px-3 py-2 font-medium text-right">Kg</th>
            </tr></thead>
            <tbody>
              {grupos.map((g) => {
                const ab = abiertos.has(g.k), kg = g.bs.reduce((a, b) => a + Number(b.kg), 0);
                return (
                  <Fragment key={g.k}>
                    <tr className="border-b border-stone-100 hover:bg-stone-50 cursor-pointer" onClick={() => setAbiertos((s) => { const n = new Set(s); n.has(g.k) ? n.delete(g.k) : n.add(g.k); return n; })}>
                      <td className="px-3 py-1.5 whitespace-nowrap"><span className="text-stone-400 mr-1">{ab ? "▾" : "▸"}</span>{plPorId[g.planta_id] || "—"}</td>
                      <td className="px-3 py-1.5 font-medium">{g.hibrido}</td>
                      <td className="px-3 py-1.5 font-mono whitespace-nowrap">{g.lote}</td>
                      <td className="px-3 py-1.5">{g.campania || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtNum(g.bs.length)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums font-medium">{kgTxt(kg)}</td>
                    </tr>
                    {ab && (
                      <tr className="border-b border-stone-200 bg-stone-50/70"><td colSpan={6} className="px-3 py-2">
                        <table className="text-[12.5px] whitespace-nowrap">
                          <thead><tr className="text-left text-stone-500"><th className="pr-5 font-medium">ID SIP</th><th className="pr-5 font-medium">N°</th><th className="pr-5 font-medium text-right">Kg</th><th className="pr-5 font-medium">Formato</th><th className="pr-5 font-medium">Campo</th><th className="pr-5 font-medium">Lote campo</th></tr></thead>
                          <tbody>{g.bs.map((b) => (
                            <tr key={b.id}><td className="pr-5 font-mono">{b.id_sip}</td><td className="pr-5 font-mono">{nroDe(b)}</td><td className="pr-5 text-right tabular-nums">{kgTxt(b.kg)}</td><td className="pr-5">{b.formato}</td><td className="pr-5">{b.campo}</td><td className="pr-5">{b.lote_campo}</td></tr>
                          ))}</tbody>
                        </table>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
              {!grupos.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-stone-500">{falta ? "" : bs.length ? "Nada con esos filtros." : "Todavía no hay stock intermedio. Subí el Excel de Satus."}</td></tr>}
            </tbody>
            {grupos.length > 1 && <tfoot><tr className="font-semibold border-t border-stone-300"><td className="px-3 py-2" colSpan={4}>Total</td><td className="px-3 py-2 text-right tabular-nums">{fmtNum(vis.length)}</td><td className="px-3 py-2 text-right tabular-nums">{kgTxt(kgVis)}</td></tr></tfoot>}
          </table>
        </div>

        {imps.length > 0 && (
          <div className="panel p-3">
            <div className="font-semibold text-stone-800 text-[14px] mb-1.5">Actualizaciones con el Excel de Satus</div>
            <table className="text-[12.5px] whitespace-nowrap">
              <thead><tr className="text-left text-stone-500"><th className="pr-5 font-medium">Fecha</th><th className="pr-5 font-medium">Planta</th><th className="pr-5 font-medium">Archivo</th><th className="pr-5 font-medium text-right">Bolsones</th><th className="pr-5 font-medium text-right">Kg</th><th className="pr-5 font-medium text-right">Nuevos</th><th className="pr-5 font-medium text-right">Cambiados</th><th className="pr-5 font-medium text-right">Bajas</th><th className="font-medium">Por</th></tr></thead>
              <tbody>{imps.map((i) => (
                <tr key={i.id}><td className="pr-5">{new Date(i.at).toLocaleString("es-AR")}</td><td className="pr-5">{plPorId[i.planta_id] || "—"}</td><td className="pr-5">{i.archivo}</td><td className="pr-5 text-right">{fmtNum(i.total)}</td><td className="pr-5 text-right">{kgTxt(i.kg)}</td><td className="pr-5 text-right">{i.nuevos}</td><td className="pr-5 text-right">{i.cambiados}</td><td className="pr-5 text-right">{i.bajas}</td><td>{i.por}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </main>
    </NavBar>
  );
}

// Subir el Excel: bolsones de Stine por planta (vista previa → aplicar) y comparación de pallets con el stock de la plataforma
function Importar({ archivo, plantas, onCerrar, onListo, setMsg }) {
  const bolsones = archivo.filas.filter((x) => x.bulto === "BOLSON" && esStine(x));
  const pallets = archivo.filas.filter((x) => x.bulto === "PALLET" && esStine(x));
  const nombresExcel = [...new Set(archivo.filas.filter(esStine).map((x) => x.planta))].sort();
  const [mapa, setMapa] = useState(() => Object.fromEntries(nombresExcel.map((n) => [n, plantaDe(n, plantas)?.id || ""])));
  const [prev, setPrev] = useState({}); // planta Excel → resultado de la vista previa
  const [ocupado, setOcupado] = useState("");
  const [tab, setTab] = useState("bolsones");

  const filasDe = (n) => bolsones.filter((x) => x.planta === n).map((x) => ({ id_sip: x.id_sip, letra: x.letra, numero: x.numero, kg: String(x.kg), calibre: x.calibre, batch: x.batch, hibrido: x.hibrido, formato: x.formato, cup: x.cup, campania: x.campania, campo: x.campo, lote_campo: x.lote_campo }));
  const correr = async (n, aplicar) => {
    if (!mapa[n]) return setMsg({ tipo: "error", texto: `Elegí la planta de la plataforma para "${n}".` });
    setOcupado(n + aplicar);
    const { data, error } = await supabase.rpc("intermedio_importar", { p_planta: mapa[n], p_filas: filasDe(n), p_archivo: archivo.nombre, p_aplicar: aplicar });
    setOcupado("");
    if (error) return setMsg({ tipo: "error", texto: friendlyError(error) });
    setPrev((p) => ({ ...p, [n]: data }));
    if (aplicar) onListo(`${plantas.find((p) => p.id === mapa[n])?.nombre}: ${fmtNum(data.total)} bolsones (${kgTxt(data.kg)}) · ${data.nuevos.length} nuevos · ${data.cambios.length} cambiados · ${data.bajas.length} bajas.`);
  };
  useEffect(() => { nombresExcel.filter((n) => bolsones.some((x) => x.planta === n) && mapa[n]).forEach((n) => correr(n, false)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="panel p-4 space-y-3 border-emerald-300">
      <div className="flex items-center gap-2">
        <div className="font-semibold text-stone-800">Excel de Satus · {archivo.nombre}</div>
        <button onClick={onCerrar} className="ml-auto text-stone-500">✕</button>
      </div>
      <div className="text-[12.5px] text-stone-600">Del archivo se toman solo los de Stine (PARTIDA = STINE). <b>{fmtNum(bolsones.length)}</b> bolsones ({kgTxt(bolsones.reduce((a, x) => a + x.kg, 0))}) y <b>{fmtNum(pallets.length)}</b> pallets ({fmtNum(pallets.reduce((a, x) => a + x.cantidad, 0))} bolsas).</div>
      <div className="flex gap-1">
        {[["bolsones", "Bolsones (stock intermedio)"], ["pallets", "Pallets vs. stock de la plataforma"]].map(([k, t]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3 py-1.5 rounded-md text-[13px] border ${tab === k ? "bg-stone-800 text-white border-stone-800" : "bg-white border-stone-300 text-stone-700"}`}>{t}</button>
        ))}
      </div>

      {tab === "bolsones" && nombresExcel.filter((n) => bolsones.some((x) => x.planta === n)).map((n) => {
        const p = prev[n], cant = bolsones.filter((x) => x.planta === n);
        return (
          <div key={n} className="rounded-md border border-stone-200 p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <b>{n}</b><span className="text-stone-500">{fmtNum(cant.length)} bolsones · {kgTxt(cant.reduce((a, x) => a + x.kg, 0))}</span>
              <span className="text-stone-400">→</span>
              <select value={mapa[n]} onChange={(e) => { setMapa({ ...mapa, [n]: e.target.value }); setPrev((x) => ({ ...x, [n]: null })); }} className={inp}><option value="">Elegí la planta…</option>{plantas.map((pl) => <option key={pl.id} value={pl.id}>{pl.nombre}</option>)}</select>
              {!p && mapa[n] && <button onClick={() => correr(n, false)} disabled={!!ocupado} className="px-2.5 py-1 rounded border border-stone-300 text-[12.5px]">Ver cambios</button>}
            </div>
            {p && (
              <>
                <div className="text-[13px]">
                  {p.aplicado ? <span className="text-emerald-800 font-medium">✓ Aplicado. </span> : null}
                  <b className="text-emerald-800">{p.nuevos.length}</b> nuevos · <b className="text-sky-800">{p.cambios.length}</b> cambiados · <b className="text-red-700">{p.bajas.length}</b> se dan de baja (no figuran en el archivo) · {fmtNum(p.total - p.nuevos.length - p.cambios.length)} sin cambios
                </div>
                {(p.cambios.length > 0 || p.bajas.length > 0) && (
                  <div className="max-h-48 overflow-y-auto text-[12px] rounded bg-stone-50 border border-stone-200 p-2 space-y-0.5">
                    {p.cambios.map((x) => <div key={`c${x.id_sip}`}><span className="text-sky-800">Cambia</span> {x.id_sip} · {x.hibrido} · {x.lote}: {x.cambio}</div>)}
                    {p.bajas.map((x) => <div key={`b${x.id_sip}`}><span className="text-red-700">Baja</span> {x.id_sip} · {x.hibrido} · {x.lote} · {kgTxt(x.kg)}</div>)}
                  </div>
                )}
                {!p.aplicado && <button onClick={() => correr(n, true)} disabled={!!ocupado} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-50">{ocupado === n + true ? "Aplicando…" : "Aplicar"}</button>}
              </>
            )}
          </div>
        );
      })}
      {tab === "bolsones" && !bolsones.length && <div className="text-[13px] text-stone-500">El archivo no tiene bolsones de Stine.</div>}

      {tab === "pallets" && <Pallets pallets={pallets} nombresExcel={nombresExcel.filter((n) => pallets.some((x) => x.planta === n))} mapa={mapa} setMapa={setMapa} plantas={plantas} />}
    </div>
  );
}

// Pallets de Stine en Satus (bolsas por lote) contra el stock de la plataforma en esa planta
function Pallets({ pallets, nombresExcel, mapa, setMapa, plantas }) {
  const [stock, setStock] = useState(null); // planta → [{lote, producto, stock}]
  const [soloDif, setSoloDif] = useState(true);
  const ids = nombresExcel.map((n) => mapa[n]).filter(Boolean);
  useEffect(() => {
    if (!ids.length) return;
    (async () => {
      const out = {};
      for (const id of ids) {
        const { data } = await supabase.from("lotes").select("lote, stock, producto:productos(nombre, presentacion, categoria)").eq("planta_id", id).gt("stock", 0);
        out[id] = (data || []).filter((l) => l.producto?.categoria === "maiz");
      }
      setStock(out);
    })();
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="text-[12.5px] text-stone-500">Compara por lote (CALIBRE - BATCH) la cantidad de bolsas en pallets que informa Satus con el stock de maíz de la plataforma en esa planta.</div>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={soloDif} onChange={(e) => setSoloDif(e.target.checked)} />Mostrar solo los lotes con diferencia</label>
      {nombresExcel.map((n) => {
        const pid = mapa[n];
        const sat = new Map();
        pallets.filter((x) => x.planta === n).forEach((x) => {
          const k = claveLote(loteDe(x));
          const e = sat.get(k) || { lote: loteDe(x), hibrido: x.hibrido, formato: x.formato, bolsas: 0, pallets: 0 };
          e.bolsas += x.cantidad; e.pallets += 1; sat.set(k, e);
        });
        const pla = new Map();
        (stock?.[pid] || []).forEach((l) => {
          const k = claveLote(l.lote);
          const e = pla.get(k) || { lote: l.lote, productos: new Set(), bolsas: 0 };
          e.bolsas += Number(l.stock); e.productos.add(l.producto?.nombre); pla.set(k, e);
        });
        const claves = [...new Set([...sat.keys(), ...pla.keys()])].sort();
        const filas = claves.map((k) => ({ k, s: sat.get(k), p: pla.get(k), dif: (pla.get(k)?.bolsas || 0) - (sat.get(k)?.bolsas || 0) }));
        const conDif = filas.filter((x) => Math.abs(x.dif) > 0.001);
        const totS = filas.reduce((a, x) => a + (x.s?.bolsas || 0), 0), totP = filas.reduce((a, x) => a + (x.p?.bolsas || 0), 0);
        return (
          <div key={n} className="rounded-md border border-stone-200 p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <b>{n}</b><span className="text-stone-400">→</span>
              <select value={pid || ""} onChange={(e) => setMapa({ ...mapa, [n]: e.target.value })} className={inp}><option value="">Elegí la planta…</option>{plantas.map((pl) => <option key={pl.id} value={pl.id}>{pl.nombre}</option>)}</select>
              {pid && stock && <span className={conDif.length ? "text-orange-700 font-medium" : "text-emerald-700 font-medium"}>{conDif.length ? `${conDif.length} lote(s) con diferencia` : "✓ Coincide todo"}</span>}
              {pid && stock && <span className="text-stone-500">· Satus {fmtNum(totS)} bolsas · Plataforma {fmtNum(totP)} bolsas</span>}
            </div>
            {pid && stock && (soloDif ? conDif : filas).length > 0 && (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="text-[12.5px] whitespace-nowrap">
                  <thead className="sticky top-0 bg-white"><tr className="text-left text-stone-500"><th className="pr-5 font-medium">Lote</th><th className="pr-5 font-medium">Híbrido (Satus)</th><th className="pr-5 font-medium">Formato</th><th className="pr-5 font-medium">Producto (plataforma)</th><th className="pr-5 font-medium text-right">Satus</th><th className="pr-5 font-medium text-right">Plataforma</th><th className="font-medium text-right">Diferencia</th></tr></thead>
                  <tbody>{(soloDif ? conDif : filas).map((x) => (
                    <tr key={x.k} className="border-t border-stone-100">
                      <td className="pr-5 font-mono">{x.s?.lote || x.p?.lote}</td><td className="pr-5">{x.s?.hibrido || "—"}</td><td className="pr-5">{x.s?.formato || "—"}</td>
                      <td className="pr-5">{x.p ? [...x.p.productos].join(", ") : <span className="text-red-700">no está</span>}</td>
                      <td className="pr-5 text-right tabular-nums">{x.s ? fmtNum(x.s.bolsas) : <span className="text-red-700">no está</span>}</td>
                      <td className="pr-5 text-right tabular-nums">{x.p ? fmtNum(x.p.bolsas) : "—"}</td>
                      <td className={`text-right tabular-nums font-medium ${Math.abs(x.dif) > 0.001 ? "text-orange-700" : "text-emerald-700"}`}>{x.dif > 0 ? "+" : ""}{fmtNum(x.dif)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {pid && !stock && <div className="text-[12.5px] text-stone-400">Leyendo el stock de la plataforma…</div>}
          </div>
        );
      })}
      <div className="text-[12px] text-stone-500">Diferencia = plataforma − Satus. Positiva: la plataforma tiene más bolsas que las que informa Satus.</div>
    </div>
  );
}
