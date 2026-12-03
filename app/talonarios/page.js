"use client";

import { confirmar } from "@/lib/confirmar";
import { Fragment, useState, useEffect, useCallback } from "react";
import * as XLSX from "xlsx";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { fmtNum, fmtFecha, friendlyError } from "@/lib/util";
import TalonariosAuto from "@/components/TalonariosAuto";

const inputCls = "border border-stone-300 rounded px-2 py-1.5 text-sm";
const n8 = (n) => String(n).padStart(8, "0");
const MOTIVOS = { danado: "Dañado", extraviado: "Extraviado", otro: "Anulado en papel / otro", manual: "Emitido a mano (sin sistema)" };

// Avisos cortos de un talonario (chips de la tabla del admin)
function alertasDe(t) {
  const a = [];
  const dias = Math.ceil((new Date(t.cai_vencimiento + "T00:00:00") - new Date()) / 86400000);
  if (t.estado === "cerrado") return a;
  if (t.vencido) a.push(["CAI vencido", "bg-red-100 text-red-700"]);
  else if (dias <= 15) a.push([`vence en ${dias} d`, "bg-amber-100 text-amber-800"]);
  if (t.extravio_reportado_at && t.estado === "activo") a.push(["pérdida reportada", "bg-red-100 text-red-700"]);
  if (t.huecos > 0) a.push([`${t.huecos} sin justificar`, "bg-amber-100 text-amber-800"]);
  if (!t.recibido_at) a.push(["recepción pendiente", "bg-sky-100 text-sky-800"]);
  return a;
}

export default function TalonariosPage() {
  return <AuthGuard>{(profile) => <Inner profile={profile} />}</AuthGuard>;
}

