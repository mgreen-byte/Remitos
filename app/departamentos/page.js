"use client";
// Encargado de departamento (solicitante con departamentos asignados): todos los pedidos internos cargados a
// sus departamentos, de cualquier área, desde el 1/12/2026, con el costo del flete y su parte del reparto.
import { useEffect, useMemo, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, fmtNum, friendlyError } from "@/lib/util";
import { nombrePunto, lugarTexto, cargaTexto } from "@/lib/pedidosInternos";

const DESDE_MIN = "2026-12-01";
const pesos = (n) => "$ " + Math.round(Number(n || 0)).toLocaleString("es-AR");
const pct = (n) => String(Math.round(Number(n) * 100) / 100).replace(".", ",") + " %";
const estado = (x) => (x.estado === "cancelado" ? "Cancelado" : x.entrega_at ? "Entregado" : x.salida_at ? "En viaje" : x.transporte ? "Asignado" : x.estado === "confirmado" ? "Confirmado" : "Por confirmar");
const COLOR = { Cancelado: "bg-red-100 text-red-700", Entregado: "bg-stone-100 text-stone-700", "En viaje": "bg-indigo-100 text-indigo-800", Asignado: "bg-emerald-100 text-emerald-800", Confirmado: "bg-sky-100 text-sky-800", "Por confirmar": "bg-amber-100 text-amber-800" };
// Costo del flete: el facturado si ya se cargó; si no, el estimado por tarifa. Sin IVA.
const costo = (x) => (x.costo_facturado != null ? { v: Number(x.costo_facturado), t: "facturado" } : x.costo_estimado != null ? { v: Number(x.costo_estimado), t: "estimado" } : null);
const miPct = (x, dep) => (x.mios || []).filter((d) => !dep || d.id === dep).reduce((a, d) => a + Number(d.pct || 0), 0);

export default function DepartamentosPage() {
  return <AuthGuard roles={["solicitante"]}>{(profile) => <Departamentos profile={profile} />}</AuthGuard>;
}

