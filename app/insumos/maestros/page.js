"use client";
// Insumos agronómicos › Maestros (solo Administración y Logística).
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import CrudTable from "@/components/CrudTable";
import InsLotes from "@/components/InsLotes";
import { supabase } from "@/lib/supabaseClient";

const TABS = [
  ["areas", "Áreas"],
  ["depositos", "Depósitos"],
  ["categorias", "Categorías"],
  ["insumos", "Insumos"],
  ["proveedores", "Proveedores"],
  ["campanias", "Campañas"],
  ["cultivos", "Cultivos"],
  ["estadios", "Estadios de cultivo"],
  ["lotes", "Lotes"],
  ["campos", "Nombres de lotes"],
];

export default function InsumosMaestrosPage() {
  return <AuthGuard roles={["admin", "logistica"]}>{(profile) => <Suspense fallback={null}><Maestros profile={profile} /></Suspense>}</AuthGuard>;
}

function Maestros({ profile }) {
  const params = useSearchParams();
  const router = useRouter();
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "areas";
  const irA = (id) => router.replace(`/insumos/maestros?tab=${id}`, { scroll: false });
  const [op, setOp] = useState({ areas: [], cuentas: [], categorias: [], cultivos: [] });

  useEffect(() => {
    Promise.all([
      supabase.from("ins_areas").select("id, nombre").order("nombre"),
      supabase.from("listas_contables").select("id, nombre").eq("lista", "cuenta").order("nombre"),
      supabase.from("ins_categorias").select("id, nombre").order("nombre"),
      supabase.from("ins_cultivos").select("id, nombre").order("nombre"),
    ]).then(([a, c, ca, cu]) => setOp({ areas: a.data || [], cuentas: c.data || [], categorias: ca.data || [], cultivos: cu.data || [] }));
  }, [tab]);
  const opts = (l) => l.map((x) => ({ value: x.id, label: x.nombre }));

  return (
    <NavBar profile={profile}>
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <h1 className="text-[22px] font-semibold text-stone-900">Maestros · Insumos agronómicos</h1>
        <div className="flex flex-wrap gap-1.5">
          {TABS.map(([id, t]) => (
            <button key={id} onClick={() => irA(id)} className={`px-3 py-1.5 rounded-md text-[13.5px] font-medium border ${tab === id ? "bg-emerald-700 text-white border-emerald-700" : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"}`}>{t}</button>
          ))}
        </div>

        {tab === "areas" && (
          <CrudTable key="areas" table="ins_areas" orderBy="nombre" canDelete nuevoDefault={{ gestiona_central: false }}
            help="Áreas del módulo (no son las áreas de pedidos de unidad de Logística). Cada usuario del módulo es de un área y ve solo lo de su área y su depósito. Tildá “Gestiona el depósito de agroquímicos” en el área cuyo encargado recibe las órdenes de compra y arma los traslados (Agronomía). Si un área ya tiene movimientos, desactivala en vez de borrarla."
            columns={[
              { key: "nombre", label: "Área", type: "text", upper: true },
              { key: "gestiona_central", label: "Gestiona el depósito de agroquímicos", type: "bool" },
              { key: "activa", label: "Activa", type: "bool" },
            ]} />
        )}

        {tab === "depositos" && (
          <CrudTable key="depositos" table="ins_depositos" orderBy="nombre" canDelete nuevoDefault={{ es_central: false }}
            help="El depósito de agroquímicos (central, recibe las órdenes de compra) y uno por área. “Nombre contable”: como figura en el sistema contable. El central puede quedar sin área; los demás llevan la suya. Solo puede haber un depósito central."
            columns={[
              { key: "nombre", label: "Nombre en la app", type: "text", upper: true },
              { key: "nombre_contable", label: "Nombre contable", type: "text", nullable: true },
              { key: "es_central", label: "Depósito de agroquímicos (central)", type: "bool" },
              { key: "area_id", label: "Área", type: "select", nullable: true, options: opts(op.areas) },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}

        {tab === "categorias" && (
          <CrudTable key="categorias" table="ins_categorias" orderBy="nombre" canDelete
            help="Tipo de insumo (fertilizante, herbicida, fungicida…). La cuenta contable de cada consumo sale de la categoría del insumo. Las cuentas se cargan en Administración → Listas contables → Cuenta."
            columns={[
              { key: "nombre", label: "Categoría", type: "text", upper: true },
              { key: "cuenta_id", label: "Cuenta contable", type: "select", nullable: true, options: opts(op.cuentas) },
              { key: "activa", label: "Activa", type: "bool" },
            ]} />
        )}

        {tab === "insumos" && (
          <CrudTable key="insumos" table="ins_insumos" orderBy="nombre" canDelete buscador="Buscar insumo, categoría, código…"
            help="Catálogo único para todo el módulo. Se compra y se consume en la misma unidad (L, KG, UN…). “Código”: el del sistema contable, si lo tiene. Si un insumo ya tiene movimientos, desactivalo en vez de borrarlo."
            columns={[
              { key: "nombre", label: "Insumo", type: "text", upper: true },
              { key: "categoria_id", label: "Categoría", type: "select", options: opts(op.categorias) },
              { key: "unidad", label: "Unidad", type: "text", upper: true, placeholder: "L / KG / UN" },
              { key: "codigo", label: "Código contable", type: "text", nullable: true },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}

        {tab === "proveedores" && (
          <CrudTable key="proveedores" table="ins_proveedores" orderBy="nombre" canDelete buscador
            help="Proveedores de las órdenes de compra. Cuando se importen las OC, los que no estén se van a poder crear desde ahí."
            columns={[
              { key: "nombre", label: "Proveedor", type: "text", upper: true },
              { key: "cuit", label: "CUIT", type: "text", nullable: true },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}

        {tab === "campanias" && (
          <CrudTable key="campanias" table="ins_campanias" orderBy="nombre" canDelete
            help="Formato 26/27. Para arrancar una campaña nueva: creala acá y después, en Lotes, usá “Copiar a otra campaña”."
            columns={[
              { key: "nombre", label: "Campaña", type: "text", placeholder: "26/27" },
              { key: "activa", label: "Activa", type: "bool" },
            ]} />
        )}

        {tab === "cultivos" && (
          <CrudTable key="cultivos" table="ins_cultivos" orderBy="nombre" canDelete
            help="Cultivo de cada lote en la campaña (puede cambiar de una campaña a otra). Es un dato aparte de la clase contable."
            columns={[
              { key: "nombre", label: "Cultivo", type: "text", upper: true },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}

        {tab === "estadios" && (
          <CrudTable key="estadios" table="ins_estadios" orderBy="orden" canDelete buscador nuevoDefault={{ orden: 0 }}
            help="Estadios de cultivo por área y cultivo. En cada consumo el operario elige uno (obligatorio) entre los de su área y el cultivo del lote. “Orden”: cómo aparecen en la lista (1, 2, 3…)."
            columns={[
              { key: "area_id", label: "Área", type: "select", options: opts(op.areas) },
              { key: "cultivo_id", label: "Cultivo", type: "select", options: opts(op.cultivos) },
              { key: "nombre", label: "Estadio", type: "text", upper: true, placeholder: "V3" },
              { key: "orden", label: "Orden", type: "number" },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}

        {tab === "lotes" && <InsLotes />}

        {tab === "campos" && (
          <CrudTable key="campos" table="ins_campos" orderBy="nombre" canDelete buscador
            help="Nombre y área de cada lote / campo, igual para todas las campañas. Acá lo podés renombrar o cambiar de área. Los datos de cada campaña (cultivo, superficie, reparto) se editan en la pestaña Lotes. Si ya tiene campañas cargadas no se puede borrar: desactivalo."
            columns={[
              { key: "nombre", label: "Lote / campo", type: "text", upper: true },
              { key: "area_id", label: "Área", type: "select", options: opts(op.areas) },
              { key: "activo", label: "Activo", type: "bool" },
            ]} />
        )}
      </div>
    </NavBar>
  );
}