function Inner({ profile }) {
  const esAdmin = profile.rol === "admin";
  const soloLectura = profile.rol === "consulta" || profile.rol === "logistica";
  const veTodo = esAdmin || soloLectura;
  const [rows, setRows] = useState([]);
  const [plantas, setPlantas] = useState([]);
  const [filtro, setFiltro] = useState("");
  const [verTodos, setVerTodos] = useState(false);
  const [control, setControl] = useState(false);
  const [msg, setMsg] = useState({ tipo: "", texto: "" });
  const [loading, setLoading] = useState(true);
  const [nuevo, setNuevo] = useState(null);
  const [panel, setPanel] = useState(null); // {id, modo:'baja'|'extravio'|'huecos', texto, nums:[], lista:[], motivo, detalle}

  const ok = (texto) => setMsg({ tipo: "ok", texto });
  const fail = (e) => setMsg({ tipo: "error", texto: friendlyError(e) });

  const cargar = useCallback(async () => {
    setLoading(true);
    const [t, p, c] = await Promise.all([
      supabase.from("v_talonarios").select("*").order("planta").order("desde"),
      supabase.from("plantas").select("id, nombre, punto_venta").eq("activa", true).order("nombre"),
      supabase.from("configuracion").select("valor").eq("clave", "control_talonarios").maybeSingle(),
    ]);
    setLoading(false);
    if (t.error) return fail(t.error);
    const { data: imp } = await supabase.from("talonarios").select("id, imprenta_nombre, imprenta_domicilio, imprenta_cuit, imprenta_habilitacion, fecha_impresion");
    const porId = Object.fromEntries((imp || []).map((x) => [x.id, x]));
    setRows((t.data || []).map((x) => ({ ...x, ...(porId[x.id] || {}) })));
    setPlantas(p.data || []);
    setControl(!!c.data?.valor?.activo);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const run = async (fn, texto) => {
    setMsg({ tipo: "", texto: "" });
    const { error } = await fn();
    if (error) return fail(error);
    ok(texto);
    setPanel(null);
    setNuevo(null);
    cargar();
  };

  const crear = (e) => {
    e.preventDefault();
    run(
      async () => {
        const r = await supabase.rpc("crear_talonario", { p_planta: nuevo.planta, p_desde: Number(nuevo.desde), p_hasta: Number(nuevo.hasta), p_cai: nuevo.cai, p_vencimiento: nuevo.venc, p_primero: nuevo.primero ? Number(nuevo.primero) : null });
        if (r.error || !r.data) return r;
        if (nuevo.imp_nombre || nuevo.imp_domicilio || nuevo.imp_cuit || nuevo.imp_hab || nuevo.imp_fecha) {
          const r2 = await supabase.rpc("set_talonario_imprenta", { p_id: r.data, p_nombre: nuevo.imp_nombre, p_domicilio: nuevo.imp_domicilio, p_cuit: nuevo.imp_cuit, p_habilitacion: nuevo.imp_hab, p_fecha: nuevo.imp_fecha || null });
          if (r2.error) return r2;
        }
        return r;
      },
      "Talonario cargado."
    );
  };

  const abrirHuecos = async (t) => {
    const { data, error } = await supabase.rpc("numeros_sin_justificar", { p_talonario: t.id });
    if (error) return fail(error);
    setPanel({ id: t.id, modo: "huecos", lista: data || [], nums: [], motivo: "danado", detalle: "" });
  };

  const justificar = () =>
    run(
      () => supabase.rpc("justificar_numeros", { p_talonario: panel.id, p_numeros: panel.nums, p_motivo: panel.motivo, p_detalle: panel.detalle || null }),
      `Se justificaron ${panel.nums.length} número(s).`
    );

  const exportar = () => {
    const filas = rows.map((t) => ({
      Planta: t.planta,
      "Punto de venta": t.punto_venta,
      Desde: n8(t.desde),
      Hasta: n8(t.hasta),
      "Primero a usar": n8(t.primero ?? t.desde),
      CAI: t.cai,
      "Vence": fmtFecha(t.cai_vencimiento),
      Estado: t.estado === "cerrado" ? "dado de baja" : t.estado,
      Usados: t.usados,
      Justificados: t.justificados,
      Disponibles: t.disponibles,
      "Sin justificar": t.huecos,
      "Recepción confirmada": t.recibido_at ? `${t.recibido_por_nombre} ${fmtFecha(t.recibido_at)}` : "pendiente",
      "Motivo de baja": t.motivo_cierre || "",
    }));
    const ws = XLSX.utils.json_to_sheet(filas);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Talonarios");
    XLSX.writeFile(wb, "talonarios.xlsx");
  };

  const visibles = rows.filter((t) => (!filtro || t.planta_id === filtro) && (verTodos || t.estado === "activo"));
  const [exp, setExp] = useState(null); // fila desplegada (vista admin)
  const [busca, setBusca] = useState("");
  const [soloAlertas, setSoloAlertas] = useState(false);
  const conAlerta = (t) => alertasDe(t).length > 0;
  // Vista admin: agrupada por planta, en tabla
  const grupos = (() => {
    const q = busca.trim().toUpperCase();
    const m = new Map();
    for (const t of visibles) {
      if (soloAlertas && !conAlerta(t)) continue;
      if (q && ![t.planta, t.punto_venta, t.cai, n8(t.desde), n8(t.hasta)].some((x) => String(x || "").toUpperCase().includes(q))) continue;
      if (!m.has(t.planta_id)) m.set(t.planta_id, { id: t.planta_id, planta: t.planta, pv: t.punto_venta, ts: [] });
      m.get(t.planta_id).ts.push(t);
    }
    return [...m.values()].sort((a, b) => a.planta.localeCompare(b.planta));
  })();
  const activos = rows.filter((t) => t.estado === "activo");
  const resumen = {
    activos: activos.length,
    plantas: new Set(activos.map((t) => t.planta_id)).size,
    pocos: (() => { const m = {}; for (const t of activos) m[t.planta_id] = (m[t.planta_id] || 0) + Number(t.disponibles || 0); return Object.values(m).filter((n) => n <= 5).length; })(),
    vencen: activos.filter((t) => t.vencido || Math.ceil((new Date(t.cai_vencimiento + "T00:00:00") - new Date()) / 86400000) <= 15).length,
    huecos: activos.filter((t) => t.huecos > 0).length,
    recepcion: rows.filter((t) => !t.recibido_at && t.estado !== "cerrado").length,
    extravio: activos.filter((t) => t.extravio_reportado_at).length,
  };

  // Datos calculados de un talonario
  const datos = (t) => {
    const primero = t.primero ?? t.desde; // si falta migration_9, se toma el "desde"
    const total = t.hasta - primero + 1;
    return {
      primero, total, previos: primero - t.desde,
      pct: Math.round(((t.usados + t.justificados) / total) * 100),
      dias: Math.ceil((new Date(t.cai_vencimiento + "T00:00:00") - new Date()) / 86400000),
      activo: t.estado === "activo",
      abierto: panel?.id === t.id,
    };
  };
  // Avisos, paneles y botones de un talonario (tarjeta de la planta y fila desplegada del admin)
  const detalle = (t) => {
    const { primero, abierto, activo } = datos(t);
    return (
      <>
              {t.huecos > 0 && (
                <div className="text-[13px] bg-amber-50 border border-amber-200 text-amber-800 rounded p-2 flex items-center justify-between gap-2 flex-wrap">
                  <span>{t.huecos} número(s) quedaron sin usar antes del último emitido. Se pueden usar después o justificar.</span>
                  <button onClick={() => (abierto && panel.modo === "huecos" ? setPanel(null) : abrirHuecos(t))} className="underline">
                    {abierto && panel.modo === "huecos" ? "Cerrar" : "Ver y justificar"}
                  </button>
                </div>
              )}

              {t.extravio_reportado_at && t.estado === "activo" && (
                <div className="text-[13px] bg-red-50 border border-red-200 text-red-700 rounded p-2">
                  Pérdida reportada por {t.extravio_reportado_por_nombre} el {fmtFecha(t.extravio_reportado_at)}: {t.extravio_detalle}.
                  {esAdmin ? " Corresponde darlo de baja." : " Esperando que el administrador lo dé de baja."}
                </div>
              )}
              {t.estado === "cerrado" && <div className="text-[13px] text-red-700">Baja: {t.motivo_cierre} ({t.cerrado_por_nombre}, {fmtFecha(t.cerrado_at)})</div>}

              <div className="text-[12.5px] text-stone-500">
                {t.recibido_at ? `Recepción confirmada por ${t.recibido_por_nombre} el ${fmtFecha(t.recibido_at)}.` : "Recepción pendiente de confirmar por la planta."}
              </div>

              {abierto && panel.modo === "huecos" && (
                <div className="space-y-2 border-t border-stone-100 pt-3">
                  {panel.lista.length === 0 && <div className="text-sm text-stone-400">No quedan números sin justificar.</div>}
                  {panel.lista.length > 1 && (
                    <div className="flex gap-3 text-[12.5px]">
                      <button type="button" className="underline text-emerald-800" onClick={() => setPanel({ ...panel, nums: [...panel.lista] })}>Marcar todos</button>
                      <button type="button" className="underline text-stone-500" onClick={() => setPanel({ ...panel, nums: [] })}>Ninguno</button>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {panel.lista.map((n) => (
                      <label key={n} className={`px-2 py-1 rounded border text-[12.5px] cursor-pointer font-mono ${panel.nums.includes(n) ? "bg-emerald-700 text-white border-emerald-700" : "bg-white border-stone-300"}`}>
                        <input type="checkbox" className="hidden" checked={panel.nums.includes(n)} onChange={() => setPanel({ ...panel, nums: panel.nums.includes(n) ? panel.nums.filter((x) => x !== n) : [...panel.nums, n] })} />
                        {n8(n)}
                      </label>
                    ))}
                  </div>
                  {panel.lista.length > 0 && !soloLectura && (
                    <div className="flex gap-2 flex-wrap items-center">
                      <select value={panel.motivo} onChange={(e) => setPanel({ ...panel, motivo: e.target.value })} className={inputCls}>
                        {Object.entries(MOTIVOS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                      <input value={panel.detalle} onChange={(e) => setPanel({ ...panel, detalle: e.target.value })} placeholder={panel.motivo === "otro" ? "Explicá el motivo (obligatorio)" : panel.motivo === "manual" ? "Obligatorio: ej. sin luz · cliente / orden de carga" : "Detalle (opcional)"} className={`${inputCls} flex-1 min-w-[180px]`} />
                      <button disabled={!panel.nums.length} onClick={justificar} className="btn-primario">Justificar {panel.nums.length || ""}</button>
                    </div>
                  )}
                  <div className="text-xs text-stone-400">{soloLectura ? "Estos números todavía no se usaron ni se justificaron." : "Un número justificado ya no se puede usar. Los que no marques quedan disponibles para usar más adelante."}</div>
                </div>
              )}

              {abierto && panel.modo === "editar" && (
                <div className="space-y-2 border-t border-stone-100 pt-3">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="campo-etiqueta">Primero a usar</label>
                      <input value={panel.primero} onChange={(e) => setPanel({ ...panel, primero: e.target.value.replace(/\D/g, "").slice(0, 8) })} inputMode="numeric" className={`${inputCls} w-full`} />
                    </div>
                    <div>
                      <label className="campo-etiqueta">Hasta</label>
                      <input value={panel.hasta} onChange={(e) => setPanel({ ...panel, hasta: e.target.value.replace(/\D/g, "").slice(0, 8) })} inputMode="numeric" className={`${inputCls} w-full`} />
                    </div>
                    <div>
                      <label className="campo-etiqueta">CAI</label>
                      <input value={panel.cai} onChange={(e) => setPanel({ ...panel, cai: e.target.value.toUpperCase() })} className={`${inputCls} w-full`} />
                    </div>
                    <div>
                      <label className="campo-etiqueta">Vencimiento</label>
                      <input type="date" value={panel.venc} onChange={(e) => setPanel({ ...panel, venc: e.target.value })} className={`${inputCls} w-full`} />
                    </div>
                  </div>
                  <div className="border-t border-stone-100 pt-3">
                    <div className="text-[12.5px] font-medium text-stone-600 mb-2">Imprenta (para el remito digital en PDF)</div>
                    <div className="grid gap-3 sm:grid-cols-4">
                      <input value={panel.imp_nombre} onChange={(e) => setPanel({ ...panel, imp_nombre: e.target.value })} placeholder="Nombre de la imprenta" className={`${inputCls} sm:col-span-2`} />
                      <input value={panel.imp_domicilio} onChange={(e) => setPanel({ ...panel, imp_domicilio: e.target.value })} placeholder="Domicilio, localidad" className={`${inputCls} sm:col-span-2`} />
                      <input value={panel.imp_cuit} onChange={(e) => setPanel({ ...panel, imp_cuit: e.target.value })} placeholder="CUIT" className={inputCls} />
                      <input value={panel.imp_hab} onChange={(e) => setPanel({ ...panel, imp_hab: e.target.value })} placeholder="Habilitación municipal N°" className={inputCls} />
                      <div className="sm:col-span-2">
                        <label className="campo-etiqueta">Fecha de impresión</label>
                        <input type="date" value={panel.imp_fecha} onChange={(e) => setPanel({ ...panel, imp_fecha: e.target.value })} className={`${inputCls} w-full`} />
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => run(async () => {
                        const r = await supabase.rpc("editar_talonario", { p_id: t.id, p_primero: Number(panel.primero), p_hasta: Number(panel.hasta), p_cai: panel.cai, p_vencimiento: panel.venc || null });
                        if (r.error) return r;
                        return await supabase.rpc("set_talonario_imprenta", { p_id: t.id, p_nombre: panel.imp_nombre, p_domicilio: panel.imp_domicilio, p_cuit: panel.imp_cuit, p_habilitacion: panel.imp_hab, p_fecha: panel.imp_fecha || null });
                      }, "Talonario actualizado.")}
                      className="btn-primario"
                    >
                      Guardar cambios
                    </button>
                    <button onClick={() => setPanel(null)} className="text-sm text-stone-500">Cancelar</button>
                  </div>
                  <div className="text-xs text-stone-400">El primero a usar no puede ser mayor que un remito ya emitido desde el sistema, ni el hasta menor.</div>
                </div>
              )}

              {abierto && (panel.modo === "baja" || panel.modo === "extravio") && (
                <div className="space-y-2 border-t border-stone-100 pt-3">
                  <textarea value={panel.texto} onChange={(e) => setPanel({ ...panel, texto: e.target.value })} rows={2} className={`${inputCls} w-full`} placeholder={panel.modo === "baja" ? "Motivo de la baja (obligatorio)" : "Contá qué pasó con el talonario (obligatorio)"} />
                  <div className="flex gap-2">
                    {panel.modo === "baja" ? (
                      <button onClick={() => run(() => supabase.rpc("cerrar_talonario", { p_id: t.id, p_motivo: panel.texto }), "Talonario dado de baja.")} className="bg-red-600 text-white text-sm px-3 py-1.5 rounded">Confirmar baja</button>
                    ) : (
                      <button onClick={() => run(() => supabase.rpc("reportar_extravio_talonario", { p_id: t.id, p_detalle: panel.texto }), "Pérdida reportada. El administrador va a dar de baja el talonario.")} className="bg-red-600 text-white text-sm px-3 py-1.5 rounded">Enviar reporte</button>
                    )}
                    <button onClick={() => setPanel(null)} className="text-sm text-stone-500">Cancelar</button>
                  </div>
                  {panel.modo === "baja" && <div className="text-xs text-stone-400">Los números que no se usaron dejan de poder emitirse. Los remitos ya emitidos no se tocan.</div>}
                </div>
              )}

              <div className="flex gap-2 flex-wrap">
                {!soloLectura && !t.recibido_at && t.estado !== "cerrado" && (
                  <button onClick={() => run(() => supabase.rpc("confirmar_recepcion_talonario", { p_id: t.id }), "Recepción confirmada.")} className="btn-primario">Confirmar recepción</button>
                )}
                {!soloLectura && activo && !t.extravio_reportado_at && !abierto && (
                  <button onClick={() => setPanel({ id: t.id, modo: "extravio", texto: "" })} className="border border-stone-300 text-stone-700 text-sm px-3 py-1.5 rounded">Reportar pérdida…</button>
                )}
                {esAdmin && t.estado !== "cerrado" && !abierto && (
                  <button onClick={() => setPanel({ id: t.id, modo: "editar", primero: String(primero), hasta: String(t.hasta), cai: t.cai, venc: t.cai_vencimiento, imp_nombre: t.imprenta_nombre || "", imp_domicilio: t.imprenta_domicilio || "", imp_cuit: t.imprenta_cuit || "", imp_hab: t.imprenta_habilitacion || "", imp_fecha: t.fecha_impresion || "" })} className="border border-stone-300 text-stone-700 text-sm px-3 py-1.5 rounded">Editar…</button>
                )}
                {esAdmin && t.estado !== "cerrado" && !abierto && (
                  <button onClick={() => setPanel({ id: t.id, modo: "baja", texto: t.extravio_detalle || "" })} className="border border-red-300 text-red-700 text-sm px-3 py-1.5 rounded">Dar de baja…</button>
                )}
              </div>
      </>
    );
  };


  return (
    <NavBar profile={profile}>
      <div className={`${veTodo ? "max-w-[1500px]" : "max-w-4xl"} mx-auto px-3 md:px-6 py-4 md:py-8 space-y-5`}>
        <header className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-[22px] font-semibold text-stone-900">Talonarios</h1>
            <p className="text-stone-500 text-[13.5px]">Control de los formularios preimpresos: rango, CAI y números sin usar. Se usan primero los talonarios más antiguos.</p>
          </div>
          {esAdmin && (
            <div className="flex gap-2">
              <button onClick={exportar} className="btn-secundario">Exportar Excel</button>
              <button onClick={() => setNuevo({ planta: filtro || plantas[0]?.id || "", desde: "", hasta: "", primero: "", cai: "", venc: "", imp_nombre: "", imp_domicilio: "", imp_cuit: "", imp_hab: "", imp_fecha: "" })} className="btn-primario">Nuevo talonario</button>
            </div>
          )}
        </header>

        {esAdmin && (
          <div className={`panel p-4 flex items-center justify-between gap-4 flex-wrap ${control ? "border-emerald-200" : "border-amber-300 bg-amber-50/60"}`}>
            <div className="text-[13px]">
              <b>{control ? "Control activado" : "Control apagado"}</b>
              <div className="text-stone-500">
                {control
                  ? "Los remitos solo se emiten con un número dentro de un talonario activo, con CAI vigente y respetando el orden."
                  : "Todavía no se exige talonario al emitir. Cargá los talonarios de todas las plantas y después activá el control."}
              </div>
            </div>
            <button
              onClick={async () => {
                if (!control && !(await confirmar("Al activarlo, las plantas sin talonario activo no podrán emitir remitos. ¿Cargaste los talonarios de todas?"))) return;
                run(() => supabase.rpc("set_control_talonarios", { p_activo: !control }), control ? "Control apagado." : "Control activado.");
              }}
              className={control ? "btn-secundario" : "btn-primario"}
            >
              {control ? "Apagar" : "Activar control"}
            </button>
          </div>
        )}

        {msg.texto && <div className={`text-sm rounded p-3 border ${msg.tipo === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{msg.texto}</div>}

        <TalonariosAuto esAdmin={esAdmin} plantas={plantas} />

        {nuevo && (
          <form onSubmit={crear} className="panel p-5 space-y-3">
            <div className="font-semibold text-stone-800 text-[14px]">Nuevo talonario</div>
            <div className="grid gap-3 sm:grid-cols-5">
              <select required value={nuevo.planta} onChange={(e) => setNuevo({ ...nuevo, planta: e.target.value })} className={`${inputCls} sm:col-span-2`}>
                {plantas.map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre} (PV {p.punto_venta})</option>
                ))}
              </select>
              <input required value={nuevo.desde} onChange={(e) => setNuevo({ ...nuevo, desde: e.target.value.replace(/\D/g, "").slice(0, 8) })} placeholder="Desde" inputMode="numeric" className={inputCls} />
              <input required value={nuevo.hasta} onChange={(e) => setNuevo({ ...nuevo, hasta: e.target.value.replace(/\D/g, "").slice(0, 8) })} placeholder="Hasta" inputMode="numeric" className={inputCls} />
              <input value={nuevo.primero} onChange={(e) => setNuevo({ ...nuevo, primero: e.target.value.replace(/\D/g, "").slice(0, 8) })} placeholder="Primero a usar (opcional)" inputMode="numeric" className={`${inputCls} sm:col-span-2`} />
              <input required value={nuevo.cai} onChange={(e) => setNuevo({ ...nuevo, cai: e.target.value.toUpperCase() })} placeholder="CAI" className={inputCls} />
              <div className="sm:col-span-2">
                <label className="campo-etiqueta">Vencimiento del CAI</label>
                <input required type="date" value={nuevo.venc} onChange={(e) => setNuevo({ ...nuevo, venc: e.target.value })} className={`${inputCls} w-full`} />
              </div>
            </div>
            <div className="border-t border-stone-100 pt-3">
              <div className="text-[12.5px] font-medium text-stone-600 mb-2">Imprenta (para el remito digital en PDF; opcional)</div>
              <div className="grid gap-3 sm:grid-cols-4">
                <input value={nuevo.imp_nombre} onChange={(e) => setNuevo({ ...nuevo, imp_nombre: e.target.value })} placeholder="Nombre de la imprenta" className={`${inputCls} sm:col-span-2`} />
                <input value={nuevo.imp_domicilio} onChange={(e) => setNuevo({ ...nuevo, imp_domicilio: e.target.value })} placeholder="Domicilio, localidad" className={`${inputCls} sm:col-span-2`} />
                <input value={nuevo.imp_cuit} onChange={(e) => setNuevo({ ...nuevo, imp_cuit: e.target.value })} placeholder="CUIT (30-71886435-2)" className={inputCls} />
                <input value={nuevo.imp_hab} onChange={(e) => setNuevo({ ...nuevo, imp_hab: e.target.value })} placeholder="Habilitación municipal N°" className={inputCls} />
                <div className="sm:col-span-2">
                  <label className="campo-etiqueta">Fecha de impresión</label>
                  <input type="date" value={nuevo.imp_fecha} onChange={(e) => setNuevo({ ...nuevo, imp_fecha: e.target.value })} className={`${inputCls} w-full`} />
                </div>
              </div>
            </div>
            <div className="text-xs text-stone-400">Si la planta ya venía usando este talonario en papel, poné en “Primero a usar” el primer remito que va a emitir desde el sistema. Los anteriores se toman como usados antes de empezar.</div>
            <div className="flex gap-2">
              <button className="btn-primario">Cargar</button>
              <button type="button" onClick={() => setNuevo(null)} className="text-sm text-stone-500">Cancelar</button>
            </div>
          </form>
        )}

        {veTodo && !loading && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {[
              ["Talonarios activos", resumen.activos, `${resumen.plantas} plantas`, "", null],
              ["Plantas con ≤ 5 números", resumen.pocos, "pedir el próximo", resumen.pocos ? "text-amber-700" : "", null],
              ["CAI vencido o por vencer", resumen.vencen, "15 días o menos", resumen.vencen ? "text-red-700" : "", null],
              ["Con números sin justificar", resumen.huecos, "talonarios", resumen.huecos ? "text-amber-700" : "", null],
              ["Recepción pendiente", resumen.recepcion, "sin confirmar por la planta", resumen.recepcion ? "text-sky-700" : "", null],
              ["Pérdida reportada", resumen.extravio, "a dar de baja", resumen.extravio ? "text-red-700" : "", null],
            ].map(([t, n, sub, cls]) => (
              <div key={t} className="panel px-3 py-2.5">
                <div className="text-[11.5px] text-stone-500 leading-tight">{t}</div>
                <div className={`text-[22px] font-semibold leading-tight ${cls || "text-stone-900"}`}>{fmtNum(n)}</div>
                <div className="text-[11px] text-stone-400">{sub}</div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-3 flex-wrap text-[13px]">
          {veTodo && <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar planta, PV, CAI o número…" className={`${inputCls} w-full sm:w-72`} />}
          {veTodo && (
            <select value={filtro} onChange={(e) => setFiltro(e.target.value)} className={inputCls}>
              <option value="">Todas las plantas</option>
              {plantas.map((p) => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2 text-stone-600">
            <input type="checkbox" checked={verTodos} onChange={(e) => setVerTodos(e.target.checked)} /> Ver también agotados y dados de baja
          </label>
          {veTodo && (
            <label className="flex items-center gap-2 text-stone-600">
              <input type="checkbox" checked={soloAlertas} onChange={(e) => setSoloAlertas(e.target.checked)} /> Solo con avisos
            </label>
          )}
        </div>

        {loading && <div className="text-sm text-stone-400">Cargando…</div>}
        {!loading && (veTodo ? grupos.length === 0 : visibles.length === 0) && <div className="panel p-6 text-sm text-stone-400">No hay talonarios para mostrar.</div>}

        {veTodo ? (
          <TablaTalonarios grupos={grupos} exp={exp} setExp={(id) => { setExp(id); if (panel && panel.id !== id) setPanel(null); }} detalle={detalle} />
        ) : (
          visibles.map((t) => {
            const { primero, total, previos, pct, dias, activo, abierto } = datos(t);
            return (
            <section key={t.id} className={`panel p-5 space-y-3 ${!activo ? "opacity-75" : ""}`}>
                <div className="flex justify-between gap-3 flex-wrap">
                  <div>
                    <div className="font-semibold text-stone-900">
                      <span className="font-mono">{t.punto_venta}</span> · {n8(t.desde)} a {n8(t.hasta)} <span className="text-stone-400 font-normal">· {t.planta}</span>
                    </div>
                    <div className="text-[12.5px] text-stone-500">
                      CAI <span className="font-mono">{t.cai}</span> · vence {fmtFecha(t.cai_vencimiento)}
                      {t.vencido ? <b className="text-red-600"> · VENCIDO</b> : dias <= 15 ? <b className="text-amber-700"> · vence en {dias} día(s)</b> : null}
                    </div>
                  </div>
                  <div className="flex gap-1.5 self-start">
                    {t.estado === "activo" && <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">activo</span>}
                    {t.estado === "agotado" && <span className="text-xs px-2 py-0.5 rounded bg-stone-200 text-stone-700">agotado</span>}
                    {t.estado === "cerrado" && <span className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-700">dado de baja</span>}
                  </div>
                </div>
  
                <div>
                  <div className="h-2 rounded bg-stone-100 overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[12.5px] text-stone-500 mt-1">
                    {previos > 0 && <>Previos al sistema {fmtNum(previos)} (hasta el {n8(primero - 1)}) · </>}Usados {fmtNum(t.usados)} · justificados {fmtNum(t.justificados)} · <b className="text-stone-800">quedan {fmtNum(t.disponibles)}</b> de {fmtNum(total)}
                    {t.disponibles <= 5 && activo && <b className="text-amber-700"> · pedí el próximo talonario</b>}
                  </div>
                </div>
  
  {detalle(t)}
              </section>
            );
          })
        )}
      </div>
    </NavBar>
  );
}

// Vista del admin: una fila por talonario, agrupada por planta. Clic en la fila para ver avisos y acciones.
function TablaTalonarios({ grupos, exp, setExp, detalle }) {
  const th = "px-3 py-2 text-left text-[11.5px] font-semibold uppercase tracking-wide text-stone-500";
  return (
    <div className="panel overflow-x-auto p-0">
      <table className="tabla-movil w-full text-[13px] min-w-[980px]">
        <thead className="bg-stone-50 border-b border-stone-200">
          <tr>
            <th className={th}>PV</th>
            <th className={th}>Rango</th>
            <th className={th}>CAI · vence</th>
            <th className={`${th} w-[220px]`}>Uso</th>
            <th className={`${th} text-right`}>Quedan</th>
            <th className={th}>Estado / avisos</th>
            <th className={th}></th>
          </tr>
        </thead>
        {grupos.map((g) => {
          const quedan = g.ts.filter((t) => t.estado === "activo").reduce((a, t) => a + Number(t.disponibles || 0), 0);
          return (
            <tbody key={g.id} className="border-b border-stone-200">
              <tr className="bg-stone-100/70">
                <td colSpan={7} className="px-3 py-1.5">
                  <span className="font-semibold text-stone-800">{g.planta}</span>
                  <span className="text-stone-500"> · PV {g.pv} · {g.ts.length} talonario{g.ts.length === 1 ? "" : "s"} · </span>
                  <span className={quedan <= 5 ? "font-semibold text-amber-700" : "text-stone-600"}>quedan {fmtNum(quedan)} números{quedan <= 5 ? " · pedí el próximo" : ""}</span>
                </td>
              </tr>
              {g.ts.map((t) => {
                const primero = t.primero ?? t.desde;
                const total = t.hasta - primero + 1;
                const pct = Math.round(((t.usados + t.justificados) / total) * 100);
                const abierta = exp === t.id;
                const al = alertasDe(t);
                return (
                  <Fragment key={t.id}>
                    <tr onClick={() => setExp(abierta ? null : t.id)} className={`cursor-pointer border-t border-stone-100 hover:bg-emerald-50/40 ${abierta ? "bg-emerald-50/50" : ""} ${t.estado !== "activo" ? "text-stone-400" : ""}`}>
                      <td className="px-3 py-2 font-mono">{t.punto_venta}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{n8(t.desde)} – {n8(t.hasta)}</td>
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{t.cai}</span> <span className="text-stone-500">· {fmtFecha(t.cai_vencimiento)}</span></td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded bg-stone-200 overflow-hidden"><div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} /></div>
                          <span className="text-[11.5px] text-stone-500 w-9 text-right">{pct}%</span>
                        </div>
                        <div className="text-[11px] text-stone-400">usados {fmtNum(t.usados)}{t.justificados ? ` · justif. ${fmtNum(t.justificados)}` : ""}</div>
                      </td>
                      <td className={`px-3 py-2 text-right font-semibold ${t.estado === "activo" && t.disponibles <= 5 ? "text-amber-700" : ""}`}>{fmtNum(t.disponibles)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {t.estado === "activo" && <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">activo</span>}
                          {t.estado === "agotado" && <span className="text-[11px] px-1.5 py-0.5 rounded bg-stone-200 text-stone-700">agotado</span>}
                          {t.estado === "cerrado" && <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-700">dado de baja</span>}
                          {al.map(([x, cls]) => <span key={x} className={`text-[11px] px-1.5 py-0.5 rounded ${cls}`}>{x}</span>)}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right text-stone-400 text-[12px] whitespace-nowrap">{abierta ? "▲" : "Acciones ▼"}</td>
                    </tr>
                    {abierta && (
                      <tr className="bg-emerald-50/30">
                        <td colSpan={7} className="px-4 py-3">
                          <div className="space-y-3 max-w-5xl">{detalle(t)}</div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
