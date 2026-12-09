import {
  ORIGEN_COORDINADOR,
  entradaAFeatures,
  esDeDineroMetaOClave,
  ESTADOS_QUE_ESPERAN_ARRANCAR,
  idDeTarjetaDeLaClave,
  tarjetaQuieta,
  textoDeVariasUrgentes,
  tituloDelTexto,
  type Prioridad,
  type TarjetaParaQuieta,
} from "@/features/alertas/dominio/reglas";
import {
  barrerAlertasDeTarjetas,
  leerResponsableDeSistemas,
  limpiezaUnicaDelCoordinador,
  marcarSalioPorWhatsApp,
  registrarAlerta,
  resolverAlertasPorClave,
  soloUrgentesPrendido,
} from "@/features/alertas/servicios/alertas";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

import { leerAreaFeatures, ultimoLatido, vistaDelCoordinador, type VistaDelCoordinador } from "./coordinador-en-vivo";
import {
  ESTADO_DE_BLOQUEO_VACIO,
  avanzarBloqueo,
  estaQuietoPorError,
  estadoDeBloqueoDeValor,
  textoDelAvisoDeBloqueo,
  type EstadoDeBloqueo,
  type QuienTraba,
} from "./aviso-de-bloqueo";
import { avanzarEstadoDeMeta, decidirAvisoDeMeta, guardarEstadoDeMeta, leerEstadoDeMeta } from "./meta-de-trabajo";
import { tareaAprobadaPorElDueno } from "./aprobacion-automatica";
import { estaParada, marcaDeLaParada, textoDelAvisoDeParada } from "./aviso-de-parada";
import {
  decidirAvisosDeLaFila,
  estadoTrasAvisar,
  LINEAS_DE_LA_DUDA,
  lineasDelAvisoDeLaFila,
  textoDelSaludoDeLaDuda,
  textoDelAvisoDeLaFila,
  reanudacionVigente,
  type EstadoDeRecordatorios,
  type PreguntaEsperando,
} from "./aviso-de-fila";
import { porQueElPlanNuevoEsperaTuSi, porQueLaTareaEsperaTuSi } from "./reglas-riesgo";
import { REPOS_DEL_TRABAJADOR, MUERTES_PARA_AVISAR, TOPE_DE_REPARACIONES, debeAvisarSesionesMuertas, sesionesMuertasSeguidas, textoDelAvisoDeSesionMuerta, debeCerrarse, dudaAbierta, dudasParaSaludar, dudasQueSiguen, esperaPreguntaPrevia, preguntaPreviaQueEspera, resultadoConDudaActualizada, tocaInsistir, type DudaQueSigue, TOPE_INTENTOS_DE_SUBIDA, textoDeAprobarEnPantalla, zonasQueEsperanLaPantalla, zonasQueNoArrancanSolas } from "./reglas-trabajador";
import { destinoDelAviso, destinosReales, type DestinosDelNegocio } from "./aviso-al-que-pidio";
import { SQL_FUERA_POR_LA_VIA } from "./sql-trabajador";
import { dondeTableroVivo } from "./tableros-archivados";
import { tituloCorto } from "./resumen-corto";
import { linkDeHoy, linkDeLaTarjeta, linkDelCoordinador, pendientesDelDueno, todoElNegocio } from "./tableros";

/*
  AVISOS AL DUEÑO por WhatsApp (26-oct-2026). Decisión del dueño: "solo cuando sea algo realmente súper
  importante; lo que están desarrollando lo puedo mirar en el tablero". Ni "empezó", ni "terminó", ni
  resúmenes ni avances. Solo estos 5 casos, en un mensaje de MÁXIMO 3 LÍNEAS con link:
    1. caido       el Coordinador no da señales hace más de 10 minutos (aizen1 apagado, proceso caído, sin internet).
    2. sin_trabajo nada en curso ni en fila y hay tarjetas que de verdad lo esperan a él (dinero, Meta Ads, una clave o un envío
                   nuevo a clientes en chats; 27-oct-2026: lo demás ya no le pide el sí).
    3. trabado     una tarjeta lleva más de 2 horas planeando, construyendo o subiendo sin cambiar de estado, o
                   quedó en ERROR (el Coordinador ya gastó sus 3 reparaciones): dice la causa en una línea.
    4. necesita    espera al dueño y toca Meta Ads, dinero o presupuesto, o su error pide una clave o un permiso.
                   También lo puede mandar el Coordinador por /api/trabajador/aviso con tipo "necesita".
    5. limite      Claude se agotó y todo quedó en pausa: lo manda el Coordinador (tipo "limite") con la hora de vuelta.
    6. aprobar_en_pantalla (28-oct-2026) una APROBADO / PLAN_APROBADO, o una SUBIENDO pendiente (sin candado, 31-oct),
                   que el Coordinador no toma SOLO por la vía de su aprobación (toca LIBRO_V3 o META_ADS y se aprobó por voz
                   u otra vía; SQL_FUERA_POR_LA_VIA): una alerta ALTA por tarjeta (la misma clave aunque cambie de estado), "«título» está aprobada por voz pero toca Libro V3: apruébala en pantalla para que arranque".

  Reglas: sale SOLO desde la línea Admin (id fijo; si no existe, la llamada "Admin") y SOLO al número personal del
  dueño guardado en Mi empresa → Claude, validado acá (no puede ser el de una asesora ni el de una línea del
  negocio); nadie puede pasar otro número. Un solo aviso por problema: se repite solo si sigue igual después de 3
  horas. Silencio de 9:00 p. m. a 7:00 a. m. (Bogotá), salvo "caido". Interruptor: empieza prendido.

  ALERTAS (29-oct-2026): cada aviso queda también en la página /cliente/alertas y, con el interruptor
  `alertas:solo-urgentes:<ws>` prendido (por defecto), por WhatsApp salen SOLO los urgentes, con un mensaje de 2 líneas y el
  link a la página. Esto CAMBIA lo del 26-oct (los 5 tipos por WhatsApp). Prioridades (ver prioridadDelAviso):
    caido, limite, trabado, sin_trabajo, cupos y "Se deshizo una subida"
                               → MEDIA (Tecnología, 19-nov-2026: solo la página, no llegan al WhatsApp de Alexander)
    necesita                   → URGENTE solo si es por dinero, Meta Ads, una clave o una decisión; si no, ALTA (solo la página)
  Interruptor apagado = exactamente lo anterior.

  "TERMINADA" (30-oct-2026; sin WhatsApp desde el 6-nov-2026): del 30-oct al 6-nov el dueño recibía "✅ ¡Listo! Terminó la
  tarea T-123: …" por WhatsApp como excepción a lo del 26-oct y el 29-oct. El 6-nov el dueño la quitó (le llenaba el
  WhatsApp): hoy la tarea terminada deja solo su alerta BAJA en /cliente/alertas (avisos-de-terminadas.ts, con su
  interruptor `tablero:avisos-dueno:terminadas:<ws>` y el general de acá) y lo terminado le llega en el resumen de las
  6 p. m. (resumen-diario.ts), con el link a la lista de ese día. Ningún aviso de este archivo cambia.

  AVISOS TÉCNICOS A EMANUEL (30-oct-2026, decisión del dueño: Sistemas pasa a Emanuel, prueba hasta el 29-nov): los avisos
  caido, sin_trabajo, trabado (tarjetas en ERROR o atascadas) y limite salen al WhatsApp de Emanuel (el teléfono de Sistemas,
  con su interruptor), desde la misma línea Admin y con el mismo silencio. Se mandan todos, no solo los urgentes: es su
  trabajo. Quedan en /cliente/alertas con Emanuel como destinatario. Los que piden dinero, Meta Ads o una clave
  (necesita) y aprobar_en_pantalla siguen yendo a Alexander. RESPALDO: sin teléfono de Sistemas válido (o con su interruptor
  apagado) todo sale como antes, al dueño, y queda anotado en el historial.

  CUPOS SIN USAR (31-oct-2026): el Coordinador manda el tipo "cupos" cuando lleva 10 min con tarjetas en fila y puestos
  libres. Es técnico y va SOLO a Emanuel (aunque esté prendido "solo urgentes"), con prioridad MEDIA y la clave fija
  `coord:cupos` (el texto cambia cada minuto: "hace 12 min"). Sin el WhatsApp de Sistemas válido NO va al dueño: queda solo
  en /cliente/alertas. Mismo silencio de 9 p. m. a 7 a. m., interruptor general y "uno cada 3 horas".

  APROBACIONES SIN WHATSAPP (23-nov-2026, decisión del dueño): lo que espera su sí (el "👆 «título» necesita tu decisión",
  "apruébala en pantalla para que arranque" y los "necesita" del Coordinador: plan listo, preguntas abiertas, una decisión,
  una clave o un acceso) queda SOLO en /cliente/alertas (con la misma prioridad) y en el tablero: no sale al WhatsApp del
  dueño y se anota como ya avisado para no reintentarlo cada minuto. El código no se borra: se vuelve a prender con la fila
  `tablero:avisos-dueno:aprobaciones:<ws>` = "true". Lo de Emanuel, "Coordinador caído", "Se deshizo una subida" y el
  resumen de las 6 p. m. no cambian.

  SUBIDA AGOTADA SIN WHATSAPP (24-nov-2026): una tarjeta en ERROR con categoría `subida_revertida` (se deshizo su subida
  TOPE_INTENTOS_DE_SUBIDA veces) deja su alerta «"X" no se pudo subir tras 3 intentos» con la causa y la decisión, con la clave
  de siempre (`auto:trabado:<id>:ERROR`). Es solo página: no sale ningún WhatsApp, ni al dueño ni a Emanuel, y no se toma como
  "falta una clave" aunque el log diga 401 o 403.

  FALLAS REPETIDAS AGOTADAS (25-nov-2026, parte 4 de «las 4 fallas repetidas»): la nube sin señal (`nube_sin_resultado`), Claude
  sin cambiar nada (`no_cambio_nada`) y las pruebas que fallaron (`fallan_pruebas`) se reintentan solas con 3 estrategias
  distintas y no avisan nada mientras tanto. Si la 4.ª falla llega, el Coordinador la escala UNA vez con `agotado: true`: deja la
  misma alerta única de la subida agotada («"X" sigue fallando tras 3 intentos distintos», la causa en sencillo y la decisión),
  con la clave `auto:trabado:<id>:ERROR` y solo en la página (sin WhatsApp).

  TARJETAS QUIETAS DE FEATURES (24-nov-2026, parte 4 de "Coordinador: tomar y desarrollar TODO lo que cuelga de Features"): una
  tarjeta que cuelga de Features, que nadie tomó (intentos = 0), en IDEA, POR_APROBAR, APROBADO o PLAN_APROBADO, y que lleva más
  de 24 h desde que entró a Features (el último "mover" a Features o a una sub-área; si no, su creación), deja una alerta MEDIA
  `auto:quieta:<id>:<estado>` con el motivo en una línea (regla pura tarjetaQuieta, en alertas/dominio/reglas.ts). Es solo
  página: no sale ningún WhatsApp. Se cierra sola en el barrido cuando cambia de estado o la toman. Sin id de Features, nada.

  META DE TAREAS TRABAJANDO (27-nov-2026, parte 3 de «Coordinador: mínimo 10 tareas trabajando a la vez»): en cada vuelta se
  arma la vista del Coordinador, se avanza el estado de la meta (meta-de-trabajo.ts) y se guarda, aunque los avisos estén
  apagados (el panel lo necesita). Si lleva 15 minutos o más por debajo, deja la alerta ALTA `meta:trabajando` para el dueño
  (no para Emanuel) y, con "solo urgentes" apagado, le manda el motivo en una línea por WhatsApp. El mismo motivo se repite
  como mucho una vez por hora; uno nuevo sale enseguida; nunca de 9 p. m. a 7 a. m. (decidirAvisoDeMeta). Al volver a la
  meta, la alerta pasa a Resuelta. Va en su propio try/catch: si falla, los demás avisos siguen.

  AVISO DE PARADA (27-nov-2026, parte 2 de «aviso de WhatsApp con formato fijo cuando una tarjeta se para»): EXCEPCIÓN a casi
  todo lo anterior. Una tarjeta que se para esperando al dueño (estaParada: ERROR, PLAN_LISTO o POR_REVISAR con pregunta) le manda
  SIEMPRE un WhatsApp de 3 líneas (👩‍💻 *COORDINADOR*, «T-123: la pregunta» y el link), UNO por parada (la marca
  `estado|pregunta` queda en `paradas` del mismo JSON de estado y solo se guarda si el envío salió; una parada nueva avisa de
  nuevo). Por eso se salta el silencio de 9 p. m. a 7 a. m., el tope de 1 aviso cada 3 horas, «solo urgentes», «aprobaciones sin
  WhatsApp» y el desvío a Emanuel: siempre va al dueño, por la línea Admin. SÍ respeta el interruptor general de avisos. Va en su
  propio try/catch (revisarParadas): si falla, los demás avisos siguen. Los demás avisos no cambian en nada.

  VIGILANTE DE LA FILA (9-dic-2026, parte 3 de 4): el aviso de «1 hora en la fila» se quitó; lo reemplaza vigilante-de-la-fila.ts
  (con tomables, puesto libre y sin límite de uso: a los 15 min suelta candados y deja la señal «recupérate»; a los 30 min avisa
  con el motivo exacto, máx. 1 cada 2 h, sin noche). Lo demás de este párrafo sigue igual, menos las «quietas».

  PREGUNTAS ANTES DE PLANEAR Y FILA QUIETA (8-dic-2026, aprobado por el dueño; reglas en aviso-de-fila.ts): cuando el Coordinador
  pregunta antes de planear (acción `preguntar`), al dueño le llega enseguida un WhatsApp con el código T-n, el título, la pregunta
  COMPLETA, la categoría y cómo responder (por voz con Claude o en el link de la tarjeta). Mientras no responda, un recordatorio
  cada 2 horas. Una tarjeta APROBADO / PLAN_APROBADO que lleva más de 1 hora en la fila sin que se tome avisa con el motivo exacto
  (espera a otra tarjeta, la pantalla, sin puesto, límite de uso, choque, Coordinador apagado…), como mucho una vez cada 2 horas
  por tarjeta. Todo lo que toca en una vuelta va en UN mensaje. Siempre al dueño por la línea Admin, como el aviso de parada (sin
  «solo urgentes», «aprobaciones sin WhatsApp» ni Emanuel); la pregunta nueva sale también de noche, los recordatorios y las
  quietas no (silencio de 9 p. m. a 7 a. m.). Respeta el interruptor general. Lo avisado por tarjeta queda en
  `tablero:avisos-dueno:fila:<ws>` y solo se anota si el mensaje salió. Las preguntas previas ya no van por el aviso de parada.

  Todo se guarda en AppSetting (sin tablas nuevas). El reloj del servidor (api/cron/follows) llama a
  revisarAvisosAlDueno cada minuto. Antes de este archivo el aviso del Coordinador devolvía 412 porque nadie
  guardaba el número en ninguna pantalla.
*/

