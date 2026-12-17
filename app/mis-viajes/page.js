"use client";
// Portal del transporte: historial de todos los viajes que hizo (desde el 1/12/2026), solo para mirar y exportar.
import { useEffect, useMemo, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, fmtNum, friendlyError } from "@/lib/util";

const DESDE_MIN = "2026-12-01";
const hoyAR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
const fh = (t) => (t ? new Date(t).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "");
const COLOR = { Entregado: "bg-stone-100 text-stone-700", "En viaje": "bg-indigo-100 text-indigo-800", Programado: "bg-emerald-100 text-emerald-800", Cancelado: "bg-red-100 text-red-700" };

export default function MisViajesPage() {
  return <AuthGuard roles={["transportista"]}>{(profile) => <MisViajes profile={profile} />}</AuthGuard>;
}

function MisViajes({ profile }) {
  const [desde, setDesde] = useState(DESDE_MIN);
  const [hasta, setHasta] = useState("");
  const [lista, setLista] = useState(null);
  const [factA, setFactA] = useState({});
  const [error, setError] = useState("");
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");

  useEffect(() => {
    let vivo = true;
    setLista(null); setError("");
    supabase.rpc("mis_viajes_historial", { p_desde: desde || DESDE_MIN, p_hasta: hasta || null }).then(({ data, error: e }) => {
      if (!vivo) return;
      if (e) { setError(friendlyError(e)); setLista([]); return; }
      setLista(data || []);
      const ids = (data || []).map((x) => x.id);
      if (ids.length) supabase.rpc("mis_facturar_a", { p_pedidos: ids }).then(({ data: fa, error: ef }) => { if (vivo && !ef) setFactA(Object.fromEntries((fa || []).map((r) => [r.pedido_id, r.facturar_a]))); });
    });
    return () => { vivo = false; };
  }, [desde, hasta]);

  const vis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista || []).filter((x) => (!tipo || x.tipo === tipo) && (!q || [x.numero, x.carga, x.destino, x.chofer, x.chasis, x.acoplado, x.remitos, x.cpe].join(" ").toLowerCase().includes(q)));
  }, [lista, busca, tipo]);
  const totKg = vis.reduce((a, x) => a + Number(x.kg || 0), 0);
  const totDesc = vis.reduce((a, x) => a + Number(x.kg_descargados || 0), 0);
  const totKm = vis.reduce((a, x) => a + Number(x.km || 0), 0);
  const variosT = new Set((lista || []).map((x) => x.transporte)).size > 1;

  const exportar = async () => {
    const XLSX = await import("xlsx");
    const filas = vis.map((x) => ({
      "Fecha de carga": x.fecha ? fmtFecha(x.fecha) : "", "N°": x.numero, Tipo: x.tipo, Estado: x.estado,
      Carga: x.carga || "", Destino: x.destino || "", "Tipo de unidad": x.tipo_unidad || "",
      Chofer: x.chofer || "", Chasis: x.chasis || "", Acoplado: x.acoplado || "",
      Remitos: x.remitos || "", CPE: x.cpe || "", Unidades: x.unidades != null ? Number(x.unidades) : "", "Kg enviados": x.kg != null ? Math.round(Number(x.kg)) : "", "Kg descargados": x.kg_descargados != null ? Math.round(Number(x.kg_descargados)) : "", Granel: x.granel ? "Sí" : "No", Km: x.km != null ? Number(x.km) : "",
      Salida: fh(x.salida_at), Entrega: fh(x.entrega_at), ...(variosT ? { Transporte: x.transporte } : {}), "Facturar a": factA[x.id] || "",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), "Viajes");
    XLSX.writeFile(wb, `Historial de viajes ${fmtFecha(desde || DESDE_MIN).replace(/\//g, "-")} al ${fmtFecha(hasta || hoyAR()).replace(/\//g, "-")}.xlsx`);
  };

  const inp = "border border-stone-300 rounded-md px-2.5 py-1.5 text-sm bg-white";
  return (
    <NavBar profile={profile}>
      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <header className="flex flex-wrap items-end gap-2">
          <div>
            <h1 className="text-[20px] sm:text-[22px] font-semibold text-stone-900">Historial de viajes</h1>
            <p className="text-stone-500 text-[13px]">Todos los viajes que hiciste para Stine desde el 01/12/2026: órdenes de carga y movimientos internos. Solo para consultar.</p>
          </div>
          <a href="/mis-pedidos" className="ml-auto px-3 py-1.5 rounded-md border border-stone-300 bg-white text-[13px] text-stone-700">← Mis pedidos</a>
          {vis.length > 0 && <button onClick={exportar} className="px-3 py-1.5 rounded-md border border-emerald-700 text-emerald-800 text-[13px] bg-white">Exportar Excel</button>}
        </header>

        <div className="flex flex-wrap items-end gap-2 text-[13px]">
          <label className="text-stone-500">Desde<br /><input type="date" min={DESDE_MIN} value={desde} onChange={(e) => setDesde(e.target.value < DESDE_MIN ? DESDE_MIN : e.target.value)} className={inp} /></label>
          <label className="text-stone-500">Hasta<br /><input type="date" min={DESDE_MIN} value={hasta} onChange={(e) => setHasta(e.target.value)} className={inp} /></label>
          <label className="text-stone-500">Tipo<br />
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} className={inp}>
              <option value="">Todos</option><option>Despacho</option><option>Traslado</option><option>Interno</option>
            </select>
          </label>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar N°, lugar, chofer, patente, remito…" className={`${inp} flex-1 min-w-[220px]`} />
        </div>

        {error && <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700">{error}</div>}
        {lista === null && <div className="text-sm text-stone-500">Cargando…</div>}
        {lista && !vis.length && !error && <div className="panel p-5 text-sm text-stone-500">No hay viajes en ese período.</div>}

        {vis.length > 0 && (
          <>
            <div className="text-[13px] text-stone-600"><b>{vis.length}</b> viaje{vis.length === 1 ? "" : "s"} · {fmtNum(Math.round(totKg))} kg enviados · {fmtNum(Math.round(totDesc))} kg descargados{totKm > 0 && ` · ${fmtNum(Math.round(totKm))} km`}</div>
            <div className="space-y-2">
              {vis.map((x) => (
                <div key={x.id} className="panel p-3 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-[13px] text-stone-600">{x.fecha ? fmtFecha(x.fecha) : "—"}</span>
                    <span className="font-semibold text-[15px]">{x.numero}</span>
                    <span className="text-[11px] rounded px-1.5 py-0.5 bg-teal-50 text-teal-800 border border-teal-200">{x.tipo}</span>
                    <span className={`text-[11px] font-medium rounded px-1.5 py-0.5 ${COLOR[x.estado] || ""}`}>{x.estado}</span>
                    {variosT && <span className="text-[12px] text-stone-500">{x.transporte}</span>}
                  </div>
                  <div className="text-[13.5px]"><b>{x.carga || "—"}</b> <span className="text-stone-400">→</span> <b>{x.destino || "—"}</b></div>
                  <div className="text-[12.5px] text-stone-600">
                    {[x.tipo_unidad, x.chofer, [x.chasis, x.acoplado].filter(Boolean).join(" / "), x.remitos && `Remito ${x.remitos}`, x.cpe && `CPE ${x.cpe}`, x.unidades != null && Number(x.unidades) > 0 && `${fmtNum(Number(x.unidades))} u.`, x.km != null && Number(x.km) > 0 && `${fmtNum(Number(x.km))} km`].filter(Boolean).join(" · ")}
                  </div>
                  <div className="text-[12.5px] text-stone-700">
                    Kg enviados: <b>{x.kg != null && Number(x.kg) > 0 ? fmtNum(Math.round(Number(x.kg))) : "—"}</b>
                    {" · "}Kg descargados: {x.kg_descargados != null && Number(x.kg_descargados) > 0 ? <b>{fmtNum(Math.round(Number(x.kg_descargados)))}</b> : <span className="text-amber-700">{x.granel ? "falta cargar" : "—"}</span>}
                    {x.granel && <span className="ml-2 text-[11px] rounded px-1.5 py-0.5 bg-amber-50 text-amber-800 border border-amber-200" title="Viaje de granel (con CPE): el flete se paga por los kg descargados">Granel · se paga por kg descargados</span>}
                  </div>
                  <div className="text-[12px] text-stone-500">
                    {[x.salida_at && `Salió ${fh(x.salida_at)}`, x.entrega_at && `Entregó ${fh(x.entrega_at)}`, factA[x.id] && `Facturar a: ${factA[x.id]}`].filter(Boolean).join(" · ")}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </NavBar>
  );
}
