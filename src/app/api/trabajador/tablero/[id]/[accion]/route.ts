import { NextResponse } from "next/server";

import { ACCIONES_DEL_TRABAJADOR, type AccionDelTrabajador } from "@/features/tableros-inteligentes/services/reglas-trabajador";
import { accionDelTrabajador } from "@/features/tableros-inteligentes/services/trabajador";
import { revisarPreguntasYFila } from "@/features/tableros-inteligentes/services/avisos-al-dueno";
import { SIN_CACHE, contextoDelPedido, respuestaDeError, sinClave } from "../../autenticar";

export const dynamic = "force-dynamic";

/*
  POST /api/trabajador/tablero/<tarjetaId>/<accion> — lo que el trabajador avisa de una tarjeta que tomó:
  - latido    { lugar?, sesion?, tomadaEn? }      guarda la hora del último latido (ultimoLatidoEn) y corre el vencimiento del candado (hasta el tope).
              409 (el Coordinador corta esa sesión) si la tarjeta ya se soltó o no tiene candado, si pasaron 10 min sin latido (el reloj del CRM la
              suelta sola) o si `tomadaEn` no es la toma de hoy (otra sesión la tiene). Construyendo,
              lugar = "aizen1" | "nube" (en la nube el tope es de 180 min, no 90) y sesion = el link
              https://claude.ai/code/session_… (cualquier otro link se descarta); queda en resultado.construccion.
  - plan      { plan }                            PLANEANDO -> PLAN_LISTO.
  - resultado { resumen, pruebas, paso, rama, linkRama, commit, migracion, subeSolo, base, zonaProtegida?,
                construidoEn?, linkSesion?, segundosNube?, linkWorkflow?, verificadoEn? }   (construidoEn = "aizen1" | "nube")
                EN_CURSO -> SUBIENDO pendiente (paso, subeSolo y sin zona protegida), ERROR (CHATS / BOT_VENTAS que no sube sola) o POR_REVISAR.
  - subida    { commit, version, linkCommit }     SUBIENDO -> HECHO.
  - error     { motivo, categoria?, causa?, resumen?, error?, etapa?, zonaProtegida?, reversion?, agotado? }
              PLANEANDO | EN_CURSO | SUBIENDO -> ERROR. reversion = { commit, revert, ok }: el despliegue
              falló después de subir y se hizo revert. Con `categoria`, `motivo` es el resumen de máximo
              3 líneas para el dueño y queda un intento "escalar". `agotado: true` (con categoria): una falla
              repetida tras 3 intentos distintos; deja una sola alerta, solo en la página.
  - soltar    { motivo, categoria?, causa?, error?, etapa? }   PLANEANDO -> APROBADO, EN_CURSO ->
              PLAN_APROBADO, SUBIENDO -> SUBIENDO pendiente, sin ERROR ni contar el intento (Claude llegó
              a su límite de uso, o choca con otra que corre). Con `categoria` queda un intento "esperar". Si la categoría cuenta
              (nube_sin_acceso_repo, coordinador_cortado…) y completa el tope de 2 intentos reales, pasa a ERROR "llegó al tope de 2
              intentos: <causa>" (con su fila "escalar") en vez de volver a la fila.
  - repo      { repo, motivo }                    PLANEANDO (27-nov-2026): el Coordinador vio con git que los archivos de la tarjeta están solo en el otro
              repo; guarda el repo nuevo y la tarjeta SIGUE en PLANEANDO. 400 con un repo inválido; 409 pasado el tope de cambios de repo.
  - reparar   { etapa, categoria, causa, error, estrategia? }   PLANEANDO | EN_CURSO | SUBIENDO -> la fila sin
              ERROR (APROBADO / PLAN_APROBADO), reparaciones + 1. 409 con el tope de 3 reparaciones o, contando la falla de ahora,
              2 intentos reales (TOPE_DE_INTENTOS_REALES: «llegó al tope de 2 intentos»: el Coordinador tiene que escalar). Con `cuenta: false` y categoria
              choca_con_main: vuelve a construir sin sumar reparación (intento "esperar" que no cuenta); 409 con 3
              choques seguidos.
  - responder { texto, quien? }                   ERROR | PLAN_LISTO / POR_REVISAR con pregunta del agente (28-nov-2026): guarda la respuesta del dueño
              en la tarjeta y la devuelve a la fila donde se paró (APROBADO o PLAN_APROBADO, nunca POR_APROBAR), con una reparación más.
              Solo con la clave del Coordinador (la sesión del dueño, desde la pantalla, va en otra parte). 400 sin texto; 409 si no espera respuesta.
  - preguntar { pregunta, categoria }             PLANEANDO (29-nov-2026): el agente tiene una duda ANTES de planear. La tarjeta vuelve a APROBADO
              («esperando respuesta»), sin candado, sin ERROR, sin sumar intento ni reparación ni fila de intento (el contador que subió al
              tomarla baja 1); queda en el historial «Esperando respuesta: <pregunta>». categoria: plata | politica | caso_raro | clienta.
              /candidatas y /tomar no la devuelven hasta que se responda (con `responder`, que también vale desde APROBADO: la deja lista
              para planear, sin sumar reparación). 400 sin pregunta o con otra categoría; 409 si ya hizo 3 rondas (TOPE_DE_RONDAS_PREVIAS).
  - preguntar { pregunta, categoria, sigueCon }   `sigueCon` (opcional, texto corto: la opción que se sigue mientras tanto) vuelve la pregunta una «duda que
              sigue» (parte 1 de 4, 9-dic-2026): se guarda en resultado.dudasQueSiguen[] con { pregunta, sigueCon, cuando, respondida:false }.
              NO cambia el estado (sigue PLANEANDO), el candado ni `intentos`; la tarjeta NO queda «esperando respuesta»; NO cuenta para el
              tope de 3 rondas; /candidatas y /tomar no la saltan. `responder` la contesta con la tarjeta en CUALQUIER estado: si aún no se
              construyó guarda resultado.respuestaDelDueno sin mover el estado; si ya se construyó (EN_CURSO, SUBIENDO, POR_REVISAR, HECHO)
              crea además la tarjeta «Ajustar T-n a tu respuesta» en APROBADO, unida a la original; si la respuesta es solo «sí»/«ok»/«dale»/
              «de acuerdo», solo la anota. 400 si sigueCon no es un texto. Sin `sigueCon` todo sigue como arriba.
  - preguntar { pregunta, categoria, sigueCon, para }   `para` (opcional, texto) = el usuario de una persona activa del Equipo a la que va la duda;
              sin `para`, o si no da un número de una persona activa, va al dueño. La duda sale por WhatsApp en dos pasos: un saludo y, si la
              persona contesta, la pregunta (una sola conversación abierta por persona; una insistencia a las 2 h, nunca de noche). 400 si
              `para` no es un texto.
  - decision-faltante { categoria, falto, asumio} PLANEANDO | EN_CURSO (29-nov-2026): el agente anota que le faltó una decisión del dueño y qué asumió.
              Deja una fila en el historial de intentos (categoria decision_faltante, NO cuenta para el tope de 2 intentos) y la línea
              «Decisión faltante (<categoria>): faltaba X; asumió Y». No cambia el estado ni el candado. categoria: plata | politica |
              caso_raro | clienta; 400 con otra categoría o si falta `falto` o `asumio`.
  - partir    { causa, error, partes: [{ titulo, detalle }] }   EN_CURSO | PLANEANDO: crea de 2 a 4 hijas en orden
              (dependencia), la madre queda donde estaba, sin candado. Desde EN_CURSO las hijas quedan
              PLAN_APROBADO con su parte como plan; desde PLANEANDO (medir antes de planear) quedan APROBADO,
              sin plan. 409 si ya está partida o es una parte.
  - depender  { referencias: [id o título] }      APROBADO | PLANEANDO | EN_CURSO (EN_CURSO vuelve a PLAN_APROBADO): pone la flecha de dependencia hacia esas
              tarjetas (mismo tablero, sin ciclos). Si alguna no está HECHO, PLANEANDO vuelve a APROBADO sin ERROR
              ni contar el intento: queda "Esperando a «X»". -> { creadas, esperando, soltada }
  - ya-hecha  { commit, motivo?, nota?, etapa? }  PLANEANDO | EN_CURSO -> HECHO con la nota "ya estaba hecho (commit X)" (27-oct-2026;
              el Coordinador ya comprobó con git que el commit está en main). Con `repetidaDe` (id de otra tarjeta del mismo tablero, 27-nov-2026)
              la línea queda "Ya lo hizo T-X (commit …)" y la otra recibe en su historial "T-Y se cerró como ya hecha por esta".
  - parecidas {}                                  PLANEANDO, solo lee (no cambia el estado): las tarjetas del mismo tablero y repo, sin borrar,
              activas o terminadas (HECHO, FALLIDO, ERROR) en los últimos 30 días aunque estén archivadas; sin ella misma, su familia
              de tarea partida, las unidas por una flecha de dependencia ni las parejas que el dueño ya revisó (quedan en
              resultado.repetidasRevisadas). -> { tarjetas: [{ id, numero, codigo, titulo, detalle, estado, plan, commit, creadaEn }], repetidasRevisadas }
  - repetida  { tipo: "repetida" | "posible", otraId, linea, motivo?, detalleParaLaOtra? }   PLANEANDO: "repetida" -> FALLIDO
              ("Repetida de T-X"; el detalle se agrega a la otra si no lo tiene y las flechas que salían de esta pasan a la otra, sin
              duplicar ni ciclos); "posible" -> ERROR con categoría posible_repetida ("Posible repetida de T-X: <por qué>"). La otra nunca
              cambia de estado; las dos quedan con su fila en el historial. 400 si falta tipo, otraId o linea; 404 si la otra no es de
              este tablero; 409 si es de su familia o está unida por una flecha.
  - limpieza  { repo, errores: [texto] }          main trae errores viejos: crea UNA tarjeta "Limpieza: main trae errores viejos (<repo>)"
              (APROBADO, mismo tablero) o le agrega los errores a la abierta. No mueve la tarjeta que la pidió. -> { creada, agregados }
  - mejorar-diseno { pantalla?, pedidos: [{ revisor, cambios }], capturas: [ruta] }   EN_CURSO | SUBIENDO | POR_REVISAR | HECHO (9-dic-2026):
              la revisión de diseño nunca frena la tarjeta. Crea UNA tarjeta "Mejorar diseño de <pantalla>" (APROBADO, cuelga de Desarrollos;
              sin pantalla usa el título de esta) o le agrega los pedidos a la abierta. No mueve esta tarjeta; si esta ya se titula
              "Mejorar diseño de ...", no crea otra. -> { creada, agregados, tarjetaId }
  - causa-externa { tipo, titulo, detalle, referencia?, etapa?, categoria?, causa?, error? }   PLANEANDO | EN_CURSO | SUBIENDO
              (31-oct-2026): la falla no es de la tarea. Crea la tarjeta de la causa ("Vigilancia: …", "Main roto: …", "Servidor: …",
              APROBADO, mismo tablero) o reusa la abierta con el mismo título (1 abierta por causa); con tipo "choque" espera a la
              `referencia`. Pone la flecha de dependencia y suelta esta sin ERROR ni intento (PLANEANDO -> APROBADO, EN_CURSO y
              SUBIENDO -> PLAN_APROBADO): queda "Esperando a «X»". -> { creada, tarjetaId, esperando, soltada, estado }
  - recoger   { decision: reintentar | partir | dueno | ya_hecha | plan_nuevo, causa?, error?, partes?, linea?, commit?, motivo?, repo? }   ERROR: recoge una tarjeta
              vieja en ERROR (máximo 2 veces por tarjeta; el tope diario lo lleva el Coordinador). reintentar vuelve
              a la fila, partir crea las hijas, dueno deja UNA línea para el dueño y sigue en ERROR. Un "no cambió nada" nunca se
              reintenta igual (29-nov-2026): ya_hecha { commit, motivo } -> HECHO sin construir (cierra la madre si toca, suelta a las que
              esperaban); plan_nuevo { repo? } -> APROBADO para planear otra vez con el main de hoy (con repo, cambia el repo).
  revisar_de_nuevo { subeSolo, motivo?, pruebas?: [texto], commit?, base? }   POR_REVISAR de CHATS / BOT_VENTAS (que pasó la construcción y no espera por
              gasto en Meta Ads) -> SUBIENDO pendiente (subeSolo) o ERROR "construido, no sube: <motivo>". 409 en cualquier otro caso.
              Con subeSolo, `commit` y `base` (sha de la rama tras el rebase del Coordinador y de main) y las pruebas quedan en el
              resultado: subir() no vuelve a compilar la rama ya probada. 400 si commit o base no son un sha.
  (El arranque del Coordinador es otra ruta: /api/trabajador/tablero/arranque.)
  409 si la tarjeta no está en el estado de esa acción. Ver services/trabajador.ts.
  Tras un `preguntar` que salió bien (8-dic-2026), el WhatsApp al dueño con la pregunta completa sale enseguida
  (revisarPreguntasYFila); si falla, la respuesta al Coordinador no cambia y la vuelta de cada minuto lo reintenta.
*/

