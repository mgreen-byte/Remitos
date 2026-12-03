// Tablas "tabla-movil": en el celular cada fila se muestra como tarjeta (ver globals.css).
// Esto copia el título de cada columna (thead) a data-label de cada celda, para mostrarlo como etiqueta.
export function etiquetarTablas(root = document) {
  for (const t of root.querySelectorAll("table.tabla-movil")) {
    const ths = t.tHead?.rows[t.tHead.rows.length - 1]?.cells;
    if (!ths) continue;
    const titulos = [];
    for (const th of ths) for (let i = 0; i < (th.colSpan || 1); i++) titulos.push((th.dataset.label ?? th.innerText ?? "").replace(/\s+/g, " ").trim());
    for (const tb of t.tBodies) for (const tr of tb.rows) {
      let c = 0;
      for (const td of tr.cells) {
        if (!td.hasAttribute("data-label") || td.dataset.auto === "1") {
          const v = (td.colSpan || 1) > 1 ? "" : titulos[c] || "";
          if (td.getAttribute("data-label") !== v) { td.setAttribute("data-label", v); td.dataset.auto = "1"; }
        }
        c += td.colSpan || 1;
      }
    }
  }
}

export function observarTablas() {
  if (typeof window === "undefined") return () => {};
  let pend = false;
  const correr = () => { pend = false; try { etiquetarTablas(); } catch {} };
  const mo = new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(correr); } });
  mo.observe(document.body, { childList: true, subtree: true });
  correr();
  return () => mo.disconnect();
}
