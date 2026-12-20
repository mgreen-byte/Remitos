"use client";
// Insumos agronómicos › Maestros (solo Administración).
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import CrudTable from "@/components/CrudTable";
import { InsCampos, InsLocalidades } from "@/components/InsLugares";
import InsImportarInsumos from "@/components/InsImportarInsumos";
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
  ["campos", "Campos y lotes"],
  ["localidades", "Localidades"],
];

export default function InsumosMaestrosPage() {
  return <AuthGuard roles={["admin"]}>{(profile) => <Suspense fallback={null}><Maestros profile={profile} /></Suspense>}</AuthGuard>;
}

function Maestros({ profile }) {
  const params = useSearchParams();
  const router = useRouter();
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "areas";
  const irA = (id) => router.replace(`/insumos/maestros?tab=${id}`, { scroll: false });
  // En el celular las pestañas se deslizan: muestra la elegida
  useEffect(() => { document.querySelector("[data-tab-activo]")?.scrollIntoView({ inline: "center", block: "nearest" }); }, [tab]);
  const [op, setOp] = useState({ areas: [], categorias: [], cultivos: [] });
  const [importando, setImportando] = useState(false);
  const [vInsumos, setVInsumos] = useState(0); // recarga la tabla de insumos después de importar

  useEffect(() => {
    Promise.all([
      supabase.from("ins_areas").select("id, nombre").order("nombre"),
      supabase.from("ins_categorias").select("id, nombre").order("nombre"),
      supabase.from("ins_cultivos").select("id, nombre").order("nombre"),
    ]).then(([a, ca, cu]) => setOp({ areas: a.data || [], categorias: ca.data || [], cultivos: cu.data || [] }));
  }, [tab, vInsumos]);
  const opts = (l) => l.map((x) => ({ value: x.id, label: x.nombre }));

  return (
    <NavBar profile={profile}>
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
        <h1 className="text-[22px] font-semibold text-stone-900">Maestros · Insumos agronómicos</h1>
        <div className="flex gap-1.5 overflow-x-auto md:flex-wrap -mx-3 px-3 md:mx-0 md:px-0 pb-1 [scrollbar-width:none]">
          {TABS.map(([id, t]) => (
            <button key={id} onClick={() => irA(id)} data-tab-activo={tab === id ? "" : undefined} className={`shrink-0 whitespace-nowrap px-3 py-2 md:py-1.5 rounded-md text-[13.5px] font-medium border ${tab === id ? "bg-emerald-700 text-white border-emerald-700" : "bg-white text-stone-700 border-stone-300 hover:bg-stone-50"}`}>{t}</button>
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
            help="Tipo de insumo (herbicidas, insecticidas, fertilizantes…). La cuenta contable de cada consumo sale de la categoría del insumo: escribila como figura en el sistema contable."
            columns={[
              { key: "nombre", label: "Categoría", type: "text", upper: true },
              { key: "cuenta", label: "Cuenta contable", type: "text", nullable: true, placeholder: "Código y nombre de la cuenta" },
              { key: "activa", label: "Activa", type: "bool" },
            ]} />
        )}

        {tab === "insumos" && (
          <div className="space-y-3">
            {importando ? <InsImportarInsumos onClose={() => setImportando(false)} onDone={() => setVInsumos((v) => v + 1)} /> : (
              <div className="flex justify-end"><button onClick={() => setImportando(true)} className="px-3 py-1.5 rounded-md border border-stone-300 bg-white text-[13.5px] hover:bg-stone-50">Importar desde Excel</button></div>
            )}
            <CrudTable key={`insumos${vInsumos}`} table="ins_insumos" orderBy="nombre" canDelete buscador="Buscar insumo, artículo, categoría…"
              help="Catálogo único para todo el módulo. “Artículo”: el código del sistema contable (con él se cruzan las órdenes de compra; no se repite). “Nombre”: el que ve el operario (puede repetirse: el operario lo ve con el artículo al lado). Se compra y se consume en la misma unidad. Si un insumo ya tiene movimientos, desactivalo en vez de borrarlo."
              columns={[
                { key: "codigo", label: "Artículo (código)", type: "text" },
                { key: "nombre", label: "Nombre para mostrar", type: "text" },
                { key: "categoria_id", label: "Categoría", type: "select", options: opts(op.categorias) },
                { key: "unidad", label: "Unidad", type: "text", upper: true, placeholder: "LITROS / KILOGRAMOS / UNIDADES" },
                { key: "activo", label: "Activo", type: "bool" },
              ]} />
          </div>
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

        {tab === "campos" && <InsCampos />}

        {tab === "localidades" && <InsLocalidades />}
      </div>
    </NavBar>
  );
}
