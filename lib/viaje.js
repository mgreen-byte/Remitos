// Viaje compartido (etapa 2): recorrido mezclado de varios pedidos en el mismo camión.
// Cada pedido aporta sus paradas con la misma clave que usa en su propio recorrido (d:<planta>, p:<i>, x:<i>, i:<i>),
// así las marcas del chofer quedan en cada pedido como siempre. Las paradas del mismo tipo en el mismo lugar
// (p. ej. dos cargas en el mismo depósito) se juntan en una sola.
import { lineasConDestino } from "@/lib/pedidosPortal";
import { armarPedido, ordenarRecorrido, depsDeParada, nombreCorto } from "@/lib/pedidoUnidad";
import { puntosDe, nombrePunto } from "@/lib/pedidosInternos";
import { kmRecta } from "@/lib/rutas";

const lugarTxt = (...xs) => xs.filter(Boolean).join(", ");

// Paradas de un pedido (en su orden propio). m = un elemento de "miembros" (chofer_viaje / viaje_recorrido / seguimiento)
export function paradasMiembro(m, mi) {
  const numero = m.orden?.numero || m.interno?.numero || "";
  const pedido = m.pedido || {};
  const base = { mi, mid: m.mid, numero, pedido_id: pedido.id, entregado: !!pedido.entrega_at };
  if (m.tipo === "interno" && m.interno) {
    const pts = puntosDe(m.interno);
    const ndesc = pts.filter((p) => p.paso !== "CARGA").length;
    return pts.map((p, i) => ({
      ...base, clave: `i:${i}`, tipo: p.paso === "CARGA" ? "carga" : "descarga", ndesc,
      lugar: p.id ? (p.tipo === "planta" ? `pl:${p.id}` : `lu:${p.id}`) : `u:${m.mid}:${i}`,
      nombre: nombrePunto(p) || "Parada", domicilio: lugarTxt(p.domicilio, p.localidad, p.provincia), localidad: lugarTxt(p.localidad, p.provincia),
      gps: p.gps || "", contacto: [p.contacto, p.telefono].filter(Boolean).join(" · "), horario: p.horario || "",
      interno: { punto: p, pi: m.interno, esCargaPrincipal: i === 0 },
      necesita: p.paso === "CARGA" ? [] : ["i:0"],
    }));
  }
  const o = m.orden || {};
  const plantas = m.plantas || [];
  const lineas = lineasConDestino(o, m.lineas || [], plantas);
  const ped = armarPedido(lineas, []);
  const extras = Array.isArray(o.paradas_extra) ? o.paradas_extra : [];
  let claves = ordenarRecorrido(ped.depositos, ped.paradas, null);
  if (extras.length) {
    let ult = -1; claves.forEach((k, i) => { if (k[0] === "d") ult = i; });
    claves = [...claves.slice(0, ult + 1), ...extras.map((_, i) => `x:${i}`), ...claves.slice(ult + 1)];
  }
  const ndesc = claves.filter((k) => k[0] === "p" || (k[0] === "x" && extras[Number(k.slice(2))]?.accion === "descarga")).length;
  const pl = (id) => plantas.find((p) => p.id === id) || {};
  return claves.map((k) => {
    if (k[0] === "d") {
      const id = k.slice(2); const p = pl(id); const dep = ped.depositos.find((d) => d.planta_id === id) || {};
      const para = [...new Set(ped.paradas.flatMap((pa) => pa.clientes.filter((c) => c.items.some((it) => it.planta_id === id)).map((c) => c.cliente)))];
      return { ...base, clave: k, tipo: "carga", ndesc, lugar: `pl:${id}`, nombre: nombreCorto(p.nombre || dep.nombre) || "Depósito",
        domicilio: lugarTxt(p.domicilio, p.provincia), localidad: lugarTxt(p.localidad || String(p.nombre || "").split("|")[1]?.trim(), p.provincia), gps: p.gps || "",
        contacto: [p.contacto_nombre, p.contacto_telefono].filter(Boolean).join(" · "), horario: p.horario_atencion || "",
        carga: { unidades: dep.unidades, kg: dep.kg, para: o.modalidad === "traslado" ? [] : para }, necesita: [] };
    }
    if (k[0] === "x") {
      const ex = extras[Number(k.slice(2))] || {};
      return { ...base, clave: k, tipo: ex.accion === "descarga" ? "descarga" : "carga", ndesc,
        lugar: ex.planta_id ? `pl:${ex.planta_id}` : ex.lugar_id ? `lu:${ex.lugar_id}` : `u:${m.mid}:${k}`,
        nombre: nombreCorto(ex.nombre) || "Parada", domicilio: lugarTxt(ex.domicilio, ex.localidad, ex.provincia), localidad: lugarTxt(ex.localidad, ex.provincia), gps: ex.gps || "",
        contacto: [ex.contacto, ex.telefono].filter(Boolean).join(" · "), horario: ex.horario || "", extra: ex, necesita: [] };
    }
    const pa = ped.paradas[Number(k.slice(2))] || { clientes: [], contactos: [] };
    const traslado = o.modalidad === "traslado" && o.planta_destino_id;
    return { ...base, clave: k, tipo: "descarga", ndesc,
      lugar: traslado ? `pl:${o.planta_destino_id}` : pa.gps ? `g:${pa.gps}` : `u:${m.mid}:${k}`,
      nombre: traslado ? nombreCorto(pl(o.planta_destino_id).nombre) || "Destino" : pa.clientes.map((c) => c.cliente).join(", ") || lugarTxt(pa.localidad, pa.provincia) || "Destino",
      domicilio: lugarTxt(pa.domicilio, pa.localidad, pa.provincia), localidad: lugarTxt(pa.localidad, pa.provincia), gps: pa.gps || "",
      contacto: (pa.contactos || []).join(" / "), horario: "", descarga: pa, necesita: depsDeParada(pa).map((id) => `d:${id}`) };
  });
}

