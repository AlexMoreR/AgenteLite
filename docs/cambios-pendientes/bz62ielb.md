## Qué no existe hoy
- `kanban_excluye_equipo`: el Kanban y el Registro esconden al equipo: contactos con etiqueta EQUIPO, líneas propias, números de avisos y números agregados a mano en el menú de tres puntos. Siguen en Chats; no se borra nada.
- `kanban_tableros`: el Kanban tiene varios tableros: «Ventas» (siempre existe, no se borra, muestra a todas las clientas) y otros creados por los administradores, que muestran solo a las clientas con una etiqueta elegida (o a todas si no tienen etiqueta). Se elige con `?tablero=<id>` y lo ven todas las usuarias.

## Advertencias de operación
- `kanban_config`: la configuración del Kanban (columnas, ocultas, tableros y exclusiones) está en AppSetting con la clave `crm:kanban:config:<ws>` y solo la cambian dueño y administradores. Sin tabla nueva ni migración.
- `kanban_columna_oculta`: una columna oculta sigue contando en los totales y estadísticas; solo se esconde de la vista del tablero (la pantalla lo avisa debajo).
