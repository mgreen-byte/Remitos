"use client";
// Ayuda → Instructivo: cada usuario ve el de su rol; el Admin elige cuál ver.
import Link from "next/link";
import { useEffect, useState } from "react";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import Instructivo from "@/components/Instructivo";
import { INSTRUCTIVOS, INSTRUCTIVO_DE_ROL, ROLES_INSTRUCTIVO, marcarAyudaVista } from "@/lib/instructivos";

export default function AyudaPage() {
  return <AuthGuard roles={["admin", "logistica", "consulta", "operador", "solicitante", "transportista"]}>{(profile) => <Ayuda profile={profile} />}</AuthGuard>;
}

function Ayuda({ profile }) {
  const esAdmin = profile.rol === "admin";
  const [rol, setRol] = useState(esAdmin ? "transportista" : profile.rol);
  useEffect(() => { marcarAyudaVista(profile.id); }, [profile.id]);
  const clave = esAdmin ? rol : INSTRUCTIVO_DE_ROL[profile.rol];
  const ins = clave ? INSTRUCTIVOS[clave] : null;
  return (
    <NavBar profile={profile}>
      <div className="max-w-3xl mx-auto px-3 md:px-6 py-4 md:py-6 space-y-4">
        {esAdmin && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-violet-200 bg-violet-50/50 p-2.5 text-[13px]">
            <span className="text-violet-900 font-medium mr-1">Ver el instructivo de:</span>
            {ROLES_INSTRUCTIVO.map(([k, t]) => <button key={k} onClick={() => setRol(k)} className={`px-2.5 py-1 rounded-full border ${rol === k ? "bg-violet-700 text-white border-violet-700" : "bg-white border-stone-300 text-stone-700"}`}>{t}{INSTRUCTIVOS[k] ? "" : " · pendiente"}</button>)}
          </div>
        )}
        {ins ? <Instructivo ins={ins} /> : (
          <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-2 text-[14px]">
            <h1 className="text-[20px] font-semibold">Instructivo</h1>
            <p className="text-stone-600">El instructivo para este rol está en preparación. Mientras tanto, si tenés una duda o algo para mejorar, dejalo en <Link href="/sugerencias" className="text-emerald-800 underline">Sugerencias</Link>.</p>
          </div>
        )}
      </div>
    </NavBar>
  );
}
