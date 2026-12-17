// Manifest de la app (PWA): permite instalar Despacho y Stock en Android como app de verdad
// (Chrome → "Instalar app"), en vez de un acceso directo. Next lo sirve en /manifest.webmanifest
// y agrega solo el <link rel="manifest"> en todas las páginas.
// scope "/" = cualquier link a remitos-mu.vercel.app (ej. /ordenes?oc=…, /ordenes?pi=…) se abre en la app instalada.
export default function manifest() {
  return {
    id: "/",
    name: "Despacho y Stock",
    short_name: "Despacho y Stock",
    description: "Remitos, stock, traslados y pedidos de unidad · Stine Seed Argentina",
    lang: "es-AR",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#F8F7F4", // gris cálido de fondo de la plataforma
    theme_color: "#009D57", // verde Stine (PANTONE 355 C)
    categories: ["business", "productivity"],
    // Si la app ya está abierta, el link se abre en esa misma ventana
    launch_handler: { client_mode: ["navigate-existing", "auto"] },
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