export const LINEA_ADMIN_ID = "cmt06kiob00lw2hk2mgllstsb";

export const claveTelefonoDelDueno = (workspaceId: string) => `tablero:avisos-dueno:telefono:${workspaceId}`;
export const claveInterruptorDeAvisos = (workspaceId: string) => `tablero:avisos-dueno:activo:${workspaceId}`;
export const claveEstadoDeAvisos = (workspaceId: string) => `tablero:avisos-dueno:estado:${workspaceId}`;
/** El WhatsApp de Emanuel (responsable de Sistemas) y su interruptor: mismo mecanismo que el del dueño, otra clave. */
export const claveTelefonoDeSistemas = (workspaceId: string) => `tablero:avisos-sistemas:telefono:${workspaceId}`;
export const claveInterruptorDeSistemas = (workspaceId: string) => `tablero:avisos-sistemas:activo:${workspaceId}`;
/** Interruptor de los avisos de aprobación por WhatsApp (23-nov-2026): solo "true" los prende; sin fila, apagados. */
/** Lo avisado por tarjeta de las preguntas previas y la fila quieta (8-dic-2026, aviso-de-fila.ts). */
export const claveAvisosDeLaFila = (workspaceId: string) => `tablero:avisos-dueno:fila:${workspaceId}`;
export const PREFIJO_AVISOS_DE_APROBACION = "tablero:avisos-dueno:aprobaciones:";
export const claveAvisosDeAprobacion = (workspaceId: string) => `${PREFIJO_AVISOS_DE_APROBACION}${workspaceId}`;
/** El ajuste que usaba el aviso del Coordinador antes de que existiera la caja de Mi empresa. */
const claveTelefonoViejo = (workspaceId: string) => `trabajador:aviso-telefono:${workspaceId}`;

export const TIPOS_DE_AVISO = ["caido", "sin_trabajo", "trabado", "necesita", "limite", "aprobar_en_pantalla", "cupos", "quieta", "arranque"] as const;
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number];

/** Los avisos técnicos: los atiende Emanuel. Los que piden dinero, Meta Ads o una clave no están acá. */
const TIPOS_TECNICOS: readonly TipoDeAviso[] = ["caido", "sin_trabajo", "trabado", "limite", "cupos"];
export const esAvisoTecnico = (tipo: TipoDeAviso): boolean => TIPOS_TECNICOS.includes(tipo);

/** Lo que puede mandar el Coordinador (los otros los calcula el servidor). "arranque" (10-dic-2026): la prueba de arranque falló dos veces. */
export const TIPOS_DEL_COORDINADOR: readonly TipoDeAviso[] = ["limite", "necesita", "cupos", "arranque"];

const MS_MINUTO = 60_000;
const MS_HORA = 3_600_000;
const MINUTOS_PARA_DAR_POR_CAIDO = 10;
const HORAS_PARA_DAR_POR_TRABADA = 2;
const HORAS_PARA_REPETIR = 3;
const MAXIMO_LINEAS = 3;
const MAXIMO_HISTORIAL = 20;
const BOGOTA_MS = 5 * MS_HORA;
const MAXIMO_TITULOS = 3;

/** ¿Es hora de silencio (9:00 p. m. a 6:59 a. m. de Bogotá, UTC-5 todo el año)? */
export function enSilencioDeAvisos(ahora: Date = new Date()): boolean {
  const hora = new Date(ahora.getTime() - BOGOTA_MS).getUTCHours();
  return hora >= 21 || hora < 7;
}

/* ───────────────────────────────────────────────────────────────────── el número ── */

/** Solo dígitos con indicativo: 10 dígitos que empiezan por 3 son de Colombia y se les pone el 57. Null si no sirve. */
export function normalizarTelefono(valor: unknown): string | null {
  let digitos = String(valor ?? "").replace(/\D/g, "");
  if (digitos.length === 10 && digitos.startsWith("3")) digitos = `57${digitos}`;
  return digitos.length >= 11 && digitos.length <= 15 ? digitos : null;
}

const igualNumero = (a: string | null | undefined, b: string | null | undefined) => {
  const x = String(a ?? "").replace(/\D/g, "");
  const y = String(b ?? "").replace(/\D/g, "");
  return Boolean(x && y) && (x === y || (x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10)));
};

/** Los números que NO pueden ser el del dueño: las líneas de WhatsApp del negocio y las asesoras del equipo. */
async function numerosProhibidos(workspaceId: string): Promise<{ numero: string; de: string }[]> {
  const [lineas, miembros, avisos] = await Promise.all([
    prisma.whatsAppChannel.findMany({ where: { workspaceId }, select: { name: true, phoneNumber: true } }),
    prisma.workspaceMember.findMany({
      where: { workspaceId, isActive: true, role: { notIn: ["OWNER", "ADMIN"] } },
      select: { user: { select: { name: true, phone: true } } },
    }),
    prisma.appSetting.findUnique({ where: { key: `agente-v3:avisos:${workspaceId}` }, select: { value: true } }),
  ]);
  const prohibidos: { numero: string; de: string }[] = [];
  for (const linea of lineas) if (linea.phoneNumber) prohibidos.push({ numero: linea.phoneNumber, de: `la línea "${linea.name}"` });
  for (const miembro of miembros) if (miembro.user?.phone) prohibidos.push({ numero: miembro.user.phone, de: `${miembro.user.name ?? "una asesora"} del equipo` });
  try {
    const destinos = (JSON.parse(avisos?.value ?? "{}") as { destinos?: { numero?: string; soloDe?: string | null }[] }).destinos ?? [];
    // Las que tienen `soloDe` son asesoras (solo ven lo suyo); la del administrador no.
    for (const destino of destinos) if (destino.numero && destino.soloDe) prohibidos.push({ numero: destino.numero, de: "una asesora del equipo" });
  } catch {
    // Ajuste ilegible: no se usa.
  }
  return prohibidos;
}

/** Valida el número del dueño en el servidor. Devuelve el número limpio o el motivo del rechazo. */
export async function validarTelefonoDelDueno(workspaceId: string, valor: unknown): Promise<{ ok: true; numero: string } | { ok: false; error: string }> {
  const numero = normalizarTelefono(valor);
  if (!numero) return { ok: false, error: "El número no sirve: escríbalo solo con dígitos y con indicativo (por ejemplo 573001234567)." };
  const choque = (await numerosProhibidos(workspaceId)).find((otro) => igualNumero(otro.numero, numero));
  if (choque) return { ok: false, error: `Ese número es de ${choque.de}: tiene que ser su número personal.` };
  return { ok: true, numero };
}

/** El número de Emanuel: solo se rechaza el de una línea de WhatsApp del negocio (él es del equipo, su número puede estar ahí). */
export async function validarTelefonoDeSistemas(workspaceId: string, valor: unknown): Promise<{ ok: true; numero: string } | { ok: false; error: string }> {
  const numero = normalizarTelefono(valor);
  if (!numero) return { ok: false, error: "El número no sirve: escríbalo solo con dígitos y con indicativo (por ejemplo 573001234567)." };
  const lineas = await prisma.whatsAppChannel.findMany({ where: { workspaceId }, select: { name: true, phoneNumber: true } });
  const choque = lineas.find((linea) => linea.phoneNumber && igualNumero(linea.phoneNumber, numero));
  return choque ? { ok: false, error: `Ese número es de la línea "${choque.name}": tiene que ser el WhatsApp personal de Emanuel.` } : { ok: true, numero };
}

/* ───────────────────────────────────────────────────────────────────── los ajustes ── */

export async function avisosPrendidos(workspaceId: string): Promise<boolean> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveInterruptorDeAvisos(workspaceId) }, select: { value: true } });
  return fila?.value !== "false";
}

/**
 * ¿Salen por WhatsApp los avisos que esperan el sí del dueño? Solo si la fila vale exactamente "true". Sin fila o si
 * falla la lectura: apagados (quedan solo en la página de alertas y en el tablero). Nunca lanza.
 */
export async function avisosDeAprobacionPrendidos(workspaceId: string): Promise<boolean> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveAvisosDeAprobacion(workspaceId) }, select: { value: true } });
    return fila?.value === "true";
  } catch (error) {
    console.warn("[avisos-al-dueno] no se pudo leer el interruptor de aprobaciones", error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** Los avisos del reloj que esperan el sí del dueño (los que apaga el interruptor de aprobaciones). */
const esAvisoDeAprobacion = (tipo: TipoDeAviso): boolean => tipo === "necesita" || tipo === "aprobar_en_pantalla";

/** El número guardado (el de la caja de Mi empresa o, si no hay, el ajuste viejo), sin validar. */
export async function telefonoGuardado(workspaceId: string): Promise<string | null> {
  for (const key of [claveTelefonoDelDueno(workspaceId), claveTelefonoViejo(workspaceId)]) {
    const fila = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    const numero = normalizarTelefono(fila?.value);
    if (numero) return numero;
  }
  return null;
}

async function guardarAjuste(key: string, value: string) {
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function guardarConfigDeAvisos(workspaceId: string, cambios: { telefono?: string; activo?: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (cambios.telefono !== undefined) {
    if (!String(cambios.telefono).trim()) {
      await guardarAjuste(claveTelefonoDelDueno(workspaceId), "");
    } else {
      const validado = await validarTelefonoDelDueno(workspaceId, cambios.telefono);
      if (!validado.ok) return validado;
      await guardarAjuste(claveTelefonoDelDueno(workspaceId), validado.numero);
    }
  }
  if (cambios.activo !== undefined) await guardarAjuste(claveInterruptorDeAvisos(workspaceId), cambios.activo ? "true" : "false");
  return { ok: true };
}

export async function sistemasPrendido(workspaceId: string): Promise<boolean> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveInterruptorDeSistemas(workspaceId) }, select: { value: true } });
  return fila?.value !== "false";
}

/** El número guardado de Emanuel, ya limpio (null si no hay o no sirve). */
export async function telefonoDeSistemasGuardado(workspaceId: string): Promise<string | null> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveTelefonoDeSistemas(workspaceId) }, select: { value: true } });
  return normalizarTelefono(fila?.value);
}

export async function guardarConfigDeSistemas(workspaceId: string, cambios: { telefono?: string; activo?: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (cambios.telefono !== undefined) {
    if (!String(cambios.telefono).trim()) {
      await guardarAjuste(claveTelefonoDeSistemas(workspaceId), "");
    } else {
      const validado = await validarTelefonoDeSistemas(workspaceId, cambios.telefono);
      if (!validado.ok) return validado;
      await guardarAjuste(claveTelefonoDeSistemas(workspaceId), validado.numero);
    }
  }
  if (cambios.activo !== undefined) await guardarAjuste(claveInterruptorDeSistemas(workspaceId), cambios.activo ? "true" : "false");
  return { ok: true };
}

/**
 * A quién van hoy los avisos técnicos: el número de Emanuel (validado otra vez acá) y su userId si ya hay responsable de
 * Sistemas en alertas. null = sin teléfono válido o interruptor apagado: los avisos salen como antes, al dueño (respaldo).
 */
export async function destinoDeSistemas(workspaceId: string): Promise<{ numero: string; responsableId: string | null } | null> {
  try {
    if (!(await sistemasPrendido(workspaceId))) return null;
    const guardado = await telefonoDeSistemasGuardado(workspaceId);
    if (!guardado) return null;
    const validado = await validarTelefonoDeSistemas(workspaceId, guardado);
    if (!validado.ok) return null;
    return { numero: validado.numero, responsableId: await leerResponsableDeSistemas(workspaceId) };
  } catch (error) {
    console.warn("[avisos-al-dueno] no se pudo leer el destino de Sistemas", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/* ───────────────────────────────────────────────────────────────────── lo ya avisado ── */

export type AvisoAnotado = { cuando: string; tipo: string; texto: string; salio: boolean; motivo: string | null };
/** `paradas`: tarjetaId → marca de la parada ya avisada (aviso-de-parada.ts). */
/** `bloqueo`: desde cuándo está quieto por tarjetas en ERROR y de cuál ya se avisó (aviso-de-bloqueo.ts). */
type EstadoDeAvisos = { avisados: Record<string, string>; historial: AvisoAnotado[]; paradas: Record<string, string>; bloqueo: EstadoDeBloqueo };

export async function leerEstadoDeAvisos(workspaceId: string): Promise<EstadoDeAvisos> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveEstadoDeAvisos(workspaceId) }, select: { value: true } });
  try {
    const leido = JSON.parse(fila?.value ?? "{}") as Partial<EstadoDeAvisos>;
    return {
      avisados: leido.avisados && typeof leido.avisados === "object" ? leido.avisados : {},
      historial: Array.isArray(leido.historial) ? leido.historial.slice(0, MAXIMO_HISTORIAL) : [],
      paradas: leido.paradas && typeof leido.paradas === "object" && !Array.isArray(leido.paradas) ? leido.paradas : {},
      bloqueo: estadoDeBloqueoDeValor(leido.bloqueo),
    };
  } catch {
    return { avisados: {}, historial: [], paradas: {}, bloqueo: { ...ESTADO_DE_BLOQUEO_VACIO } };
  }
}

