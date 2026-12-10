"use client";
// Instructivo del chofer (público, sin usuario): se abre desde el link del chofer con "¿Cómo se usa?".
import Instructivo from "@/components/Instructivo";
import { INSTRUCTIVOS } from "@/lib/instructivos";

export default function AyudaChofer() {
  return (
    <div className="min-h-screen bg-stone-100">
      <header className="bg-[#0d1a14] border-b-4 border-emerald-600 px-4 py-3 flex items-center justify-between">
        <img src="/logo-blanco.png" alt="Stine" className="h-8 w-auto" />
        <button type="button" onClick={() => (window.history.length > 1 ? window.history.back() : window.close())} className="text-emerald-200 text-[13px] underline">← Volver al viaje</button>
      </header>
      <main className="max-w-xl mx-auto px-4 py-5"><Instructivo ins={INSTRUCTIVOS.chofer} /></main>
    </div>
  );
}
