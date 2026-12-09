## Automatizaciones
- `conversiones_meta`: ahora corre cada hora (minuto 17, desde `/api/cron/follows`, junto con el origen de pauta; antes una vez al día). Le manda a Meta un Purchase con el VALOR TOTAL de la venta apenas entra el PRIMER ABONO (aunque falte saldo); en contraentrega, al DESPACHAR; no espera a que esté pagada o entregada. Las señales se leen de Gestión (`listar_abonos` y `listar_ventas`, solo leer). El evento lleva el teléfono cifrado (SHA-256 con 57), el valor en COP, la fecha y, si el chat vino de un anuncio, su ctwa_clid y los ids y nombres de campaña, conjunto y anuncio. Si Gestión no responde, el respaldo son los GANADO del CRM de la semana y solo se mandan si se conoce el total (por la `VentaDePauta` de esa cotización).

## Entidades
- `EventoDeConversion`: desde el cambio a «primer abono / despacho», `ventaDePautaId` guarda el CÓDIGO DE LA VENTA EN GESTIÓN (o `CRM:<cotización>` en el respaldo), no el id de una `VentaDePauta`; el nombre de la columna quedó de la primera versión. Sin migración.

## Qué no existe hoy
- `conversiones_meta_senales_gestion`: los nombres de los campos de Gestión para «contraentrega» y «despachada» (`contraentrega`, `forma_pago`, `fecha_despacho`, estado «DESPACHADA» + última actualización) se asumieron; no se confirmaron con datos reales. Si Gestión usa otros, las contraentregas no se avisan hasta ajustarlos en `comprasDeGestion`.

## Advertencias de operación
- `conversiones_meta_prueba`: antes de ponerlo en ACTIVO, correrlo en PRUEBA con una sola venta (código de «Probar eventos» en `meta-conversiones:codigo-prueba:<negocio>`) y revisar en el Administrador de eventos que salga la compra con su valor y el porcentaje de coincidencia. No cambia presupuestos ni toca campañas.
