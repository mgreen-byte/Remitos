import { normalizarGps, qrPath } from "@/lib/qr";
import { docChoferRemito } from "@/lib/util";
import { EMPRESA_FISCAL, codigoBarras, barrasITF, cargarImagen } from "@/lib/remitoPdf";

// Remito AUTOIMPRESO (formato propio, sin el formulario preimpreso de fondo). Se usa solo en las plantas con
// talonario de autoimpresión activo. A4, 3 copias (Original / Duplicado / Triplicado). Si los renglones no entran
// en una hoja, el remito sigue en más hojas con el mismo número ("Hoja X de Y"); los totales, las observaciones y
// las firmas van en la última. Todas las medidas en mm.

export const COPIAS_AUTO = ["ORIGINAL", "DUPLICADO", "TRIPLICADO"];

const VERDE = [0, 157, 87];
const TINTA = [31, 36, 32];
const GRIS = [91, 98, 92];
const BORDE = [154, 163, 155];
const soloDigitos = (v) => String(v ?? "").replace(/\D/g, "");
const fmtNum = (n, dec = 3) => (n === null || n === undefined || n === "" || !Number.isFinite(Number(n)) ? "" : Number(n).toLocaleString("es-AR", { maximumFractionDigits: dec }));
const fmtKg = (n) => (n === null || n === undefined || n === "" ? "" : Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtFecha = (iso) => { const [y, m, d] = String(iso || "").slice(0, 10).split("-"); return d ? `${d}/${m}/${y}` : ""; };
const cuitFmt = (v) => { const s = soloDigitos(v); return s.length === 11 ? `${s.slice(0, 2)}-${s.slice(2, 10)}-${s.slice(10)}` : String(v || ""); };
const docChofer = (v) => (soloDigitos(v).length === 11 ? cuitFmt(v) : docChoferRemito(v));
const domTxt = (s) => String(s || "").split("|").map((x) => x.trim()).filter(Boolean).join(" · ");

// La descripción guardada trae "PRODUCTO · LOTE X · 28,8 KG C/U · otros": se separa en producto / lote / detalle.
export function partirDescripcion(it) {
  const partes = String(it.descripcion || "").split(" · ").map((s) => s.trim()).filter(Boolean);
  const producto = partes.shift() || "";
  let lote = String(it.lote || "").trim();
  const extra = [];
  partes.forEach((p) => {
    if (/^LOTE\s/i.test(p)) { if (!lote) lote = p.replace(/^LOTE\s+/i, ""); return; }
    const sinKg = p.replace(/^[\d.,]+\s*KG\s*C\/U\s*[–-]?\s*/i, "").trim();
    if (sinKg) extra.push(sinKg);
  });
  return { producto, lote, extra: extra.join(" · ") };
}

// d: datos del remito (ver remitoPdfDatos). o: { pv, numero, empresa, domicilioPlanta, planta, cai, caiVencimiento, leyenda, impreso }
export async function generarRemitoAutoPdf(d, o) {
  const { jsPDF } = await import("jspdf");
  const emp = EMPRESA_FISCAL[o.empresa];
  if (!emp) throw new Error("La planta no tiene empresa asignada (MS Technologies o Stine Seed): completá el campo Empresa en Administración → Plantas.");
  const logo = o.logoDataUrl || (await cargarImagen(emp.logo));
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: `Remito ${o.pv}-${o.numero}`, author: emp.razon });
  const pv4 = String(o.pv).padStart(4, "0");
  const num8 = String(o.numero).padStart(8, "0");
  const barras = codigoBarras({ cuit: emp.cuit, pv: pv4, cai: o.cai, vencimiento: o.caiVencimiento });
  const W = 210, M = 10, AN = W - 2 * M;

  // --- utilidades de dibujo ---
  const font = (size, bold = false, color = TINTA) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...color); };
  const T = (txt, x, y, { size = 8.5, bold = false, color = TINTA, align = "left", maxW } = {}) => {
    font(size, bold, color);
    let s = String(txt ?? "");
    if (maxW && doc.getTextWidth(s) > maxW) { const k = Math.max(0.65, maxW / doc.getTextWidth(s)); doc.setFontSize(size * k); }
    doc.text(s, x, y, { align, baseline: "alphabetic" });
  };
  const lineas = (txt, w, size, bold = false) => { font(size, bold); return doc.splitTextToSize(String(txt ?? ""), w); };
  const caja = (x, y, w, h, { r = 1.6, lw = 0.25, color = BORDE, fill } = {}) => {
    doc.setLineWidth(lw); doc.setDrawColor(...color);
    if (fill) doc.setFillColor(...fill);
    doc.roundedRect(x, y, w, h, r, r, fill ? "FD" : "S");
  };
  const rotulo = (t, x, y) => T(t.toUpperCase(), x, y, { size: 6.4, bold: true, color: VERDE });
  // Bloque con pares rótulo / valor. Devuelve la altura usada.
  const kvAlto = (filas, w) => filas.reduce((a, [, v]) => a + Math.max(1, lineas(v || "—", w - 27, 8).length) * 3.6, 0);
  const kv = (filas, x, y, w) => {
    let yy = y;
    filas.forEach(([k, v, bold]) => {
      T(k, x, yy, { size: 7.6, color: GRIS });
      const ls = lineas(v || "—", w - 27, 8, bold);
      ls.forEach((ln, i) => T(ln, x + 24, yy + i * 3.6, { size: 8, bold }));
      yy += Math.max(1, ls.length) * 3.6;
    });
    return yy - y;
  };
  const dibujarQR = (link, x, y, size) => {
    const qr = qrPath(link);
    const m = size / qr.n;
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < qr.n; r++) for (let c = 0; c < qr.n; c++) if (qr.isDark(r, c)) doc.rect(x + c * m, y + r * m, m + 0.02, m + 0.02, "F");
  };

  // --- renglones: producto (puede ocupar 2 o más líneas), lote, kg ---
  const conUnidad = (d.items || []).some((it) => String(it.unidad || "").trim());
  const COL = conUnidad
    ? { cant: [M, 14], uni: [M + 14, 17], prod: [M + 31, 98], lote: [M + 129, 26], kgu: [M + 155, 15], kgt: [M + 170, 20] }
    : { cant: [M, 14], prod: [M + 14, 115], lote: [M + 129, 26], kgu: [M + 155, 15], kgt: [M + 170, 20] };
  const filas = (d.items || []).map((it) => {
    const p = partirDescripcion(it);
    const ls = lineas(p.producto, COL.prod[1] - 3, 8.2, true);
    const ex = p.extra ? lineas(p.extra, COL.prod[1] - 3, 7, false) : [];
    const lo = lineas(p.lote || "", COL.lote[1] - 2, 7.6);
    const n = Math.max(ls.length + ex.length * 0.85, lo.length, 1);
    return { it, ls, ex, lo, h: 2.6 + n * 3.5 };
  });
  const totalU = d.totalUnidades ?? filas.reduce((a, f) => a + Number(f.it.cantidad || 0), 0);
  const totalKg = d.totalKgs ?? filas.reduce((a, f) => a + Number(f.it.kgTotal || 0), 0);
  // El COT tiene su casillero: no se repite en las observaciones.
  const obsTxt = String(d.observaciones || "").replace(d.cot ? /\bC\.?O\.?T\.?\s*(N[°º]?\s*)?:?\s*[\d-]+\s*[·|\-—]?\s*/gi : /$^/, "").replace(/^[\s·|\-—]+|[\s·|\-—]+$/g, "");
  // Si una parte de las observaciones es solo el N° de orden / pedido (que ya tiene su casillero), no se repite.
  const oc = String(d.ordenCarga || "").trim().toUpperCase();
  const obsLimpia = oc ? obsTxt.split(/\s*·\s*/).filter((x) => x.trim().toUpperCase() !== oc).join(" · ") : obsTxt;
  const obsLs = obsLimpia.trim() ? lineas(obsLimpia.replace(/\n+/g, " · "), AN - 32, 8) : [];
  const obsH = obsLs.length ? Math.max(8, 4 + obsLs.length * 3.6) : 0;

  // --- alturas fijas ---
  const Y_FISCAL = 274; // pie fiscal (todas las hojas)
  const Y_FIRMAS = Y_FISCAL - 3 - 30; // firmas (última hoja)
  const ALTO_TOTALES = 7;
  const limiteUltima = Y_FIRMAS - 3 - (obsH ? obsH + 3 : 0) - ALTO_TOTALES;
  const limiteIntermedia = Y_FISCAL - 8;

  // --- encabezado completo (hoja 1) ---
  // Solo el domicilio del punto de venta (el de la constancia del CAI), sin domicilio general de la empresa.
  const lineasEmision = [
    `Domicilio (PV ${pv4}): ${domTxt(o.domicilioPlanta)}${o.planta ? ` — ${o.planta}` : ""}`,
    emp.iva,
  ].filter(Boolean);
  const encabezado = (copia, hoja, nHojas) => {
    T(`${copia}${nHojas > 1 ? ` · HOJA ${hoja} DE ${nHojas}` : ""}`, W - M, 7.5, { size: 7, bold: true, color: VERDE, align: "right" });
    const y0 = 10, h = 42;
    caja(M, y0, AN, h, { r: 2, lw: 0.45, color: TINTA });
    const xR = M + 95, xC = xR + 17, cC = (xC + M + AN) / 2;
    doc.setLineWidth(0.45); doc.setDrawColor(...TINTA); doc.line(xR, y0, xR, y0 + h); doc.line(xC, y0, xC, y0 + h);
    const lh = 11;
    doc.addImage(logo, "PNG", M + 4, y0 + 3, lh * emp.logoRatio, lh, undefined, "FAST");
    T(emp.razon, M + 4, y0 + 19.5, { size: 9.5, bold: true, maxW: 87 });
    let yy = y0 + 23.6;
    lineasEmision.forEach((t, i) => {
      lineas(t, 87, 7).forEach((ln) => { T(ln, M + 4, yy, { size: 7, color: i === 0 ? TINTA : GRIS, bold: false }); yy += 3.1; });
    });
    T("R", xR + 8.5, y0 + 16, { size: 30, bold: true, align: "center" });
    T("COD. 91", xR + 8.5, y0 + 22, { size: 6.4, align: "center" });
    T("REMITO", cC, y0 + 6, { size: 10.5, bold: true, align: "center" });
    doc.setFont("courier", "bold"); doc.setFontSize(14.5); doc.setTextColor(...TINTA);
    doc.text(`N° ${pv4}-${num8}`, cC, y0 + 13.5, { align: "center" });
    const datos = [["Fecha de emisión:", fmtFecha(d.fecha), true], ["C.U.I.T.:", emp.cuit], ["Ingresos Brutos:", emp.iibb], ["Inicio de actividades:", emp.inicio]];
    datos.forEach(([k, v, b], i) => { T(k, xC + 7, y0 + 20.5 + i * 4, { size: 7.8 }); T(v, xC + 40, y0 + 20.5 + i * 4, { size: 7.8, bold: !!b }); });
    T("DOCUMENTO NO VÁLIDO COMO FACTURA", cC, y0 + 38.5, { size: 7, bold: true, align: "center" });
    return y0 + h;
  };
  // --- encabezado corto (hojas 2 en adelante) ---
  const encabezadoCorto = (copia, hoja, nHojas) => {
    T(`${copia} · HOJA ${hoja} DE ${nHojas}`, W - M, 7.5, { size: 7, bold: true, color: VERDE, align: "right" });
    const y0 = 10, h = 18;
    caja(M, y0, AN, h, { r: 2, lw: 0.45, color: TINTA });
    const xR = M + 95, xC = xR + 17;
    doc.setLineWidth(0.45); doc.setDrawColor(...TINTA); doc.line(xR, y0, xR, y0 + h); doc.line(xC, y0, xC, y0 + h);
    doc.addImage(logo, "PNG", M + 4, y0 + 2.5, 7 * emp.logoRatio, 7, undefined, "FAST");
    T(`${emp.razon} · C.U.I.T. ${emp.cuit}`, M + 4, y0 + 14.5, { size: 7, bold: true, maxW: 87 });
    T("R", xR + 8.5, y0 + 10, { size: 18, bold: true, align: "center" });
    T("COD. 91", xR + 8.5, y0 + 14.5, { size: 5.8, align: "center" });
    T(`REMITO N° ${pv4}-${num8}`, xC + 5, y0 + 6.5, { size: 11, bold: true });
    T(`Fecha de emisión ${fmtFecha(d.fecha)} · Hoja ${hoja} de ${nHojas} (continuación)`, xC + 5, y0 + 11, { size: 7.2, color: GRIS });
    T(`${String(d.destinatario || "").toUpperCase()} · C.U.I.T. ${cuitFmt(d.cuit)}`, xC + 5, y0 + 15, { size: 7.2, bold: true, maxW: 70 });
    return y0 + h;
  };

  // --- datos (solo hoja 1) ---
  const linkGps = normalizarGps(d.gps);
  const BW = (AN - 3) / 2;
  const bloquesAlto = () => {
    const a1 = Math.max(kvAlto([["", d.destinatario], ["", cuitFmt(d.cuit)], ["", d.iva], ["", d.domicilio]], BW - 6), kvAlto([["", d.entregarEn || d.domicilio]], BW - 6 - (linkGps ? 20 : 0)), linkGps ? 17 : 0);
    const a2 = Math.max(kvAlto([["", d.transportista], ["", cuitFmt(d.transpCuit)], ["", d.transpDomicilio]], BW - 6), kvAlto([["", d.chofer], ["", docChofer(d.choferDni)], ["", "x"]], BW - 6));
    return [a1 + 8, a2 + 8];
  };
  const bloques = (y) => {
    const [h1, h2] = bloquesAlto();
    caja(M, y, BW, h1); rotulo("Destinatario", M + 3, y + 4.5);
    kv([["Razón social", String(d.destinatario || "").toUpperCase(), true], ["C.U.I.T.", cuitFmt(d.cuit)], ["Cond. IVA", d.iva], ["Domicilio", d.domicilio]], M + 3, y + 8.5, BW - 6);
    const x2 = M + BW + 3;
    caja(x2, y, BW, h1); rotulo("Lugar de entrega", x2 + 3, y + 4.5);
    kv([["Entregar en", d.entregarEn || d.domicilio], ...(linkGps ? [["Ubicación", "Escaneá el QR"]] : [])], x2 + 3, y + 8.5, BW - 6 - (linkGps ? 20 : 0));
    if (linkGps) { dibujarQR(linkGps, x2 + BW - 19, y + 2.5, 16); T("Ubicación", x2 + BW - 11, y + 21, { size: 5.4, color: GRIS, align: "center" }); }
    const y2 = y + h1 + 3;
    caja(M, y2, BW, h2); rotulo("Transporte", M + 3, y2 + 4.5);
    kv([["Razón social", String(d.transportista || "").toUpperCase(), true], ["C.U.I.T.", cuitFmt(d.transpCuit)], ["Domicilio", d.transpDomicilio]], M + 3, y2 + 8.5, BW - 6);
    caja(x2, y2, BW, h2); rotulo("Chofer y unidad", x2 + 3, y2 + 4.5);
    kv([["Chofer", String(d.chofer || "").toUpperCase(), true], ["CUIL / DNI", docChofer(d.choferDni)], ["Patentes", `Chasis ${d.chasis || "—"} · Acoplado ${d.acoplado || "—"}`]], x2 + 3, y2 + 8.5, BW - 6);
    // Referencias
    const y3 = y2 + h2 + 3, rw = (AN - 6) / 3;
    [["Orden de carga", d.ordenCarga], ["COT (ARBA)", d.cot], ["Planta de despacho", o.planta]].forEach(([k, v], i) => {
      const x = M + i * (rw + 3);
      caja(x, y3, rw, 10); T(k.toUpperCase(), x + 2.5, y3 + 3.8, { size: 6, color: GRIS }); T(v || "—", x + 2.5, y3 + 8, { size: 8.6, bold: true, maxW: rw - 5 });
    });
    return y3 + 10;
  };

  // --- tabla ---
  const cabTabla = (y) => {
    doc.setFillColor(...TINTA); doc.rect(M, y, AN, 6.5, "F");
    const th = (t, [x, w], right) => T(t, right ? x + w - 1.5 : x + 1.5, y + 4.4, { size: 6.6, bold: true, color: [255, 255, 255], align: right ? "right" : "left" });
    th("CANT.", COL.cant, true); if (COL.uni) th("UNIDAD", COL.uni); th("PRODUCTO", COL.prod); th("LOTE", COL.lote); th("KG C/U", COL.kgu, true); th("KG TOTAL", COL.kgt, true);
    return y + 6.5;
  };
  const fila = (f, y) => {
    const it = f.it, base = y + 4.3;
    T(fmtNum(it.cantidad), COL.cant[0] + COL.cant[1] - 1.5, base, { size: 8.2, align: "right" });
    if (COL.uni) T(String(it.unidad || ""), COL.uni[0] + 1.5, base, { size: 7.8, maxW: COL.uni[1] - 2 });
    f.ls.forEach((ln, i) => T(ln, COL.prod[0] + 1.5, base + i * 3.5, { size: 8.2, bold: true }));
    f.ex.forEach((ln, i) => T(ln, COL.prod[0] + 1.5, base + (f.ls.length + i * 0.85) * 3.5, { size: 7, color: GRIS }));
    f.lo.forEach((ln, i) => T(ln, COL.lote[0] + 1, base + i * 3.5, { size: 7.6 }));
    const kgu = Number(it.kgUnidad) > 0 ? Number(it.kgUnidad) : Number(it.kgTotal) > 0 && Number(it.cantidad) > 0 ? Number(it.kgTotal) / Number(it.cantidad) : null;
    T(kgu ? fmtKg(kgu) : "", COL.kgu[0] + COL.kgu[1] - 1.5, base, { size: 8, align: "right" });
    T(Number(it.kgTotal) > 0 ? fmtKg(it.kgTotal) : "", COL.kgt[0] + COL.kgt[1] - 1.5, base, { size: 8.2, align: "right" });
    doc.setLineWidth(0.12); doc.setDrawColor(211, 214, 209); doc.line(M, y + f.h, M + AN, y + f.h);
  };
  const totales = (y) => {
    doc.setFillColor(243, 245, 242); doc.rect(M, y, AN, ALTO_TOTALES, "F");
    doc.setLineWidth(0.35); doc.setDrawColor(...TINTA); doc.line(M, y, M + AN, y);
    T(fmtNum(totalU), COL.cant[0] + COL.cant[1] - 1.5, y + 4.7, { size: 8.4, bold: true, align: "right" });
    T(`${filas.length} renglón${filas.length === 1 ? "" : "es"}`, COL.prod[0] + 1.5, y + 4.7, { size: 8.4, bold: true });
    T(`${fmtKg(totalKg)} kg`, M + AN - 1.5, y + 4.7, { size: 8.4, bold: true, align: "right" });
    return y + ALTO_TOTALES;
  };
  const observaciones = (y) => {
    if (!obsH) return y;
    caja(M, y, AN, obsH);
    const y0 = y + obsH / 2 - ((obsLs.length - 1) * 3.6) / 2 + 1.1; // texto centrado en la franja
    T("OBSERVACIONES:", M + 3, y0, { size: 6.6, bold: true, color: VERDE });
    obsLs.forEach((ln, i) => T(ln, M + 29, y0 + i * 3.6, { size: 8 }));
    return y + obsH;
  };
  const firmas = (y) => {
    const fw = [(AN - 6) * 0.32, (AN - 6) * 0.32, (AN - 6) * 0.36];
    // Primera fila: firma (corta) y aclaración (larga); segunda: DNI (corta) y, en el destinatario, fecha y hora.
    const defs = [
      ["DESPACHÓ (planta)", [["Firma", "Aclaración"], ["DNI"]]],
      ["TRANSPORTISTA", [["Firma", "Aclaración"], ["DNI"]]],
      ["RECIBIÓ CONFORME (destinatario)", [["Firma", "Aclaración"], ["DNI", "Fecha y hora"]]],
    ];
    let x = M;
    defs.forEach(([tit, filasF], i) => {
      caja(x, y, fw[i], 30, { lw: 0.35, color: TINTA });
      T(tit, x + 3, y + 4.2, { size: 6.6, bold: true });
      filasF.forEach((cols, j) => {
        const ly = y + 13 + j * 10, util = fw[i] - 6;
        const anchos = cols.length === 2 ? [(util - 3) * 0.4, (util - 3) * 0.6] : [(util - 3) * 0.4];
        let cx = x + 3;
        cols.forEach((c, k) => {
          const cw = anchos[k];
          doc.setLineWidth(0.25); doc.setDrawColor(...TINTA); doc.line(cx, ly, cx + cw, ly);
          T(c, cx + cw / 2, ly + 2.8, { size: 6, color: GRIS, align: "center" });
          cx += cw + 3;
        });
      });
      if (i === 2) T("Obs. de recepción: ......................................................", x + 3, y + 28, { size: 6, color: GRIS });
      x += fw[i] + 3;
    });
  };
  const pieFiscal = (hoja, nHojas) => {
    doc.setLineWidth(0.35); doc.setDrawColor(...TINTA); doc.line(M, Y_FISCAL, M + AN, Y_FISCAL);
    font(7.4, true); doc.setTextColor(...TINTA);
    const cai = `C.A.I. N° ${o.cai}`;
    doc.text(cai, M, Y_FISCAL + 5);
    const wCai = doc.getTextWidth(cai);
    T(` · Fecha de vencimiento: `, M + wCai, Y_FISCAL + 5, { size: 7.4 });
    T(fmtFecha(o.caiVencimiento), M + wCai + doc.getTextWidth(" · Fecha de vencimiento: "), Y_FISCAL + 5, { size: 7.4, bold: true });
    T("Comprobante autoimpreso · Original: destinatario · Duplicado: transporte · Triplicado: emisor", M, Y_FISCAL + 9, { size: 6.8 });
    T(`Emitido por ${emp.razon}${o.impreso ? ` · Impreso el ${o.impreso}` : ""}${o.leyenda ? ` · ${o.leyenda}` : ""}`, M, Y_FISCAL + 12.8, { size: 6.6, color: GRIS, maxW: 112 });
    const seq = barrasITF(barras), tot = seq.reduce((a, s) => a + s.ancho, 0), anchoB = 74, u = anchoB / tot;
    let bx = M + AN - anchoB;
    doc.setFillColor(0, 0, 0);
    seq.forEach((s) => { if (s.barra) doc.rect(bx, Y_FISCAL + 2, s.ancho * u, 9, "F"); bx += s.ancho * u; });
    doc.setFont("courier", "normal"); doc.setFontSize(6.6); doc.setTextColor(...TINTA);
    doc.text(barras, M + AN - anchoB / 2, Y_FISCAL + 14, { align: "center" });
    T(`Hoja ${hoja} de ${nHojas}`, W - M, 293, { size: 6.6, color: GRIS, align: "right" });
  };

  // --- reparto de renglones en hojas (se calcula una vez; es igual para las 3 copias) ---
  const yTabla1 = 52 + 3 + (bloquesAlto()[0] + 3 + bloquesAlto()[1] + 3 + 10) + 3 + 6.5;
  const yTablaN = 52 + 3 + 6 + 6.5;
  const hojas = [];
  let i = 0;
  while (i < filas.length || !hojas.length) {
    const y0 = hojas.length === 0 ? yTabla1 : yTablaN;
    // ¿entra todo lo que queda en esta hoja, con totales, observaciones y firmas?
    let y = y0, j = i;
    while (j < filas.length && y + filas[j].h <= limiteUltima) { y += filas[j].h; j++; }
    if (j >= filas.length) { hojas.push([i, filas.length]); break; }
    // si no: se llena hasta el límite de hoja intermedia y se sigue en la próxima
    y = y0; j = i;
    while (j < filas.length && y + filas[j].h <= limiteIntermedia) { y += filas[j].h; j++; }
    if (j === i) j = i + 1; // un renglón gigante: va igual
    hojas.push([i, j]);
    i = j;
  }
  const nHojas = hojas.length;

  let primera = true;
  (o.copias || COPIAS_AUTO).forEach((copia) => {
    hojas.forEach(([a, b], h) => {
      if (!primera) doc.addPage();
      primera = false;
      if (o.marca) { font(54, true, [232, 236, 232]); doc.text(o.marca, W / 2, 190, { align: "center", angle: 28 }); } // debajo del contenido
      const ultima = h === nHojas - 1;
      // Todas las hojas llevan el encabezado completo (fecha, número, datos fiscales) y el pie con el CAI.
      let y = encabezado(copia, h + 1, nHojas) + 3;
      if (h === 0) y = bloques(y) + 3;
      else {
        T(`Hoja ${h + 1} de ${nHojas} (continuación) · Destinatario: ${String(d.destinatario || "").toUpperCase()} · C.U.I.T. ${cuitFmt(d.cuit)}`, M, y + 3.5, { size: 7.6, color: GRIS, maxW: AN });
        y += 6;
      }
      y = cabTabla(y);
      for (let k = a; k < b; k++) { fila(filas[k], y); y += filas[k].h; }
      if (ultima) {
        y = totales(y) + 3;
        observaciones(y);
        firmas(Y_FIRMAS);
      } else {
        T(`Continúa en la hoja ${h + 2}`, M + AN, y + 4, { size: 7, color: GRIS, align: "right" });
      }
      pieFiscal(h + 1, nHojas);
    });
  });
  return doc.output("blob");
}
