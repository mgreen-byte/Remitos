// "Compartir datos del camión" con un tercero (cliente, depósito, distribuidor): texto para WhatsApp y PDF.
// Solo transporte, chofer y unidad (sin fecha ni número de orden).
import { descargarBlob } from "@/lib/remitoPdf";
import { dibujarLogo } from "./pdfLogo";
import { fmtCuit, fmtDocChofer } from "./util";

// c = { transporte, cuit, chofer, doc, telefono, chasis, acoplado, tipo }
export function filasCamion(c) {
  return [
    ["TRANSPORTE", [["Razón social", c.transporte], ["CUIT", c.cuit ? fmtCuit(c.cuit) : ""]]],
    ["CHOFER", [["Nombre", c.chofer], [/^\d{7,8}$/.test(String(c.doc || "").replace(/\D/g, "")) ? "DNI" : "CUIL", c.doc ? fmtDocChofer(c.doc).replace(/^DNI /, "") : ""], ["Celular", c.telefono]]],
    ["UNIDAD", [["Patente chasis", c.chasis], ["Patente acoplado", c.acoplado], ["Tipo de unidad", c.tipo]]],
  ].map(([t, fs]) => [t, fs.filter(([, v]) => v)]).filter(([, fs]) => fs.length);
}

export function textoCamion(c) {
  const out = ["*Datos del camión*"];
  for (const [, fs] of filasCamion(c)) {
    out.push("");
    for (const [et, v] of fs) {
      const e = { "Razón social": "Transporte", Nombre: "Chofer", "Patente chasis": "Chasis", "Patente acoplado": "Acoplado", "Tipo de unidad": "Unidad" }[et] || et;
      out.push(`${e}: ${e === "Transporte" || e === "Chofer" ? `*${v}*` : v}`);
    }
  }
  return out.join("\n");
}

export const urlWhatsApp = (texto) => `https://wa.me/?text=${encodeURIComponent(texto)}`;

export async function pdfCamion(c, empresa = "stine") {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a5" });
  const W = 148, M = 12;
  const VERDE = [0, 157, 87], GRIS = [110, 110, 110], NEGRO = [35, 31, 32];
  let y = M;
  const logoW = await dibujarLogo(doc, empresa, M, y - 2, 10);
  const x0 = M + (logoW ? logoW + 5 : 0);
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(...VERDE);
  doc.text("Datos del camión", x0, y + 5.5);
  y += 16;
  for (const [titulo, fs] of filasCamion(c)) {
    const alto = 9 + fs.length * 7;
    doc.setFillColor(246, 248, 246); doc.setDrawColor(205, 214, 207); doc.setLineWidth(0.3);
    doc.roundedRect(M, y, W - 2 * M, alto, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(...VERDE); doc.text(titulo, M + 4, y + 5.5);
    let yy = y + 12;
    for (const [et, v] of fs) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(...GRIS); doc.text(et, M + 4, yy);
      doc.setFont("helvetica", "bold"); doc.setFontSize(11.5); doc.setTextColor(...NEGRO);
      doc.text(doc.splitTextToSize(String(v), W - 2 * M - 48)[0], M + 44, yy);
      yy += 7;
    }
    y += alto + 5;
  }
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
  doc.text(`Generado el ${new Date().toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`, M, y + 2);
  const nombre = `camion-${String(c.chasis || "unidad").replace(/[^A-Za-z0-9]/g, "")}.pdf`;
  return { blob: doc.output("blob"), nombre };
}

export async function descargarCamionPdf(c, empresa) {
  const { blob, nombre } = await pdfCamion(c, empresa);
  descargarBlob(blob, nombre);
}

// En el celular: compartir el PDF directo (WhatsApp, mail, etc.). Devuelve false si el navegador no puede.
export async function compartirCamionPdf(c, empresa) {
  const { blob, nombre } = await pdfCamion(c, empresa);
  const file = new File([blob], nombre, { type: "application/pdf" });
  if (typeof navigator === "undefined" || !navigator.canShare?.({ files: [file] })) { descargarBlob(blob, nombre); return false; }
  try { await navigator.share({ files: [file], title: "Datos del camión" }); } catch {}
  return true;
}
