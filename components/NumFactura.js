"use client";

// N° de factura / nota de crédito armado: Letra - Punto de venta - Número  →  A-0002-00005489
export const LETRAS_FC = ["A", "B", "C", "M", "E"];
const VACIA = { l: "", pv: "", n: "" };

// Texto guardado → partes. Acepta A-0002-00005489, A-2-5489, A 0002 00005489, A000200005489. null si no se entiende.
export function parseFactura(s) {
  const t = String(s || "").toUpperCase().trim();
  if (!t) return { ...VACIA };
  const m = t.match(/^([A-Z])?\s*[-\s]?\s*(\d{1,5})\s*[-\s]\s*(\d{1,8})$/);
  if (m) return { l: m[1] || "", pv: m[2].padStart(4, "0"), n: m[3].padStart(8, "0") };
  const m2 = t.replace(/[^\dA-Z]/g, "").match(/^([A-Z])?(\d{9,13})$/);
  if (m2) return { l: m2[1] || "", pv: m2[2].slice(0, -8).padStart(4, "0"), n: m2[2].slice(-8) };
  return null;
}
export const facturaVacia = (p) => !p || (!p.l && !p.pv && !p.n);
export const facturaOk = (p) => facturaVacia(p) || (LETRAS_FC.includes(p.l) && /^\d{1,5}$/.test(p.pv) && Number(p.pv) > 0 && /^\d{1,8}$/.test(p.n) && Number(p.n) > 0);
export const fmtFactura = (p) => (facturaVacia(p) ? "" : `${p.l}-${String(p.pv).padStart(4, "0")}-${String(p.n).padStart(8, "0")}`);
export const errorFactura = (p) =>
  facturaOk(p) ? "" : !LETRAS_FC.includes(p.l) ? "Elegí la letra" : !/^\d{1,5}$/.test(p.pv) || Number(p.pv) <= 0 ? "Punto de venta: hasta 5 dígitos" : "Número: hasta 8 dígitos";

// ¿La factura guardada coincide con lo buscado? (5489 · 0002-5489 · A-0002-00005489 · a2 5489)
export function coincideFactura(valor, q) {
  const v = String(valor || ""), b = String(q || "").trim();
  if (!v || !b) return false;
  const pv = parseFactura(v), pq = parseFactura(b);
  if (pv && pq && !facturaVacia(pq)) {
    const mismoN = Number(pv.n) === Number(pq.n), mismoPv = Number(pv.pv) === Number(pq.pv);
    if (mismoN && mismoPv && (!pq.l || pq.l === pv.l)) return true;
  }
  if (pv && /^\d{1,8}$/.test(b) && Number(pv.n) === Number(b)) return true;
  const lim = (s) => s.toUpperCase().replace(/[^\dA-Z]/g, "");
  return lim(v).includes(lim(b)) || lim(fmtFactura(pv || VACIA)).includes(lim(b));
}

// Tres casilleros: letra, punto de venta y número. Al salir, completa con ceros.
export default function NumFactura({ valor, onCambio, chico = false, error = false, onEnter, onEsc }) {
  const p = valor || VACIA;
  const set = (k, v) => onCambio({ ...p, [k]: v });
  const pad = (k, n) => { if (p[k] && /^\d+$/.test(p[k])) set(k, p[k].length > n ? p[k] : p[k].padStart(n, "0")); };
  const tecla = (e) => {
    if (e.key === "Enter") { e.preventDefault(); onEnter?.(e); }
    if (e.key === "Escape") onEsc?.(e);
  };
  const base = `border rounded ${error ? "border-red-400" : "border-stone-300"} bg-white tabular-nums outline-none focus:border-sky-500 ${chico ? "px-1 py-0.5 text-[12px]" : "px-2 py-1.5 text-[13px]"}`;
  return (
    <span className="inline-flex items-center gap-0.5" title="Letra - Punto de venta - Número (ej. A-0002-00005489)">
      <select value={p.l} onChange={(e) => set("l", e.target.value)} onKeyDown={tecla} className={`${base} ${chico ? "w-[38px]" : "w-[52px]"}`}>
        <option value="">–</option>{LETRAS_FC.map((l) => <option key={l} value={l}>{l}</option>)}
      </select>
      <span className="text-stone-400">-</span>
      <input value={p.pv} onChange={(e) => set("pv", e.target.value.replace(/\D/g, "").slice(0, 5))} onBlur={() => pad("pv", 4)} onKeyDown={tecla} inputMode="numeric" placeholder="0002" className={`${base} ${chico ? "w-[50px]" : "w-[64px]"}`} />
      <span className="text-stone-400">-</span>
      <input value={p.n} onChange={(e) => set("n", e.target.value.replace(/\D/g, "").slice(0, 8))} onBlur={() => pad("n", 8)} onKeyDown={tecla} inputMode="numeric" placeholder="00005489" className={`${base} ${chico ? "w-[82px]" : "w-[100px]"}`} />
    </span>
  );
}