// Junta las paradas de todos los pedidos. Devuelve { grupos: [{ id, tipo, lugar, comps: [...] }], secuencias: [[comp]] }
export function armarViaje(miembros) {
  const secuencias = miembros.map((m, i) => paradasMiembro(m, i));
  const grupos = []; const porLugar = new Map();
  for (const seq of secuencias) for (const c of seq) {
    const k = `${c.tipo}|${c.lugar}`;
    let g = porLugar.get(k);
    if (!g || g.comps.some((x) => x.mi === c.mi)) {
      g = { id: c.lugar.startsWith("u:") ? `${c.mid}|${c.clave}` : k, tipo: c.tipo, lugar: c.lugar, comps: [] };
      if (grupos.some((x) => x.id === g.id)) g.id = `${c.mid}|${c.clave}`;
      grupos.push(g); porLugar.set(k, g);
    }
    g.comps.push(c);
    c.grupo = g.id;
  }
  return { grupos, secuencias };
}

// Orden automático: cada pedido respeta su propio orden; entre pedidos, la parada más cercana a la anterior.
// coords: { [grupo.id]: {lat,lng} }
export function ordenAuto(viaje, coords = {}) {
  const { grupos, secuencias } = viaje;
  const hecho = new Set(); const out = [];
  const comp = (c) => `${c.mi}|${c.clave}`;
  const siguiente = (mi) => secuencias[mi].find((c) => !hecho.has(comp(c)));
  while (out.length < grupos.length) {
    const libres = grupos.filter((g) => !out.includes(g.id));
    const prox = new Set(secuencias.map((_, mi) => siguiente(mi)).filter(Boolean).map(comp));
    let cand = libres.filter((g) => g.comps.every((c) => prox.has(comp(c))));
    if (!cand.length) cand = libres.filter((g) => g.comps.some((c) => prox.has(comp(c))));
    if (!cand.length) cand = libres;
    if (!out.length && cand.some((g) => g.tipo === "carga")) cand = cand.filter((g) => g.tipo === "carga");
    const ult = out.length ? coords[out[out.length - 1]] : null;
    let elegido = cand[0];
    if (ult) {
      let mejor = Infinity;
      for (const g of cand) { const c = coords[g.id]; const d = c ? kmRecta(ult, c) : Infinity; if (d < mejor) { mejor = d; elegido = g; } }
    }
    out.push(elegido.id);
    elegido.comps.forEach((c) => hecho.add(comp(c)));
  }
  return out;
}

