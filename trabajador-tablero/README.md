# Trabajador del Tablero IA

Es el programa que **ejecuta las tareas aprobadas** del Tablero IA (fase 2). Corre en el PC
**aizen1** (siempre encendido), nunca en el servidor de producción. Cada minuto le pregunta al CRM,
por HTTPS, si hay algo que hacer. No abre puertos ni necesita webhook.

Usa el `claude` que ya está logueado en ese PC (la suscripción de Alexander) para planear y revisar, y
`codex` (la sesión de ChatGPT Plus) para construir (ver "Motores"). Solo trabaja tarjetas del negocio de su clave.

## Qué hace con una tarjeta

Solo toma tarjetas de un tipo **con aprobación** (como Tarea) que tengan **repo** (`gestion` o
`aizencrm`). Varias a la vez (ver "En paralelo").

| La tarjeta está | El trabajador | Queda |
|---|---|---|
| APROBADO | Escribe un **plan** en lenguaje sencillo (`claude -p --permission-mode plan`), sin cambiar nada. | PLAN_LISTO |
| PLAN_APROBADO | En una rama `tablero/<id>-<nombre>` desde `origin/main`: Claude **construye** el plan (puede editar, no puede hacer push). Después el trabajador, él mismo: hace el commit, marca las **zonas protegidas** que toca, corre tsc / build / pruebas, compara el **lint** con el de main (solo cuentan errores nuevos), **ensaya la migración** si hay una nueva (PGlite y producción dentro de `BEGIN … ROLLBACK`) y **sube solo la rama**. | SUBIENDO (sube sola) o POR_REVISAR (espera el sí) |
| SUBIENDO | Rebase de la rama sobre `origin/main`. Si `main` no cambió desde que se construyó, no vuelve a compilar; si cambió, verifica y ensaya otra vez. **Push a main**, espera el CI (`gh run watch`) y comprueba que `/api/version` diga el commit nuevo. | HECHO (con el commit y su link) |

### Un solo sí (1 y 2 de noviembre de 2026)

El dueño dice **un solo sí**: el de la tarea (en la pantalla o por voz). Después de ese sí nada vuelve a esperar un
"sí final": el plan pasa solo, se construye, se prueba y sube solo a producción.

- **Preguntas abiertas del plan** (2-nov-2026, `lib/preguntas-abiertas.mjs`): cada pregunta de la sección
  `PREGUNTAS ABIERTAS:` trae su opción recomendada en la misma línea (`- ¿A o B? Recomendada: A`). El plan ya **no**
  recibe `APROBAR PLAN: ESPERA TU SÍ` por eso: el Coordinador sigue con la recomendada (si no la trae, con la primera
  opción escrita, y lo anota así; si no hay opciones, con lo que dice el plan), deja arriba del plan la nota
  "Seguí con la opción recomendada: A (pregunta: ¿A o B?)" (queda en el historial de la tarjeta y quien construye la lee)
  y le manda al dueño **UN aviso de una línea** que solo informa ("Solo para que sepas: … No tienes que responder.").
  Construir tampoco frena por preguntas (ya no existe `frenarPlanConPreguntas`). Quien construye recibe esas opciones en
  el bloque "Decisiones ya tomadas (aplícalas, no las vuelvas a preguntar)" (`promptDeConstruir`), salvo las de cambio de
  repo, que resuelve el Coordinador (abajo).
- **Cambio de repo automático** (27-nov-2026, «nunca construir en el repo equivocado»): si lo pedido vive en el otro repo
  (aizencrm ↔ gestion), el Coordinador llama `/cambiar-repo`: la tarjeta pasa al otro repo y vuelve a APROBADO para
  planearla allá, sin construir, sin ERROR, sin reparación y sin gastar intento. Lo disparan:
  - en el plan (`planear`, `otroRepoDelPlan`): la línea `OTRO_REPO: <gestion|aizencrm> — motivo` (la pide el prompt del
    plan), un `NECESITO: decisión pasar la tarjeta a Gestion` (`repoDelNecesito`), una pregunta abierta cuya
    recomendada es "pasar/mover (la tarjeta) a(l repo) Gestion|aizencrm" (`repoDeLaRecomendada`) o una frase como
    "solo existe en el repo Gestion". En esos casos **no** se manda el plan ni el aviso «necesita»;
  - antes de construir: los archivos que el plan da por existentes no están en el repo de la tarjeta y sí en el otro
    (`revisarArchivosDelRepo`; si no están en ninguno, solo se vuelve a planear), o la recomendada que eligió el
    Coordinador para una pregunta abierta es pasar al otro repo;
  - cuando Claude «no cambió ningún archivo» y los archivos del plan son del otro repo.

  El CRM deja cambiar el repo **2 veces** por tarjeta (después contesta 409) y el Coordinador tampoco lo intenta tras 2
  intentos `repo_equivocado`: ahí sigue el camino de siempre (plan, aviso o reparación). Con un CRM viejo (404) también.
  **No se avisa por WhatsApp**: queda en la bitácora de incidentes (`repo_equivocado` → `cambio_de_repo`) y en el
  historial de la tarjeta.
- **Lo que sigue esperando al dueño**: el gasto en Meta Ads (presupuesto, activar campañas) sin su sí, un `NECESITO:`
  real del agente (clave, acceso o decisión que solo él da), el dinero de Gestión en una tarea que nadie aprobó a mano y
  una migración destructiva.
- **Cada repositorio sube solo** salvo que su configuración diga `"subirSolo": false` (sin la clave, sube solo). Con
  `false` la tarjeta no espera el sí: queda en ERROR con el motivo. Gestión con dinero, con el sí de la tarea, sube solo
  después de compilar y pasar las pruebas; la vigilancia de 30 minutos de los logs es solo para las zonas que suben
  solas (CHATS, BOT_VENTAS, LIBRO_V3), no para Gestión.
- **La subida se puede repetir**: si `git cherry` dice que todo lo de la rama ya está en main (también si entró con
  rebase y otro sha), no se vuelve a empujar; se espera el CI y la versión del commit de main que lo contiene y, si falla,
  se deshace solo ese cambio (o avisa URGENTE si no se puede sin riesgo).
- **Una SUBIENDO vencida vuelve a la fila**: si el candado de una tarjeta SUBIENDO vence por falta de señal (no por el
  tope de la etapa), vuelve a SUBIENDO pendiente, sin ERROR y sin gastar intento; `/arranque` hace lo mismo con las que
  tenía el proceso anterior. Al arrancar, el Coordinador también pasa a SUBIENDO lo que estaba en Por revisar y ya no
  tiene motivo para esperar.
- **Registro de errores del lanzador**: cuando el Coordinador sale con un código distinto de 0, `lanzador.mjs` guarda en
  `logs/lanzador.log` las últimas 40 líneas de su stderr (sin la clave), para saber por qué se cayó.

### El plan pasa solo (regla del dueño, 24-oct-2026)

Aprobada la tarea, el plan pasa solo de PLAN_LISTO a PLAN_APROBADO, con cualquier riesgo y aunque
la tarjeta tenga zona protegida. **Única excepción:**
el plan toca dinero de Gestión (abonos, saldos, nómina, comisiones, facturación, pagos) o puede subir
presupuesto, activar campañas o crear gasto en Meta Ads: queda PLAN_LISTO con su motivo. El Coordinador
lo dice con una línea del plan, `APROBAR PLAN: SOLO` o `APROBAR PLAN: ESPERA TU SÍ — motivo`, y el CRM
lo revisa por su cuenta como respaldo (archivos de dinero y palabras de presupuesto/campañas/gasto en Meta;
sin la línea, también las palabras de dinero). El interruptor `tablero:planes-solos:<negocio>` (prendido
sin fila) la apaga por negocio; la vuelta del reloj también pasa las PLAN_LISTO que esperaban.

### Sube solo (desde el 21-oct-2026)

El flujo es **Planear → Aprobar plan → Hacer**, y "Hacer" incluye subir a producción. Desde el 1-nov-2026
el repo sube solo salvo `subirSolo: false` (ver "Un solo sí"): cuando todo pasa (compila, pruebas, lint sin errores nuevos, ensayo de la
migración) la tarjeta pasa directo a SUBIENDO y el trabajador la sube **enseguida**, sin esperar el
minuto y antes que cualquier otra tarjeta.

- **Una zona fuera de `zonasQueSubenSolas`** (por ejemplo `CHATS` si el `config.json` real no la trae): si el
  cambio toca sus rutas, se construye y prueba igual pero queda **POR_REVISAR** marcada con la zona, hasta que
  el dueño dé el "Sí, subir a producción" en la pantalla. Es lo seguro si se olvida agregarla.
- **Zonas que suben solas (24-oct-2026, decisión del dueño): `BOT_VENTAS`, `META_ADS`, `LIBRO_V3` y `CHATS` (26-oct-2026).** La
  lista es `zonasQueSubenSolas` del repo (la misma `ZONAS_QUE_SUBEN_SOLAS` del CRM; una zona nueva se agrega a las dos). Sin la lista en
  `config.json`, todo sigue pidiendo el sí. Una tarjeta de esas zonas sube sola si compila y pasa las pruebas,
  más estas **pruebas extra** (si falta una: chats y el bot de ventas quedan en ERROR con el motivo, "No sube: <motivo>", sin
  reintentos (30-oct-2026); el libro V3 y el gasto en Meta Ads quedan POR_REVISAR con "espera tu sí (motivo)"):
  - **Libro V3**: el que construye escribe `✔ simulación V3: sin cambios fuera de lo pedido` y
    `versión anterior del libro: <número>` (con ese número se vuelve con `v3_volver_a_version`).
  - **Bot de ventas**: escribe `✔ sin mensajes nuevos a clientes`; además, un envío de mensaje nuevo en el
    cambio (`sendMessage`, `enviarMensaje`...) que el plan no menciona no sube solo: queda en ERROR con el motivo.
  - **Chats**: el que construye comprueba que el cambio no manda mensajes nuevos a clientes y recién entonces
    escribe `✔ chats: sin mensajes nuevos a clientes`. Regla más dura que la del bot: cualquier envío nuevo en las
    rutas de chats (`sendMessage`, `enviarMensaje`...) deja la tarjeta en ERROR con el motivo, aunque el plan lo mencione.
  - **Meta Ads, la única excepción**: si el plan trae la línea `GASTO EN META ADS: <qué>` o el cambio agrega
    `daily_budget`, `lifetime_budget`, `bid_amount`, pasar algo a `ACTIVE`, activar o crear campañas,
    conjuntos o anuncios, queda esperando el sí (nunca sube presupuesto, prende ni crea gasto solo). Leer,
    reportes, pausar, textos y configuraciones sin gasto suben solos. Las herramientas de Meta Ads que se
    usan desde fuera del repo no las controla esta regla.
- **Vigilancia de 30 minutos** (`repos.*.vigilancia`: `minutos`, `cadaSegundos`, `maxErroresNuevos`, `maxSubidaDeEnvios`, `minEnviosParaComparar`, `graciaServerActionMinutos`: 10 por defecto, los minutos en que `Failed to find Server Action` no cuenta como falla), solo
  para esas zonas: antes de subir se toma una foto de los logs del servidor (`ssh.logs`, y `ssh.estado` para
  saber si el contenedor corre y cuántas veces se reinició); después de subir y de comprobar la versión, se
  vigilan los logs. Si aparecen `maxErroresNuevos` líneas de error que no estaban antes, el contenedor se
  cae o se reinicia, suben los envíos de mensajes fallidos, los envíos por minuto pasan de
  `foto × maxSubidaDeEnvios` (por defecto 1.5, es decir 50 % más) y de `minEnviosParaComparar` (por defecto 5
  por minuto; por debajo no se compara), o no se pueden leer los logs 5 veces seguidas, se hace `git revert` con un commit nuevo
  (sin force-push), la tarjeta queda ERROR con "Revertida: motivo" y se avisa al dueño por WhatsApp (aviso de
  tipo `necesita` con el motivo, el commit deshecho y el de la reversión; si el deshacer falló, empieza con
  "URGENTE"). Los envíos se cuentan por minuto según el `--since` de `ssh.logs` (3 min si no lo trae). Si todo va bien,
  la tarjeta dice "Subió sola (zona X) — vigilancia 30 min OK". **Mientras se vigila, no sube otra
  tarjeta.** Sin `ssh.logs` el trabajador no arranca con `zonasQueSubenSolas` (no hay forma de vigilar).
- **Si algo falla antes de subir**, no sube nada: queda **ERROR** con el motivo en palabras sencillas
  ("No compiló: …", "Fallaron las pruebas…", "El ensayo de la migración falló…") y el detalle técnico debajo.
- **Si el despliegue falla después de subir** (el CI falla, o `/api/version` no muestra el commit nuevo
  o no contesta), el trabajador hace `git revert` de lo que subió y lo empuja a main (sin forzar).
  Queda ERROR: "Se subió, no arrancó y se deshizo; producción vuelve a la versión anterior". Las
  carpetas de migración nuevas se conservan (la migración es aditiva y pudo haber corrido; la base no se
  deshace). Si no logra deshacerlo, el motivo empieza con **"URGENTE: no se pudo deshacer, revisar a mano"**.
  El aviso al dueño por WhatsApp va en 3 líneas y máximo 500 caracteres (el CRM rechaza los más largos); el detalle queda en el tablero.
