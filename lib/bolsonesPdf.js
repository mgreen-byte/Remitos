// Hoja anexa al remito de traslado: detalle de los bolsones (stock intermedio) que viajan.
import { descargarBlob } from "@/lib/remitoPdf";
import { dibujarLogo } from "./pdfLogo";

const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const fmtF = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const nro = (b) => [b.letra, b.numero].filter(Boolean).join("-") || "—";

// ¿El remito lleva bolsones? (para mostrar el botón)
export async function remitosConBolsones(sb, ids) {
  if (!ids?.length) return new Set();
  const { data } = await sb.from("intermedio_bolsones").select("remito_id").in("remito_id", ids);
  return new Set((data || []).map((x) => x.remito_id));
}

export async function descargarDetalleBolsones(sb, remitoId) {
  const [{ data: r, error: e1 }, { data: bs, error: e2 }] = await Promise.all([
    sb.from("remitos").select("id, punto_venta, numero, fecha, planta_id, planta_destino_id, transportista_nombre, chofer_nombre, chasis, acoplado").eq("id", remitoId).maybeSingle(),
    sb.from("intermedio_bolsones").select("hibrido, lote, letra, numero, id_sip, kg, campania").eq("remito_id", remitoId),
  ]);
  if (e1 || e2 || !r) throw new Error((e1 || e2)?.message || "No encuentro el remito.");
  if (!bs?.length) throw new Error("Este remito no tiene bolsones del stock intermedio.");
  const { data: pls } = await sb.from("plantas").select("id, nombre, empresa").in("id", [r.planta_id, r.planta_destino_id].filter(Boolean));
  const pl = (id) => (pls || []).find((p) => p.id === id);
  bs.sort((a, b) => a.hibrido.localeCompare(b.hibrido) || a.lote.localeCompare(b.lote) || String(a.numero).localeCompare(String(b.numero), undefined, { numeric: true }));

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, H = 297, M = 14;
  const VERDE = [0, 157, 87], GRIS = [110, 110, 110];
  const cols = [["Híbrido", 46, "l"], ["Lote", 42, "l"], ["N° bolsón", 30, "l"], ["ID SIP", 38, "l"], ["Kg", 26, "r"]];
  const esc = (W - 2 * M) / cols.reduce((a, c) => a + c[1], 0);
  const an = cols.map((c) => c[1] * esc);
  const remTxt = `${r.punto_venta}-${r.numero}`;

  let y = M;
  const cabecera = async (pag) => {
    y = M;
    const wl = await dibujarLogo(doc, pl(r.planta_id)?.empresa, M, y, 10);
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(0);
    doc.text("Detalle de bolsones — anexo al remito", M + (wl ? wl + 4 : 0), y + 5);
    doc.setFontSize(11); doc.text(`Remito N° ${remTxt}`, W - M, y + 5, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(...GRIS);
    doc.text(`Fecha ${fmtF(r.fecha)}${pag > 1 ? ` · hoja ${pag}` : ""}`, W - M, y + 10, { align: "right" });
    y += 15;
    doc.setTextColor(0); doc.setFontSize(9.5);
    doc.text(`Origen: ${pl(r.planta_id)?.nombre || "—"}`, M, y);
    doc.text(`Destino: ${pl(r.planta_destino_id)?.nombre || "—"}`, W / 2, y);
    y += 5;
    doc.text(`Transporte: ${r.transportista_nombre || "—"}`, M, y);
    doc.text(`Chofer: ${r.chofer_nombre || "—"}  ·  ${[r.chasis, r.acoplado].filter(Boolean).join(" / ")}`, W / 2, y);
    y += 6;
    doc.setFillColor(...VERDE); doc.rect(M, y, W - 2 * M, 7, "F");
    doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(9);
    let x = M;
    cols.forEach(([t, , al], i) => { doc.text(t, al === "r" ? x + an[i] - 2 : x + 2, y + 4.8, { align: al === "r" ? "right" : "left" }); x += an[i]; });
    y += 7; doc.setTextColor(0); doc.setFont("helvetica", "normal");
  };

  let pag = 1;
  await cabecera(pag);
  const fila = async (vals, { bold = false, fondo = null } = {}) => {
    if (y > H - 30) { doc.addPage(); pag += 1; await cabecera(pag); }
    if (fondo) { doc.setFillColor(...fondo); doc.rect(M, y, W - 2 * M, 6, "F"); }
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(9);
    let x = M;
    vals.forEach((v, i) => { const al = cols[i][2]; doc.text(String(v ?? ""), al === "r" ? x + an[i] - 2 : x + 2, y + 4.2, { align: al === "r" ? "right" : "left", maxWidth: an[i] - 3 }); x += an[i]; });
    doc.setDrawColor(225); doc.line(M, y + 6, W - M, y + 6);
    y += 6;
  };

  let grupo = null, gN = 0, gKg = 0;
  const cerrar = async () => { if (grupo) await fila([`Subtotal ${grupo.split("|")[0]}`, grupo.split("|")[1], `${gN} ${gN === 1 ? "bolsón" : "bolsones"}`, "", fmt(gKg)], { bold: true, fondo: [240, 246, 242] }); };
  for (const b of bs) {
    const k = `${b.hibrido}|${b.lote}`;
    if (k !== grupo) { await cerrar(); grupo = k; gN = 0; gKg = 0; }
    await fila([b.hibrido, b.lote, nro(b), b.id_sip, fmt(b.kg)]);
    gN += 1; gKg += Number(b.kg);
  }
  await cerrar();
  const tKg = bs.reduce((a, b) => a + Number(b.kg), 0);
  await fila(["TOTAL", "", `${bs.length} ${bs.length === 1 ? "bolsón" : "bolsones"}`, "", fmt(tKg)], { bold: true, fondo: [220, 236, 226] });

  if (y > H - 45) { doc.addPage(); pag += 1; y = M; }
  y += 18; doc.setDrawColor(120);
  [["Entregó (origen)", M], ["Transporte", M + (W - 2 * M) / 3], ["Recibió (destino)", M + (2 * (W - 2 * M)) / 3]].forEach(([t, x]) => {
    doc.line(x + 2, y, x + (W - 2 * M) / 3 - 6, y);
    doc.setFontSize(8.5); doc.setTextColor(...GRIS); doc.text(`${t} — firma y aclaración`, x + 2, y + 4);
  });
  descargarBlob(doc.output("blob"), `Bolsones remito ${remTxt}.pdf`);
}
