// Entradas del menú lateral según el rol (también lo usa el visor de usuarios de Administración).
export function menuDe(profile) {
  const rol = profile?.rol;
  if (rol === "insumos") return menuInsumosDe(profile);
  return rol === "transportista" ? [["/mis-pedidos", "Mis pedidos", "pedidos"], ["/mis-viajes", "Historial de viajes", "historial"], ["/mis-choferes", "Mis choferes", "choferes"]] : rol === "solicitante" ? [["/solicitudes", "Mis pedidos", "pedidos"], ["/pedido-interno", "Nuevo pedido", "generar"], ...((profile?.departamentos_ver || []).length ? [["/departamentos", "Pedidos de mis departamentos", "despachos"]] : []), ["/calculadora", "Calculadora de fletes", "calculadora"]] : [
    ...(rol === "admin" || rol === "consulta" || rol === "logistica" ? [["/inicio", "Inicio", "inicio"]] : []),
    ...(rol !== "consulta" && rol !== "logistica" ? [["/generar", "Nuevo remito", "generar"]] : []),
    ["/ordenes", "Órdenes de carga", "ordenes"],
    ...(rol === "admin" || rol === "logistica" ? [["/pedidos", "Pedidos de unidad", "pedidos"]] : []),
    ...(rol === "admin" || rol === "consulta" || rol === "logistica" ? [["/despachos", "Despachos", "despachos"], ["/movimientos", "Movimientos", "historial"]] : []),
    ...(rol === "admin" ? [["/graneles", "Graneles", "graneles"]] : []),
    ...(rol === "admin" || rol === "logistica" ? [["/calculadora", "Calculadora de fletes", "calculadora"], ["/comparativo", "Comparar transportes", "calculadora"]] : []),
    ["/stock", "Stock", "stock"],
    ...(rol === "admin" || rol === "logistica" || rol === "consulta" ? [["/intermedio", "Stock intermedio", "stock"]] : []),
    ...(rol === "admin" || rol === "logistica" || rol === "consulta" ? [["/calidad", "Calidad", "calidad"]] : []),
    ["/traslados", "Traslados", "traslados"],
    ...(profile?.consultaPlanta ? [] : [["/talonarios", "Talonarios", "talonarios"]]),
    ["/conformes", "Conformes", "conformes"],
    ["/historial", "Historial", "historial"],
    ...(profile?.consultaPlanta ? [] : [["/cot", "COT", "cot"]]),
    // Los maestros de transportes y choferes: admin (edita) (consulta no los ve).
    ...(rol === "admin" ? [["/transportes", "Transportes", "transportes"], ["/choferes", "Choferes", "choferes"]] : []),
    ...(rol === "admin" ? [["/reportes", "Reportes", "reportes"]] : []),
    ...(rol === "admin" || rol === "logistica" ? [["/admin", "Administración", "admin"]] : []),
  ];
}

// Módulo Insumos agronómicos: Administración maneja todo (maestros incluidos); Logística entra solo con el
// tilde "Accede a Insumos" y sin maestros; los usuarios "insumos", según su rol en el módulo.
export function menuInsumosDe(profile) {
  const gestor = profile?.rol === "admin";
  return [
    ["/insumos", "Inicio", "inicio"],
    ...(gestor ? [["/insumos/maestros", "Maestros", "admin"]] : []),
  ];
}

// Quién puede entrar al módulo Insumos agronómicos y quién puede pasar de un módulo al otro
export const accedeInsumos = (profile) => ["admin", "insumos"].includes(profile?.rol) || (profile?.rol === "logistica" && !!profile?.ins_acceso);
export const cambiaModulo = (profile) => profile?.rol === "admin" || (profile?.rol === "logistica" && !!profile?.ins_acceso);
