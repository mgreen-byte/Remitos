// Junta los datos de un remito para el COT automático de ARBA y arma el archivo.
// Se usa igual en la pantalla (vista previa) y en el servidor (envío a ARBA), así lo que se ve es lo que se manda.
import { armarCotArba } from "@/lib/cotArba";

const kgDe = (i) => Number(i.kg_total ?? Number(i.cantidad) * Number(i.kg_unidad || 0));

export async function datosCotArba(sb, remitoId, { secuencia } = {}) {
  const { data: r, error: e1 } = await sb.from("remitos").select("*").eq("id", remitoId).single();
  if (e1 || !r) throw new Error(e1?.message || "No se encontró el remito.");
  const ids = [r.planta_id, r.planta_destino_id].filter(Boolean);
  const [{ data: pls }, { data: its }, { data: cfg }, { data: precios }] = await Promise.all([
    sb.from("plantas").select("*").in("id", ids),
    sb.from("remito_items").select("orden, descripcion, cantidad, kg_unidad, kg_total, orden_linea_id, cot_categoria, producto:productos(categoria, nombre)").eq("remito_id", remitoId).order("orden"),
    sb.from("configuracion").select("clave, valor").in("clave", ["empresas", "cot_arba"]),
    sb.from("precios").select("categoria, precio_kg, vigente_desde").in("categoria", ["soja", "maiz"]).lte("vigente_desde", r.fecha).order("vigente_desde", { ascending: false }),
  ]);
  const pl = (pls || []).find((p) => p.id === r.planta_id) || {};
  const pd = (pls || []).find((p) => p.id === r.planta_destino_id);
  const empresas = cfg?.find((c) => c.clave === "empresas")?.valor || {};
  const empKey = String(r.serie || "").split("|")[0] || pl.empresa;
  const lineaIds = [...new Set((its || []).map((i) => i.orden_linea_id).filter(Boolean))];
  let linea = null;
  if (lineaIds.length) {
    const { data: ls } = await sb.from("ordenes_carga_lineas").select("localidad, provincia, domicilio, entregar_en").in("id", lineaIds).limit(1);
    linea = ls?.[0] || null;
  }
  const traslado = r.tipo === "traslado";
  let destino;
  if (traslado && pd) {
    destino = { domicilio: pd.domicilio, localidad: pd.localidad || String(pd.nombre || "").split("|")[1], cp: pd.codigo_postal, provincia: pd.provincia };
  } else {
    const provincia = r.cliente_provincia || linea?.provincia || "";
    let localidad = linea?.localidad || "", cp = "";
    if (localidad) {
      const { data, error } = await sb.rpc("cp_buscar", { p_localidad: localidad, p_provincia: provincia });
      if (error) throw new Error(error.message);
      cp = data || "";
    }
    if (!cp) {
      const { data, error } = await sb.rpc("cp_en_texto", { p_texto: [r.entregar_en, r.cliente_domicilio].filter(Boolean).join(" "), p_provincia: provincia });
      if (error) throw new Error(error.message);
      if (data) { localidad = data.localidad; cp = data.cp; }
    }
    destino = { domicilio: r.cliente_domicilio || linea?.domicilio, localidad, cp, provincia };
  }
  // Genérico: la categoría sale de la marca del renglón (Soja / Maíz)
  (its || []).forEach((i) => { if (!i.producto?.categoria && i.cot_categoria) i.producto = { ...(i.producto || {}), categoria: i.cot_categoria }; });
  // Importe sin IVA (como la pantalla COT): soja kg × precio por kg; maíz bolsas × precio por bolsa
  const precio = (cat) => { const p = (precios || []).find((x) => x.categoria === cat); return p ? Number(p.precio_kg) : null; };
  const soja = (its || []).filter((i) => i.producto?.categoria === "soja");
  const maiz = (its || []).filter((i) => i.producto?.categoria === "maiz");
  const manual = r.cot_importe != null; // Genérico: importe escrito a mano
  const pS = soja.length && !manual ? precio("soja") : 0, pM = maiz.length && !manual ? precio("maiz") : 0;
  const monto = r.cot_importe != null ? Number(r.cot_importe) : pS == null || pM == null ? null : Math.round((soja.reduce((a, i) => a + kgDe(i), 0) * pS + maiz.reduce((a, i) => a + Number(i.cantidad), 0) * pM) * 100) / 100;
  const items = (its || []).map((i) => ({ categoria: i.producto?.categoria, producto: i.producto?.nombre, descripcion: i.descripcion, kg: kgDe(i) }));
  const empresa = empresas[empKey];
  const res = armarCotArba({
    remito: r,
    items,
    empresa,
    origen: { domicilio: pl.domicilio, localidad: pl.localidad || String(pl.nombre || "").split("|")[1], cp: pl.codigo_postal, provincia: pl.provincia },
    destino,
    monto,
    traslado,
    cfg: cfg?.find((c) => c.clave === "cot_arba")?.valor,
    secuencia,
  });
  return { r, empKey, cuitEmpresa: String(empresa?.cuit || "").replace(/\D/g, ""), monto, ...res };
}

// Respuesta XML de ARBA → { ok, cot, errores: [{codigo, descripcion}], mensaje }
export function leerRespuestaArba(xml) {
  const tag = (s, t) => { const m = s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].trim() : ""; };
  if (/<TBError/i.test(xml)) {
    const msg = tag(xml, "mensajeError") || "Error de ARBA";
    return { ok: false, cot: "", errores: [{ codigo: tag(xml, "codigoError"), descripcion: msg }], mensaje: msg };
  }
  const remito = tag(xml, "remito") || xml;
  const errores = [...remito.matchAll(/<error>([\s\S]*?)<\/error>/g)].map((m) => ({ codigo: tag(m[1], "codigo"), descripcion: tag(m[1], "descripcion") }));
  const cot = tag(remito, "cot");
  const procesado = tag(remito, "procesado").toUpperCase();
  const ok = procesado === "SI" && !!cot;
  return { ok, cot, errores, mensaje: ok ? "" : errores.map((e) => e.descripcion).join(" · ") || (procesado ? `ARBA no procesó el remito (procesado: ${procesado}).` : "Respuesta de ARBA no reconocida.") };
}
