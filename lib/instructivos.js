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

**Viaje compartido (🔗):** a veces dos o más pedidos van en el mismo camión (por ejemplo, una orden de un cliente y un traslado). Los ves con **🔗 con** y el número del otro pedido. Lo que respondas o la unidad que cargues en uno vale para todos. El link del chofer es **uno solo para todo el viaje**, con las paradas en orden.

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
- **No puedo entrar u olvidé la contraseña:** pedí al administrador una clave nueva. Al entrar con ella, la plataforma te pide que elijas la tuya.
- **Cambiar mi contraseña:** en el menú, abajo, tocá **Cambiar contraseña**.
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

  operador: {
    titulo: "Instructivo de despacho de planta",
    intro: "Cómo despachar una orden de carga, emitir e imprimir el remito, cargar el conforme de salida, recibir traslados y consultar el stock de tu planta.",
    md: `
> **Regla de oro:** la planta despacha lo que dice la orden de carga. Si algo no coincide (lote, material, cantidad, faltante o sobrante de stock), no lo resuelvas en el sistema: avisale a Logística para que lo corrija y después remitís.

## La pantalla y el menú
Entrás con tu usuario y contraseña. Funciona en la computadora y en el celular.
- **Nuevo remito:** emitir remitos (clientes y traslados).
- **Órdenes de carga:** las órdenes de tu planta, y la pestaña **Pedidos internos** con lo que Logística te asignó para cargar.
- **Traslados:** lo que te envían otras plantas.
- **Conformes:** adjuntar el conforme de salida.
- **Historial:** todos los remitos emitidos.
- **Stock**, **Talonarios** y **COT**.
- **Instructivo** y **Sugerencias**, al final del menú.

Los números en ámbar al lado del menú son pendientes: traslados por recibir, conformes por cargar, talonarios por confirmar.

La franja de arriba dice **Trabajando en**: la planta y el punto de venta con los que vas a emitir (azul = Stine Seed, verde = MS Technologies). Mirala antes de emitir. Si tenés más de una planta, la cambiás ahí. **Ver Todo / Soja / Maíz** filtra todas las pantallas.

![Lista de órdenes de carga de la planta|ancho](/ayuda/p_02_ordenes_lista.jpg)

## El circuito de un despacho
1. **Orden:** Logística sube la orden de carga. La ves en Órdenes de carga.
2. **Camión:** Logística asigna el transporte. Apenas lo asigna ya lo ves en la orden: "🚚 TRANSPORTE · asignado, sin confirmar", después "confirmado, falta la unidad" y, cuando el transporte carga el camión, "🚚 TRANSPORTE · patente".
3. **Remito:** Despachar → Nuevo remito precargado → imprimir en el talonario.
4. **Conforme:** sale el camión, foto o PDF de los remitos firmados.
5. **COT:** si la orden sale, llega o pasa por Buenos Aires, para todos sus remitos; la plataforma lo pide sola a ARBA.

Lo que hace el sistema solo: al registrar el remito descuenta el stock del lote y baja el saldo de la orden; controla que el número sea el siguiente del talonario y que el CAI esté vigente; solo deja remitir lotes aprobados por calidad.

Lo que la planta **no** hace: no crea ni modifica órdenes; no ajusta el stock; no cambia el material ni el lote de un renglón (solo puede remitir menos cantidad, nunca más); no remite semilla sin orden ni hace traslados sin orden de traslado.

## Órdenes de carga
Ves las órdenes de tu planta con lo pedido, lo remitido y el saldo.
- **Despacho a clientes / Traslados entre plantas / Pedidos internos:** las tres pestañas.
- Filtrá por estado, por **Carga prevista desde / hasta**, o buscá por número, cliente, producto o lote.
- Etiquetas: Pendiente, Carga HOY o vencida, el transporte asignado (🚚) y 📎 falta conforme de salida.

Dentro de la orden:
- **Camión de la orden:** transporte, chofer y patentes.
- **Conforme de salida:** qué remitos todavía no lo tienen.
- **Despachar:** un botón por cliente y destino. Abre Nuevo remito con todo precargado.
- **Renglones:** están en el orden en que se carga el camión. El renglón 1 es el último destino: se carga primero, contra el pecho del camión.
- **Descargar PDF** imprime la orden con totales de unidades, kg y pallets aproximados.

![Orden abierta con el camión, el conforme y los botones Despachar|ancho](/ayuda/p_03_orden_detalle.jpg)

## Emitir un remito
Desde la orden tocá **Despachar**, o entrá a **Nuevo remito** y elegí la orden.
1. **Origen:** modalidad (OC · Soja, OC · Maíz, Genérico o Traslado) y la orden + cliente. Se completan destinatario, mercadería, lotes y cantidades pendientes.
2. **Datos del remito:** el número es el de la hoja del talonario. **Usar el siguiente** lo completa. Verificá que la hoja que ponés en la impresora tenga ese número.
3. **Destinatario:** viene de la orden. Si hay un error, avisale a Logística.
4. **Transporte:** si la orden tiene camión, ya viene cargado. Si no, buscá el transporte y el chofer. Si Logística marcó en la orden que **retira el cliente**, aparece un aviso: cargá igual el transporte con el que viene (nombre y CUIT, va al COT), el chofer y la patente; tenés los atajos **El transporte es el mismo chofer** y **El transporte es el cliente (camión propio)**. En el remito sale "RETIRA CLIENTE" en las observaciones.
5. **Mercadería:** producto y lote vienen de la orden y no se cambian. Podés bajar la cantidad (el resto queda como saldo), no subirla. En soja se cargan los precintos de cada big bag.
6. **Totales y observaciones:** se calculan solos.

![Paso Origen|ancho](/ayuda/p_04a_origen.jpg)
![Paso Transporte|ancho](/ayuda/p_04c_transporte.jpg)
![Paso Mercadería|ancho](/ayuda/p_04d_mercaderia.jpg)

### Remito genérico
Para lo que no sale de una orden de semilla (insumos, packaging, granos). Escribís cada fila: cantidad, unidad, descripción, **Kg unitario** y **Kgs (total)**. Si cargás el kg unitario, el total se calcula solo (cantidad × unitario); si preferís, escribí el total directo. El genérico no descuenta stock.

## Vista previa, COT e impresión
1. Tocá **Vista previa** al final del formulario y revisá los datos sobre el boceto del formulario.
2. Poné en la impresora la hoja del talonario con el número correcto y elegí las copias.
3. Tocá **Registrar e imprimir**. El remito queda registrado y se descuenta el stock.
4. Si la orden tiene algún origen o destino en Buenos Aires, o el viaje pasa por Buenos Aires, la plataforma **pide el COT a ARBA** para **todos los remitos de la orden** (también los de clientes de otras provincias) y lo imprime en el remito. Si nadie definió si el camión pasa por Buenos Aires, al registrar te lo pregunta: tu respuesta vale para toda la orden. Si ARBA no responde, el remito queda pendiente en **COT** para pedirlo de nuevo.
5. Si la impresión no salió bien, usá **Imprimir de nuevo**. Para el siguiente cliente, **Nuevo remito**.

Si los datos salen corridos en la hoja, usá **Ajustar posición de impresión** debajo de la vista previa (queda guardado para esa computadora).

> Una vez registrado, el número del talonario queda usado. Si te equivocaste, el remito se anula desde Historial; no se borra.

![Vista previa del remito sobre el formulario|ancho](/ayuda/p_05_vista_previa.jpg)

## Conforme de salida
Cuando sale el camión, se adjunta la foto o el PDF de los remitos firmados de esa orden.
1. Entrá a **Conformes** (desde el celular o la PC).
2. En **Pendientes** aparece cada orden con los remitos que todavía no tienen conforme.
3. **📷 Sacar foto** abre la cámara (una foto por hoja), o **Adjuntar foto o PDF** para elegir archivos.
4. La tarjeta queda en verde. Con el 📎 abrís el archivo para revisarlo.

Un solo PDF por orden con todos sus remitos alcanza. Si subiste un archivo equivocado, lo podés borrar el mismo día. Una orden no se puede cerrar hasta que todos sus remitos tengan el conforme.

![Conformes desde el celular](/ayuda/p_06_conformes_celular.jpg)

## Traslados entre plantas
**Enviar:** Nuevo remito → modalidad **Traslado entre plantas** → elegí la orden de traslado (la crea Logística). Se completan destino, lotes y cantidades; seguí los mismos pasos e imprimí. La mercadería queda en tránsito hasta que la planta de destino confirme.

**Recibir:** menú **Traslados** → **Por recibir**. Controlá lo que llegó contra el remito y tocá **Confirmar recepción**. Si llegó distinto, corregí la cantidad y explicá el motivo. Si no corresponde, **Rechazar…** con el motivo: todo vuelve al origen.

![Traslados por recibir|ancho](/ayuda/p_07_traslados.jpg)

## Pedidos internos
En **Órdenes de carga → Pedidos internos** ves los movimientos de las áreas que Logística asignó a tu planta para preparar la carga y hacer el remito. Cada uno muestra la fecha y hora de carga, el recorrido, qué se carga, el transporte y el camión. Se ven desde que Logística los confirma hasta que se entregan.

## Stock de la planta
- **Stock:** lo que hay físicamente. **Comprometido:** lo que ya está en órdenes pendientes. **Disponible:** stock menos comprometido.
- Tocá un producto para ver sus lotes. Filtrá por soja / maíz y por estado de calidad.
- **Mercadería en tránsito:** traslados que vienen a tu planta y todavía no confirmaste.
- **Planilla de recuento:** Descargar PDF o Excel para contar el stock físico.

> La planta no ajusta stock: si en el recuento hay faltantes, sobrantes, roturas o bolsas dañadas, avisale a Logística con producto, lote y cantidad.

![Stock por lote de la planta|ancho](/ayuda/p_08_stock.jpg)

## Talonarios
- Cada talonario muestra el rango de números, el CAI y su vencimiento, y cuántos números quedan.
- Cuando recibís un talonario nuevo, tocá **Confirmar recepción**.
- Si se pierde o se daña, **Reportar pérdida…** con el detalle.
- Si quedan pocos números, el sistema avisa "pedí el próximo talonario": avisale a Logística con tiempo.
- Si un número quedó sin usar (hoja dañada, error de impresión), tocá **Ver y justificar** y elegí el motivo.

![Talonarios de la planta|ancho](/ayuda/p_09_talonarios.jpg)

## Historial de remitos
- Buscá por cliente, número, chofer, transporte, lote o precinto, y filtrá por fechas o estado.
- Abrí un remito para ver el detalle. **Reimprimir** vuelve a imprimir el mismo remito.
- **Anular…** si se emitió por error: pide el motivo y devuelve el stock y el saldo de la orden. El número queda anulado.
- **Exportar Excel** descarga la lista filtrada.

![Historial con un remito abierto|ancho](/ayuda/p_10b_historial_detalle.jpg)

## COT (ARBA)
La ley pide COT para toda la mercadería que sale, entra o pasa por la provincia de Buenos Aires (no CABA). Por eso, si la orden tiene algún origen o destino en Buenos Aires, o el camión pasa por la provincia, llevan COT todos los remitos de esa orden. Normalmente la plataforma lo pide sola al registrar el remito. Si ARBA no lo otorga, el remito queda como **COT pendiente** en el menú **COT**: corregí lo que falte y pedilo de nuevo con **Archivo ARBA → Pedir COT a ARBA**, y después reimprimí.

![Pantalla COT|ancho](/ayuda/p_11_cot.jpg)

## Mensajes frecuentes y qué hacer
| Mensaje o situación | Qué hacer |
| "Desde la planta no se puede cambiar el material ni el lote de la orden" | Avisale a Logística para que corrija la orden y después remitís. |
| "La orden no tiene lote asignado…" | No se puede remitir hasta que Logística cargue el lote. |
| Quiero remitir más de lo que dice la orden | No se puede: avisale a Logística para que amplíe la orden. |
| El lote no está aprobado por calidad | No se puede despachar. Consultá con Logística o Calidad. |
| "Desde la planta no se ajusta el stock" | Informá la novedad (producto, lote, cantidad y motivo) a Logística. |
| No aparece la orden en Nuevo remito | Revisá la planta (franja de arriba), la modalidad (Soja / Maíz) y que la orden tenga saldo. |
| "Ese número de remito ya fue registrado" | Revisá la hoja del talonario y usá el número que corresponda. |
| El chofer no tiene CUIL | En "+ Agregar chofer nuevo…" marcá **Solo tengo el DNI**. |
| "No se puede cerrar la orden: falta el conforme de salida" | Adjuntá la foto o el PDF en Conformes. |
| Se imprimió mal o salió corrido | **Imprimir de nuevo** o **Reimprimir**, y si hace falta **Ajustar posición de impresión**. Si la hoja quedó inutilizada, justificá el número en Talonarios. |
| Emití un remito por error | Historial → abrí el remito → **Anular…** con el motivo. |

Ante cualquier duda, comunicate con Logística: es preferible frenar un despacho y consultar antes que corregir después. Si algo se puede mejorar, dejalo en **Sugerencias**.
`,
  },
  logistica: {
    titulo: "Instructivo de Logística",
    intro: "Cómo cargar y gestionar las órdenes de carga, pedir las unidades a los transportes, atender los pedidos internos de las áreas, controlar stock y calidad, y seguir los despachos, los conformes y los movimientos de todas las plantas.",
    md: `
> **El rol de Logística:** las plantas despachan exactamente lo que dice la orden de carga y no pueden ajustar stock. Por eso todas las correcciones pasan por Logística: lotes de la orden, cantidades, camiones, novedades de stock y calidad.

## Qué puede hacer Logística
- Subir y editar órdenes de carga y de traslado; asignar lote y cantidad; cerrar, reabrir y anular órdenes.
- Pedir las unidades: asignar el transporte, avisarle y seguir el viaje.
- Confirmar los pedidos internos de las áreas y asignarles transporte y planta.
- Ajustar stock (con motivo) y cambiar el estado de calidad de los lotes.
- Ver todas las plantas, despachos, conformes y movimientos; cargar facturas de transporte; reimprimir remitos.
- Usar la calculadora de fletes.

Lo hace el **administrador**: emitir y anular remitos, cargar stock inicial, talonarios, usuarios, plantas, precios, tarifas, editar movimientos y graneles.

El selector **Ver Todo / Soja / Maíz** de la franja de arriba filtra todas las pantallas.

## Inicio
Es el stock de todas las plantas y lo que necesita atención.
- **Avisos** (arriba): lotes en pre inspección o no aprobados con stock, unidades dañadas, conformes de salida pendientes y remitos con COT pendiente. Tocá **Ver** para ir al detalle.
- **Totales:** unidades, kg, lotes, plantas con stock y lo que está en tránsito entre plantas.
- Total por producto y stock por planta. **Exportar a Excel** descarga el stock completo.

> Rutina sugerida: mirá Inicio a primera hora y resolvé los avisos antes de que las plantas empiecen a despachar.

![Inicio de Logística|ancho](/ayuda/l_01_pantalla.jpg)

## Órdenes de carga
**Subir una orden desde Excel:** en Despacho a clientes, **Cargar orden desde Excel** (.xlsx o .xlsb). El sistema detecta soja o maíz, el número, la fecha de carga y los pallets. Cada renglón va a la planta por el nombre del depósito; si no coincide, te pide elegirla. Revisá la vista previa y guardá. También: **+ Nueva orden a mano** y **Vincular renglones de remitos sin orden**.

**Gestionar una orden:**
- **Fecha prevista de carga:** da los avisos "Carga HOY" o "vencida", y sirve para el filtro **Carga prevista desde / hasta**.
- **Editar un renglón:** cambiar lote, cantidad, cliente o destino (así se resuelve cuando la planta avisa que el lote no coincide). **Duplicar** divide un renglón en dos lotes; **Quitar** lo elimina.
- **Retira el cliente:** se marca en la orden; la planta ve el aviso y carga el transporte con el que viene. El viaje queda sin costo de flete.
- **Cerrar orden** da por terminado el saldo (no se puede si falta algún conforme). **Reabrir**, **Anular…** con motivo, **Eliminar** solo si no tiene nada remitido.
- **Ver cambios:** quién modificó qué.

> Los renglones respetan el orden del Excel: el renglón 1 es el último destino (se carga primero).

![Órdenes de carga de todas las plantas|ancho](/ayuda/l_02_ordenes_lista.jpg)

## Pedidos de unidad
Menú **Pedidos de unidad**. Junta las órdenes de clientes, los traslados y los pedidos internos que necesitan camión. Pestañas: **Por confirmar (internos)**, **Sin asignar**, **Esperando respuesta**, **Programado (con unidad)** y **En ejecución**.

1. **Asignar:** abrí el pedido, elegí el transporte y tocá **Asignar**. Los transportes están agrupados en **Con portal** (aceptan y cargan la unidad ellos) y **Sin portal** (cargás vos chofer y camión en el mismo momento).
2. **Avisar:** **Avisar por Outlook** (o Outlook web) arma el correo para el transporte. No se manda nada automático.
3. El transporte **acepta** y carga la unidad desde su portal. Si rechaza, ves el motivo y asignás otro.
4. **Link para el chofer:** se genera desde el pedido para mandarlo por WhatsApp. Con el link el chofer marca cada parada y saca la foto del remito.
5. Seguís el viaje parada por parada, con la última novedad en la lista.

**Viaje compartido:** si dos o más pedidos van en el mismo camión (por ejemplo, una orden de maíz y un traslado), tildalos y tocá **🔗 Unir en un viaje**. Se puede antes o después de asignar. Desde ahí, lo que hagas en uno (asignar, reasignar, cargar la unidad; y lo que responda el transporte) se copia a los demás. Al unir, hay que volver a avisarle al transporte en cada pedido; el correo dice con qué otro pedido va. El chofer recibe **un solo link** con todas las paradas mezcladas en orden de ruta (las cargas en el mismo depósito se juntan); abrí un pedido del viaje → **Recorrido del viaje** para ver y cambiar el orden con ↑↓ y **Guardar orden** (si ya estaba avisado, queda para reavisar). En **Movimientos** la tarifa se calcula una vez para todo el viaje (km del recorrido completo, aforo con los kg de todo el camión) y a cada pedido le toca la parte de sus kg remitidos (si todavía no tiene remito, los pedidos): 600 y 400 bolsas iguales → 0,6 y 0,4. El N° (parte del viaje) se puede editar. Si una orden del viaje lleva COT, lo llevan todas. Para deshacerlo, abrí uno y tocá **Separar**.

Desde que asignás el transporte, **la planta ya lo ve** en su orden. Si cambiás algo del viaje después de avisar, el pedido queda para **reavisar** al transporte. **Desestimar** sirve para órdenes que no se piden por la plataforma (por ejemplo, ya asignadas por fuera).

![Pedidos de unidad|ancho](/ayuda/l_pedidos.jpg)

## Pedidos internos
Los piden las áreas (solicitantes). En **Pedidos de unidad → Por confirmar (internos)**:
- Revisá el pedido y tocá **Confirmar** (o confirmá varios juntos).
- Asignale el transporte como a cualquier pedido y, si sale de una planta, la **planta que carga**: la ve en Órdenes de carga → Pedidos internos.
- Se pueden **modificar** (incluido el orden de las paradas) y **cancelar** con motivo.
- **+ Pedido interno** abre el formulario para cargar un pedido vos mismo.

## Órdenes de traslado
La planta solo traslada desde una orden de traslado. En **Órdenes de carga → Traslados entre plantas → + Nueva orden de traslado**: origen, destino, fecha prevista, y cada lote con su cantidad y prioridad (1 = más urgente). También se puede subir desde Excel. La mercadería queda en tránsito hasta que la planta de destino confirma la recepción.

## Stock y ajustes
Elegí la planta arriba (azul = Stine, verde = MS Technologies). **Stock**, **Comprometido** y **Disponible**, con filtros por soja / maíz y calidad, y planilla de recuento en PDF o Excel.

**Acciones de un lote:**
- **Ver movimientos:** ingresos, remitos, traslados y ajustes.
- **Ajustar stock:** sumar o restar con motivo. Así se cargan las novedades que informan las plantas.
- **Calidad y bolsas dañadas · peso y calibre.**

![Stock con el menú Acciones de un lote|ancho](/ayuda/l_15_stock_acciones.jpg)

## Calidad
Estados: **Aprobado calidad**, **Pre inspección**, **Pre inspección c/datos** y **No aprobado calidad**. Valen para el lote en todas las plantas. Solo los aprobados se remiten a clientes (los traslados sí se permiten). Cambio masivo: tildá varios lotes, **Pasar a…** y **Aplicar**.

![Calidad de los lotes|ancho](/ayuda/l_13_calidad.jpg)

## Movimientos y facturas de transporte
Menú **Movimientos**: un renglón por viaje (órdenes, traslados y pedidos internos), con recorrido, transporte, datos contables, estado y costo del flete. Vista **Lista** o **Planilla** (como el Excel), filtros y **Exportar Excel**.
- **Kg enviados / descargados / diferencia:** los kg descargados los carga el transporte al entregar o el administrador.
- **Cargar una factura para varios viajes:** filtrá por transporte, tildá los viajes, completá **N° factura** y **Aprobación** y tocá **Aplicar**.
- **Un viaje solo:** abrí el detalle → **Tarifa y facturación** → **Factura del transporte**, con el facturado (con **= est.** copiás el estimado) y **Guardar factura**.
- Si facturó distinto y aceptás la diferencia, **Ok** con el importe facturado; si no, **Rechazada**.

![Movimientos|ancho](/ayuda/l_movimientos.jpg)

## Calculadora de fletes
Recorrido (plantas, lugares o links de Maps, en orden), tipo de equipo, kg y camiones → precio estimado más IVA, con el detalle de la tarifa usada. Los equipos y sus tarifas los define el administrador.

## Despachos y conformes
- **Despachos:** tablero del período (unidades, kg, remitos, clientes, despacho por día, top clientes y variedades, traslados y avance de órdenes).
- **Conformes de salida:** pendientes por orden y planta. Logística también puede adjuntar el archivo (por ejemplo, si la planta lo mandó por correo).

![Tablero de despachos|ancho](/ayuda/l_12_despachos.jpg)

## Historial, Talonarios y COT
- **Historial:** buscá y reimprimí remitos. Logística no anula: lo hace la planta o el administrador.
- **Talonarios:** consulta de todas las plantas; si una planta tiene 5 números o menos, coordiná el próximo con el administrador.
- **COT:** remitos con COT pendiente y los otorgados. Si una orden tiene algún origen o destino en Buenos Aires, todos sus remitos llevan COT. Si no, en la orden abierta definís **¿El viaje pasa por la provincia de Buenos Aires?** (Sí / No); si queda sin definir, se le pregunta a la planta al remitir.

## Avisos frecuentes de las plantas
| La planta dice… | Qué hace Logística |
| "No me deja cambiar el lote / el material" | Editá el renglón con el lote correcto (o dividilo con Duplicar). |
| "La orden no tiene lote asignado" | Editá el renglón y asigná el lote. |
| "Necesito remitir más de lo que dice la orden" | Editá la cantidad del renglón o agregá una línea. |
| "El lote no está aprobado por calidad" | Verificá con Calidad y, si corresponde, pasalo a Aprobado. |
| Faltante, sobrante o rotura en el recuento | Stock → Acciones del lote → **Ajustar stock**, con el motivo. |
| "No me aparece la orden" | Revisá la planta del renglón, que esté activa y con saldo. |
| "Tengo que mandar mercadería a otra planta" | Creá una orden de traslado. |
| "No sé qué transporte viene" | Asignalo en Pedidos de unidad: la planta lo ve en la orden apenas lo asignás. |
| "No puedo cerrar la orden" | Falta el conforme de salida de algún remito. |
| "Me quedan pocos remitos del talonario" | Coordiná el próximo talonario con el administrador. |
`,
  },

  consulta: {
    titulo: "Instructivo de Consultas",
    intro: "Cómo consultar el stock de todas las plantas, el avance de las órdenes de carga, los despachos, los movimientos, los traslados y los remitos emitidos. Este rol solo consulta: no modifica datos.",
    md: `
> Ves la información de todas las plantas pero no podés emitir, editar ni borrar nada. Si ves un dato que no es correcto, avisale a Logística.

## La pantalla y el selector Soja / Maíz
- **Inicio:** stock de todas las plantas y avisos.
- **Órdenes de carga:** pedido, remitido y saldo.
- **Traslados**, **Conformes**, **Historial**, **Stock**, **Calidad**, **Talonarios** y **COT**.
- **Despachos** y **Movimientos**, en Análisis.
- **Instructivo** y **Sugerencias**, al final del menú.

**Ver Todo / Soja / Maíz** (arriba a la derecha) filtra todas las pantallas a la vez. El botón ‹ junto al logo pliega el menú; en el celular, el menú está en ☰.

![Inicio|ancho](/ayuda/l_01_pantalla.jpg)

## Inicio
- **Avisos:** lotes en pre inspección o no aprobados, unidades dañadas, conformes de salida pendientes y COT pendientes.
- **Totales:** unidades, kg, lotes y plantas con stock, y lo que viaja entre plantas (en tránsito).
- Total por producto y detalle por planta. Buscá por producto o lote; **Exportar a Excel** descarga todo el stock.

> La mercadería en tránsito se suma a la planta de destino cuando esta confirma la recepción.

## Stock por planta
- Elegí la planta con los botones (azul = Stine Seed, verde = MS Technologies).
- **Stock:** lo que hay. **Comprometido:** lo que está en órdenes pendientes. **Disponible:** stock menos comprometido.
- Tocá un producto para ver sus lotes, con estado de calidad y, en maíz, calibre y kg por bolsa.
- **Planilla de recuento** en PDF o Excel.

![Stock por lote|ancho](/ayuda/l_08_stock.jpg)

## Órdenes de carga
- Despacho a clientes y Traslados entre plantas. Filtrá por planta, estado, **carga prevista desde / hasta**, o buscá por número, cliente, producto o lote.
- Cada orden muestra **Pedido · Remitido · Saldo** y una barra de avance. Etiquetas: carga HOY o vencida, el transporte asignado (🚚) y "falta conforme".
- Abrí la orden para ver cada renglón: planta, cliente, producto, lote y qué remitos lo despacharon. **Descargar PDF** baja la orden.

![Órdenes de carga|ancho](/ayuda/l_02_ordenes_lista.jpg)

## Despachos
Elegí el período y la planta. Unidades y kg a clientes, remitos, clientes atendidos, despacho por día, top clientes y variedades, traslados y avance de las órdenes activas.

![Tablero de despachos|ancho](/ayuda/l_12_despachos.jpg)

## Movimientos
Un renglón por viaje (órdenes, traslados y pedidos internos): fecha, recorrido, mercadería, transporte, datos contables y estado. Vista **Lista** o **Planilla** (como el Excel de movimientos) y **Exportar Excel**. Los importes de fletes no se muestran en este rol.

## Historial, Traslados, Conformes, Talonarios y COT
- **Historial:** buscá por cliente, número, chofer, transporte, lote o precinto; abrí un remito para ver el detalle. **Exportar Excel** descarga la lista.
- **Traslados:** qué salió, desde dónde, hacia dónde y si ya lo confirmó la planta de destino.
- **Conformes:** qué órdenes todavía no tienen el conforme de salida; en Cargados, con 📎 abrís el archivo.
- **Talonarios:** activos por planta, números disponibles, vencimiento del CAI y avisos.
- **COT:** remitos con origen o destino en Buenos Aires y su COT de ARBA.

## Preguntas frecuentes
| Quiero saber… | Dónde lo veo |
| Cuánto stock hay de una variedad en total | Inicio → Total por producto (o buscá la variedad). |
| Cuánto hay disponible en una planta | Stock → elegí la planta → columna Disponible. |
| Si una orden ya salió | Órdenes de carga → buscá el número → Remitido y Saldo. |
| Qué transporte lleva una orden | Órdenes de carga → la etiqueta 🚚, o abrí la orden. |
| Qué se le despachó a un cliente | Historial → buscá el cliente; o Despachos → Top clientes. |
| Cuánto se despachó en el mes | Despachos → Este mes. |
| Qué lote se le mandó a un cliente | Historial → abrí el remito → renglones con lote. |
| Qué hay viajando entre plantas | Inicio → En tránsito, o Traslados. |
| Un dato no coincide | Avisale a Logística, o dejalo en **Sugerencias**. |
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
export const INSTRUCTIVO_DE_ROL = { transportista: "transportista", solicitante: "solicitante", operador: "operador", logistica: "logistica", consulta: "consulta" };
export const ROLES_INSTRUCTIVO = [["transportista", "Transporte"], ["chofer", "Chofer (link)"], ["solicitante", "Solicitante"], ["operador", "Planta"], ["logistica", "Logística"], ["consulta", "Consulta"]];

// Cartel "¿Primera vez?": se muestra una sola vez por usuario (en este navegador)
export const ayudaVista = (id) => { try { return !!localStorage.getItem(`ayuda_vista_${id}`); } catch { return true; } };
export const marcarAyudaVista = (id) => { try { localStorage.setItem(`ayuda_vista_${id}`, "1"); } catch { /* sin almacenamiento */ } };
