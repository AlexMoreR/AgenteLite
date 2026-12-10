# Bitácora de incidentes: aizencrm

Qué es: cada vez que una subida de este repo falla (no arrancó, la vigilancia de 30 min la deshizo o falló el ensayo de
migraciones), queda una entrada acá con qué falló, la causa, cómo se resolvió y la regla que deja. El Coordinador lee las
últimas entradas antes de planear y antes de construir (en aizen1 y en la nube) y las pone en las instrucciones como
«Incidentes ya vistos en este repo: no los repitas». Junta este archivo con las entradas nuevas que anota en su carpeta de
trabajo (`incidentes/aizencrm.md`), sin repetir las que ya están acá.

Formato de cada entrada (el mismo de `armarEntrada` en `trabajador-tablero/lib/bitacora.mjs`):

- un título de nivel 3 con la fecha (hora de Bogotá), el id de la tarjeta y su título;
- la clave estable en un comentario, `<!-- incidente:<tarjeta>:<fecha> -->`, que no se cambia (con ella no se repite la entrada);
- las líneas `- Repo:`, `- Qué falló:`, `- Causa:`, `- Cómo se resolvió:` y `- Regla:`;
- si hay, las líneas del error en un bloque de código.

Lo que no se encuentra queda como «causa no registrada»: nunca se inventa una causa. Las entradas de antes de la bitácora
salen del historial de git; los números T-819 y T-872 salen del plan de la tarjeta, porque el historial del CRM no se pudo
leer desde la sesión que las escribió.

### 2026-11-15 18:03 · T-819 Vigilancia: la vigilancia de 30 min revirtió la bandeja sin internos (parte 4)
<!-- incidente:T-819:2026-11-15 18:03 -->

- Repo: aizencrm (commit 04411e38)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: La consulta de contactos internos de la bandeja (7ec0dcc4) usaba pg_input_is_valid, que es de Postgres 16: producción no tiene las funciones de Postgres 16 y la consulta fallaba.
- Cómo se resolvió: Se rehízo en la tarjeta de vigilancia 7atiuw03 (commit 9c2ed293): una sola consulta con regexp_matches, compatible con Postgres < 16, sin subir el tope de 11 consultas en frío.
- Regla: No usar funciones de Postgres 16 que producción no tiene.

### 2026-11-24 08:03 · T-872 Vigilancia: errores de Prisma de varias líneas y cortes de red en los registros
<!-- incidente:T-872:2026-11-24 08:03 -->

- Repo: aizencrm
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: Los errores de Prisma de varias líneas (P1001, P2002) llegaban partidos a los registros y la vigilancia solo veía la primera línea; los cortes de red pasajeros (ECONNRESET, EAI_AGAIN, 'The operation was aborted due to timeout') del push y del webhook de Evolution contaban como fallas. El commit exacto de la reversión no quedó en git.
- Cómo se resolvió: Commits 97ca87bc y a79ab2f9 (errores de Prisma y de las rutas de envío del chat en una sola línea) y d08b4e2c (cortes de red pasajeros en una línea informativa).
- Regla: Leer el error completo, no solo la primera línea; los cortes de red son pasajeros y se reintentan.

### 2026-11-15 18:03 · 5xhekj5w Bandeja de chats: sacar los avisos internos (parte 4)
<!-- incidente:5xhekj5w:2026-11-15 18:03 -->

- Repo: aizencrm (commit 04411e38)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: La consulta nueva de contactos internos usaba pg_input_is_valid (función de Postgres 16 que producción no tiene). Ver T-819.
- Cómo se resolvió: Revert 04411e38 de 7ec0dcc4 (las migraciones nuevas se conservan); se rehízo en 9c2ed293 el 24-nov.
- Regla: No usar funciones de Postgres 16 que producción no tiene.

### 2026-11-15 20:56 · rlieyfk9 Fotos enviadas: se queda encima un cuadrito
<!-- incidente:rlieyfk9:2026-11-15 20:56 -->

- Repo: aizencrm (commit 0879c1f3)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: causa no registrada
- Cómo se resolvió: Revert 0879c1f3 de 3de1826f (chat-conversation-panel.tsx y fotos-en-envio.test.ts); las migraciones nuevas se conservan.
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

### 2026-11-19 15:03 · 89e50j8w Chats de la página web visibles en el CRM
<!-- incidente:89e50j8w:2026-11-19 15:03 -->

- Repo: aizencrm (commit a682f50d)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: causa no registrada
- Cómo se resolvió: Revert a682f50d de e2238fbf (origen-web.ts y el webhook de Evolution); las migraciones nuevas se conservan.
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

### 2026-11-24 01:47 · bm18g7t3 Equipo: ver la última conexión y actividad
<!-- incidente:bm18g7t3:2026-11-24 01:47 -->

- Repo: aizencrm (commit e617aabf)
- Qué falló: no arrancó
- Causa: causa no registrada
- Cómo se resolvió: Revert e617aabf de 470c7f1d (ultima-accion.ts, actividad.ts y hora-de-lista.ts) porque el despliegue falló; las migraciones nuevas se conservan.
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

### fecha no registrada · T-940 Tarjeta planeada en el repo equivocado
<!-- incidente:T-940:fecha no registrada -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: La tarjeta se planeó en el repo equivocado: los archivos que nombraba estaban en el otro repo.
- Qué se intentó: no registrado
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Buscar los archivos de la tarjeta en cada repo antes de planear; si están en el otro, cambiar el repo.

