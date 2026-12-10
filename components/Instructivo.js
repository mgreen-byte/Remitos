"use client";
// Muestra un instructivo de lib/instructivos.js (markdown simple → HTML), con índice de secciones.
import { Fragment } from "react";

const inline = (t, k = "") => {
  // **negrita** y [texto](link)
  const partes = [];
  const re = /\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g;
  let m, i = 0, n = 0;
  while ((m = re.exec(t))) {
    if (m.index > i) partes.push(t.slice(i, m.index));
    if (m[1]) partes.push(<b key={`${k}b${n++}`}>{m[1]}</b>);
    else partes.push(<a key={`${k}a${n++}`} href={m[3]} target="_blank" rel="noreferrer" className="text-sky-700 underline">{m[2]}</a>);
    i = re.lastIndex;
  }
  if (i < t.length) partes.push(t.slice(i));
  return partes;
};
const slug = (t) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function bloques(md) {
  const ls = md.split("\n");
  const out = [];
  let i = 0;
  while (i < ls.length) {
    const l = ls[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith("## ")) { out.push({ t: "h2", x: l.slice(3).trim() }); i++; continue; }
    if (l.startsWith("### ")) { out.push({ t: "h3", x: l.slice(4).trim() }); i++; continue; }
    if (l.startsWith("![")) {
      const imgs = [];
      while (i < ls.length && ls[i].startsWith("![")) { const m = ls[i].match(/^!\[(.*?)\]\((.+?)\)/); if (m) { const ancho = m[1].endsWith("|ancho"); imgs.push({ alt: m[1].replace(/\|ancho$/, ""), src: m[2], ancho }); } i++; }
      out.push({ t: "img", imgs }); continue;
    }
    if (l.startsWith("> ")) { out.push({ t: "nota", x: l.slice(2) }); i++; continue; }
    if (l.startsWith("|")) {
      const filas = [];
      while (i < ls.length && ls[i].startsWith("|")) { filas.push(ls[i].split("|").slice(1, -1).map((c) => c.trim())); i++; }
      out.push({ t: "tabla", filas }); continue;
    }
    if (/^(- |\d+\. )/.test(l)) {
      const ord = /^\d+\. /.test(l);
      const items = [];
      while (i < ls.length && (ord ? /^\d+\. /.test(ls[i]) : ls[i].startsWith("- "))) { items.push(ls[i].replace(/^(- |\d+\. )/, "")); i++; }
      out.push({ t: ord ? "ol" : "ul", items }); continue;
    }
    const p = [];
    while (i < ls.length && ls[i].trim() && !/^(## |### |!\[|> |\||- |\d+\. )/.test(ls[i])) { p.push(ls[i]); i++; }
    out.push({ t: "p", x: p.join(" ") });
  }
  return out;
}

export default function Instructivo({ ins }) {
  const bs = bloques(ins.md);
  const indice = bs.filter((b) => b.t === "h2").map((b) => b.x);
  return (
    <article className="space-y-4 text-[14.5px] leading-relaxed text-stone-800">
      <header className="space-y-2">
        <h1 className="text-[22px] font-semibold text-stone-900 leading-tight">{ins.titulo}</h1>
        <p className="text-stone-600">{ins.intro}</p>
      </header>
      {indice.length > 2 && (
        <nav className="rounded-lg border border-stone-200 bg-white p-3">
          <div className="text-[12px] uppercase tracking-wide text-stone-500 mb-1.5">Contenido</div>
          <ol className="grid sm:grid-cols-2 gap-x-4 gap-y-1 list-decimal list-inside text-[13.5px]">
            {indice.map((t) => <li key={t}><a href={`#${slug(t)}`} className="text-emerald-800 hover:underline">{t}</a></li>)}
          </ol>
        </nav>
      )}
      {bs.map((b, k) => (
        <Fragment key={k}>
          {b.t === "h2" && <h2 id={slug(b.x)} className="scroll-mt-20 pt-3 text-[18px] font-semibold text-emerald-900 border-t border-stone-200">{b.x}</h2>}
          {b.t === "h3" && <h3 className="text-[15.5px] font-semibold text-stone-900">{b.x}</h3>}
          {b.t === "p" && <p>{inline(b.x, `p${k}`)}</p>}
          {b.t === "nota" && <p className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-[13.5px]">{inline(b.x, `n${k}`)}</p>}
          {b.t === "ul" && <ul className="list-disc pl-5 space-y-1">{b.items.map((x, j) => <li key={j}>{inline(x, `u${k}${j}`)}</li>)}</ul>}
          {b.t === "ol" && <ol className="list-decimal pl-5 space-y-1">{b.items.map((x, j) => <li key={j}>{inline(x, `o${k}${j}`)}</li>)}</ol>}
          {b.t === "tabla" && (
            <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
              <table className="w-full text-[13.5px]">
                <thead className="bg-stone-100 text-stone-700"><tr>{b.filas[0].map((c, j) => <th key={j} className="px-3 py-2 text-left font-medium">{inline(c)}</th>)}</tr></thead>
                <tbody>{b.filas.slice(1).map((f, j) => <tr key={j} className="border-t border-stone-100">{f.map((c, x) => <td key={x} className="px-3 py-2 align-top">{inline(c, `t${k}${j}${x}`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
          {b.t === "img" && (
            <div className="flex flex-wrap gap-3">
              {b.imgs.map((im) => (
                <figure key={im.src} className={im.ancho ? "w-full" : "max-w-[260px]"}>
                  <a href={im.src} target="_blank" rel="noreferrer"><img src={im.src} alt={im.alt} loading="lazy" className="w-full rounded-lg border border-stone-200 shadow-sm" /></a>
                  <figcaption className="text-[12px] text-stone-500 mt-1">{im.alt}</figcaption>
                </figure>
              ))}
            </div>
          )}
        </Fragment>
      ))}
      <p className="pt-4 text-[12px] text-stone-400">Las capturas son de ejemplo: los datos de tu pantalla van a ser otros.</p>
    </article>
  );
}
