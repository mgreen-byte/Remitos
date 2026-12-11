"use client";
// Marcas de una parada del recorrido: "Llegué" y "Terminé" (cargué / descargué), con hora y distancia al lugar.
// seg = { marcas, fotos, puedeMarcar, onMarcar(paso, evento), onFoto(paso), ndescargas }
import { useState } from "react";
import { horaCorta, fechaHora, kmEntre } from "@/lib/seguimiento";
import { fmtNum } from "@/lib/util";

export default function MarcaParada({ paso, seg }) {
  const [enviando, setEnviando] = useState("");
  const ms = (seg.marcas || []).filter((m) => m.parada === paso.clave);
  const lleg = ms.find((m) => m.evento === "llegada"), fin = ms.find((m) => m.evento === "fin");
  const fotosL = (seg.fotos || []).filter((f) => f.parada === paso.clave);
  const fotos = fotosL.length, fotosPend = fotosL.filter((f) => f.pendiente).length;
  const hayPend = ms.some((m) => m.pendiente);
  // ⏳ guardada en el celular sin señal · "enviado más tarde": llegó después, con la hora real del toque
  const extra = (m) => (m?.pendiente ? <span className="font-normal text-amber-700"> ⏳ por enviar</span> : m?.diferido ? <span className="font-normal text-stone-500"> (enviado más tarde, sin señal)</span> : null);
  const carga = paso.tipo === "carga";
  const dist = (m) => {
    const d = kmEntre(m && m.lat != null ? { lat: m.lat, lng: m.lng } : null, paso.coords);
    if (d == null) return null;
    return d < 1 ? <span className="text-emerald-700"> · 📍 en el lugar</span> : <span className={d > 5 ? "text-amber-700" : "text-stone-500"}> · 📍 a {fmtNum(Math.round(d * 10) / 10)} km</span>;
  };
  const marcar = async (ev) => { setEnviando(ev); await seg.onMarcar(paso, ev); setEnviando(""); };
  const bt = "px-3 py-2 rounded-md text-[14px] font-medium disabled:opacity-60";
  return (
    <div className={`mt-2 rounded-md border px-2.5 py-2 text-[12.5px] space-y-1.5 ${fin ? "border-emerald-300 bg-emerald-50" : lleg ? "border-amber-300 bg-amber-50" : "border-stone-200 bg-white"}`}>
      {(lleg || fin) ? (
        <div className="space-y-0.5">
          {lleg && <div>✓ {carga ? "Llegó · esperando para cargar" : "Llegó"} <b>{horaCorta(lleg.at)}</b>{extra(lleg)}{!seg.puedeMarcar && lleg.por_nombre ? <span className="text-stone-500"> · {lleg.por_nombre}</span> : null}{!seg.puedeMarcar && dist(lleg)}</div>}
          {fin && <div className="text-emerald-800 font-medium">✓ {carga ? "Cargó" : "Descargó"} <b>{horaCorta(fin.at)}</b>{extra(fin)}{lleg && <span className="font-normal text-stone-500"> · {Math.max(0, Math.round((new Date(fin.at) - new Date(lleg.at)) / 60000))} min en el lugar</span>}{!seg.puedeMarcar && fin.por_nombre ? <span className="font-normal text-stone-500"> · {fin.por_nombre}</span> : null}{!seg.puedeMarcar && dist(fin)}</div>}
        </div>
      ) : <div className="text-stone-500">{seg.puedeMarcar ? (carga ? "Cuando llegues, marcá que estás esperando para cargar." : "Cuando llegues, marcalo.") : "Pendiente"}</div>}
      {!carga && (fotos > 0 || ((seg.puedeMarcar || seg.soloFotos) && fin)) && <div className={fotos ? "text-emerald-800" : "text-amber-700"}>{fotos ? `📎 ${fotos === 1 ? "1 foto del remito" : `${fotos} fotos del remito`}${fotosPend ? ` (⏳ ${fotosPend} por subir)` : ""}` : "Falta la foto del remito firmado"}</div>}
      {!seg.puedeMarcar && seg.soloFotos && !carga && fin && seg.onFoto && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => seg.onFoto(paso)} className={`${bt} ${fotos ? "border border-stone-300 bg-white text-stone-700" : "bg-emerald-700 text-white"}`}>📷 {fotos ? "Otra foto" : "Foto del remito"}</button>
        </div>
      )}
      {seg.puedeMarcar && (
        <div className="flex flex-wrap gap-1.5">
          {!lleg && !fin && <button type="button" disabled={!!enviando} onClick={() => marcar("llegada")} className={`${bt} border border-amber-500 bg-white text-amber-800`}>{enviando === "llegada" ? "Marcando…" : carga ? "Llegué · espero para cargar" : "Llegué"}</button>}
          {!fin && <button type="button" disabled={!!enviando} onClick={() => marcar("fin")} className={`${bt} ${carga ? "bg-sky-700" : "bg-emerald-700"} text-white`}>{enviando === "fin" ? "Marcando…" : carga ? "Ya cargué" : "Descargué"}</button>}
          {!carga && fin && seg.onFoto && <button type="button" onClick={() => seg.onFoto(paso)} className={`${bt} ${fotos ? "border border-stone-300 bg-white text-stone-700" : "bg-emerald-700 text-white"}`}>📷 {fotos ? "Otra foto" : "Foto del remito"}</button>}
          {(lleg || fin) && !hayPend && <button type="button" disabled={!!enviando} onClick={() => marcar("deshacer")} className="px-1 text-[12px] text-stone-500 underline">Deshacer</button>}
        </div>
      )}
      {!seg.puedeMarcar && (lleg || fin) && (lleg || fin).at && null}
    </div>
  );
}