// Orden guardado (si sirve) completado con el automático
export function ordenFinal(viaje, guardado, coords) {
  const ids = new Set(viaje.grupos.map((g) => g.id));
  const g = Array.isArray(guardado) ? guardado.filter((x) => ids.has(x)) : [];
  if (!g.length) return { orden: ordenAuto(viaje, coords), manual: false };
  const resto = ordenAuto(viaje, coords).filter((x) => !g.includes(x));
  return { orden: [...g, ...resto], manual: true };
}

// ¿Alguna descarga queda antes de su carga? { [grupo.id]: ["OC-1: cargar en X", …] }
export function faltasViaje(viaje, orden) {
  const pos = Object.fromEntries(orden.map((id, i) => [id, i]));
  const out = {};
  for (const g of viaje.grupos) for (const c of g.comps) {
    if (c.tipo !== "descarga") continue;
    for (const nec of c.necesita || []) {
      const cc = viaje.secuencias[c.mi].find((x) => x.clave === nec);
      if (cc && pos[cc.grupo] > pos[g.id]) (out[g.id] ||= []).push(`${c.numero}: antes hay que cargar en ${cc.nombre}`);
    }
  }
  return out;
}

// Marcas y fotos de una parada del viaje (de todos los pedidos que la comparten), con la clave del grupo
export function segDeGrupo(g, miembros) {
  const marcas = []; const fotos = [];
  for (const c of g.comps) {
    const m = miembros[c.mi];
    for (const x of m.marcas || []) if (x.parada === c.clave && !marcas.some((y) => y.evento === x.evento)) marcas.push({ ...x, parada: g.id });
    for (const f of m.conformes || []) if (f.parada === c.clave) fotos.push({ ...f, parada: g.id });
  }
  return { marcas, fotos };
}

// Un color por pedido del viaje compartido, para que el chofer vea de un vistazo qué es de cada orden
export const COLORES_VIAJE = [
  { cuadro: "🟦", cls: "bg-sky-600 text-white" },
  { cuadro: "🟧", cls: "bg-orange-500 text-white" },
  { cuadro: "🟩", cls: "bg-emerald-600 text-white" },
  { cuadro: "🟪", cls: "bg-violet-600 text-white" },
  { cuadro: "🟥", cls: "bg-rose-600 text-white" },
  { cuadro: "🟨", cls: "bg-amber-400 text-stone-900" },
];
export const colorViaje = (mi) => COLORES_VIAJE[(Number(mi) || 0) % COLORES_VIAJE.length];

// Resumen de cada pedido del viaje: número, a quién va, unidades y kg (sumando lo que se carga)
export function resumenMiembros(miembros) {
  return (miembros || []).map((m, i) => {
    const ps = paradasMiembro(m, i);
    const u = ps.reduce((a, c) => a + Number(c.carga?.unidades || 0), 0);
    const kg = ps.reduce((a, c) => a + Number(c.carga?.kg || 0), 0);
    const destinos = [...new Set(ps.filter((c) => c.tipo === "descarga").map((c) => c.nombre).filter(Boolean))];
    const cargas = [...new Set(ps.filter((c) => c.tipo === "carga").map((c) => c.nombre).filter(Boolean))];
    return { mi: i, numero: m.orden?.numero || m.interno?.numero || "", entregado: !!m.pedido?.entrega_at, unidades: u, kg, destinos, cargas };
  });
}
