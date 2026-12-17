"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { fmtFecha, friendlyError, urlBase } from "@/lib/util";
import { nombrePunto } from "@/lib/pedidosInternos";
import { faltanContables, textoFaltan } from "@/components/CompletarContables";

// Logística / Admin: pedidos internos con Departamento / Clase pendientes, agrupados por área,
// y un correo por área (Outlook) para avisarle a sus solicitantes que entren a completarlos.
export default function AvisoPendientesContables({ internos }) {
  const [abierto, setAbierto] = useState(false);
  const [estado, setEstado] = useState({}); // area_id → { cargando, error, correos }
  const pend = useMemo(() => (internos || []).filter(faltanContables), [internos]);
  const porArea = useMemo(() => {
    const m = new Map();
    pend.forEach((x) => { const k = x.area_id || "—"; if (!m.has(k)) m.set(k, { area_id: x.area_id, area: x.area || "Sin área", xs: [] }); m.get(k).xs.push(x); });
    return [...m.values()].sort((a, b) => String(a.area).localeCompare(String(b.area)));
  }, [pend]);
  if (!pend.length) return null;

  const armar = (g, correos) => {
    const link = `${urlBase() || "https://remitos-mu.vercel.app"}/solicitudes?pendientes=1`;
    const lineas = g.xs.map((x) => `• ${x.numero} · carga ${fmtFecha(x.fecha_carga)} · ${nombrePunto(x.carga)} → ${nombrePunto(x.descarga)} · falta: ${textoFaltan(x)}`);
    const asunto = `Pedidos de unidad con datos pendientes · ${g.area}`;
    const cuerpo = `Hola,\n\nEstos pedidos de unidad de ${g.area} tienen Departamento y/o Clase sin completar:\n\n${lineas.join("\n")}\n\nPor favor, entrá a Despacho y Stock → Mis pedidos de unidad → "Con datos pendientes" y completalos:\n${link}\n\nGracias,\nLogística · Stine Seed Argentina`;
    return { para: correos.join(";"), asunto, cuerpo };
  };

  const avisar = async (g, modo) => {
    setEstado((s) => ({ ...s, [g.area_id]: { cargando: true } }));
    const { data, error } = await supabase.rpc("pi_correos_area", { p_area: g.area_id });
    if (error) return setEstado((s) => ({ ...s, [g.area_id]: { error: friendlyError(error) } }));
    const correos = (data || []).map((r) => r.email).filter(Boolean);
    setEstado((s) => ({ ...s, [g.area_id]: { correos } }));
    if (!correos.length) return;
    const m = armar(g, correos);
    if (modo === "copiar") { try { await navigator.clipboard.writeText(`Para: ${m.para}\nAsunto: ${m.asunto}\n\n${m.cuerpo}`); } catch { /* sin portapapeles */ } return; }
    window.location.href = `mailto:${m.para}?subject=${encodeURIComponent(m.asunto)}&body=${encodeURIComponent(m.cuerpo)}`;
  };

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>⚠ <b>{pend.length}</b> pedido{pend.length === 1 ? "" : "s"} interno{pend.length === 1 ? "" : "s"} con <b>Departamento / Clase</b> pendiente{pend.length === 1 ? "" : "s"} ({porArea.length} área{porArea.length === 1 ? "" : "s"}).</span>
        <button onClick={() => setAbierto(!abierto)} className="ml-auto px-3 py-1 rounded-md border border-amber-400 bg-white text-amber-900">{abierto ? "Ocultar" : "✉ Avisar a las áreas"}</button>
      </div>
      {abierto && (
        <div className="space-y-2">
          {porArea.map((g) => {
            const st = estado[g.area_id] || {};
            return (
              <div key={g.area_id || g.area} className="rounded-md border border-amber-200 bg-white p-2.5 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{g.area}</b><span className="text-stone-600">{g.xs.length} pedido{g.xs.length === 1 ? "" : "s"}: {g.xs.map((x) => x.numero).join(", ")}</span>
                  <span className="ml-auto flex gap-1.5">
                    <button onClick={() => avisar(g, "outlook")} disabled={st.cargando || !g.area_id} className="px-2.5 py-1 rounded bg-amber-600 text-white text-[12.5px] disabled:opacity-50">Avisar en Outlook</button>
                    <button onClick={() => avisar(g, "copiar")} disabled={st.cargando || !g.area_id} className="px-2.5 py-1 rounded border border-stone-300 text-stone-700 text-[12.5px] disabled:opacity-50">Copiar correo</button>
                  </span>
                </div>
                {st.error && <div className="text-red-700 text-[12.5px]">{st.error}</div>}
                {st.correos && !st.correos.length && <div className="text-red-700 text-[12.5px]">Esta área no tiene usuarios solicitantes activos: no hay a quién mandarle el correo.</div>}
                {st.correos?.length > 0 && <div className="text-[12px] text-stone-500">Para: {st.correos.join(", ")}</div>}
              </div>
            );
          })}
          <div className="text-[12px] text-amber-800">El correo se arma con los solicitantes activos del área y sale desde tu Outlook. El link los lleva directo a sus pedidos pendientes.</div>
        </div>
      )}
    </div>
  );
}
