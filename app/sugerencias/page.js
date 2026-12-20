"use client";
// Sugerencias / mejoras para la plataforma. Todos los usuarios mandan y ven las suyas (con estado y respuesta).
// El Admin ve todas, cambia el estado y responde. Captura opcional en la carpeta privada "sugerencias" (<user_id>/<archivo>).
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import AuthGuard from "@/components/AuthGuard";
import NavBar from "@/components/NavBar";
import { supabase } from "@/lib/supabaseClient";
import { comprimirImagen } from "@/lib/conformes";
import { friendlyError, norm } from "@/lib/util";

export default function SugerenciasPage() {
  return (
    <AuthGuard roles={["admin", "logistica", "consulta", "operador", "solicitante", "transportista", "insumos"]}>
      {(profile) => <Suspense fallback={null}><Sugerencias profile={profile} /></Suspense>}
    </AuthGuard>
  );
}

const PANTALLAS = {
  "/inicio": "Inicio", "/generar": "Nuevo remito", "/ordenes": "Órdenes de carga", "/pedidos": "Pedidos de unidad", "/traslados": "Traslados",
  "/conformes": "Conformes", "/historial": "Historial", "/stock": "Stock", "/calidad": "Calidad", "/talonarios": "Talonarios", "/cot": "COT",
  "/despachos": "Despachos", "/movimientos": "Movimientos", "/graneles": "Graneles", "/calculadora": "Calculadora de fletes", "/reportes": "Reportes",
  "/transportes": "Transportes", "/choferes": "Choferes", "/admin": "Administración", "/mis-pedidos": "Mis pedidos (transporte)", "/mis-choferes": "Mis choferes",
  "/solicitudes": "Mis pedidos (solicitante)", "/pedido-interno": "Nuevo pedido",
};
const TIPOS = [["mejora", "Mejora"], ["error", "Algo no anda"], ["idea", "Idea nueva"]];
const ESTADOS = [["nueva", "Nueva", "bg-amber-100 text-amber-800"], ["analisis", "En análisis", "bg-sky-100 text-sky-800"], ["desarrollo", "En desarrollo", "bg-violet-100 text-violet-800"], ["hecha", "Hecha", "bg-emerald-100 text-emerald-800"], ["descartada", "No se va a hacer", "bg-stone-200 text-stone-700"]];
const ROLES = { admin: "Admin", logistica: "Logística", consulta: "Consulta", operador: "Planta", solicitante: "Solicitante", transportista: "Transporte" };
const est = (e) => ESTADOS.find((x) => x[0] === e) || ESTADOS[0];
const tipoTxt = (t) => (TIPOS.find((x) => x[0] === t) || TIPOS[0])[1];
const fh = (x) => new Date(x).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const lab = "block text-[11.5px] text-stone-500 mb-0.5";
const inp = "border border-stone-300 rounded-md px-2 py-1.5 text-[13.5px] bg-white w-full";
const pantallaTxt = (p) => PANTALLAS[p] || p || "General";

function Chip({ estado }) { const e = est(estado); return <span className={`text-[11.5px] font-medium rounded px-1.5 py-0.5 ${e[2]}`}>{e[1]}</span>; }

function Foto({ path }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { supabase.storage.from("sugerencias").createSignedUrl(path, 600).then(({ data }) => setUrl(data?.signedUrl || null)); }, [path]);
  if (!url) return <span className="text-[12px] text-stone-400">Cargando captura…</span>;
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Captura adjunta" className="max-h-40 rounded border border-stone-200" /></a>;
}

function Sugerencias({ profile }) {
  const esAdmin = profile.rol === "admin";
  const sp = useSearchParams();
  const desde = sp.get("desde") || "";
  return (
    <NavBar profile={profile}>
      <div className={`${esAdmin ? "max-w-5xl" : "max-w-2xl"} mx-auto px-3 md:px-6 py-4 md:py-6 space-y-4`}>
        <h1 className="text-[22px] font-semibold text-stone-900">Sugerencias</h1>
        {esAdmin ? <Gestion /> : <Mias desde={desde} />}
      </div>
    </NavBar>
  );
}

