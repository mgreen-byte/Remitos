"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { urlBase } from "@/lib/util";
import { apiUsuarios, claveTemporal } from "@/lib/usuarios";
import VisorUsuario, { abrirVerComo } from "@/components/VisorUsuario";

const fmtIngreso = (t) => (t ? new Date(t).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca");

// Administración → Usuarios: alta de usuarios y clave nueva (solo Administrador).
export default function UsuariosAcceso({ onCreado }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const [busca, setBusca] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [alta, setAlta] = useState(null); // { email, nombre, clave }
  const [fila, setFila] = useState(null); // { id, clave }
  const [hecho, setHecho] = useState(null); // { quien, email, clave, nuevo }
  const [ocupado, setOcupado] = useState(false);
  const [visor, setVisor] = useState(null); // usuario que se está revisando

  const cargar = async () => {
    setError("");
    try {
      const [{ usuarios }, { data: perfiles }] = await Promise.all([apiUsuarios("lista"), supabase.from("profiles").select("id, nombre, activo")]);
      const pm = Object.fromEntries((perfiles || []).map((p) => [p.id, p]));
      setLista(usuarios.map((u) => ({ ...u, nombre: pm[u.id]?.nombre || "", activo: pm[u.id]?.activo !== false })).sort((a, b) => (a.nombre || a.email).localeCompare(b.nombre || b.email)));
    } catch (x) {
      setError(x.message);
      setLista([]);
    }
  };
  useEffect(() => { if (abierto && lista === null) cargar(); }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  const vis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista || []).filter((u) => !q || `${u.nombre} ${u.email}`.toLowerCase().includes(q));
  }, [lista, busca]);

  const crear = async (e) => {
    e.preventDefault();
    setOcupado(true); setError("");
    try {
      await apiUsuarios("crear", alta);
      setHecho({ quien: alta.nombre.toUpperCase(), email: alta.email.trim().toLowerCase(), clave: alta.clave, nuevo: true });
      setAlta(null);
      await cargar();
      onCreado && onCreado();
    } catch (x) { setError(x.message); }
    setOcupado(false);
  };

  const ponerClave = async (u) => {
    setOcupado(true); setError("");
    try {
      await apiUsuarios("clave", { id: u.id, clave: fila.clave });
      setHecho({ quien: u.nombre || u.email, email: u.email, clave: fila.clave, nuevo: false });
      setFila(null);
      await cargar();
    } catch (x) { setError(x.message); }
    setOcupado(false);
  };

  const inp = "border border-stone-300 rounded px-2 py-1.5 text-sm";

  return (
    <div className="bg-white rounded-lg border border-stone-200 shadow-sm">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button onClick={() => setAbierto(!abierto)} className="font-semibold text-stone-700 text-sm flex items-center gap-2">
          <span className="text-stone-400">{abierto ? "▾" : "▸"}</span> Acceso: usuarios, claves y visor
        </button>
        <span className="text-xs text-stone-400">Solo Administrador</span>
        {abierto && (
          <button onClick={() => { setAlta({ email: "", nombre: "", clave: claveTemporal() }); setHecho(null); }} className="ml-auto px-3 py-1.5 rounded bg-emerald-700 text-white text-sm font-medium">
            + Nuevo usuario
          </button>
        )}
      </div>

      {abierto && (
        <div className="px-4 pb-4 space-y-3">
          {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">{error}</div>}

          {hecho && (
            <div className="text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-3 py-2 space-y-1">
              <div><b>{hecho.nuevo ? "Usuario creado" : "Clave cambiada"}: {hecho.quien}</b></div>
              <div>Pasale por un medio privado: usuario <b>{hecho.email}</b> · clave temporal <b className="font-mono">{hecho.clave}</b></div>
              <div className="text-emerald-800">Al entrar, la plataforma le va a pedir que elija su propia clave.{hecho.nuevo && " Ahora completale el rol, la planta y los permisos en la tabla de abajo."}</div>
              <MensajeAcceso hecho={hecho} />
              <button onClick={() => setHecho(null)} className="text-xs underline text-emerald-800">Cerrar</button>
            </div>
          )}

          {alta && (
            <form onSubmit={crear} className="flex flex-wrap items-end gap-2 bg-stone-50 border border-stone-200 rounded p-3">
              <label className="text-xs text-stone-500">Correo<br /><input type="email" required value={alta.email} onChange={(e) => setAlta({ ...alta, email: e.target.value })} className={`${inp} w-64`} /></label>
              <label className="text-xs text-stone-500">Nombre<br /><input required value={alta.nombre} onChange={(e) => setAlta({ ...alta, nombre: e.target.value })} className={`${inp} w-56 uppercase`} /></label>
              <label className="text-xs text-stone-500">Clave temporal<br /><input required minLength={8} value={alta.clave} onChange={(e) => setAlta({ ...alta, clave: e.target.value })} className={`${inp} w-36 font-mono`} /></label>
              <button type="button" onClick={() => setAlta({ ...alta, clave: claveTemporal() })} className="px-2 py-1.5 text-xs border border-stone-300 rounded text-stone-600">Otra</button>
              <button disabled={ocupado} className="px-3 py-1.5 rounded bg-emerald-700 text-white text-sm font-medium disabled:opacity-60">{ocupado ? "Creando…" : "Crear usuario"}</button>
              <button type="button" onClick={() => setAlta(null)} className="px-2 py-1.5 text-sm text-stone-500">Cancelar</button>
              <div className="basis-full text-xs text-stone-500">Se crea como Despacho de planta, sin planta. Después le asignás rol, planta y permisos abajo.</div>
            </form>
          )}

          {visor && <VisorUsuario usuario={visor} onCerrar={() => setVisor(null)} />}

          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre o correo…" className={`${inp} w-72`} />

          {lista === null ? (
            <div className="text-sm text-stone-400">Cargando…</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="text-sm min-w-full">
                <thead>
                  <tr className="text-left text-xs text-stone-500 border-b border-stone-200">
                    <th className="py-1.5 pr-4 font-medium">Nombre</th>
                    <th className="py-1.5 pr-4 font-medium">Correo</th>
                    <th className="py-1.5 pr-4 font-medium">Último ingreso</th>
                    <th className="py-1.5 pr-4 font-medium">Estado</th>
                    <th className="py-1.5 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {vis.map((u) => (
                    <tr key={u.id} className="border-b border-stone-100 align-middle">
                      <td className="py-1.5 pr-4 font-medium text-stone-700">{u.nombre || <span className="text-stone-400">(sin nombre)</span>}</td>
                      <td className="py-1.5 pr-4 text-stone-600">{u.email}</td>
                      <td className="py-1.5 pr-4 text-stone-500 whitespace-nowrap">{fmtIngreso(u.ultimo)}</td>
                      <td className="py-1.5 pr-4 whitespace-nowrap">
                        {!u.activo ? <span className="text-xs text-stone-500 bg-stone-100 rounded px-1.5 py-0.5">Desactivado</span>
                          : u.debe ? <span className="text-xs text-amber-800 bg-amber-100 rounded px-1.5 py-0.5">Clave temporal: debe cambiarla</span>
                          : <span className="text-xs text-emerald-800">OK</span>}
                      </td>
                      <td className="py-1.5 whitespace-nowrap">
                        {fila?.id === u.id ? (
                          <span className="inline-flex items-center gap-1">
                            <input value={fila.clave} onChange={(e) => setFila({ ...fila, clave: e.target.value })} className={`${inp} w-32 font-mono py-1`} />
                            <button onClick={() => setFila({ ...fila, clave: claveTemporal() })} className="px-2 py-1 text-xs border border-stone-300 rounded text-stone-600">Otra</button>
                            <button disabled={ocupado || fila.clave.length < 8} onClick={() => ponerClave(u)} className="px-2 py-1 text-xs rounded bg-emerald-700 text-white disabled:opacity-50">{ocupado ? "…" : "Guardar"}</button>
                            <button onClick={() => setFila(null)} className="px-1 text-xs text-stone-500">✕</button>
                          </span>
                        ) : (
                          <span className="inline-flex gap-1">
                            <button onClick={() => { setFila({ id: u.id, clave: claveTemporal() }); setHecho(null); }} className="px-2 py-1 text-xs border border-stone-300 rounded text-stone-700 hover:bg-stone-50">Nueva clave</button>
                            <button onClick={() => { setVisor(u); window.scrollTo({ top: 0, behavior: "smooth" }); }} title="Ficha del usuario y ¿por qué no ve algo?" className="px-2 py-1 text-xs border border-sky-300 rounded text-sky-800 hover:bg-sky-50">Revisar</button>
                            <button onClick={() => { setError(""); abrirVerComo(u, setError); }} title="Abre la plataforma como la ve este usuario, en otra pestaña y solo para mirar" className="px-2 py-1 text-xs border border-fuchsia-300 rounded text-fuchsia-800 hover:bg-fuchsia-50">👁 Ver como</button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Mensaje listo para mandar por WhatsApp o mail con la página, el usuario y la clave temporal
const TEXTOS = {
  general: (h, url) => `Hola! Te paso el acceso a la plataforma de Despacho y Stock de Stine:

🌐 Página: ${url}
👤 Usuario: ${h.email}
🔑 Clave temporal: ${h.clave}

La primera vez que entres te va a pedir que elijas tu propia contraseña (mínimo 8 caracteres). Después podés cambiarla cuando quieras desde el menú → "Cambiar contraseña".

Si tenés algún problema para entrar, avisame. Saludos!`,
  transporte: (h, url) => `Hola! Te paso el acceso al portal de transportes de Stine, donde vas a ver los pedidos de unidad, a quién facturar cada viaje y el link para el chofer:

🌐 Página: ${url}
👤 Usuario: ${h.email}
🔑 Clave temporal: ${h.clave}

La primera vez que entres te va a pedir que elijas tu propia contraseña (mínimo 8 caracteres). Te recomiendo guardar la página en el celular para tenerla a mano.

Cualquier duda, avisame. Saludos!`,
  vista: (h, url) => `Hola! Te paso el acceso al portal de transportes de Stine, donde vas a poder ver los pedidos de unidad y los viajes, y a quién facturar cada uno:

🌐 Página: ${url}
👤 Usuario: ${h.email}
🔑 Clave temporal: ${h.clave}

La primera vez que entres te va a pedir que elijas tu propia contraseña (mínimo 8 caracteres). Te recomiendo guardar la página en el celular para tenerla a mano.

Cualquier duda, avisame. Saludos!`,
};
function MensajeAcceso({ hecho }) {
  const [tipo, setTipo] = useState("general");
  const [copiado, setCopiado] = useState(false);
  // La dirección oficial (NEXT_PUBLIC_SITE_URL, la misma de los links del chofer); no la de la pestaña,
  // que puede ser una dirección interna de Vercel que pide iniciar sesión en Vercel.
  const url = urlBase() || "https://remitos-mu.vercel.app";
  const txt = TEXTOS[tipo](hecho, url);
  const copiar = async () => { try { await navigator.clipboard.writeText(txt); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* sin portapapeles */ } };
  return (
    <div className="mt-2 rounded border border-emerald-200 bg-white p-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <b className="text-stone-700">Mensaje para mandarle:</b>
        {[["general", "General"], ["transporte", "Transporte"], ["vista", "Transporte solo vista"]].map(([k, t]) => (
          <button key={k} onClick={() => setTipo(k)} className={`px-2 py-0.5 rounded border ${tipo === k ? "bg-emerald-700 text-white border-emerald-700" : "border-stone-300 text-stone-700"}`}>{t}</button>
        ))}
      </div>
      <pre className="whitespace-pre-wrap text-[12.5px] text-stone-800 font-sans bg-stone-50 rounded p-2 max-h-56 overflow-y-auto">{txt}</pre>
      <div className="flex gap-2">
        <button onClick={copiar} className="px-3 py-1 rounded bg-emerald-700 text-white text-xs">{copiado ? "✓ Copiado" : "Copiar mensaje"}</button>
        <a href={`https://wa.me/?text=${encodeURIComponent(txt)}`} target="_blank" rel="noreferrer" className="px-3 py-1 rounded border border-emerald-700 text-emerald-800 text-xs">Abrir en WhatsApp</a>
        <a href={`mailto:${hecho.email}?subject=${encodeURIComponent("Acceso a Despacho y Stock - Stine")}&body=${encodeURIComponent(txt)}`} className="px-3 py-1 rounded border border-stone-300 text-stone-700 text-xs">Abrir en Outlook</a>
      </div>
    </div>
  );
}
