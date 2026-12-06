// Archivo TXT del COT automático de ARBA ("Remito Electrónico Automático", diseño nuevo: un COT por remito).
// Registros: 01 cabecera · 02 remito · 03 productos · 04 pie. Campos separados por "|".
// Nombre: TB_<CUIT>_<planta 3><puerta 3>_<aaaammdd>_<secuencia 6>.txt

// Valores por defecto; se pueden pisar con configuracion.cot_arba (Administración).
export const COT_ARBA_DEFAULT = {
  planta: "000",
  puerta: "000",
  unidad: "1", // código ARBA de la unidad de medida (kg). A confirmar con el primer envío real.
  unidad_desc: "KILOGRAMOS",
  productos: { soja: "120100", maiz: "100510" },
};

// Letra de provincia (tabla de provincias de ARBA / AFIP)
const LETRA_PROV = {
  "SALTA": "A", "BUENOS AIRES": "B", "CIUDAD AUTONOMA DE BUENOS AIRES": "C", "SAN LUIS": "D", "ENTRE RIOS": "E",
  "LA RIOJA": "F", "SANTIAGO DEL ESTERO": "G", "CHACO": "H", "SAN JUAN": "J", "CATAMARCA": "K", "LA PAMPA": "L",
  "MENDOZA": "M", "MISIONES": "N", "FORMOSA": "P", "NEUQUEN": "Q", "RIO NEGRO": "R", "SANTA FE": "S", "TUCUMAN": "T",
  "CHUBUT": "U", "TIERRA DEL FUEGO": "V", "CORRIENTES": "W", "CORDOBA": "X", "JUJUY": "Y", "SANTA CRUZ": "Z",
};
// Texto en mayúsculas, sin tildes ni "|", cortado al largo del campo
export const txt = (v, n) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[|\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const dig = (v) => String(v ?? "").replace(/\D/g, "");
export const letraProvincia = (p) => {
  const k = txt(p, 60).replace(/[^A-Z ]/g, "").trim();
  if (["CABA", "CAPITAL FEDERAL", "CIUDAD DE BUENOS AIRES"].includes(k)) return "C";
  if (["BS AS", "BSAS", "PROVINCIA DE BUENOS AIRES"].includes(k)) return "B";
  return LETRA_PROV[k] || "";
};
export function cuitValido(c) {
  const d = dig(c);
  if (d.length !== 11) return false;
  const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const s = m.reduce((a, x, i) => a + x * Number(d[i]), 0);
  let v = 11 - (s % 11);
  if (v === 11) v = 0;
  if (v === 10) v = 9;
  return v === Number(d[10]);
}
// Fecha y hora en Argentina
const partesAR = (iso) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
  const g = (t) => f.find((x) => x.type === t)?.value || "";
  return { fecha: `${g("year")}${g("month")}${g("day")}`, hora: `${g("hour") === "24" ? "00" : g("hour")}${g("minute")}` };
};