- **`/login` (`subida.urlArranque`) se reintenta antes de deshacer** (13-nov-2026). Cuando `/api/version` ya dice el commit
  nuevo, el servidor todavía está cambiando de contenedor (`/opt/crm/actualizar.sh`: declara sana la app nueva, `docker rm -f`
  de la vieja, recrea `aizenbot_realtime`) y Traefik tarda unos segundos en dejar de mandar a la vieja. Antes se preguntaba una
  sola vez y un "nada" o un 502 de ese momento deshacía subidas buenas (5 casos entre el 10 y el 13-nov: el servidor había
  registrado "listo: version …" 0-10 s antes). La regla ahora:
  - se pregunta cada 10 s (15 s de timeout por intento) durante `subida.arranqueMinutos` (3 si no está la línea);
  - **pasa** con la primera respuesta por debajo de 500: 2xx, 3xx y también 4xx (la app contesta);
  - solo si **todos** los intentos dan nada o 5xx se vuelve a leer `/api/version` una última vez: si sigue diciendo el commit
    nuevo (o uno que lo incluye) **no se deshace** (queda un AVISO en el registro); si ya no, se deshace con el motivo
    "…/login contestó nada / 502 durante 3 min (N intentos), y …/api/version ya no dice …";
  - el plazo nunca pasa de lo que le queda al reloj de la etapa; con el reloj gastado (o la tarjeta vencida en el CRM) se hace un
    intento y se decide con `/api/version`, sin reintentar.
- **El plazo real de `/api/version` es min(`versionMinutos`, lo que le queda a la etapa subir)**, no `versionMinutos` solo.
  El reloj es el de `tiempos.subirMinutos` (44 por defecto) y cuenta desde que se tomó la tarjeta: la verificación (instalar,
  build, pruebas) y la espera del CI ya gastaron parte antes de empezar a mirar la versión. 10-nov-2026 (2 casos): el servidor
  bajó la imagen ~12 min después de terminar el CI y el Coordinador ya se había rendido y deshecho, con `versionMinutos` en 45.
- **Qué CI cuenta como "el despliegue"**: solo el workflow de `subida.workflowDespliegue` (p. ej. `"docker-image.yml"`, el que
  publica la imagen) más la comprobación de `/api/version`. Se le agrega `--workflow <archivo>` al `gh run list` de `ciBuscar`
  (o se usa `{workflow}` en el comando). Un workflow de revisión (p. ej. «CI tablero») que falle en el mismo commit no deshace
  nada (26-oct-2026: así se deshizo una subida buena). Sin configurarlo queda un aviso en el registro en cada subida.
- Con `subirSolo: false` la tarjeta no sube ni espera el sí: queda ERROR con el motivo. Sin la clave, sube solo.
- En `aizencrm`, el trabajador **no arranca** subiendo solo si falta la zona `CHATS`: así un
  descuido en la configuración no puede hacer que un cambio de chats suba solo.
- Un archivo nuevo de chats, agentes o Meta Ads que no calce con ningún glob **subiría solo**: al
  crear carpetas nuevas de esas áreas, agregarlas a `zonasProtegidas`.

### Revisar de nuevo lo que quedó en Por revisar (30-oct-2026)

Las tarjetas de CHATS y del bot de ventas construidas antes de la regla nueva quedaron POR_REVISAR esperando un sí que ya
no hace falta. En cada vuelta el Coordinador toma **a lo sumo UNA** de la lista `paraRevisarDeNuevo` de `/por-revisar`
(pasó la construcción, rama `tablero/…`, zonas solo CHATS y/o BOT_VENTAS, sin gasto en Meta Ads) y la revisa él mismo
(`revisarDeNuevo` en `lib/etapas.mjs`, el revisor en `lib/bucle.mjs`), sin creerle a lo que escribió quien la construyó:

1. `git fetch`, worktree de la rama y `rebaseSobre(origin/main)` (el mismo de `subir()`). Si choca, se intenta juntar solo
   como al subir (ver «El choque con main al subir»): si es simple y compila, sigue; si es de lógica, ERROR «choque de lógica
   con lo ya subido: <motivo> (<archivos>)»; si no se pudo, ERROR «choca con lo ya subido: <archivos> (no se pudo juntar
   solo: <por qué>)».
2. Si después del rebase no cambia nada o solo `.md`: ERROR «obsoleta: lo que hacía ya está en main».
3. `instalar`, build y todas las pruebas (`verificar`). Si falla: ERROR con las líneas que fallaron.
4. Revisión mecánica: `enviosNuevosDeMensajes` en lo que agregan los archivos de CHATS y BOT_VENTAS (`zonasTocadas`). Si
   hay uno: ERROR «agrega envío nuevo a clientes: <línea>».
5. Si pasa: push de la rama ya actualizada (solo la `tablero/…` de la tarjeta, con `--force` porque el rebase la reescribe;
   a main nunca) y `/revisar_de_nuevo` con `subeSolo`, las pruebas, «✔ chats: sin mensajes nuevos a clientes (revisión del
   Coordinador)», el `commit` y la `base`. El CRM la pasa a SUBIENDO y `subir()` la sube sin compilar otra vez (main no
   cambió y la rama es la probada), con la vigilancia de 30 min y la reversión automática.

No arranca mientras otra subida está en su vigilancia de 30 min (`hayVigilanciaEnCurso()`). Una falla del PC, de la red
o del Coordinador no la pasa a ERROR: sigue en Por revisar y se reintenta en la vuelta siguiente, después de las que todavía
no se intentaron. Si el CRM contesta 409 (por ejemplo, el plan toca dinero), no se vuelve a pedir hasta reiniciar. Como lleva
build, corre con tope propio en la vuelta (2 min): pasado el tope sigue por su cuenta y la vuelta no lo espera.

Desde ERROR el dueño toca **Reintentar**. Si el cambio ya se terminó por fuera del trabajador (por ejemplo,
lo subió Claude Code a mano), no se borra la tarjeta: el dueño toca **Marcar hecho a mano** (desde ERROR,
FALLIDO o POR_REVISAR) con una nota de qué se hizo, y queda HECHO sin que el trabajador la toque.

Mientras trabaja manda un **latido** cada minuto. Si el PC se apaga o se cuelga, a los 5 minutos sin
latido la tarjeta pasa a ERROR ("se pasó del tiempo"). Topes por etapa: plan 20 min, construir 90 min,
subir 45 min (el CI de AizenCRM tarda hasta 20 y la versión hasta 8; tiene que alcanzar para deshacer).

Lo que **nunca** hace: push a main de un cambio que no pasó todo, ni de uno que toca una zona
protegida que no sube sola sin el sí del dueño; push con `--force` a main; `prisma migrate dev` / `db push`; nada
contra la base de producción salvo el ensayo que se deshace (ROLLBACK). Los comandos corren con
`DATABASE_URL` apuntando a nada.

### En paralelo (desde el 22-oct-2026)

Trabaja hasta `maxParalelo` tarjetas a la vez (config.local.json; 2 si no se pone, máximo 5), cada una
en **su propia sesión de Claude Code**, su worktree (`carpetaTrabajo/wt/<id>-<etapa>`) y su rama.

- **No junta dos que se pisan.** Dos tarjetas del mismo repo que tocan la misma **zona protegida** o el
  mismo **módulo** (`src/features/<x>`, `src/app/<…>`, `src/lib/<x>`, `prisma`, `package.json`…, según
  la parte "5. Archivos que se tocan" del plan) no se construyen a la vez: la segunda **espera en fila**.
  Si el plan no dice archivos, también espera (no se sabe qué toca). Planear nunca choca (solo lee).
  Repos distintos nunca chocan.
- **Cola de subida.** A main de cada repo se sube de a una: rebase sobre lo último de main y, si main
  cambió, compila, prueba y ensaya otra vez antes del push. Si choca, se intenta juntar solo (abajo); si no
  se puede, main no cambia.

### El choque con main al subir (31-oct-2026, `lib/resolver-choque.mjs`)

Antes, si el rebase de la rama sobre main chocaba, se cancelaba y la tarjeta se construía otra vez desde cero. Ahora:

1. `rebaseSobre(..., { dejarAbierto: true })` (`lib/git.mjs`) no cancela el rebase: lo deja a medias y devuelve los
   archivos en conflicto. Los `.md` (y los globs de `sinChoque`) se siguen juntando solos, sin Claude.
2. Si algún archivo en conflicto está en `prisma/migrations/**`, es **choque de lógica** sin llamar a Claude.
3. Si no, una **sesión corta de Claude** (máximo 15 min, `MINUTOS_PARA_RESOLVER`) dentro de la carpeta de subida, con
   orden de juntar **solo** los archivos en conflicto conservando los cambios de las dos tareas. Edita archivos
   (`Read`, `Edit`, `Write`, `Grep`, `Glob`): sin Bash (no corre git) ni subagentes. Su última línea dice
   `CHOQUE_SIMPLE: OK` o `CHOQUE_DE_LOGICA: <motivo>`.
4. Si es simple, el Coordinador comprueba tres cosas: que no quede ninguna marca `<<<<<<<`, que solo cambiaron los
   archivos en conflicto y que pasa el `verificar` de siempre (instalar, compila y todas las pruebas). Entre medio sigue
   el rebase (`seguirRebase`: `git add` y `rebase --continue`); si el commit siguiente también choca, otra vuelta (hasta
   5 commits). Si todo pasa, se sube como siempre (ensayo de la migración, push a main **sin --force**, CI y versión) y la
   tarjeta termina en HECHO sin `/error` ni reparación. Las pruebas dicen «✔ choque con main resuelto solo por Claude
   (<archivos>)…».
5. `CHOQUE_DE_LOGICA` → ERROR con categoría `choque_de_logica` y el motivo en una línea («Choque de lógica con lo nuevo de
   main: <motivo>»). No se repara sola: lo decide el dueño.
6. Si no se pudo (no compila, quedan marcas, tocó otros archivos, no contestó, se pasó del tiempo): `rebase --abort` y
   `choca_con_main`, que **no gasta intento**: se reconstruye desde el main más nuevo (`/reparar` con `cuenta: false`) hasta
   **3 choques seguidos** (`TOPE_DE_CHOQUES_SEGUIDOS`, igual en el CRM); el 4.º escala al dueño.

Lo construido en la nube (`confiarEnResultado`) no se compila en aizen1: si su rebase choca, sigue el camino de siempre
(`verificarEnNube`: se manda a verificar otra vez a la nube). El límite de uso de Claude, una tarjeta vencida o una falla
del PC al verificar no son del choque: se tratan como siempre (esperar o soltar).
- **Cuida el PC.** Si la CPU (promedio del último minuto) o la memoria pasan de `limites`
  (`cpuPorciento`, `memoriaPorciento`, 85 % por defecto), no abre otra sesión; las que corren siguen.
- **Límite de uso de Claude.** Si la suscripción llega a su límite, la tarjeta se **suelta sin ERROR**
  (vuelve a APROBADO o PLAN_APROBADO, sin gastar el intento) y no abre sesiones por `pausaLimiteMinutos` (30).
- **Subagentes.** Las instrucciones le piden a Claude usar subagentes para investigar el código,
  escribir las pruebas y revisar el cambio antes de entregarlo.
- **El log** antepone la sesión y la tarjeta a cada línea (`[s2 abcd1234] …`) y cada vez que empieza o
  termina una escribe `corriendo N/M tarjetas al tiempo en aizen1 (y K en la nube): s1 "…" (construir, aizencrm); s2 …`.
- Del lado del CRM: `/tomar` recibe `{ maxParalelo, excluir }`, `/candidatas` dice qué tomaría y
  `/:id/soltar` devuelve una tarjeta sin error. Un trabajador viejo (sin cuerpo) sigue de a una.

### Tareas pequeñas en aizen1, grandes a la nube (desde el 25-oct-2026)

Decisión del dueño: "aprovechar todo". **aizen1 corre como máximo 2 tareas a la vez** (`maxParalelo`, 2) y las
grandes se construyen en la nube de Claude con `claude --cloud`, sin copiar y pegar. La regla es fija, sin IA
(`lib/nube.mjs`, `lib/bucle.mjs`) y se aplica al momento de CONSTRUIR; planear (escribir el plan) y subir
siguen en aizen1.

| Tarea | A dónde va |
|---|---|
| **GRANDE**: el plan nombra más de 8 archivos (parte 5), trae migración, crea un agente nuevo, o ya falló por tamaño o recursos (`tiempo_agotado`, `pc_sobrecargado`, `tarea_muy_grande`) | **siempre a la nube** |
| pequeña, con puesto libre en aizen1 | aizen1 |
| **desborde**: aizen1 ya tiene 2 y hay más aprobadas en fila | la siguiente va a la nube aunque sea pequeña |
| espera su *plan* (APROBADO) | no va a la nube: espera puesto en aizen1 |

- **Puestos por proyecto (31-oct-2026)**: cada proyecto tiene los suyos para que el CRM nunca deje a Gestión
  esperando. En aizen1, `repos.<repo>.cuposAizen1` (sin la clave: comparte los de `maxParalelo`). En la nube,
  `repos.<repo>.cuposNube`: un entero de 1 o más, o `null` para no poner tope propio; **sin la clave vale 1**. La
  configuración no arranca si los `cuposNube` suman más que `nube.maxTareas`. Una tarjeta espera con «espera: aizencrm ya
  usa su(s) N puesto(s) de la nube», y las candidatas de un proyecto sin puesto libre (ni en aizen1 ni en la nube) van en
  `excluir` a `/tomar`, para que el CRM entregue una que sí se puede correr.
