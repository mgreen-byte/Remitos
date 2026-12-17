"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { friendlyError, fmtFecha } from "@/lib/util";
import { apiUsuarios } from "@/lib/usuarios";
import { menuDe } from "@/lib/menu";

const fmtHora = (t) => (t ? new Date(t).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca");

// Abre la pestaña "Ver como" (solo Administrador). La ventana se abre en el clic, para que el navegador no la bloquee.
export async function abrirVerComo(u, setError) {
  const w = window.open("", "_blank");
  if (w) w.document.write('<p style="font:14px sans-serif;color:#888;padding:24px">Abriendo la vista del usuario…</p>');
  try {
    const r = await apiUsuarios("ver_como", { id: u.id });
    const vc = btoa(unescape(encodeURIComponent(JSON.stringify({ a: r.access_token, r: r.refresh_token, n: r.nombre, e: r.email, h: r.hasta }))));
    const url = `${window.location.origin}/ver-como#vc=${encodeURIComponent(vc)}`;
    if (w) w.location.href = url; else window.open(url, "_blank");
  } catch (x) {
    if (w) w.close();
    setError(x.message);
  }
}

// Administración → Usuarios → Revisar: ficha del usuario y "¿por qué no ve X?"
export default function VisorUsuario({ usuario, onCerrar }) {
  const [diag, setDiag] = useState(null);
  const [error, setError] = useState("");
  const [busca, setBusca] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [buscado, setBuscado] = useState("");

  const cargar = async (q) => {
    setError("");
    const { data, error: e } = await supabase.rpc("admin_diagnostico_usuario", { p_user: usuario.id, p_buscar: q || null });
    if (e) { setError(/admin_diagnostico_usuario/.test(e.message || "") ? "Falta correr la migration_128 en Supabase." : friendlyError(e)); return; }
    setDiag(data);
  };
  useEffect(() => { setDiag(null); setBuscado(""); setBusca(""); cargar(""); }, [usuario.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const buscar = async (e) => {
    e.preventDefault();
    const q = busca.trim();
    if (q.length < 3) return setError("Escribí al menos 3 caracteres del número.");
    setBuscando(true);
    await cargar(q);
    setBuscado(q);
    setBuscando(false);
  };

  const p = diag?.perfil;
  const menu = p ? menuDe({ rol: p.rol, consultaPlanta: p.rol === "consulta" && !!p.planta_id, departamentos_ver: p.departamentos_ver || [] }).map((m) => m[1]) : [];
  const fila = (t, v) => (
    <div className="flex gap-2 text-[13px]"><span className="w-40 shrink-0 text-stone-500">{t}</span><span className="text-stone-800">{v}</span></div>
  );

  return (
    <div className="rounded-lg border border-sky-300 bg-sky-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-stone-800">Visor: {usuario.nombre || usuario.email}</h3>
        <button onClick={() => abrirVerComo(usuario, setError)} className="ml-auto px-3 py-1.5 rounded-md bg-fuchsia-700 text-white text-[13px] font-medium">👁 Ver como este usuario</button>
        <button onClick={onCerrar} className="px-2 py-1 text-[13px] text-stone-500">✕ Cerrar</button>
      </div>
      {error && <div className="text-sm rounded p-2.5 border bg-red-50 border-red-200 text-red-700">{error}</div>}
      {!diag && !error && <div className="text-sm text-stone-400">Cargando…</div>}
      {p && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1 bg-white rounded-md border border-stone-200 p-3">
              {fila("Correo", p.email || "—")}
              {fila("Rol", p.rol_txt)}
              {fila("Estado", p.activo ? <span className="text-emerald-700">Activo</span> : <span className="text-red-700 font-medium">Desactivado</span>)}
              {fila("Solo vista", p.solo_lectura ? "Sí: no puede modificar nada" : "No")}
              {(p.rol === "operador" || p.rol === "consulta" || (p.plantas || []).length > 0) && fila("Trabajando en", p.planta || <span className="text-amber-700">ninguna planta</span>)}
              {(p.plantas || []).length > 1 && fila("Plantas habilitadas", p.plantas.join(", "))}
              {p.rol === "solicitante" && fila("Área", p.area || <span className="text-amber-700">sin área</span>)}
              {p.rol === "transportista" && fila("Transporte", (p.transportes || []).join(", ") || <span className="text-amber-700">ninguno</span>)}
              {fila("Último ingreso", fmtHora(p.ultimo_ingreso))}
              {fila("Clave", p.debe_cambiar_clave ? <span className="text-amber-700">temporal: la tiene que cambiar al entrar</span> : "propia")}
              {fila("Alta", fmtFecha(String(p.creado || "").slice(0, 10)))}
            </div>
            <div className="space-y-2 bg-white rounded-md border border-stone-200 p-3">
              <div className="text-[12px] uppercase tracking-wide text-stone-500">Menú que ve</div>
              <div className="flex flex-wrap gap-1">{menu.map((m) => <span key={m} className="text-[12px] rounded bg-stone-100 px-1.5 py-0.5 text-stone-700">{m}</span>)}</div>
              {(diag.avisos || []).length > 0 && (
                <div className="pt-1 space-y-1">
                  {diag.avisos.map((a, i) => <div key={i} className="text-[12.5px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1">⚠ {a}</div>)}
                </div>
              )}
              {(diag.ver_como || []).length > 0 && <div className="text-[11.5px] text-stone-400 pt-1">Últimos &quot;Ver como&quot;: {diag.ver_como.map((v) => `${v.admin} ${fmtHora(v.creado)}`).join(" · ")}</div>}
            </div>
          </div>

          <form onSubmit={buscar} className="space-y-2">
            <label className="block text-[13px] font-medium text-stone-700">¿No ve algo? Buscá el número (remito, orden de carga o pedido interno)</label>
            <div className="flex gap-2">
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ej.: 0004-00001234, OC-1520, PI-0457 o parte del número" className="flex-1 max-w-md border border-stone-300 rounded-md px-3 py-1.5 text-sm bg-white" />
              <button disabled={buscando} className="px-3 py-1.5 rounded-md bg-sky-700 text-white text-sm disabled:opacity-60">{buscando ? "Buscando…" : "Revisar"}</button>
            </div>
          </form>
          {buscado && (
            (diag.resultados || []).length === 0 ? (
              <div className="text-[13px] text-stone-500">No encontré ningún remito, orden de carga ni pedido interno con &quot;{buscado}&quot;.</div>
            ) : (
              <div className="space-y-2">
                {diag.resultados.map((x, i) => (
                  <div key={i} className={`rounded-md border p-2.5 bg-white ${x.ve ? "border-emerald-300" : "border-red-300"}`}>
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <span className={`text-[11px] font-semibold rounded px-1.5 py-0.5 ${x.ve ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{x.ve ? "✓ LO VE" : "✗ NO LO VE"}</span>
                      <span className="text-stone-500">{x.tipo}</span>
                      <b>{x.numero}</b>
                      {x.fecha && <span className="text-stone-500">{fmtFecha(String(x.fecha).slice(0, 10))}</span>}
                      <span className="text-stone-500">{x.detalle}</span>
                    </div>
                    <div className="text-[13px] text-stone-800 mt-1">{x.motivo}</div>
                    {x.filtro && <div className="text-[12px] text-stone-500 mt-0.5">{x.filtro}</div>}
                  </div>
                ))}
                <div className="text-[12px] text-stone-500">Si dice que lo ve y el usuario igual no lo encuentra, abrí &quot;Ver como&quot; y fijate qué filtro o pestaña tiene elegido.</div>
              </div>
            )
          )}
        </>
      )}
    </div>
  );
}