export async function guardarEstadoDeAvisos(workspaceId: string, estado: EstadoDeAvisos) {
  await guardarAjuste(claveEstadoDeAvisos(workspaceId), JSON.stringify({ ...estado, historial: estado.historial.slice(0, MAXIMO_HISTORIAL) }));
}

/** ¿Ya se avisó de este problema hace menos de 3 horas? */
export function yaSeAvisoDe(estado: Pick<EstadoDeAvisos, "avisados">, clave: string, ahora: Date): boolean {
  const antes = Date.parse(estado.avisados[clave] ?? "");
  return Number.isFinite(antes) && ahora.getTime() - antes < HORAS_PARA_REPETIR * MS_HORA;
}

/** Anota en el historial; un mismo fallo seguido se anota una vez cada 3 horas, para no llenar la caja. */
export function anotarEnHistorial(estado: EstadoDeAvisos, nuevo: AvisoAnotado) {
  const ultimo = estado.historial[0];
  const repetido = !nuevo.salio && ultimo && !ultimo.salio && ultimo.motivo === nuevo.motivo && Date.parse(nuevo.cuando) - Date.parse(ultimo.cuando) < HORAS_PARA_REPETIR * MS_HORA;
  if (!repetido) estado.historial.unshift(nuevo);
}

/* ───────────────────────────────────────────────────────────────────── el envío ── */

export async function lineaAdmin(workspaceId: string) {
  const porId = await prisma.whatsAppChannel.findFirst({
    where: { id: LINEA_ADMIN_ID, workspaceId, isActive: true, evolutionInstanceName: { not: null } },
    select: { name: true, evolutionInstanceName: true },
  });
  if (porId?.evolutionInstanceName) return { name: porId.name, instancia: porId.evolutionInstanceName };
  const porNombre = await prisma.whatsAppChannel.findFirst({
    where: { workspaceId, isActive: true, evolutionInstanceName: { not: null }, name: { equals: "Admin", mode: "insensitive" } },
    select: { name: true, evolutionInstanceName: true },
  });
  return porNombre?.evolutionInstanceName ? { name: porNombre.name, instancia: porNombre.evolutionInstanceName } : null;
}

/** El texto recortado a las primeras 3 líneas con contenido (el resumen diario pide 6). */
export function aTresLineas(texto: string, maximo: number = MAXIMO_LINEAS): string {
  return texto
    .split("\n")
    .map((linea) => linea.trimEnd())
    .filter((linea) => linea.trim())
    .slice(0, maximo)
    .join("\n");
}

export type ResultadoDelEnvio = { salio: boolean; motivo: string | null; linea?: string; numero?: string };

/**
 * Manda el texto al dueño desde la línea Admin. El destino SOLO sale de lo guardado (validado otra vez acá).
 * Nunca lanza: devuelve por qué no salió. No mira el silencio ni el interruptor (eso es de quien llama).
 */
export async function enviarAlDueno(workspaceId: string, texto: string, maximoLineas: number = MAXIMO_LINEAS): Promise<ResultadoDelEnvio> {
  const guardado = await telefonoGuardado(workspaceId);
  if (!guardado) return { salio: false, motivo: "falta su número en Mi empresa → Claude" };
  const validado = await validarTelefonoDelDueno(workspaceId, guardado);
  if (!validado.ok) return { salio: false, motivo: validado.error };
  return enviarDesdeAdmin(workspaceId, validado.numero, texto, maximoLineas);
}

/** Manda desde la línea Admin a un número ya validado. Nunca lanza. */
export async function enviarDesdeAdmin(workspaceId: string, numero: string, texto: string, maximoLineas: number = MAXIMO_LINEAS): Promise<ResultadoDelEnvio> {
  const linea = await lineaAdmin(workspaceId);
  if (!linea) return { salio: false, motivo: 'no hay línea Admin conectada (ni la fija ni una llamada "Admin")' };
  try {
    await sendEvolutionTextMessageWithReconnect({ instanceName: linea.instancia, phoneNumber: numero, text: aTresLineas(texto, maximoLineas) });
    return { salio: true, motivo: null, linea: linea.name, numero: `…${numero.slice(-4)}` };
  } catch (error) {
    console.warn("[avisos-al-dueno] no salió el WhatsApp", { numero: `…${numero.slice(-4)}`, error: error instanceof Error ? error.message : String(error) });
    return { salio: false, motivo: "la línea Admin no pudo enviar el mensaje (¿está desconectada?)" };
  }
}

/* ───────────────────────────────────────────────────────────────────── las reglas (puras) ── */

export type TarjetaActiva = { id: string; titulo: string; estado: string; desde: Date };
export type TarjetaEsperando = {
  id: string;
  /** El número de la tarjeta (T-123) para el aviso de parada. */
  numero?: number | null;
  /** Lo que dejó el Coordinador (para saber si la parada tiene pregunta). */
  resultado?: unknown;
  titulo: string;
  detalle: string;
  estado: string;
  plan: string | null;
  zonaProtegida: string[];
  error: string | null;
  /** Lo que dejó el Coordinador en resultado.esperaPor (solo POR_REVISAR). */
  esperaPor?: string | null;
  /**
   * Un solo sí (30-oct-2026): el dueño aprobó la tarea en pantalla o por voz (solo se lee para PLAN_LISTO). Con él, un plan
   * que solo tocaba dinero de Gestión ya no espera y no se avisa. Sin el campo, se avisa como antes.
   */
  tareaAprobadaPorElDueno?: boolean;
  /** La categoría del error que mandó el Coordinador en /error (resultado.error.categoria), si la hay. */
  categoriaDelError?: string | null;
  /** El motivo que mandó el Coordinador en /error (resultado.error.motivo; si no, su causa), si lo hay. */
  motivoDelError?: string | null;
  /** El Coordinador escaló una falla repetida tras 3 intentos distintos (resultado.error.agotado). */
  errorAgotado?: boolean;
};
export type SituacionDeSistemas = {
  /** Cuándo el CRM recibió el último latido del Coordinador (null = nunca ha dado señales). */
  latidoEn: string | null;
  /** Planeando, construyendo o subiendo (solo las del Coordinador, con repo), con el momento de su último cambio de estado. */
  enCurso: TarjetaActiva[];
  /** Aprobadas esperando turno. */
  enFila: number;
  /** Las que esperan una decisión del dueño. */
  esperando: TarjetaEsperando[];
  /** Aprobadas (y SUBIENDO pendientes, 31-oct) que el Coordinador no toma solo por la vía de su aprobación (28-oct-2026). */
  fueraPorLaVia?: TarjetaFueraPorLaVia[];
  /** Las de Features que esperan arrancar (24-nov-2026): sin id de Features, vacía. */
  quietasDeFeatures?: TarjetaDeFeatures[];
};

/** Una tarjeta de Features que espera arrancar, con lo que hace falta para el motivo (lo demás lo calcula calcularAvisos). */
export type TarjetaDeFeatures = Omit<TarjetaParaQuieta, "esperaTuSi" | "viaQueNoArranca"> & { titulo: string; detalle: string; zonaProtegida: string[] };

/** Una APROBADO / PLAN_APROBADO o SUBIENDO pendiente (sin candado) con zona que pide la pantalla y aprobada por voz u otra vía (SQL_FUERA_POR_LA_VIA). */
export type TarjetaFueraPorLaVia = { id: string; titulo: string; estado: string; zonaProtegida: string[]; via: string };

export type AvisoCalculado = {
  clave: string;
  tipo: TipoDeAviso;
  lineas: string[];
  link: string;
  prioridad: Prioridad;
  titulo: string;
  /** Solo la página de Alertas: no sale por WhatsApp, ni al dueño ni a Emanuel (24-nov-2026: subida agotada). */
  soloPagina?: true;
};

/**
 * Una duda de negocio para el dueño (30-oct-2026): el plan tiene preguntas abiertas o el agente pidió una decisión
 * ("NECESITO: decisión …"). Va URGENTE para que llegue por WhatsApp aunque esté prendido "solo urgentes".
 */
const ES_UNA_DUDA_DE_NEGOCIO = /preguntas abiertas|el agente necesita (una |algo del due[nñ]o: )?decisi[oó]n/i;

/** "Se deshizo una subida…" (lo manda el Coordinador como "necesita"): es un fallo al subir, de Tecnología. */
const ES_UNA_SUBIDA_DESHECHA = /^\s*Se deshizo una subida/i;

/**
 * La prioridad de cada tipo de aviso (regla del dueño, 29-oct-2026; Tecnología = MEDIA desde el 19-nov-2026). `motivo`
 * solo importa en "necesita". Los técnicos (caído, límite, trabada, sin trabajo, cupos y "Se deshizo una subida") quedan
 * en MEDIA: solo la página, no llegan al WhatsApp de Alexander (a Emanuel le siguen llegando).
 */
export function prioridadDelAviso(tipo: TipoDeAviso, motivo?: string | null): Prioridad {
  if (esAvisoTecnico(tipo) || tipo === "quieta") return "MEDIA";
  // 10-dic-2026: la prueba de arranque falló dos veces y la tarjeta quedó parada: va al WhatsApp del dueño aunque esté "solo urgentes".
  if (tipo === "arranque") return "URGENTE";
  if (tipo === "necesita") {
    if (ES_UNA_SUBIDA_DESHECHA.test(motivo ?? "")) return "MEDIA";
    return esDeDineroMetaOClave(motivo ?? "") || ES_UNA_DUDA_DE_NEGOCIO.test(motivo ?? "") ? "URGENTE" : "ALTA";
  }
  return "ALTA";
}

const QUE_NECESITA: Record<string, string> = {
  POR_APROBAR: "aprobar la tarea",
  PLAN_LISTO: "aprobar el plan",
  POR_REVISAR: "revisar el resultado",
  ERROR: "ver el error",
  FALLIDO: "ver el error",
};
const ESTADO_EN_CURSO: Record<string, string> = { PLANEANDO: "planeando", EN_CURSO: "construyendo", SUBIENDO: "subiendo" };

const unaLinea = (valor: string, maximo: number) => {
  const limpio = valor.replace(/\s+/g, " ").trim();
  return limpio.length > maximo ? `${limpio.slice(0, maximo - 1).trimEnd()}…` : limpio;
};
const entreComillas = (titulo: string) => `"${tituloCorto(titulo)}"`;

const PIDE_CLAVE_O_ACCESO = /\b(clave|claves|token|tokens|credencial\w*|contrase\w+|api ?key|secret\w*|acceso|permiso\w*|autoriza\w*|401|403)\b/i;

/** ¿Por qué esta tarjeta necesita al dueño de verdad (dinero, Meta Ads, una clave)? Null si no. */
export function porQueNecesitaAlDueno(tarjeta: TarjetaEsperando): string | null {
  // Una subida agotada no es "falta una clave" aunque el log diga 401 o 403: tiene su propio aviso (avisoDeSubidaAgotada).
  if (esSubidaAgotada(tarjeta)) return null;
  if (tarjeta.estado === "ERROR" || tarjeta.estado === "FALLIDO") {
    return tarjeta.error && PIDE_CLAVE_O_ACCESO.test(tarjeta.error) ? "falta una clave, un acceso o un permiso" : null;
  }
  if (tarjeta.zonaProtegida.includes("META_ADS")) return "toca Meta Ads";
  // Regla del dueño (27-oct-2026): un resultado POR_REVISAR solo lo espera a él por gasto en Meta Ads o por un envío nuevo a
  // clientes en chats. Si solo faltaba la prueba extra, el Coordinador la hace él mismo y no se le avisa.
  if (tarjeta.estado === "POR_REVISAR") return tarjeta.esperaPor && !/^falta la prueba de que/i.test(tarjeta.esperaPor) ? tarjeta.esperaPor : null;
  // Un solo sí (30-oct-2026): si el dueño ya aprobó la tarea, el plan de Gestión no espera y no se avisa.
  if (tarjeta.estado === "PLAN_LISTO" && tarjeta.plan) {
    return porQueElPlanNuevoEsperaTuSi(tarjeta.plan, { tareaAprobadaPorElDueno: tarjeta.tareaAprobadaPorElDueno });
  }
  if (tarjeta.estado === "POR_APROBAR") {
    return porQueLaTareaEsperaTuSi({
      titulo: tarjeta.titulo,
      detalle: tarjeta.detalle,
      zonaProtegida: tarjeta.zonaProtegida,
      zonasQueEsperan: zonasQueNoArrancanSolas(tarjeta.zonaProtegida),
    });
  }
  return null;
}

/** Las fallas repetidas que, si vienen agotadas (`agotado: true` en /error), dejan la misma alerta única (25-nov-2026, parte 4). */
export const FALLAS_REPETIDAS_AGOTABLES = ["nube_sin_resultado", "no_cambio_nada", "fallan_pruebas"] as const;

/**
 * ¿Es una tarjeta en ERROR porque se agotó su tope? La subida revertida (categoría `subida_revertida`, siempre) o, desde el
 * 25-nov-2026, una falla repetida (nube sin señal, no cambió nada, pruebas) que el Coordinador mandó con `agotado: true`.
 */
export function esSubidaAgotada(tarjeta: Pick<TarjetaEsperando, "estado" | "categoriaDelError" | "errorAgotado">): boolean {
  if (tarjeta.estado !== "ERROR") return false;
  if (tarjeta.categoriaDelError === "subida_revertida") return true;
  return tarjeta.errorAgotado === true && (FALLAS_REPETIDAS_AGOTABLES as readonly string[]).includes(tarjeta.categoriaDelError ?? "");
}