- **Sin puesto (31-oct-2026)**: una tarea que solo espera suelta su puesto con `alSoltarPuesto(motivo)`: la etapa
  `subir` desde que empieza (`subiendo`), la espera de GitHub Actions al construir (`esperando pruebas`) y la vigilancia
  de 30 min (`vigilando`). Sigue en las sesiones y tomada en el CRM (se suma al `maxParalelo` que se manda a `/tomar`),
  pero no cuenta en los puestos ocupados ni en los de su proyecto. El registro dice «+N sin puesto (subiendo/vigilando)»
  y el latido marca la tarea con `sinPuesto: <motivo>`.
- **Versión nueva del Coordinador (31-oct-2026)**: mientras espera para actualizarse, sigue tomando tarjetas **solo para
  planear**, y solo mientras quede una tarea larga (sin puesto o en la nube). Sin tareas largas, no toma nada y se
  actualiza. Construir y subir esperan a la versión nueva (causa del 30-oct a las 11:50 p. m.: la fila quedaba quieta 30
  a 45 min esperando una vigilancia y una construcción en la nube).
- **En la nube no hay tope fijo**, solo uno de seguridad: `nube.maxTareas` (8). Una tarea de la nube **no
  ocupa** un puesto de aizen1 (el CRM da 12 en total). Si Claude dice "límite de uso", la tarjeta se suelta sin
  error y sin gastar el intento, como hoy.
- **Cómo se manda** (`etapas.mjs`, `construirLaParteDeLaNube`): (1) crea la rama `tablero/<id>-<nombre>` desde
  main y la sube a GitHub **sin `--force`** (si ya existe de un intento anterior usa `-nube2`, `-nube3`…);
  (2) desde un worktree de esa rama lanza `claude -p --cloud … --output-format json` con la instrucción por
  stdin: el plan aprobado completo, la orden de leer `CLAUDE.md`, las 4 lecciones (preparar con `npm ci` →
  `npx prisma generate` → build → pruebas; todo en primer plano; dejar todo en la rama; si falla, las últimas 30
  líneas del error), las prohibiciones (nada de bases de datos, claves, `.env` ni `--force`; no tocar el bot, el
  libro V3 ni Meta Ads) y las variables **no secretas** (`nube.entorno`: la misma dirección de base falsa que
  usa aizen1 para compilar). Las claves de producción **nunca** van a la nube.
- **Vigilar sin interrumpir**: cada minuto (`nube.vigilarCadaSegundos`) mira la rama con
  `gh api repos/<dueño>/<repo>/commits?sha=<rama>` buscando el commit vacío
  `resultado: build=OK|FALLO tests=OK|FALLO segundos=N`. **Nunca** `claude --teleport`. Mientras tanto el
  latido de la tarjeta sigue (con `{ lugar: "nube", sesion }`: el CRM guarda el link `claude.ai/code/session_…` y
  da 180 minutos en vez de 90). La sesión deja primero un commit vacío `inicio: <rama>`; si no aparece ningún commit en
  `nube.sinSenalMinutos` (20), o deja `pregunta: <…>`, o no aparece `resultado:` en `nube.esperaMinutos` (120), la
  tarjeta pasa a ERROR con el link, sin reparación automática. Lo que vuelve se verifica en
  aizen1 con su propio reloj (`nube.verificarMinutos`, 45) y, como mucho, 2 a la vez (`maxParalelo`): la
  verificación de la nube hace fila para no pasar de los puestos de aizen1.
  **29-nov-2026 (T-1126, sesiones que sí terminaron pero se marcaron "sin señal"):** antes de lanzar `nube_sin_resultado`
  (sin señal o sin resultado) la espera lee la rama UNA vez más: si ya hay `resultado:` (o `DEPENDE_DE:` / `YA_ESTA_HECHO:`)
  lo usa; si hay cualquier commit nuevo anota "la nube dio señal (tarde)" y sigue esperando hasta `nube.esperaMinutos`. El
  registro anota la hora del commit y la hora en que se vio (la hora de un commit es la de su CREACIÓN, no la de su subida:
  un `inicio:` cuyo primer push falló llega junto con `resultado:`). La revisión del corte usa esa misma lectura y
  `nunca_lanzo` solo sale si `git ls-remote` tampoco muestra una punta que no sea de main. La instrucción de la nube pide
  comprobar con `git ls-remote` que `inicio:` subió (y reintentar hasta 3 veces, cada 20 s). Si la tarjeta ya tuvo un
  `nube_sin_resultado` y la rama de un intento anterior (la principal, `-nube2`, …) trae `resultado: build=OK tests=OK`, se
  usa esa rama y no se lanza otra sesión (con FALLO sigue como siempre).
- **Al volver con `build=OK tests=OK`** (`nube.confiarEnResultado`, sí por defecto; 26-oct-2026, regla del
  dueño): aizen1 **no compila ni prueba nada** (ni `npm ci`, `prisma generate`, tipos, build, pruebas ni lint).
  Solo comprueba que el código de la rama es el mismo que verificó la nube (commit `resultado:`), lee los
  nombres de archivos (zonas protegidas, `.env`), ensaya la migración en producción dentro de BEGIN…ROLLBACK si
  hay (por ssh) y sube. Al subir, si main cambió (desde la base que verificó la nube) archivos que la tarea
  también cambia (sin contar `.md`), no sube a ciegas: la tarjeta se repara con la estrategia `nube` y se vuelve a
  construir y verificar en la nube. Si main cambió otros archivos, sube sin compilar (el CI de main y la
  reversión automática del despliegue cubren el resto). Con `confiarEnResultado: false` se verifica en aizen1 como antes: instala, `prisma generate`,
  tipos, build, pruebas, lint comparado con main y el ensayo en PGlite. Con `FALLO` la tarjeta va a ERROR con
  las 30 líneas que dejó la sesión en la rama (o a reparar, si el CRM entiende reparaciones).
- **"¿Confías en esta carpeta?"**: en un worktree nuevo la terminal real de `claude --cloud` hace esa pregunta
  (marcada en "No, exit"). El Coordinador la contesta solo (flecha hasta "Yes, I trust this folder" y Enter)
  **solo** si la carpeta está dentro de `carpetaTrabajo`; fuera de ahí falla y lo dice.
- **Cola de pasos pesados sin vencer tarjetas**: si la cola de aizen1 ya tiene trabajo en fila, no se toma una
  tarjeta nueva para construir en aizen1 (espera en la fila del tablero, sin candado). Y si una ya tomada espera
  más de `colaPesada.esperaMaximaMinutos` (20) su `npm ci` o el lint de main antes de empezar, se suelta sin
  ERROR ni intento, antes de que venza el candado de 90 min del CRM.
- **La tarjeta** dice "Construida en: aizen1" o "Construida en: la nube · Ver la sesión", y mientras se
  construye "La está construyendo Claude en la nube… Ver la sesión". El panel "Coordinador en vivo" lo muestra
  con `lugar: "nube"` y `linkSesion`.
- **Terminal real**: `--cloud` exige una terminal real (pty). `nube.terminal` = `"auto"` (por defecto) prueba
  primero `claude -p --cloud` sin terminal y, si no da el link, una terminal real con `node-pty`, que NO viene
  instalada: `npm install node-pty --prefix trabajador-tablero` (solo en esta carpeta, nunca en el CRM). Si ninguna
  de las dos funciona sin que alguien la toque, el trabajo se detiene, lo dice en la tarjeta y propone GitHub
  Actions (tarjeta `cmvmjh9a504dp2mrpg7cazs8u`). `"sin-terminal"` y `"pty"` fuerzan una sola vía.
  **Primer paso en aizen1**: lanzar una tarea de prueba desde la tarea programada y comprobar que se lee el link
  y el resultado sin tocar la sesión; la vía de `node-pty` (escribir la instrucción en la terminal) no se pudo
  probar sin una sesión de verdad.
- **Limitación**: si el Coordinador se reinicia con tareas en la nube, pierde la pista de esas sesiones (la
  tarjeta vuelve a la fila al arrancar); la rama queda en GitHub y la sesión puede seguir sola.
- **Entorno de la nube** (`/web-setup` ya hecho con la cuenta del dueño): `AlexMoreR/AgenteLite`,
  `AlexMoreR/Gestion` y `AlexMoreR/messenger-basic` quedan en `config.example.json` con su nombre en GitHub
  (`github`) y sus pasos de preparación (`instalar`, `verificar`, `pruebas`), que van dentro de la instrucción: no
  hay que tocar los otros repos. `messenger-basic` queda configurado, pero hoy el tablero no le crea tarjetas.
- `--una-vez` y las pruebas de una sola vuelta construyen siempre en aizen1; el reparto lo hace el
  planificador (el bucle normal).
- `config.local.json` de aizen1 (no está en el repo): poner `"maxParalelo": 2` (bajarlo de 3) y copiar el bloque
  `nube` y los `github` de `config.example.json`.

#### La SESIÓN FIJA de un proyecto (desde el 29-oct-2026)

Con `AlexMoreR/Gestion`, `claude --cloud` (CLI 2.1) corre un chequeo previo que dice "GitHub app is not installed" aunque
la app sí tiene acceso: sube una copia sin remoto (`Bundling (reason: github_preflight_failed)`) y la sesión no puede
subir su rama (403). Por eso un proyecto puede tener una **sesión fija**, creada a mano en claude.ai/code con el repo
seleccionado:

```json
"gestion": { "nube": { "sesionFija": "session_01XuE6FdupseQWg3mMsf45er" } }
```

(La de Gestión es `session_01XuE6FdupseQWg3mMsf45er`, "GESTION": environment Default, Opus 5.5 en modo Auto. Va solo en
`config.local.json`; en `config.example.json` el campo queda vacío.)

- Construir en la nube **no crea otra sesión**: le manda la tarea a esa con
  `claude -p "<instrucción>" --cloud <session_id> --output-format json` (responde `{ ok, session_id, url }`). Si la sesión
  estaba apagada, el mensaje la despierta; lo que corría cuando se apagó no se recupera.
- **Una tarea a la vez** por sesión fija: mientras una tarjeta del proyecto construye ahí, las demás esperan en la fila sin
  candado ("la sesión de Gestión está ocupada"). Antes de cada tarea se le manda `/clear` por la misma vía.
- La instrucción empieza diciendo que la tarea es **nueva e independiente** y pide
  `git fetch origin && git checkout -B <rama> origin/<rama>` (el Coordinador ya subió la rama). Lo demás no cambia: rama
  `tablero/…`, commits `inicio:`, `pregunta:`, `revision:`, `resultado:`, los revisores como subagentes y la vigilancia de
  la rama. Toda instrucción de la nube **prohíbe usar conectores o herramientas MCP** (la sesión fija trae Meta Ads,
  AizenCRM, Gmail…): solo git, el código y los subagentes.
