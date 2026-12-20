"use client";
// Inicio del módulo Insumos agronómicos.
// Administración / Logística: cómo va la carga de los maestros. Usuarios del módulo: su rol y su área.
import { useEffect, useState } from "react";
import Link from "next/link";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { accedeInsumos } from "@/lib/menu";

export default function InsumosInicioPage() {
  return <AuthGuard roles={["admin", "logistica", "insumos"]}>{(profile) => <Inicio profile={profile} />}</AuthGuard>;
}

const PASOS = [
  ["ins_areas", "Áreas", "areas", "Producción soja, Testing, Agronomía, Agronomía localidades…"],
  ["ins_depositos", "Depósitos", "depositos", "El de agroquímicos (central) y uno por área"],
  ["ins_categorias", "Categorías de insumo", "categorias", "Herbicidas, insecticidas… cada una con su cuenta contable"],
  ["ins_insumos", "Insumos", "insumos", "Se importan desde el Excel de Stock actual"],
  ["ins_proveedores", "Proveedores", "proveedores", ""],
  ["ins_campanias", "Campañas", "campanias", "Formato 26/27"],
  ["ins_cultivos", "Cultivos", "cultivos", ""],
  ["ins_estadios", "Estadios de cultivo", "estadios", "Por área y cultivo"],
  ["ins_campos", "Campos con lotes y localidades", "campos", "Por campaña: cultivo, superficie, subsidiaria; reparto en los campos, imputación por cultivo en las localidades"],
];
const ROL_INS = { operario: "Operario", encargado: "Encargado", supervisor: "Supervisor" };

function Inicio({ profile }) {
  const gestor = profile.rol === "admin";
  const logistica = profile.rol === "logistica";
  const [cuentas, setCuentas] = useState({});
  const [area, setArea] = useState(null);

  useEffect(() => {
    if (gestor) {
      PASOS.forEach(([t]) => supabase.from(t).select("id", { count: "exact", head: true }).then(({ count, error }) => setCuentas((c) => ({ ...c, [t]: error ? "error" : count || 0 }))));
    } else if (profile.ins_area_id) {
      supabase.from("ins_areas").select("nombre").eq("id", profile.ins_area_id).maybeSingle().then(({ data }) => setArea(data?.nombre || ""));
    }
  }, [gestor, profile.ins_area_id]);

  const faltaMigracion = Object.values(cuentas).includes("error");

  return (
    <NavBar profile={profile}>
      <div className="max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-5">
        <header>
          <h1 className="text-[22px] font-semibold text-stone-900">Insumos agronómicos</h1>
          <p className="text-[14px] text-stone-600 mt-1">Compras, stock, traslados y consumos de insumos por lote, con su imputación contable.</p>
        </header>

        {!accedeInsumos(profile) ? (
          <section className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-[14px] text-amber-900">Tu usuario no tiene acceso al módulo Insumos agronómicos. Si lo necesitás, pedíselo a un Administrador.</section>
        ) : logistica ? (
          <section className="bg-white rounded-lg border border-stone-200 p-4 sm:p-5 text-[14px] text-stone-700 space-y-2">
            <p>Entrás al módulo como <b>Logística</b>: ves todas las áreas. Los maestros los maneja Administración.</p>
            <p className="text-stone-600">El módulo está en preparación: las pantallas de stock, traslados y consumos se habilitan en las próximas etapas.</p>
          </section>
        ) : gestor ? (
          <>
            {faltaMigracion && <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-[14px] text-red-800">Falta correr <b>migration_139.sql</b> en Supabase.</div>}
            <section className="bg-white rounded-lg border border-stone-200 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <h2 className="text-[16px] font-semibold text-stone-900">Etapa 1 · Maestros</h2>
                <Link href="/insumos/maestros" className="ml-auto px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13.5px] font-medium">Ir a Maestros</Link>
              </div>
              <p className="text-[13.5px] text-stone-600 mb-3">Conviene cargarlos en este orden: cada uno usa los anteriores.</p>
              <ol className="divide-y divide-stone-100">
                {PASOS.map(([t, nombre, tab, ayuda], i) => {
                  const n = cuentas[t];
                  const listo = typeof n === "number" && n > 0;
                  return (
                    <li key={t} className="flex items-center gap-3 py-2 text-[14px]">
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-semibold ${listo ? "bg-emerald-600 text-white" : "bg-stone-200 text-stone-600"}`}>{listo ? "✓" : i + 1}</span>
                      <Link href={`/insumos/maestros?tab=${tab}`} className="font-medium text-stone-900 hover:underline">{nombre}</Link>
                      {ayuda && <span className="text-stone-500 text-[13px] hidden sm:inline">{ayuda}</span>}
                      <span className="ml-auto text-stone-500 text-[13px]">{n === undefined || n === "error" ? "" : `${n} cargado${n === 1 ? "" : "s"}`}</span>
                    </li>
                  );
                })}
              </ol>
            </section>
            <section className="rounded-lg border border-stone-200 bg-stone-50 p-4 text-[13.5px] text-stone-600">
              <b className="text-stone-800">Usuarios del módulo:</b> en Administración → Usuarios, poné el rol <b>Insumos agronómicos</b>, elegí su <b>área</b> y su <b>rol en el módulo</b> (operario, encargado o supervisor). Solo ven este módulo. A los de <b>Logística</b> que tengan que entrar, tildales <b>Accede a Insumos</b> (no ven los maestros).
              <div className="mt-2"><b className="text-stone-800">Próximo:</b> importación de órdenes de compra (cuando esté el modelo de Excel), recepción en el depósito de agroquímicos y stock por depósito.</div>
            </section>
          </>
        ) : (
          <section className="bg-white rounded-lg border border-stone-200 p-4 sm:p-5 text-[14px] text-stone-700 space-y-2">
            {!profile.ins_rol || !profile.ins_area_id ? (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">A tu usuario le falta {!profile.ins_rol && !profile.ins_area_id ? "el rol y el área" : !profile.ins_rol ? "el rol" : "el área"} en el módulo. Pedíselo a Logística.</div>
            ) : (
              <p>Tu usuario es <b>{ROL_INS[profile.ins_rol]}</b>{area ? <> del área <b>{area}</b></> : ""}.</p>
            )}
            <p className="text-stone-600">El módulo está en preparación: pronto vas a poder recibir traslados y cargar los consumos de tu área desde acá.</p>
          </section>
        )}
      </div>
    </NavBar>
  );
}