/** La línea "Causa: …" del resumen de 3 líneas del Coordinador (sin el "Causa:"); null si no la trae. */
function lineaDeLaCausa(texto: string | null | undefined): string | null {
  const linea = String(texto ?? "")
    .split(/\r?\n/)
    .find((l) => /^\s*Causa:/i.test(l));
  return linea ? linea.replace(/^\s*Causa:\s*/i, "").trim() || null : null;
}

/**
 * Subida agotada (24-nov-2026): tras TOPE_INTENTOS_DE_SUBIDA subidas revertidas la tarjeta queda en ERROR. Alerta en la página con
 * la causa y la decisión que se necesita; la misma clave de "quedó en error" (se cierra sola cuando sale de ERROR). Solo página.
 * 25-nov-2026 (parte 4): también la falla repetida agotada; su título dice "sigue fallando tras 3 intentos distintos" y la causa
 * es la línea "Causa:" (en sencillo) del resumen del Coordinador.
 */
export function avisoDeSubidaAgotada(
  tarjeta: Pick<TarjetaEsperando, "id" | "titulo" | "estado" | "error" | "motivoDelError"> & Partial<Pick<TarjetaEsperando, "categoriaDelError">>,
): AvisoCalculado {
  const esSubida = !tarjeta.categoriaDelError || tarjeta.categoriaDelError === "subida_revertida";
  const titulo = esSubida
    ? `${entreComillas(tarjeta.titulo)} no se pudo subir tras ${TOPE_INTENTOS_DE_SUBIDA} intentos`
    : `${entreComillas(tarjeta.titulo)} sigue fallando tras ${TOPE_DE_REPARACIONES} intentos distintos`;
  const causa = (esSubida ? null : lineaDeLaCausa(tarjeta.motivoDelError ?? tarjeta.error)) ?? tarjeta.motivoDelError ?? tarjeta.error ?? "sin causa escrita";
  return {
    clave: `auto:trabado:${tarjeta.id}:${tarjeta.estado}`,
    tipo: "trabado",
    lineas: [`⚠️ ${titulo}.`, `Causa: ${unaLinea(causa, 120)}`, "Decide: arreglarla a mano, cambiar la tarea o dejarla en Fallido."],
    link: linkDeLaTarjeta(tarjeta.id),
    prioridad: prioridadDelAviso("trabado"),
    titulo,
    soloPagina: true,
  };
}

const lista = (tarjetas: { titulo: string; estado: string }[]) => {
  const dichas = tarjetas.slice(0, MAXIMO_TITULOS).map((t) => `${entreComillas(t.titulo)} (${QUE_NECESITA[t.estado] ?? "decidir"})`);
  const resto = tarjetas.length - dichas.length;
  return resto > 0 ? `${dichas.join(", ")} y ${resto} más` : dichas.join(", ");
};

/**
 * El aviso "necesita tu decisión" de una tarjeta (`auto:necesita:<id>:<estado>`). Lo usa calcularAvisos y, para abrir la alerta
 * en la misma vuelta, la preparación de Features (preparar-features.ts): así la clave y el texto son siempre los mismos.
 */
export function avisoDeQueNecesita(tarjeta: Pick<TarjetaEsperando, "id" | "titulo" | "estado">, motivo: string): AvisoCalculado {
  return {
    clave: `auto:necesita:${tarjeta.id}:${tarjeta.estado}`,
    tipo: "necesita",
    lineas: [`👆 ${entreComillas(tarjeta.titulo)} necesita tu decisión (${QUE_NECESITA[tarjeta.estado] ?? "decidir"}).`, `Motivo: ${unaLinea(motivo, 120)}`],
    link: linkDeLaTarjeta(tarjeta.id),
    prioridad: prioridadDelAviso("necesita", motivo),
    titulo: `${entreComillas(tarjeta.titulo)} necesita tu decisión`,
  };
}

/**
 * Los avisos que hoy corresponden (sin mirar lo ya avisado, el silencio ni el interruptor). Una tarjeta FALLIDO ya está
 * cerrada (31-oct-2026): no avisa, para que el reloj no le vuelva a abrir la alerta cada 3 horas.
 */
export function calcularAvisos(situacionCompleta: SituacionDeSistemas, ahora: Date): AvisoCalculado[] {
  const situacion = { ...situacionCompleta, esperando: situacionCompleta.esperando.filter((tarjeta) => tarjeta.estado !== "FALLIDO") };
  const avisos: AvisoCalculado[] = [];

  // 1. Coordinador caído: sin señales hace más de 10 minutos. Si nunca dio señales, no hay Coordinador que vigilar.
  const ultimo = Date.parse(situacion.latidoEn ?? "");
  const minutosSinSenales = Number.isFinite(ultimo) ? Math.floor((ahora.getTime() - ultimo) / MS_MINUTO) : null;
  const caido = minutosSinSenales !== null && minutosSinSenales > MINUTOS_PARA_DAR_POR_CAIDO;
  if (caido) {
    avisos.push({
      clave: "auto:caido",
      tipo: "caido",
      lineas: [`🔴 Sistemas está detenido: el Coordinador no da señales hace ${minutosSinSenales} min.`, "Puede ser aizen1 apagado, el proceso caído o sin internet."],
      link: linkDelCoordinador(),
      prioridad: prioridadDelAviso("caido"),
      titulo: `Sistemas detenido: el Coordinador no da señales hace ${minutosSinSenales} min`,
    });
  }

  // 3. Trabada: más de 2 horas en el mismo estado, o en ERROR (después de las reparaciones).
  const trabadas = new Set<string>();
  for (const tarjeta of situacion.enCurso) {
    const horas = (ahora.getTime() - tarjeta.desde.getTime()) / MS_HORA;
    if (horas < HORAS_PARA_DAR_POR_TRABADA || caido) continue;
    trabadas.add(tarjeta.id);
    avisos.push({
      clave: `auto:trabado:${tarjeta.id}:${tarjeta.estado}`,
      tipo: "trabado",
      lineas: [`⚠️ ${entreComillas(tarjeta.titulo)} lleva ${Math.floor(horas)} h ${ESTADO_EN_CURSO[tarjeta.estado] ?? "sin avanzar"} sin avanzar.`],
      link: linkDeLaTarjeta(tarjeta.id),
      prioridad: prioridadDelAviso("trabado"),
      titulo: `${entreComillas(tarjeta.titulo)} lleva ${Math.floor(horas)} h sin avanzar`,
    });
  }

  // 4. Necesita al dueño (dinero, Meta Ads, una clave).
  const necesitan = situacion.esperando.map((tarjeta) => ({ tarjeta, motivo: porQueNecesitaAlDueno(tarjeta) })).filter((x) => x.motivo !== null);
  const conCausaPropia = new Set(necesitan.map((x) => x.tarjeta.id));

  for (const tarjeta of situacion.esperando) {
    if (tarjeta.estado !== "ERROR" || conCausaPropia.has(tarjeta.id)) continue;
    if (esSubidaAgotada(tarjeta)) {
      avisos.push(avisoDeSubidaAgotada(tarjeta));
      continue;
    }
    avisos.push({
      clave: `auto:trabado:${tarjeta.id}:${tarjeta.estado}`,
      tipo: "trabado",
      lineas: [`⚠️ ${entreComillas(tarjeta.titulo)} quedó en error después de los reintentos.`, `Causa: ${unaLinea(tarjeta.error ?? "sin causa escrita", 120)}`],
      link: linkDeLaTarjeta(tarjeta.id),
      prioridad: prioridadDelAviso("trabado"),
      titulo: `${entreComillas(tarjeta.titulo)} quedó en error`,
    });
  }

  // 2. Sin trabajo: nada en curso ni en fila y hay tarjetas esperando al dueño (si el Coordinador está caído, el aviso es el 1).
  const sinTrabajo = !caido && minutosSinSenales !== null && situacion.enCurso.length === 0 && situacion.enFila === 0 && necesitan.length > 0;
  if (sinTrabajo) {
    avisos.push({
      clave: "auto:sin_trabajo",
      tipo: "sin_trabajo",
      lineas: ["⏸️ Sistemas se quedó sin trabajo: nada en curso ni en fila.", `Esperan tu decisión: ${lista(necesitan.map((x) => x.tarjeta))}`],
      link: linkDeHoy(),
      prioridad: prioridadDelAviso("sin_trabajo"),
      titulo: "Sistemas se quedó sin trabajo: esperan tu decisión",
    });
  }

  // Si ya avisa "sin trabajo", las mismas tarjetas no se avisan otra vez como "necesita".
  if (!sinTrabajo) {
    for (const { tarjeta, motivo } of necesitan) avisos.push(avisoDeQueNecesita(tarjeta, motivo ?? ""));
  }

  // 6. Aprobada (o SUBIENDO pendiente, sin candado) pero fuera de la fila solo por la vía (voz con LIBRO_V3 / META_ADS): una
  // alerta por tarjeta. La clave no lleva el estado: la que pasa de PLAN_APROBADO a SUBIENDO no avisa dos veces.
  for (const tarjeta of situacion.fueraPorLaVia ?? []) {
    const zonas = zonasQueEsperanLaPantalla(tarjeta.zonaProtegida, tarjeta.via);
    if (!zonas.length) continue;
    const texto = textoDeAprobarEnPantalla(tituloCorto(tarjeta.titulo), zonas, tarjeta.via);
    avisos.push({
      clave: `auto:necesita:${tarjeta.id}:VIA_PANTALLA`,
      tipo: "aprobar_en_pantalla",
      lineas: [`👆 ${texto}.`],
      link: linkDeLaTarjeta(tarjeta.id),
      prioridad: prioridadDelAviso("aprobar_en_pantalla"),
      titulo: texto,
    });
  }

  // 7. Quieta en Features (24-nov-2026): más de 24 h sin arrancar, con el motivo. Solo la página, MEDIA.
  for (const tarjeta of situacion.quietasDeFeatures ?? []) {
    const aviso = avisoDeQuieta(tarjeta, situacion, { caido, ocupado: situacion.enCurso.length > 0 }, ahora);
    if (aviso) avisos.push(aviso);
  }
  return avisos;
}

/**
 * El aviso de una tarjeta de Features quieta (`auto:quieta:<id>:<estado>`), o null si no lo está. El "espera tu sí" sale de
 * porQueNecesitaAlDueno (los mismos textos y reglas de siempre) y la aprobación por un canal que no arranca, de fueraPorLaVia.
 */
export function avisoDeQuieta(
  tarjeta: TarjetaDeFeatures,
  situacion: Pick<SituacionDeSistemas, "fueraPorLaVia">,
  coordinador: { caido: boolean; ocupado: boolean },
  ahora: Date,
): AvisoCalculado | null {
  const esperaTuSi =
    tarjeta.estado === "POR_APROBAR"
      ? porQueNecesitaAlDueno({ id: tarjeta.id, titulo: tarjeta.titulo, detalle: tarjeta.detalle, estado: tarjeta.estado, plan: null, zonaProtegida: tarjeta.zonaProtegida, error: null })
      : null;
  const fuera = (situacion.fueraPorLaVia ?? []).find((otra) => otra.id === tarjeta.id);
  const zonas = fuera ? zonasQueEsperanLaPantalla(fuera.zonaProtegida, fuera.via) : [];
  const viaQueNoArranca = fuera && zonas.length ? textoDeAprobarEnPantalla(tituloCorto(tarjeta.titulo), zonas, fuera.via) : null;
  const quieta = tarjetaQuieta({ ...tarjeta, esperaTuSi, viaQueNoArranca }, coordinador, ahora);
  if (!quieta) return null;
  const titulo = `${entreComillas(tarjeta.titulo)} lleva ${quieta.horas} h sin arrancar en Features`;
  return {
    clave: quieta.clave,
    tipo: "quieta",
    lineas: [`⏳ ${titulo}.`, `Motivo: ${unaLinea(quieta.motivo, 160)}`],
    link: linkDeLaTarjeta(tarjeta.id),
    prioridad: prioridadDelAviso("quieta"),
    titulo,
    soloPagina: true,
  };
}

/**
 * Junta los avisos de una vuelta en UN mensaje de máximo 3 líneas con el link. Uno solo: sus líneas + link.
 * Varios: una línea por aviso (hasta 2; si hay más, la segunda dice "y N más") + el link del tablero de hoy.
 */
export function armarMensaje(avisos: readonly AvisoCalculado[]): string {
  if (!avisos.length) return "";
  if (avisos.length === 1) return aTresLineas([...avisos[0].lineas.slice(0, MAXIMO_LINEAS - 1), `Ver: ${avisos[0].link}`].join("\n"));
  const primeras = avisos.slice(0, 2).map((aviso) => aviso.lineas[0]);
  if (avisos.length > 2) primeras[1] = `y ${avisos.length - 1} avisos más de Sistemas.`;
  return aTresLineas([...primeras, `Ver: ${linkDeHoy()}`].join("\n"));
}

/** Con "solo urgentes": un mensaje de 2 líneas (título corto + link a la página de alertas). */
export function armarMensajeUrgente(avisos: readonly AvisoCalculado[]): string {
  return textoDeVariasUrgentes(avisos.map((aviso) => aviso.titulo));
}

/* ───────────────────────────────────────────────────────────────────── la base ── */

const ESTADOS_EN_CURSO = ["PLANEANDO", "EN_CURSO", "SUBIENDO"] as const;
const ESTADOS_EN_FILA = ["APROBADO", "PLAN_APROBADO"] as const;

