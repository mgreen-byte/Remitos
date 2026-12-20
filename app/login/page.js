"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      const credenciales = error.status === 400 || /invalid login credentials/i.test(error.message || "");
      setError(
        credenciales
          ? "Usuario o contraseña incorrectos."
          : "No se pudo conectar con el servidor. Revisá tu internet o avisá al administrador."
      );
      return;
    }
    if (data.user?.app_metadata?.debe_cambiar_clave) {
      router.replace("/cambiar-clave");
      return;
    }
    // Admin y consulta arrancan en el tablero de inicio; el operador, en Nuevo remito.
    const { data: perfil } = await supabase.from("profiles").select("rol").eq("id", data.user.id).maybeSingle();
    router.replace(perfil?.rol === "transportista" ? "/mis-pedidos" : perfil?.rol === "solicitante" ? "/solicitudes" : perfil?.rol === "insumos" ? "/insumos" : perfil?.rol === "admin" || perfil?.rol === "consulta" || perfil?.rol === "logistica" ? "/inicio" : "/generar");
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-ink-900 via-ink-800 to-emerald-800 flex items-center justify-center p-6">
      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-2xl border-t-4 border-emerald-600 p-8 w-full max-w-sm space-y-4">
        <div className="text-center mb-2">
          <img src="/logo-color.png" alt="Stine" className="mx-auto h-14 w-auto mb-3" />
          <div className="text-sm font-semibold text-stone-600">Despacho y Stock</div>
          <div className="text-sm text-stone-400">Iniciá sesión para continuar</div>
        </div>
        <label className="block text-xs text-stone-500">
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full border border-stone-300 rounded px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs text-stone-500">
          Contraseña
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border border-stone-300 rounded px-3 py-2 text-sm"
          />
        </label>
        {error && <div className="text-xs text-red-600">{error}</div>}
        <button
          type="submit"
          disabled={loading}
          className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg transition"
        >
          {loading ? "Ingresando…" : "Ingresar"}
        </button>
        <div className="text-xs text-stone-400 text-center pt-2">
          ¿No tenés usuario o te olvidaste la contraseña? Pedíselo al administrador.
        </div>
      </form>
    </div>
  );
}
