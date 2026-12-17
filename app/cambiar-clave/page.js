"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase, VER_COMO } from "@/lib/supabaseClient";
import { apiUsuarios, inicioDe } from "@/lib/usuarios";

// Cambiar la propia clave. Si el administrador le puso una clave temporal,
// el usuario llega acá obligado y no puede seguir hasta elegir la suya.
export default function CambiarClavePage() {
  const router = useRouter();
  const [ses, setSes] = useState(null);
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [repite, setRepite] = useState("");
  const [ver, setVer] = useState(false);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace("/login"); return; }
      setSes(session);
    });
  }, [router]);

  if (!ses) return <div className="p-8 text-stone-400 text-sm">Cargando…</div>;
  if (VER_COMO) return <div className="p-8 text-sm text-stone-600 max-w-md">Estás en &quot;Ver como&quot;: desde acá no se puede cambiar la clave del usuario. Para darle una clave nueva usá Administración → Usuarios → Nueva clave.</div>;
  const obligado = !!ses.user.app_metadata?.debe_cambiar_clave;

  const irAlInicio = async () => {
    const { data: p } = await supabase.from("profiles").select("rol").eq("id", ses.user.id).maybeSingle();
    router.replace(inicioDe(p?.rol));
  };

  const guardar = async (e) => {
    e.preventDefault();
    setError("");
    if (nueva.length < 8) return setError("La clave nueva tiene que tener al menos 8 caracteres.");
    if (nueva !== repite) return setError("Las dos claves nuevas no coinciden.");
    setGuardando(true);
    try {
      await apiUsuarios("mi_clave", { actual: obligado ? undefined : actual, nueva });
      await supabase.auth.refreshSession(); // trae la marca ya borrada
      setListo(true);
    } catch (x) {
      setError(x.message);
    }
    setGuardando(false);
  };

  const salir = async () => { await supabase.auth.signOut(); router.replace("/login"); };
  const campo = "mt-1 w-full border border-stone-300 rounded px-3 py-2 text-sm";

  return (
    <div className="min-h-screen bg-gradient-to-br from-ink-900 via-ink-800 to-emerald-800 flex items-center justify-center p-6">
      <form onSubmit={guardar} className="bg-white rounded-xl shadow-2xl border-t-4 border-emerald-600 p-8 w-full max-w-sm space-y-4">
        <div className="text-center mb-2">
          <img src="/logo-color.png" alt="Stine" className="mx-auto h-14 w-auto mb-3" />
          <div className="text-sm font-semibold text-stone-600">{listo ? "Listo" : "Cambiar contraseña"}</div>
          <div className="text-xs text-stone-400 mt-1">{ses.user.email}</div>
        </div>
        {listo ? (
          <>
            <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">Tu contraseña quedó cambiada. La próxima vez entrá con la nueva.</div>
            <button type="button" onClick={irAlInicio} className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg">Continuar</button>
          </>
        ) : (
          <>
            {obligado && (
              <div className="text-[13px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                Entraste con una clave que te dio el administrador. Antes de seguir, elegí tu propia contraseña.
              </div>
            )}
            {!obligado && (
              <label className="block text-xs text-stone-500">
                Contraseña actual
                <input type={ver ? "text" : "password"} required autoComplete="current-password" value={actual} onChange={(e) => setActual(e.target.value)} className={campo} />
              </label>
            )}
            <label className="block text-xs text-stone-500">
              Contraseña nueva (mínimo 8 caracteres)
              <input type={ver ? "text" : "password"} required autoComplete="new-password" value={nueva} onChange={(e) => setNueva(e.target.value)} className={campo} />
            </label>
            <label className="block text-xs text-stone-500">
              Repetí la contraseña nueva
              <input type={ver ? "text" : "password"} required autoComplete="new-password" value={repite} onChange={(e) => setRepite(e.target.value)} className={campo} />
            </label>
            <label className="flex items-center gap-2 text-xs text-stone-500">
              <input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} /> Mostrar las claves
            </label>
            {error && <div className="text-xs text-red-600">{error}</div>}
            <button type="submit" disabled={guardando} className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg disabled:opacity-60">
              {guardando ? "Guardando…" : "Guardar contraseña"}
            </button>
            <div className="text-center">
              {obligado ? (
                <button type="button" onClick={salir} className="text-xs text-stone-500 underline">Cerrar sesión</button>
              ) : (
                <button type="button" onClick={() => router.back()} className="text-xs text-stone-500 underline">Volver</button>
              )}
            </div>
          </>
        )}
      </form>
    </div>
  );
}