export function textoDeEsperaPor(resultado: unknown): string | null {
  const valor = resultado && typeof resultado === "object" ? (resultado as { esperaPor?: unknown }).esperaPor : null;
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

/** La categoría del error que dejó el Coordinador en resultado.error.categoria; null si no hay. */
export function categoriaDelError(resultado: unknown): string | null {
  return campoDelError(resultado, "categoria");
}

/** ¿El Coordinador marcó el error como agotado (resultado.error.agotado === true, 25-nov-2026)? */
export function errorAgotado(resultado: unknown): boolean {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return false;
  const error = (resultado as { error?: unknown }).error;
  return Boolean(error && typeof error === "object" && !Array.isArray(error) && (error as Record<string, unknown>).agotado === true);
}

/** El motivo (o, si no hay, la causa) que dejó el Coordinador en resultado.error; null si no hay. */
export function motivoDelError(resultado: unknown): string | null {
  return campoDelError(resultado, "motivo") ?? campoDelError(resultado, "causa");
}

function campoDelError(resultado: unknown, campo: "categoria" | "motivo" | "causa"): string | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const error = (resultado as { error?: unknown }).error;
  const valor = error && typeof error === "object" && !Array.isArray(error) ? (error as Record<string, unknown>)[campo] : null;
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

export function textoDelError(resultado: unknown): string | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const { error, resumen } = resultado as { error?: unknown; resumen?: unknown };
  for (const valor of [error, resumen]) if (typeof valor === "string" && valor.trim()) return valor.trim();
  return null;
}

/** Las aprobadas y las SUBIENDO pendientes que el Coordinador no toma solo por la vía de su aprobación (SQL_FUERA_POR_LA_VIA). Nunca lanza. */
async function aprobadasFueraPorLaVia(workspaceId: string): Promise<TarjetaFueraPorLaVia[]> {
  try {
    return await prisma.$queryRawUnsafe<TarjetaFueraPorLaVia[]>(SQL_FUERA_POR_LA_VIA, workspaceId, [...REPOS_DEL_TRABAJADOR]);
  } catch (error) {
    console.warn("[avisos-al-dueno] no se pudo leer las aprobadas fuera de la fila", error instanceof Error ? error.message : String(error));
    return [];
  }
}

/**
 * Las tarjetas de Features que esperan arrancar (24-nov-2026): las que cuelgan del Área Features guardada por el latido (a
 * cualquier profundidad, sin pasar por borradas; hasta 50 niveles), de un tipo con estados, sin archivar, en IDEA, POR_APROBAR,
 * APROBADO o PLAN_APROBADO y con `intentos` = 0. Para cada una: cuándo entró a Features, si tiene una pregunta del Coordinador
 * abierta y de qué tarjeta sin terminar depende. Sin id de Features, o si falla la lectura: lista vacía (los demás avisos siguen).
 */
export async function leerQuietasDeFeatures(workspaceId: string, tablero: Awaited<ReturnType<typeof dondeTableroVivo>>): Promise<TarjetaDeFeatures[]> {
  try {
    const area = await leerAreaFeatures(workspaceId);
    if (!area) return [];
    const idsDeFeatures = new Set<string>([area]);
    const filas: {
      id: string;
      titulo: string;
      detalle: string;
      estado: string;
      intentos: number;
      creadoEn: Date;
      zonaProtegida: string[];
      archivadaEn: Date | null;
      tipo: { usaEstados: boolean };
    }[] = [];
    let nivel = [area];
    for (let n = 0; n < 50 && nivel.length; n += 1) {
      const hijas = await prisma.tarjetaTablero.findMany({
        where: { padreId: { in: nivel }, borradoEn: null, tablero },
        select: { id: true, titulo: true, detalle: true, estado: true, intentos: true, creadoEn: true, zonaProtegida: true, archivadaEn: true, tipo: { select: { usaEstados: true } } },
      });
      nivel = hijas.map((hija) => hija.id).filter((id) => !idsDeFeatures.has(id));
      for (const hija of hijas) {
        if (idsDeFeatures.has(hija.id)) continue;
        idsDeFeatures.add(hija.id);
        filas.push(hija);
      }
    }
    const esperan = filas.filter(
      (fila) => fila.tipo.usaEstados && !fila.archivadaEn && fila.intentos === 0 && (ESTADOS_QUE_ESPERAN_ARRANCAR as readonly string[]).includes(fila.estado),
    );
    if (!esperan.length) return [];
    const ids = esperan.map((fila) => fila.id);
    const [cambios, preguntas, dependencias] = await Promise.all([
      prisma.historialTarjeta.findMany({ where: { tarjetaId: { in: ids }, accion: "editar", deshechoEn: null }, select: { tarjetaId: true, despues: true, creadoEn: true } }),
      prisma.alertaInterna.findMany({ where: { workspaceId, estado: { in: ["NUEVA", "VISTA"] }, clave: { startsWith: "coord:necesita:" } }, select: { clave: true } }),
      prisma.conexionTarjeta.findMany({
        where: { destinoId: { in: ids }, esDependencia: true, origen: { borradoEn: null, estado: { not: "HECHO" }, tipo: { usaEstados: true } } },
        select: { destinoId: true, origen: { select: { titulo: true } } },
      }),
    ]);
    const conPregunta = new Set(preguntas.map((alerta) => idDeTarjetaDeLaClave(alerta.clave)).filter((id): id is string => !!id));
    const dependeDe = new Map<string, string>();
    for (const conexion of dependencias) if (!dependeDe.has(conexion.destinoId)) dependeDe.set(conexion.destinoId, conexion.origen.titulo);
    return esperan.map((fila) => ({
      id: fila.id,
      titulo: fila.titulo,
      detalle: fila.detalle,
      estado: fila.estado,
      intentos: fila.intentos,
      zonaProtegida: fila.zonaProtegida,
      enFeatures: true,
      entroEn: entradaAFeatures(
        fila.creadoEn,
        cambios.filter((cambio) => cambio.tarjetaId === fila.id),
        idsDeFeatures,
      ),
      preguntaAbierta: conPregunta.has(fila.id),
      dependeDe: dependeDe.get(fila.id) ?? null,
    }));
  } catch (error) {
    console.warn("[avisos-al-dueno] no se pudo leer las tarjetas de Features", error instanceof Error ? error.message : String(error));
    return [];
  }
}

/** Cuántas APROBADO se leen para buscar las que esperan una pregunta previa (el filtro va en el código, no en el JSON). */
const MAXIMO_DE_APROBADAS_A_LEER = 300;

/**
 * Las APROBADO con repo, en un tablero vivo, que esperan la respuesta del dueño a una pregunta previa del Coordinador (29-nov-2026).
 * No están en `pendientesDelDueno` (solo mira POR_APROBAR, PLAN_LISTO, POR_REVISAR y ERROR), por eso se leen aparte. 8-dic-2026:
 * sin el filtro por la ruta del JSON (`preguntaPrevia`): se leen las APROBADO y se filtra en el código (preguntaPreviaQueEspera).
 * Lanza si la base falla (quien llama decide).
 */
export async function leerPreguntasEsperando(workspaceId: string, ahora: Date = new Date()): Promise<PreguntaEsperando[]> {
  const filas = await prisma.tarjetaTablero.findMany({
    where: { borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }), repo: { not: null }, estado: "APROBADO" },
    orderBy: { actualizadoEn: "desc" },
    take: MAXIMO_DE_APROBADAS_A_LEER,
    select: { id: true, numero: true, titulo: true, estado: true, resultado: true, actualizadoEn: true },
  });
  const preguntas: PreguntaEsperando[] = [];
  for (const fila of filas) {
    const previa = preguntaPreviaQueEspera({ estado: fila.estado, resultado: fila.resultado }, ahora);
    if (!previa) continue;
    const ronda = Number.isFinite(Number(previa.ronda)) ? Number(previa.ronda) : 1;
    const cuando = typeof previa.cuando === "string" && previa.cuando ? previa.cuando : (fila.actualizadoEn?.toISOString?.() ?? "");
    preguntas.push({ id: fila.id, numero: fila.numero ?? null, titulo: fila.titulo, pregunta: previa.pregunta, categoria: String(previa.categoria ?? ""), ronda, cuando });
  }
  return preguntas;
}

export async function leerSituacion(workspaceId: string): Promise<SituacionDeSistemas> {
  // Lo de un tablero archivado no avisa (tableros-archivados.ts).
  const alcance = { borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) };
  const [latido, enCursoFilas, enFila, pendientes, fueraPorLaVia, quietasDeFeatures] = await Promise.all([
    ultimoLatido(workspaceId),
    prisma.tarjetaTablero.findMany({
      // Solo las que ejecuta el Coordinador (con repo): una tarea humana que alguien dejó en EN_CURSO a mano no es
      // trabajo de Sistemas y no debe avisar "trabado" (26-oct-2026: "Revisar mejoras del Agente SEO", de Emanuel).
      where: { ...alcance, repo: { not: null }, estado: { in: [...ESTADOS_EN_CURSO] } },
      select: { id: true, titulo: true, estado: true, trabajoIniciadoEn: true, creadoEn: true },
    }),
    prisma.tarjetaTablero.count({ where: { ...alcance, repo: { not: null }, estado: { in: [...ESTADOS_EN_FILA] } } }),
    pendientesDelDueno(todoElNegocio(workspaceId)),
    // Las mismas condiciones que /tomar, menos la vía: si falla, no tumba los demás avisos.
    aprobadasFueraPorLaVia(workspaceId),
    // Las de Features que esperan arrancar (nunca lanza).
    leerQuietasDeFeatures(workspaceId, alcance.tablero),
  ]);
  // El latido NO cuenta como avance: se mide con el último cambio del historial, no con actualizadoEn.
  const ultimos = enCursoFilas.length
    ? await prisma.historialTarjeta.groupBy({ by: ["tarjetaId"], where: { tarjetaId: { in: enCursoFilas.map((fila) => fila.id) } }, _max: { creadoEn: true } })
    : [];
  const porTarjeta = new Map(ultimos.map((fila) => [fila.tarjetaId, fila._max.creadoEn]));
  // FALLIDO ya no avisa (31-oct-2026): la tarjeta está cerrada. La lista de pendientes de la pantalla no cambia.
  const pendientesFilas = pendientes.filter((p) => ["POR_APROBAR", "PLAN_LISTO", "POR_REVISAR", "ERROR"].includes(p.estado));
  // Un solo sí (30-oct-2026): para cada plan listo, ¿el dueño aprobó la tarea? Las mismas reglas que usa el Coordinador al
  // aprobar el plan (la última aprobación de la tarea, con tareaAprobadaPorElDuenoEnElHistorial y de la cuenta dueña), para
  // no callar un aviso de un plan que en verdad sigue esperando. Si falla la lectura, se avisa como antes.
  const tareasDelDueno = new Map(
    await Promise.all(
      pendientesFilas
        .filter((p) => p.estado === "PLAN_LISTO")
        .map(async (p) => [p.id, await tareaAprobadaPorElDueno(p.id, workspaceId).catch(() => false)] as const),
    ),
  );
  return {
    latidoEn: latido?.recibidoEn ?? null,
    enCurso: enCursoFilas.map((fila) => ({
      id: fila.id,
      titulo: fila.titulo,
      estado: fila.estado,
      desde: porTarjeta.get(fila.id) ?? fila.trabajoIniciadoEn ?? fila.creadoEn,
    })),
    enFila,
    esperando: pendientesFilas.map((p) => ({
      id: p.id,
      numero: p.numero,
      resultado: p.resultado,
      titulo: p.titulo,
      detalle: p.detalle,
      estado: p.estado,
      plan: p.plan,
      zonaProtegida: p.zonaProtegida,
      error: textoDelError(p.resultado),
      categoriaDelError: categoriaDelError(p.resultado),
      motivoDelError: motivoDelError(p.resultado),
      errorAgotado: errorAgotado(p.resultado),
      esperaPor: textoDeEsperaPor(p.resultado),
      tareaAprobadaPorElDueno: tareasDelDueno.get(p.id) ?? false,
    })),
    fueraPorLaVia,
    quietasDeFeatures,
  };
}

/**
 * Manda los avisos técnicos al WhatsApp de Emanuel (todos, no solo los urgentes; con el silencio de la noche, salvo "caido").
 * Marca como avisados los que salieron y anota en el historial. Devuelve true si cambió el estado.
 */
async function avisarASistemas(workspaceId: string, numero: string, avisos: readonly AvisoCalculado[], estado: EstadoDeAvisos, ahora: Date): Promise<boolean> {
  const aEnviar = enSilencioDeAvisos(ahora) ? avisos.filter((aviso) => aviso.tipo === "caido") : avisos;
  if (!aEnviar.length) return false;
  const texto = armarMensaje(aEnviar);
  const envio = await enviarDesdeAdmin(workspaceId, numero, texto);
  if (envio.salio) {
    for (const aviso of aEnviar) {
      estado.avisados[aviso.clave] = ahora.toISOString();
      await marcarSalioPorWhatsApp(workspaceId, aviso.clave);
    }
  }
  anotarEnHistorial(estado, {
    cuando: ahora.toISOString(),
    tipo: `sistemas:${aEnviar.map((aviso) => aviso.tipo).join("+")}`,
    texto,
    salio: envio.salio,
    motivo: envio.salio ? null : `no salió a Emanuel: ${envio.motivo}`,
  });
  return true;
}

