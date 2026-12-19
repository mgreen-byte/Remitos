"use client";

import { useEffect, useRef, useState } from "react";
import { generarRemitoAutoPdf } from "@/lib/remitoAutoPdf";

// Vista previa del remito AUTOIMPRESO: el mismo PDF que se descarga al registrar (copia Original), con el número
// que le va a tocar y la marca "VISTA PREVIA". Se rearma solo cuando cambian los datos.
export default function VistaPreviaAuto({ d, o, visible }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const ultimo = useRef("");
  const clave = JSON.stringify([d, o]);
  useEffect(() => {
    if (!visible) return;
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const blob = await generarRemitoAutoPdf(d, { ...o, copias: ["ORIGINAL"], marca: "VISTA PREVIA" });
        if (!vivo) return;
        const u = URL.createObjectURL(blob);
        if (ultimo.current) URL.revokeObjectURL(ultimo.current);
        ultimo.current = u;
        setUrl(u);
        setError("");
      } catch (e) {
        if (vivo) setError(e.message || String(e));
      }
    }, 350);
    return () => { vivo = false; clearTimeout(t); };
  }, [clave, visible]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (ultimo.current) URL.revokeObjectURL(ultimo.current); }, []);
  if (error) return <div className="text-sm rounded p-3 border bg-red-50 border-red-200 text-red-700 w-full">No se pudo armar la vista previa: {error}</div>;
  if (!url) return <div className="text-sm text-stone-500 py-10">Armando la vista previa…</div>;
  return <iframe title="Vista previa del remito" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className="w-full max-w-[860px] bg-white rounded shadow" style={{ height: "1160px" }} />;
}
