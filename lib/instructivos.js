// Instructivos por rol (se ven en Ayuda → Instructivo). Texto en un markdown simple que arma components/Instructivo.js:
// "## título", "### subtítulo", párrafos, listas "- " y "1. ", tablas "| a | b |", **negrita**, [texto](link), ![alt](/ayuda/img.jpg) y "> nota".
// Las capturas están en public/ayuda/ (datos de ejemplo).

export const INSTRUCTIVOS = {
  transportista: {
    titulo: "Instructivo del portal de transporte",
    intro: "En el portal recibís los pedidos de unidad de Stine Seed Argentina, los aceptás, cargás el chofer y el camión, y seguís cada viaje hasta la entrega. Funciona desde el celular o la computadora, sin instalar nada.",
    md: `
## Cómo entrar
1. Abrí **remitos-mu.vercel.app** en el navegador del celular o de la computadora.
2. Ingresá con el correo y la contraseña que te pasó Logística de Stine.
3. Entrás directo a **Mis pedidos**. En el menú (las tres rayas, arriba a la derecha en el celular) también están **Mis choferes**, este **Instructivo** y **Sugerencias**.

Si manejás más de una razón social, ves los pedidos de todas con el mismo usuario.

> Consejo: en el celular, agregá la página a la pantalla de inicio para abrirla como una app.

## El tablero de Mis pedidos
Arriba ves cuántos pedidos tenés en cada estado. Tocá una tarjeta para ver solo esos.

| Tarjeta | Qué significa |
| Para responder | Logística te asignó un viaje y espera que lo aceptes o rechaces. |
| Falta la unidad | Lo aceptaste pero todavía no cargaste chofer y patentes. |
| Programados | Aceptado y con unidad: está listo para cargar. |
| En viaje | El camión ya salió. |
| Entregados | Viajes terminados en los últimos 7 días. |
| Rechazados | Los que no tomaste. |

Debajo está la lista de viajes, agrupada por fecha de carga (Hoy, Mañana y las siguientes). Tocá un viaje para abrirlo.

![Tablero de Mis pedidos en el celular](/ayuda/t01_tablero.jpg)

## Aceptar o rechazar un pedido
Al abrir un pedido ves la fecha y hora de carga, dónde se carga, los destinos y cuánta mercadería lleva. Tocá **Ver recorrido y carga** para ver todas las paradas, los contactos y los kilómetros.
- **Aceptar y cargar la unidad:** aceptás y en el mismo paso cargás el chofer y el camión. Es lo más rápido.
- **Aceptar:** aceptás ahora y cargás la unidad más tarde. El pedido queda en "Falta la unidad".
- **Rechazar:** escribí el motivo (por ejemplo, "sin equipo para esa fecha"). Logística lo ve y busca otro transporte.

Si Logística cambia algo del viaje después de que lo aceptaste, como la hora o una parada, te vuelve a avisar.

![Pedido abierto con los botones para aceptar o rechazar](/ayuda/t02_detalle.jpg)

## Cargar la unidad
1. Si tenés más de una razón social, elegí con cuál hacés el viaje.
2. En **Elegir de mis choferes** elegí el chofer: se completan solos el nombre, el CUIL, el celular, las patentes y el tipo de equipo.
3. Si el chofer no está en tu lista, escribí sus datos a mano. Queda guardado para la próxima.
4. Revisá las patentes del chasis y del acoplado, y el tipo de equipo.
5. Tocá **Confirmar**. El pedido pasa a **Programado**.

Datos que pide:
- **CUIL del chofer** (11 dígitos). Si solo tenés el DNI, tildá "Solo tengo el DNI".
- **Celular del chofer**, con característica. Si no lo tenés, te deja seguir, pero acordate de pasárselo a Logística.
- **Patentes** del chasis y del acoplado, y el **tipo de equipo**.

Si después cambia el chofer o el camión, abrí el pedido y tocá **Cambiar la unidad**.

![Formulario de la unidad](/ayuda/t03_unidad.jpg)

## Mandar el link al chofer
El chofer no necesita usuario: le mandás un link y desde ahí ve el viaje y marca su avance.
1. Abrí el pedido programado y tocá **Link para el chofer**.
2. Tocá **Mandar por WhatsApp**, o **Copiar link** para mandarlo por otro medio.
3. El link sirve hasta que el viaje queda entregado.

Si lo mandaste a la persona equivocada, o cambió el chofer, tocá **Anular y generar otro**: el link viejo deja de funcionar. En el link, el chofer tiene el botón **¿Cómo se usa?** con su propio instructivo.

![Recuadro Link para el chofer](/ayuda/t04_link.jpg)

## Seguir el viaje
El avance lo puede marcar el chofer desde su link, o vos desde el portal. Lo que marque uno lo ve el otro, y Logística lo ve en el momento.
1. **Salí (en viaje):** cuando el camión sale. El pedido pasa a "En viaje".
2. **Paradas:** en **Recorrido · marcar paradas** cada parada tiene sus botones. En una carga: **Llegué · espero para cargar** y **Ya cargué**. En una descarga: **Llegué** y **Descargué**.
3. **Foto del remito firmado:** en cada descarga, después de **Descargué**, se saca una foto del remito firmado por quien recibe.
4. **Entregué:** al terminar la última descarga el viaje queda entregado solo. También lo podés marcar con **Entregué**.

Si te equivocaste en una marca, tocá **Deshacer** en esa parada. Hasta 7 días después de la entrega podés subir el remito conformado desde el pedido, con **Sacar foto** o **Adjuntar** (foto o PDF).

![Recorrido con las paradas y sus botones](/ayuda/t05_paradas.jpg)

## Mis choferes
Es tu lista de choferes con sus camiones. Solo la ves vos.
- La lista arranca con los choferes que ya usaste y suma sola cada chofer nuevo que cargues en un pedido.
- Para cargarlos de antemano, tocá **+ Agregar chofer** y completá nombre, CUIL (o DNI), celular, patentes y tipo de equipo.
- **Editar** sirve para corregir un dato, por ejemplo si cambió el celular o el camión.
- **Sacar** lo quita de tu lista. Lo podés volver a cargar cuando quieras.
- El buscador encuentra por nombre, CUIL o patente.

![Pantalla Mis choferes](/ayuda/t07_mischoferes.jpg)

## Si algo no funciona
- **No veo un pedido que me avisaron:** recargá la página. Si sigue sin aparecer, consultá a Logística: puede estar asignado a otra razón social.
- **No puedo entrar:** pedí a Logística que revise tu usuario o te genere una contraseña nueva.
- **El chofer dice que el link no anda:** generá uno nuevo con **Anular y generar otro** y volvé a mandárselo.
- **Algo para mejorar o que no anda bien:** dejalo en **Sugerencias**, en el menú.
`,
  },

  solicitante: {
    titulo: "Instructivo para pedir unidades",
    intro: "Si tu área necesita mover algo dentro de la empresa (bolsas vacías, insumos, maquinaria, mercadería entre campos y depósitos), pedís el camión desde la plataforma. Logística lo confirma, le asigna un transporte y vos seguís el viaje sin mensajes ni llamados.",
    md: `
## Cómo entrar
1. Abrí **remitos-mu.vercel.app** en el navegador.
2. Ingresá con el correo y la contraseña que te dio Logística.
3. Entrás a **Mis pedidos**. En el menú también están **Nuevo pedido**, la **Calculadora de fletes**, este **Instructivo** y **Sugerencias**.

Ves los pedidos de toda tu área, no solo los tuyos.

## Mis pedidos
Arriba ves cuántos pedidos hay en cada estado. Abajo, la lista en tres pestañas: **En curso**, **Finalizados** y **Cancelados**.

| Estado | Qué significa |
| Por confirmar | Lo enviaste y Logística todavía no lo confirmó. |
| Buscando transporte | Logística lo confirmó y lo está asignando a un transporte. |
| Programado | Ya tiene transporte, chofer y camión. |
| En viaje | El camión ya cargó y está en camino. |
| Finalizado | Se entregó. |

Cada pedido muestra el número (por ejemplo PI26-0003), la fecha de carga, el recorrido, la mercadería y quién lo pidió. Cuando tiene transporte, aparecen el transporte, el chofer y las patentes. Con **Ver recorrido** ves todas las paradas en orden y los kilómetros.

![Mis pedidos de unidad](/ayuda/s01_a.jpg)

## Hacer un pedido nuevo
Tocá **+ Nuevo pedido** y completá de arriba hacia abajo. Los campos con * son obligatorios.
1. **Fecha de carga*** y, si importa, la **hora**.
2. **Carga*:** buscá la planta o el lugar donde se carga, por nombre o localidad. Completá el contacto y su teléfono.
3. **Descarga*:** el lugar de destino, **qué se descarga ahí** (por ejemplo "200 bolsas de semilla"), el contacto y el teléfono.
4. Si hay más paradas, usá **+ Agregar otra descarga** o **+ Agregar otra carga en el camino**. Con las flechas **↑ ↓** cambiás el orden: el camión hace el recorrido de arriba hacia abajo (siempre empieza con una carga y termina con una descarga).
5. **Mercadería:** el **tipo de carga*** y el **tipo de unidad*** (chasis, semi, batea, etc.). Si hacen falta varios camiones, cambiá la **cantidad de camiones**. Agregá kilos, bolsas o pallets si los sabés, y cualquier aclaración en **Comentarios**.
6. **Datos contables:** **Departamento***, **Clase*** y **Subsidiaria***. Si el gasto se reparte, usá **+ Repartir con otro departamento** (o clase) y poné los porcentajes: tienen que sumar 100.
7. Tocá **Enviar pedido**.

Si falta algo obligatorio, la pantalla te dice qué. La categoría y la cuenta contable las completa Logística.

![Nuevo pedido: fecha, carga y descarga](/ayuda/s03_1.jpg)
![Nuevo pedido: paradas, tipo de carga y tipo de unidad](/ayuda/s03_2.jpg)
![Nuevo pedido: datos contables y Enviar pedido](/ayuda/s03_3.jpg)

## Lugares y ubicaciones
Los lugares (campos, depósitos de terceros, oficinas, proveedores) quedan guardados para todos los pedidos.
- **Si el lugar no está en la lista:** elegí **+ No está en la lista: crear un lugar nuevo** y completá nombre, tipo, domicilio, localidad, provincia, contacto y el link de Google Maps.
- **Ubicación:** con el link de Google Maps el chofer llega directo y la plataforma calcula los kilómetros. En Google Maps, tocá el lugar, después **Compartir** y **Copiar vínculo**, y pegalo.
- **Si la ubicación cambió:** usá **¿Cambió la ubicación? Pegar el link nuevo**. Queda actualizada para los próximos pedidos.

## Modificar o cancelar un pedido
Mientras el pedido no tenga transporte asignado, lo podés cambiar:
- **Modificar:** abre el mismo formulario con los datos cargados. Cambiá lo que haga falta y guardá.
- **Cancelar pedido:** lo da de baja. Queda en la pestaña **Cancelados**.

Una vez asignado al transporte ya no aparecen esos botones. Si necesitás un cambio, pedíselo a Logística: ellos lo modifican y le avisan al transporte.

## Qué pasa después de pedir
1. Logística revisa el pedido y lo **confirma**.
2. Lo asigna a un **transporte**, que carga el chofer y el camión. El pedido pasa a **Programado** y ves esos datos en la tarjeta.
3. El día del viaje, el chofer marca cada parada. Ves cuándo cargó y cuándo entregó, y el pedido pasa a **En viaje** y después a **Finalizado**.

Cuando el transporte tiene tarifa cargada, la tarjeta muestra el **costo estimado del flete** (más IVA).

## Calculadora de fletes
Para saber cuánto puede costar un viaje antes de pedirlo:
1. En **Recorrido**, cargá dos o más puntos: plantas, lugares o links de Google Maps. El recorrido se arma en el orden en que los cargás (se reordena con ↑ ↓). Los km se calculan solos; si hace falta, escribilos en **Km a mano**.
2. En **Carga**, elegí el **tipo de equipo**, los kg (opcional) y la cantidad de camiones.
3. Tocá **Calcular flete**: ves el precio estimado más IVA y el total con IVA.

Es una referencia: el costo final depende del transporte asignado.

## Si algo no funciona
- **No encuentro un lugar:** buscalo por localidad. Si no está, crealo con **+ No está en la lista**.
- **No me deja enviar:** revisá el mensaje en rojo, que dice qué campo falta.
- **No puedo entrar:** pedí a Logística que revise tu usuario.
- **Algo para mejorar o que no anda bien:** dejalo en **Sugerencias**, en el menú.
`,
  },

  chofer: {
    titulo: "Instructivo del chofer",
    intro: "Tu transporte te manda un link por WhatsApp. Con ese link ves todo el viaje y marcás cuándo llegás y terminás en cada parada. No necesitás usuario ni instalar nada: se abre en el navegador del celular.",
    md: `
## Abrir el link
Tocá el link que te mandaron. Arriba ves:
- El número del viaje y su estado.
- La fecha de carga y la **hora en que tenés que presentarte**.
- El transporte, tu nombre, las patentes y el tipo de equipo.

Más abajo está el **recorrido en orden**: cada parada con su dirección, el botón **Ubicación en Maps**, el contacto con su teléfono y qué se carga o descarga ahí. Con **Ver recorrido en Google Maps** abrís el camino completo.

> Guardá el mensaje con el link: lo vas a usar durante todo el viaje.

![Link del chofer abierto](/ayuda/c01.jpg)

## Marcar cada parada
Cada parada tiene dos botones. Tocalos en el momento en que pasa cada cosa:

| Parada | Al llegar | Al terminar |
| Carga | **Llegué · espero para cargar** | **Ya cargué** |
| Descarga | **Llegué** | **Descargué** (con la foto del remito) |

Al marcar **Ya cargué** en la primera carga, el viaje queda "en viaje". Si te equivocaste, tocá **Deshacer** en esa parada y marcá de nuevo.

El celular puede pedirte permiso para usar tu ubicación. Si lo aceptás, queda registrado dónde estabas al marcar. Si no, se marca igual.

![Primera parada de carga con sus botones](/ayuda/c01_b.jpg)

## La foto del remito firmado
En cada descarga, sacá una foto del remito firmado por quien recibe la mercadería.
1. Pedí que firmen el remito con aclaración y fecha.
2. Tocá **Descargué**. Aparece el aviso "Antes de marcar, sacale una foto al remito firmado".
3. Tocá **Sacar foto**: se abre la cámara. Sacá la foto de forma que se lea completo y sin reflejos.
4. Cuando se sube la foto, la parada queda marcada como descargada.

Si la foto salió mal, tocá **Otra foto** en esa parada y sacá una nueva. Si en ese momento no podés sacarla, elegí **Marcar sin foto** y sacala después con **Foto del remito**. La foto le llega a Logística en el momento.

![Descarga marcada con la foto del remito](/ayuda/c02_b.jpg)

## Al terminar el viaje
Cuando marcás **Descargué** en la última parada, el viaje queda entregado. Desde ese momento el link muestra "Viaje entregado" y ya no se puede usar.

Si el link dice que no está activo antes de terminar, avisale a tu transporte: te pueden mandar uno nuevo.

![Mensaje Viaje entregado](/ayuda/c03_a.jpg)

## Consejos para el viaje
- Marcá cada cosa cuando pasa, no todo junto al final: Logística y el cliente siguen el viaje con esas marcas.
- Si no tenés señal, marcá apenas vuelva.
- Antes de salir, revisá la hora de presentación y la ubicación de la primera carga.
- Para cualquier problema en el camino, llamá al contacto de la parada o a tu transporte.
`,
  },
};

// Qué instructivo ve cada rol (los que todavía no tienen, muestran "en preparación")
export const INSTRUCTIVO_DE_ROL = { transportista: "transportista", solicitante: "solicitante" };
export const ROLES_INSTRUCTIVO = [["transportista", "Transporte"], ["chofer", "Chofer (link)"], ["solicitante", "Solicitante"], ["operador", "Planta"], ["logistica", "Logística"], ["consulta", "Consulta"]];

// Cartel "¿Primera vez?": se muestra una sola vez por usuario (en este navegador)
export const ayudaVista = (id) => { try { return !!localStorage.getItem(`ayuda_vista_${id}`); } catch { return true; } };
export const marcarAyudaVista = (id) => { try { localStorage.setItem(`ayuda_vista_${id}`, "1"); } catch { /* sin almacenamiento */ } };