/** La revisión de un negocio. Devuelve lo que mandó. */
export async function revisarNegocio(workspaceId: string, ahora: Date): Promise<{ enviados: number }> {
  // Alertas que la tarjeta ya dejó atrás (31-oct-2026): la limpieza única de los avisos viejos y el barrido de cada minuto.
  // Cada una por su lado: si falla, los avisos siguen.
  try {
    await limpiezaUnicaDelCoordinador(workspaceId, ahora);
  } catch (error) {
    console.warn("[avisos-al-dueno] falló la limpieza única de alertas", error instanceof Error ? error.message : String(error));
  }
  try {
    await barrerAlertasDeTarjetas(workspaceId, ahora);
  } catch (error) {
    console.warn("[avisos-al-dueno] falló el barrido de alertas", error instanceof Error ? error.message : String(error));
  }
  // La meta de tareas trabajando: su propio try/catch, corre aunque los avisos estén apagados (guarda el estado del panel).
  // La vista del Coordinador se arma UNA vez por vuelta y la comparten la meta y el bloqueo (así no se duplican las consultas).
  let vista: VistaDelCoordinador | undefined;
  try {
    vista = await vistaDelCoordinador(workspaceId, ahora);
  } catch (error) {
    console.warn("[avisos-al-dueno] falló la vista del Coordinador", error instanceof Error ? error.message : String(error));
  }
  let enviadosDeMeta = 0;
  try {
    enviadosDeMeta = await revisarMetaTrabajando(workspaceId, ahora, vista);
  } catch (error) {
    console.warn("[avisos-al-dueno] falló la revisión de la meta de tareas trabajando", error instanceof Error ? error.message : String(error));
  }
  // Avisos de parada (27-nov-2026): su propio try/catch; si falla, los demás avisos siguen.
  let enviadosDeParadas = 0;
  let estadoDeAvisos: EstadoDeAvisos | null = null;
  try {
    if (await avisosPrendidos(workspaceId)) {
      const [situacion, estado] = await Promise.all([leerSituacion(workspaceId), leerEstadoDeAvisos(workspaceId)]);
      estadoDeAvisos = estado;
      enviadosDeParadas = await revisarParadas(workspaceId, ahora, situacion, estado);
    }
  } catch (error) {
    console.warn("[avisos-al-dueno] falló la revisión de las paradas", error instanceof Error ? error.message : String(error));
  }
  // Aviso de bloqueo (28-nov-2026): después de las paradas, con el mismo objeto de estado y en su propio try/catch.
  let enviadosDeBloqueo = 0;
  try {
    if (vista && (await avisosPrendidos(workspaceId))) {
      enviadosDeBloqueo = await revisarBloqueo(workspaceId, ahora, vista, estadoDeAvisos ?? (await leerEstadoDeAvisos(workspaceId)));
    }
  } catch (error) {
    console.warn("[avisos-al-dueno] falló la revisión del bloqueo", error instanceof Error ? error.message : String(error));
  }
  // Preguntas antes de planear y fila quieta (8-dic-2026): su propio try/catch; si falla, los demás avisos siguen.
  let enviadosDeLaFila = 0;
  try {
    enviadosDeLaFila = await revisarPreguntasYFila(workspaceId, ahora, vista);
  } catch (error) {
    console.warn("[avisos-al-dueno] falló el aviso de las preguntas y la fila", error instanceof Error ? error.message : String(error));
  }
  const resultado = await revisarAvisosDelNegocio(workspaceId, ahora);
  return { enviados: resultado.enviados + enviadosDeMeta + enviadosDeParadas + enviadosDeBloqueo + enviadosDeLaFila };
}

/** Tres líneas del aviso de parada: que `aTresLineas` no recorte el link (el máximo es 3 o más). */
const LINEAS_DEL_AVISO_DE_PARADA = 3;

/**
 * Avisos de parada (27-nov-2026): una vez por parada, siempre al dueño por la línea Admin. No mira el silencio, el tope de 3 h,
 * «solo urgentes», las aprobaciones ni a Emanuel (el interruptor general lo mira quien llama). Solo guarda la marca si el
 * mensaje salió, así que un fallo se reintenta en la siguiente vuelta. Las tarjetas que ya no están paradas se olvidan, para que
 * una parada nueva avise. Devuelve cuántos WhatsApp salieron. Guarda el estado solo si algo cambió.
 */
export async function revisarParadas(workspaceId: string, ahora: Date, situacion: SituacionDeSistemas, estado: EstadoDeAvisos): Promise<number> {
  // Las preguntas previas (APROBADO «esperando respuesta») ya no van por acá desde el 8-dic-2026: las avisa revisarPreguntasYFila
  // con la pregunta completa y el recordatorio cada 2 h.
  const paradas = situacion.esperando.filter((tarjeta) => estaParada(tarjeta) && !esperaPreguntaPrevia(tarjeta));
  const idsParadas = new Set(paradas.map((tarjeta) => tarjeta.id));
  let cambio = false;
  for (const id of Object.keys(estado.paradas)) {
    if (!idsParadas.has(id)) {
      delete estado.paradas[id];
      cambio = true;
    }
  }
  let salieron = 0;
  for (const tarjeta of paradas) {
    const marca = marcaDeLaParada(tarjeta);
    if (estado.paradas[tarjeta.id] === marca) continue;
    const texto = textoDelAvisoDeParada(tarjeta);
    const envio = await enviarAlDueno(workspaceId, texto, LINEAS_DEL_AVISO_DE_PARADA);
    if (envio.salio) {
      estado.paradas[tarjeta.id] = marca;
      salieron += 1;
    }
    anotarEnHistorial(estado, { cuando: ahora.toISOString(), tipo: "parada", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
    cambio = true;
  }
  if (cambio) await guardarEstadoDeAvisos(workspaceId, estado);
  return salieron;
}

/**
 * Aviso de bloqueo (28-nov-2026): el Coordinador lleva más de 1 hora quieto (en línea, nada en marcha, nada que tomar) porque lo
 * que queda espera a tarjetas en ERROR. Avisa UNA vez por la tarjeta que traba (si cambia, vuelve a avisar), siempre al dueño por
 * la línea Admin y también de noche, como el aviso de parada. La marca solo se guarda si el mensaje salió. Si deja de estar quieto,
 * la regla se reinicia. Devuelve cuántos WhatsApp salieron (0 o 1). El interruptor general lo mira quien llama.
 */
export async function revisarBloqueo(workspaceId: string, ahora: Date, vista: Pick<VistaDelCoordinador, "enLinea" | "tareas" | "fila" | "trabaMas">, estado: EstadoDeAvisos): Promise<number> {
  // Sin `trabaMas` (vista sin datos de bloqueo) no hay nada que avisar: la regla se reinicia.
  const traba: QuienTraba | null = vista.trabaMas
    ? { id: vista.trabaMas.tarjetaId, numero: vista.trabaMas.numero, titulo: vista.trabaMas.titulo, esperan: vista.trabaMas.esperan }
    : null;
  const quieto = estaQuietoPorError({ enLinea: vista.enLinea, enMarcha: vista.tareas?.length ?? 0, paraTomar: vista.fila?.siguientes?.length ?? 0, traba });
  const anterior = estado.bloqueo ?? { ...ESTADO_DE_BLOQUEO_VACIO };
  const { estado: nuevo, avisar } = avanzarBloqueo(anterior, { quieto, trabaId: traba?.id ?? null, ahora });
  let salio = 0;
  if (avisar && traba) {
    const texto = textoDelAvisoDeBloqueo(traba);
    const envio = await enviarAlDueno(workspaceId, texto, LINEAS_DEL_AVISO_DE_PARADA);
    if (envio.salio) {
      nuevo.avisadoDe = traba.id;
      salio = 1;
    }
    anotarEnHistorial(estado, { cuando: ahora.toISOString(), tipo: "bloqueo", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
  }
  const cambio = salio === 1 || avisar || nuevo.desde !== anterior.desde || nuevo.avisadoDe !== anterior.avisadoDe;
  estado.bloqueo = nuevo;
  if (cambio) await guardarEstadoDeAvisos(workspaceId, estado);
  return salio;
}

/* ─────────────────────────────────────────── preguntas antes de planear y fila quieta (8-dic-2026) ── */

/** Lo avisado por tarjeta (`tarjetas`) y el último envío, para ver en la base por qué no salió. */
type EstadoDeAvisosDeLaFila = { tarjetas: EstadoDeRecordatorios; ultimo?: { cuando: string; salio: boolean; motivo: string | null; tarjetas: string[] } };

export async function leerAvisosDeLaFila(workspaceId: string): Promise<EstadoDeAvisosDeLaFila> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveAvisosDeLaFila(workspaceId) }, select: { value: true } });
  try {
    const leido = JSON.parse(fila?.value ?? "{}") as Partial<EstadoDeAvisosDeLaFila>;
    const tarjetas = leido.tarjetas && typeof leido.tarjetas === "object" && !Array.isArray(leido.tarjetas) ? leido.tarjetas : {};
    return { tarjetas, ...(leido.ultimo ? { ultimo: leido.ultimo } : {}) };
  } catch {
    return { tarjetas: {} };
  }
}

/** "— 4 de 10 trabajando" se quita del motivo de la meta: al dueño le importa la causa. */
const sinElConteoDeLaMeta = (motivo: string) => motivo.replace(/\s*—\s*\d+ de \d+ trabajando\s*$/, "").trim();

/**
 * Por qué no se toma una tarjeta que está primera en la fila sin nada que la bloquee: el Coordinador apagado, la sesión de Claude
 * vencida, el límite de uso, el motivo de la meta (cupos, pausa, aizen1 ocupado…) o, si nada de eso, que no hay puesto libre.
 */
export function motivoDeLaFilaLibre(
  vista: Pick<VistaDelCoordinador, "enLinea" | "sesionClaude" | "uso" | "motivoBajoMeta"> & { usoDeClaude?: Pick<VistaDelCoordinador["usoDeClaude"], "estado" | "texto" | "reiniciaEn"> },
  ahora: Date = new Date(),
): string {
  if (!vista.enLinea) return "el Coordinador está apagado o sin conexión";
  if (vista.sesionClaude?.texto) return vista.sesionClaude.texto;
  // La pausa por uso de Claude (activa y con la reanudación en el futuro) es la causa; sin esto saldría «Lista…» o la de la meta.
  const pausa = vista.usoDeClaude;
  if (pausa?.estado === "pausado" && reanudacionVigente(pausa, ahora)) return pausa.texto;
  if (vista.uso?.limiteAlcanzado) return `Claude llegó a su límite de uso (${vista.uso.texto})`;
  if (vista.motivoBajoMeta) return sinElConteoDeLaMeta(vista.motivoBajoMeta);
  return "sin puesto libre: el Coordinador está ocupado con otras tareas";
}

/** Un aviso de la fila a la vez por negocio (la vuelta de cada minuto y /preguntar corren en el mismo servidor): sin dobles. */
const avisosDeLaFilaEnCurso = new Map<string, Promise<number>>();

/**
 * PREGUNTAS ANTES DE PLANEAR (8-dic-2026): manda en UN WhatsApp al dueño las preguntas nuevas (enseguida, también de noche) y el
 * recordatorio de las que siguen sin respuesta (cada 2 h), con las reglas de aviso-de-fila.ts. Desde el 9-dic-2026 una de caso raro
 * o de la clienta con más de 12 h sin respuesta deja de esperar y de recordarse. La fila quieta ya no se avisa aquí: la vigila
 * vigilante-de-la-fila.ts. El parámetro de la vista se conserva por compatibilidad y no se usa. Respeta el
 * interruptor general; no mira «solo urgentes», las aprobaciones ni a Emanuel. Lo avisado solo se anota si el mensaje salió.
 * Devuelve cuántos WhatsApp salieron (0 o 1). Lanza si la base falla (quien llama lo atrapa).
 */
export function revisarPreguntasYFila(workspaceId: string, ahora: Date, _vista?: unknown): Promise<number> {
  const anterior = avisosDeLaFilaEnCurso.get(workspaceId) ?? Promise.resolve(0);
  const esta = anterior.catch(() => 0).then(() => avisarPreguntasYFila(workspaceId, ahora));
  avisosDeLaFilaEnCurso.set(workspaceId, esta);
  return esta.finally(() => {
    if (avisosDeLaFilaEnCurso.get(workspaceId) === esta) avisosDeLaFilaEnCurso.delete(workspaceId);
  });
}

async function avisarPreguntasYFila(workspaceId: string, ahora: Date): Promise<number> {
  if (!(await avisosPrendidos(workspaceId))) return 0;
  const [preguntas, guardado] = await Promise.all([leerPreguntasEsperando(workspaceId, ahora), leerAvisosDeLaFila(workspaceId)]);
  const porAvisar = decidirAvisosDeLaFila({ preguntas, estado: guardado.tarjetas, ahora, enSilencio: enSilencioDeAvisos(ahora) });
  const texto = textoDelAvisoDeLaFila(porAvisar, ahora);
  let salieron: typeof porAvisar | null = null;
  let ultimo = guardado.ultimo;
  if (texto) {
    const envio = await enviarAlDueno(workspaceId, texto, lineasDelAvisoDeLaFila(porAvisar));
    if (envio.salio) salieron = porAvisar;
    else console.warn("[avisos-al-dueno] no salió el aviso de la fila", envio.motivo);
    const tarjetas = porAvisar.preguntas.map((tarjeta) => tarjeta.id);
    ultimo = { cuando: ahora.toISOString(), salio: envio.salio, motivo: envio.salio ? null : envio.motivo, tarjetas };
  }
  const tarjetas = estadoTrasAvisar({ estado: guardado.tarjetas, salieron, preguntas, ahora });
  const nuevo: EstadoDeAvisosDeLaFila = { tarjetas, ...(ultimo ? { ultimo } : {}) };
  if (JSON.stringify(nuevo) !== JSON.stringify(guardado)) await guardarAjuste(claveAvisosDeLaFila(workspaceId), JSON.stringify(nuevo));
  const dudas = await avisarDudasQueSiguen(workspaceId, ahora);
  return (salieron ? 1 : 0) + dudas;
}

/** Cuántas tarjetas se leen para buscar dudas que siguen sin avisar (el filtro va en el código, no en el JSON). */
const MAXIMO_DE_TARJETAS_CON_DUDA = 300;
/** Cuántas dudas se avisan como mucho en una pasada. */
const MAXIMO_DE_DUDAS_POR_PASADA = 5;
const ESTADOS_CON_DUDA = ["PLANEANDO", "APROBADO", "PLAN_APROBADO", "EN_CURSO", "SUBIENDO"] as const;

/** ¿La tarjeta está en un estado donde una duda nueva se saluda (con repo y en curso de planear o construir)? */
const elegibleParaDuda = (fila: { repo: string | null; estado: string }) => fila.repo !== null && (ESTADOS_CON_DUDA as readonly string[]).includes(fila.estado);

