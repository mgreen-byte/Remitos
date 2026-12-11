"use client";
// Trabajo sin señal (link del chofer y portal del transporte):
// * registrarSW(): la página queda guardada en el celular y abre aunque no haya internet (public/sw.js).
// * Cola en el celular (IndexedDB): marcas y fotos que no se pudieron mandar; se mandan solas al volver la señal,
//   en el mismo orden, con la hora real del toque.
// * guardarDatos / leerDatos: últimos datos del viaje para mostrarlos sin señal.
import { supabase } from "@/lib/supabaseClient";
import { subirConforme } from "@/lib/conformes";

export function registrarSW() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

// ¿El error es por falta de conexión (y no un rechazo de la base)?
export function esErrorRed(e) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const m = String(e?.message || e || "");
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|internet|timeout|aborted|error de red/i.test(m);
}

// ── Datos guardados ──
export function guardarDatos(clave, datos) { try { localStorage.setItem(`offline:${clave}`, JSON.stringify({ at: Date.now(), datos })); } catch {} }
export function leerDatos(clave) { try { const x = JSON.parse(localStorage.getItem(`offline:${clave}`) || "null"); return x?.datos ? x : null; } catch { return null; } }

// ── Cola (IndexedDB) ──
const DB = "despacho_offline", ST = "cola";
function abrir() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(ST)) r.result.createObjectStore(ST, { keyPath: "id", autoIncrement: true }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
async function tx(modo, fn) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(ST, modo);
    const res = fn(t.objectStore(ST));
    t.oncomplete = () => ok(res?.result ?? res);
    t.onerror = () => mal(t.error);
  });
}
export async function encolar(item) { return tx("readwrite", (s) => s.add({ ...item, creado: new Date().toISOString() })); }
export async function pendientes(scope) {
  try {
    const todos = await tx("readonly", (s) => s.getAll());
    return (todos || []).filter((x) => x.scope === scope).sort((a, b) => a.id - b.id);
  } catch { return []; }
}
async function quitar(id) { return tx("readwrite", (s) => s.delete(id)); }

// Manda lo pendiente de este scope, en orden. Se corta en el primer error de red.
// Devuelve { enviados, errores: [texto], quedan }
let enCurso = null;
export function enviarPendientes(scope) {
  if (enCurso) return enCurso;
  enCurso = (async () => {
    const out = { enviados: 0, errores: [], quedan: 0 };
    const xs = await pendientes(scope);
    for (const it of xs) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) { out.quedan = xs.length - out.enviados - out.errores.length; break; }
      let err = null;
      try {
        if (it.tipo === "rpc") {
          const { error } = await supabase.rpc(it.fn, it.args);
          err = error;
        } else if (it.tipo === "foto") {
          const f = new File([it.blob], it.nombre || "foto.jpg", { type: it.mime || it.blob?.type || "image/jpeg" });
          const r = await subirConforme(it.destino, f);
          err = r.error ? { message: r.error } : null;
        }
      } catch (e) { err = e; }
      if (err && esErrorRed(err)) { out.quedan = xs.length - out.enviados - out.errores.length; break; }
      await quitar(it.id);
      if (err) out.errores.push(`${it.desc || "Envío"}: ${err.message || err}`);
      else out.enviados++;
    }
    return out;
  })().finally(() => { enCurso = null; });
  return enCurso;
}

// Marcas y fotos pendientes → se suman a los datos del viaje para verlas en pantalla con ⏳
export function aplicarPendientes(d, items) {
  if (!d || !items?.length) return d;
  const x = JSON.parse(JSON.stringify(d));
  const destinoMarcas = (pid) => (x.tipo === "viaje" ? (x.miembros || []).find((m) => m.pedido?.id === pid) : x)?.marcas;
  const destinoFotos = (pid) => (x.tipo === "viaje" ? (x.miembros || []).find((m) => m.pedido?.id === pid) : x)?.conformes;
  for (const it of items) {
    for (const m of it.marcas || []) {
      const arr = destinoMarcas(m.pedido_id); if (!arr) continue;
      if (!arr.some((y) => y.parada === m.parada && y.evento === m.evento)) arr.push({ ...m, pendiente: true });
    }
    for (const f of it.fotos || []) { const arr = destinoFotos(f.pedido_id); if (arr) arr.push({ ...f, pendiente: true, created_at: it.creado }); }
  }
  return x;
}
