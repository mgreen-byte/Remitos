// Lectura del Excel de existencias de Satus ("Stine - Stock AAMMDD.xlsx"), hoja "Detalle".
import * as XLSX from "xlsx";
import { norm } from "@/lib/util";

const txt = (v) => (v == null ? "" : String(v).trim());
const num = (v) => { if (typeof v === "number") return v; const s = txt(v).replace(/\./g, "").replace(",", "."); const n = Number(s); return Number.isFinite(n) ? n : null; };

// Devuelve { filas: [{planta, id_sip, bulto, letra, numero, kg_unidad, cantidad, kg, calibre, batch, partida, formato, cup, campania, hibrido, campo, lote_campo}], error }
export async function leerSatus(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const hoja = wb.SheetNames.find((n) => norm(n) === "detalle") || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[hoja], { header: 1, raw: true, defval: null });
  const iH = rows.findIndex((r) => r && r.some((c) => norm(txt(c)) === "id sip"));
  if (iH < 0) return { filas: [], error: `No encuentro la fila de títulos (ID SIP) en la hoja "${hoja}".` };
  const H = rows[iH].map((c) => norm(txt(c)));
  const col = (...ns) => H.findIndex((h) => ns.includes(h));
  const c = {
    planta: col("planta"), id_sip: col("id sip"), bulto: col("bulto"), letra: col("letra"), numero: col("numero", "número"),
    kg_unidad: col("peso unitario"), cantidad: col("cantidad"), kg: col("peso item"), calibre: col("calibre"), batch: col("batch"),
    partida: col("partida"), formato: col("formato"), cup: col("cup"), campania: col("campana", "campaña"), hibrido: col("hibrido", "híbrido"),
    campo: col("campo"), lote_campo: col("lote"),
  };
  for (const k of ["planta", "id_sip", "bulto", "cantidad", "kg", "calibre", "batch", "partida", "hibrido"]) if (c[k] < 0) return { filas: [], error: `Falta la columna "${k.toUpperCase().replace("_", " ")}" en la hoja "${hoja}".` };
  const filas = rows.slice(iH + 1).filter((r) => r && txt(r[c.id_sip])).map((r) => {
    const g = (k) => (c[k] >= 0 ? r[c[k]] : null);
    return {
      planta: txt(g("planta")).toUpperCase(), id_sip: txt(g("id_sip")), bulto: txt(g("bulto")).toUpperCase(), letra: txt(g("letra")), numero: txt(g("numero")),
      kg_unidad: num(g("kg_unidad")), cantidad: num(g("cantidad")) || 0, kg: num(g("kg")) || 0, calibre: txt(g("calibre")).toUpperCase(), batch: txt(g("batch")).toUpperCase(),
      partida: txt(g("partida")).toUpperCase(), formato: txt(g("formato")), cup: txt(g("cup")), campania: txt(g("campania")), hibrido: txt(g("hibrido")).toUpperCase(),
      campo: txt(g("campo")), lote_campo: txt(g("lote_campo")),
    };
  });
  return { filas, hoja };
}

export const esStine = (f) => /^STINE/.test(f.partida);
export const loteDe = (f) => `${f.calibre || "?"} - ${f.batch || "?"}`;
export const claveLote = (s) => String(s || "").toUpperCase().replace(/\s+/g, " ").replace(/\s*-\s*/g, " - ").trim();
// "SALTO" → la planta de la plataforma cuyo nombre la contiene (ej. "SATUS AGER | SALTO")
export const plantaDe = (nombreExcel, plantas) => {
  const n = norm(nombreExcel);
  const c = plantas.filter((p) => norm(p.nombre).includes(n));
  return c.find((p) => /satus/.test(norm(p.nombre))) || c[0] || null;
};