/**
 * Anota un cambio en una duda sobre lo más fresco de la tarjeta (el Coordinador pudo guardar algo mientras tanto): solo escribe si
 * nadie cambió la tarjeta entre leerla y escribirla (`actualizadoEn`), con un reintento. Si la duda ya trae esa marca, no escribe.
 * Nunca lanza: si no se pudo marcar, se anota en el log (el mensaje ya salió; podría repetirse en una vuelta siguiente).
 */
async function marcarDuda(tarjetaId: string, resultadoLeido: unknown, duda: Pick<DudaQueSigue, "pregunta" | "cuando">, cambios: Partial<DudaQueSigue>): Promise<void> {
  try {
    for (let intento = 0; intento < 2; intento += 1) {
      const fresco = await prisma.tarjetaTablero.findFirst({ where: { id: tarjetaId }, select: { resultado: true, actualizadoEn: true } });
      const base = fresco ? fresco.resultado : resultadoLeido;
      const actual = dudasQueSiguen(base).find((d) => d.pregunta === duda.pregunta && d.cuando === duda.cuando);
      if (!actual) return;
      if ((Object.keys(cambios) as (keyof DudaQueSigue)[]).every((clave) => actual[clave] !== undefined)) return; // otro ya la marcó
      const marcado = resultadoConDudaActualizada(base, duda, cambios);
      const hecho = await prisma.tarjetaTablero.updateMany({
        where: { id: tarjetaId, borradoEn: null, ...(fresco?.actualizadoEn ? { actualizadoEn: fresco.actualizadoEn } : {}) },
        data: { resultado: marcado as Prisma.InputJsonValue },
      });
      if (hecho.count === 1) return;
    }
    console.warn("[avisos-al-dueno] no se pudo marcar la duda que sigue (la tarjeta cambió)", tarjetaId);
  } catch (error) {
    console.warn("[avisos-al-dueno] no se pudo marcar la duda que sigue", tarjetaId, error instanceof Error ? error.message : String(error));
  }
}

/**
 * DUDAS QUE SIGUEN, EN DOS PASOS (9-dic-2026): ya no se manda la pregunta de una. Cada duda nueva (sin `avisadaEn` ni `saludoEn`) sale
 * como un saludo corto por la línea Admin a la persona de `para` (si no da una persona activa con número, al dueño) y se anota
 * `saludoEn`; la pregunta la manda la lectura de la respuesta si la persona contesta. Una sola conversación abierta por persona: si ya
 * tiene una (en cualquier tarjeta) la siguiente espera. De noche (9 p. m. a 7 a. m.) no sale nada. Si a las 2 h no contestó, el mismo
 * saludo sale UNA vez más (`insistidoEn`); a las 24 h sin movimiento la duda se cierra (`cerradaEn`). Las dudas con `avisadaEn`
 * (formato T-1200) no se tocan. La tarjeta nunca cambia de estado. Tope de envíos por pasada. Respeta el interruptor general.
 * Devuelve cuántos WhatsApp salieron.
 */
export async function avisarDudasQueSiguen(workspaceId: string, ahora: Date): Promise<number> {
  const filas = await prisma.tarjetaTablero.findMany({
    where: { borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) },
    orderBy: { actualizadoEn: "desc" },
    take: MAXIMO_DE_TARJETAS_CON_DUDA,
    select: { id: true, repo: true, estado: true, resultado: true },
  });
  const conDudas = filas.flatMap((fila) => dudasQueSiguen(fila.resultado).map((duda) => ({ fila, duda })));
  if (!conDudas.length) return 0;
  const cierran = conDudas.filter((x) => dudaAbierta(x.duda) && debeCerrarse(x.duda, ahora));
  for (const { fila, duda } of cierran) await marcarDuda(fila.id, fila.resultado, duda, { cerradaEn: ahora.toISOString() });
  const nuevas = conDudas.some((x) => elegibleParaDuda(x.fila) && !x.duda.avisadaEn && !x.duda.saludoEn && x.duda.respondida !== true && !x.duda.cerradaEn);
  const insisten = conDudas.filter((x) => !cierran.includes(x) && tocaInsistir(x.duda, ahora));
  if ((!nuevas && !insisten.length) || enSilencioDeAvisos(ahora)) return 0;

  let destinos: DestinosDelNegocio | null = null;
  try {
    destinos = await destinosReales(workspaceId);
  } catch {
    destinos = null; // sin la lista del Equipo, todas van al dueño
  }
  const duenoClave = destinos?.numeroDeAlexander ?? "dueno";
  const aQuien = (duda: DudaQueSigue): { persona: string; numero: string | null; nombre: string } => {
    const destino = duda.para && destinos ? destinoDelAviso(duda.para, destinos) : null;
    return destino ? { persona: destino.numero, numero: destino.numero, nombre: destino.nombre } : { persona: duenoClave, numero: null, nombre: "Alex" } // la línea del dueño: nunca se lee el nombre de la cuenta;
  };
  const mandar = async (duda: DudaQueSigue): Promise<boolean> => {
    const { numero, nombre } = aQuien(duda);
    const texto = textoDelSaludoDeLaDuda(nombre, duda.de);
    const envio = numero ? await enviarDesdeAdmin(workspaceId, numero, texto, LINEAS_DE_LA_DUDA) : await enviarAlDueno(workspaceId, texto, LINEAS_DE_LA_DUDA);
    if (!envio.salio) console.warn("[avisos-al-dueno] no salió el saludo de la duda que sigue", envio.motivo);
    return envio.salio;
  };

  let salieron = 0;
  // Tope por pasada: un despliegue con dudas viejas acumuladas no manda decenas de WhatsApp de golpe (las demás salen en las siguientes vueltas).
  for (const { fila, duda } of insisten) {
    if (salieron >= MAXIMO_DE_DUDAS_POR_PASADA) return salieron;
    if (!(await mandar(duda))) return salieron; // sin línea no sirve insistir con las demás: la próxima vuelta reintenta
    salieron += 1;
    await marcarDuda(fila.id, fila.resultado, duda, { insistidoEn: ahora.toISOString() });
  }
  // Una duda nueva en una tarjeta fuera de los estados con duda no se saluda ni ocupa el lugar de otra.
  const lista = conDudas.filter((x) => x.duda.saludoEn || elegibleParaDuda(x.fila)).map((x) => ({ tarjeta: x.fila, duda: x.duda, persona: aQuien(x.duda).persona }));
  const porSaludar = dudasParaSaludar(lista, ahora);
  for (const { tarjeta, duda } of porSaludar) {
    if (salieron >= MAXIMO_DE_DUDAS_POR_PASADA) break;
    if (!(await mandar(duda))) break;
    salieron += 1;
    await marcarDuda(tarjeta.id, tarjeta.resultado, duda, { saludoEn: ahora.toISOString() });
  }
  return salieron;
}

export const CLAVE_ALERTA_META_TRABAJANDO = "meta:trabajando";

/**
 * La meta de tareas trabajando en la vuelta de cada minuto: avanza y guarda el estado y, si decidirAvisoDeMeta dice que sí,
 * deja la alerta y (sin "solo urgentes") manda el WhatsApp al dueño. Devuelve cuántos WhatsApp salieron (0 o 1).
 */
