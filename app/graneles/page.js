"use client";
// Graneles (como las hojas "Graneles" y "Graneles | IP 1y2 - Contratos" del Excel de movimientos). Solo Admin.
// * Viajes: todo movimiento con CPE (mismo viaje que en Movimientos: transporte, kg enviados y descargados salen de ahí)
//   + los viajes anteriores a la plataforma (importados del Excel o cargados a mano). Detalle de granel editable.
// * Contratos: compromiso (Tn) contra enviado / entregado / aplicado.
// * Localidades AFIP: kg estimados contra kg despachados.
import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, fmtNum, friendlyError, norm } from "@/lib/util";
import { confirmar } from "@/lib/confirmar";

export default function GranelesPage() {
  return <AuthGuard roles={["admin"]}>{(profile) => <Graneles profile={profile} />}</AuthGuard>;
}

const num = (v) => (v == null || v === "" ? null : Number(v));
const CULTIVOS = ["Soja", "Maiz", "Trigo", "Otro"];
const SERVICIOS = [["flete_corto", "Flete corto"], ["flete_largo", "Flete largo"], ["secada", "Secada"], ["laboratorio", "Laboratorio"], ["zaranda", "Zaranda"], ["fumigada", "Fumigada"], ["acondicionamiento", "Acondicionamiento"]];
// Mismo criterio que Movimientos
const kgEnviadosMov = (x) => {
  const rs = (x.remitos || []).filter((r) => !r.externo && r.estado !== "anulado" && r.kg != null);
  if (rs.length) return rs.reduce((a, r) => a + Number(r.kg || 0), 0);
  return num(x.carga?.kg);
};
const kgDescMov = (x) => num(x.kg_descargados ?? x.carga?.kg_descargados);
const kg = (v) => (v == null ? "—" : fmtNum(Math.round(v)));
const tn = (v) => (v == null ? "—" : (v / 1000).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? "—" : `${(v * 100).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d })} %`);
// Humedad base de recibo por cultivo: "fuera de la base" = kg aplicados de los viajes con H % mayor a la base
const H_BASE = { Maiz: 0.145, Soja: 0.135, Trigo: 0.14 };
const fueraBase = (r) => r.h != null && H_BASE[r.cultivo] != null && r.h > H_BASE[r.cultivo] + 1e-9;
const cultivoDeLote = (nombre) => (/^MZ/i.test(nombre || "") ? "Maiz" : /^SJ/i.test(nombre || "") ? "Soja" : "Otro");
const hoyISO = () => new Date().toISOString().slice(0, 10);

// Une un movimiento con CPE (o un viaje sin movimiento) con su detalle de granel
function armarFila(mov, g, contratos, lotes) {
  const c = contratos.find((x) => x.id === g?.contrato_id);
  const l = lotes.find((x) => x.id === g?.lote_id);
  const env = mov ? kgEnviadosMov(mov) : num(g?.kg_enviados);
  const desc = mov ? kgDescMov(mov) : num(g?.kg_descargados);
  const merma = num(g?.kg_merma);
  const dif = env != null && desc != null ? desc - env : null;
  return {
    key: mov ? `${mov.k}:${mov.id}` : `g:${g.id}`,
    mov, g: g || null,
    manual: !mov,
    numero: mov?.numero || "",
    fecha: mov ? mov.fecha || mov.fecha_carga : g.fecha,
    cultivo: g?.cultivo || mov?.cultivo || "",
    tipo: g?.tipo || "",
    contrato: c || null, comprador: c?.comprador || "",
    origen: mov ? mov.origen : g.origen,
    lote: l || null, localidad: l?.nombre || "",
    destino: mov ? mov.destino : g.destino,
    transporte: mov ? [mov.transporte, mov.transporte_cuit ? `[${mov.transporte_cuit}]` : ""].filter(Boolean).join(" - ") : g.transporte,
    cpe: mov ? mov.cpe : g.cpe_propia,
    cpe_tercero: g?.cpe_tercero || "",
    comentarios: g?.comentarios || "",
    n_viaje: g?.n_viaje || "",
    env, desc, dif,
    difPct: dif != null && desc ? Math.abs(dif) / desc : null,
    merma,
    aplicados: desc != null ? desc - (merma || 0) : null,
    h: num(g?.h_pct),
    subsidiaria: mov ? mov.subsidiaria : g.subsidiaria,
    entregador: !!g?.entregador, fc_entregador: g?.fc_entregador || "",
    serv: Object.fromEntries(SERVICIOS.map(([k]) => [k, !!g?.[k]])),
    fc: g?.fc || "",
    completo: !!(g?.cultivo || mov?.cultivo) && !!g?.tipo && !!g?.contrato_id,
  };
}