function Departamentos({ profile }) {
  const [desde, setDesde] = useState(DESDE_MIN);
  const [hasta, setHasta] = useState("");
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const [dep, setDep] = useState("");
  const [area, setArea] = useState("");
  const [est, setEst] = useState("");
  const [busca, setBusca] = useState("");

  useEffect(() => {
    let vivo = true;
    setLista(null); setError("");
    supabase.rpc("pedidos_departamento", { p_desde: desde || DESDE_MIN, p_hasta: hasta || null }).then(({ data, error: e }) => {
      if (!vivo) return;
      if (e) { setError(friendlyError(e)); setLista([]); return; }
      setLista(data || []);
    });
    return () => { vivo = false; };
  }, [desde, hasta]);

  const misDeps = useMemo(() => {
    const m = new Map();
    (lista || []).forEach((x) => (x.mios || []).forEach((d) => m.set(d.id, d.nombre)));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [lista]);
  const areas = useMemo(() => [...new Set((lista || []).map((x) => x.area).filter(Boolean))].sort(), [lista]);
  const vis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista || []).filter((x) => (!dep || (x.mios || []).some((d) => d.id === dep)) && (!area || x.area === area) && (!est || estado(x) === est)
      && (!q || [x.numero, nombrePunto(x.carga), nombrePunto(x.descarga), x.transporte, x.solicitante_nombre, x.area].join(" ").toLowerCase().includes(q)));
  }, [lista, dep, area, est, busca]);
  const tot = vis.reduce((a, x) => { const c = costo(x); if (c && x.estado !== "cancelado") { a.total += c.v; a.mio += (c.v * miPct(x, dep)) / 100; } else if (x.estado !== "cancelado") a.sin += 1; return a; }, { total: 0, mio: 0, sin: 0 });

  const exportar = async () => {
    const XLSX = await import("xlsx");
    const filas = vis.map((x) => {
      const c = costo(x); const p = miPct(x, dep);
      return {
        "Fecha de carga": x.fecha_carga ? fmtFecha(x.fecha_carga) : "", "N°": x.numero, Estado: estado(x), Área: x.area || "", Pidió: x.solicitante_nombre || "",
        Carga: nombrePunto(x.carga), "Carga (lugar)": lugarTexto(x.carga), Descarga: nombrePunto(x.descarga), "Descarga (lugar)": lugarTexto(x.descarga),
        Mercadería: cargaTexto(x), Transporte: x.transporte || "", Km: x.km != null ? Number(x.km) : "",
        "Reparto departamentos": (x.departamentos || []).map((d) => `${d.nombre} ${pct(d.pct)}`).join(" / "),
        "Mi departamento": (x.mios || []).filter((d) => !dep || d.id === dep).map((d) => d.nombre).join(" / "), "Mi %": p,
        "Costo flete (sin IVA)": c && x.estado !== "cancelado" ? Math.round(c.v) : "", "Costo es": c ? c.t : x.costo_falta || "",
        "Mi parte (sin IVA)": c && x.estado !== "cancelado" ? Math.round((c.v * p) / 100) : "",
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Pedidos");
    XLSX.writeFile(wb, `Pedidos por departamento ${new Date().toLocaleDateString("es-AR").replace(/\//g, "-")}.xlsx`);
  };

  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-sm bg-white";
  return (
    <NavBar profile={profile}>
      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <header className="flex flex-wrap items-end gap-2">
          <div>
            <h1 className="text-[20px] sm:text-[22px] font-semibold text-stone-900">Pedidos de mis departamentos</h1>
            <p className="text-stone-500 text-[13px]">Todos los pedidos internos cargados a tus departamentos, de cualquier área, desde el 01/12/2026. Solo para consultar. Importes sin IVA.</p>
          </div>
          {vis.length > 0 && <button onClick={exportar} className="ml-auto px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 text-[13px] bg-white">Exportar Excel</button>}
        </header>

        <div className="flex flex-wrap items-end gap-2 text-[13px]">
          <label className="text-stone-500">Desde<br /><input type="date" min={DESDE_MIN} value={desde} onChange={(e) => setDesde(e.target.value < DESDE_MIN ? DESDE_MIN : e.target.value)} className={inp} /></label>
          <label className="text-stone-500">Hasta<br /><input type="date" min={DESDE_MIN} value={hasta} onChange={(e) => setHasta(e.target.value)} className={inp} /></label>
          {misDeps.length > 1 && (
            <label className="text-stone-500">Departamento<br />
              <select value={dep} onChange={(e) => setDep(e.target.value)} className={inp}><option value="">Todos los míos</option>{misDeps.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
            </label>
          )}
          {areas.length > 1 && (
            <label className="text-stone-500">Área<br />
              <select value={area} onChange={(e) => setArea(e.target.value)} className={inp}><option value="">Todas</option>{areas.map((a) => <option key={a}>{a}</option>)}</select>
            </label>
          )}
          <label className="text-stone-500">Estado<br />
            <select value={est} onChange={(e) => setEst(e.target.value)} className={inp}><option value="">Todos</option>{Object.keys(COLOR).map((k) => <option key={k}>{k}</option>)}</select>
          </label>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar N°, lugar, transporte, quién pidió…" className={`${inp} flex-1 min-w-[200px]`} />
        </div>

        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {lista === null && <div className="text-sm text-stone-500">Cargando…</div>}
        {lista && !vis.length && !error && <div className="panel p-5 text-sm text-stone-500">No hay pedidos en ese período.</div>}

        {vis.length > 0 && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="rounded-lg border border-stone-200 bg-white px-3 py-2.5"><div className="text-[22px] leading-none font-semibold text-stone-800">{vis.length}</div><div className="text-[12.5px] text-stone-600 mt-1">Pedidos</div></div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5"><div className="text-[22px] leading-none font-semibold text-emerald-900">{pesos(tot.mio)}</div><div className="text-[12.5px] text-emerald-800 mt-1">Parte de {dep ? "este departamento" : "mis departamentos"} + IVA</div></div>
              <div className="rounded-lg border border-stone-200 bg-white px-3 py-2.5"><div className="text-[22px] leading-none font-semibold text-stone-800">{pesos(tot.total)}</div><div className="text-[12.5px] text-stone-600 mt-1">Costo total de esos fletes + IVA{tot.sin > 0 && <span className="text-amber-700"> · {tot.sin} sin costo todavía</span>}</div></div>
            </div>
            <div className="space-y-2">
              {vis.map((x) => {
                const c = costo(x); const e = estado(x); const p = miPct(x, dep);
                return (
                  <div key={x.id} className="panel p-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-[13px] text-stone-600">{x.fecha_carga ? fmtFecha(x.fecha_carga) : "—"}</span>
                      <span className="font-semibold text-[15px]">{x.numero}</span>
                      <span className={`text-[11px] font-medium rounded px-1.5 py-0.5 ${COLOR[e]}`}>{e}</span>
                      <span className="text-[12.5px] text-stone-600">{x.area}{x.solicitante_nombre ? ` · pidió ${x.solicitante_nombre}` : ""}</span>
                    </div>
                    <div className="text-[13.5px]"><b>{nombrePunto(x.carga)}</b> <span className="text-stone-500">({lugarTexto(x.carga)})</span> <span className="text-stone-400">→</span> <b>{nombrePunto(x.descarga)}</b> <span className="text-stone-500">({lugarTexto(x.descarga)})</span></div>
                    <div className="text-[12.5px] text-stone-600">{[x.tipo_unidad, cargaTexto(x), x.transporte && `Transporte: ${x.transporte}`, x.km && `${fmtNum(x.km)} km`].filter(Boolean).join(" · ")}</div>
                    <div className="text-[12.5px] text-stone-700">
                      Departamentos: {(x.departamentos || []).map((d) => <span key={d.id} className={(x.mios || []).some((m) => m.id === d.id) ? "font-semibold text-emerald-800" : ""}>{d.nombre} {pct(d.pct)}</span>).reduce((a, el, i) => (i ? [...a, " / ", el] : [el]), [])}
                    </div>
                    {x.estado !== "cancelado" && (
                      <div className="text-[13px]">
                        {c ? <>Flete {c.t}: <b>{pesos(c.v)}</b> + IVA{p < 100 && <> · tu parte ({pct(p)}): <b className="text-emerald-800">{pesos((c.v * p) / 100)}</b> + IVA</>}</>
                          : <span className="text-stone-500">Costo del flete: todavía no se puede calcular{x.costo_falta ? ` (${x.costo_falta})` : ""}.</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </NavBar>
  );
}