export async function revisarMetaTrabajando(workspaceId: string, ahora: Date, vistaArmada?: VistaDelCoordinador): Promise<number> {
  const [vista, anterior] = await Promise.all([vistaArmada ?? vistaDelCoordinador(workspaceId, ahora), leerEstadoDeMeta(workspaceId)]);
  const estado = avanzarEstadoDeMeta(anterior, { trabajando: vista.trabajando, meta: vista.meta, ahora });
  // Volvió a la meta: la alerta abierta ya no aplica.
  if (anterior.bajoMetaDesde && !estado.bajoMetaDesde) await resolverAlertasPorClave(workspaceId, CLAVE_ALERTA_META_TRABAJANDO, ahora);
  const motivo = vista.motivoBajoMeta;
  if (!motivo || !(await avisosPrendidos(workspaceId)) || !decidirAvisoDeMeta(estado, motivo, ahora).avisar) {
    await guardarEstadoDeMeta(workspaceId, estado);
    return 0;
  }
  await registrarAlerta({
    workspaceId,
    clave: CLAVE_ALERTA_META_TRABAJANDO,
    prioridad: "ALTA",
    titulo: `Coordinador: ${vista.trabajando} de ${vista.meta} trabajando`,
    detalle: motivo,
    origen: ORIGEN_COORDINADOR,
  });
  // Se anota como avisado aunque no salga el WhatsApp (queda en la página): no se reintenta cada minuto.
  const avisado = { ...estado, ultimoMotivo: motivo, ultimoAvisoEn: ahora.toISOString() };
  let salio = 0;
  if (!(await soloUrgentesPrendido(workspaceId))) {
    const texto = textoDelAvisoDeMeta(motivo);
    const envio = await enviarAlDueno(workspaceId, texto);
    if (envio.salio) {
      await marcarSalioPorWhatsApp(workspaceId, CLAVE_ALERTA_META_TRABAJANDO);
      salio = 1;
    }
    const avisos = await leerEstadoDeAvisos(workspaceId);
    anotarEnHistorial(avisos, { cuando: ahora.toISOString(), tipo: "meta_trabajando", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
    await guardarEstadoDeAvisos(workspaceId, avisos);
  }
  await guardarEstadoDeMeta(workspaceId, avisado);
  return salio;
}

/** El WhatsApp del aviso de la meta: el motivo en una línea y el link al panel del Coordinador. */
export function textoDelAvisoDeMeta(motivo: string): string {
  return `⚠️ Coordinador: ${motivo}\nVer: ${linkDelCoordinador()}`;
}

/** Los avisos de siempre (caído, sin trabajo, trabado, necesita, aprobar en pantalla, quietas) de un negocio. */
async function revisarAvisosDelNegocio(workspaceId: string, ahora: Date): Promise<{ enviados: number }> {
  if (!(await avisosPrendidos(workspaceId))) return { enviados: 0 };
  const [situacion, estado] = await Promise.all([leerSituacion(workspaceId), leerEstadoDeAvisos(workspaceId)]);
  const calculados = calcularAvisos(situacion, ahora);

  // Un problema que ya no existe se olvida (si vuelve, se avisa de nuevo); lo del Coordinador (`coord:`) vence a las 24 horas.
  const vigentes = new Set(calculados.map((aviso) => aviso.clave));
  let cambio = false;
  for (const [clave, cuando] of Object.entries(estado.avisados)) {
    const viejo = !(ahora.getTime() - Date.parse(cuando) < 24 * MS_HORA);
    if ((clave.startsWith("auto:") && !vigentes.has(clave)) || (clave.startsWith("coord:") && viejo)) {
      delete estado.avisados[clave];
      cambio = true;
    }
  }

  let porAvisar = calculados.filter((aviso) => !yaSeAvisoDe(estado, aviso.clave, ahora));
  // Los técnicos son de Emanuel; sin su teléfono válido (o apagado), todo sigue yendo al dueño como antes.
  const sistemas = porAvisar.some((aviso) => esAvisoTecnico(aviso.tipo)) ? await destinoDeSistemas(workspaceId) : null;
  // ALERTAS: todo queda en la página (sin tocar lo ya abierto); con "solo urgentes", por WhatsApp salen solo las urgentes.
  const soloUrgentes = await soloUrgentesPrendido(workspaceId);
  for (const aviso of porAvisar) {
    const paraEmanuel = sistemas?.responsableId && esAvisoTecnico(aviso.tipo) ? { destinatarioId: sistemas.responsableId } : {};
    await registrarAlerta({ workspaceId, clave: aviso.clave, prioridad: aviso.prioridad, titulo: aviso.titulo, detalle: aviso.lineas.join("\n"), origen: ORIGEN_COORDINADOR, refrescar: false, ...paraEmanuel });
  }
  // Solo página (24-nov-2026, subida agotada): queda la alerta, no sale por WhatsApp a nadie; se anota como avisada.
  if (porAvisar.some((aviso) => aviso.soloPagina)) {
    for (const aviso of porAvisar) if (aviso.soloPagina) estado.avisados[aviso.clave] = ahora.toISOString();
    porAvisar = porAvisar.filter((aviso) => !aviso.soloPagina);
    cambio = true;
  }
  // Aprobaciones sin WhatsApp (23-nov-2026): con el interruptor apagado quedan solo en la página y se anotan como avisadas.
  if (porAvisar.some((aviso) => esAvisoDeAprobacion(aviso.tipo)) && !(await avisosDeAprobacionPrendidos(workspaceId))) {
    for (const aviso of porAvisar) {
      if (!esAvisoDeAprobacion(aviso.tipo)) continue;
      estado.avisados[aviso.clave] = ahora.toISOString();
      cambio = true;
    }
    porAvisar = porAvisar.filter((aviso) => !esAvisoDeAprobacion(aviso.tipo));
  }
  if (sistemas) {
    const tecnicos = porAvisar.filter((aviso) => esAvisoTecnico(aviso.tipo));
    porAvisar = porAvisar.filter((aviso) => !esAvisoTecnico(aviso.tipo));
    if (await avisarASistemas(workspaceId, sistemas.numero, tecnicos, estado, ahora)) cambio = true;
  }
  if (soloUrgentes) {
    for (const aviso of porAvisar) {
      if (aviso.prioridad === "URGENTE") continue;
      estado.avisados[aviso.clave] = ahora.toISOString();
      cambio = true;
    }
    porAvisar = porAvisar.filter((aviso) => aviso.prioridad === "URGENTE");
  }
  // Silencio de 9 p. m. a 7 a. m.: solo "Coordinador caído"; lo demás sale a las 7 a. m. si sigue igual.
  if (enSilencioDeAvisos(ahora)) porAvisar = porAvisar.filter((aviso) => aviso.tipo === "caido");
  if (!porAvisar.length) {
    if (cambio) await guardarEstadoDeAvisos(workspaceId, estado);
    return { enviados: 0 };
  }

  const texto = soloUrgentes ? armarMensajeUrgente(porAvisar) : armarMensaje(porAvisar);
  const envio = await enviarAlDueno(workspaceId, texto);
  if (envio.salio) {
    for (const aviso of porAvisar) {
      estado.avisados[aviso.clave] = ahora.toISOString();
      await marcarSalioPorWhatsApp(workspaceId, aviso.clave);
    }
  }
  anotarEnHistorial(estado, {
    cuando: ahora.toISOString(),
    tipo: porAvisar.map((aviso) => aviso.tipo).join("+"),
    texto,
    salio: envio.salio,
    motivo: envio.salio ? null : `no salió: ${envio.motivo}`,
  });
  await guardarEstadoDeAvisos(workspaceId, estado);
  return { enviados: envio.salio ? 1 : 0 };
}

/** Cuándo salió el último aviso de sesión muerta de un negocio (AppSetting, ISO). Uno por negocio, no por tarjeta. */
export const claveAvisoSesionMuerta = (workspaceId: string) => `tablero:avisos-dueno:sesion-muerta:${workspaceId}`;

/**
 * Sesiones muertas seguidas (9-dic-2026): si alguna tarjeta del negocio lleva MUERTES_PARA_AVISAR (3) o más muertes seguidas
 * (resultado.sesionesMuertas.seguidas, que cuenta el reloj al soltar el candado sin latido), le avisa a Alexander por WhatsApp con el
 * título y el motivo, y lo deja en la página de alertas. Como mucho 1 aviso cada 2 h por negocio, nunca de 9 p. m. a 7 a. m. y solo con
 * los avisos prendidos. Nunca lanza. Devuelve cuántos WhatsApp salieron (0 o 1).
 */
export async function revisarSesionesMuertas(workspaceId: string, ahora: Date = new Date()): Promise<number> {
  try {
    const tarjetas = await prisma.tarjetaTablero.findMany({
      where: {
        tablero: { workspaceId },
        borradoEn: null,
        estado: { in: ["APROBADO", "PLAN_APROBADO", "SUBIENDO", "PLANEANDO", "EN_CURSO"] },
        resultado: { path: ["sesionesMuertas", "seguidas"], gte: MUERTES_PARA_AVISAR },
      },
      select: { id: true, numero: true, titulo: true, resultado: true },
    });
    const peor = tarjetas
      .map((tarjeta) => ({ ...tarjeta, seguidas: sesionesMuertasSeguidas(tarjeta.resultado) }))
      .filter((tarjeta) => tarjeta.seguidas >= MUERTES_PARA_AVISAR)
      .sort((a, b) => b.seguidas - a.seguidas)[0];
    if (!peor) return 0;
    if (!(await avisosPrendidos(workspaceId))) return 0;
    const clave = claveAvisoSesionMuerta(workspaceId);
    const guardado = await prisma.appSetting.findUnique({ where: { key: clave }, select: { value: true } });
    const ultimo = guardado?.value ? new Date(guardado.value) : null;
    if (!debeAvisarSesionesMuertas(peor.seguidas, ultimo && !Number.isNaN(ultimo.getTime()) ? ultimo : null, ahora)) return 0;
    const texto = textoDelAvisoDeSesionMuerta({ titulo: tituloCorto(peor.titulo), seguidas: peor.seguidas, codigo: `T-${peor.numero}` });
    await registrarAlerta({
      workspaceId,
      clave: `coord:sesion-muerta:${peor.id}`,
      prioridad: "MEDIA",
      titulo: `T-${peor.numero}: la sesión se murió ${peor.seguidas} veces seguidas`,
      detalle: texto,
      origen: ORIGEN_COORDINADOR,
      refrescar: false,
    });
    const envio = await enviarAlDueno(workspaceId, texto);
    // Se anota el aviso aunque no salga el WhatsApp (queda en la página): no se reintenta cada minuto, tope 1 cada 2 h.
    await guardarAjuste(clave, ahora.toISOString());
    return envio.salio ? 1 : 0;
  } catch (error) {
    console.error("[avisos-al-dueno] no se pudo revisar las sesiones muertas", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}

/** La vuelta del reloj (cada minuto): revisa las sesiones muertas de cada negocio con tableros. Devuelve cuántos WhatsApp salieron. */
export async function revisarSesionesMuertasDeTodos(ahora: Date = new Date()): Promise<number> {
  const negocios = await prisma.tableroInteligente.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
  let salieron = 0;
  for (const { workspaceId } of negocios) salieron += await revisarSesionesMuertas(workspaceId, ahora);
  return salieron;
}

/** La vuelta del reloj (cada minuto): revisa cada negocio con tableros. Nunca lanza por un negocio. */
export async function revisarAvisosAlDueno(ahora = new Date()): Promise<{ enviados: number }> {
  const negocios = await prisma.tableroInteligente.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
  let enviados = 0;
  for (const { workspaceId } of negocios) {
    try {
      enviados += (await revisarNegocio(workspaceId, ahora)).enviados;
    } catch (error) {
      console.error("[avisos-al-dueno] no se pudo revisar el negocio", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { enviados };
}

/**
 * La clave del aviso del Coordinador. Con tipo "necesita" y la tarjeta de la que habla (30-oct-2026): `coord:necesita:<id>:<texto>`,
 * para que la alerta se cierre sola al responder o aprobar esa tarjeta (idDeTarjetaDeLaClave). Sin tarjeta, como antes.
 */
export function claveDelAvisoDelCoordinador(tipo: string, texto: string, tarjetaId?: string | null): string {
  const id = idDeTarjetaValido(tarjetaId);
  // Cupos sin usar (31-oct-2026): clave fija, porque el texto cambia cada minuto ("hace 12 min").
  if (tipo === "cupos") return "coord:cupos";
  // Prueba de arranque (10-dic-2026): un candado por tarjeta, sin importar el texto, para no repetir el aviso de la misma tarjeta.
  if (tipo === "arranque") return id ? `coord:arranque:${id}` : `coord:arranque:${texto}`;
  return tipo === "necesita" && id ? `coord:necesita:${id}:${texto}` : `coord:${tipo}:${texto}`;
}

/** El id tal cual si tiene forma de id de tarjeta (el mismo que después lee idDeTarjetaDeLaClave); null si no. */
function idDeTarjetaValido(tarjetaId: string | null | undefined): string | null {
  return tarjetaId && idDeTarjetaDeLaClave(`coord:necesita:${tarjetaId}:-`) === tarjetaId ? tarjetaId : null;
}

/** El WhatsApp de un urgente de una sola tarjeta: el mismo texto, pero la línea "Ver:" lleva a la tarjeta (máximo 3 líneas). */
export function conVerDeLaTarjeta(texto: string, tarjetaId: string): string {
  const sinVer = aTresLineas(texto, Number.MAX_SAFE_INTEGER)
    .split("\n")
    .filter((linea) => !/^\s*Ver:/i.test(linea));
  return [...sinVer.slice(0, MAXIMO_LINEAS - 1), `Ver: ${linkDeLaTarjeta(tarjetaId)}`].join("\n");
}

/**
 * Un aviso que manda el Coordinador (POST /api/trabajador/aviso): solo "limite", "necesita", "cupos" o "arranque"; otro tipo, o sin
 * tipo, se descarta sin error. Respeta interruptor, silencio y el "uno por problema cada 3 horas".
 * `tarjetaId` (opcional, 30-oct-2026): la tarjeta de la que habla, ya comprobada del negocio por quien llama.
 */
export async function registrarAvisoDelCoordinador(
  workspaceId: string,
  tipo: unknown,
  texto: string,
  ahora: Date = new Date(),
  tarjetaId: string | null = null,
): Promise<{ descartado?: true; apagado?: true; silenciado?: true; repetido?: true; salio?: boolean; motivo?: string | null; linea?: string; numero?: string }> {
  if (typeof tipo !== "string" || !(TIPOS_DEL_COORDINADOR as readonly string[]).includes(tipo)) return { descartado: true };
  if (!(await avisosPrendidos(workspaceId))) return { apagado: true };
  const clave = claveDelAvisoDelCoordinador(tipo, texto, tarjetaId);
  // ALERTAS: "limite" y "cupos" son de Tecnología (Media); "necesita" es Urgente solo si es por dinero, Meta Ads o una clave. Todo queda en la página.
  const prioridad = prioridadDelAviso(tipo as TipoDeAviso, texto);
  const titulo = tituloDelTexto(texto);
  const soloUrgentes = await soloUrgentesPrendido(workspaceId);
  // El límite de uso de Claude es técnico: va a Emanuel (si su teléfono sirve; si no, al dueño como antes).
  const sistemas = esAvisoTecnico(tipo as TipoDeAviso) ? await destinoDeSistemas(workspaceId) : null;
  const paraEmanuel = sistemas?.responsableId ? { destinatarioId: sistemas.responsableId } : {};
  if (enSilencioDeAvisos(ahora)) {
    await registrarAlerta({ workspaceId, clave, prioridad, titulo, detalle: texto, origen: ORIGEN_COORDINADOR, refrescar: false, ...paraEmanuel });
    return { silenciado: true };
  }
  const estado = await leerEstadoDeAvisos(workspaceId);
  if (yaSeAvisoDe(estado, clave, ahora)) return { repetido: true };
  await registrarAlerta({ workspaceId, clave, prioridad, titulo, detalle: texto, origen: ORIGEN_COORDINADOR, refrescar: false, ...paraEmanuel });
  // Cupos sin usar: solo a Emanuel, aunque esté prendido "solo urgentes"; sin su WhatsApp, queda solo en la página (nunca al dueño).
  // El límite (Media desde el 19-nov-2026) igual, para que no se pierda el de Emanuel; con "solo urgentes" apagado y sin
  // su WhatsApp sigue yendo al dueño como antes.
  if (tipo === "cupos" || (tipo === "limite" && (sistemas || soloUrgentes))) {
    const envio: ResultadoDelEnvio = sistemas
      ? await enviarDesdeAdmin(workspaceId, sistemas.numero, texto)
      : { salio: false, motivo: "Emanuel no tiene el WhatsApp de Sistemas: quedó solo en la página de alertas" };
    if (envio.salio) await marcarSalioPorWhatsApp(workspaceId, clave);
    // Si no salió por falta de destino, también se anota: no se reintenta cada minuto.
    if (envio.salio || !sistemas) estado.avisados[clave] = ahora.toISOString();
    anotarEnHistorial(estado, { cuando: ahora.toISOString(), tipo: `sistemas:${tipo}`, texto, salio: envio.salio, motivo: envio.salio ? null : `no salió a Emanuel: ${envio.motivo}` });
    await guardarEstadoDeAvisos(workspaceId, estado);
    return envio;
  }
  // Aprobaciones sin WhatsApp (23-nov-2026): plan listo, preguntas abiertas, una decisión, una clave o un acceso quedan solo
  // en la página. "Se deshizo una subida" (también "necesita") es de Tecnología y sigue su camino de siempre.
  if (tipo === "necesita" && !ES_UNA_SUBIDA_DESHECHA.test(texto) && !(await avisosDeAprobacionPrendidos(workspaceId))) {
    estado.avisados[clave] = ahora.toISOString();
    await guardarEstadoDeAvisos(workspaceId, estado);
    return { salio: false, motivo: "no salió: quedó en la página de alertas" };
  }
  if (soloUrgentes && prioridad !== "URGENTE") {
    // No sale por WhatsApp: se revisa en la página de alertas.
    estado.avisados[clave] = ahora.toISOString();
    await guardarEstadoDeAvisos(workspaceId, estado);
    return { salio: false, motivo: "no es urgente: quedó en la página de alertas" };
  }
  const textoComun = soloUrgentes ? textoDeVariasUrgentes([titulo]) : texto;
  // Un urgente de una sola tarjeta lleva a esa tarjeta, no a la lista de alertas.
  const tarjeta = idDeTarjetaValido(tarjetaId);
  const textoAviso = prioridad === "URGENTE" && tarjeta ? conVerDeLaTarjeta(textoComun, tarjeta) : textoComun;
  const envio = sistemas ? await enviarDesdeAdmin(workspaceId, sistemas.numero, textoAviso) : await enviarAlDueno(workspaceId, textoAviso);
  if (envio.salio) {
    estado.avisados[clave] = ahora.toISOString();
    await marcarSalioPorWhatsApp(workspaceId, clave);
  }
  anotarEnHistorial(estado, { cuando: ahora.toISOString(), tipo, texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
  await guardarEstadoDeAvisos(workspaceId, estado);
  return envio;
}

/** El botón "Mandar prueba": sale aunque el interruptor esté apagado o sea de noche (es a pedido del dueño). */
export async function mandarPruebaAlDueno(workspaceId: string, ahora: Date = new Date()): Promise<ResultadoDelEnvio> {
  const texto = `✅ Prueba de avisos de Sistemas: si lo lee, los avisos llegan bien.\nVer: ${linkDelCoordinador()}`;
  const envio = await enviarAlDueno(workspaceId, texto);
  const estado = await leerEstadoDeAvisos(workspaceId);
  anotarEnHistorial(estado, { cuando: ahora.toISOString(), tipo: "prueba", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
  await guardarEstadoDeAvisos(workspaceId, estado);
  return envio;
}

/** Lo que muestra la caja de Mi empresa → Claude (solo la ven el dueño o un administrador). */
export async function avisosParaLaPantalla(workspaceId: string) {
  const [activo, telefono, estado, sistemasActivo, sistemasTelefono] = await Promise.all([
    avisosPrendidos(workspaceId),
    telefonoGuardado(workspaceId),
    leerEstadoDeAvisos(workspaceId),
    sistemasPrendido(workspaceId),
    telefonoDeSistemasGuardado(workspaceId),
  ]);
  return { activo, telefono, ultimos: estado.historial, sistemas: { activo: sistemasActivo, telefono: sistemasTelefono } };
}