// "SAN MARTIN 1234, VENADO TUERTO" → { calle: "SAN MARTIN", numero: "1234", comple: " " }.
// Sin número (rutas, "S/N", campos): número vacío y complemento "S/N".
export function partirDomicilio(texto, localidad) {
  let s = txt(texto, 200);
  const loc = txt(localidad, 60);
  if (loc) s = s.replace(new RegExp(`[,\\-–]?\\s*${loc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b.*$`), "");
  s = s.split(/\s*[,(]\s*/)[0].replace(/\s*-\s*$/, "").trim();
  if (!s) return { calle: "", numero: "", comple: "S/N" };
  const conN = s.match(/^(.*?)\s+(?:N\s*[°º.]|NRO\.?|NUM\.?|NUMERO)\s*(\d{1,5})\b/);
  if (conN && conN[1]) return { calle: txt(conN[1], 40), numero: conN[2], comple: " " };
  if (/^(RUTA|RN|RP|R\.N|R\.P|CAMINO|KM|ZONA RURAL|CAMPO)\b/.test(s) || /\bKM\.?\s*\d/.test(s)) return { calle: txt(s, 40), numero: "", comple: "S/N" };
  const m = s.match(/^(.*\D)\s(\d{1,5})(?:\s*(BIS))?$/) || s.match(/^(.*\D)\s(\d{1,5})\s/);
  if (m && /[A-Z]/.test(m[1])) return { calle: txt(m[1], 40), numero: m[2], comple: m[3] ? "BIS" : " " };
  return { calle: txt(s.replace(/\bS\/?N\b/, ""), 40), numero: "", comple: "S/N" };
}

/**
 * Arma el archivo de un remito.
 * d = { remito, items: [{ categoria, descripcion, producto, kg }], empresa: { cuit, nombre },
 *       origen: { domicilio, localidad, cp, provincia }, destino: { domicilio, localidad, cp, provincia },
 *       monto, traslado, cfg, secuencia }
 * Devuelve { nombre, contenido, campos: [[etiqueta, valor, ok]], faltan: [], avisos: [] }
 */
export function armarCotArba(d) {
  const cfg = { ...COT_ARBA_DEFAULT, ...(d.cfg || {}), productos: { ...COT_ARBA_DEFAULT.productos, ...(d.cfg?.productos || {}) } };
  const r = d.remito;
  const faltan = [], avisos = [], campos = [];
  const cuitEmp = dig(d.empresa?.cuit);
  if (!cuitValido(cuitEmp)) faltan.push("CUIT de la empresa (Administración → Configuración → empresas, o Empresa de la planta).");

  const emi = partesAR(r.created_at);
  const fechaEmision = String(r.fecha || "").replace(/-/g, "") || emi.fecha;
  const hoy = partesAR(new Date().toISOString()).fecha;
  const ayer = partesAR(new Date(Date.now() - 864e5).toISOString()).fecha;
  if (emi.fecha < ayer) avisos.push(`La salida del camión (${emi.fecha.slice(6)}/${emi.fecha.slice(4, 6)}) es anterior a ayer: ARBA solo acepta salidas desde ayer en adelante. Para un remito viejo hay que pedir el COT a mano.`);
  const fechaSalida = emi.fecha < fechaEmision ? fechaEmision : emi.fecha;

  const pv = dig(r.punto_venta).padStart(5, "0").slice(-5);
  const nro = dig(r.numero).padStart(8, "0").slice(-8);
  const codigoUnico = `091${pv}${nro}`;

  const cuitDest = dig(r.cliente_cuit);
  if (!cuitValido(cuitDest)) faltan.push("CUIT del destinatario (11 dígitos válidos).");
  if (!txt(r.cliente_nombre, 50)) faltan.push("Razón social del destinatario.");

  const dDest = partirDomicilio(d.destino?.domicilio, d.destino?.localidad);
  const dOri = partirDomicilio(d.origen?.domicilio, d.origen?.localidad);
  const provDest = letraProvincia(d.destino?.provincia);
  const provOri = letraProvincia(d.origen?.provincia);
  if (!dig(d.destino?.cp)) faltan.push("Código postal del destino (no se encontró la localidad: cargala en Administración → Localidades).");
  if (!txt(d.destino?.localidad, 50)) faltan.push("Localidad del destino.");
  if (!provDest) faltan.push("Provincia del destino.");
  if (!dDest.calle) faltan.push("Calle del destino (domicilio del remito).");
  if (!dig(d.origen?.cp)) faltan.push("Código postal de la planta de origen (Administración → Plantas → Código postal).");
  if (!txt(d.origen?.localidad, 50)) faltan.push("Localidad de la planta de origen (Administración → Plantas → Localidad).");
  if (!provOri) faltan.push("Provincia de la planta de origen.");
  if (!dOri.calle) faltan.push("Domicilio de la planta de origen (Administración → Plantas → Domicilio).");

  const cuitTr = dig(r.transportista_cuit);
  if (!cuitValido(cuitTr)) faltan.push("CUIT del transporte.");
  const patente = txt(r.chasis, 10).replace(/[^A-Z0-9]/g, "");
  const acoplado = txt(r.acoplado, 10).replace(/[^A-Z0-9]/g, "");
  if (!patente) faltan.push("Patente del camión (chasis).");

  const traslado = !!d.traslado;
  const importe = traslado ? 0 : d.monto;
  if (!traslado && !(importe > 0)) faltan.push("Importe: falta el precio vigente (Administración → Precios).");
  const importeTxt = String(Math.round((importe || 0) * 100));

  const prods = (d.items || []).filter((i) => cfg.productos[i.categoria]);
  if (!prods.length) faltan.push("El remito no tiene soja ni maíz.");
  if ((d.items || []).length > prods.length) avisos.push("Hay renglones que no son soja ni maíz: no van al COT.");
  prods.forEach((i) => { if (!(i.kg > 0)) faltan.push(`Kilos del renglón "${i.descripcion}".`); });

  const reg02 = [
    "02", fechaEmision, codigoUnico, fechaSalida, emi.hora, "E", "0", "", "", cuitDest, txt(r.cliente_nombre, 50), "0",
    dDest.calle, dDest.numero, dDest.comple, "", "", "", dig(d.destino?.cp).slice(0, 8), txt(d.destino?.localidad, 50), provDest,
    "", "NO", cuitEmp, txt(d.empresa?.nombre, 50), "0",
    dOri.calle, dOri.numero, dOri.comple, "", "", "", dig(d.origen?.cp).slice(0, 8), txt(d.origen?.localidad, 50), provOri,
    cuitTr, "", "", "", "", patente, acoplado, traslado ? "1" : "0", importeTxt,
  ];
  const regs03 = prods.map((i) => {
    const cant = String(Math.round(Number(i.kg) * 100));
    return ["03", cfg.productos[i.categoria], cfg.unidad, cant, txt(i.producto || i.categoria, 25), txt(i.descripcion, 40), txt(cfg.unidad_desc, 20), cant];
  });
  const lineas = [["01", cuitEmp], reg02, ...regs03, ["04", "1"]].map((x) => x.join("|"));
  const contenido = lineas.join("\r\n") + "\r\n";
  const nombre = `TB_${cuitEmp || "00000000000"}_${String(cfg.planta).padStart(3, "0")}${String(cfg.puerta).padStart(3, "0")}_${hoy}_${String(d.secuencia || 1).padStart(6, "0")}.txt`;

  const f = (a, b) => `${b.slice(6, 8)}/${b.slice(4, 6)}/${b.slice(0, 4)}${a ? ` ${a.slice(0, 2)}:${a.slice(2)}` : ""}`;
  const dom = (x, cp, loc, l) => `${[x.calle, x.numero || x.comple].filter((y) => y && y.trim()).join(" ")} · CP ${dig(cp) || "—"} · ${txt(loc, 50) || "—"} (${l || "?"})`;
  campos.push(
    ["Empresa (CUIT)", `${txt(d.empresa?.nombre, 50)} · ${cuitEmp}`, cuitValido(cuitEmp)],
    ["Remito (código único)", `${codigoUnico} = 091 (remito R) + PV ${pv} + N° ${nro}`, true],
    ["Fecha de emisión", f("", fechaEmision), true],
    ["Salida del camión", f(emi.hora, fechaSalida), emi.fecha >= ayer],
    ["Destinatario", `${txt(r.cliente_nombre, 50)} · CUIT ${cuitDest}`, cuitValido(cuitDest)],
    ["Domicilio de destino", dom(dDest, d.destino?.cp, d.destino?.localidad, provDest), !!(dig(d.destino?.cp) && provDest && dDest.calle)],
    ["Origen", `${txt(d.empresa?.nombre, 50)} · ${dom(dOri, d.origen?.cp, d.origen?.localidad, provOri)}`, !!(dig(d.origen?.cp) && provOri && dOri.calle)],
    ["Transporte (CUIT)", `${txt(r.transportista_nombre, 50)} · ${cuitTr}`, cuitValido(cuitTr)],
    ["Patentes", [patente, acoplado].filter(Boolean).join(" / ") || "—", !!patente],
    ["Importe sin IVA", traslado ? "0 (traslado entre depósitos propios: va como \"producto no terminado / devolución\")" : `$ ${(importe || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, traslado || importe > 0],
    ...prods.map((i) => [`Producto ${cfg.productos[i.categoria]}`, `${txt(i.descripcion, 40)} · ${Number(i.kg).toLocaleString("es-AR")} kg (unidad ARBA ${cfg.unidad})`, i.kg > 0]),
  );
  return { nombre, contenido, campos, faltan: [...new Set(faltan)], avisos };
}
