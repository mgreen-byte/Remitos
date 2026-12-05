// Seguimiento parada por parada del viaje (marcas "Llegué" / "Terminé" del chofer o del transporte).

// Ubicación del celular, si el chofer lo permite (no frena la marca si no hay).
export function ubicacion(timeout = 8000) {
  return new Promise((res) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return res(null);
    let listo = false;
    const fin = (v) => { if (!listo) { listo = true; res(v); } };
    setTimeout(() => fin(null), timeout + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => fin({ lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy || 0) }),
      () => fin(null),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 }
    );
  });
}

export function kmEntre(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const r = (x) => (x * Math.PI) / 180, R = 6371;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const horaCorta = (x) => new Date(x).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
export const fechaHora = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

// Resumen para la lista: "2/3 descargas · Descargó en X 13:40"
export function resumenSeguimiento(marcas = []) {
  if (!marcas.length) return null;
  const ult = [...marcas].sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
  const desc = new Set(marcas.filter((m) => m.tipo === "descarga" && m.evento === "fin").map((m) => m.parada)).size;
  const verbo = ult.evento === "llegada" ? (ult.tipo === "carga" ? "Esperando en" : "Llegó a") : ult.tipo === "carga" ? "Cargó en" : "Descargó en";
  return { desc, texto: `${verbo} ${String(ult.parada_nombre || "").split("|")[0].trim()} ${horaCorta(ult.at)}`, ult };
}
