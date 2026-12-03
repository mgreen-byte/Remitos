"use client";
// Botón "Compartir datos del camión" (Logística/Admin): texto para WhatsApp (copiar o abrir) y PDF.
import { useState } from "react";
import { textoCamion, urlWhatsApp, descargarCamionPdf, compartirCamionPdf } from "@/lib/datosCamion";

const b = "text-[12.5px] px-2.5 py-1.5 rounded-md border";

export default function CompartirCamion({ datos, empresa = "stine" }) {
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState("");
  const texto = textoCamion(datos);
  const movil = typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent || "");
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto); setAviso("Copiado: pegalo en WhatsApp."); }
    catch { setAviso("No se pudo copiar: seleccioná el texto y copialo."); }
    setTimeout(() => setAviso(""), 3000);
  };
  if (!abierto) return <button type="button" onClick={() => setAbierto(true)} className={`${b} bg-white border-emerald-600 text-emerald-800`}>📤 Compartir datos del camión</button>;
  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-2 max-w-md">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-emerald-900">Datos del camión para compartir</span>
        <button type="button" onClick={() => setAbierto(false)} className="text-stone-400 text-[16px] leading-none px-1" aria-label="Cerrar">×</button>
      </div>
      <pre className="whitespace-pre-wrap break-words text-[12.5px] font-sans bg-white border border-stone-200 rounded p-2 select-all">{texto.replace(/\*/g, "")}</pre>
      <div className="flex flex-wrap gap-1.5">
        <a href={urlWhatsApp(texto)} target="_blank" rel="noreferrer" className={`${b} bg-[#25D366] border-[#25D366] text-white font-medium`}>WhatsApp</a>
        <button type="button" onClick={copiar} className={`${b} bg-white border-stone-300 text-stone-700`}>Copiar texto</button>
        <button type="button" onClick={() => (movil ? compartirCamionPdf(datos, empresa) : descargarCamionPdf(datos, empresa))} className={`${b} bg-white border-stone-300 text-stone-700`}>{movil ? "Compartir PDF" : "Descargar PDF"}</button>
      </div>
      {aviso && <div className="text-[12px] text-emerald-800">{aviso}</div>}
    </div>
  );
}