- Si el envío falla (o la sesión no existe o está archivada): ERROR `nube_sin_acceso_repo` ("la sesión fija de Gestión no
  responde"), sin reparar, y el proyecto queda marcado `nube.sinAccesoMinutos` (60).
- **Chequeo previo** (`nube.chequeoPrevio`, sí por defecto), para los proyectos SIN sesión fija: `claude --cloud` se lanza
  con `--debug-file` y, si el log dice "GitHub app is not installed" o "github_preflight_failed", se corta enseguida (sin
  esperar los 20 min sin señal): ERROR `nube_sin_acceso_repo` ("la nube no tiene acceso al repo", **no se repara sola**) y
  el proyecto queda marcado `nube.sinAccesoMinutos`: sus tarjetas siguientes esperan en la fila sin mandarse a la nube.
- La marca vive en memoria: reiniciar el Coordinador la borra.
- `repos.<repo>.construirEn: "aizen1"` manda sobre todo esto (ese proyecto no va a la nube). Hoy Gestión lo tiene como
  solución temporal; cuando la sesión fija esté probada se quita `construirEn` y se pone `nube.sesionFija`.

#### El modo ORQUESTADOR de un proyecto (`nube.orquestador`, desde el 1-nov-2026)

Con el modo prendido, el Coordinador **solo entrega**: cada tarjeta aprobada del proyecto va a la sesión fija, que
organiza el trabajo y, cuando se puede, la sube a main ella misma. El Coordinador comprueba y pone el resultado en el tablero.

- **Cómo se prende**: por proyecto, a mano, en `config.local.json` de aizen1 (en `config.example.json` nace apagado):

  ```json
  "gestion": { "subirSolo": true, "nube": { "sesionFija": "session_…", "orquestador": true } }
  ```

  Necesita la **sesión fija** (sin `sesionFija`, la configuración no carga). Solo acepta `true` o `false`.
- **Entregar**: cada tarjeta va a la sesión fija apenas se aprueba el plan, **sin `/clear`**, sin mirar choques, puestos de
  la nube ni el máximo por agente (solo `DEPENDE_DE:` la frena). El mensaje dice el id, el título y la rama de la tarjeta;
  la sesión decide el orden, qué va a la vez (con subagentes) y resuelve los choques con main. Si está ocupada o no
  contesta, la tarjeta vuelve a la fila sin gastar intento. El Coordinador espera su `resultado:` hasta 24 h y el panel
  la muestra "En la sesión de Gestión".
- **Quién sube a main**: la **sesión del proyecto**, solo si el proyecto tiene `subirSolo`, el plan dice
  "Al terminar: sube solo" y la tarjeta **no** es de zona protegida (ni aprobada ni en los archivos del plan) ni de
  "espera tu sí" ni declara gasto en Meta Ads (`laSesionSubeAMain` en `lib/etapas.mjs`). A esa se le pide: build y
  pruebas en OK, `git merge origin/main` (nunca rebase ni `--force`), `git push origin HEAD:main` y el commit
  `resultado: build=OK tests=OK segundos=N main=<sha>`. El Coordinador comprueba el sha con git (`commitEstaEnMain`):
  si está en main, la tarjeta pasa a **HECHO** sin volver a subir; si no está, a **ERROR** "no está en main" (no se
  repara sola). Si la sesión no pudo subir, deja el `resultado:` sin `main=` y sigue el camino de siempre.
- **Lo que sigue en el Coordinador**: las zonas protegidas (CHATS, BOT_VENTAS, LIBRO_V3, con sus pruebas extra y la
  vigilancia de 30 min) y todo lo que espera el sí del dueño. A esas la sesión solo les deja la rama lista; un `main=`
  en su resultado no cuenta (no se comprueba ni las pasa a HECHO): siguen por el sí del dueño, la subida del Coordinador
  y la vigilancia.
- **Preguntas**: un commit `pregunta: …` de la sesión deja la tarjeta en "Por revisar" con la pregunta y manda UN aviso
  "necesita" por WhatsApp (el mismo de `NECESITO:`); no se reintenta.
- **Riesgo**: lo que sube la sesión no pasa por la revisión del Coordinador en aizen1 (sí por sus 4 revisores). Si la
  sesión fija se cae o se archiva, **todo ese proyecto espera**. Antes de prenderlo hay que probar que la sesión fija
  acepta mensajes mientras trabaja.

### Motores (Codex y Claude) (desde el 23-oct-2026)

El trabajador usa dos "motores" de IA que ya están logueados en aizen1:

**Hoy (23-oct-2026) todo lo hace Claude Code**: Alexander ya no tiene ChatGPT Plus. Codex queda listo para
activarlo con `"construir": "codex"` cuando vuelva a haber cuenta.

Para ahorrar límite, el Coordinador elige el modelo de cada paso con **reglas fijas en código** (`lib/modelos.mjs`;
ninguna IA decide). `modelos` en la config da el nombre de cada uno; se pasa a `claude --model` y los subagentes
toman `CLAUDE_CODE_SUBAGENT_MODEL`:

| Paso | Modelo | Config |
|---|---|---|
| Planear, tarea que pide Opus (ver «Qué modelo planea») | Opus | `planear` |
| Planear, tarea sencilla | Sonnet | `planearSencillo` |
| Planear, tarea chica (0 puntos) o «Ajustar T-n a tu respuesta» | Haiku 5.5 | `planearChica` (`claude-haiku-5-5`) |
| Construir | Sonnet | `construir` |
| Revisar (y los revisores de experiencia, diseño y código) | Sonnet | `revisar` |
| Revisor de seguridad (revisión de los 4) | Opus | `revisarSeguridad` |
| Subagentes | Sonnet | `subagentes` |
| Leer / resumir (hoy: `claude -p /usage`) | Haiku | `leer` |

**Cambios de modelo con fecha (29-oct-2026).** `modelos.desde` es una lista de `{ "fecha", "paso", "modelo" }`: desde esa fecha
(ISO con hora, en UTC) el `paso` usa ese `modelo`; si hay varias del mismo paso, manda la más reciente que ya pasó. Vale en
aizen1, en la nube y en las reparaciones que reconstruyen (todo sale de `modeloDelPaso`). Ejemplo (construir en Opus desde el
viernes 30-oct-2026, 7:00 a. m. de Bogotá):
`"modelos": { "desde": [{ "fecha": "2026-10-30T12:00:00Z", "paso": "construir", "modelo": "opus" }] }`.

**Tarea difícil** = basta UNA de estas: es un reintento (`intentos` > 1); trae la marca `#dificil`, `[dificil]` o
`[opus]` en el título o el detalle; toca la base (nombra `prisma/` o migraciones, o dice migración / prisma /
esquema); toca 3 módulos o más (por las rutas que nombra) o los dos repos; el detalle pasa de 1200 caracteres;
o dice arquitectura, refactor, rediseño, reescribir, seguridad, autenticación o concurrencia.

Cada tarjeta muestra qué modelo usó cada paso ("Planeado con Opus · Construido con Sonnet"): el plan lleva la firma
`Plan escrito con: Claude Code (Opus)` y el resultado trae `modelo` (guardado en el JSON `resultado`, sin migración).

**La nube usa la misma regla.** Al lanzar `claude -p --cloud` el Coordinador pasa `--model` con el modelo de construir
(Sonnet) y el prompt lo repite ("MODELO PEDIDO"). Si esa versión de `--cloud` rechaza `--model`, se lanza sin él, el
resumen de la tarjeta dice "La nube no deja elegir modelo; se pidió en el prompt." y no se anota `modelo.construir`.
Un modelo no disponible se trata como límite de uso: la tarjeta se suelta y espera, sin gastar intento, y nunca se
cambia a Opus para construir. Dónde corrió cada tarjeta ya está en `resultado.construidoEn` (`aizen1` o `nube`).

Se elige en `config.local.json`:

```json
"motores": { "planear": "claude", "construir": "claude", "revisar": "claude", "respaldoClaude": false, "respaldoCodex": false },
"modelos": { "planear": "opus", "planearSencillo": "sonnet", "construir": "sonnet", "revisar": "sonnet", "subagentes": "sonnet", "leer": "haiku" },
"comandoCodex": ["codex"],
"pausaLimiteCodexMinutos": 30
```

- `respaldoCodex: false` (por defecto): si Claude pasa el umbral, **solo se anota en el log** y se sigue con Claude; si se
  agota, las tarjetas esperan al reinicio. Con `true`, los pasos de Claude pasan a Codex mientras tanto.

- **Cómo se llama a Codex.** En el worktree de la tarjeta, sin preguntar nada:
  `codex exec --cd <worktree> --sandbox workspace-write --skip-git-repo-check --color never --output-last-message <archivo> -`
  (el prompt va por la entrada; para planear con Codex, `--sandbox read-only`). Nunca con
  `--dangerously-bypass-approvals-and-sandbox`. Corre con el mismo entorno seguro que Claude (sin base de datos).
- **Codex solo escribe archivos.** El commit, las zonas protegidas, tsc / build / pruebas, el lint, el ensayo
  de la migración y la subida los sigue haciendo el trabajador, igual que antes.
- **La revisión.** Cuando construye Codex, después Claude (el motor de `revisar`) mira el cambio contra el plan
  y arregla lo que encuentre. Si la revisión falla, no se pierde lo construido: siguen las verificaciones. Con
  `"revisar": "ninguno"` no hay revisión aparte. Lo que construye Claude no pasa por otra revisión (Claude ya se
  revisa con un subagente).
- **Si Codex se agota** (el aviso de ChatGPT: "You've hit your usage limit… try again in…", 429, quota), la
  tarjeta se **suelta sin ERROR** (vuelve a PLAN_APROBADO sin gastar el intento) y Codex no se usa por
  `pausaLimiteCodexMinutos`. **No pasa a Claude**, salvo con `"respaldoClaude": true`: entonces Claude construye
  desde cero en la misma rama.
- **Qué motor hizo qué.** El log lo dice (`[s1 abcd1234] construir: motor: codex`), el plan termina con
  "Plan escrito con: Claude Code" (o Codex) y el resultado de la tarjeta trae `motor`
  (`{ plan, construir, revisar }`) y la línea "Motores: plan claude · construir codex · revisar claude".

### La revisión de los 4 (29-oct-2026, `lib/revisores.mjs`)

Después de construir (build y pruebas OK) y ANTES de subir, cuatro revisores miran el diff contra el plan aprobado:
**seguridad**, **experiencia**, **diseño** y **código** (idea de la "software factory" de zazencodes, sin instalar nada).
Cada uno contesta `APROBADO` o `CAMBIOS` con hasta 5 líneas `- <archivo>: <qué cambiar>`; solo problemas reales dentro
del plan, nada de gustos. Si el cambio no toca pantallas (`.tsx`, `.jsx`, `.css`…), experiencia y diseño ni se lanzan
("no aplica"). Si alguno pide cambios, **el mismo que construyó** corrige y se re-revisa solo a los que pidieron;
máximo `revision.vueltas` (2) correcciones. Si sigue sin pasar: ERROR `revision_no_paso` (no se repara sola).

- **En la nube** la hace la propia sesión: lanza los 4 como subagentes Sonnet (en primer plano), corrige ella misma, deja
  commits vacíos de progreso `revision: R1 seguridad=OK experiencia=NA diseno=NA codigo=CAMBIOS` (el Coordinador los
  lee en `esperarResultado`, los pasa al panel y cuentan como señal) y termina con
  `resultado: build=OK tests=OK segundos=N revision=OK` o `… revision=FALLO revisor=<x> motivo=<…>` (en el cuerpo, una
  línea por revisor). Un `resultado:` viejo sin `revision=` sigue valiendo (el resumen dice que no consta).
- **En aizen1** cada revisor es `claude -p --model <modelos.revisar> --permission-mode plan` (solo lee; con el diff en el
  prompt) y corren a la vez; el que corrige es el mismo motor y modelo de construir. Va antes de la verificación
  completa del Coordinador (tsc, build, pruebas, lint), así esa verificación cubre también las correcciones.
- Log: `revisión vuelta 1: seguridad APROBADO · experiencia no aplica · diseño no aplica · código CAMBIOS (1)`,
  `corrijo lo que pidió la revisión (corrección 1 de 2): código: …`, `Revisión (4 revisores): APROBADA tras 1 corrección — …`.
- Panel "Coordinador en vivo": la etapa `revisando` con la vuelta (R1, R2…) y cada revisor (gris, verde, rojo).
- `"revision": { "activa": false }` la apaga (en aizen1 y en la instrucción de la nube).
- Modelos: seguridad en Opus (`modelos.revisarSeguridad`), los otros 3 en `modelos.revisar` (Sonnet); en la nube el prompt dice el
  `model` de cada subagente.
- Si no pasa: la tarjeta queda en ERROR con **2 líneas** para el dueño (por qué se paró: qué revisor y qué pidió / la decisión que
  necesita como pregunta cerrada, p. ej. "¿Lo subo así, lo corrijo con tu indicación o lo cierro?"). En la nube las redacta la
  misma sesión (`DUEÑO 1:` / `DUEÑO 2:` en el cuerpo del commit); si no las deja bien, o en aizen1, las arma el Coordinador.
- **Criterios de aceptación** (`lib/criterios.mjs`, espejo en `reglas-riesgo.ts`): el plan termina con `CRITERIOS DE ACEPTACIÓN:`,
  `FUERA DE ALCANCE:` y `SUPUESTOS:` (antes de `PREGUNTAS ABIERTAS:`). Un plan nuevo sin criterios, o con un supuesto que es una
  decisión de negocio (precios, textos públicos, gratis o pagado, dinero, gasto en Meta Ads), espera el sí del dueño. Quien
  construye comprueba cada criterio y deja `CRITERIO <n>: OK|FALLA — <cómo y qué mostró>` (en su resumen, o en el cuerpo del
  `resultado:` en la nube); el revisor de código pide CAMBIOS si uno no se cumple o no tiene evidencia. Los planes viejos ya
  aprobados sin estas secciones se construyen como antes.

**Pantallas: capturas en celular y computador (obligatorias).** Si el cambio trae `.tsx`, `.jsx` o `.css`, los revisores de
experiencia y diseño nunca son «no aplica»: miran capturas del celular (390 px) y del computador (1280 px), tomadas con
`npx playwright screenshot` y guardadas en `docs/capturas/<id-corto>/`. El commit «resultado:» lleva una línea
`CAPTURA: celular <ruta>` y otra `CAPTURA: computador <ruta>` por pantalla; si no se puede tomar la foto, `revision=FALLO`.
Si experiencia o diseño no responden en un cambio con pantallas, cuentan como CAMBIOS («no respondió: vuelve a revisar en
celular (390 px) y computador con las capturas»); seguridad, código y los cambios sin pantallas siguen como antes. Piden
cambios por las 5 reglas fijas de [`docs/diseno.md`](../docs/diseno.md), que leen antes de revisar junto con «Decisiones de
Magilus» (el bloque CEREBRO de la tarea): celular primero a 390 px, solo shadcn y colores del tema, cero texto explicativo,
un solo botón principal y pantalla abierta de verdad (capturas). El bloque de la nube con los 4 revisores mide unos 5 000
caracteres y la parte fija de la instrucción, unos 11 000 de los 24 000 que admite `claude --cloud` (hay una prueba). Parte 1: todavía no hay candado que compruebe las líneas CAPTURA.

### Alerta de uso de Claude

Cada 5 minutos (`vigilarUsoMinutos`; cada 2 desde el 70 % o en pausa: `pausaUso.vigilarCercaMinutos`) el trabajador corre `claude -p /usage` y lee algo así:

```
Current session: 36% used · resets Oct 23, 3:20pm (America/Bogota)
Current week (all models): 6% used · resets Oct 30, 7am (America/Bogota)
```

- Si la sesión o la semana llegan a `umbralClaude` (80 % por defecto): con `respaldoCodex: true`, **todos los
  pasos van con Codex** hasta que baje (`Claude al 83 % (sesión): planear y revisar pasan a Codex hasta 3:20pm`);
  con `respaldoCodex: false` (hoy) se sigue con Claude y solo se anota en el log.
- **Sin WhatsApp por cruzar el umbral** (26-oct-2026, decisión del dueño: "solo cuando sea súper importante"): el cruce
  solo queda en el log y en el panel (lo que sí avisa es la pausa por uso, ver abajo). Lo último visto queda en
  `<carpetaTrabajo>/estado-uso.json`.
- Si no puede leer el uso, lo anota en el log y sigue como si estuviera bajo el umbral (no inventa números); a la 3.ª falla seguida avisa UNA vez.
- Si Claude de verdad llega a su límite, la tarjeta se suelta sin error y Claude se pausa
  `pausaLimiteMinutos`; mientras tanto sus pasos van con Codex.
- **El único WhatsApp que manda el Coordinador** es el del límite: si Claude se agota y no queda otro motor para
  planear ni construir (todo en pausa), manda UN aviso por pausa con la hora de vuelta
  (`crm.aviso(texto, "limite")` → `POST /api/trabajador/aviso`). El CRM solo deja pasar los avisos con tipo
  `"limite"` o `"necesita"`; sin tipo los descarta sin error (así el manual de la noche y la autoactualización ya
  no mandan WhatsApp). Los demás avisos al dueño (Coordinador caído, sin trabajo, trabado, necesita al dueño) los
  calcula el CRM solo (`services/avisos-al-dueno.ts`).
- **Para que llegue**: guardar el número personal del dueño en la caja "Avisos de Sistemas por WhatsApp" de
  Mi empresa → Claude (ya no en la AppSetting a mano) y tener la línea Admin conectada. Sin número no sale nada y la
  caja lo dice. Este cambio corre en aizen1: `git pull` y reiniciar la tarea.

### Pausa por uso de Claude (26-oct-2026)

Todo el desarrollo se construye en la nube de Claude: si el plan se agota se cae TODO (desarrollo, voz y chat del dueño).
Por eso, al llegar al **umbral** (80 % por defecto, de 50 a 95) de la sesión **o** de la semana, el Coordinador entra en
**"Pausado por uso de Claude"** (`lib/pausa-uso.mjs`):

- No toma tarjetas nuevas (ni planear, ni construir, ni con Codex), y no corren el trabajo de noche del manual ni el recogedor de errores.
- Detiene con orden lo que corre: planear y construir (en aizen1 y en la nube) se cortan y la tarjeta vuelve a la fila
  **sin ERROR y sin gastar intento** ("Pausado por uso de Claude"). Al construir en aizen1, lo ya escrito queda en
  `<carpetaTrabajo>/intentos/<id>/trabajo.patch` y al retomar se reaplica y el agente recibe "RETOMADA: … ya está aplicado".
  **Subir** no usa Claude: termina (cortarlo a medias es más peligroso).
- UN WhatsApp (tipo `limite`): "⛔ Se paró todo: el uso de Claude llegó al 80 %. Se reanuda el <día y hora de Bogotá>." Se manda una
  vez por pausa y queda guardado en `estado-uso.json` (un reinicio del Coordinador no lo repite); en horas de silencio sale a las 7 a. m.
- Sigue leyendo el uso durante la pausa. Sale cuando una lectura nueva baja del umbral (o el dueño apaga el interruptor) y avisa
  en una línea: "✅ Volvió a trabajar: el uso de Claude se reinició." Las tarjetas detenidas se retoman solas y primero.
  Si pasa la hora de reinicio + 30 min y no se puede leer nada, la pausa se levanta sola.
- Si no se puede leer el porcentaje (3 lecturas malas seguidas) **no se pausa** (no hay número): el panel dice "No pude leer el uso
  de Claude desde las …" y sale UN solo aviso, hasta que haya una lectura buena y vuelva a fallar.
- El **interruptor y el umbral** se cambian en el panel "Coordinador en vivo → Uso de Claude" (solo el dueño; AppSetting
  `tablero:pausa-uso-claude:<negocio>`); el CRM se los devuelve al Coordinador en la respuesta del latido. Si el CRM no responde,
  vale `pausaUso` de `config.local.json` (`activa`, `umbral`, `cercaDesde`, `vigilarCercaMinutos`).
- Los Agentes de Ventas y Marketing de aizen1 **no** son parte del Coordinador y no se pausan con esto. Codex también para.

### Riesgo BAJO / ALTO (desde el 24-oct-2026)

El CRM aprueba solo las tareas sencillas y de riesgo BAJO; lo importante sigue esperando el sí del dueño.
El trabajador aporta tres cosas (las reglas están en `src/features/tableros-inteligentes/services/reglas-riesgo.ts`
y se espejan en `lib/riesgo.mjs`):

- **Al planear**: el plan trae, en sus primeras líneas, `RIESGO: BAJO — <motivo>` o `RIESGO: ALTO — <motivo>`.
  Es BAJO solo si no toca zonas protegidas, la migración no existe o es aditiva, no toca dinero, permisos ni
  mensajes a clientes, y no toca el trabajador ni las reglas de aprobación. Con duda, ALTO. Si la tarjeta
  ya trae `riesgo` y `riesgoMotivo`, el prompt lo menciona. El prompt también pide no escribir DROP, DELETE,
  UPDATE, RENAME ni TRUNCATE en la parte 4 (migración) salvo que de verdad se usen, porque el CRM la revisa
  por palabras.
- **Al construir**: el resultado trae `archivos` (las rutas que de verdad cambió, hasta 300) y
  `migracionDestructiva` (las palabras de SQL destructivo de las migraciones nuevas, `[]` si es aditiva o no
  hay migración). Si hay algo destructivo, `pruebas` lleva una línea `⚠ migración con cambios destructivos: ...`;
  no hace fallar la construcción. El CRM usa ambos para la última revisión de riesgo.

**Ojo**: un trabajador sin actualizar no manda la línea de riesgo ni `archivos`, y el CRM cuenta sus planes como
ALTO (siguen pidiendo la aprobación del dueño). Para que funcione la aprobación automática hay que actualizar el
trabajador del PC **aizen1** (`git pull` y reiniciarlo).

### El latido y el panel "Coordinador en vivo" (desde el 24-oct-2026)

Cada 15 segundos el Coordinador manda un **latido** al CRM (`POST /api/trabajador/latido`, con la misma clave
`aizen_trab_...`; `lib/latido.mjs`) para la pestaña **Coordinador en vivo** de Tablero IA (solo para el dueño y el
ADMIN). Lleva:

- las tareas que tiene en las manos: etapa (planeando, construyendo, **probando**, subiendo), dónde corre
  (aizen1; **GitHub Actions** con el link del workflow mientras espera las pruebas automáticas al subir; la
  nube de Claude queda preparada pero hoy no se usa), el modelo (Opus / Sonnet / Haiku), cuándo empezó y en qué
  intento o reparación va;
- la carga de aizen1: procesador y memoria en %, memoria usada de la total en GB y el disco libre de
  `carpetaTrabajo` (`lib/recursos.mjs`), y si está **esperando a que el PC se desocupe**;
- las tarjetas que dejó esperando en fila por chocar con lo que corre, con el motivo;
- si Claude (o Codex) llegó a su límite de uso y cuándo termina la pausa.

El latido es solo información: si el CRM no contesta (o es uno viejo que no conoce la ruta), el Coordinador sigue
trabajando igual y lo anota una sola vez en el log. El CRM guarda solo el último y, si pasan más de 2 minutos sin
recibirlo, el panel dice **"Coordinador apagado o sin conexión"**. Un Coordinador sin actualizar (sin `lib/latido.mjs`)
hace que el panel diga "apagado": para verlo hay que hacer `git pull` en aizen1 y reiniciarlo.

### Reparar solo (desde el 24-oct-2026)

Antes, si algo fallaba, la tarjeta se reintentaba igual o quedaba en ERROR sin decir por qué. Ahora, cuando una
etapa falla, el Coordinador (`lib/bucle.mjs`, `lib/diagnostico.mjs`):

1. **Diagnostica**: guarda el error completo y el log del intento (`<carpetaTrabajo>/intentos/<id>/`), lo clasifica
   en una categoría (`no_compila`, `fallan_pruebas`, `lint`, `choca_con_main`, `migracion`, `limite_claude`,
   `tiempo_agotado`, `sesion_atascada`...) y escribe la causa en UNA línea.
2. **Decide**: *esperar* (límite de uso de Claude, PC lleno, carpeta trabada: no cuenta como intento ni como
   reparación), *reparar* (el siguiente intento recibe la causa y el error exacto y corrige solo eso; hasta 3),
   *partir* (si es muy grande, la divide en 2 a 4 tarjetas que dependen una de otra y se hacen en orden) o
   *escalar* (después de 3 reparaciones queda en ERROR con un resumen de 3 líneas: qué falló, qué se probó y qué
   necesita del dueño).
3. Cada paso queda en la ficha de la tarjeta ("Por qué está en ERROR" e "Intentos").

**Sin reintentos ciegos (29-oct-2026, el 62 % del uso semanal se fue en reintentos):**

| Categoría | Qué pasó | Qué hace el Coordinador |
|---|---|---|
| `nube_sin_resultado` | la sesión de la nube no dejó `inicio:` ni ningún commit en `nube.sinSenalMinutos` (20), o no dejó `resultado:` en `nube.esperaMinutos` (120) | desde el 25-nov-2026 es una de las **fallas repetidas** (abajo): se reintenta en una sesión nueva de la nube, con el link en la causa |
| `nube_pregunta` | la sesión dejó el commit vacío `pregunta: <…>` (no pregunta en el chat) | ERROR enseguida con la pregunta y el link |
| `nube_sin_acceso_repo` | `claude --cloud` no conectó el repo (log: "GitHub app is not installed" / `github_preflight_failed`) o la sesión fija no responde | ERROR enseguida ("la nube no tiene acceso al repo"); el proyecto no va a la nube en `nube.sinAccesoMinutos` (60); **no se repara sola** |
| `revision_no_paso` | los 4 revisores (ver "La revisión de los 4") siguieron pidiendo cambios tras 2 correcciones | ERROR con el revisor, lo que pide y el link de la sesión; **no se repara sola** |
| `plan_con_preguntas` | el plan aprobado SOLO trae "PREGUNTAS ABIERTAS:" o frases como "hay que confirmar", "antes de construir hay que", "lo que no revisé" (`lib/preguntas-abiertas.mjs`, espejo en `reglas-riesgo.ts`) | no se construye: ERROR + aviso "necesita"; si el dueño aprobó el plan tal cual, sí se construye |
| `choca_con_main` | main cambió los mismos archivos mientras se construía (conflicto en el rebase, push rechazado, o lo que verificó la nube cambió) | se reconstruye desde el main más nuevo **sin gastar reparación** (`/reparar` con `cuenta: false`: intento "esperar" que no cuenta); al 4.º choque seguido (`TOPE_DE_CHOQUES_SEGUIDOS` = 3, igual en el CRM) escala |
| `choque_de_logica` | lo nuevo de main y la tarea no encajan: la sesión que junta el choque contestó `CHOQUE_DE_LOGICA` o el conflicto está en una migración | ERROR enseguida; **no se repara sola** |
| cualquier otra | la MISMA categoría ya falló 2 veces en la tarjeta (todos los intentos, `TOPE_DE_FALLAS_IGUALES`) | escala (salvo `limite_claude`, `pc_sobrecargado`, `carpeta_trabada`, `coordinador_cortado` y `choca_con_main`, que tienen su tope de esperas o de choques, y las fallas repetidas de abajo) |

**Las 4 fallas repetidas: una sola alerta, y solo tras 3 intentos distintos (25-nov-2026, `ESTRATEGIAS_DE_LAS_FALLAS` en
`lib/diagnostico.mjs`).** La nube sin señal, Claude que no cambió nada, las pruebas que fallaron y la subida que no arrancó
ya no escalan a la 2.ª falla igual. Usan el tope de 3 reparaciones del CRM (`puedeReparar`; la subida, su
`TOPE_INTENTOS_DE_SUBIDA` de 3) y cada reparación prueba una estrategia **distinta**, marcada en la causa del intento:

| Falla | Categoría | Estrategias, en orden |
|---|---|---|
| la nube no dio señal | `nube_sin_resultado` | `sesion_nueva` (siempre una sesión nueva, nunca la de antes) → `opus` → `plan_nuevo` |
| no cambió nada (y no está en main) | `no_cambio_nada` | `plan_nuevo` (se vuelve a planear con el main de hoy) → `opus` → `nube` |
| fallaron las pruebas | `fallan_pruebas` | `arreglo` (con el log completo) → `opus` → `nube` (se construye y verifica en la nube) |
| subió y no arrancó | `subida_revertida` | «Arreglo de subida: …» o reintento (ver "Subida deshecha"); antes de deshacer espera el piso de 15 min y lee `/var/log/crm-actualizar.log` por SSH |

- Si la estrategia que toca ya se probó **con la misma causa**, no cuenta como distinta: se pasa a la siguiente de la lista.
- Al reparar unas pruebas que fallaron, el intento siguiente recibe la **ruta del log completo** del intento
  (`intentos/<id>/…log`, que termina con la salida del comando que falló) y sus **últimas 30 líneas**, no solo la
  primera línea que falló.
- Los intentos intermedios **no crean alertas** (ni ERROR ni WhatsApp). La falla que llega después de 3 intentos distintos
  escala UNA vez con `/error` y `agotado: true`, con un resumen de 3 líneas (qué se intentó, la causa en palabras sencillas y
  la decisión). El CRM deja **una sola alerta** en /cliente/alertas, solo en la página y sin WhatsApp, con la clave
  `auto:trabado:<id>:ERROR` (`esSubidaAgotada` y `avisoDeSubidaAgotada` en `avisos-al-dueno.ts`).

Además: un plan con preguntas abiertas no se aprueba solo (queda PLAN_LISTO con el motivo), y una tarea cuyo plan
toca **más de una parte del sistema** (`src/modules/X`, `src/features/X`, `src/app/<área>`, `scripts/X`, otro
repo o un cron en aizen1; `lib`, `prisma`, `app/actions`… no cuentan) se parte antes de construir, en aizen1 y en
la nube (`reparto.mjs: partesDelSistemaDelPlan`). Las partes heredan la aprobación si no traen partes del sistema
que el plan no nombre (por ruta o por tema).

Lo que se guarda cuando un comando falla (`lib/procesos.mjs`): las líneas que fallaron (`not ok`, `error`,
`FAIL`...) con un poco de contexto, las últimas 60 líneas, y la salida COMPLETA en un archivo
(`intentos/<id>/salida-...log`). El diagnóstico lee todo eso, no solo el final.

**Sesión de construir**: no puede lanzar subagentes ni tareas en segundo plano ni quedarse esperando (`Agent` y
`Task` van en `herramientasProhibidas`); lo hace todo ella, en orden y en primer plano. Al planear sí puede usar
subagentes.

**Sesión atascada** (`lib/atasco.mjs`): cada minuto se mira si la sesión de Claude tocó archivos (`git status`)
o usó el procesador (ella o sus hijos). Si pasan `atasco.minutos` (15) sin ninguna de las dos, se corta con la
causa `sesion_atascada`; el siguiente intento recibe la orden de no esperar nada, y si se vuelve a atascar la
tarea se parte. En `config.local.json`: `"atasco": { "minutos": 15, "revisarCadaSegundos": 60,
"cpuMinimaSegundos": 0.3 }` (`minutos: 0` lo apaga).

**Aviso "carpeta sin confianza" de Claude Code**: no es la falla (los permisos del Coordinador van en los
argumentos con que arranca cada sesión, no en `.claude/settings.json`) y el diagnóstico ignora esa línea. Para
que deje de salir, abrir Claude Code una vez en la carpeta del repo y aceptar "confiar en esta carpeta" (a
mano), y no dejar en `.claude/settings.json` permisos de un solo uso.

**Orden al subir este cambio**: primero sube el CRM (trae la migración `20261024120000_tablero_intentos`) y
después se actualiza el Coordinador en aizen1 (`git pull` y reiniciarlo). Al revés, el Coordinador nuevo
llamaría rutas (`/reparar`, `/partir`, `/arranque`) que el CRM viejo todavía no tiene (el Coordinador lo
nota: si /tomar no trae `topeReparaciones`, se porta como antes).

**Medir antes de planear, esperar a otra, no chocar y recoger los errores viejos (26-oct-2026)**:

- *Medir el tamaño* (`lib/medir.mjs`, `medirAntesDePlanear` en `lib/bucle.mjs`): antes de abrir la sesión de plan se
  mira la tarjeta (largo del texto, puntos que pide, migración, pantalla o módulo nuevo, agente nuevo). Grande → se
  parte en 2 a 4 hijas pequeñas, en orden y unidas con flechas, que quedan "aprobadas, por planear" (sin plan copiado);
  dudosa → una consulta corta con Haiku; chica → a planear. Una parte, una ya partida o una que viene de una
  reparación no se vuelve a partir. En `config.local.json`: `"medir": { "activo": true, "puntosGrande": 4,
  "puntosDudosa": 2, "consultaHaiku": true }`.
- *Esperando a otra*: si el texto nombra otra tarjeta (su id) como molde o requisito, el Coordinador pone la flecha de
  dependencia (`/depender`) y la tarjeta vuelve a la fila con "Esperando a «X»" (o "…, que está en error"), sin ERROR
  y sin contar intento. No es un estado nuevo: se calcula con las flechas.
- *No chocar* (`lib/candado-de-build.mjs`): un solo build a la vez por carpeta. Si aparece "Unable to acquire lock /
  another instance of next build", espera `candadoDeBuild.esperaSegundos` (60), limpia el candado viejo y reintenta
  (hasta `maximoEsperas`, 10). Esas esperas no cuentan como intento ni se descuentan del reloj de la etapa.
- *Recoger los errores viejos* (`lib/recoger-errores.mjs`): una vez al día, y la primera vez que arranca con este
  cambio, revisa las tarjetas en ERROR (`/errores`), les aplica el diagnóstico y las reintenta, las parte o deja UNA
  línea para el dueño (`/:id/recoger`). Máximo 6 por día y 2 recogidas por tarjeta
  (`"recogerErrores": { "maximoPorDia": 6, "maximoPorTarjeta": 2 }`). La fecha de la última recogida va en
  `<carpetaTrabajo>/recoger-errores.json`; las veces y la línea, en `resultado.recogida` de la tarjeta.
- El panel "Coordinador en vivo" y `ver_coordinador` muestran "En error: N" y "Esperando a otra: N" con la lista.

**Dependencias**: una flecha marcada "esto depende de aquella" (`conectar_tarjetas` con `depende`, o el botón de
la ficha) hace que la tarjeta no se tome hasta que la otra esté HECHO.

### GitHub Actions revisa la rama (`ciDeRama`, desde el 26-oct-2026)

Antes, al terminar de construir, aizen1 compilaba y corría todas las pruebas (lo que más carga el PC). Con
`repos.<x>.ciDeRama.activo: true` el orden es otro (necesita el workflow de GitHub que corre build, tipos, pruebas y
lint en cada rama `tablero/**`):

1. Se **sube primero la rama** `tablero/...` (nunca `main`; mismo `pushDeRama` de siempre).
2. Se espera el resultado de Actions para ese commit (`esperarCiDeRama()`: `gh run list --commit` + `gh run watch --exit-status`;
   solo un número cuenta como corrida). Mientras espera, el panel "Coordinador en vivo" muestra "en GitHub".
3. **Pasa:** aizen1 no compila ni prueba. En "pruebas" queda "✔ verificado en GitHub Actions (corrida N)" y el resultado
   trae `linkWorkflow` (la tarjeta muestra "Ver workflow de GitHub Actions") y `verificadoEn: "github-actions"`.
4. **Falla:** se trae `gh run view <corrida> --log-failed`; el error (`ErrorDeEtapa`) lleva las líneas que fallaron y las
   últimas 30, con la categoría según el paso ("no compila", "fallan pruebas" o "lint"). La autorreparación las recibe tal cual.
5. **No responde en `minutos` (20):** no aparece la corrida, `gh` sin sesión, la corrida se pasa del tiempo o termina sin
   un paso fallido que leer. Se compila y prueba en aizen1 como antes, y queda "⚠ Actions no respondió en 20 min: se compiló en aizen1".
   El lint de main solo se mide en este caso.
6. **El ensayo de migraciones contra producción (BEGIN…ROLLBACK) sigue en aizen1** (las claves no van a GitHub).
7. Lo que vuelve de la nube con `confiarEnResultado` ya no compila en aizen1: no usa Actions. `subir()` (a main) no cambia.

**aizen1 ya no compila:** sube la rama y espera a Actions (workflow `.github/workflows/ci-tablero.yml`, «CI tablero»; corre tipos,
lint, build y todos los `test:*` salvo `test:e2e` con `scripts/correr-pruebas-ci.mjs`). Para Gestion y messenger-basic la plantilla
está en `trabajador-tablero/plantillas/ci-tablero.yml` (se copia tal cual y se quitan los pasos de Prisma o Lint si no existen; su
`ciDeRama` viene en `config.example.json` con `activo: false`). El ensayo de migraciones contra producción (BEGIN…ROLLBACK,
`lib/ensayo.mjs`) sigue en aizen1, porque las claves no van a GitHub. Para prenderlo, copiar el `ciDeRama` al `config.local.json`.

`ciDeRama` = `{ activo, buscar, esperar, log, minutos }` (comandos con `{commit}` y `{run}`; ejemplo en `config.example.json`).
Apagado, todo funciona como antes.

### La prueba de arranque antes de subir (10-dic-2026, `lib/prueba-de-arranque.mjs`)

Antes de empujar a `main`, y después del ensayo de la migración, el Coordinador arma la imagen de producción **del commit que va a
subir** en el servidor y la prende en un contenedor de prueba: una red interna de docker (sin salida al exterior), un Postgres vacío
desechable, las mismas variables que el contenedor de producción (entran por stdin, nunca en la línea de comandos ni en los logs) y un
puerto distinto. Espera hasta `esperar.segundos` (300 por defecto) a que `/api/version` responda 200 con el commit. Si no responde, **no
se sube nada**. Siempre se limpian contenedores, base, red e imagen. Se arma de a una prueba a la vez y con `nice`.

Se configura en el repo, en el bloque `pruebaDeArranque` (ver `config.example.json`): `activo`, `construir`, `variables`, `correr`,
`esperar { url, segundos }`, `logs` y `limpiar`. **Para apagarla**: `"activo": false` (o quitar el bloque); sube como antes y no toca el
servidor. **Si falta memoria o disco** al armar la imagen (`Cannot allocate memory`, `no space left on device`, código 137), la prueba
se **salta**: no es culpa del cambio, la subida sigue y la tarjeta dice «prueba de arranque saltada». Una falla de red o de ssh se
reintenta una vez antes de contarla.

**Si falla: reparación automática.** Una sola vez, por el mismo camino de «reparar» (una sesión corta de Claude en el worktree, sin
terminal ni subagentes) con el log y la causa en sencillo. Si la causa es una migración, se le pide una migración **nueva, aditiva y
escrita a mano** (nunca editar una que ya existe). Se descarta lo que toque un `.env`, una zona protegida o una migración vieja. Luego
se repiten el ensayo de la migración y la prueba de arranque. Si pasa, sube. Si falla otra vez, la tarjeta queda en **ERROR** con el log
y se manda **un solo aviso** `arranque` (ver abajo). No suma al tope de subidas deshechas (`TOPE_INTENTOS_DE_SUBIDA`) ni crea la tarjeta
«Arreglo de subida», porque no se subió nada.

**El aviso `arranque`.** `POST /api/trabajador/aviso` acepta el tipo `arranque`: va al WhatsApp del dueño por la línea Admin (como
«necesita», pero siempre urgente), con 3 líneas o menos: qué tarjeta, qué pasó y la causa. Respeta las horas de silencio (9 p. m. a
7 a. m.: de noche no sale el WhatsApp, pero la alerta queda en la página) y deja un candado por tarjeta (`coord:arranque:<id>`) para no repetirlo. Si el aviso no sale, la tarjeta igual queda en ERROR.

**El log con `--since`.** Cuando una subida real falla y se deshace, el log del arranque ya no se lee con la ventana fija de 3 o 10 min:
se lee `docker logs --since <hora ISO de la subida>` (la hora del push). Si el comando configurado (`repo.logsArranque` o `ssh.logs`)
ya trae `--since`, se reemplaza; un comando que no es `docker logs` queda igual. Si aun así no hay ni una línea, el error escribe
«Comando: … / Devolvió: …» (el comando, su código de salida y su stderr), nunca un error vacío ni «No quedó causa». Una causa de
«falta una variable» (`Missing env`, `environment variable`, `NOMBRE_EN_MAYUSCULAS is not defined`) dice cuál variable es.

### La versión de Postgres de las pruebas (25-nov-2026)

Las pruebas de SQL corren en la **misma versión mayor de Postgres que producción**. La versión está escrita en un
solo lugar: `src/lib/postgres-produccion.json` (`mayor`; hoy 15, marcada como provisional hasta leerla en producción).
El porqué: la consulta de contactos internos de la Bandeja (Bandeja sin internos) usaba `pg_input_is_valid`, que es de
Postgres 16. Las pruebas pasaban porque PGlite es Postgres 17, y en producción la consulta fallaba.

Cada prueba abre su base con `abrirBaseDePruebas()` (`scripts/lib/base-de-pruebas.mjs`): con `PRUEBAS_POSTGRES_URL` crea
una base al azar en ese Postgres real y la borra al cerrar; sin ella usa PGlite. `npm test` (`scripts/correr-pruebas-ci.mjs`)
levanta `postgres:<mayor>-alpine` con Docker y pasa la URL a todas. Qué pasa en cada sitio:

- **GitHub Actions («CI tablero»)**: Postgres real obligatorio (`PRUEBAS_POSTGRES_OBLIGATORIO=1`); sin Docker, falla.
- **aizen1**: Postgres real si tiene Docker; si no, PGlite más el chequeo estático, y lo avisa ("sin Docker: SQL en PGlite + chequeo estático").
- **La nube**: no hay Docker, así que PGlite más el chequeo estático. Lo que de verdad decide es «CI tablero».

El chequeo estático es `npm run test:sql-version-postgres`: lee el SQL de `src/`, `prisma/migrations/` y `scripts/` y falla
si usa algo de una versión mayor que la de producción (dice archivo, línea y desde qué versión). Para un falso positivo se
pone en esa línea el comentario `sql-version-ok: <motivo>`, siempre con el motivo. `npm run test:version-postgres-de-pruebas`
comprueba que el JSON sea válido y, con Postgres real, que la base de pruebas sea de esa mayor y no tenga `pg_input_is_valid`.

Quedan en PGlite a propósito solo `trabajador-tablero/pruebas/probar-trabajador.mjs` (es el trabajador) y
`scripts/check-velocidad-bandeja.mjs` (usa un pool falso, no una base).

**Si cambia la versión de producción:** cambiar `mayor` en `src/lib/postgres-produccion.json` (y poner `provisional: false`) en una
tarjeta. `scripts/levantar-postgres-de-pruebas.mjs` la lee de ahí y no tiene la versión escrita. El MCP `que_es_esta_aplicacion`
lee la versión en vivo y avisa si no coincide.

### Actualizar aizen1 al flujo nuevo

1. Traer el código nuevo (`git pull` en la copia del repo de donde corre el trabajador).
2. En `config.local.json`: los repos suben solos sin la clave (poner `"subirSolo": false` en el que no deba), copiar la zona
   `CHATS` y los globs ampliados de `BOT_VENTAS`, `LIBRO_V3` y `META_ADS` desde `config.example.json`, y
   poner `"subirMinutos": 44` en `tiempos` (o quitar la línea).
3. Reiniciar el trabajador (la tarea programada o el `node trabajador-tablero/trabajador.mjs`).

Mientras no se haga, sigue funcionando como antes.

## Configurar y arrancar (pasos para el dueño)

1. **Crear la clave.** En el CRM, Tablero IA (página de inicio, el listado de tableros) → sección **Trabajador** (solo el dueño o el ADMIN) →
   "Crear clave". Copiarla: se muestra una sola vez.
2. **Configuración.** En `trabajador-tablero/` copiar `config.example.json` a `config.local.json`
   (no se sube a git) y completar:
   - `claveTrabajador`: la clave del paso 1.
   - `carpetaTrabajo`: una carpeta fuera de los repos (ahí van los worktrees temporales y los logs).
   - `repos.*.ruta`: dónde está cada repo en este PC (`D:/Proyectos/AgenteLite`, `D:/Proyectos/Gestion`).
   - `ssh`: para el ensayo de migraciones en producción (`destino` = usuario@servidor con llave ssh sin
     contraseña; `psql` = cómo se llama a psql allá, por ejemplo `docker exec -i <contenedor> psql -U postgres`).
     Si no está y la tarea trae una migración nueva, el trabajador NO la entrega (queda ERROR).
   - `zonasProtegidas`: las rutas (globs) de cada zona (`CHATS`, `BOT_VENTAS`, `LIBRO_V3`, `META_ADS`).
     Las del ejemplo son un punto de partida: revisarlas.
   - `subirSolo`: sin la clave (o `true`), las tarjetas que pasan todo suben solas a producción; `false` lo apaga (quedan ERROR con el motivo).
   - `zonasQueSubenSolas`: las zonas que suben solas aunque estén en `zonasProtegidas` (`BOT_VENTAS`, `META_ADS`,
     `LIBRO_V3`, `CHATS`), con `vigilancia` y `ssh.logs` / `ssh.estado`. Hay que agregarlas al `config.json` real.
   - `subida`: cómo esperar el CI y comprobar la versión de cada repo.
3. **Requisitos del PC.** Node 20+, `git` (con permiso de push a los repos), `gh` logueado (`gh auth status`),
   `claude` logueado, `codex` logueado con ChatGPT (`codex login status`), y la llave ssh si se usa el ensayo
   en producción.
4. **Probar a mano** (una sola vuelta):

   ```
   node trabajador-tablero/trabajador.mjs --una-vez
   ```

   Sin tarjetas aprobadas dice "nada que hacer". Con la clave mal, avisa 401.
5. **Dejarlo andando.** A mano: `node trabajador-tablero/trabajador.mjs` (cada 60 s, Ctrl+C para parar).
   Para que arranque solo al iniciar sesión, correr UNA vez:

   ```
   powershell -ExecutionPolicy Bypass -File trabajador-tablero\instalar-tarea-windows.ps1
   ```

   (Registra la tarea programada "Trabajador Tablero IA". Para quitarla:
   `Unregister-ScheduledTask -TaskName "Trabajador Tablero IA" -Confirm:$false`.)
6. **Ver qué hace:** el log del día en `<carpetaTrabajo>/logs/trabajador-AAAA-MM-DD.log` (se guardan 14
   días), el "último uso" de la clave en el panel Trabajador, y la ficha de cada tarjeta.

Para cortarlo en seco: revocar la clave en el panel Trabajador (deja de entrar al instante).

## Autoactualización (25-oct-2026)

Cuando se sube código nuevo a main, el Coordinador se pone al día solo (antes seguía con el viejo hasta que alguien lo reiniciara a mano).

1. **Cada 10 minutos** (`autoactualizar: { activo: true, cadaMinutos: 10 }` en `config.local.json`; sin esa clave usa esos valores) hace `git fetch` en SU copia (la carpeta del repo desde donde corre) y mira si `origin/main` trae commits que toquen `trabajador-tablero/`. Si no tocan esa carpeta, solo hace `git pull --ff-only` (copia limpia) y sigue sin reiniciar.
2. **Si hay versión nueva**: deja de tomar tarjetas, espera a que terminen las que corren y lo anota ("versión nueva <hash>: no tomo más tarjetas…"). Desde el 27-oct-2026 la espera NO detiene la vuelta: el rescate, las notas de la bóveda y la marca de vida siguen, y cada 5 min anota "sigo esperando N tarjeta(s)…" (antes un `await` esperaba también a las de la nube, hasta 120 min, y el log quedaba mudo).
3. **Con 0 tarjetas**: guarda `<carpetaTrabajo>/actualizacion.json` (`{ anterior, nueva, cuando, estado: "probando" }`), hace `git pull --ff-only` (con cambios locales, sin fast-forward o en otra rama no actualiza: lo anota, avisa y no insiste con ese hash), prueba el código nuevo con `node trabajador-tablero/trabajador.mjs --probar-arranque` (carga la config e importa todos los módulos; no toma tarjetas ni habla con el CRM) y, si pasa, sale con código 0.
4. **Si no arranca**: `git reset --hard <anterior>` (solo en esa copia), estado `revertida` y aviso en una línea (el CRM lo descarta si no trae tipo "limite" o "necesita": queda en el log).
5. **El lanzador** (`lanzador.mjs`, sin imports del resto: solo `node:*`) es lo que la tarea de Windows corre en vez de `trabajador.mjs`. Al ver la salida 0 de una actualización lo relanza de inmediato (sin esperar los 5 min de la tarea); y si el Coordinador nuevo se cae en los primeros 3 minutos (código que pasó la prueba pero falla al correr), hace él mismo el `reset --hard` a `anterior`, marca `revertida`, avisa con `fetch` directo al CRM y vuelve a correr la versión anterior. Cuando el proceso nuevo completa su primera vuelta bien, el estado pasa a `ok` y el log dice "actualizado a <hash>". Sin el lanzador la actualización y la reversión por `--probar-arranque` funcionan igual, pero un código que pasa la prueba y luego se cae no se deshace solo, y el relanzamiento espera a la tarea (≤5 min). El lanzador mismo no se actualiza hasta el siguiente reinicio de la tarea.

**Cambiar la tarea de Windows para que use el lanzador** (una vez, en aizen1; la tarea sigue con su disparador y `MultipleInstances=IgnoreNew`):

```
$t = Get-ScheduledTask -TaskName 'Trabajador Tablero IA'; $a = $t.Actions[0]; $a.Arguments = $a.Arguments -replace 'trabajador.mjs','lanzador.mjs'; Set-ScheduledTask -TaskName 'Trabajador Tablero IA' -Action $a | Out-Null; (Get-ScheduledTask -TaskName 'Trabajador Tablero IA').Actions | Format-List Execute,Arguments
```

Para volver atrás, la misma línea con `-replace 'lanzador.mjs','trabajador.mjs'`. (Se pega en PowerShell tal cual; conserva el `conhost --headless` y la carpeta de trabajo.) Los cambios surten efecto la próxima vez que la tarea arranque el proceso (al reiniciar el Coordinador una vez).

Pruebas: `pruebas/probar-autoactualizar.mjs` (repos git temporales y un Coordinador falso).

## No colgarse: topes y perro guardián (27-oct-2026)

El 27-oct el Coordinador quedó ~25 min mudo con el proceso vivo (esperaba a las tarjetas de la nube para autoactualizarse). Ahora:

- **Cada trabajo de la vuelta tiene tope** (`lib/vuelta.mjs`): llenar 15 min, manual de la noche y recoger errores 30 min, bitácora de la noche 15, rescate 10, revisar de nuevo 2 (sigue por su cuenta), notas 5, autoactualizar 10. Si se pasa, se anota "lleva más de … sin terminar" y la vuelta sigue; no se vuelve a lanzar hasta que termine (nunca dos `llenar` a la vez). Cada pedido al CRM tiene además un tope duro propio (`crm.mjs`), aunque el fetch no respete la señal.
- **Marca de vida**: `<carpetaTrabajo>/vivo.json` con `pid`, `ultimaVuelta` (la última vuelta completa) y `ocupadoEn`/`ocupadoHasta` (qué hace y hasta cuándo puede tardar sin estar colgado).
- **Perro guardián** (`lanzador.mjs`): cada 30 s lee la marca; si max(`ultimaVuelta`, `ocupadoHasta`) tiene más de `perroGuardianMinutos` (config, 10 por defecto; 0 = apagado), mata el proceso con sus hijos y lo arranca de nuevo, con una línea en `logs/lanzador.log` y en el log del día. Solo vigila un Coordinador que ya escribió su marca (una versión vieja sin marca no se reinicia por eso). El lanzador nuevo empieza a vigilar cuando la tarea de Windows lo arranca otra vez.

Pruebas: `pruebas/probar-no-colgarse.mjs` (CRM falso que no contesta, marca vieja → reinicia).

## El manual de la noche

Las tareas **no editan** `docs/que-es-esta-aplicacion.md` (todas lo tocaban y por eso no corrían juntas): dejan una nota en `docs/cambios-pendientes/<id-corto>.md` (las instrucciones de construir, `promptDeConstruir` y `promptDeNube`, lo piden aunque el plan diga otra cosa). El detector de choques (`lib/choques.mjs`) ignora siempre el manual y esa carpeta.

Una vez al día, pasada la hora de la noche (`manual: { activo, hora, repo }` en `config.local.json`; por defecto `true`, 23 h de Bogotá y el repo `aizencrm`), `lib/manual-nocturno.mjs` —lo llama el bucle principal— hace esto, solo si hoy no se hizo y ninguna tarea está subiendo a main:

1. trae lo último de main y abre una copia aparte;
2. si no hay notas (sin contar el `README.md`), lo marca como hecho hoy y termina;
3. abre una sesión de Claude (Sonnet) que pasa cada nota a su sección del manual;
4. revisa antes de subir: solo cambiaron el manual y las notas, siguen todos los títulos `## ...` y se borraron justo las notas pasadas. Si algo falla, no sube nada;
5. hace el commit "manual: junta N notas de cambios pendientes" y lo sube a main sin forzar;
6. avisa en el panel (`crm.aviso`). Si la subida falla (main cambió), reintenta en una vuelta siguiente, hasta 3 veces por noche. El día hecho queda en `<carpetaTrabajo>/manual-nocturno.json`.

Pruebas: en `pruebas/probar-trabajador.mjs` (con el Claude falso).

## Bitácora de incidentes (24-nov-2026)

Cada falla de subida queda anotada para que la próxima sesión no la repita (`lib/bitacora.mjs`).

**Cuándo se anota.** Cuando una subida falla y el Coordinador ya decidió qué hacer (`lib/bucle.mjs`): la versión nueva no
arrancó, la vigilancia de 30 min la deshizo o falló el ensayo de migraciones. La entrada trae fecha (Bogotá), tarjeta, repo,
qué falló, la causa (si no se sabe: "causa no registrada", nunca se inventa), cómo se resolvió (reintento, tarjeta "Arreglo de
subida" o aviso en Alertas), la regla que deja, hasta 8 líneas del error y una clave estable `<!-- incidente:<tarjeta>:<fecha> -->`
con la que no se repite.

**Dónde queda.**

1. `<carpetaTrabajo>/incidentes/<repo>.md`: la entrada completa, al final del archivo (nunca se reescribe).
2. La bóveda del cerebro, `06 Tecnología/Bitácora de incidentes.md` (o la ruta de `bitacora.rutaEnBoveda`): una línea resumida.
   Solo con `boveda.ruta` puesta; si la bóveda falla, lo local queda igual.
3. `docs/incidentes.md` de cada repo (aizencrm y gestion): lo pasa el paso de la noche.

**El paso de la noche.** Una vez al día, pasada la hora del manual (`manual.hora`, 23 h de Bogotá por defecto), el bucle llama a
`crearBitacoraNocturna(...).revisar(planificador)`. No corre si hay alguna tarjeta en curso (`planificador.corriendo() > 0`), ni
mientras corre el manual o el recogedor. Por cada repo (aizencrm y gestion, los que estén en `repos`):

1. trae lo último de la rama base y abre una copia aparte (`<carpetaTrabajo>/wt/bitacora-nocturna-<repo>`);
2. lee `docs/incidentes.md`; si no existe, lo crea con su encabezado. Para gestion entra también T-875 (Gestión no arrancó,
   commit c42a476), que pasó antes de que existiera la bitácora (`INCIDENTES_CONOCIDOS`);
3. agrega al final solo las entradas de `<carpetaTrabajo>/incidentes/<repo>.md` cuya clave no está ya en el archivo;
4. si no hay nada nuevo, no hace commit; si hay, hace el commit "docs(incidentes): pasa N entrada(s) de la bitácora de
   incidentes" y lo sube a la rama base sin forzar.

No usa Claude: solo copia texto. Si git falla, no sube nada de ese repo, lo anota en el registro, avisa en el panel y lo reintenta
en una vuelta siguiente, hasta 3 veces por noche; el repo que ya quedó no se repite. El estado del día queda en
`<carpetaTrabajo>/bitacora-nocturna.json`. Tope de la vuelta: 15 min ("bitacora de la noche").

**El bloque "Incidentes ya vistos".** Las instrucciones de planear y construir (en aizen1 y en la nube, `lib/etapas.mjs`) llevan
las últimas entradas del repo: primero las de `docs/incidentes.md` y después las de la carpeta local que todavía no están ahí,
una línea por entrada ("- regla — causa"), bajo «Incidentes ya vistos en este repo: no los repitas». Sin entradas, no va el bloque.

**Configuración** (opcional, en `config.local.json`):

```json
"bitacora": { "rutaEnBoveda": "06 Tecnología/Bitácora de incidentes.md", "entradasEnPrompt": 15 }
```

`rutaEnBoveda`: el archivo de la bóveda donde va la línea resumida (dentro de la bóveda, sin `..`). `entradasEnPrompt`: cuántas
entradas van en el bloque (0 = ninguna).

Pruebas: `pruebas/probar-bitacora.mjs` (con un repo git de prueba y su remoto bare local).

## Notas nuevas del cerebro en la bóveda (26-oct-2026)

La cuenta de servicio de Google edita los archivos de la carpeta del cerebro, pero no puede **crear** uno nuevo en un Drive personal (403 `storageQuotaExceeded`). Esa carpeta es la bóveda de aizen1 (`D:/Magilus`, sincronizada con Google Drive para escritorio). Cuando el CRM necesita crear una nota (`cerebro_escribir` modo crear o "Pasar al cerebro" a un documento nuevo) deja un pedido PENDIENTE, y `lib/notas-boveda.mjs` —en el bucle principal, cada `boveda.cadaSegundos` (60)— lo crea:

1. `GET /api/trabajador/cerebro/notas-por-crear` -> las pendientes (las más viejas primero, máx. 20);
2. escribe `<boveda.ruta>/<ruta>` creando las carpetas que falten. **Nunca sobrescribe**: si el archivo ya existe, agrega el contenido al final después de una línea `---`. La ruta no puede salir de la bóveda (sin `..`, sin rutas absolutas ni de unidad, ni por un enlace) y solo `.md`/`.txt`; si no sirve, se marca ERROR con el motivo;
3. `POST` `{ id, estado: "CREADA" }` (o `"ERROR"` con `motivo`). Los ids ya escritos quedan en `<carpetaTrabajo>/notas-boveda.json`: si el aviso falló, la vuelta siguiente solo avisa, no escribe dos veces.

Se prende con `"boveda": { "ruta": "D:/Magilus" }` en `config.local.json` (sin ruta, apagado). Si la carpeta no existe (unidad sin montar) no marca nada y reintenta. Pruebas: `pruebas/probar-notas-boveda.mjs`.

## Qué modelo usa cada paso (27-nov-2026)

- **La regla** (`lib/modelos.mjs`): Opus planea; Sonnet construye, revisa, revisa seguridad y repara. El código la aplica, no una IA.
- **Cambiarla**: una línea nueva en `modelos.desde` de la config con una fecha más nueva, p. ej. `{ "fecha": "2026-12-01T12:00:00Z", "paso": "construir", "modelo": "opus" }`.
- **En aizen1** cada paso va con `--model <modelo>`.
- **En la nube**: una sesión nueva (`claude --cloud`) va con `--model`; la sesión fija también va con `--model` y, si la CLI lo rechaza, se avisa y se reintenta sin él.
- **La sesión dice su modelo** con `modelo=<id>` en la primera línea de su commit `resultado:` (p. ej. `resultado: build=OK tests=OK segundos=10 modelo=claude-sonnet-5-5`). Un commit viejo sin `modelo=` no rompe nada.
- **`(pedido)`** en la tarjeta quiere decir que el modelo solo se pidió en el prompt y no se pudo forzar.

## Qué modelo planea (11-dic-2026, `planeacion`)

Hoy 24 de 27 planes salieron en Opus (19 eran de UNA tarjeta, el bucle de «Ajustar T-1259»). La regla (`modeloParaPlanear` en `lib/modelos.mjs`, interruptores en `planeacion` de la config):

- **Haiku 5.5** (`modelos.planearChica`): la tarea es chica (el medidor da «chica» con 0 puntos y no es un reintento) o se llama «Ajustar T-n a tu respuesta».
- **Opus** (`modelos.planear`): toca migración o base de datos, una zona protegida o dinero (plata, pagos, comisiones, Meta Ads), o el riesgo es ALTO y la tarea NO es chica (una tarjeta sin riesgo cuenta como ALTO, por eso la chica es la que ahorra), o trae la marca `[opus]` / `#dificil`. Lo de Opus manda sobre Haiku.
- **Sonnet** (`modelos.planearSencillo`): todo lo demás.
- `planeacion.activa: false` vuelve a la regla vieja (palabras como «rediseñar», detalle largo, 3 módulos). Ya no hay un cambio con fecha en el código que fuerce planear a Opus: si la config trae `"planearSencillo": "opus"`, hay que quitarlo.
- El log dice el motivo: `plan: tarea chica (tarea chica (0 puntos)) -> Haiku`.

## Menos intentos y sin bucles (11-dic-2026)

- **Reparaciones**: `reparar.maximoReparaciones` (2). El CRM manda 3 en `topeReparaciones`; gana el menor, y a la tercera ya no se repara: pasa al dueño con `/error`.
- **Misma causa**: `reparar.pararSiMismaCausa` (true). Si el diagnóstico escribe la misma causa que el último intento real, la tarjeta para ANTES de gastar otro intento. El intento que murió por la pausa de uso de Claude o por `coordinador_cortado` no cuenta ni sirve de comparación.
- **Dependencia que el CRM no deja poner** (`dependencia`): la llamada `/depender` se reintenta una vez sin tirar el plan; si sigue fallando, la tarjeta se suelta sin intento como mucho 2 veces (cuenta en `<carpetaTrabajo>/sueltas-gratis.json`, sobrevive a reinicios) y la tercera cuenta como intento real con la causa escrita. La causa de raíz del 11-dic estaba en el CRM: ya existía una flecha simple entre las dos tarjetas y crear la de dependencia chocaba con el UNIQUE (origen, destino); ahora esa flecha se convierte.

## Revisar solo antes de preguntar al dueño (5-dic-2026)

Tres partes, una sola idea: el dueño no abre sesiones, links ni registros; el Coordinador ya los revisó.

1. **Revisión propia de la nube** (`lib/revision-de-la-nube.mjs`). Cuando una sesión de la nube no deja su resultado, el Coordinador
   lee desde aizen1: los commits de la rama en GitHub, la punta de la rama (`git ls-remote`) y el archivo de depuración del
   lanzamiento. Con eso decide en cuál de los 4 pasos se quedó (sin repo / sin señal / solo el commit `inicio:` / sin `resultado:`;
   más `nunca_lanzo` y `no_se_pudo_leer`). La `causa` es una **frase fija** por paso (así la misma causa repetida se reconoce);
   lo que cambia de un caso a otro (último commit, hora, líneas de depuración) va aparte, en el `detalle`. Nunca lanza error ni
   inventa. No puede leer la conversación de la nube.
2. **Subida deshecha**: la causa en sencillo sale de las líneas del arranque del contenedor (las últimas 30 van al error de la tarjeta).
3. **La pregunta al dueño es solo de negocio y trae la causa** (`lib/diagnostico.mjs`: `NECESITA`, `resumenDeEscalada`,
   `resumenDeFallaAgotada`). Ningún texto pide «abrir el link», «que alguien mire» ni «mirar el log»: cita la causa y el archivo donde
   falló y pide una decisión (reintentar con otro plan, partir la tarea, cambiar lo pedido o cerrar). La primera línea de las 3 líneas
   sigue siendo la pregunta y termina en «?». Si no quedó causa, dice qué se intentó leer y por qué no alcanzó. La prueba
   `probar-fallas-repetidas.mjs` recorre todas las categorías y falla si reaparece un texto de «mirar».

## Pruebas

```
npm run test:trabajador-tablero
```

Usa un CRM falso (servidor local), un repo git temporal con su "remoto" local y `claude`, `codex`, `ssh` y
`gh` falsos (`pruebas/*-falso.mjs`). No toca la base ni GitHub. Recorre el flujo completo y los casos de
ERROR (tiempo, tsc, lint nuevo, conflicto, Claude sin cambios, vencimiento por latido), el choque con main
que Claude junta solo (`[choque-simple]` termina en HECHO) o que es de lógica (`[choque-logica]` queda en ERROR), la zona
protegida (queda POR_REVISAR con la zona marcada), los motores (Codex construye y Claude revisa, Codex
agotado se suelta sin usar Claude, el respaldo de Claude) y la alerta de uso de Claude.

## Archivos

- `trabajador.mjs`: el bucle (y `--probar-arranque`).
- `lanzador.mjs`: lo que corre la tarea de Windows: arranca `trabajador.mjs`, lo relanza tras una actualización y lo deshace si el nuevo se cae al arrancar.
- `lib/autoactualizar.mjs`: mirar si main trae código nuevo, esperar las tarjetas, `pull --ff-only`, probar el arranque, revertir y el estado `actualizacion.json`.
- `lib/notas-boveda.mjs`: crea en la bóveda local las notas nuevas del cerebro que pidió el CRM.
- `lib/manual-nocturno.mjs`: el manual de la noche (juntar `docs/cambios-pendientes/` en el manual y subirlo a main una vez al día).
- `lib/bitacora.mjs`: la bitácora de incidentes (anotar cada subida que falla, el bloque "Incidentes ya vistos" y el paso de la noche que la pasa a `docs/incidentes.md` de cada repo).
- `lib/bucle.mjs`: el planificador (varias a la vez) y una vuelta (tomar, la etapa con latido, avisar el resultado o el error).
- `lib/choques.mjs`: qué tarjetas no pueden ir a la vez (zona, módulo, cola de subida).
- `lib/recursos.mjs`: CPU y memoria del PC (y memoria en GB y disco libre para el latido).
- `lib/latido.mjs`: el latido de cada 15 s al CRM para el panel "Coordinador en vivo".
- `lib/nube.mjs`: la regla de reparto (grande o chica), el lanzamiento de `claude --cloud` (con o sin terminal real), el link de la sesión y la vigilancia de la rama en GitHub.
- `lib/etapas.mjs`: planear, construir (con su revisión) y subir; `correrMotor` corre Claude o Codex.
- `lib/motores.mjs`: qué motor hace cada paso, el límite de Codex y la vigilancia del uso de Claude.
- `lib/ensayo.mjs`: ensayo de migraciones (PGlite y producción en BEGIN…ROLLBACK por ssh).
- `lib/diagnostico.mjs`: clasifica una falla, decide (reparar, partir, esperar, escalar) y escribe el resumen de 3 líneas.
- `lib/medir.mjs`, `lib/candado-de-build.mjs`, `lib/recoger-errores.mjs`: medir el tamaño y las dependencias antes de planear, que los builds no choquen y recoger los errores viejos (ver arriba).
- `lib/atasco.mjs`: detecta una sesión quieta (sin archivos ni procesador por 15 min).
- `lib/sin-latido.mjs` (18-nov-2026): cada 15 min (sin Claude) mira las tarjetas que este Coordinador tomó; la que lleva más de 30 min
  sin señal (último latido, en `<carpetaTrabajo>/sin-latido.json`) y no es de una sesión viva se suelta sola una vez a la fila (desde
  main); la 2.ª vez, ERROR y UN WhatsApp al dueño (`crm.aviso` "necesita"); si dejó una pregunta ("pregunta:" en su rama), ERROR con la
  pregunta, sin reintento. Con el CRM caído (502) no suelta nada. Al arrancar retoma sola lo que quedó a medias, sin contar como
  intento. Se cambia con `"sinLatido": { "revisarCadaMinutos": 15, "minutosSinSenal": 30 }` en `config.local.json` (opcional).
- `lib/resolver-choque.mjs`: la sesión corta de Claude que junta solo los archivos en conflicto del rebase y sus comprobaciones.
- `lib/git.mjs`, `lib/procesos.mjs`, `lib/zonas.mjs`, `lib/crm.mjs`, `lib/config.mjs`, `lib/registro.mjs`.
- La API del lado del CRM: `src/app/api/trabajador/tablero/*` y `src/features/tableros-inteligentes/services/trabajador.ts`;
  el aviso por WhatsApp, `src/app/api/trabajador/aviso` y `services/aviso-del-trabajador.ts`.
