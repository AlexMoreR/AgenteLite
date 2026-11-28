## Módulos
- `tablero-ia`: (28-nov-2026) el botón «Features» del inicio de Espacio se llama **Desarrollos** y abre como **tabla**: una fila por desarrollo de lo que cuelga del Área Features (código, nombre, estado, sistema, área y prioridad), con los mismos filtros; «Tablero» deja las columnas por estado. Tocar uno abre su ficha de siempre, con sus acciones.

## Advertencias de operación
- `desarrollos_un_solo_lugar`: desde el 28-nov-2026 una **Idea** con repo `gestion` o `aizencrm` creada en Empresa Magilus también cae sola dentro de Features (antes solo la Tarea), y ahí Features Solas la vuelve Tarea y se construye sola. La regla que lee la IA (`REGLA_TAREAS_EN_FEATURES`) pide que todo pedido de desarrollo de cualquier área (SEO, ventas, marketing, Ingrid, otros agentes) se cree como Tarea en Features. Una Idea sin repo sigue quedando donde se pidió.