function Graneles({ profile }) {
  const [pest, setPest] = useState("viajes");
  const [movs, setMovs] = useState([]);
  const [gs, setGs] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [lotes, setLotes] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [f, setF] = useState({ desde: "", hasta: "", cultivo: "", contrato: "", lote: "", q: "", falta: false });
  const [editar, setEditar] = useState(null); // fila | {nuevo:true}
  const [editC, setEditC] = useState(null);
  const [editL, setEditL] = useState(null);

  const cargar = useCallback(async () => {
    setCargando(true); setError("");
    const [m, g, c, l, t] = await Promise.all([
      supabase.rpc("movimientos", { p_desde: null, p_hasta: null }),
      supabase.from("graneles").select("*"),
      supabase.from("granel_contratos").select("*").order("comprador"),
      supabase.from("granel_lotes").select("*").order("nombre"),
      supabase.from("granel_tipos").select("*").eq("activo", true).order("nombre"),
    ]);
    setCargando(false);
    const e = m.error || g.error || c.error || l.error || t.error;
    if (e) return setError(/graneles|granel_/.test(e.message || "") ? "Falta correr migration_103.sql en Supabase." : friendlyError(e));
    setMovs((m.data || []).filter((x) => String(x.cpe || "").trim()));
    setGs(g.data || []); setContratos(c.data || []); setLotes(l.data || []); setTipos((t.data || []).map((x) => x.nombre));
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const filas = useMemo(() => {
    const porMov = new Map(gs.filter((g) => g.mov_k).map((g) => [`${g.mov_k}:${g.mov_id}`, g]));
    const a = movs.map((m) => armarFila(m, porMov.get(`${m.k}:${m.id}`), contratos, lotes));
    const b = gs.filter((g) => !g.mov_k).map((g) => armarFila(null, g, contratos, lotes));
    return [...a, ...b].sort((x, y) => String(y.fecha || "").localeCompare(String(x.fecha || "")) || String(y.n_viaje).localeCompare(String(x.n_viaje)));
  }, [movs, gs, contratos, lotes]);

  const vis = useMemo(() => {
    const q = norm(f.q);
    return filas.filter((r) =>
      (!f.desde || String(r.fecha || "") >= f.desde) && (!f.hasta || String(r.fecha || "") <= f.hasta) &&
      (!f.cultivo || r.cultivo === f.cultivo) && (!f.contrato || r.contrato?.id === f.contrato) && (!f.lote || r.lote?.id === f.lote) &&
      (!f.falta || !r.completo) &&
      (!q || norm([r.numero, r.comprador, r.origen, r.destino, r.transporte, r.cpe, r.cpe_tercero, r.n_viaje, r.localidad, r.tipo, r.comentarios, r.fc, r.fc_entregador].join(" ")).includes(q)));
  }, [filas, f]);

  const tot = useMemo(() => {
    const s = (k) => vis.reduce((a, r) => a + (r[k] || 0), 0);
    const env = s("env"), desc = s("desc");
    const conH = vis.filter((r) => r.h != null);
    return { n: vis.length, env, desc, dif: desc - env, difPct: env ? (desc - env) / env : null, merma: s("merma"), apl: s("aplicados"), h: conH.length ? conH.reduce((a, r) => a + r.h, 0) / conH.length : null, falta: filas.filter((r) => !r.completo).length };
  }, [vis, filas]);

  const exportar = () => {
    const cols = [["Fecha", (r) => (r.fecha ? fmtFecha(r.fecha) : "")], ["Movimiento", (r) => r.numero], ["Cultivo", (r) => r.cultivo], ["Tipo", (r) => r.tipo], ["Comprador", (r) => r.comprador], ["Origen", (r) => r.origen], ["Localidad AFIP", (r) => r.localidad || "N/A"], ["Destino", (r) => r.destino], ["Transporte", (r) => r.transporte], ["CPE propia", (r) => r.cpe], ["CPE tercero", (r) => r.cpe_tercero], ["Comentarios", (r) => r.comentarios], ["N° Viaje", (r) => r.n_viaje], ["Kgs. enviados", (r) => r.env], ["Kgs. descargados", (r) => r.desc], ["Diferencia env/rec", (r) => r.dif], ["% dif abs env/rec", (r) => r.difPct], ["Kgs. Merma totales", (r) => r.merma], ["Kgs. aplicados", (r) => r.aplicados], ["H %", (r) => r.h], ["Subsidiaria", (r) => r.subsidiaria], ["Entregador ?", (r) => (r.entregador ? "Si" : "No")], ["FC entregador", (r) => r.fc_entregador], ...SERVICIOS.map(([k, t]) => [t, (r) => (r.serv[k] ? "Si" : "No")]), ["FC", (r) => r.fc]];
    const ws = XLSX.utils.aoa_to_sheet([cols.map((c) => c[0]), ...vis.map((r) => cols.map((c) => c[1](r) ?? ""))]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Graneles");
    const rc = resumenContratos(filas, contratos);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Comprador", "Cultivo", "Compromiso (Tn)", "Enviado (Tn)", "Entregado (Tn)", "Aplicado (Tn)", "Pendiente (Tn)", "% Cumplido"], ...rc.map((c) => [c.comprador, c.cultivo, c.compromiso_tn, c.env / 1000, c.desc / 1000, c.apl / 1000, c.pend, c.cumplido])]), "Contratos");
    const rl = resumenLotes(filas, lotes);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Tipo de presentación", "Provincia", "Localidad", "Has declaradas SISA", "Kg estimados", "Kg despachados", "Kg stock aproximados", "% despachado"], ...rl.map((l) => [l.tipo, l.provincia, l.nombre, l.has_sisa, l.kg_estimados, l.desp, l.stock, l.pct])]), "Localidades AFIP");
    XLSX.writeFile(wb, `graneles_${hoyISO()}.xlsx`);
  };

  const lab = "block text-[11.5px] text-stone-500 mb-0.5";
  const inp = "border border-stone-300 rounded-md px-2 py-1.5 text-[13px] bg-white";
  const tab = (k, t) => <button key={k} onClick={() => setPest(k)} className={`px-3 py-1.5 rounded-md text-[13.5px] ${pest === k ? "bg-emerald-700 text-white" : "bg-white border border-stone-300 text-stone-700"}`}>{t}</button>;
  return (
    <NavBar profile={profile}>
      <div className="max-w-[1600px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-semibold text-stone-900 mr-3">Graneles</h1>
          {tab("viajes", "Viajes")}{tab("contratos", "Contratos")}{tab("lotes", "Localidades AFIP")}
          <div className="ml-auto flex gap-2">
            {pest === "viajes" && <button onClick={() => setEditar({ nuevo: true })} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 bg-white text-[13px]">+ Viaje sin movimiento</button>}
            {pest === "contratos" && <button onClick={() => setEditC({})} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 bg-white text-[13px]">+ Contrato</button>}
            {pest === "lotes" && <button onClick={() => setEditL({})} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 bg-white text-[13px]">+ Localidad AFIP</button>}
            <button onClick={exportar} disabled={!filas.length} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px] disabled:opacity-50">Exportar Excel</button>
          </div>
        </div>
        <p className="text-[12.5px] text-stone-500">Entra acá todo movimiento con CPE. Transporte, kg enviados y kg descargados son los del movimiento (se cargan una sola vez); acá se completa el detalle del granel. En estos viajes la tarifa del flete usa el mayor entre el aforo y los kg descargados.</p>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{error}</div>}

        {pest === "viajes" && <>
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-stone-200 bg-white p-3">
            <div><label className={lab}>Desde</label><input type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} className={inp} /></div>
            <div><label className={lab}>Hasta</label><input type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} className={inp} /></div>
            <div><label className={lab}>Cultivo</label><select value={f.cultivo} onChange={(e) => setF({ ...f, cultivo: e.target.value })} className={inp}><option value="">Todos</option>{CULTIVOS.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div><label className={lab}>Comprador / contrato</label><select value={f.contrato} onChange={(e) => setF({ ...f, contrato: e.target.value })} className={`${inp} max-w-[220px]`}><option value="">Todos</option>{contratos.map((c) => <option key={c.id} value={c.id}>{c.comprador} · {c.cultivo}</option>)}</select></div>
            <div><label className={lab}>Localidad AFIP</label><select value={f.lote} onChange={(e) => setF({ ...f, lote: e.target.value })} className={`${inp} max-w-[220px]`}><option value="">Todas</option>{lotes.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select></div>
            <div className="flex-1 min-w-[180px]"><label className={lab}>Buscar</label><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="CPE, N° viaje, transporte, destino…" className={`${inp} w-full`} /></div>
            <label className="flex items-center gap-1.5 text-[13px] pb-1.5"><input type="checkbox" checked={f.falta} onChange={(e) => setF({ ...f, falta: e.target.checked })} /> Falta completar ({tot.falta})</label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {[["Movimientos", fmtNum(tot.n)], ["Kg enviados", kg(tot.env)], ["Kg descargados", kg(tot.desc)], ["Diferencia env/desc", <span key="d" className={tot.dif < 0 ? "text-red-700" : ""}>{kg(tot.dif)}</span>], ["% env/desc", pct(tot.difPct, 2)], ["Kg merma", kg(tot.merma)], ["Kg aplicados", kg(tot.apl)], ["H % promedio", pct(tot.h)]].map(([t, v]) => (
              <div key={t} className="rounded-lg border border-stone-200 bg-white px-3 py-2"><div className="text-[11.5px] text-stone-500">{t}</div><div className="text-[17px] font-semibold text-stone-900">{v}</div></div>
            ))}
          </div>

          <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto">
            <table className="w-full text-[12.5px] whitespace-nowrap">
              <thead className="bg-stone-100 text-[11.5px] text-stone-600 sticky top-0">
                <tr>{["Fecha", "Cultivo", "Tipo", "Comprador", "Origen", "Localidad AFIP", "Destino", "Transporte", "CPE propia", "CPE tercero", "N° Viaje", "Kg env.", "Kg desc.", "Dif.", "% dif", "Merma", "Aplicados", "H %", "Subsidiaria", "Entreg.", "Servicios", "FC"].map((h) => <th key={h} className="px-2 py-2 text-left font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {cargando && <tr><td colSpan={22} className="px-3 py-6 text-center text-stone-500">Cargando…</td></tr>}
                {!cargando && !vis.length && <tr><td colSpan={22} className="px-3 py-6 text-center text-stone-500">No hay viajes con estos filtros.</td></tr>}
                {vis.map((r) => (
                  <tr key={r.key} onClick={() => setEditar(r)} className="border-t border-stone-100 hover:bg-emerald-50/50 cursor-pointer">
                    <td className="px-2 py-1.5">{r.fecha ? fmtFecha(r.fecha) : "—"}{r.mov && <span className="block text-[10.5px] text-sky-700">{r.numero}</span>}</td>
                    <td className="px-2 py-1.5">{r.cultivo || <span className="text-amber-700">falta</span>}</td>
                    <td className="px-2 py-1.5 max-w-[170px] truncate" title={r.tipo}>{r.tipo || <span className="text-amber-700">falta</span>}</td>
                    <td className="px-2 py-1.5 max-w-[150px] truncate" title={r.comprador}>{r.comprador || <span className="text-amber-700">falta</span>}</td>
                    <td className="px-2 py-1.5 max-w-[150px] truncate" title={r.origen}>{r.origen}</td>
                    <td className="px-2 py-1.5 max-w-[150px] truncate" title={r.localidad}>{r.localidad || "N/A"}</td>
                    <td className="px-2 py-1.5 max-w-[150px] truncate" title={r.destino}>{r.destino}</td>
                    <td className="px-2 py-1.5 max-w-[170px] truncate" title={r.transporte}>{r.transporte}</td>
                    <td className="px-2 py-1.5">{r.cpe}</td>
                    <td className="px-2 py-1.5">{r.cpe_tercero}</td>
                    <td className="px-2 py-1.5">{r.n_viaje}</td>
                    <td className="px-2 py-1.5 text-right">{kg(r.env)}</td>
                    <td className="px-2 py-1.5 text-right">{r.desc == null ? <span className="text-amber-700">falta</span> : kg(r.desc)}</td>
                    <td className={`px-2 py-1.5 text-right ${r.dif < 0 ? "text-red-700" : ""}`}>{r.dif == null ? "—" : kg(r.dif)}</td>
                    <td className="px-2 py-1.5 text-right">{pct(r.difPct, 2)}</td>
                    <td className="px-2 py-1.5 text-right">{r.merma ? kg(r.merma) : "—"}</td>
                    <td className="px-2 py-1.5 text-right font-medium">{kg(r.aplicados)}</td>
                    <td className={`px-2 py-1.5 text-right ${fueraBase(r) ? "text-red-700 font-medium" : ""}`} title={fueraBase(r) ? "Por encima de la humedad base de recibo" : undefined}>{pct(r.h)}</td>
                    <td className="px-2 py-1.5">{/ms/i.test(r.subsidiaria || "") ? "MS" : /stine/i.test(r.subsidiaria || "") ? "Stine" : r.subsidiaria}</td>
                    <td className="px-2 py-1.5">{r.entregador ? `Sí${r.fc_entregador ? ` · ${r.fc_entregador}` : ""}` : "No"}</td>
                    <td className="px-2 py-1.5 text-[11.5px] text-stone-600">{SERVICIOS.filter(([k]) => r.serv[k]).map(([, t]) => t).join(", ")}</td>
                    <td className="px-2 py-1.5">{r.fc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>}

        {pest === "contratos" && <TablaContratos filas={filas} contratos={contratos} onEditar={setEditC} />}
        {pest === "lotes" && <TablaLotes filas={filas} lotes={lotes} onEditar={setEditL} />}
      </div>

      {editar && <EditarViaje fila={editar.nuevo ? null : editar} contratos={contratos} lotes={lotes} tipos={tipos} onCerrar={() => setEditar(null)} onGuardado={() => { setEditar(null); cargar(); }} />}
      {editC && <EditarContrato c={editC} onCerrar={() => setEditC(null)} onGuardado={() => { setEditC(null); cargar(); }} />}
      {editL && <EditarLote l={editL} onCerrar={() => setEditL(null)} onGuardado={() => { setEditL(null); cargar(); }} />}
    </NavBar>
  );
}

// ---------- Contratos ----------
function resumenContratos(filas, contratos) {
  return contratos.map((c) => {
    const fs = filas.filter((r) => r.contrato?.id === c.id);
    const env = fs.reduce((a, r) => a + (r.env || 0), 0), desc = fs.reduce((a, r) => a + (r.desc || 0), 0), apl = fs.reduce((a, r) => a + (r.aplicados || 0), 0);
    const comp = num(c.compromiso_tn);
    return { ...c, n: fs.length, env, desc, apl, pend: comp != null ? comp - apl / 1000 : null, cumplido: comp ? apl / 1000 / comp : null };
  });
}
function TablaContratos({ filas, contratos, onEditar }) {
  const rc = useMemo(() => resumenContratos(filas, contratos), [filas, contratos]);
  const t = rc.reduce((a, c) => ({ comp: a.comp + (num(c.compromiso_tn) || 0), env: a.env + c.env, desc: a.desc + c.desc, apl: a.apl + c.apl, n: a.n + c.n }), { comp: 0, env: 0, desc: 0, apl: 0, n: 0 });
  const fb = Object.entries(H_BASE).map(([c, b]) => { const xs = filas.filter((r) => r.cultivo === c); const tot = xs.reduce((a, r) => a + (r.desc || 0), 0), fu = xs.filter(fueraBase).reduce((a, r) => a + (r.aplicados || 0), 0); return { c, b, tot, fu, n: xs.filter(fueraBase).length }; }).filter((x) => x.tot > 0);
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] text-stone-500">Suma todos los viajes de cada comprador (sin filtro de fechas). Aplicado = kg descargados − merma. Pendiente y % cumplido, sobre lo aplicado. Tocá un contrato para editarlo.</p>
      <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto">
        <table className="w-full text-[13px] whitespace-nowrap">
          <thead className="bg-stone-100 text-[11.5px] text-stone-600"><tr>{["Comprador", "Cultivo", "Viajes", "Compromiso (Tn)", "Enviado (Tn)", "Entregado (Tn)", "Aplicado (Tn)", "Pendiente (Tn)", "% Cumplido"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i > 1 ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>
            {rc.map((c) => (
              <tr key={c.id} onClick={() => onEditar(c)} className={`border-t border-stone-100 hover:bg-emerald-50/50 cursor-pointer ${c.activo ? "" : "text-stone-400"}`}>
                <td className="px-3 py-1.5 font-medium">{c.comprador}{c.notas && <span className="block text-[11px] font-normal text-stone-500">{c.notas}</span>}</td>
                <td className="px-3 py-1.5">{c.cultivo}</td>
                <td className="px-3 py-1.5 text-right">{c.n}</td>
                <td className="px-3 py-1.5 text-right">{c.compromiso_tn != null ? fmtNum(c.compromiso_tn) : "—"}</td>
                <td className="px-3 py-1.5 text-right">{tn(c.env)}</td>
                <td className="px-3 py-1.5 text-right">{tn(c.desc)}</td>
                <td className="px-3 py-1.5 text-right font-medium">{tn(c.apl)}</td>
                <td className={`px-3 py-1.5 text-right ${c.pend != null && c.pend < 0 ? "text-emerald-700" : ""}`}>{c.pend == null ? "—" : c.pend.toLocaleString("es-AR", { maximumFractionDigits: 1 })}</td>
                <td className="px-3 py-1.5 text-right">
                  {c.cumplido == null ? "—" : <span className="inline-flex items-center gap-2"><span className="inline-block w-16 h-1.5 rounded bg-stone-200 overflow-hidden"><span className={`block h-full ${c.cumplido >= 1 ? "bg-emerald-600" : "bg-amber-500"}`} style={{ width: `${Math.min(100, c.cumplido * 100)}%` }} /></span>{pct(c.cumplido, 0)}</span>}
                </td>
              </tr>
            ))}
            <tr className="border-t-2 border-stone-300 font-semibold bg-stone-50"><td className="px-3 py-2" colSpan={2}>Total</td><td className="px-3 py-2 text-right">{t.n}</td><td className="px-3 py-2 text-right">{fmtNum(t.comp)}</td><td className="px-3 py-2 text-right">{tn(t.env)}</td><td className="px-3 py-2 text-right">{tn(t.desc)}</td><td className="px-3 py-2 text-right">{tn(t.apl)}</td><td colSpan={2} /></tr>
          </tbody>
        </table>
      </div>
      <div className="text-[13px] font-semibold text-stone-800 pt-3">Fuera de la base (humedad de recibo)</div>
      <p className="text-[12.5px] text-stone-500">Kg aplicados de los viajes con H % mayor a la base de recibo de cada cultivo (maíz 14,5 %, soja 13,5 %, trigo 14,0 %), sobre el total de kg descargados del cultivo.</p>
      <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto max-w-3xl">
        <table className="w-full text-[13px] whitespace-nowrap">
          <thead className="bg-stone-100 text-[11.5px] text-stone-600"><tr>{["Cultivo", "H° base", "Viajes fuera", "Kg fuera de la base", "Kg descargados (total)", "% > base"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i > 0 ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>{fb.map((x) => <tr key={x.c} className="border-t border-stone-100"><td className="px-3 py-1.5 font-medium">{x.c}</td><td className="px-3 py-1.5 text-right">{pct(x.b)}</td><td className="px-3 py-1.5 text-right">{x.n}</td><td className="px-3 py-1.5 text-right">{kg(x.fu)}</td><td className="px-3 py-1.5 text-right">{kg(x.tot)}</td><td className="px-3 py-1.5 text-right font-medium">{pct(x.tot ? x.fu / x.tot : null)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Localidades AFIP ----------
function resumenLotes(filas, lotes) {
  return lotes.map((l) => {
    const desp = filas.filter((r) => r.lote?.id === l.id).reduce((a, r) => a + (r.env || 0), 0);
    const est = num(l.kg_estimados);
    return { ...l, desp, stock: est != null ? est - desp : null, pct: est ? desp / est : null };
  });
}
function TablaLotes({ filas, lotes, onEditar }) {
  const rl = useMemo(() => resumenLotes(filas, lotes), [filas, lotes]);
  const grupos = [...new Set(rl.map((l) => l.tipo || "Sin tipo"))];
  const totCult = ["Soja", "Maiz"].map((c) => { const xs = rl.filter((l) => cultivoDeLote(l.nombre) === c); const est = xs.reduce((a, l) => a + (num(l.kg_estimados) || 0), 0), desp = xs.reduce((a, l) => a + l.desp, 0), has = xs.reduce((a, l) => a + (num(l.has_sisa) || 0), 0); return { c, est, desp, has, stock: est - desp, pct: est ? desp / est : null }; });
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] text-stone-500">Kg despachados = kg enviados de los viajes de esa localidad (sin filtro de fechas). Tocá una localidad para editarla.</p>
      <div className="rounded-lg border border-stone-200 bg-white overflow-x-auto">
        <table className="w-full text-[13px] whitespace-nowrap">
          <thead className="bg-stone-100 text-[11.5px] text-stone-600"><tr>{["Localidad AFIP", "Provincia", "Has SISA", "Kg estimados", "Kg despachados", "Kg stock aprox.", "% despachado"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i > 1 ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>
            {grupos.map((g) => [
              <tr key={g} className="bg-emerald-50/60"><td colSpan={7} className="px-3 py-1.5 text-[12px] font-semibold text-emerald-900">{g}</td></tr>,
              ...rl.filter((l) => (l.tipo || "Sin tipo") === g).map((l) => (
                <tr key={l.id} onClick={() => onEditar(l)} className={`border-t border-stone-100 hover:bg-emerald-50/50 cursor-pointer ${l.activo ? "" : "text-stone-400"}`}>
                  <td className="px-3 py-1.5 font-medium">{l.nombre}</td>
                  <td className="px-3 py-1.5">{l.provincia}</td>
                  <td className="px-3 py-1.5 text-right">{l.has_sisa != null ? fmtNum(l.has_sisa) : "—"}</td>
                  <td className="px-3 py-1.5 text-right">{kg(num(l.kg_estimados))}</td>
                  <td className="px-3 py-1.5 text-right">{kg(l.desp)}</td>
                  <td className={`px-3 py-1.5 text-right ${l.stock < 0 ? "text-red-700" : ""}`}>{kg(l.stock)}</td>
                  <td className="px-3 py-1.5 text-right">{pct(l.pct, 0)}</td>
                </tr>
              )),
            ])}
            {totCult.map((t) => <tr key={t.c} className="border-t-2 border-stone-300 font-semibold bg-stone-50"><td className="px-3 py-2" colSpan={2}>Total {t.c === "Soja" ? "SJ" : "MZ"}</td><td className="px-3 py-2 text-right">{fmtNum(t.has)}</td><td className="px-3 py-2 text-right">{kg(t.est)}</td><td className="px-3 py-2 text-right">{kg(t.desp)}</td><td className="px-3 py-2 text-right">{kg(t.stock)}</td><td className="px-3 py-2 text-right">{pct(t.pct, 0)}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Modales ----------
function Modal({ titulo, onCerrar, children, ancho = "max-w-3xl" }) {
  useEffect(() => { const k = (e) => e.key === "Escape" && onCerrar(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onCerrar]);
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-3 sm:p-8" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className={`w-full ${ancho} rounded-xl bg-white shadow-xl`}>
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3"><h2 className="text-[16px] font-semibold text-stone-900">{titulo}</h2><button onClick={onCerrar} className="text-stone-400 text-[20px] leading-none px-1" aria-label="Cerrar">×</button></div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}
const lab = "block text-[11.5px] text-stone-500 mb-0.5";
const inp = "border border-stone-300 rounded-md px-2 py-1.5 text-[13px] bg-white w-full";
const aTxt = (v) => (v == null ? "" : String(v));
const aNum = (v) => String(v ?? "").replace(/\./g, "").replace(",", ".").trim();

function EditarViaje({ fila, contratos, lotes, tipos, onCerrar, onGuardado }) {
  const g = fila?.g || {};
  const manual = !fila || fila.manual;
  const [d, setD] = useState({
    cultivo: fila?.cultivo || "", tipo: g.tipo || "", contrato_id: g.contrato_id || "", lote_id: g.lote_id || "",
    cpe_tercero: aTxt(g.cpe_tercero), n_viaje: aTxt(g.n_viaje), kg_merma: aTxt(g.kg_merma), h: g.h_pct != null ? String(Math.round(g.h_pct * 1000) / 10).replace(".", ",") : "",
    entregador: !!g.entregador, fc_entregador: aTxt(g.fc_entregador), fc: aTxt(g.fc), comentarios: aTxt(g.comentarios),
    ...Object.fromEntries(SERVICIOS.map(([k]) => [k, !!g[k]])),
    // viaje de la plataforma: se guardan en el movimiento
    cpe: aTxt(fila?.mov?.cpe), kg_descargados: aTxt(fila?.mov ? fila.desc : ""),
    // viaje sin movimiento
    fecha: aTxt(g.fecha || (!fila ? hoyISO() : "")), origen: aTxt(g.origen), destino: aTxt(g.destino), transporte: aTxt(g.transporte), cpe_propia: aTxt(g.cpe_propia), kg_enviados: aTxt(g.kg_enviados), kg_desc_m: aTxt(g.kg_descargados), subsidiaria: aTxt(g.subsidiaria),
  });
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  const set = (k) => (e) => setD({ ...d, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const contratosCult = contratos.filter((c) => c.activo && (!d.cultivo || c.cultivo === d.cultivo || c.id === d.contrato_id));
  const lotesCult = lotes.filter((l) => l.activo || l.id === d.lote_id);
  const desc = num(aNum(fila?.mov ? d.kg_descargados : d.kg_desc_m)), merma = num(aNum(d.kg_merma));
  const env = fila?.mov ? fila.env : num(aNum(d.kg_enviados));

  const guardar = async () => {
    setMsg("");
    const h = d.h === "" ? "" : Number(String(d.h).replace(",", ".")) / 100;
    if (h !== "" && (isNaN(h) || h < 0 || h >= 1)) return setMsg("La humedad va en %, por ejemplo 13,5.");
    for (const [k, t] of [["kg_merma", "La merma"], ...(fila?.mov ? [["kg_descargados", "Los kg descargados"]] : [["kg_enviados", "Los kg enviados"], ["kg_desc_m", "Los kg descargados"]])]) {
      if (d[k] !== "" && isNaN(Number(aNum(d[k])))) return setMsg(`${t}: escribí solo números.`);
    }
    if (manual && !d.fecha) return setMsg("Falta la fecha.");
    setGuardando(true);
    const datos = {
      cultivo: d.cultivo, tipo: d.tipo, contrato_id: d.contrato_id, lote_id: d.lote_id, cpe_tercero: d.cpe_tercero, n_viaje: d.n_viaje,
      kg_merma: aNum(d.kg_merma), h_pct: h === "" ? "" : String(h), entregador: d.entregador, fc_entregador: d.entregador ? d.fc_entregador : "", fc: d.fc, comentarios: d.comentarios,
      ...Object.fromEntries(SERVICIOS.map(([k]) => [k, d[k]])),
      ...(manual ? { fecha: d.fecha, origen: d.origen, destino: d.destino, transporte: d.transporte, cpe_propia: d.cpe_propia, kg_enviados: aNum(d.kg_enviados), kg_descargados: aNum(d.kg_desc_m), subsidiaria: d.subsidiaria } : {}),
    };
    let r;
    if (!fila) r = await supabase.rpc("crear_granel_manual", { p_datos: datos });
    else {
      // CPE y kg descargados van al movimiento (los mismos que se ven en Movimientos)
      if (fila.mov && (d.cpe !== aTxt(fila.mov.cpe) || aNum(d.kg_descargados) !== aNum(aTxt(fila.desc)))) {
        if (!d.cpe.trim() && !(await confirmar("Sin CPE, este viaje sale de Graneles (sigue en Movimientos). ¿Seguir?", { aceptar: "Sí, quitar CPE" }))) { setGuardando(false); return; }
        const m = await supabase.rpc("editar_movimientos", { p_items: [{ k: fila.mov.k, id: fila.mov.id }], p_datos: { cpe: d.cpe, kg_descargados: aNum(d.kg_descargados) } });
        if (m.error) { setGuardando(false); return setMsg(friendlyError(m.error)); }
      }
      r = await supabase.rpc("guardar_granel", { p_k: fila.mov ? fila.mov.k : null, p_id: fila.mov ? fila.mov.id : null, p_granel: fila.mov ? null : g.id, p_datos: datos });
    }
    setGuardando(false);
    if (r.error) return setMsg(friendlyError(r.error));
    onGuardado();
  };
  const borrar = async () => {
    if (!(await confirmar("¿Borrar este viaje de Graneles?", { aceptar: "Borrar", peligro: true }))) return;
    const { error } = await supabase.rpc("borrar_granel_manual", { p_granel: g.id });
    if (error) return setMsg(friendlyError(error));
    onGuardado();
  };

  const titulo = !fila ? "Viaje sin movimiento en la plataforma" : fila.mov ? `Granel · ${fila.numero}` : `Granel · ${fila.n_viaje || "viaje"} del ${fila.fecha ? fmtFecha(fila.fecha) : "—"}`;
  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <div className="space-y-4">
        {fila?.mov && (
          <div className="rounded-md border border-sky-200 bg-sky-50/60 p-3 text-[13px] space-y-1">
            <div><b>{fila.fecha ? fmtFecha(fila.fecha) : "—"}</b> · {fila.origen} → {fila.destino}</div>
            <div className="text-stone-600">{fila.transporte || "Sin transporte"} · {fila.subsidiaria || "—"}</div>
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div><label className={lab}>CPE propia</label><input value={d.cpe} onChange={set("cpe")} className={inp} /></div>
              <div><label className={lab}>Kg enviados</label><div className="py-1.5 font-medium">{kg(fila.env)}</div></div>
              <div><label className={lab}>Kg descargados</label><input value={d.kg_descargados} onChange={set("kg_descargados")} inputMode="decimal" className={`${inp} text-right`} /></div>
            </div>
            <div className="text-[11.5px] text-stone-500">CPE y kg descargados son los del movimiento: si los cambiás acá, cambian también en Movimientos (y en la tarifa del flete).</div>
          </div>
        )}
        {manual && (
          <div className="rounded-md border border-stone-200 bg-stone-50 p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[13px]">
            <div><label className={lab}>Fecha *</label><input type="date" value={d.fecha} onChange={set("fecha")} className={inp} /></div>
            <div className="sm:col-span-3"><label className={lab}>Transporte</label><input value={d.transporte} onChange={set("transporte")} className={inp} /></div>
            <div className="col-span-2"><label className={lab}>Origen</label><input value={d.origen} onChange={set("origen")} className={inp} /></div>
            <div className="col-span-2"><label className={lab}>Destino</label><input value={d.destino} onChange={set("destino")} className={inp} /></div>
            <div><label className={lab}>CPE propia</label><input value={d.cpe_propia} onChange={set("cpe_propia")} className={inp} /></div>
            <div><label className={lab}>Kg enviados</label><input value={d.kg_enviados} onChange={set("kg_enviados")} inputMode="decimal" className={`${inp} text-right`} /></div>
            <div><label className={lab}>Kg descargados</label><input value={d.kg_desc_m} onChange={set("kg_desc_m")} inputMode="decimal" className={`${inp} text-right`} /></div>
            <div><label className={lab}>Subsidiaria</label><select value={d.subsidiaria} onChange={set("subsidiaria")} className={inp}><option value="">—</option><option>MS Technologies SRL</option><option>Stine Seed Argentina SRL</option></select></div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[13px]">
          <div><label className={lab}>Cultivo</label><select value={d.cultivo} onChange={set("cultivo")} className={inp}><option value="">—</option>{CULTIVOS.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="sm:col-span-3"><label className={lab}>Tipo</label><input list="granel-tipos" value={d.tipo} onChange={set("tipo")} placeholder="Elegí o escribí uno nuevo" className={inp} /><datalist id="granel-tipos">{tipos.map((t) => <option key={t} value={t} />)}</datalist></div>
          <div className="col-span-2"><label className={lab}>Comprador / contrato</label><select value={d.contrato_id} onChange={set("contrato_id")} className={inp}><option value="">N/A</option>{contratosCult.map((c) => <option key={c.id} value={c.id}>{c.comprador} · {c.cultivo}</option>)}</select></div>
          <div className="col-span-2"><label className={lab}>Localidad AFIP</label><select value={d.lote_id} onChange={set("lote_id")} className={inp}><option value="">N/A</option>{lotesCult.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select></div>
          <div><label className={lab}>N° de viaje</label><input value={d.n_viaje} onChange={set("n_viaje")} placeholder="Ej. DSC-12" className={inp} /></div>
          <div><label className={lab}>CPE de tercero</label><input value={d.cpe_tercero} onChange={set("cpe_tercero")} className={inp} /></div>
          <div><label className={lab}>Kg merma (liquidación)</label><input value={d.kg_merma} onChange={set("kg_merma")} inputMode="decimal" className={`${inp} text-right`} /></div>
          <div><label className={lab}>H %</label><input value={d.h} onChange={set("h")} inputMode="decimal" placeholder="Ej. 13,5" className={`${inp} text-right`} /></div>
        </div>
        <div className="rounded-md bg-stone-50 border border-stone-200 px-3 py-2 text-[13px] flex flex-wrap gap-x-5 gap-y-1">
          <span>Diferencia env/desc: <b className={desc != null && env != null && desc - env < 0 ? "text-red-700" : ""}>{desc != null && env != null ? kg(desc - env) : "—"}</b></span>
          <span>Kg aplicados: <b>{desc != null ? kg(desc - (merma || 0)) : "—"}</b></span>
        </div>

        <div className="space-y-2 text-[13px]">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={d.entregador} onChange={set("entregador")} /> Entregador</label>
            {d.entregador && <div className="flex items-center gap-1.5"><span className="text-stone-500">FC entregador</span><input value={d.fc_entregador} onChange={set("fc_entregador")} placeholder="Ej. A2-79524" className="border border-stone-300 rounded-md px-2 py-1 text-[13px] w-40" /></div>}
          </div>
          <div><span className={lab}>Servicios</span><div className="flex flex-wrap gap-x-4 gap-y-1">{SERVICIOS.map(([k, t]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={d[k]} onChange={set(k)} /> {t}</label>)}</div></div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <div><label className={lab}>FC</label><input value={d.fc} onChange={set("fc")} className={inp} /></div>
            <div className="sm:col-span-3"><label className={lab}>Comentarios</label><input value={d.comentarios} onChange={set("comentarios")} className={inp} /></div>
          </div>
        </div>
        {g.editado_por && <div className="text-[11.5px] text-stone-400">Última edición: {g.editado_por}{g.editado_at ? ` · ${new Date(g.editado_at).toLocaleString("es-AR")}` : ""}</div>}
        {msg && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
        <div className="flex items-center gap-2 pt-1">
          <button onClick={guardar} disabled={guardando} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[13.5px] disabled:opacity-60">{guardando ? "Guardando…" : "Guardar"}</button>
          <button onClick={onCerrar} className="px-4 py-2 rounded-md border border-stone-300 text-[13.5px]">Cancelar</button>
          {fila && fila.manual && <button onClick={borrar} className="ml-auto text-[12.5px] text-red-700 underline">Borrar viaje</button>}
        </div>
      </div>
    </Modal>
  );
}

function EditarContrato({ c, onCerrar, onGuardado }) {
  const [d, setD] = useState({ comprador: c.comprador || "", cultivo: c.cultivo || "Soja", compromiso_tn: aTxt(c.compromiso_tn), notas: aTxt(c.notas), activo: c.activo ?? true });
  const [msg, setMsg] = useState("");
  const guardar = async () => {
    if (!d.comprador.trim()) return setMsg("Falta el comprador.");
    const comp = aNum(d.compromiso_tn);
    if (comp !== "" && isNaN(Number(comp))) return setMsg("Compromiso: escribí solo números (toneladas).");
    const fila = { comprador: d.comprador.trim(), cultivo: d.cultivo, compromiso_tn: comp === "" ? null : Number(comp), notas: d.notas.trim() || null, activo: d.activo };
    const { error } = c.id ? await supabase.from("granel_contratos").update(fila).eq("id", c.id) : await supabase.from("granel_contratos").insert(fila);
    if (error) return setMsg(/duplicate|unique/i.test(error.message) ? "Ya existe ese comprador para ese cultivo." : friendlyError(error));
    onGuardado();
  };
  return (
    <Modal titulo={c.id ? "Editar contrato" : "Nuevo contrato"} onCerrar={onCerrar} ancho="max-w-lg">
      <div className="grid grid-cols-2 gap-2 text-[13px]">
        <div className="col-span-2"><label className={lab}>Comprador / contrato *</label><input value={d.comprador} onChange={(e) => setD({ ...d, comprador: e.target.value })} placeholder="Ej. Allaria Cto 119590" className={inp} /></div>
        <div><label className={lab}>Cultivo</label><select value={d.cultivo} onChange={(e) => setD({ ...d, cultivo: e.target.value })} className={inp}>{CULTIVOS.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div><label className={lab}>Compromiso (Tn)</label><input value={d.compromiso_tn} onChange={(e) => setD({ ...d, compromiso_tn: e.target.value })} inputMode="decimal" placeholder="Vacío = sin compromiso" className={`${inp} text-right`} /></div>
        <div className="col-span-2"><label className={lab}>Notas</label><input value={d.notas} onChange={(e) => setD({ ...d, notas: e.target.value })} className={inp} /></div>
        <label className="col-span-2 flex items-center gap-1.5"><input type="checkbox" checked={d.activo} onChange={(e) => setD({ ...d, activo: e.target.checked })} /> Activo (aparece para elegir en los viajes)</label>
      </div>
      {msg && <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
      <div className="flex gap-2 pt-3"><button onClick={guardar} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[13.5px]">Guardar</button><button onClick={onCerrar} className="px-4 py-2 rounded-md border border-stone-300 text-[13.5px]">Cancelar</button></div>
    </Modal>
  );
}

function EditarLote({ l, onCerrar, onGuardado }) {
  const [d, setD] = useState({ nombre: l.nombre || "", tipo: l.tipo || "", provincia: l.provincia || "", has_sisa: aTxt(l.has_sisa), kg_estimados: aTxt(l.kg_estimados), activo: l.activo ?? true });
  const [msg, setMsg] = useState("");
  const guardar = async () => {
    if (!d.nombre.trim()) return setMsg("Falta la localidad AFIP.");
    const has = aNum(d.has_sisa), est = aNum(d.kg_estimados);
    if ((has !== "" && isNaN(Number(has))) || (est !== "" && isNaN(Number(est)))) return setMsg("Has y kg: escribí solo números.");
    const fila = { nombre: d.nombre.trim(), tipo: d.tipo.trim() || null, provincia: d.provincia.trim() || null, has_sisa: has === "" ? null : Number(has), kg_estimados: est === "" ? null : Number(est), activo: d.activo };
    const { error } = l.id ? await supabase.from("granel_lotes").update(fila).eq("id", l.id) : await supabase.from("granel_lotes").insert(fila);
    if (error) return setMsg(/duplicate|unique/i.test(error.message) ? "Ya existe esa localidad AFIP." : friendlyError(error));
    onGuardado();
  };
  return (
    <Modal titulo={l.id ? "Editar localidad AFIP" : "Nueva localidad AFIP"} onCerrar={onCerrar} ancho="max-w-lg">
      <div className="grid grid-cols-2 gap-2 text-[13px]">
        <div className="col-span-2"><label className={lab}>Localidad AFIP *</label><input value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} placeholder="Ej. SJ-Venado Tuerto / MS 25-26" className={inp} /></div>
        <div className="col-span-2"><label className={lab}>Tipo de presentación</label><input value={d.tipo} onChange={(e) => setD({ ...d, tipo: e.target.value })} placeholder="Ej. IP2 - COSECHA 25/26" className={inp} /></div>
        <div><label className={lab}>Provincia</label><input value={d.provincia} onChange={(e) => setD({ ...d, provincia: e.target.value })} className={inp} /></div>
        <div><label className={lab}>Has declaradas SISA</label><input value={d.has_sisa} onChange={(e) => setD({ ...d, has_sisa: e.target.value })} inputMode="decimal" className={`${inp} text-right`} /></div>
        <div className="col-span-2"><label className={lab}>Kg estimados</label><input value={d.kg_estimados} onChange={(e) => setD({ ...d, kg_estimados: e.target.value })} inputMode="decimal" className={`${inp} text-right`} /></div>
        <label className="col-span-2 flex items-center gap-1.5"><input type="checkbox" checked={d.activo} onChange={(e) => setD({ ...d, activo: e.target.checked })} /> Activa (aparece para elegir en los viajes)</label>
      </div>
      {msg && <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
      <div className="flex gap-2 pt-3"><button onClick={guardar} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[13.5px]">Guardar</button><button onClick={onCerrar} className="px-4 py-2 rounded-md border border-stone-300 text-[13.5px]">Cancelar</button></div>
    </Modal>
  );
}
