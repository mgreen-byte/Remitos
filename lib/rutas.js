// Coordenadas a partir de links de Google Maps y kilómetros por ruta (Valhalla/OSRM, gratuitos, sin clave).

const ok = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

// Lee "lat,lng" de un texto: coordenadas sueltas o links largos de Maps (@lat,lng · !3dlat!4dlng · q=lat,lng · ll= · query= · /place/lat,lng).
export function coordsDeTexto(t) {
  const s = decodeURIComponent(String(t || "")).replace(/\+/g, " ");
  const pats = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|query|ll|destination|daddr|center)=\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /\/(?:place|search|dir)\/[^/]*?(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/,
    /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/,
  ];
  for (const p of pats) {
    const m = s.match(p);
    if (m) {
      const lat = Number(String(m[1]).replace(",", ".")), lng = Number(String(m[2]).replace(",", "."));
      if (ok(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

// Coordenadas de un link (los cortos, maps.app.goo.gl, se abren en el servidor).
const cache = new Map();
export async function coordsDe(link) {
  if (!link) return null;
  const directo = coordsDeTexto(link);
  if (directo) return directo;
  if (cache.has(link)) return cache.get(link);
  let res = null;
  try {
    const r = await fetch(`/api/coords?u=${encodeURIComponent(link)}`);
    if (r.ok) { const j = await r.json(); if (j && ok(j.lat, j.lng)) res = { lat: j.lat, lng: j.lng }; }
  } catch { /* sin conexión: queda sin ubicación */ }
  cache.set(link, res);
  return res;
}

// Distancia en línea recta (km)
export function kmRecta(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Km por ruta de cada tramo entre puntos consecutivos.
// 1) Valhalla (OpenStreetMap, gratuito, sin clave) evitando caminos de tierra: prioriza ruta/asfalto aunque sean más km;
//    la tierra solo se usa al principio o al final de un tramo (campo, lote) o si no hay otra forma de llegar (tierra: true).
// 2) Si Valhalla no responde: OSRM (camino más rápido, puede ir por tierra). 3) Si nada responde: línea recta × 1,3 (estimado).
const VALHALLA = "https://valhalla1.openstreetmap.de/route";
const kmCache = new Map();
async function conTiempo(url, opts, ms = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function valhalla(puntos, sinTierra) {
  const body = {
    locations: puntos.map((p) => ({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lng.toFixed(6)), type: "break" })),
    costing: "auto",
    costing_options: { auto: { exclude_unpaved: sinTierra, use_highways: 1 } },
    units: "kilometers",
    directions_type: "none",
  };
  const r = await conTiempo(VALHALLA, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) return null;
  const j = await r.json();
  const legs = j?.trip?.legs;
  return Array.isArray(legs) && legs.length === puntos.length - 1 ? legs.map((l) => Number(l.summary?.length) || 0) : null;
}
async function osrm(puntos) {
  const coords = puntos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
  const r = await conTiempo(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`);
  const j = await r.json();
  return j.code === "Ok" && j.routes?.[0]?.legs?.length === puntos.length - 1 ? j.routes[0].legs.map((l) => l.distance / 1000) : null;
}
export async function kmTramos(puntos) {
  if (puntos.length < 2) return { tramos: [], estimado: false };
  const clave = puntos.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(";");
  if (kmCache.has(clave)) return kmCache.get(clave);
  let res = null;
  try {
    // Todo el recorrido de una vez, sin tierra.
    const todo = await valhalla(puntos, true).catch(() => null);
    if (todo) res = { tramos: todo, estimado: false, fuente: "valhalla" };
    else {
      // Tramo por tramo: cada uno puede empezar/terminar en tierra; si un tramo no tiene salida por ruta, se acepta tierra.
      const tramos = [];
      let tierra = false;
      for (let i = 1; i < puntos.length; i++) {
        const par = [puntos[i - 1], puntos[i]];
        let km = (await valhalla(par, true).catch(() => null))?.[0];
        if (km == null) { km = (await valhalla(par, false).catch(() => null))?.[0]; if (km != null) tierra = true; }
        if (km == null) { tramos.length = 0; break; }
        tramos.push(km);
      }
      if (tramos.length === puntos.length - 1) res = { tramos, estimado: false, tierra, fuente: "valhalla" };
    }
  } catch { /* sigue con OSRM */ }
  if (!res) {
    try { const t = await osrm(puntos); if (t) res = { tramos: t, estimado: false, fuente: "osrm" }; } catch { /* cae al estimado */ }
  }
  if (!res) {
    const tramos = [];
    for (let i = 1; i < puntos.length; i++) tramos.push(kmRecta(puntos[i - 1], puntos[i]) * 1.3);
    return { tramos, estimado: true };
  }
  kmCache.set(clave, res);
  return res;
}

// Ubicación guardada (link o coordenadas sueltas) → link que abre Google Maps
export function urlMaps(g) {
  const t = String(g || "").trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://www.google.com/maps?q=${encodeURIComponent(t.replace(/;/g, ","))}`;
}

// Link de Google Maps con todo el recorrido (para mandar al transporte).
export function linkRecorrido(puntos) {
  if (!puntos.length) return "";
  return `https://www.google.com/maps/dir/${puntos.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join("/")}`;
}