### 2026-11-25 11:55 · r2za3g8z Panel Cuentas 7 días: quitar botón, nombres en mayúscula, verdes primero con punto animado — parte 1: Tabla de cuentas: sin botón y nombres en MAYÚSCULAS
<!-- incidente:r2za3g8z:2026-11-25 11:55 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-25 13:56 · r2za3g8z Panel Cuentas 7 días: quitar botón, nombres en mayúscula, verdes primero con punto animado — parte 1: Tabla de cuentas: sin botón y nombres en MAYÚSCULAS
<!-- incidente:r2za3g8z:2026-11-25 13:56 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube2 en 120 min (¿s… — https://claude.ai/code/session_01XuE6FcjYyStumTw1V8rNwd
- Qué se intentó: intento 2 de 3 (nube_sin_resultado, con la estrategia plan_nuevo; la nube no dio señal: se reintenta con la estrategia sesion_nueva (2 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube2 en 120 min (¿se quedó pensando o hizo una pregunta?). Mírala: https://claude.ai/code/session_01XuE6FcjYyStumTw1V8rNwd
```

### 2026-11-25 15:56 · r2za3g8z Panel Cuentas 7 días: quitar botón, nombres en mayúscula, verdes primero con punto animado — parte 1: Tabla de cuentas: sin botón y nombres en MAYÚSCULAS
<!-- incidente:r2za3g8z:2026-11-25 15:56 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube3 en 120 min (¿s… — https://claude.ai/code/session_01XuE6Fe1Hnrrrm7PgWQwMw4
- Qué se intentó: intento 3 de 3 (nube_sin_resultado, con la estrategia sesion_nueva; la nube no dio señal: se reintenta con la estrategia opus (3 de 3))
- Cómo se resolvió: la tarjeta vuelve a la fila para repararla (estrategia opus)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube3 en 120 min (¿se quedó pensando o hizo una pregunta?). Mírala: https://claude.ai/code/session_01XuE6Fe1Hnrrrm7PgWQwMw4
```

### 2026-11-25 17:57 · r2za3g8z Panel Cuentas 7 días: quitar botón, nombres en mayúscula, verdes primero con punto animado — parte 1: Tabla de cuentas: sin botón y nombres en MAYÚSCULAS
<!-- incidente:r2za3g8z:2026-11-25 17:57 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube4 en 120 min (¿s… — https://claude.ai/code/session_01XuE6FZbFpF2JkFsN7heYZg
- Qué se intentó: intento 4 de 3 (nube_sin_resultado, con la estrategia opus; la nube no dio señal tras 3 intentos distintos (tope 3): una sola alerta, solo en la página)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dejó el commit "resultado:" en la rama tablero/r2za3g8z-panel-cuentas-7-dias-quitar-boton-nombre-nube4 en 120 min (¿se quedó pensando o hizo una pregunta?). Mírala: https://claude.ai/code/session_01XuE6FZbFpF2JkFsN7heYZg
```

### 2026-11-25 20:19 · qhf7ji14 URGENTE: Chats más rápido: leer solo source de rawPayload, cache en contadores y medir bloqueo de Node — parte 1: Medir cuánto se traba Node en el log [timing]…
<!-- incidente:qhf7ji14:2026-11-25 20:19 -->

- Repo: aizencrm (commit 887d62aae6)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: Después de subir aparecieron fallas nuevas del programa, así que el cambio tiene un error que hay que corregir. Revertida: 3 línea(s) de falla nueva(s) en los logs: [minuto 6] [prisma] {"causa":"base","codigo":null,"error":"Invalid `prisma.historialTarjeta.findMany()` invocation:"} | [minuto 6] [trabajador-tab…
- Qué se intentó: intento 1 de 3 (subida a producción)
- Cómo se resolvió: tarjeta 'Arreglo de subida'
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
3 línea(s) de falla nueva(s) en los logs: [minuto 6] [prisma] {"causa":"base","codigo":null,"error":"Invalid `prisma.historialTarjeta.findMany()` invocation:"} | [minuto 6] [trabajador-tablero] falló Error [PrismaClientKnownRequestError]: | [minuto 6] Transaction API error: A batch query cannot be …
[trabajador-tablero] falló Error [PrismaClientKnownRequestError]:
```

### 2026-11-26 01:05 · qhf7ji14 URGENTE: Chats más rápido: leer solo source de rawPayload, cache en contadores y medir bloqueo de Node — parte 1: Medir cuánto se traba Node en el log [timing]…
<!-- incidente:qhf7ji14:2026-11-26 01:05 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: La sesión de la nube no dejó el commit "resultado:" en la rama tablero/qhf7ji14-urgente-chats-mas-rapido-leer-solo-sourc-nube2 en 120 min (¿s… — https://claude.ai/code/session_01XuE6FcBmmUp9EKJq1AaotC
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dejó el commit "resultado:" en la rama tablero/qhf7ji14-urgente-chats-mas-rapido-leer-solo-sourc-nube2 en 120 min (¿se quedó pensando o hizo una pregunta?). Mírala: https://claude.ai/code/session_01XuE6FcBmmUp9EKJq1AaotC
```

### 2026-11-26 05:01 · ovn3u6hs Refrescos automáticos más livianos: campana, pestañas ocultas, fotos del chat — parte 3: Bandeja: conteos compartidos entre pestañas, precarga de Mías pausada …
<!-- incidente:ovn3u6hs:2026-11-26 05:01 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-26 22:11 · kwt102sn URGENTE: Índices de Message para última acción y no leídos (sin trabar escrituras) — parte 2: Última acción del Equipo con unnest + LATERAL usando los índices …
<!-- incidente:kwt102sn:2026-11-26 22:11 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: La sesión de la nube no dejó el commit "resultado:" en la rama tablero/kwt102sn-urgente-indices-de-message-para-ultima-a-nube3 en 120 min (¿s… — https://claude.ai/code/session_01XuE6FcTkhc54J4PryVJrxW
- Qué se intentó: intento 3 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (3 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dejó el commit "resultado:" en la rama tablero/kwt102sn-urgente-indices-de-message-para-ultima-a-nube3 en 120 min (¿se quedó pensando o hizo una pregunta?). Mírala: https://claude.ai/code/session_01XuE6FcTkhc54J4PryVJrxW
```

### 2026-11-26 22:36 · ucygr9bp Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dej — parte 1: La nube que ya contestó DEPENDE_DE o YA_ESTA_HECHO se cierra al mom…
<!-- incidente:ucygr9bp:2026-11-26 22:36 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: revision-previa.mjs, etapas.mjs, git.mjs, pruebas/gh-falso.mjs, claude-falso.mjs y 1 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: revision-previa.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: git.mjs
no está en aizencrm: pruebas/gh-falso.mjs
no está en aizencrm: claude-falso.mjs
no está en aizencrm: bucle.mjs
```

### 2026-11-26 22:37 · ca1k25c2 Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 1: Lectura de las tarjetas de Features en columnas (servicio, acción …
<!-- incidente:ca1k25c2:2026-11-26 22:37 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/tableros-inteligentes/services/tablero-de-features.ts, services/sql-features.ts, vistas-de-tabla.ts, services/coordin…
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/tableros-inteligentes/services/tablero-de-features.ts
no está en aizencrm: services/sql-features.ts
no está en aizencrm: vistas-de-tabla.ts
no está en aizencrm: services/coordinador-en-vivo.ts
no está en aizencrm: src/app/actions/tablero-ia-features-actions.ts
no está en aizencrm: scripts/check-tablero-features-kanban.mjs
```

### 2026-11-26 22:39 · ca1k25c2 Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 1: Lectura de las tarjetas de Features en columnas (servicio, acción …
<!-- incidente:ca1k25c2:2026-11-26 22:39 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: services/reglas.ts, coordinador-en-vivo.ts, services/vistas-de-tabla.ts, services/coordinador-en-vivo.ts, services/sql-features.ts…
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: services/reglas.ts
no está en aizencrm: coordinador-en-vivo.ts
no está en aizencrm: services/vistas-de-tabla.ts
no está en aizencrm: services/coordinador-en-vivo.ts
no está en aizencrm: services/sql-features.ts
no está en aizencrm: sql-features.ts
```

### 2026-11-26 22:53 · ucygr9bp Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dej — parte 1: La nube que ya contestó DEPENDE_DE o YA_ESTA_HECHO se cierra al mom…
<!-- incidente:ucygr9bp:2026-11-26 22:53 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: revision-previa.mjs, bucle.mjs, etapas.mjs, git.mjs, pruebas/gh-falso.mjs
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: revision-previa.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: git.mjs
no está en aizencrm: pruebas/gh-falso.mjs
```

### 2026-11-26 23:07 · pqsohatw Coordinador: detectar tarjetas repetidas antes de planear — parte 1: CRM: consulta "parecidas" y acción "repetida" con historial en las dos tarjetas
<!-- incidente:pqsohatw:2026-11-26 23:07 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador.ts
```

### 2026-11-26 23:16 · wyn70g97 Bot: cuando llega de magilus.com con una referencia, mandar la foto o ficha técnica de ese producto
<!-- incidente:wyn70g97:2026-11-26 23:16 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/agente-v3/motor/producto-del-mensaje.test.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/agente-v3/motor/producto-del-mensaje.test.ts
```

### 2026-11-26 23:16 · vroezxcl Tablero IA: toda Tarea nueva cae sola en Features si nadie le pone p — parte 1: Toda Tarea nueva sin padre en Empresa Magilus cae en Features, con aviso si el …
<!-- incidente:vroezxcl:2026-11-26 23:16 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-tareas-a-features.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-tareas-a-features.mjs
```

### 2026-11-26 23:17 · 7jmgy8ik Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo
<!-- incidente:7jmgy8ik:2026-11-26 23:17 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/lib/version-del-crm.ts, scripts/check-marca-magilus.mjs, version-del-crm.test.ts, check-lineas-de-la-persona.ts, check-marca-m…
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/lib/version-del-crm.ts
no está en aizencrm: scripts/check-marca-magilus.mjs
no está en aizencrm: version-del-crm.test.ts
no está en aizencrm: check-lineas-de-la-persona.ts
no está en aizencrm: check-marca-magilus.mjs
no está en aizencrm: app-version-guard.tsx
```

### 2026-11-26 23:44 · pqsohatw Coordinador: detectar tarjetas repetidas antes de planear — parte 1: CRM: consulta "parecidas" y acción "repetida" con historial en las dos tarjetas
<!-- incidente:pqsohatw:2026-11-26 23:44 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador.ts, check-tableros-reglas.mjs, reglas-trabajador.ts, route.ts, crm.mjs y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador.ts
no está en aizencrm: check-tableros-reglas.mjs
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: route.ts
no está en aizencrm: crm.mjs
no está en aizencrm: diagnostico.mjs
no está en aizencrm: tableros.ts
```

### 2026-11-26 23:52 · 7jmgy8ik Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo
<!-- incidente:7jmgy8ik:2026-11-26 23:52 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: docker-image.yml, version-del-crm.test.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: docker-image.yml
no está en aizencrm: version-del-crm.test.ts
```

### 2026-11-27 00:49 · 7rlezol8 Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 2: DEPENDE_DE se resuelve con git y con el estado de…
<!-- incidente:7rlezol8:2026-11-27 00:49 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas.ts, reglas-trabajador.ts, git.mjs, probar-trabajador.mjs, check-tableros-reglas.mjs y 1 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas.ts
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: git.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: check-tableros-reglas.mjs
no está en aizencrm: trabajador.ts
```

### 2026-11-27 00:53 · 7rlezol8 Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 2: DEPENDE_DE se resuelve con git y con el estado de…
<!-- incidente:7rlezol8:2026-11-27 00:53 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts, tableros.ts, etapas.mjs, git.mjs, probar-fallas-repetidas.mjs y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: tableros.ts
no está en aizencrm: etapas.mjs
no está en aizencrm: git.mjs
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: probar-medir.mjs
no está en aizencrm: probar-repo-equivocado.mjs
```

### 2026-11-27 01:31 · 8yvjdvpw Bot no debe escribir en chats que ya atiende una asesora
<!-- incidente:8yvjdvpw:2026-11-27 01:31 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: route.ts, src/lib/bot-callado.ts, src/lib/bot-callado-servicio.ts, check-bot-callado.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: route.ts
no está en aizencrm: src/lib/bot-callado.ts
no está en aizencrm: src/lib/bot-callado-servicio.ts
no está en aizencrm: check-bot-callado.mjs
```

### 2026-11-27 01:32 · glvi3qw3 Listas de Chats: ordenar de más antiguo a más nuevo — parte 2: Las consultas de la bandeja respetan orden=antiguos
<!-- incidente:glvi3qw3:2026-11-27 01:32 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: Prisma.sql
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: Prisma.sql
```

### 2026-11-27 01:34 · ngn43dqj Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 1: El redactor dice por qué falló la IA y si la clienta recibió a — parte 1: La IA dice p…
<!-- incidente:ngn43dqj:2026-11-27 01:34 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-redactor-causa.mjs, redactor.ts, route.ts, retomar.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-redactor-causa.mjs
no está en aizencrm: redactor.ts
no está en aizencrm: route.ts
no está en aizencrm: retomar.ts
```

### 2026-11-27 01:40 · ngn43dqj Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 1: El redactor dice por qué falló la IA y si la clienta recibió a — parte 1: La IA dice p…
<!-- incidente:ngn43dqj:2026-11-27 01:40 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: redactor.ts, retomar.ts, chats-actions.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: redactor.ts
no está en aizencrm: retomar.ts
no está en aizencrm: chats-actions.ts
```

### 2026-11-27 01:48 · glvi3qw3 Listas de Chats: ordenar de más antiguo a más nuevo — parte 2: Las consultas de la bandeja respetan orden=antiguos
<!-- incidente:glvi3qw3:2026-11-27 01:48 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: chat-inbox-conversation-utils.ts, shared-inbox.tsx, page.tsx, route.ts, getOfficialApiChatsData.ts y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: chat-inbox-conversation-utils.ts
no está en aizencrm: shared-inbox.tsx
no está en aizencrm: page.tsx
no está en aizencrm: route.ts
no está en aizencrm: getOfficialApiChatsData.ts
no está en aizencrm: Prisma.sql
```

### 2026-11-27 01:50 · 24xaj1hk Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 1: CRM: meta editable, guardar tipo de espera y cupos, y calcular…
<!-- incidente:24xaj1hk:2026-11-27 01:50 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/tableros-inteligentes/services/meta-de-trabajo.ts, pausa-por-uso-de-claude.ts, scripts/check-meta-de-trabajo.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/tableros-inteligentes/services/meta-de-trabajo.ts
no está en aizencrm: pausa-por-uso-de-claude.ts
no está en aizencrm: scripts/check-meta-de-trabajo.mjs
```

### 2026-11-27 01:50 · vroezxcl Tablero IA: toda Tarea nueva cae sola en Features si nadie le pone p — parte 1: Toda Tarea nueva sin padre en Empresa Magilus cae en Features, con aviso si el …
<!-- incidente:vroezxcl:2026-11-27 01:50 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-features.ts, check-features-auto-aprobar.mjs, route.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-features.ts
no está en aizencrm: check-features-auto-aprobar.mjs
no está en aizencrm: route.ts
```

### 2026-11-27 03:02 · 24xaj1hk Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 1: CRM: meta editable, guardar tipo de espera y cupos, y calcular…
<!-- incidente:24xaj1hk:2026-11-27 03:02 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-coordinador-en-vivo.ts, meta-de-trabajo.ts, pausa-por-uso-de-claude.ts, check-coordinador-en-vivo.mjs
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-coordinador-en-vivo.ts
no está en aizencrm: meta-de-trabajo.ts
no está en aizencrm: pausa-por-uso-de-claude.ts
no está en aizencrm: check-coordinador-en-vivo.mjs
```

### 2026-11-27 04:44 · 7rlezol8 Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 2: DEPENDE_DE se resuelve con git y con el estado de…
<!-- incidente:7rlezol8:2026-11-27 04:44 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-27 05:24 · veotoze6 Bot no debe escribir en chats que ya atiende una asesora — parte 2: Frenar el aviso de pausa, la respuesta a clientes de fuera de Colombia y el recordatorio de…
<!-- incidente:veotoze6:2026-11-27 05:24 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: route.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: route.ts
```

### 2026-11-27 05:24 · ro15uryn Listas de Chats: ordenar de más antiguo a más nuevo — parte 3: Selector "Ordenar por" en Nueva lista y lista quieta con más antiguos
<!-- incidente:ro15uryn:2026-11-27 05:24 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: page.tsx
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: page.tsx
```

### 2026-11-27 05:26 · ro15uryn Listas de Chats: ordenar de más antiguo a más nuevo — parte 3: Selector "Ordenar por" en Nueva lista y lista quieta con más antiguos
<!-- incidente:ro15uryn:2026-11-27 05:26 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: shared-inbox.tsx, filtros-de-bandeja-modal.tsx, page.tsx
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: shared-inbox.tsx
no está en aizencrm: filtros-de-bandeja-modal.tsx
no está en aizencrm: page.tsx
```

### 2026-11-27 05:49 · wgf3ekkl Coordinador: detectar tarjetas repetidas antes de planear — parte 2: Coordinador: módulo repetidas.mjs (comparación y decisión), cliente del CRM y recogida que…
<!-- incidente:wgf3ekkl:2026-11-27 05:49 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-27 05:57 · e22year6 Tablero IA: toda Tarea nueva cae sola en Features si nadie le pone p — parte 2: Revisión diaria que pasa a Features las Tareas aprobadas que quedaron fuera, y …
<!-- incidente:e22year6:2026-11-27 05:57 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-27 06:01 · oq9xloob Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 1: Regla de versión v1.0.N y número que sube solo en cada desplie…
<!-- incidente:oq9xloob:2026-11-27 06:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/lib/version-del-crm.ts, scripts/check-version-del-crm.mjs, .ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/lib/version-del-crm.ts
no está en aizencrm: scripts/check-version-del-crm.mjs
no está en aizencrm: .ts
```

### 2026-11-27 06:02 · e22year6 Tablero IA: toda Tarea nueva cae sola en Features si nadie le pone p — parte 2: Revisión diaria que pasa a Features las Tareas aprobadas que quedaron fuera, y …
<!-- incidente:e22year6:2026-11-27 06:02 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: sql-features.ts, tareas-a-features.ts, archivadas.ts, preparar-features.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: sql-features.ts
no está en aizencrm: tareas-a-features.ts
no está en aizencrm: archivadas.ts
no está en aizencrm: preparar-features.ts
```

### 2026-11-27 06:05 · e22year6 Tablero IA: toda Tarea nueva cae sola en Features si nadie le pone p — parte 2: Revisión diaria que pasa a Features las Tareas aprobadas que quedaron fuera, y …
<!-- incidente:e22year6:2026-11-27 06:05 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: sql-features.ts, tareas-a-features.ts, archivadas.ts, follows/route.ts, asfgbq9d.md y 3 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: sql-features.ts
no está en aizencrm: tareas-a-features.ts
no está en aizencrm: archivadas.ts
no está en aizencrm: follows/route.ts
no está en aizencrm: asfgbq9d.md
no está en aizencrm: check-tareas-a-features.mjs
no está en aizencrm: que-es-esta-aplicacion.ts
no está en aizencrm: preparar-features.ts
```

### 2026-11-27 07:38 · fd5g6qv5 Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 2: Coordinador: mandar el tipo de cada espera, la tarjeta con la …
<!-- incidente:fd5g6qv5:2026-11-27 07:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: config.local.json, config.example.json
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: config.local.json
no está en aizencrm: config.example.json
```

### 2026-11-27 07:38 · veotoze6 Bot no debe escribir en chats que ya atiende una asesora — parte 2: Frenar el aviso de pausa, la respuesta a clientes de fuera de Colombia y el recordatorio de…
<!-- incidente:veotoze6:2026-11-27 07:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: route.ts, seguimientos.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: route.ts
no está en aizencrm: seguimientos.ts
```

### 2026-11-27 07:38 · oq9xloob Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 1: Regla de versión v1.0.N y número que sube solo en cada desplie…
<!-- incidente:oq9xloob:2026-11-27 07:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .ts, app-version-guard.tsx
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .ts
no está en aizencrm: app-version-guard.tsx
```

### 2026-11-27 07:38 · wgf3ekkl Coordinador: detectar tarjetas repetidas antes de planear — parte 2: Coordinador: módulo repetidas.mjs (comparación y decisión), cliente del CRM y recogida que…
<!-- incidente:wgf3ekkl:2026-11-27 07:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: config.mjs, bucle.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: config.mjs
no está en aizencrm: bucle.mjs
```

### 2026-11-27 08:11 · fd5g6qv5 Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 2: Coordinador: mandar el tipo de cada espera, la tarjeta con la …
<!-- incidente:fd5g6qv5:2026-11-27 08:11 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: coordinador-en-vivo.ts, bucle.mjs, probar-trabajador.mjs, check-coordinador-en-vivo.mjs, config.local.json y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: coordinador-en-vivo.ts
no está en aizencrm: bucle.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: check-coordinador-en-vivo.mjs
no está en aizencrm: config.local.json
no está en aizencrm: config.example.json
```

### 2026-11-27 08:13 · ohqv24rx Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedida
<!-- incidente:ohqv24rx:2026-11-27 08:13 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-features.ts, repo-por-el-texto.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-features.ts
no está en aizencrm: repo-por-el-texto.ts
```

### 2026-11-27 08:58 · 6770303p Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 3: Aviso al dueño, panel 'Trabajando X de 10' y ver_coordinador
<!-- incidente:6770303p:2026-11-27 08:58 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: meta-de-trabajo.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: meta-de-trabajo.ts
```

### 2026-11-27 09:01 · 6770303p Coordinador: mínimo 10 tareas trabajando a la vez; si baja, avisarle al dueño por qué — parte 3: Aviso al dueño, panel 'Trabajando X de 10' y ver_coordinador
<!-- incidente:6770303p:2026-11-27 09:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: meta-de-trabajo.ts, coordinador-en-vivo.ts, avisos-al-dueno.ts, CoordinadorEnVivo.tsx, tableros-inteligentes-actions.ts y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: meta-de-trabajo.ts
no está en aizencrm: coordinador-en-vivo.ts
no está en aizencrm: avisos-al-dueno.ts
no está en aizencrm: CoordinadorEnVivo.tsx
no está en aizencrm: tableros-inteligentes-actions.ts
no está en aizencrm: que-es-esta-aplicacion.ts
no está en aizencrm: check-coordinador-en-vivo.mjs
```

### 2026-11-27 09:35 · ohqv24rx Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedida
<!-- incidente:ohqv24rx:2026-11-27 09:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-features.ts, tableros.ts, sql-features.ts, tareas-a-features.ts, tableros-inteligentes.ts y 3 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-features.ts
no está en aizencrm: tableros.ts
no está en aizencrm: sql-features.ts
no está en aizencrm: tareas-a-features.ts
no está en aizencrm: tableros-inteligentes.ts
no está en aizencrm: route.ts
no está en aizencrm: check-tareas-a-features.mjs
no está en aizencrm: repo-por-el-texto.ts
```

### 2026-11-27 09:38 · 5dwhdw67 Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedida — parte 1: Crear tarjeta: solo las Tareas con repo van a Features, conser…
<!-- incidente:5dwhdw67:2026-11-27 09:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: route.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: route.ts
```

### 2026-11-27 10:13 · oq9xloob Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 1: Regla de versión v1.0.N y número que sube solo en cada desplie…
<!-- incidente:oq9xloob:2026-11-27 10:13 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-27 10:13 · wzzl8ejw Bot no debe escribir en chats que ya atiende una asesora — parte 3: Reporte de mensajes automáticos en chats de asesora y nota para el manual
<!-- incidente:wzzl8ejw:2026-11-27 10:13 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: Claude terminó sin cambiar ningún archivo
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia plan_nuevo (1 de 3))
- Cómo se resolvió: se vuelve a planear la tarea
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-11-27 11:27 · 5dwhdw67 Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedida — parte 1: Crear tarjeta: solo las Tareas con repo van a Features, conser…
<!-- incidente:5dwhdw67:2026-11-27 11:27 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: route.ts, que-es-esta-aplicacion.ts, reglas-features.ts, reglas-trabajador.ts, tableros.ts y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: route.ts
no está en aizencrm: que-es-esta-aplicacion.ts
no está en aizencrm: reglas-features.ts
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: tableros.ts
no está en aizencrm: sql-features.ts
no está en aizencrm: tareas-a-features.ts
```

### 2026-11-27 11:28 · 1mfe2om2 Coordinador: revisar repo y "ya está en main" antes de planear; contestar preguntas de la nube solo — parte 2: Coordinador: repo correcto antes de planear
<!-- incidente:1mfe2om2:2026-11-27 11:28 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: crm.mjs, route.ts, reglas-trabajador.ts, choques.mjs, etapas.mjs y 2 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: crm.mjs
no está en aizencrm: route.ts
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: choques.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: probar-repo-correcto.mjs
no está en aizencrm: bucle.mjs
```

### 2026-11-27 11:28 · wgf3ekkl Coordinador: detectar tarjetas repetidas antes de planear — parte 2: Coordinador: módulo repetidas.mjs (comparación y decisión), cliente del CRM y recogida que…
<!-- incidente:wgf3ekkl:2026-11-27 11:28 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: choques.mjs, src/a.ts, bucle.mjs, etapas.mjs
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: choques.mjs
no está en aizencrm: src/a.ts
no está en aizencrm: bucle.mjs
no está en aizencrm: etapas.mjs
```

### 2026-11-27 11:28 · 1hcjbu1v Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 3: Misma causa no se repara igual, y cada reparación…
<!-- incidente:1hcjbu1v:2026-11-27 11:28 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: bucle.mjs, diagnostico.mjs, reglas-trabajador.ts, bitacora.mjs, trabajador.ts y 3 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: bucle.mjs
no está en aizencrm: diagnostico.mjs
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: bitacora.mjs
no está en aizencrm: trabajador.ts
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: probar-bitacora.mjs
no está en aizencrm: check-tableros-reglas.mjs
```

### 2026-11-27 11:33 · 1hcjbu1v Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 3: Misma causa no se repara igual, y cada reparación…
<!-- incidente:1hcjbu1v:2026-11-27 11:33 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: diagnostico.mjs, bucle.mjs, medir.mjs, bitacora.mjs, probar-fallas-repetidas.mjs y 5 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: diagnostico.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: medir.mjs
no está en aizencrm: bitacora.mjs
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: probar-bitacora.mjs
no está en aizencrm: reglas-trabajador.ts
```

### 2026-11-27 12:10 · wvl6ijpz Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: El motor del V3 sabe mandar un respaldo (todavía sin conectar)
<!-- incidente:wvl6ijpz:2026-11-27 12:10 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/agente-v3/motor/respaldo.ts, src/features/agente-v3/motor/respaldo.test.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/agente-v3/motor/respaldo.ts
no está en aizencrm: src/features/agente-v3/motor/respaldo.test.ts
```

### 2026-11-27 12:10 · vqrpx3p6 Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 2: Barra lateral con logo y nombre Magilus y la versión v1.0.N
<!-- incidente:vqrpx3p6:2026-11-27 12:10 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-marca-magilus.mjs, app-sidebar.tsx, docker-image.yml
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-marca-magilus.mjs
no está en aizencrm: app-sidebar.tsx
no está en aizencrm: docker-image.yml
```

### 2026-11-27 12:11 · wzzl8ejw Bot no debe escribir en chats que ya atiende una asesora — parte 3: Reporte de mensajes automáticos en chats de asesora y nota para el manual
<!-- incidente:wzzl8ejw:2026-11-27 12:11 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .mjs, reporte-reparto-leads.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .mjs
no está en aizencrm: reporte-reparto-leads.mjs
```

### 2026-11-27 12:55 · 95akb4my Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 3: Equipo muestra qué versión tiene abierta cada persona
<!-- incidente:95akb4my:2026-11-27 12:55 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: page.tsx, latido-de-actividad.tsx, route.ts, ultima-accion-del-equipo.tsx
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: page.tsx
no está en aizencrm: latido-de-actividad.tsx
no está en aizencrm: route.ts
no está en aizencrm: ultima-accion-del-equipo.tsx
```

### 2026-11-27 13:22 · 95akb4my Marca Magilus, versión numérica que sube sola y versión abierta por persona en Equipo — parte 3: Equipo muestra qué versión tiene abierta cada persona
<!-- incidente:95akb4my:2026-11-27 13:22 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: page.tsx, route.ts, latido-de-actividad.tsx, actividad-del-equipo.ts, ultima-accion-del-equipo.tsx y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: page.tsx
no está en aizencrm: route.ts
no está en aizencrm: latido-de-actividad.tsx
no está en aizencrm: actividad-del-equipo.ts
no está en aizencrm: ultima-accion-del-equipo.tsx
no está en aizencrm: check-version-del-crm.mjs
```

### 2026-11-27 13:57 · qt8z1y9f Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedi — parte 2: Barrido diario: solo Tareas aprobadas con repo gestion/aizencrm,…
<!-- incidente:qt8z1y9f:2026-11-27 13:57 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-features.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-features.ts
```

### 2026-11-27 13:58 · jrjcwn8h Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: El mo — parte 1: Agente V3: el motor manda el respaldo cuando ninguna regla aplica o l…
<!-- incidente:jrjcwn8h:2026-11-27 13:58 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: retomar.ts, ejecutar.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: retomar.ts
no está en aizencrm: ejecutar.ts
```

### 2026-11-27 14:35 · 4ctwaip5 Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 2: Botón "Features" en el inicio del Tablero IA y vista tipo tablero …
<!-- incidente:4ctwaip5:2026-11-27 14:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: VistaKanban.tsx, src/features/tableros-inteligentes/components/VistaDeFeatures.tsx, components/colores.ts, VistaDeFeatures.tsx, In…
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: VistaKanban.tsx
no está en aizencrm: src/features/tableros-inteligentes/components/VistaDeFeatures.tsx
no está en aizencrm: components/colores.ts
no está en aizencrm: VistaDeFeatures.tsx
no está en aizencrm: InicioDeTableros.tsx
no está en aizencrm: page.tsx
```

### 2026-11-27 14:35 · jrjcwn8h Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: El mo — parte 1: Agente V3: el motor manda el respaldo cuando ninguna regla aplica o l…
<!-- incidente:jrjcwn8h:2026-11-27 14:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: retomar.ts, ejecutar.ts, respaldo.ts, check-agente-v3-respaldo.mjs, route.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: retomar.ts
no está en aizencrm: ejecutar.ts
no está en aizencrm: respaldo.ts
no está en aizencrm: check-agente-v3-respaldo.mjs
no está en aizencrm: route.ts
```

### 2026-11-27 14:55 · pfs9c27o Coordinador: planear con Opus y construir con Sonnet — parte 2: Nube: forzar el modelo en la sesión fija y que la sesión diga cuál usó
<!-- incidente:pfs9c27o:2026-11-27 14:55 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/pfsNcNo-coordinador-planear-con-opus-y-construi…
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/pfs9c27o-coordinador-planear-con-opus-y-construir en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6Fa3RRZGxmEkdcsm2oX
```

### 2026-11-27 14:55 · 4ctwaip5 Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 2: Botón "Features" en el inicio del Tablero IA y vista tipo tablero …
<!-- incidente:4ctwaip5:2026-11-27 14:55 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: VistaDeFeatures.tsx, hooks/useRefrescoDelTablero.ts, components/colores.ts, InicioDeTableros.tsx, page.tsx y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: VistaDeFeatures.tsx
no está en aizencrm: hooks/useRefrescoDelTablero.ts
no está en aizencrm: components/colores.ts
no está en aizencrm: InicioDeTableros.tsx
no está en aizencrm: page.tsx
no está en aizencrm: check-tablero-features-kanban.mjs
no está en aizencrm: VistaKanban.tsx
```

### 2026-11-27 15:35 · qt8z1y9f Ajuste a T-1009: solo mover a Features lo que es desarrollo y respetar el área pedi — parte 2: Barrido diario: solo Tareas aprobadas con repo gestion/aizencrm,…
<!-- incidente:qt8z1y9f:2026-11-27 15:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-features.ts, sql-features.ts, tareas-a-features.ts, que-es-esta-aplicacion.ts, asfgbq9d.md
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-features.ts
no está en aizencrm: sql-features.ts
no está en aizencrm: tareas-a-features.ts
no está en aizencrm: que-es-esta-aplicacion.ts
no está en aizencrm: asfgbq9d.md
```

### 2026-11-27 15:35 · 5195ft6s Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 4: Alerta MEDIA en el panel cuando una tarjeta lleva…
<!-- incidente:5195ft6s:2026-11-27 15:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: latido.mjs, reglas-coordinador-en-vivo.ts, coordinador-en-vivo.ts, etapas.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: latido.mjs
no está en aizencrm: reglas-coordinador-en-vivo.ts
no está en aizencrm: coordinador-en-vivo.ts
no está en aizencrm: etapas.mjs
```

### 2026-11-27 15:43 · qv5c8e0d Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: El motor de — parte 2: Agente V3: el respaldo también sale desde la acción responder_c…
<!-- incidente:qv5c8e0d:2026-11-27 15:43 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: retomar.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: retomar.ts
```

### 2026-11-27 15:45 · qv5c8e0d Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: El motor de — parte 2: Agente V3: el respaldo también sale desde la acción responder_c…
<!-- incidente:qv5c8e0d:2026-11-27 15:45 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: ejecutar.ts, respaldo.ts, route.ts, retomar.ts, producto-del-mensaje.test.ts y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: ejecutar.ts
no está en aizencrm: respaldo.ts
no está en aizencrm: route.ts
no está en aizencrm: retomar.ts
no está en aizencrm: producto-del-mensaje.test.ts
no está en aizencrm: check-agente-v3-respaldo.mjs
no está en aizencrm: decidir.ts
```

### 2026-11-27 16:52 · v95nuxvm Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 3: "Ver como tablero" en el mapa al estar en el nivel de Features (al…
<!-- incidente:v95nuxvm:2026-11-27 16:52 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: TablerosInteligentesVista.tsx, page.tsx
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: TablerosInteligentesVista.tsx
no está en aizencrm: page.tsx
```

### 2026-11-27 16:53 · 5195ft6s Coordinador: si una reparación falla por el mismo motivo, no repetir igual y dejar escrito por qué — parte 4: Alerta MEDIA en el panel cuando una tarjeta lleva…
<!-- incidente:5195ft6s:2026-11-27 16:53 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: etapas.mjs, bucle.mjs, probar-trabajador.mjs, reglas-coordinador-en-vivo.ts, coordinador-en-vivo.ts y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: etapas.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: reglas-coordinador-en-vivo.ts
no está en aizencrm: coordinador-en-vivo.ts
no está en aizencrm: nube.mjs
```

### 2026-11-27 17:30 · 99qbfa4m Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 3: Conectar el respaldo en el webhook y en el retomar
<!-- incidente:99qbfa4m:2026-11-27 17:30 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .md
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .md
```

### 2026-11-27 17:33 · 3mbhfr4w Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 3: Conectar el respaldo en el webhook y en el retomar — parte 1: Archivo de ayuda de fluj…
<!-- incidente:3mbhfr4w:2026-11-27 17:33 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: respaldo.ts, src/features/agente-v3/servicios/flujos-de-la-linea.ts, sugerencia-de-respuesta.ts, retomar.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: respaldo.ts
no está en aizencrm: src/features/agente-v3/servicios/flujos-de-la-linea.ts
no está en aizencrm: sugerencia-de-respuesta.ts
no está en aizencrm: retomar.ts
```

### 2026-11-27 17:34 · 3mbhfr4w Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 3: Conectar el respaldo en el webhook y en el retomar — parte 1: Archivo de ayuda de fluj…
<!-- incidente:3mbhfr4w:2026-11-27 17:34 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: ejecutar.ts, respaldo.ts, retomar.ts, check-agente-v3-respaldo.mjs, check-rescate-mensajes.mjs y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: ejecutar.ts
no está en aizencrm: respaldo.ts
no está en aizencrm: retomar.ts
no está en aizencrm: check-agente-v3-respaldo.mjs
no está en aizencrm: check-rescate-mensajes.mjs
no está en aizencrm: redactor.ts
```

### 2026-11-27 17:35 · 1mfe2om2 Coordinador: revisar repo y "ya está en main" antes de planear; contestar preguntas de la nube solo — parte 2: Coordinador: repo correcto antes de planear
<!-- incidente:1mfe2om2:2026-11-27 17:35 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: etapas.mjs, choques.mjs, probar-repo-correcto.mjs, probar-repo-equivocado.mjs, check-tableros-reglas.mjs y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: etapas.mjs
no está en aizencrm: choques.mjs
no está en aizencrm: probar-repo-correcto.mjs
no está en aizencrm: probar-repo-equivocado.mjs
no está en aizencrm: check-tableros-reglas.mjs
no está en aizencrm: bucle.mjs
```

### 2026-11-27 18:57 · f8aqwgxm Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 3: Conectar el respaldo en el webhook y en el retomar — parte 2: Respaldo conectado en el…
<!-- incidente:f8aqwgxm:2026-11-27 18:57 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: retomar.ts, route.ts, check-rescate-mensajes.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: retomar.ts
no está en aizencrm: route.ts
no está en aizencrm: check-rescate-mensajes.mjs
```

### 2026-11-27 18:58 · f8aqwgxm Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 3: Conectar el respaldo en el webhook y en el retomar — parte 2: Respaldo conectado en el…
<!-- incidente:f8aqwgxm:2026-11-27 18:58 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: 99qbfa4m.md, f8aqwgxm.md, retomar.ts, motor/ejecutar.ts, route.ts y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: 99qbfa4m.md
no está en aizencrm: f8aqwgxm.md
no está en aizencrm: retomar.ts
no está en aizencrm: motor/ejecutar.ts
no está en aizencrm: route.ts
no está en aizencrm: flujos-de-la-linea.ts
```

### 2026-11-27 19:33 · v95nuxvm Tablero IA: vista tipo tablero (columnas por estado) de lo que cuelga de Features — parte 3: "Ver como tablero" en el mapa al estar en el nivel de Features (al…
<!-- incidente:v95nuxvm:2026-11-27 19:33 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: page.tsx, TablerosInteligentesVista.tsx, VistaDeFeatures.tsx, InicioDeTableros.tsx, tablero-de-features.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: page.tsx
no está en aizencrm: TablerosInteligentesVista.tsx
no está en aizencrm: VistaDeFeatures.tsx
no está en aizencrm: InicioDeTableros.tsx
no está en aizencrm: tablero-de-features.ts
```

### 2026-11-27 19:59 · 13a38htn Coordinador: detectar tarjetas repetidas antes de planear — parte 3: Coordinador: usar la revisión de repetidas antes de planear y dejar la nota del manual
<!-- incidente:13a38htn:2026-11-27 19:59 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: repetidas.mjs, diagnostico.mjs, claude-falso.mjs, probar-fallas-repetidas.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: repetidas.mjs
no está en aizencrm: diagnostico.mjs
no está en aizencrm: claude-falso.mjs
no está en aizencrm: probar-fallas-repetidas.mjs
```

### 2026-11-27 20:06 · y25hjcgg Coordinador: revisar repo y "ya está en main" antes de planear; contestar preguntas de la nube solo — parte 3: Coordinador: si ya está en main, HECHO sin const…
<!-- incidente:y25hjcgg:2026-11-27 20:06 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: lib/etapas.mjs, lib/bucle.mjs, bucle.mjs, sql-trabajador.ts, route.ts y 8 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: lib/etapas.mjs
no está en aizencrm: lib/bucle.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: sql-trabajador.ts
no está en aizencrm: route.ts
no está en aizencrm: lib/repo-correcto.mjs
no está en aizencrm: lib/diagnostico.mjs
no está en aizencrm: lib/recoger-errores.mjs
```

### 2026-11-27 20:06 · 13a38htn Coordinador: detectar tarjetas repetidas antes de planear — parte 3: Coordinador: usar la revisión de repetidas antes de planear y dejar la nota del manual
<!-- incidente:13a38htn:2026-11-27 20:06 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: diagnostico.mjs, probar-repetidas.mjs, trabajador-tablero/pruebas/claude-falso.mjs], probar-fallas-repetidas.mjs, repetidas.mjs y …
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: diagnostico.mjs
no está en aizencrm: probar-repetidas.mjs
no está en aizencrm: trabajador-tablero/pruebas/claude-falso.mjs]
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: repetidas.mjs
no está en aizencrm: config.mjs
no está en aizencrm: recoger-errores.mjs
```

### 2026-11-27 20:07 · epltht7s Cabecera del chat rediseñada: asesor, franja del agente y seguimiento — parte 1: Maqueta de la cabecera del chat: página nueva con la vista de computador
<!-- incidente:epltht7s:2026-11-27 20:07 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: lib/prisma, app/actions, src/app/cliente/maquetas
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: lib/prisma
no está en aizencrm: app/actions
no está en aizencrm: src/app/cliente/maquetas
```

### 2026-11-27 20:09 · epltht7s Cabecera del chat rediseñada: asesor, franja del agente y seguimiento — parte 1: Maqueta de la cabecera del chat: página nueva con la vista de computador
<!-- incidente:epltht7s:2026-11-27 20:09 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: page.tsx, maqueta-cabecera.tsx, .ts, .tsx, dh15y53c.md
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: page.tsx
no está en aizencrm: maqueta-cabecera.tsx
no está en aizencrm: .ts
no está en aizencrm: .tsx
no está en aizencrm: dh15y53c.md
```

### 2026-11-27 22:07 · y25hjcgg Coordinador: revisar repo y "ya está en main" antes de planear; contestar preguntas de la nube solo — parte 3: Coordinador: si ya está en main, HECHO sin const…
<!-- incidente:y25hjcgg:2026-11-27 22:07 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: migration.sql, sql-trabajador.ts, diagnostico.mjs, reglas-trabajador.ts, trabajador.ts y 3 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: migration.sql
no está en aizencrm: sql-trabajador.ts
no está en aizencrm: diagnostico.mjs
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: trabajador.ts
no está en aizencrm: route.ts
no está en aizencrm: probar-ya-en-main.mjs
no está en aizencrm: repo-correcto.mjs
```

### 2026-11-27 22:07 · tptv0zn4 Cabecera del chat rediseñada: asesor, franja del agente y seguimiento — parte 2: Maqueta de la cabecera del chat: vista de celular (390 px) y recuadro explicat…
<!-- incidente:tptv0zn4:2026-11-27 22:07 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: maqueta-cabecera.tsx, src/app/cliente/maquetas/cabecera-del-chat/explicacion.tsx, explicacion.tsx, lib/prisma, app/actions
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: maqueta-cabecera.tsx
no está en aizencrm: src/app/cliente/maquetas/cabecera-del-chat/explicacion.tsx
no está en aizencrm: explicacion.tsx
no está en aizencrm: lib/prisma
no está en aizencrm: app/actions
```

### 2026-11-27 22:08 · tptv0zn4 Cabecera del chat rediseñada: asesor, franja del agente y seguimiento — parte 2: Maqueta de la cabecera del chat: vista de celular (390 px) y recuadro explicat…
<!-- incidente:tptv0zn4:2026-11-27 22:08 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: dh15y53c.md, explicacion.tsx, lib/prisma, app/actions, maqueta-cabecera.tsx y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: dh15y53c.md
no está en aizencrm: explicacion.tsx
no está en aizencrm: lib/prisma
no está en aizencrm: app/actions
no está en aizencrm: maqueta-cabecera.tsx
no está en aizencrm: page.tsx
```

### 2026-11-27 23:18 · fectt7vs Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de construir — parte 1: Coordinador: contar los intent…
<!-- incidente:fectt7vs:2026-11-27 23:18 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: sin-latido.mjs, diagnostico.mjs, bucle.mjs, recoger-errores.mjs, probar-trabajador.mjs y 7 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: sin-latido.mjs
no está en aizencrm: diagnostico.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: recoger-errores.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: probar-repetidas.mjs
no está en aizencrm: probar-sin-latido.mjs
no está en aizencrm: probar-medir.mjs
```

### fecha no registrada · TEparte1 Índices de Message (URGENTE, parte 1)
<!-- incidente:TEparte1:fecha no registrada -->

- Repo: aizencrm (commit 10347bdb)
- Qué falló: ya estaba hecho en main antes de construir
- Causa: El plan pedía la migración 20261125000000_indices_de_actividad y main ya traía 20261125000000_indices_ultima_accion con los mismos índices.
- Qué se intentó: no registrado
- Cómo se resolvió: ya estaba hecho en main
- Regla: Antes de planear o construir, mirar si main ya trae la migración (aunque tenga otro nombre), los archivos y las funciones del plan; si sí, cerrar como hecha con ese commit.

### 2026-11-27 23:28 · us9dddr5 Responder preguntas del Coordinador — parte 1 de 5: guardar la respuesta del dueño en la tarjeta y devolver — parte 1: Reglas puras de «responder» y que plan/r…
<!-- incidente:us9dddr5:2026-11-27 23:28 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador.ts
```

### 2026-11-27 23:28 · fectt7vs Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de construir — parte 1: Coordinador: contar los intent…
<!-- incidente:fectt7vs:2026-11-27 23:28 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: tableros.ts, nube.mjs, diagnostico.mjs, bucle.mjs, recoger-errores.mjs y 3 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: tableros.ts
no está en aizencrm: nube.mjs
no está en aizencrm: diagnostico.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: recoger-errores.mjs
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: probar-repo-equivocado.mjs
```

### 2026-11-28 00:36 · vvqbipv6 Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de construir — parte 2: CRM: el mismo tope de 2 intent…
<!-- incidente:vvqbipv6:2026-11-28 00:36 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts, diagnostico.mjs, trabajador.ts, tableros.ts, route.ts y 2 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: diagnostico.mjs
no está en aizencrm: trabajador.ts
no está en aizencrm: tableros.ts
no está en aizencrm: route.ts
no está en aizencrm: bucle.mjs
no está en aizencrm: .mjs
```

### 2026-11-28 00:40 · vvqbipv6 Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de construir — parte 2: CRM: el mismo tope de 2 intent…
<!-- incidente:vvqbipv6:2026-11-28 00:40 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts, diagnostico.mjs, recoger-errores.mjs, trabajador.ts, tableros.ts y 3 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: diagnostico.mjs
no está en aizencrm: recoger-errores.mjs
no está en aizencrm: trabajador.ts
no está en aizencrm: tableros.ts
no está en aizencrm: route.ts
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: avisos-al-dueno.ts
```

### 2026-11-28 01:43 · xer209ow URGENTE: aviso "Hay versión nueva, actualiza cuando puedas" con botón «Actualizar» en vez de recargar la pantalla de las asesoras (copia de T-735 del tablero S…
<!-- incidente:xer209ow:2026-11-28 01:43 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: enviar-por-ruta.ts, chat-conversation-panel.tsx, chat-tags-control.tsx
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: enviar-por-ruta.ts
no está en aizencrm: chat-conversation-panel.tsx
no está en aizencrm: chat-tags-control.tsx
```

### 2026-11-28 18:47 · us9dddr5 Responder preguntas del Coordinador — parte 1 de 5: guardar la respuesta del dueño en la tarjeta y devolver — parte 1: Reglas puras de «responder» y que plan/r…
<!-- incidente:us9dddr5:2026-11-28 18:47 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador.ts
```

### 2026-11-28 19:36 · nvlav2r2 Coordinador: «posible repetida» solo pregunta (no pone ERROR) y ignora las partes de u — parte 1: CRM: «parecidas» deja fuera a toda la familia de la tarea par…
<!-- incidente:nvlav2r2:2026-11-28 19:36 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: recoger-errores.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: recoger-errores.mjs
```

### 2026-11-28 19:38 · nvlav2r2 Coordinador: «posible repetida» solo pregunta (no pone ERROR) y ignora las partes de u — parte 1: CRM: «parecidas» deja fuera a toda la familia de la tarea par…
<!-- incidente:nvlav2r2:2026-11-28 19:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: recoger-errores.mjs, trabajador.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: recoger-errores.mjs
no está en aizencrm: trabajador.ts
```

### 2026-11-28 20:29 · vvqbipv6 Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de construir — parte 2: CRM: el mismo tope de 2 intent…
<!-- incidente:vvqbipv6:2026-11-28 20:29 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/vvqbipvN-coordinador-maximo-N-intentos-por-tarje…
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/vvqbipv6-coordinador-maximo-2-intentos-por-tarjet-nube2 en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FaDX931s2pa2GK41rV
```

### 2026-11-28 21:00 · mq4s7va1 Responder preguntas del Coordinador — parte 3 de 5: aviso de WhatsApp con formato fijo cuando una tarjeta se para (CRM)
<!-- incidente:mq4s7va1:2026-11-28 21:00 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: check-tablero-avisos-al-dueno.mjs
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: check-tablero-avisos-al-dueno.mjs
```

### 2026-11-28 21:01 · 2dtq5xbx Responder preguntas del Coordinador — parte 5 de 5: herramienta de Claude (MCP) «responder_pregunta_de_tarjeta» para responder por voz
<!-- incidente:2dtq5xbx:2026-11-28 21:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts, trabajador.ts, tableros-inteligentes.ts, route.ts, tableros.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: trabajador.ts
no está en aizencrm: tableros-inteligentes.ts
no está en aizencrm: route.ts
no está en aizencrm: tableros.ts
```

### 2026-11-28 21:02 · zq3mhg02 Responder preguntas del Coordinador — parte 2 de 5: caja «Responder y seguir» en la ficha de la tarjeta (CRM) — parte 1: Reglas puras de la caja «Responder y s…
<!-- incidente:zq3mhg02:2026-11-28 21:02 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-tablero-caja-responder.mjs, .test.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-tablero-caja-responder.mjs
no está en aizencrm: .test.ts
```

### 2026-11-28 22:01 · mq4s7va1 Responder preguntas del Coordinador — parte 3 de 5: aviso de WhatsApp con formato fijo cuando una tarjeta se para (CRM)
<!-- incidente:mq4s7va1:2026-11-28 22:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
```

### 2026-11-28 22:01 · 2dtq5xbx Responder preguntas del Coordinador — parte 5 de 5: herramienta de Claude (MCP) «responder_pregunta_de_tarjeta» para responder por voz
<!-- incidente:2dtq5xbx:2026-11-28 22:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador.ts, tableros.ts, reglas-trabajador.ts, check-tablero-responder.mjs
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador.ts
no está en aizencrm: tableros.ts
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: check-tablero-responder.mjs
```

### 2026-11-28 22:01 · zq3mhg02 Responder preguntas del Coordinador — parte 2 de 5: caja «Responder y seguir» en la ficha de la tarjeta (CRM) — parte 1: Reglas puras de la caja «Responder y s…
<!-- incidente:zq3mhg02:2026-11-28 22:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: reglas-trabajador.ts, supervisor-cargar.mjs, check-tablero-responder.mjs
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: supervisor-cargar.mjs
no está en aizencrm: check-tablero-responder.mjs
```

### 2026-11-28 22:01 · jlja0wp3 Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de const — parte 3: Al pararse: explicación de 3 línea…
<!-- incidente:jlja0wp3:2026-11-28 22:01 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: diagnostico.mjs, bucle.mjs, reglas-trabajador.ts, etapas.mjs, asfgbq9d.md y 3 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: diagnostico.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: etapas.mjs
no está en aizencrm: asfgbq9d.md
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: src/x.ts
no está en aizencrm: avisos-al-dueno.ts
```

### 2026-11-28 22:05 · 2dhiznjf Responder preguntas del Coordinador — parte 3 de 5: aviso de WhatsApp con formato fijo cuando una tarjeta se pa — parte 1: Reglas puras del aviso de parada: cu…
<!-- incidente:2dhiznjf:2026-11-28 22:05 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/tableros-inteligentes/services/aviso-de-parada.ts, scripts/check-tablero-aviso-de-parada.mjs, avisos-al-dueno.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/tableros-inteligentes/services/aviso-de-parada.ts
no está en aizencrm: scripts/check-tablero-aviso-de-parada.mjs
no está en aizencrm: avisos-al-dueno.ts
```

### 2026-11-28 22:38 · jlja0wp3 Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 líneas y partir las grandes antes de const — parte 3: Al pararse: explicación de 3 línea…
<!-- incidente:jlja0wp3:2026-11-28 22:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: bucle.mjs, etapas.mjs, reglas-trabajador.ts, probar-fallas-repetidas.mjs, probar-trabajador.mjs y 2 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: bucle.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: probar-fallas-repetidas.mjs
no está en aizencrm: probar-trabajador.mjs
no está en aizencrm: src/app/x.tsx
no está en aizencrm: avisos-al-dueno.ts
```

### 2026-11-28 22:51 · l7ikrpqw Responder preguntas del Coordinador — parte 2 de 5: caja «Responder y seguir» en la ficha de la tarjeta (CRM) — parte 2: Acción de servidor para responder desd…
<!-- incidente:l7ikrpqw:2026-11-28 22:51 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: caja-de-responder.ts, reglas-trabajador.ts
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: caja-de-responder.ts
no está en aizencrm: reglas-trabajador.ts
```

### 2026-11-28 23:26 · l7ikrpqw Responder preguntas del Coordinador — parte 2 de 5: caja «Responder y seguir» en la ficha de la tarjeta (CRM) — parte 2: Acción de servidor para responder desd…
<!-- incidente:l7ikrpqw:2026-11-28 23:26 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: tableros.ts, reglas-trabajador.ts, tableros-inteligentes-actions.ts, trabajador.ts, check-tablero-responder.mjs y 1 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: tableros.ts
no está en aizencrm: reglas-trabajador.ts
no está en aizencrm: tableros-inteligentes-actions.ts
no está en aizencrm: trabajador.ts
no está en aizencrm: check-tablero-responder.mjs
no está en aizencrm: caja-de-responder.ts
```

### 2026-11-28 23:27 · 2dhiznjf Responder preguntas del Coordinador — parte 3 de 5: aviso de WhatsApp con formato fijo cuando una tarjeta se pa — parte 1: Reglas puras del aviso de parada: cu…
<!-- incidente:2dhiznjf:2026-11-28 23:27 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: tableros.ts, reglas.ts, resumen-corto.ts, aviso-de-parada.ts, check-tablero-responder.mjs y 4 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: tableros.ts
no está en aizencrm: reglas.ts
no está en aizencrm: resumen-corto.ts
no está en aizencrm: aviso-de-parada.ts
no está en aizencrm: check-tablero-responder.mjs
no está en aizencrm: check-tablero-avisos-al-dueno.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: avisos-al-dueno.ts
```

### 2026-11-29 00:09 · k9njzb5l Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 lí — parte 4: Partir antes de planear (plata + mensajes a clientes o más de 8 archivos) …
<!-- incidente:k9njzb5l:2026-11-29 00:09 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: config.json, quote-wizard-modal.tsx, bucle.mjs, choques.mjs, config.mjs y 11 más
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: config.json
no está en aizencrm: quote-wizard-modal.tsx
no está en aizencrm: bucle.mjs
no está en aizencrm: choques.mjs
no está en aizencrm: config.mjs
no está en aizencrm: config.example.json
no está en aizencrm: probar-reparto.mjs
no está en aizencrm: etapas.mjs
```

### 2026-11-29 00:12 · k9njzb5l Coordinador: máximo 2 intentos por tarjeta, parar con explicación de 3 lí — parte 4: Partir antes de planear (plata + mensajes a clientes o más de 8 archivos) …
<!-- incidente:k9njzb5l:2026-11-29 00:12 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: choques.mjs, reparto.mjs, config.mjs, bucle.mjs, etapas.mjs y 11 más
- Qué se intentó: intento 2 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: choques.mjs
no está en aizencrm: reparto.mjs
no está en aizencrm: config.mjs
no está en aizencrm: bucle.mjs
no está en aizencrm: etapas.mjs
no está en aizencrm: repo-correcto.mjs
no está en aizencrm: quotes/x.tsx
no está en aizencrm: src/components/quotes/x.tsx
```

### 2026-11-29 00:29 · q0foc3qq Responder preguntas del Coordinador — parte 2 de 5: caja «Responder y seguir» en la ficha de la tarjeta (CRM) — parte 3: Caja «El Coordinador te pregunta» en l…
<!-- incidente:q0foc3qq:2026-11-29 00:29 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: caja-de-responder.ts, tableros.ts, FichaTarjeta.tsx
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: caja-de-responder.ts
no está en aizencrm: tableros.ts
no está en aizencrm: FichaTarjeta.tsx
```

### 2026-11-29 01:38 · 9sex3rb3 Coordinador: si falla, corregir solo el error exacto (no rehacer todo); máximo 2 intentos; al — parte 1: Regla pura: el segundo intento repara el mismo trabajo…
<!-- incidente:9sex3rb3:2026-11-29 01:38 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/NsexNrbN-coordinador-si-falla-corregir-solo-el-e…
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/9sex3rb3-coordinador-si-falla-corregir-solo-el-er en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FccWJv9qffSEvN3PZD
```

### 2026-11-29 01:38 · n70892kw Responder preguntas del Coordinador — parte 4 de 5: el Coordinador sigue solo con la respuesta del dueño (un intento — parte 2: El Coordinador lee la respuesta…
<!-- incidente:n70892kw:2026-11-29 01:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador-tablero/lib/respuesta-del-dueno.mjs, trabajador-tablero/pruebas/probar-respuesta-del-dueno.mjs, asfgbq9d.md
- Qué se intentó: intento 1 de 2 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador-tablero/lib/respuesta-del-dueno.mjs
no está en aizencrm: trabajador-tablero/pruebas/probar-respuesta-del-dueno.mjs
no está en aizencrm: asfgbq9d.md
```

### 2026-11-29 03:50 · 36dk5xwh Responder preguntas del Coordinador — parte 4 de 5: el Coordinador sigue solo con la respuesta — parte 3: Con respuesta del dueño, un solo intento más: si fall…
<!-- incidente:36dk5xwh:2026-11-29 03:50 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/NdkNxwh-responder-preguntas-del-coordinador-par…
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/36dk5xwh-responder-preguntas-del-coordinador-part en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FcQZToQ7tgHfgVadtT
```

### 2026-11-29 04:10 · 36dk5xwh Responder preguntas del Coordinador — parte 4 de 5: el Coordinador sigue solo con la respuesta — parte 3: Con respuesta del dueño, un solo intento más: si fall…
<!-- incidente:36dk5xwh:2026-11-29 04:10 -->

- Repo: aizencrm
- Qué falló: se cortó: misma causa que el intento anterior
- Causa: nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/NdkNxwh-responder-preguntas-del-coordinador-par…
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: no hay nada distinto que probar: la causa es la misma que la del intento anterior (nube_sin_resultado: La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama ta…); se co…
- Qué se intentó: intento 2 de 3 (nube_sin_resultado, con la estrategia sesion_nueva; nube_sin_resultado: misma causa que el intento anterior, nada distinto que probar; no se repite el mismo plan)
- Cómo se resolvió: pasó al dueño (ERROR) sin otra reparación igual
- Regla: Si la falla repite la causa del intento anterior, no se repara igual: se espera a la dependencia o se corta con el motivo.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/36dk5xwh-responder-preguntas-del-coordinador-part-nube2 en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FdWThQvUhnjnVvtU9k
```

### 2026-11-29 05:19 · 3y3swas4 Medir el consumo de Claude por pieza (T-587, paso 2): guardar el uso real de ca — parte 2: El CRM recibe y guarda las corridas: tablas nuevas, ruta /api/trabaj…
<!-- incidente:3y3swas4:2026-11-29 05:19 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: prisma/migrations/20261129010000_consumo_de_claude/migration.sql, src/features/tableros-inteligentes/services/consumo-claude.ts, s…
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
no está en aizencrm: prisma/migrations/20261129010000_consumo_de_claude/migration.sql
no está en aizencrm: src/features/tableros-inteligentes/services/consumo-claude.ts
no está en aizencrm: src/app/api/trabajador/consumo/route.ts
no está en aizencrm: scripts/check-consumo-claude-migracion.mjs
no está en aizencrm: scripts/check-consumo-claude.mjs
```

### 2026-11-29 13:17 · t1ablacz Medir el consumo de Claude por pieza (T-587, paso 2): guardar el uso real de cada corrida del Co — parte 3: Historial del % de uso cada hora y bloque «Consumo …
<!-- incidente:t1ablacz:2026-11-29 13:17 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/tableros-inteligentes/services/reglas-consumo-claude.ts, src/features/tableros-inteligentes/components/ConsumoDeClaud…
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/tableros-inteligentes/services/reglas-consumo-claude.ts
no está en aizencrm: src/features/tableros-inteligentes/components/ConsumoDeClaude.tsx
```

### 2026-11-29 14:13 · kovmdkvx Coordinador: revisar solo la sesión de la nube antes de preguntarle al dueño — parte 2: Cuando se deshace una subida, la causa trae el arranque del contenedor
<!-- incidente:kovmdkvx:2026-11-29 14:13 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: actualizar.sh
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: actualizar.sh
```

### 2026-11-29 15:42 · kovmdkvx Coordinador: revisar solo la sesión de la nube antes de preguntarle al dueño — parte 2: Cuando se deshace una subida, la causa trae el arranque del contenedor
<!-- incidente:kovmdkvx:2026-11-29 15:42 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: llegó al tope de 2 intentos reales: no se prueba otra vez, pasa al dueño
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; nube_sin_resultado: ya son 2 intentos reales (tope 2): queda en ERROR, solo Reintentar del dueño)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/kovmdkvx-coordinador-revisar-solo-la-sesion-de-la en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FasA417B1Hp1VAMB4L
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```

### 2026-11-29 16:07 · v9hz8ixt Coordinador: preguntar ANTES de planear — parte 1 de 2: revisión previa de decisione — parte 2: CRM servidor: estado «esperando respuesta» antes de planear, si…
<!-- incidente:v9hz8ixt:2026-11-29 16:07 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: pregunta-previa.test.ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: pregunta-previa.test.ts
```

### 2026-11-29 16:47 · k876jpbg Coordinador: preguntar ANTES de planear — parte 1 de 2: revisión previa de decisiones que faltan y — parte 3: Pantalla: la tarjeta se ve «Esperando respuesta» …
<!-- incidente:k876jpbg:2026-11-29 16:47 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: caja-de-responder.test.ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: caja-de-responder.test.ts
```

### 2026-11-29 17:36 · mgv39ezc Coordinador: preguntar ANTES de planear — parte 1 de 2: revisión previa de dec — parte 4: Conectar la revisión previa al Coordinador antes de planear y mandar …
<!-- incidente:mgv39ezc:2026-11-29 17:36 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: probar-pregunta-antes-de-planear.mjs, docs/asesor/precios.md
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: probar-pregunta-antes-de-planear.mjs
no está en aizencrm: docs/asesor/precios.md
```

### 2026-11-29 19:13 · a4nqeext Coordinador: preguntar ANTES de planear — parte 2 de 2: planear con la respuesta d — parte 2: Coordinador: el plan repite la respuesta del dueño, y el cliente …
<!-- incidente:a4nqeext:2026-11-29 19:13 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .md
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .md
```

### 2026-11-29 20:10 · fkikzf1q Coordinador: preguntar ANTES de planear — parte 2 de 2: planear con la respuesta del — parte 3: Coordinador: en el reintento detecta la decisión faltante, la a…
<!-- incidente:fkikzf1q:2026-11-29 20:10 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/fkikzf1q-coordinador-preguntar-antes-de-planear-p en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6Fc2qG8bBquae8jR3NV
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```

### 2026-12-04 23:30 · 6j5b7wzs Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 1: Agente V3: el respaldo también sale cuando el filtro frena el texto o cuando el mensaj…
<!-- incidente:6j5b7wzs:2026-12-04 23:30 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .md
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .md
```

### 2026-12-05 00:16 · 80t09agw Agente V3: mensaje de respaldo cuando la IA no logra redactar — parte 2: Agente V3: el aviso a la asesora dice la causa y si ya salió un respaldo, y se pausa d…
<!-- incidente:80t09agw:2026-12-05 00:16 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: -aviso.md
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: -aviso.md
```

### 2026-12-05 00:32 · 0azep7vz Coordinador: revisar repo y "ya está en main" antes de planear; contestar preguntas de la nube solo — parte 4: Coordinador: contesta solo las preguntas de la n…
<!-- incidente:0azep7vz:2026-12-05 00:32 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: respuesta-a-la-nube.mjs, .md, probar-respuesta-a-la-nube.mjs
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: respuesta-a-la-nube.mjs
no está en aizencrm: .md
no está en aizencrm: probar-respuesta-a-la-nube.mjs
```

### 2026-12-08 22:53 · gf7wyghk Coordinador: que la fila nunca se quede parada en silencio — parte 1: El CRM guarda el latido y suelta solo los candados sin señal a los 10 minutos
<!-- incidente:gf7wyghk:2026-12-08 22:53 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-tablero-candado-sin-latido.mjs
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-tablero-candado-sin-latido.mjs
```

### 2026-12-09 03:11 · e9ow11rm Revisores de Experiencia y Diseño obligatorios en toda tarjeta con pantallas, revisando en celular
<!-- incidente:e9ow11rm:2026-12-09 03:11 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: .tsx, .css, src/app/x/page.tsx, src/lib/x.ts, diseno.md
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: .tsx
no está en aizencrm: .css
no está en aizencrm: src/app/x/page.tsx
no está en aizencrm: src/lib/x.ts
no está en aizencrm: diseno.md
```

### 2026-12-09 03:18 · y1efe93h Revisores de Experiencia y Diseño obligatorios en toda tarjeta con pantallas, revisando en celular — parte 1: Revisores de Experiencia y Diseño exigentes en ce…
<!-- incidente:y1efe93h:2026-12-09 03:18 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: AGENTS.md/CLAUDE.md, .tsx/.jsx/.css, docs/capturas, src/app/cliente/x/page.tsx, src/x.ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: AGENTS.md/CLAUDE.md
no está en aizencrm: .tsx/.jsx/.css
no está en aizencrm: docs/capturas
no está en aizencrm: src/app/cliente/x/page.tsx
no está en aizencrm: src/x.ts
```

### 2026-12-09 03:31 · 5hpan111 Recordatorios internos del equipo con aviso por WhatsApp — parte 1: Tabla de recordatorios y reglas de quién puede tocar qué
<!-- incidente:5hpan111:2026-12-09 03:31 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-recordatorios.mjs, scripts/check-recordatorios-migracion.mjs
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-recordatorios.mjs
no está en aizencrm: scripts/check-recordatorios-migracion.mjs
```

### 2026-12-09 03:59 · w0qq8j5u Revisores de Experiencia y Diseño obligatorios en toda tarjeta con pantallas, revisando en celular — parte 2: Módulo capturas.mjs: leer líneas CAPTURA, ver qué…
<!-- incidente:w0qq8j5u:2026-12-09 03:59 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: trabajador-tablero/lib/capturas.mjs, docs/capturas, trabajador-tablero/pruebas/probar-capturas.mjs, .tsx, .ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: trabajador-tablero/lib/capturas.mjs
no está en aizencrm: docs/capturas
no está en aizencrm: trabajador-tablero/pruebas/probar-capturas.mjs
no está en aizencrm: .tsx
no está en aizencrm: .ts
```

### 2026-12-09 04:13 · w0qq8j5u Revisores de Experiencia y Diseño obligatorios en toda tarjeta con pantallas, revisando en celular — parte 2: Módulo capturas.mjs: leer líneas CAPTURA, ver qué…
<!-- incidente:w0qq8j5u:2026-12-09 04:13 -->

- Repo: aizencrm
- Qué falló: fallaron las pruebas
- Causa: fallan_pruebas: Fallaron las pruebas que ya existían: Últimas líneas del fallo previo: AssertionError: leyó con logsArranque: (probar-trabajador.mjs:N), actual false, expected true
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: llegó al tope de 2 intentos reales: no se prueba otra vez, pasa al dueño
- Qué se intentó: intento 1 de 3 (fallan_pruebas; fallan_pruebas: ya son 2 intentos reales (tope 2): queda en ERROR, solo Reintentar del dueño)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Correr build y pruebas completas antes de subir y corregir el error del programa, no el síntoma.

Líneas del error:

```
La sesión de la nube dejó el resultado FALLO (build=OK tests=FALLO). No se subió nada.
Últimas líneas del error que dejó en la rama tablero/w0qq8j5u-revisores-de-experiencia-y-diseno-obliga:
CRITERIO 1: OK — node probar-capturas.mjs: 15 pruebas ok, código 0
CRITERIO 2: OK — prueba revisarCapturas con page.tsx sin CAPTURA: aplica true y falta celular (375 px) y computador
CRITERIO 3: OK — prueba con 2 líneas y existeEnLaRama verdadero: falta vacía
CRITERIO 4: OK — prueba: ruta en el commit pero no en la rama muestra 'la captura ... no está en la rama'
CRITERIO 5: OK — prueba con 'Diseño: no aplica' y 'diseno: NO APLICA': falta incluye 'experiencia/diseño dijo no aplica'
CRITERIO 6: OK — prueba con src/lib/x.ts devuelve exactamente { aplica: false, falta: [] }
```

### 2026-12-09 07:16 · ki743c3z Ajustar T-1199: la revisión de diseño NUNCA bloquea una tarjeta — parte 2: Coordinador: experiencia y diseño dejan de frenar la revisión
<!-- incidente:ki743c3z:2026-12-09 07:16 -->

- Repo: aizencrm
- Qué falló: otra
- Causa: otra: La nube terminó con build y revisiones aprobados, pero N pruebas viejas fallan también en main por el sandbox (no son del cambio), y el coordinador marcó el intento como FALLO
- Qué cambia: se corrige leyendo el log completo del intento anterior (su ruta y las últimas 30 líneas), no solo la primera línea
- Por qué es distinto: se prueba la estrategia arreglo, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (otra; otra: se repara el mismo trabajo, solo el error exacto (1 de 3))
- Cómo se resolvió: la tarjeta vuelve a la fila para repararla (estrategia arreglo)
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

Líneas del error:

```
La sesión de la nube dejó el resultado FALLO (build=OK tests=FALLO). No se subió nada.
Últimas líneas del error que dejó en la rama tablero/ki743c3z-ajustar-t-1199-la-revision-de-diseno-nun:
pruebas: probar-trabajador.mjs: 236 ok; 30 pruebas fallan igual en main en este sandbox (subida deshecha, git, lecciones; no tocadas por el cambio). Las nuevas de T-1199 pasan. tsc=OK; grep MENSAJE_SIN_RESPUESTA_CON_PANTALLAS/faltan capturas: 0.
seguridad: APROBADO — pidió tratar revisor desconocido como bloqueante (corregido)
experiencia: no aplica
diseno: no aplica
codigo: APROBADO — pidió lo mismo y coherencia del resumen (corregido)
Sesión de la nube: https://claude.ai/code/session_01XuE6FcjwnPANhN8srzfvqn
```

### 2026-12-09 07:22 · tj7jsr3t Ajustar T-1192: formato exacto del aviso de arreglo listo
<!-- incidente:tj7jsr3t:2026-12-09 07:22 -->

- Repo: aizencrm
- Qué falló: otra
- Causa: otra: Los N criterios pasaron, pero la etapa falló porque test:trabajador-tablero ya fallaba en el entorno antes de los cambios (probar-trabajador.mjs:N, logsArranque), fuera del alcance de la tarea
- Qué cambia: se corrige leyendo el log completo del intento anterior (su ruta y las últimas 30 líneas), no solo la primera línea
- Por qué es distinto: se prueba la estrategia arreglo, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (otra; otra: se repara el mismo trabajo, solo el error exacto (1 de 3))
- Cómo se resolvió: la tarjeta vuelve a la fila para repararla (estrategia arreglo)
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

Líneas del error:

```
La sesión de la nube dejó el resultado FALLO (build=OK tests=FALLO). No se subió nada.
Últimas líneas del error que dejó en la rama tablero/tj7jsr3t-ajustar-t-1192-formato-exacto-del-aviso:
CRITERIO 1: OK — test assert.equal del texto completo T-1174, pasa (19/19).
CRITERIO 2: OK — aserciones sin Hola/http/Para probarlo/Responde/dos puntos, pasan.
CRITERIO 3: OK — prueba de problema con assert.equal, pasa.
CRITERIO 4: OK — prueba de frase larga recortada en una línea, hizo y título de respaldo.
CRITERIO 5: OK — grep muestra lineaAdmin/enviarPorLaLineaAdmin; destinoDelAviso y calcularAcciones sin cambios en el diff.
CRITERIO 6: PARCIAL — npm ci, tsc, build, test:tablero-aviso-al-que-pidio (19 OK) y test:tableros (207 OK) pasan. test:trabajador-tablero falla en probar-trabajador.mjs:4208 (leyó con logsArranque), igual SIN mis cambios (verificado con git stash): falla previa del entorno, en trabajador-tablero/ (…
```

### 2026-12-09 10:21 · ki743c3z Ajustar T-1199: la revisión de diseño NUNCA bloquea una tarjeta — parte 2: Coordinador: experiencia y diseño dejan de frenar la revisión
<!-- incidente:ki743c3z:2026-12-09 10:21 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: llegó al tope de 2 intentos reales: no se prueba otra vez, pasa al dueño
- Qué se intentó: intento 2 de 3 (nube_sin_resultado, con la estrategia arreglo; nube_sin_resultado: ya son 2 intentos reales (tope 2): queda en ERROR, solo Reintentar del dueño)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/ki743c3z-ajustar-t-1199-la-revision-de-diseno-nun-nube3 en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FbxdVHeHjoHskBg2Dc
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```

### 2026-12-09 11:04 · cygzajf1 Avisarle por WhatsApp a quien pidió un arreglo cuando quede listo — parte 3: Leer la respuesta 'funciona' o 'no funciona' y reabrir sola (desvío en el webhook,…
<!-- incidente:cygzajf1:2026-12-09 11:04 -->

- Repo: aizencrm (commit c270b9e69b)
- Qué falló: la vigilancia de 30 min la deshizo
- Causa: Fue una falla pasajera: la red, el servidor o GitHub no respondieron a tiempo. El cambio en sí puede estar bien. Revertida: 4 línea(s) de falla nueva(s) en los logs: [minuto 3] [prisma] {"causa":"base","codigo":null,"error":"Invalid `prisma.$queryRaw()` invocation:"} | [minuto 3] error: '\n' + | [minuto 11] [en…
- Qué se intentó: intento 1 de 3 (subida a producción)
- Cómo se resolvió: reintento por falla pasajera
- Regla: Leer el error completo, no solo la primera línea.

Líneas del error:

```
4 línea(s) de falla nueva(s) en los logs: [minuto 3] [prisma] {"causa":"base","codigo":null,"error":"Invalid `prisma.$queryRaw()` invocation:"} | [minuto 3] error: '\n' + | [minuto 11] [envio-timing] {"resultado":"error","pasos":{"sesion":0,"negocio":3,"conversacion":20,"flujoRapido":204,"citaYDest…
error: 'Bad Gateway',
stack: 'WahaError: Bad Gateway\n' +
```

### 2026-12-09 11:18 · cygzajf1 Avisarle por WhatsApp a quien pidió un arreglo cuando quede listo — parte 3: Leer la respuesta 'funciona' o 'no funciona' y reabrir sola (desvío en el webhook,…
<!-- incidente:cygzajf1:2026-12-09 11:18 -->

- Repo: aizencrm
- Qué falló: fallaron las pruebas
- Causa: fallan_pruebas: Fallaron las pruebas que ya existen. No se subió nada
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: llegó al tope de 2 intentos reales: no se prueba otra vez, pasa al dueño
- Qué se intentó: intento 1 de 3 (fallan_pruebas; fallan_pruebas: ya son 2 intentos reales (tope 2): queda en ERROR, solo Reintentar del dueño)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Correr build y pruebas completas antes de subir y corregir el error del programa, no el síntoma.

Líneas del error:

```
Fallaron las pruebas que ya existen. No se subió nada.
Detalle técnico (npm run test:trabajador-tablero):
Líneas que fallaron:
…o la causa vacíos
ok - 31-oct: crm.aviso manda tarjetaId en el cuerpo solo cuando viene
…
ok - 29-nov (T-1126): 'inicio:' a los pocos segundos = señal; 'resultado:' al vencer = se toma; commit nuevo recién al cortar = se sigue; nada = nunca_lanzo
ok - 27-nov (T-956): un commit vacío 'DEPENDE_DE:' o 'YA_ESTA_HECHO:' corta esperarResultado enseguida, sin error; un 'resultado:' más nuevo gana
```

### 2026-12-09 11:49 · b1g9y30z URGENTE: arreglar la prueba rota de main (probar-trabajador.mjs, logsArranque) que hace fallar todas las tarjetas del CRM
<!-- incidente:b1g9y30z:2026-12-09 11:49 -->

- Repo: aizencrm
- Qué falló: otra
- Causa: otra: El CRM (servidor de tarjetas) devolvió un N (error de puerta de enlace) al intentar avisar de la duda del plan, y eso hizo fallar la etapa aunque el plan ya estaba bien
- Qué cambia: se corrige leyendo el log completo del intento anterior (su ruta y las últimas 30 líneas), no solo la primera línea
- Por qué es distinto: se prueba la estrategia arreglo, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (otra; otra: se repara el mismo trabajo, solo el error exacto (1 de 3))
- Cómo se resolvió: la tarjeta vuelve a la fila para repararla (estrategia arreglo)
- Regla: Leer los registros completos del servidor y anotar la causa cuando se sepa.

Líneas del error:

```
El CRM contestó 502.
```

### 2026-12-09 11:50 · tn3ttwwg Ajustar T-1200: dudas por WhatsApp como conversación con un agente, en dos pasos
<!-- incidente:tn3ttwwg:2026-12-09 11:50 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: scripts/check-tablero-
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: scripts/check-tablero-
```

### 2026-12-09 11:57 · qj05xdfr Ajustar T-1200: dudas por WhatsApp como conversación con un agente, en dos pasos — parte 1: Duda en dos pasos: datos, reglas de tiempo y textos (sin cambiar to…
<!-- incidente:qj05xdfr:2026-12-09 11:57 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/tableros-inteligentes/services/duda-en-dos-pasos.test.ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/tableros-inteligentes/services/duda-en-dos-pasos.test.ts
```

### 2026-12-09 12:09 · 9rh3v1wp Kanban: menú de tres puntos para configurar (excluir equipo, columnas, varios tableros) — parte 1: Configuración del Kanban guardada y equipo fuera del Kanban,…
<!-- incidente:9rh3v1wp:2026-12-09 12:09 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/lib/kanban-config.ts, src/app/api/cliente/crm/kanban-config/route.ts, scripts/check-kanban-config.mjs
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/lib/kanban-config.ts
no está en aizencrm: src/app/api/cliente/crm/kanban-config/route.ts
no está en aizencrm: scripts/check-kanban-config.mjs
```

### 2026-12-09 12:38 · suhtoqor Kanban: menú de tres puntos para configurar (excluir equipo, columnas, varios tableros) — parte 2: Botón de tres puntos (solo administradores) con la pestaña «…
<!-- incidente:suhtoqor:2026-12-09 12:38 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/crm/components/KanbanConfigMenu.tsx
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/crm/components/KanbanConfigMenu.tsx
```

### 2026-12-09 13:18 · avo2tvx6 Kanban: menú de tres puntos para configurar (excluir equipo, columnas, varios tableros) — parte 3: Columnas del Kanban: renombrar, reordenar y ocultar con avis…
<!-- incidente:avo2tvx6:2026-12-09 13:18 -->

- Repo: aizencrm
- Qué falló: el plan nombra archivos que no están en este repo (repo equivocado)
- Causa: El plan nombra archivos que no están en aizencrm ni en el otro repo: src/features/crm/types.ts
- Qué se intentó: intento 1 de 1 (antes_de_construir; se vuelve a planear)
- Cómo se resolvió: se cambió la tarjeta de repo (o se vuelve a planear) sin construir ni gastar intento
- Regla: Si el plan nombra archivos de otro repo, se cambia la tarjeta de repo y se vuelve a planear; nunca se construye en el repo equivocado.

Líneas del error:

```
no está en aizencrm: src/features/crm/types.ts
```

### 2026-12-09 15:04 · oxh773s8 Ajustar T-1234 a tu respuesta
<!-- incidente:oxh773s8:2026-12-09 15:04 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: no_cambio_nada: Claude terminó sin cambiar ningún archivo
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: no queda una reparación que probar: pasa al dueño
- Qué se intentó: intento 1 de 3 (no_cambio_nada; Falló aun siguiendo tu respuesta: Claude terminó sin cambiar ningún archivo)
- Cómo se resolvió: pasó al dueño con un resumen de la falla (ERROR)
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-12-09 16:06 · mvjoy1qb Coordinador autónomo: que nada se suba sin arrancar y que no dependa de Alexander — parte 2: Nunca más «no quedó causa»: log con --since, reparación automática…
<!-- incidente:mvjoy1qb:2026-12-09 16:06 -->

- Repo: aizencrm
- Qué falló: Claude terminó sin cambiar ningún archivo
- Causa: no_cambio_nada: Claude terminó sin cambiar ningún archivo
- Qué cambia: se corrige leyendo el log completo del intento anterior (su ruta y las últimas 30 líneas), no solo la primera línea
- Por qué es distinto: se prueba la estrategia arreglo, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (no_cambio_nada; no cambió nada y no está en main: se reintenta con la estrategia arreglo (1 de 3))
- Cómo se resolvió: la tarjeta vuelve a la fila para repararla (estrategia arreglo)
- Regla: Si Claude no cambia nada, mirar si ya está en main o volver a planear con lo que falta, sin repetir lo mismo.

Líneas del error:

```
Claude no cambió ningún archivo.
```

### 2026-12-09 16:07 · mdg97zpn Ajustar T-1240 a tu respuesta
<!-- incidente:mdg97zpn:2026-12-09 16:07 -->

- Repo: aizencrm (commit dfef19c127)
- Qué falló: falló el CI
- Causa: Falló el CI de GitHub (paso: Build and push image): el cambio tiene un error en el programa y no se llegó a desplegar. Se subió, falló el CI (paso: Build and push image) y se deshizo; producción vuelve a la versión anterior.
- Qué se intentó: intento 1 de 3 (subida a producción)
- Cómo se resolvió: tarjeta 'Arreglo de subida'
- Regla: Correr build y pruebas completas antes de subir y corregir el error del programa, no el síntoma.

### 2026-12-09 16:31 · 4kupgl03 Mi empresa → Negocio → Claude: campo para pegar la clave de la API de Claude (Haiku 5.5) — parte 3: Resúmenes, coach y etapas usan Claude Haiku 5.5 si hay clav…
<!-- incidente:4kupgl03:2026-12-09 16:31 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/4kupgl03-mi-empresa-negocio-claude-campo-para-peg en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FaXdJdc84FUuJQDwiK
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```

### 2026-12-09 17:10 · qcdaz4vy PRUEBA del agente de dudas 2: texto de envío en la ficha (no tocar código)
<!-- incidente:qcdaz4vy:2026-12-09 17:10 -->

- Repo: aizencrm
- Qué falló: la sesión de la nube no dio señal ni dejó su resultado
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: la nube no dio señal: se abre una sesión nueva de la nube (nunca la de un intento anterior)
- Por qué es distinto: se prueba la estrategia sesion_nueva, que no se había usado con esta causa
- Qué se intentó: intento 1 de 3 (nube_sin_resultado; la nube no dio señal: se reintenta con la estrategia sesion_nueva (1 de 3))
- Cómo se resolvió: reintento en una sesión nueva de la nube (nunca la de un intento anterior)
- Regla: Si la nube no da señal, se reintenta en una sesión nueva; nunca en la misma sesión de un intento anterior.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/qcdaz4vy-prueba-del-agente-de-dudas-2-texto-de-en en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6Fd1VuxCAipsUrPaz6n
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```

### 2026-12-09 17:31 · qcdaz4vy PRUEBA del agente de dudas 2: texto de envío en la ficha (no tocar código)
<!-- incidente:qcdaz4vy:2026-12-09 17:31 -->

- Repo: aizencrm
- Qué falló: se cortó: misma causa que el intento anterior
- Causa: nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN
- Qué cambia: no se repara otra vez: pasa al dueño con el motivo (ERROR)
- Por qué es distinto: no hay nada distinto que probar: la causa es la misma que la del intento anterior (nube_sin_resultado: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizenN); se corta …
- Qué se intentó: intento 2 de 3 (nube_sin_resultado, con la estrategia sesion_nueva; nube_sin_resultado: misma causa que el intento anterior, nada distinto que probar; no se repite el mismo plan)
- Cómo se resolvió: pasó al dueño (ERROR) sin otra reparación igual
- Regla: Si la falla repite la causa del intento anterior, no se repara igual: se espera a la dependencia o se corta con el motivo.

Líneas del error:

```
La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama tablero/qcdaz4vy-prueba-del-agente-de-dudas-2-texto-de-en-nube2 en 20 min: se cortó la espera. Mírala: https://claude.ai/code/session_01XuE6FdrcAFuQj8Pg5Jcy8E
Revisión del Coordinador: Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1.
```