// ---------- Usuarios: mandar y ver las propias ----------
function Mias({ desde }) {
  const [lista, setLista] = useState(null);
  const [f, setF] = useState({ tipo: "mejora", pantalla: PANTALLAS[desde] ? desde : "", texto: "" });
  const [foto, setFoto] = useState(null);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const [enviando, setEnviando] = useState(false);
  const cargar = useCallback(() => supabase.rpc("mis_sugerencias").then(({ data, error }) => { if (error) setMsg(/sugerencia/.test(error.message || "") ? "Falta correr migration_107.sql en Supabase." : friendlyError(error)); setLista(data || []); }), []);
  useEffect(() => { cargar(); }, [cargar]);
  // Pegar una captura con Ctrl+V
  useEffect(() => {
    const p = (e) => { const it = [...(e.clipboardData?.items || [])].find((x) => x.type.startsWith("image/")); if (it) setFoto(it.getAsFile()); };
    window.addEventListener("paste", p); return () => window.removeEventListener("paste", p);
  }, []);
  const prev = useMemo(() => (foto ? URL.createObjectURL(foto) : null), [foto]);

  const enviar = async () => {
    setMsg(""); setOk("");
    if (f.texto.trim().length < 3) return setMsg("Escribí qué te gustaría mejorar o qué no anda.");
    setEnviando(true);
    let path = null;
    if (foto) {
      const { data: u } = await supabase.auth.getUser();
      const c = await comprimirImagen(foto);
      if (c.size > 10 * 1024 * 1024) { setEnviando(false); return setMsg("La captura pesa más de 10 MB."); }
      path = `${u.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${c.type === "image/png" ? "png" : "jpg"}`;
      const up = await supabase.storage.from("sugerencias").upload(path, c, { contentType: c.type || "image/jpeg", upsert: false });
      if (up.error) { setEnviando(false); return setMsg("No se pudo subir la captura: " + (up.error.message || "error de red")); }
    }
    const { error } = await supabase.rpc("crear_sugerencia", { p_tipo: f.tipo, p_pantalla: f.pantalla, p_texto: f.texto, p_foto: path });
    setEnviando(false);
    if (error) return setMsg(friendlyError(error));
    setF({ ...f, texto: "" }); setFoto(null); setOk("¡Gracias! Tu sugerencia llegó. Acá abajo vas a ver cuándo la revisamos.");
    cargar();
  };

  return <>
    <p className="text-[13.5px] text-stone-600">¿Algo que se podría hacer mejor, algo que no anda o una idea? Contanos. Lo lee el administrador de la plataforma.</p>
    <section className="rounded-lg border border-stone-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap gap-2">{TIPOS.map(([k, t]) => <button key={k} type="button" onClick={() => setF({ ...f, tipo: k })} className={`px-3 py-1.5 rounded-full border text-[13px] ${f.tipo === k ? "bg-emerald-700 text-white border-emerald-700" : "bg-white border-stone-300 text-stone-700"}`}>{t}</button>)}</div>
      <div><label className={lab}>¿En qué pantalla?</label><select value={f.pantalla} onChange={(e) => setF({ ...f, pantalla: e.target.value })} className={inp}><option value="">General / varias</option>{Object.entries(PANTALLAS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
      <div><label className={lab}>Contanos</label><textarea value={f.texto} onChange={(e) => setF({ ...f, texto: e.target.value })} rows={5} maxLength={4000} placeholder={f.tipo === "error" ? "Qué estabas haciendo, qué esperabas que pase y qué pasó." : "Qué te gustaría que haga la plataforma y para qué te serviría."} className={inp} /></div>
      <div className="space-y-1.5">
        <label className={lab}>Captura (opcional)</label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="px-3 py-1.5 rounded-md border border-stone-300 bg-white text-[13px] cursor-pointer">📷 Elegir imagen<input type="file" accept="image/*" className="hidden" onChange={(e) => setFoto(e.target.files?.[0] || null)} /></label>
          <span className="text-[12px] text-stone-500 hidden sm:inline">o pegala con Ctrl+V</span>
          {foto && <button type="button" onClick={() => setFoto(null)} className="text-[12.5px] text-stone-500 underline">Quitar</button>}
        </div>
        {prev && <img src={prev} alt="Vista previa de la captura" className="max-h-40 rounded border border-stone-200" />}
      </div>
      <button onClick={enviar} disabled={enviando} className="px-4 py-2 rounded-md bg-emerald-700 text-white text-[14px] font-medium disabled:opacity-60">{enviando ? "Enviando…" : "Enviar sugerencia"}</button>
      {msg && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
      {ok && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">{ok}</div>}
    </section>

    <section className="space-y-2">
      <h2 className="text-[15px] font-semibold text-stone-800">Mis sugerencias</h2>
      {lista === null ? <div className="text-[13px] text-stone-500">Cargando…</div> : !lista.length ? <div className="text-[13px] text-stone-500">Todavía no mandaste ninguna.</div> : lista.map((s) => (
        <div key={s.id} className="rounded-lg border border-stone-200 bg-white p-3 space-y-1.5 text-[13.5px]">
          <div className="flex flex-wrap items-center gap-2"><Chip estado={s.estado} /><span className="text-[12px] text-stone-500">{tipoTxt(s.tipo)} · {pantallaTxt(s.pantalla)} · {fh(s.created_at)}</span></div>
          <div className="whitespace-pre-wrap text-stone-800">{s.texto}</div>
          {s.foto_path && <Foto path={s.foto_path} />}
          {s.respuesta && <div className="rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-[13px]"><span className="text-emerald-900 font-medium">Respuesta{s.respondida_por ? ` de ${s.respondida_por}` : ""}:</span> {s.respuesta}</div>}
        </div>
      ))}
    </section>
  </>;
}

// ---------- Admin: todas ----------
function Gestion() {
  const [lista, setLista] = useState(null);
  const [msg, setMsg] = useState("");
  const [fEst, setFEst] = useState("pendientes");
  const [fTipo, setFTipo] = useState("");
  const [q, setQ] = useState("");
  const [abierta, setAbierta] = useState(null);
  const cargar = useCallback(() => supabase.from("sugerencias").select("*").order("created_at", { ascending: false }).limit(1000).then(({ data, error }) => { if (error) setMsg(/sugerencias/.test(error.message || "") ? "Falta correr migration_107.sql en Supabase." : friendlyError(error)); setLista(data || []); }), []);
  useEffect(() => { cargar(); }, [cargar]);
  const cuenta = (e) => (lista || []).filter((s) => s.estado === e).length;
  const vis = (lista || []).filter((s) => (fEst === "pendientes" ? !["hecha", "descartada"].includes(s.estado) : !fEst || s.estado === fEst) && (!fTipo || s.tipo === fTipo) && (!q || norm([s.texto, s.user_nombre, pantallaTxt(s.pantalla), s.respuesta].join(" ")).includes(norm(q))));
  return <>
    <div className="flex flex-wrap gap-2 text-[12.5px]">{ESTADOS.map(([k, t, c]) => <span key={k} className={`rounded px-2 py-1 ${c}`}>{t}: <b>{cuenta(k)}</b></span>)}</div>
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-stone-200 bg-white p-3">
      <div><label className={lab}>Estado</label><select value={fEst} onChange={(e) => setFEst(e.target.value)} className={inp}><option value="pendientes">Pendientes (sin terminar)</option><option value="">Todas</option>{ESTADOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
      <div><label className={lab}>Tipo</label><select value={fTipo} onChange={(e) => setFTipo(e.target.value)} className={inp}><option value="">Todos</option>{TIPOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
      <div className="flex-1 min-w-[180px]"><label className={lab}>Buscar</label><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Texto, usuario, pantalla…" className={inp} /></div>
    </div>
    {msg && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">{msg}</div>}
    {lista === null ? <div className="text-[13px] text-stone-500">Cargando…</div> : !vis.length ? <div className="rounded-lg border border-stone-200 bg-white p-5 text-[13px] text-stone-500">No hay sugerencias con estos filtros.</div> : (
      <div className="space-y-2">
        {vis.map((s) => <Tarjeta key={s.id} s={s} abierta={abierta === s.id} onAbrir={() => setAbierta(abierta === s.id ? null : s.id)} onGuardado={() => { setAbierta(null); cargar(); }} />)}
      </div>
    )}
  </>;
}

function Tarjeta({ s, abierta, onAbrir, onGuardado }) {
  const [estado, setEstado] = useState(s.estado === "nueva" ? "analisis" : s.estado);
  const [resp, setResp] = useState(s.respuesta || "");
  const [msg, setMsg] = useState("");
  const guardar = async () => {
    const { error } = await supabase.rpc("responder_sugerencia", { p_id: s.id, p_estado: estado, p_respuesta: resp });
    if (error) return setMsg(friendlyError(error));
    onGuardado();
  };
  return (
    <div className={`rounded-lg border bg-white p-3 space-y-1.5 text-[13.5px] ${s.estado === "nueva" ? "border-amber-300" : "border-stone-200"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip estado={s.estado} />
        <span className="font-medium text-stone-800">{s.user_nombre || "—"}</span>
        <span className="text-[12px] text-stone-500">{ROLES[s.rol] || s.rol} · {tipoTxt(s.tipo)} · {pantallaTxt(s.pantalla)} · {fh(s.created_at)}</span>
        <button onClick={onAbrir} className="ml-auto text-[12.5px] text-emerald-800 underline">{abierta ? "Cerrar" : s.respuesta ? "Editar respuesta" : "Responder"}</button>
      </div>
      <div className="whitespace-pre-wrap text-stone-800">{s.texto}</div>
      {s.foto_path && <Foto path={s.foto_path} />}
      {s.respuesta && !abierta && <div className="rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-[13px]"><span className="text-emerald-900 font-medium">Respuesta:</span> {s.respuesta}{s.respondida_por ? <span className="text-[11.5px] text-stone-500"> · {s.respondida_por}, {fh(s.respondida_at)}</span> : null}</div>}
      {abierta && (
        <div className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-2">
          <div className="flex flex-wrap gap-2">{ESTADOS.map(([k, t]) => <button key={k} type="button" onClick={() => setEstado(k)} className={`px-2.5 py-1 rounded-full border text-[12.5px] ${estado === k ? "bg-emerald-700 text-white border-emerald-700" : "bg-white border-stone-300 text-stone-700"}`}>{t}</button>)}</div>
          <textarea value={resp} onChange={(e) => setResp(e.target.value)} rows={3} placeholder="Respuesta para quien la mandó (opcional)" className={inp} />
          <div className="flex gap-2"><button onClick={guardar} className="px-3 py-1.5 rounded-md bg-emerald-700 text-white text-[13px]">Guardar</button><button onClick={onAbrir} className="px-3 py-1.5 rounded-md border border-stone-300 text-[13px]">Cancelar</button></div>
          {msg && <div className="text-[12.5px] text-red-700">{msg}</div>}
        </div>
      )}
    </div>
  );
}
