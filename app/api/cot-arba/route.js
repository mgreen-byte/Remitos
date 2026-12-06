// Pide el COT a ARBA (Remito Electrónico Automático) para un remito.
// Las credenciales están en variables de entorno de Vercel: ARBA_COT_USER_<EMPRESA> y ARBA_COT_PASS_<EMPRESA>.
// Se usa la sesión del usuario: Supabase controla los permisos (Admin, Logística y la planta del remito).
import { createClient } from "@supabase/supabase-js";
import { datosCotArba, leerRespuestaArba } from "@/lib/cotArbaDatos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ARBA_URL = process.env.ARBA_COT_URL || "https://cot.arba.gov.ar/TransporteBienes/SeguridadCliente/presentarRemitos.do";
const json = (x, status = 200) => Response.json(x, { status });

export async function POST(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sesión vencida. Volvé a ingresar." }, 401);
  let body = {};
  try { body = await req.json(); } catch {}
  const remitoId = body.remito_id;
  if (!remitoId) return json({ error: "Falta el remito." }, 400);
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1) Datos y permisos
  let d;
  try { d = await datosCotArba(sb, remitoId); } catch (e) { return json({ error: e.message }, 400); }
  if (d.faltan.length) return json({ error: "Faltan datos para pedir el COT.", faltan: d.faltan }, 400);
  const { data: prep, error: ep } = await sb.rpc("cot_arba_preparar", { p_remito: remitoId, p_cuit: d.cuitEmpresa });
  if (ep) return json({ error: ep.message }, 403);
  d = await datosCotArba(sb, remitoId, { secuencia: prep?.secuencia || 1 });

  const emp = String(d.empKey || "").toUpperCase();
  const user = (process.env[`ARBA_COT_USER_${emp}`] || "").replace(/\D/g, "");
  const pass = process.env[`ARBA_COT_PASS_${emp}`] || "";
  if (!user || !pass) return json({ error: `Faltan las credenciales de ARBA de ${emp || "la empresa"} en Vercel (ARBA_COT_USER_${emp} y ARBA_COT_PASS_${emp}).` }, 500);

  // 2) Envío a ARBA
  let xml = "", res;
  try {
    const fd = new FormData();
    fd.append("user", user);
    fd.append("password", pass);
    fd.append("file", new Blob([d.contenido], { type: "text/plain" }), d.nombre);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 45000);
    const r = await fetch(ARBA_URL, { method: "POST", body: fd, signal: ctrl.signal });
    clearTimeout(t);
    const buf = await r.arrayBuffer();
    const cab = new TextDecoder("latin1").decode(buf.slice(0, 200));
    const iso = /iso-8859-1|latin1|windows-1252/i.test(`${r.headers.get("content-type") || ""} ${cab}`);
    xml = new TextDecoder(iso ? "latin1" : "utf-8").decode(buf);
    res = leerRespuestaArba(xml);
    if (!r.ok && !res.errores.length) res = { ok: false, cot: "", errores: [], mensaje: `ARBA respondió con error ${r.status}.` };
  } catch (e) {
    res = { ok: false, cot: "", errores: [], mensaje: e?.name === "AbortError" ? "ARBA no respondió a tiempo. Probá de nuevo en un rato." : `No se pudo conectar con ARBA (${e?.cause?.code || e?.message || "error"}).` };
  }

  // 3) Registro (y carga del COT si salió bien)
  const detalle = [{ remito_id: remitoId, remito: `${d.r.punto_venta}-${d.r.numero}`, monto: d.monto ?? 0, origen: "ARBA automático" }];
  const { data: reg, error: er } = await sb.rpc("cot_arba_registrar", {
    p_remito: remitoId, p_cuit: d.cuitEmpresa, p_nombre: d.nombre, p_archivo: d.contenido, p_ok: res.ok, p_cot: res.cot || null,
    p_respuesta: xml || res.mensaje, p_errores: res.errores.length ? res.errores : null, p_monto: d.monto ?? 0, p_detalle: detalle, p_automatico: !!body.automatico,
  });
  if (er) return json({ ...res, error: res.ok ? `ARBA dio el COT ${res.cot} pero no se pudo guardar en el remito: ${er.message}. Cargalo a mano.` : er.message }, 500);
  return json({ ...res, aviso: reg?.aviso || null });
}
