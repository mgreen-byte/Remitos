"use client";
// Detalle de la carga, instrucciones para el transporte y adjuntos del pedido interno (migration_119).
import { supabase } from "@/lib/supabaseClient";
import { comprimirImagen } from "@/lib/conformes";

const BUCKET = "pedidos-adjuntos";
export const ACEPTA = "image/*,application/pdf,.xls,.xlsx,.csv,.doc,.docx";
const MAX = 15 * 1024 * 1024;

async function api(datos, conSesion = true) {
  const headers = { "content-type": "application/json" };
  if (conSesion) {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) headers.authorization = `Bearer ${session.access_token}`;
  }
  let r;
  try { r = await fetch("/api/pi-adjuntos", { method: "POST", headers, body: JSON.stringify(datos) }); } catch { throw new Error("No se pudo conectar. Revisá tu internet."); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || "No se pudo completar.");
  return j;
}

// { pedidos: [{ id, numero, instrucciones, detalle[], adjuntos[{ id, nombre, tipo, tamano, url }], puede_editar }] }
export const verExtra = ({ ids, chofer }) => (chofer ? api({ accion: "ver", chofer }, false) : api({ accion: "ver", ids }));

export async function subirAdjunto(pedidoId, original) {
  const f = await comprimirImagen(original);
  if (f.size > MAX) throw new Error(`"${original.name}" pesa más de 15 MB.`);
  const { path, token } = await api({ accion: "subir", pedido_id: pedidoId, nombre: original.name, tamano: f.size });
  const up = await supabase.storage.from(BUCKET).uploadToSignedUrl(path, token, f, { contentType: f.type || "application/octet-stream" });
  if (up.error) throw new Error(`No se pudo subir "${original.name}": ${up.error.message || "error de red"}`);
  const { error } = await supabase.rpc("pi_adjunto_registrar", { p_id: pedidoId, p_path: path, p_nombre: original.name || f.name, p_tipo: f.type || "", p_tamano: f.size });
  if (error) throw new Error(error.message);
}

export const borrarAdjunto = (id) => api({ accion: "borrar", adjunto_id: id });

const numAR = (x) => { const t = String(x ?? "").trim(); if (!t) return ""; const v = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) && v >= 0 ? String(v) : ""; };
const detalleEnviar = (det) => (det || []).map((r) => ({ producto: r.producto || "", producto_id: r.producto_id || null, lote: r.lote || "", bolsas: numAR(r.bolsas || ""), kg: numAR(r.kg || ""), nota: r.nota || "" }));

export async function guardarExtra(pedidoId, { instrucciones, detalle }) {
  const { error } = await supabase.rpc("pi_extra_guardar", { p_id: pedidoId, p_instrucciones: instrucciones || "", p_detalle: detalleEnviar(detalle) });
  if (error) throw new Error(error.message);
}

// Pedido nuevo: lo cargado en el formulario se guarda en cada pedido creado (uno por camión)
export const borradorVacio = () => ({ instrucciones: "", detalle: [], archivos: [] });
export const borradorConDatos = (b) => !!(b && (String(b.instrucciones || "").trim() || (b.detalle || []).some((r) => r.producto || r.lote || r.bolsas || r.kg || r.nota) || (b.archivos || []).length));
export async function guardarBorrador(ids, b) {
  if (!borradorConDatos(b)) return;
  for (const id of ids) {
    await guardarExtra(id, b);
    for (const f of b.archivos || []) await subirAdjunto(id, f);
  }
}

export const fmtTam = (n) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
export const esImagen = (t) => /^image\//.test(t || "");