/** El WhatsApp de la pregunta nueva. Nunca lanza: la tarjeta ya quedó esperando y el reloj de cada minuto reintenta. */
async function avisarLaPregunta(workspaceId: string) {
  try {
    await revisarPreguntasYFila(workspaceId, new Date());
  } catch (error) {
    console.warn("[trabajador/preguntar] no salió el WhatsApp de la pregunta", error instanceof Error ? error.message : String(error));
  }
}
export async function POST(request: Request, { params }: { params: Promise<{ id: string; accion: string }> }) {
  const contexto = await contextoDelPedido(request);
  if (!contexto) return sinClave();
  const { id, accion } = await params;
  if (!(ACCIONES_DEL_TRABAJADOR as readonly string[]).includes(accion)) {
    return NextResponse.json({ ok: false, error: "Esa acción no existe." }, { status: 404, headers: SIN_CACHE });
  }
  let cuerpo: Record<string, unknown> = {};
  try {
    const leido = await request.json();
    if (leido && typeof leido === "object" && !Array.isArray(leido)) cuerpo = leido as Record<string, unknown>;
  } catch {
    // Sin cuerpo (el latido no lo necesita).
  }
  try {
    const respuesta = await accionDelTrabajador(contexto, id, accion as AccionDelTrabajador, cuerpo);
    if (accion === "preguntar") await avisarLaPregunta(contexto.workspaceId);
    return NextResponse.json(respuesta, { headers: SIN_CACHE });
  } catch (fallo) {
    return respuestaDeError(fallo);
  }
}
