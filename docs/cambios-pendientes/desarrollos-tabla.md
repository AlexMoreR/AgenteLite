## Módulos
- `tablero-ia`: (28-nov-2026) el botón «Features» del inicio de Espacio se llama **Desarrollos** y abre como **tabla**: una fila por desarrollo de lo que cuelga del Área Features (código, nombre, estado, área y prioridad), con los mismos filtros; «Tablero» deja las columnas por estado. Tocar uno abre su ficha de siempre, con sus acciones.

## Advertencias de operación
- `desarrollos_un_solo_lugar`: desde el 28-nov-2026 una **Idea** con repo `gestion` o `aizencrm` creada en Empresa Magilus también cae sola dentro de Features (antes solo la Tarea), y ahí Features Solas la vuelve Tarea y se construye sola. La regla que lee la IA (`REGLA_TAREAS_EN_FEATURES`) pide que todo pedido de desarrollo de cualquier área (SEO, ventas, marketing, Ingrid, otros agentes) se cree como Tarea en Features. Una Idea sin repo sigue quedando donde se pidió.

- `desarrollos_cinco_estados`: (28-nov-2026) la tabla Desarrollos muestra solo 5 estados: En fila (Idea, Por aprobar, Aprobado), En curso (Planeando, Plan listo, En curso, Subiendo), Por revisar, Hecho y Error (Error y Fallido). Es solo la vista: el Coordinador sigue con sus 12 estados y el modo Tablero con sus 10 columnas.

- `desarrollos_orden`: (28-nov-2026) la tabla Desarrollos ordena primero lo que el Coordinador está trabajando ahora (En curso girando), después En curso esperando, Por revisar, Error y En fila. Lo Hecho no se muestra salvo con Filtros → Estado → Hecho. El botón cuadrado (⊞) también lleva a «Coordinador en vivo».

- `area_desarrollos`: (28-nov-2026) el Área T-736 del espacio Empresa Magilus se llama **Desarrollos** (antes Features). El código y el Coordinador la reconocen por su id y su número, no por el nombre. La regla que lee Claude dice «dentro del Área Desarrollos (T-736, antes llamada Features)»; los textos internos del historial y del código siguen diciendo Features.
