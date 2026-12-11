/*
  REGLAS DEL TRABAJADOR Y DE LAS APROBACIONES del Tablero IA (fase 2, 20-oct-2026, spec aprobada por
  Alexander).

  Funciones puras, sin base ni Next (pruebas: npm run test:tableros). Las usan el servicio
  (tableros.ts y trabajador.ts), el MCP y la pantalla.

  El flujo de una tarjeta con repo (solo tipos con aprobación):
    POR_APROBAR --(aprobar tarea)--> APROBADO --(el Coordinador la toma)--> PLANEANDO --> PLAN_LISTO
    --(aprobar plan)--> PLAN_APROBADO --(la toma)--> EN_CURSO --> SUBIENDO --(la toma enseguida)--> HECHO.
    Si algo falla: ERROR con motivo.   Desde ERROR el dueño reintenta: vuelve a APROBADO (planear de nuevo)
    o a PLAN_APROBADO (construir de nuevo con el plan).

  Subir solo (21-oct-2026, decisión de Alexander: Planear -> Aprobar plan -> Hacer): EN_CURSO pasa
  directo a SUBIENDO pendiente si todo pasó, el Coordinador dice que sube solo (su interruptor
  `subirSolo` del repo) y la tarjeta no tiene zona protegida (destinoDelResultado). Si el
  interruptor está apagado o toca una zona que no esté en ZONAS_QUE_SUBEN_SOLAS, queda POR_REVISAR con la zona
  marcada y espera el sí final del dueño (momento 'subir'). El bot de ventas, Meta Ads, el libro V3 y los chats
  ya NO piden ese sí (24-oct-2026; chats, 26-oct-2026, ZONAS_QUE_SUBEN_SOLAS): suben solos, con pruebas extra y vigilancia de 30 minutos. Si el despliegue falla después
  de subir, el Coordinador hace revert del commit en main y la deja ERROR.
  CHATS y BOT_VENTAS nunca esperan el sí final (30-oct-2026): si la tarjeta construyó bien y no puede subir sola,
  pasa a ERROR con el motivo en una línea ("construido, no sube: ..."). 'revisar_de_nuevo' saca las que ya estaban
  esperando en POR_REVISAR.
  Un solo sí de verdad (1-nov-2026): ya no hay "sí final". Una tarjeta que compiló y pasó las pruebas sube sola aunque el
  Coordinador deje un motivo de dinero de Gestión o de supuesto de negocio (esperaPor). Solo espera en POR_REVISAR el
  gasto en Meta Ads, el dinero de una tarea que NADIE aprobó a mano (tareaAprobadaPorElDueno = false), lo que falla en
  la prueba extra de una zona (envío nuevo a clientes, simulación V3) y una migración destructiva.

  Lo que no se negocia:
  1. Las transiciones del Coordinador (PLANEANDO, PLAN_LISTO, EN_CURSO, POR_REVISAR, SUBIENDO, HECHO,
     ERROR) solo las hace el Coordinador, con su clave (API /api/trabajador/tablero). Nadie las pone
     moviendo el estado.
  2. Aprobar es su propia acción con tres momentos: 'tarea', 'plan' y 'subir'. Cada aprobación deja en
     el historial quién (nombre y userId), el momento, por dónde ('pantalla' o 'voz') y el texto de
     confirmación.
  3. Por el MCP (via 'voz') se aprueba solo si la persona lo dijo explícitamente: el texto tiene que
     decir "sí" y "apruebo". Las tarjetas con zona protegida se aprueban solo por el dueño; las de bot de
     ventas, Meta Ads, libro V3 y chats también se aprueban por voz (ZONAS_QUE_SUBEN_SOLAS). Para que el
     Coordinador TOME una tarjeta con zona (laAprobacionDejaArrancar = el filtro SQL de /tomar): la voz cuenta igual
     que la pantalla si las zonas son CHATS, BOT_VENTAS y/o LIBRO_V3 (31-oct-2026, reemplaza la regla del 28-oct que
     pedía la pantalla para LIBRO_V3); con META_ADS se vuelve a aprobar en la pantalla (y queda una alerta).
  4. El sí final ('subir') lo da solo el DUEÑO del negocio (SI_FINAL_SOLO_DUENO), y solo si el
     Coordinador dijo que todo pasó (resultado.paso = true). Hoy solo hace falta para las tarjetas sin zona de un
     repo con `subirSolo` apagado, las de Libro V3, el gasto en Meta Ads y las que ya estaban POR_REVISAR (las de
     CHATS y BOT_VENTAS ya no esperan: suben o quedan en ERROR).
  4b. EXCEPCIÓN DE PRUEBA (30-oct-2026, decisión del dueño): un aprobador con alcance SISTEMAS (Emanuel) aprueba la tarea,
     el plan y TAMBIÉN el sí final, pero solo de tarjetas de Tecnología (CRM Ventas, Gestión, CRM Marketplace, Coordinador,
     General), nunca las que tocan dinero de Gestión o Meta Ads (vetoDeSistemas) ni las de zona protegida, y solo hasta el
     29-nov-2026 (PRUEBA_SISTEMAS_HASTA). Pasada la fecha vuelve a valer lo de antes sin que nadie lo toque.
  5. Un aprobador (AprobadorTablero) con alcance DESARROLLO aprueba la tarea y el plan solo de
     tarjetas con repo de desarrollo (gestion, aizencrm); con alcance TODO, cualquiera.
  6. La zona protegida se puede PONER desde el MCP (y la pone el Coordinador si el cambio toca una de
     esas rutas), pero quitarla lo hace solo el dueño en la pantalla.
  7. Por el MCP, una tarjeta PLAN_LISTO o ERROR se borra solo si el dueño lo pidió por voz: texto con
     "sí" y "borrar" (textoDeConfirmacionParaBorrar) y la cuenta de la clave es la dueña. Las que tiene
     el Coordinador en la mano y las de zona protegida no se borran (puedeBorrarTarjeta en reglas.ts).
  8. HECHO A MANO (22-oct-2026): cuando un cambio se termina por fuera del Coordinador, el dueño marca
     la tarjeta con repo HECHO desde ERROR, FALLIDO o POR_REVISAR (puedeMarcarHechoAMano): nota
     obligatoria, commit opcional, y por voz el texto "sí, márcala hecha" con la clave de la cuenta
     dueña. Nunca mientras el Coordinador la tiene. Queda en el historial (registroDeHechoAMano). La
     regla general no cambia: en el camino normal el HECHO lo pone solo el Coordinador.
     Desde el 3-nov-2026 también lo hace Emanuel (el aprobador con alcance SISTEMAS), igual que el dueño
     e incluidas las tarjetas de dinero de Gestión; queda marcado en el historial (porSistemas).
*/

import {
  COMO_MARCAR_HECHO_A_MANO,
  type EstadoTarjetaTablero,
  type OrigenCambio,
  type Veredicto,
  claveDeNombre,
  codigoDeTarjeta,
  estaTrabajando,
  sePuedeMarcarHechoAMano,
} from "./reglas";
import { type AreaDeAlerta, leerAreaDeAlerta, tocaDineroOMetaAds } from "@/features/alertas/dominio/reglas";
import { type ModelosDelResultado, esLinkDeSesion, modelosDeEntrada } from "./modelos-del-coordinador";
import { archivosDeEntrada, migracionDestructivaDeEntrada, porQueElPlanEsperaTuSi, porQueLaTareaEsperaTuSi } from "./reglas-riesgo";
import { COMO_REGLA_FEATURES, FEATURES_AUTO_APROBAR, TABLERO_DE_FEATURES_ID, TARJETA_AREA_FEATURES_ID, VIA_REGLA_FEATURES } from "./reglas-features";

/* ───────────────────────────────────────────────────────────────────── repos ── */

/** Los repositorios en que trabaja el Coordinador (lista fija: sumar uno es cambiar el código). */
export const REPOS_DEL_TRABAJADOR = ["gestion", "aizencrm"] as const;
export type RepoDelTrabajador = (typeof REPOS_DEL_TRABAJADOR)[number];

export const NOMBRE_DEL_REPO: Record<RepoDelTrabajador, string> = {
  gestion: "Gestión",
  aizencrm: "AizenCRM",
};

/** Los repos "de desarrollo": los que puede aprobar un aprobador con alcance DESARROLLO. */
export const REPOS_DE_DESARROLLO: readonly RepoDelTrabajador[] = ["gestion", "aizencrm"];

export function esRepo(valor: unknown): valor is RepoDelTrabajador {
  return typeof valor === "string" && (REPOS_DEL_TRABAJADOR as readonly string[]).includes(valor);
}

/** repo como lo mandan: clave de la lista, "" / null para quitarlo, undefined si no vino. */
export function repoDeEntrada(valor: unknown): RepoDelTrabajador | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null || (typeof valor === "string" && valor.trim() === "")) return null;
  const limpio = typeof valor === "string" ? claveDeNombre(valor) : valor;
  if (!esRepo(limpio)) {
    throw new Error(`Ese repo no existe. Van: ${REPOS_DEL_TRABAJADOR.join(", ")}.`);
  }
  return limpio;
}

/* ───────────────────────────────────────────────────────────────────── zonas protegidas ── */

/** CHATS (21-oct-2026): envío y recepción de WhatsApp, Evolution API, webhooks y la bandeja de las asesoras. */
export const ZONAS_PROTEGIDAS = ["META_ADS", "BOT_VENTAS", "LIBRO_V3", "CHATS"] as const;
export type ZonaProtegida = (typeof ZONAS_PROTEGIDAS)[number];

export const NOMBRE_DE_LA_ZONA: Record<ZonaProtegida, string> = {
  META_ADS: "Meta Ads",
  BOT_VENTAS: "Bot de ventas",
  LIBRO_V3: "Libro V3",
  CHATS: "Chats",
};

/**
 * Zonas que suben solas (decisión del dueño, 24-oct-2026, por voz: "que sea igual que las otras"): si compiló y
 * pasó las pruebas, la tarjeta pasa a SUBIENDO sin el sí final. CHATS se sumó el 26-oct-2026 (Coordinador de
 * Sistemas autónomo, parte 2): sube sola solo con la confirmación de que no manda mensajes nuevos a clientes; cualquier
 * envío nuevo en sus archivos la deja esperando el sí. Es la lista que lee todo lo
 * demás (destino del resultado, aprobación por voz, el Coordinador): se agrega una zona en un solo lugar.
 * META_ADS tiene una excepción: lo que gasta plata (presupuesto, prender, crear) sigue pidiendo el sí.
 */
export const ZONAS_QUE_SUBEN_SOLAS: readonly ZonaProtegida[] = ["BOT_VENTAS", "META_ADS", "LIBRO_V3", "CHATS"];

/** De estas zonas, las que TODAVÍA piden el sí final del dueño (las que no están en ZONAS_QUE_SUBEN_SOLAS). */
export function zonasQuePidenTuSi(zonas: readonly string[]): string[] {
  return zonas.filter((zona) => !(ZONAS_QUE_SUBEN_SOLAS as readonly string[]).includes(zona));
}

/**
 * Zonas que ARRANCAN solas (regla del dueño, 25-oct-2026): su tarea y su plan se aprueban solos y el Coordinador las
 * toma sin esperar el sí de la pantalla. La subida no cambia (ZONAS_QUE_SUBEN_SOLAS, pruebas y vigilancia de 30 min).
 * META_ADS y LIBRO_V3 no están: su tarea sigue esperando el sí del dueño.
 */
export const ZONAS_QUE_ARRANCAN_SOLAS: readonly ZonaProtegida[] = ["CHATS", "BOT_VENTAS"];

/** De estas zonas, las que NO arrancan solas (vacío = todas arrancan solas, o no hay zona). */
export function zonasQueNoArrancanSolas(zonas: readonly string[]): string[] {
  return zonas.filter((zona) => !(ZONAS_QUE_ARRANCAN_SOLAS as readonly string[]).includes(zona));
}

/**
 * Vías con las que una tarjeta de zona SOLO CHATS / BOT_VENTAS arranca (regla del dueño 28-oct-2026): la automática (25-oct)
 * y la voz cuentan igual que la pantalla. LIBRO_V3 y META_ADS siguen pidiendo la pantalla: la voz no basta.
 */
export const VIAS_QUE_ARRANCAN_ZONAS_SOLAS = ["automatica", "voz"] as const;

/**
 * Zonas en que la aprobación POR VOZ basta para que el Coordinador tome y suba la tarjeta (decisión del dueño, 31-oct-2026:
 * "Libro V3 y bot de ventas se aprueban solo por voz", reemplaza la regla del 28-oct). LIBRO_V3 no arranca sola (sin
 * aprobación automática): necesita la voz o la pantalla. META_ADS sigue pidiendo la pantalla.
 */
export const ZONAS_QUE_ARRANCAN_POR_VOZ: readonly ZonaProtegida[] = ["CHATS", "BOT_VENTAS", "LIBRO_V3"];

/** Cuántas tarjetas madre se miran hacia arriba cuando una aprobación heredada no trae vía (SQL y TS usan el mismo tope). */
export const NIVELES_DE_HERENCIA_DE_LA_VIA = 3;

/** La vía escrita en el `despues` de una aprobación ('' si no tiene). */
export function viaDeUnaAprobacion(despues: unknown): string {
  const via = despues && typeof despues === "object" && !Array.isArray(despues) ? (despues as { via?: unknown }).via : undefined;
  return typeof via === "string" ? via : "";
}

/** La tarjeta madre de la que una aprobación se heredó (`despues.heredadaDe`), o null. */
export function madreDeUnaAprobacionHeredada(despues: unknown): string | null {
  const madre = despues && typeof despues === "object" && !Array.isArray(despues) ? (despues as { heredadaDe?: unknown }).heredadaDe : undefined;
  return typeof madre === "string" && madre ? madre : null;
}

/**
 * La vía de la última aprobación vigente de la tarjeta (la misma regla que VIA_DE_LA_ULTIMA_APROBACION en sql-trabajador.ts):
 * si esa aprobación no trae vía pero se heredó de una madre (`heredadaDe`), se usa la vía de la última aprobación vigente
 * de la madre, hasta NIVELES_DE_HERENCIA_DE_LA_VIA niveles. '' si no hay. `ultimaAprobacion(id)` devuelve el `despues` de la
 * última aprobación NO deshecha de esa tarjeta (o null).
 */
export async function viaConHerencia(tarjetaId: string, ultimaAprobacion: (id: string) => Promise<unknown>): Promise<string> {
  const vistas = new Set<string>();
  let id: string | null = tarjetaId;
  for (let nivel = 0; nivel <= NIVELES_DE_HERENCIA_DE_LA_VIA && id && !vistas.has(id); nivel += 1) {
    vistas.add(id);
    const despues = await ultimaAprobacion(id);
    const via = viaDeUnaAprobacion(despues);
    if (via) return via;
    id = madreDeUnaAprobacionHeredada(despues);
  }
  return "";
}

/**
 * ¿La última aprobación vigente de la tarjeta (o la de su madre, si se heredó) es la de la regla Features? (23-nov-2026)
 * Misma herencia que viaConHerencia y que el SQL (viaVigenteSql con el campo `regla`).
 */
export async function esReglaFeaturesConHerencia(tarjetaId: string, ultimaAprobacion: (id: string) => Promise<unknown>): Promise<boolean> {
  const vistas = new Set<string>();
  let id: string | null = tarjetaId;
  for (let nivel = 0; nivel <= NIVELES_DE_HERENCIA_DE_LA_VIA && id && !vistas.has(id); nivel += 1) {
    vistas.add(id);
    const despues = await ultimaAprobacion(id);
    const regla = despues && typeof despues === "object" && !Array.isArray(despues) ? (despues as { regla?: unknown }).regla : undefined;
    if (typeof regla === "string" && regla) return regla === COMO_REGLA_FEATURES;
    id = madreDeUnaAprobacionHeredada(despues);
  }
  return false;
}

/** De estas zonas, las que la voz NO destraba (vacío = la voz basta). */
export function zonasQueNoArrancanPorVoz(zonas: readonly string[]): string[] {
  return zonas.filter((zona) => !(ZONAS_QUE_ARRANCAN_POR_VOZ as readonly string[]).includes(zona));
}

/**
 * ¿La última aprobación deja que el Coordinador tome esta tarjeta? Es la MISMA regla que el filtro de /candidatas y
 * /tomar (condicionDeLaVia en sql-trabajador.ts): sin zona, siempre; en la pantalla, siempre; por voz, si sus zonas son
 * de ZONAS_QUE_ARRANCAN_POR_VOZ (CHATS, BOT_VENTAS, LIBRO_V3, 31-oct-2026); automática, solo CHATS y/o BOT_VENTAS;
 * con META_ADS, solo en la pantalla.
 */
export function laAprobacionDejaArrancar(zonas: readonly string[], via: string | null | undefined): boolean {
  if (!zonas.length || via === "pantalla") return true;
  // Regla Features (23-nov-2026): la aprobación automática 'regla-features' deja arrancar en todas las zonas.
  if (via === VIA_REGLA_FEATURES && FEATURES_AUTO_APROBAR) return true;
  if (via === "voz") return zonasQueNoArrancanPorVoz(zonas).length === 0;
  if (zonasQueNoArrancanSolas(zonas).length) return false;
  return (VIAS_QUE_ARRANCAN_ZONAS_SOLAS as readonly string[]).includes(via ?? "");
}

/**
 * Las zonas por las que una tarjeta aprobada espera la pantalla ([] = la vía alcanza). Por voz, solo las que la voz no
 * destraba (META_ADS); por otra vía, las que no arrancan solas; si no se sabe cuáles, todas las de la tarjeta.
 */
export function zonasQueEsperanLaPantalla(zonas: readonly string[], via: string | null | undefined): string[] {
  if (laAprobacionDejaArrancar(zonas, via)) return [];
  const faltan = via === "voz" ? zonasQueNoArrancanPorVoz(zonas) : zonasQueNoArrancanSolas(zonas);
  return faltan.length ? faltan : [...zonas];
}

const COMO_SE_APROBO: Record<string, string> = { voz: "por voz", automatica: "automáticamente", pantalla: "en pantalla" };

/** "«Título» está aprobada por voz pero toca Libro V3: apruébala en pantalla para que arranque" (alerta y ficha). */
export function textoDeAprobarEnPantalla(titulo: string, zonas: readonly string[], via: string | null | undefined): string {
  const nombres = zonas.map((zona) => (esZona(zona) ? NOMBRE_DE_LA_ZONA[zona] : zona)).join(", ");
  const como = COMO_SE_APROBO[via ?? ""] ?? "por otra vía";
  return `«${titulo.trim()}» está aprobada ${como} pero toca ${nombres}: apruébala en pantalla para que arranque`;
}

export function esZona(valor: unknown): valor is ZonaProtegida {
  return typeof valor === "string" && (ZONAS_PROTEGIDAS as readonly string[]).includes(valor);
}

/** Lista de zonas (sin repetir, en el orden de la lista fija), [] para ninguna, undefined si no vino. */
export function zonasDeEntrada(valor: unknown): ZonaProtegida[] | undefined {
  if (valor === undefined) return undefined;
  if (valor === null) return [];
  const lista = Array.isArray(valor) ? valor : [valor];
  const pedidas = new Set<string>();
  for (const zona of lista) {
    const limpia = typeof zona === "string" ? zona.trim().toUpperCase() : zona;
    if (limpia === "") continue;
    if (!esZona(limpia)) throw new Error(`Esa zona protegida no existe. Van: ${ZONAS_PROTEGIDAS.join(", ")}.`);
    pedidas.add(limpia);
  }
  return ZONAS_PROTEGIDAS.filter((zona) => pedidas.has(zona));
}

/** Une dos listas de zonas (para el Coordinador y el MCP, que solo pueden agregar). */
export function unirZonas(a: readonly string[], b: readonly string[]): ZonaProtegida[] {
  const todas = new Set([...a, ...b]);
  return ZONAS_PROTEGIDAS.filter((zona) => todas.has(zona));
}

/**
 * ¿Se puede pasar de `antes` a `despues`? Agregar siempre se puede; quitar, solo el dueño en la pantalla.
 */
export function puedeCambiarZonas(
  origen: OrigenCambio,
  antes: readonly string[],
  despues: readonly string[],
  esDueno: boolean,
): Veredicto {
  const quitadas = antes.filter((zona) => !despues.includes(zona));
  if (!quitadas.length) return null;
  if (origen !== "PANTALLA" || !esDueno) {
    return `La zona protegida (${quitadas.join(", ")}) la quita solo el dueño en la pantalla. Se puede agregar, no quitar.`;
  }
  return null;
}

/* ───────────────────────────────────────────────────────────────────── orden de la fila ── */

/** El título empieza con URGENTE (sin importar mayúsculas). Lo usan esta regla y los avisos al equipo (avisos-al-equipo.ts). */
export const EMPIEZA_URGENTE = /^\s*urgente\b/i;

/** ¿La tarjeta es urgente? El campo `urgente` (botón, MCP) o el título que empieza con URGENTE. */
export const esUrgente = (tarjeta: { urgente?: boolean | null; titulo: string }) => Boolean(tarjeta.urgente) || EMPIEZA_URGENTE.test(tarjeta.titulo);

/** Lo que adelanta una tarjeta al nivel 0 además de URGENTE (31-oct-2026, otra tarjeta): PRIORIDAD en MAYÚSCULAS en el título o el detalle. */
export const PALABRA_DE_PRIORIDAD = "PRIORIDAD";

/** Zonas que cuentan como ventas y chats de las asesoras (nivel 1). */
export const ZONAS_DE_VENTAS_Y_CHATS = ["CHATS", "BOT_VENTAS"] as const;

/**
 * Las palabras de la fila, en un solo lugar: de aquí salen prioridadDeLaFila y su CASE de SQL (PRIORIDAD_DE_LA_FILA en
 * sql-trabajador.ts). En minúsculas y sin tildes; se comparan como palabras enteras, con o sin tilde.
 */
export const PALABRAS_DE_LA_FILA = {
  /** El nombre del tablero (nivel 1). */
  tableroDeVentas: ["venta", "ventas"],
  /** El título: chats de las asesoras (nivel 1). */
  chats: ["chat", "chats", "conversacion", "conversaciones", "asesora", "asesoras"],
  /** El título de una tarjeta del repo gestion: dinero (nivel 2). */
  dineroDeGestion: ["venta", "ventas", "abono", "abonos", "gasto", "gastos", "nomina", "nominas", "comision", "comisiones", "cuenta", "cuentas"],
} as const;

/** El repo de Gestión (nivel 2). */
export const REPO_DE_GESTION: RepoDelTrabajador = "gestion";

/** Minúsculas y sin tildes. */
const sinTildes = (texto: string) => texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ¿El texto trae alguna de las palabras, entera? ("venta" no coincide con "ventana"; "NÓMINA" y "nomina" sí). */
export function tieneAlgunaPalabra(texto: string | null | undefined, palabras: readonly string[]): boolean {
  if (!texto || !palabras.length) return false;
  return new RegExp(`(^|[^a-z0-9])(${palabras.join("|")})($|[^a-z0-9])`).test(sinTildes(texto));
}

/**
 * La prioridad de la tarjeta (21-nov-2026, columna `prioridad`, texto: sin tipo nuevo en la base), de la más importante a la
 * menos. Su posición en la lista es su nivel en la fila (URGENTE = 0 ... BAJA = 3). Sin prioridad cuenta como MEDIA.
 */
export const PRIORIDADES = ["URGENTE", "ALTA", "MEDIA", "BAJA"] as const;
export type Prioridad = (typeof PRIORIDADES)[number];
export const PRIORIDAD_POR_DEFECTO: Prioridad = "MEDIA";

/** Cómo se lee cada prioridad en la pantalla. */
export const NOMBRE_DE_PRIORIDAD: Record<Prioridad, string> = { URGENTE: "Urgente", ALTA: "Alta", MEDIA: "Media", BAJA: "Baja" };

export function esPrioridad(valor: unknown): valor is Prioridad {
  return typeof valor === "string" && (PRIORIDADES as readonly string[]).includes(valor);
}

/** La prioridad que llega del MCP o de la pantalla ("alta", " Baja ", "urgente"): en MAYÚSCULAS y sin tildes; null si no es una de las 4. */
export function prioridadDeEntrada(valor: unknown): Prioridad | null {
  if (typeof valor !== "string") return null;
  const limpia = valor.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
  return esPrioridad(limpia) ? limpia : null;
}

/** El nivel (0 a 3) de la prioridad guardada; lo que no es una de las 4 cuenta como MEDIA. */
export function nivelDePrioridad(valor: string | null | undefined): 0 | 1 | 2 | 3 {
  const indice = (PRIORIDADES as readonly string[]).indexOf(valor ?? "");
  return (indice >= 0 ? indice : PRIORIDADES.indexOf(PRIORIDAD_POR_DEFECTO)) as 0 | 1 | 2 | 3;
}

/** ¿La tarjeta tiene la marca urgente? Campo `urgente`, título que empieza con URGENTE o PRIORIDAD en MAYÚSCULAS en el título o el detalle. */
export function tieneMarcaUrgente(tarjeta: { urgente?: boolean | null; titulo: string; detalle?: string | null }): boolean {
  return esUrgente(tarjeta) || tarjeta.titulo.includes(PALABRA_DE_PRIORIDAD) || (tarjeta.detalle ?? "").includes(PALABRA_DE_PRIORIDAD);
}

/** La prioridad con que cuenta la tarjeta: URGENTE si tiene la marca urgente; si no, la del campo (MEDIA si no trae). */
export function prioridadEfectiva(tarjeta: { urgente?: boolean | null; titulo: string; detalle?: string | null; prioridad?: string | null }): Prioridad {
  return PRIORIDADES[tieneMarcaUrgente(tarjeta) ? 0 : nivelDePrioridad(tarjeta.prioridad)];
}

/** Lo que se mira de una tarjeta para su lugar en la fila. */
export type TarjetaParaLaFila = {
  titulo: string;
  detalle?: string | null;
  urgente?: boolean | null;
  /** URGENTE | ALTA | MEDIA | BAJA (sin dato, MEDIA). */
  prioridad?: string | null;
  repo?: string | null;
  zonaProtegida?: readonly string[] | null;
  /** El nombre del tablero de la tarjeta. */
  tablero?: string | null;
};

/**
 * El nivel de la tarjeta en la fila del Coordinador (21-nov-2026), de menor a mayor: 0 = Urgente, 1 = Alta, 2 = Media,
 * 3 = Baja (prioridadEfectiva: la marca urgente cuenta como Urgente aunque el campo diga otra cosa). Es el número que va
 * en `prioridad` de /candidatas: el Coordinador ordena por él antes que por cualquier otra cosa.
 * Es la MISMA regla que PRIORIDAD_DE_LA_FILA (sql-trabajador.ts), con que /tomar escoge. Antes van las SUBIENDO.
 */
export function prioridadDeLaFila(tarjeta: TarjetaParaLaFila): 0 | 1 | 2 | 3 {
  return nivelDePrioridad(prioridadEfectiva(tarjeta));
}

/**
 * El desempate dentro de un mismo nivel (el orden automático del 31-oct-2026), de menor a mayor:
 *   0 = ventas y chats de las asesoras: el tablero se llama Ventas, el título dice chat, conversación o asesora, o la zona es
 *       CHATS o BOT_VENTAS;
 *   1 = dinero de Gestión: repo gestion y el título dice venta, abono, gasto, nómina, comisión o cuenta;
 *   2 = lo demás.
 * Es la MISMA regla que CATEGORIA_DE_LA_FILA (sql-trabajador.ts). Después de esto va la más vieja.
 */
export function categoriaDeLaFila(tarjeta: TarjetaParaLaFila): 0 | 1 | 2 {
  const zonas = tarjeta.zonaProtegida ?? [];
  if (
    tieneAlgunaPalabra(tarjeta.tablero, PALABRAS_DE_LA_FILA.tableroDeVentas) ||
    tieneAlgunaPalabra(tarjeta.titulo, PALABRAS_DE_LA_FILA.chats) ||
    zonas.some((zona) => (ZONAS_DE_VENTAS_Y_CHATS as readonly string[]).includes(zona))
  ) {
    return 0;
  }
  if (tarjeta.repo === REPO_DE_GESTION && tieneAlgunaPalabra(tarjeta.titulo, PALABRAS_DE_LA_FILA.dineroDeGestion)) return 1;
  return 2;
}

/* ───────────────────────────────────────────────────────────────────── tiempos y candado ── */

export type EtapaDelTrabajador = "planear" | "construir" | "subir";

/**
 * Tope de cada etapa (minutos). Pasado el tope, la tarjeta pasa a ERROR ("se pasó del tiempo"). Subir
 * tiene 80: el CI de AizenCRM tarda hasta 20, la versión hasta 8, tiene que alcanzar para deshacer y, en las zonas
 * que suben solas, la vigilancia de 30 minutos va dentro de la misma etapa (24-oct-2026).
 */
export const MINUTOS_POR_ETAPA: Record<EtapaDelTrabajador, number> = { planear: 20, construir: 90, subir: 80 };

/**
 * Dónde construye el Coordinador (25-oct-2026): en aizen1 o en la nube (`claude --cloud`). "orquestador" (1-nov-2026): la
 * tarjeta la organiza la sesión fija del proyecto (repos.<x>.nube.orquestador), que puede llevar varias a la vez.
 */
export type LugarDeConstruccion = "aizen1" | "nube" | "orquestador";

/** Los lugares que se construyen en una sesión de Claude en la nube: guardan el link de la sesión y sus segundos. */
const esLugarDeLaNube = (lugar: LugarDeConstruccion | null | undefined) => lugar === "nube" || lugar === "orquestador";

/** El lugar que manda el Coordinador, limpio: solo los conocidos. */
function lugarDeEntrada(valor: unknown): LugarDeConstruccion | null {
  return valor === "nube" || valor === "aizen1" || valor === "orquestador" ? valor : null;
}

/** Construir en la nube tiene 180 minutos (en aizen1 siguen siendo 90): la sesión tarda más y luego se verifica en aizen1. */
export const MINUTOS_PARA_CONSTRUIR_EN_LA_NUBE = 180;

/** Con el modo orquestador (1-nov-2026) construir tiene 24 horas: la sesión del proyecto organiza varias tarjetas a la vez. */
export const MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR = 1440;

/** El tope de una etapa en minutos. Solo construir cambia, y solo si el latido dijo que se construye en la nube o en el orquestador. */
export function topeDeLaEtapa(etapa: EtapaDelTrabajador, lugar?: LugarDeConstruccion | null): number {
  if (etapa !== "construir") return MINUTOS_POR_ETAPA[etapa];
  if (lugar === "orquestador") return MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR;
  if (lugar === "nube") return MINUTOS_PARA_CONSTRUIR_EN_LA_NUBE;
  return MINUTOS_POR_ETAPA.construir;
}

/**
 * Sin latido, el candado vence a los 10 minutos (así un Coordinador que se apagó se nota pronto). Cada
 * latido lo corre otros 10 minutos, nunca más allá del tope de la etapa. Es la misma cifra de la regla
 * `candadoSinLatido` (9-dic-2026): el candado y la regla dicen lo mismo.
 */
export const MINUTOS_DE_GRACIA_DEL_LATIDO = 10;
/** Minutos sin latido tras los que el reloj del CRM suelta la tarjeta (no espera a que el Coordinador pida /tomar). */
export const MINUTOS_SIN_LATIDO = 10;

/** Qué etapa empieza cuando el Coordinador toma una tarjeta en ese estado, y a qué estado pasa. */
export const AL_TOMAR: Partial<Record<EstadoTarjetaTablero, { etapa: EtapaDelTrabajador; a: EstadoTarjetaTablero }>> = {
  APROBADO: { etapa: "planear", a: "PLANEANDO" },
  PLAN_APROBADO: { etapa: "construir", a: "EN_CURSO" },
  // SUBIENDO "pendiente" (sin trabajoVenceEn) = el dueño dio el sí final (o el Coordinador la construyó y
  // sube sola) y nadie la tomó todavía. /tomar la elige antes que cualquier otra.
  SUBIENDO: { etapa: "subir", a: "SUBIENDO" },
};

export const ETAPA_DEL_ESTADO: Partial<Record<EstadoTarjetaTablero, EtapaDelTrabajador>> = {
  PLANEANDO: "planear",
  EN_CURSO: "construir",
  SUBIENDO: "subir",
};

const MINUTO = 60_000;

/**
 * El vencimiento del candado: ahora + gracia, sin pasar del tope de la etapa contado desde que la tomó.
 * `lugar` = "nube" u "orquestador" solo importa al construir (180 min o 24 h en vez de 90).
 */
export function vencimientoDelCandado(etapa: EtapaDelTrabajador, iniciadoEn: Date, ahora: Date, lugar?: LugarDeConstruccion | null): Date {
  const tope = iniciadoEn.getTime() + topeDeLaEtapa(etapa, lugar) * MINUTO;
  return new Date(Math.min(ahora.getTime() + MINUTOS_DE_GRACIA_DEL_LATIDO * MINUTO, tope));
}

/**
 * ¿El candado de esta tarjeta se suelta por falta de latido? (9-dic-2026) Es verdad si está PLANEANDO, EN_CURSO o SUBIENDO, tiene
 * candado y ya pasaron MINUTOS_SIN_LATIDO desde el último latido (o desde que se tomó, si nunca latió), siempre que eso pase ANTES
 * del tope de su etapa. Pasado el tope no es "sesión muerta": sigue la regla de siempre (ERROR por tiempo agotado).
 */
export function candadoSinLatido(
  tarjeta: {
    estado: string;
    trabajoVenceEn?: Date | null;
    trabajoIniciadoEn?: Date | null;
    ultimoLatidoEn?: Date | null;
    resultado?: unknown;
  },
  ahora: Date,
): boolean {
  const etapa = ETAPA_DEL_ESTADO[tarjeta.estado as EstadoTarjetaTablero];
  if (!etapa || !tarjeta.trabajoVenceEn || !tarjeta.trabajoIniciadoEn) return false;
  const iniciado = tarjeta.trabajoIniciadoEn.getTime();
  const ultimo = Math.max(iniciado, tarjeta.ultimoLatidoEn?.getTime() ?? 0);
  const sinLatidoDesde = ultimo + MINUTOS_SIN_LATIDO * MINUTO;
  if (ahora.getTime() < sinLatidoDesde) return false;
  const construccion = tarjeta.resultado && typeof tarjeta.resultado === "object" ? (tarjeta.resultado as { construccion?: { lugar?: unknown } }).construccion : null;
  const lugar = construccion?.lugar === "nube" || construccion?.lugar === "orquestador" ? construccion.lugar : null;
  const tope = iniciado + topeDeLaEtapa(etapa, etapa === "construir" ? lugar : null) * MINUTO;
  return sinLatidoDesde < tope;
}

/**
 * ¿Se acepta el latido de esta sesión? Devuelve null si sí, o el motivo (la ruta contesta 409 y el Coordinador corta esa sesión):
 * la tarjeta ya se soltó o no tiene candado, el candado venció, pasaron MINUTOS_SIN_LATIDO sin latido (el reloj la suelta) o
 * `tomadaEn` (cuándo la tomó la sesión que late) no es la toma de hoy: otra sesión la tiene. Sin `tomadaEn` (Coordinador viejo) no se compara.
 */
export function motivoDeRechazoDelLatido(
  tarjeta: Parameters<typeof candadoSinLatido>[0],
  ahora: Date,
  tomadaEn?: unknown,
): string | null {
  const etapa = ETAPA_DEL_ESTADO[tarjeta.estado as EstadoTarjetaTablero];
  if (!etapa || !tarjeta.trabajoVenceEn || tarjeta.trabajoVenceEn.getTime() <= ahora.getTime() || !tarjeta.trabajoIniciadoEn) {
    return "El candado de esta tarjeta ya venció o se soltó: corta la sesión (otra sesión la puede tomar).";
  }
  const toma = typeof tomadaEn === "string" ? new Date(tomadaEn) : null;
  if (toma && !Number.isNaN(toma.getTime()) && toma.getTime() !== tarjeta.trabajoIniciadoEn.getTime()) {
    return "Otra sesión tiene esta tarjeta: corta la sesión.";
  }
  if (candadoSinLatido(tarjeta, ahora)) return "Esta sesión estuvo mucho tiempo sin latido: la tarjeta vuelve a la fila. Corta la sesión.";
  return null;
}

/* ── sesiones muertas seguidas (9-dic-2026) ── */

/** Desde cuántas muertes seguidas de la misma tarjeta se le avisa a Alexander. */
export const MUERTES_PARA_AVISAR = 3;
/** Mínimo de horas entre dos avisos de sesión muerta (por negocio). */
export const HORAS_ENTRE_AVISOS_DE_SESION_MUERTA = 2;
/** La marca de causa externa: el Coordinador de hoy (diagnostico.mjs) tampoco la cuenta como intento real. */
export const CAUSA_DE_SESION_MUERTA = `[causa externa] sesión muerta: sin latido hace ${MINUTOS_SIN_LATIDO} min; vuelve a la fila (no cuenta)`;
/** La línea del historial de la tarjeta cuando el reloj suelta una sesión muerta. */
export const NOTA_DE_SESION_MUERTA = `sesión muerta: sin latido hace ${MINUTOS_SIN_LATIDO} min; vuelve a la fila (no cuenta)`;

/** Las muertes seguidas que lleva una tarjeta (resultado.sesionesMuertas.seguidas); 0 si no hay. */
export function sesionesMuertasSeguidas(resultado: unknown): number {
  const bloque = resultado && typeof resultado === "object" ? (resultado as { sesionesMuertas?: { seguidas?: unknown } }).sesionesMuertas : null;
  const n = bloque && typeof bloque === "object" ? Number(bloque.seguidas) : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** El resultado sin la cuenta de muertes seguidas: la tarjeta terminó una etapa bien. */
export function sinSesionesMuertas<T extends Record<string, unknown>>(resultado: T): Omit<T, "sesionesMuertas"> {
  const { sesionesMuertas: _cuenta, ...resto } = resultado;
  void _cuenta;
  return resto;
}

/**
 * ¿Hay que avisarle a Alexander de las sesiones muertas? Desde la 3.ª muerte seguida de alguna tarjeta, como mucho 1 aviso cada
 * 2 horas por negocio y nunca en el silencio de 9 p. m. a 7 a. m. (hora de Bogotá, UTC-5). `ultimoAviso` = cuándo salió el último.
 */
export function debeAvisarSesionesMuertas(seguidas: number, ultimoAviso: Date | null | undefined, ahora: Date): boolean {
  if (seguidas < MUERTES_PARA_AVISAR) return false;
  const hora = new Date(ahora.getTime() - 5 * 60 * MINUTO).getUTCHours();
  if (hora >= 21 || hora < 7) return false;
  if (ultimoAviso && ahora.getTime() - ultimoAviso.getTime() < HORAS_ENTRE_AVISOS_DE_SESION_MUERTA * 60 * MINUTO) return false;
  return true;
}

/** El WhatsApp: el título, cuántas veces y el motivo (máximo 3 líneas). */
export function textoDelAvisoDeSesionMuerta(tarjeta: { titulo: string; seguidas: number; codigo?: string | null }): string {
  const nombre = tarjeta.codigo ? `${tarjeta.codigo} «${tarjeta.titulo}»` : `«${tarjeta.titulo}»`;
  return [
    `⚠️ ${nombre}: la sesión se murió ${tarjeta.seguidas} veces seguidas (se quedó sin latido).`,
    "Motivo: la sesión del Coordinador se muere y la tarjeta vuelve a la fila (no gasta intentos ni pasa a ERROR).",
  ].join("\n");
}

// Tres líneas (qué falló, qué se probó, qué necesita del dueño), igual que el resumen de una escalada.
export const MOTIVO_VENCIDA = [
  "Se pasó del tiempo: el Coordinador dejó de dar señales (sin latido) o la etapa superó su tope.",
  "Se volvió a intentar sola y no avanzó.",
  "Necesita que la veas: pulsa Reintentar o, si es muy grande, pide partirla.",
].join("\n");

/* ───────────────────────────────────────────────────────────────────── transiciones del Coordinador ── */

/**
 * Lo que manda el Coordinador a /tomar (22-oct-2026): `maxParalelo` = cuántas puede tener a la vez (1 si
 * no viene: un Coordinador viejo sigue de a una) y `excluir` = ids que no quiere ahora (chocan con lo que
 * ya tiene corriendo).
 */
/**
 * Cuántas tarjetas a la vez puede tener el Coordinador (lo manda él; tope duro 12). Desde el 25-oct-2026 caben las
 * de aizen1 (máximo 2) más las que se construyen en la nube (tope de seguridad de 8 en el Coordinador).
 */
export const MAXIMO_EN_PARALELO = 12;

/** Un link de sesión de Claude en la nube: solo https://claude.ai/code/session_… (nada de otros sitios ni parámetros). */
export function linkDeSesionDeEntrada(valor: unknown): string | null {
  const link = textoONull(valor, 300);
  return esLinkDeSesion(link) ? link : null;
}

/** Lo que el latido de una tarjeta puede decir al construir: dónde (aizen1, nube u orquestador) y el link de la sesión de la nube. */
export function latidoDeEntrada(cuerpo: unknown): { lugar: LugarDeConstruccion | null; linkSesion: string | null } {
  const datos = (cuerpo && typeof cuerpo === "object" ? cuerpo : {}) as Record<string, unknown>;
  const lugar = lugarDeEntrada(datos.lugar);
  // El link solo vale si la construcción es en la nube (o en la sesión del proyecto que orquesta).
  return { lugar, linkSesion: esLugarDeLaNube(lugar) ? linkDeSesionDeEntrada(datos.sesion) : null };
}

export type PedidoDeTomar = { maxParalelo?: unknown; excluir?: unknown; areaPermitidaId?: unknown };

/**
 * El id del Área Features que manda el Coordinador (23-nov-2026): el mismo formato que acepta su config
 * (trabajador-tablero/lib/config.mjs, letras, números, _ y -, de 20 a 64). Cualquier otra cosa es null: como si no viniera.
 */
export function areaPermitidaDeEntrada(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const id = valor.trim();
  return /^[A-Za-z0-9_-]{20,64}$/.test(id) ? id : null;
}

export function opcionesDeTomar(pedido: PedidoDeTomar) {
  const numero = Math.floor(Number(pedido.maxParalelo));
  const maxParalelo = Number.isFinite(numero) && numero >= 1 ? Math.min(numero, MAXIMO_EN_PARALELO) : 1;
  const excluir = Array.isArray(pedido.excluir)
    ? pedido.excluir.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64).slice(0, 200)
    : [];
  return { maxParalelo, excluir };
}


export type AccionDelTrabajador =
  | "latido"
  | "plan"
  | "resultado"
  | "subida"
  | "error"
  | "soltar"
  | "cambiar-repo"
  | "repo"
  | "reparar"
  | "responder"
  | "preguntar"
  | "decision-faltante"
  | "partir"
  | "depender"
  | "recoger"
  | "revisar_de_nuevo"
  | "ya-hecha"
  | "limpieza"
  | "mejorar-diseno"
  | "rescatar"
  | "causa-externa"
  | "parecidas"
  | "repetida";
export const ACCIONES_DEL_TRABAJADOR: readonly AccionDelTrabajador[] = [
  "latido",
  "plan",
  "resultado",
  "subida",
  "error",
  "soltar",
  "cambiar-repo",
  "repo",
  "reparar",
  "responder",
  "preguntar",
  "decision-faltante",
  "partir",
  "depender",
  "recoger",
  "revisar_de_nuevo",
  "ya-hecha",
  "limpieza",
  "mejorar-diseno",
  "rescatar",
  "causa-externa",
  "parecidas",
  "repetida",
];

/**
 * Desde qué estados puede llamar el Coordinador cada acción, y a cuál pasa (null = no cambia). El
 * "resultado" figura como POR_REVISAR, pero destinoDelResultado decide: SUBIENDO pendiente si sube sola, o ERROR si es
 * de CHATS / BOT_VENTAS y no puede subir sola (el ERROR lo decide esa función, no esta tabla).
 */
export const TRANSICIONES_DEL_TRABAJADOR: Record<
  AccionDelTrabajador,
  { desde: readonly EstadoTarjetaTablero[]; a: EstadoTarjetaTablero | null }
> = {
  latido: { desde: ["PLANEANDO", "EN_CURSO", "SUBIENDO"], a: null },
  plan: { desde: ["PLANEANDO"], a: "PLAN_LISTO" },
  resultado: { desde: ["EN_CURSO"], a: "POR_REVISAR" },
  subida: { desde: ["SUBIENDO"], a: "HECHO" },
  error: { desde: ["PLANEANDO", "EN_CURSO", "SUBIENDO"], a: "ERROR" },
  // Soltar (22-oct-2026): la tarjeta vuelve a esperar su turno sin ERROR y sin gastar el intento, porque
  // Claude llegó a su límite de uso o porque choca con otra que ya corre (misma zona o módulo, o la cola
  // de subida). PLANEANDO -> APROBADO, EN_CURSO -> PLAN_APROBADO, SUBIENDO -> SUBIENDO pendiente (a =
  // null: depende de dónde estaba). Una SUBIENDO se suelta solo antes de empezar, nunca después del push.
  soltar: { desde: ["PLANEANDO", "EN_CURSO", "SUBIENDO"], a: null },
  // Cambiar de repo (27-nov-2026): el plan nombra archivos del otro repo. El Coordinador le cambia el repo a la tarjeta (o no, si
  // solo hay que volver a planear) y vuelve a APROBADO para planearla otra vez, sin ERROR, sin reparación y sin gastar el intento.
  // Tope TOPE_DE_CAMBIOS_DE_REPO cambios por tarjeta (después, 409).
  "cambiar-repo": { desde: ["PLANEANDO", "EN_CURSO"], a: "APROBADO" },
  // Repo correcto antes de planear (27-nov-2026): el Coordinador vio, con git, que los archivos de la tarjeta están solo en el otro
  // repo. Le cambia el repo y la tarjeta SIGUE en PLANEANDO (a = null: no cambia de estado); comparte el tope de cambios con /cambiar-repo.
  repo: { desde: ["PLANEANDO"], a: null },
  // Reparar (24-oct-2026): algo falló y el Coordinador sabe la causa: la tarjeta vuelve a la fila SIN ERROR
  // (PLANEANDO -> APROBADO, EN_CURSO -> PLAN_APROBADO, SUBIENDO -> PLAN_APROBADO: una subida que falló antes
  // del push se arregla reconstruyendo) y cuenta una reparación (tope TOPE_DE_REPARACIONES). a = null: depende de dónde estaba.
  reparar: { desde: ["PLANEANDO", "EN_CURSO", "SUBIENDO"], a: null },
  // Responder (28-nov-2026): la tarjeta está parada esperando al dueño (ERROR, o PLAN_LISTO / POR_REVISAR con una pregunta del agente).
  // El Coordinador guarda su respuesta y la devuelve a la fila donde se paró (estadoTrasResponder), sin pasar por POR_APROBAR.
  // a = null: depende de dónde estaba. Que de verdad haya una pregunta lo comprueba esperaRespuestaDelDueno (409 si no).
  // 29-nov-2026: también desde APROBADO, cuando espera una pregunta previa (esperaPreguntaPrevia).
  responder: { desde: ["ERROR", "PLAN_LISTO", "POR_REVISAR", "APROBADO"], a: null },
  // Preguntar antes de planear (29-nov-2026): el agente tiene una duda mientras planea. La tarjeta vuelve a APROBADO («esperando
  // respuesta»), sin candado, sin ERROR, sin sumar intento ni reparación ni fila de intento. Tope TOPE_DE_RONDAS_PREVIAS (409).
  preguntar: { desde: ["PLANEANDO"], a: "APROBADO" },
  // Decisión faltante (29-nov-2026): el agente anota lo que le faltó decidir y lo que asumió. Solo deja una fila de intento (no cuenta) y
  // una línea en el historial: no cambia el estado (a = null) ni el candado.
  "decision-faltante": { desde: ["PLANEANDO", "EN_CURSO"], a: null },
  // Partir: una tarjeta muy grande se divide en 2 a 4 partes en orden. Desde EN_CURSO (ya hay plan: las hijas
  // quedan PLAN_APROBADO con su parte como plan) y, desde el 26-oct-2026, también desde PLANEANDO: se mide el
  // tamaño ANTES de planear y las hijas quedan APROBADO ("por planear"), sin plan copiado.
  // La madre se queda donde estaba, sin candado (nadie la toma), hasta que todas sus hijas estén HECHO.
  partir: { desde: ["PLANEANDO", "EN_CURSO"], a: null },
  // Depender (26-oct-2026): al medir, la tarjeta nombra a otra como molde o requisito: se pone la flecha de dependencia
  // y, si la otra no está HECHO, la tarjeta vuelve a la fila ("Esperando a «X»") sin ERROR y sin gastar el intento.
  // 27-oct-2026: también desde EN_CURSO (la sesión de construir descubre que falta otra tarjeta): vuelve a PLAN_APROBADO sin gastar intento.
  depender: { desde: ["APROBADO", "PLANEANDO", "EN_CURSO"], a: null },
  // Recoger (26-oct-2026): una vez al día el Coordinador revisa las tarjetas en ERROR; esta acción las reintenta, las
  // parte o deja una línea para el dueño (la tarjeta sigue en ERROR). a = null: depende de la decisión.
  recoger: { desde: ["ERROR"], a: null },
  // Ya hecha (27-oct-2026): al planear o al construir se encuentra que lo pedido ya está en main (el Coordinador comprobó el commit con
  // git): la tarjeta pasa a HECHO con la nota "ya estaba hecho (commit X)", sin pedirle nada al dueño.
  "ya-hecha": { desde: ["PLANEANDO", "EN_CURSO"], a: "HECHO" },
  // Limpieza (27-oct-2026): main trae errores viejos. Crea UNA tarjeta de limpieza por repo (o le agrega los errores a la abierta). Se llama
  // con la tarjeta que los encontró, ya en el estado en que la dejó su resultado; no la mueve.
  limpieza: { desde: ["EN_CURSO", "SUBIENDO", "POR_REVISAR", "HECHO"], a: null },
  // Mejorar diseño (9-dic-2026): la revisión de diseño y experiencia NUNCA frena una tarjeta. Si lo que pidió es grande, esta acción crea
  // (o reusa) la tarjeta "Mejorar diseño de <pantalla>" en Desarrollos. Se llama con la tarjeta ya en el estado que dejó su resultado; no la mueve.
  "mejorar-diseno": { desde: ["EN_CURSO", "SUBIENDO", "POR_REVISAR", "HECHO"], a: null },
  // Rescatar (27-oct-2026): el Coordinador vuelve a revisar una tarjeta POR_REVISAR que pasó todo y solo esperaba su prueba extra (o
  // ya traía el sí del dueño): si la comprobó él mismo con el diff real, pasa a SUBIENDO; si no, sigue POR_REVISAR con el motivo.
  rescatar: { desde: ["POR_REVISAR"], a: null },
  // Revisar de nuevo (30-oct-2026): saca de POR_REVISAR a una tarjeta de CHATS / BOT_VENTAS que ya estaba esperando: a SUBIENDO
  // pendiente (subeSolo) o a ERROR con el motivo. La usa el Coordinador, no la pantalla. a = null: depende de `subeSolo`.
  revisar_de_nuevo: { desde: ["POR_REVISAR"], a: null },
  // Causa externa (31-oct-2026): la falla no es de la tarea (la vigilancia revirtió la subida, main ya trae lint o pruebas rotas, choca
  // con otra tarjeta, el servidor no responde). Crea la tarjeta de la causa (o reusa la abierta con el mismo título), pone la flecha de
  // dependencia y suelta la original sin ERROR ni intento: PLANEANDO -> APROBADO, EN_CURSO y SUBIENDO -> PLAN_APROBADO. a = null.
  "causa-externa": { desde: ["PLANEANDO", "EN_CURSO", "SUBIENDO"], a: null },
  // Parecidas (27-nov-2026, parte 1 de «detectar tarjetas repetidas»): mientras planea, el Coordinador pide las tarjetas parecidas
  // del mismo tablero y repo. Solo lee: no cambia el estado (a = null). Solo guarda en resultado.repetidasRevisadas las parejas que
  // el dueño ya revisó.
  parecidas: { desde: ["PLANEANDO"], a: null },
  // Repetida (27-nov-2026): al planear se ve que la tarjeta repite a otra. tipo "repetida" -> FALLIDO ("Repetida de T-X"); tipo
  // "posible" -> ERROR con la categoría posible_repetida, para que decida el dueño. a = null: el destino lo elige trabajador.ts según
  // el tipo (destinoDeRepetida), igual que en reparar y soltar. La otra tarjeta nunca cambia de estado.
  repetida: { desde: ["PLANEANDO"], a: null },
};

/** La nota de una tarjeta que ya estaba hecha (27-oct-2026): "ya estaba hecho (commit X)". */
export function notaDeYaHecha(commit: string): string {
  return `ya estaba hecho (commit ${commit})`;
}

/* ───────────────────────────────────────────────── tarjetas repetidas (27-nov-2026, parte 1 de 3) ── */

/** La categoría del ERROR de una tarjeta que quedó como "posible repetida" de otra (resultado.error.categoria y el historial). */
export const CATEGORIA_POSIBLE_REPETIDA = "posible_repetida";
/** Las terminadas (HECHO, FALLIDO o ERROR) entran en "parecidas" si terminaron en los últimos 30 días. */
export const DIAS_DE_PARECIDAS = 30;
/** Los estados que cuentan como terminados en "parecidas" (las demás son activas y entran siempre). */
export const ESTADOS_TERMINADOS_DE_PARECIDAS: readonly EstadoTarjetaTablero[] = ["HECHO", "FALLIDO", "ERROR"];
export const TIPOS_DE_REPETIDA = ["repetida", "posible"] as const;
export type TipoDeRepetida = (typeof TIPOS_DE_REPETIDA)[number];
const MAXIMO_LINEA_DE_REPETIDA = 300;
const MAXIMO_MOTIVO_DE_REPETIDA = 600;
const MAXIMO_DETALLE_PARA_LA_OTRA = 4000;
const MAXIMO_DETALLE_DE_LA_TARJETA = 20_000;

/** Un id de tarjeta que manda el Coordinador (otraId, repetidaDe): texto de 1 a 64 letras, números, _ o -. null si no sirve. */
export function idDeTarjetaDeEntrada(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const id = valor.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/**
 * Lo que manda el Coordinador en /repetida, validado: { tipo: "repetida" | "posible", otraId, linea, motivo?, detalleParaLaOtra? }.
 * `linea` es obligatoria (máximo 300 letras, una línea). En "posible", el motivo es el por qué (si no viene, se usa la línea).
 * Devuelve el texto del problema si algo no sirve.
 */
export function repetidaDeEntrada(
  cuerpo: Record<string, unknown>,
): { tipo: TipoDeRepetida; otraId: string; linea: string; motivo: string | null; detalleParaLaOtra: string | null } | string {
  const tipo = cuerpo.tipo;
  if (typeof tipo !== "string" || !(TIPOS_DE_REPETIDA as readonly string[]).includes(tipo)) return 'El tipo tiene que ser "repetida" o "posible".';
  const otraId = idDeTarjetaDeEntrada(cuerpo.otraId);
  if (!otraId) return "Falta otraId: el id de la tarjeta que esta repite.";
  const unaLinea = (valor: unknown, n: number) => (typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const linea = unaLinea(cuerpo.linea, MAXIMO_LINEA_DE_REPETIDA);
  if (!linea) return "Falta la línea: qué repite esta tarjeta, en una frase.";
  const motivo = unaLinea(cuerpo.motivo, MAXIMO_MOTIVO_DE_REPETIDA) || null;
  const detalle = typeof cuerpo.detalleParaLaOtra === "string" ? cuerpo.detalleParaLaOtra.replace(/\r\n/g, "\n").trim().slice(0, MAXIMO_DETALLE_PARA_LA_OTRA) : "";
  return { tipo: tipo as TipoDeRepetida, otraId, linea, motivo, detalleParaLaOtra: detalle || null };
}

/** A qué estado pasa la tarjeta con /repetida: FALLIDO si es repetida, ERROR si es solo posible (decide el dueño). */
export function destinoDeRepetida(tipo: TipoDeRepetida): EstadoTarjetaTablero {
  return tipo === "repetida" ? "FALLIDO" : "ERROR";
}

/** La línea de una tarjeta cerrada como repetida: "Repetida de T-X: <linea>" (sin repetir el comienzo si ya lo trae). */
export function lineaDeRepetida(numeroDeLaOtra: number, linea: string): string {
  const comienzo = `Repetida de ${codigoDeTarjeta(numeroDeLaOtra)}`;
  const limpia = linea.trim();
  if (!limpia || limpia.toLowerCase() === comienzo.toLowerCase()) return comienzo;
  return limpia.toLowerCase().startsWith(comienzo.toLowerCase()) ? limpia : `${comienzo}: ${limpia}`;
}

/** El motivo del ERROR de una posible repetida: "Posible repetida de T-X: <por qué>". */
export function motivoDePosibleRepetida(numeroDeLaOtra: number, porQue: string): string {
  const comienzo = `Posible repetida de ${codigoDeTarjeta(numeroDeLaOtra)}`;
  const limpio = porQue.trim();
  if (!limpio) return comienzo;
  return limpio.toLowerCase().startsWith(comienzo.toLowerCase()) ? limpio : `${comienzo}: ${limpio}`;
}

/** La nota de "ya-hecha" cuando la hizo otra tarjeta (repetidaDe): "Ya lo hizo T-X (commit …)". */
export function notaDeYaHechaPor(numeroDeLaOtra: number, commit: string): string {
  return `Ya lo hizo ${codigoDeTarjeta(numeroDeLaOtra)} (commit ${commit})`;
}

/** Las líneas que quedan en el historial de LA OTRA tarjeta (la que no cambia de estado). */
export const NOTAS_PARA_LA_OTRA = {
  repetida: (numeroDeEsta: number) => `${codigoDeTarjeta(numeroDeEsta)} se cerró como repetida de esta`,
  detalle: (numeroDeEsta: number) => `se le agregó el detalle de ${codigoDeTarjeta(numeroDeEsta)}`,
  posible: (numeroDeEsta: number) => `${codigoDeTarjeta(numeroDeEsta)} quedó como posible repetida de esta`,
  yaHecha: (numeroDeEsta: number) => `${codigoDeTarjeta(numeroDeEsta)} se cerró como ya hecha por esta`,
} as const;

const normalizarParaComparar = (texto: string) => texto.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * El detalle de la otra tarjeta con lo agregado de la repetida, bajo "Agregado de T-Y (repetida):". null si no hay que tocarlo: no
 * vino nada, la otra ya lo tiene (mismo texto, sin importar espacios ni mayúsculas) o ya tiene un agregado de esta tarjeta.
 * Nunca pasa de 20.000 letras (lo agregado se recorta).
 */
export function detalleConLoAgregado(detalleDeLaOtra: string, numeroDeEsta: number, agregado: string | null): string | null {
  const texto = (agregado ?? "").trim();
  if (!texto) return null;
  const titulo = `Agregado de ${codigoDeTarjeta(numeroDeEsta)} (repetida):`;
  const actual = detalleDeLaOtra ?? "";
  if (normalizarParaComparar(actual).includes(normalizarParaComparar(texto))) return null;
  if (actual.includes(titulo)) return null;
  const base = actual.trimEnd();
  const cabeza = `${base ? `${base}\n\n` : ""}${titulo}\n`;
  const cabe = MAXIMO_DETALLE_DE_LA_TARJETA - cabeza.length;
  if (cabe <= 0) return null;
  return `${cabeza}${texto.slice(0, cabe)}`;
}

/** Una fila del historial tal como la lee parejasRevisadas. */
export type FilaParaParejas = { accion: string; origen: string; antes: unknown; despues: unknown; creadoEn: Date; deshechoEn?: Date | null };

const comoObjeto = (valor: unknown) => (valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {});

/**
 * Las parejas que el dueño ya revisó, vistas desde UNA tarjeta: los números de las tarjetas de las que quedó como "posible
 * repetida" (marca en su historial, o en su resultado si todavía no se borró) y DESPUÉS el dueño la reintentó (una aprobación desde
 * ERROR que no hizo el Coordinador y no se deshizo). Una vuelta del Coordinador (recoger) no cuenta como revisada.
 */
export function parejasRevisadas(historial: readonly FilaParaParejas[], resultado?: unknown): number[] {
  const marcas: { numero: number; cuando: number }[] = [];
  for (const fila of historial) {
    if (fila.deshechoEn) continue;
    const despues = comoObjeto(fila.despues);
    if (despues.categoria !== CATEGORIA_POSIBLE_REPETIDA) continue;
    const numero = Number(despues.posibleRepetidaDe);
    if (Number.isInteger(numero) && numero > 0) marcas.push({ numero, cuando: new Date(fila.creadoEn).getTime() });
  }
  const datos = comoObjeto(resultado);
  const error = comoObjeto(datos.error);
  const posible = comoObjeto(datos.posibleRepetida);
  const numeroDelResultado = Number(posible.numero);
  if (error.categoria === CATEGORIA_POSIBLE_REPETIDA && Number.isInteger(numeroDelResultado) && numeroDelResultado > 0) {
    const cuando = typeof error.cuando === "string" ? new Date(error.cuando).getTime() : NaN;
    if (Number.isFinite(cuando)) marcas.push({ numero: numeroDelResultado, cuando });
  }
  const reintentos = historial
    .filter((fila) => !fila.deshechoEn && fila.accion === "aprobar" && fila.origen !== "TRABAJADOR" && comoObjeto(fila.antes).estado === "ERROR")
    .map((fila) => new Date(fila.creadoEn).getTime());
  const revisadas = new Set<number>();
  for (const marca of marcas) if (reintentos.some((cuando) => cuando > marca.cuando)) revisadas.add(marca.numero);
  return [...revisadas].sort((a, b) => a - b);
}

/** El commit del resultado de una tarjeta: el de su subida, el de "ya estaba hecho" o el de su construcción. null si no tiene. */
export function commitDelResultado(resultado: unknown): string | null {
  const datos = comoObjeto(resultado);
  for (const valor of [comoObjeto(datos.subida).commit, comoObjeto(datos.yaEstabaHecho).commit, datos.commit]) {
    if (typeof valor === "string" && valor.trim()) return valor.trim().slice(0, 80);
  }
  return null;
}

/**
 * ¿La tarjeta quedó HECHO a mano, sin una subida del Coordinador? (27-nov-2026, incidente T-956). Es true cuando está HECHO y su
 * resultado no trae `subida.commit` (lo deja el Coordinador al subir) ni `yaEstabaHecho.commit` (un YA_ESTA_HECHO comprobado en
 * main). Con eso el Coordinador sabe que su código puede no estar en main y lo comprueba con git antes de soltar a quien la espera.
 */
export function hechaAManoSinSubida(tarjeta: { estado: string; resultado?: unknown }): boolean {
  if (tarjeta.estado !== "HECHO") return false;
  const datos = comoObjeto(tarjeta.resultado);
  const conCommit = (valor: unknown) => typeof comoObjeto(valor).commit === "string" && String(comoObjeto(valor).commit).trim().length > 0;
  return !conCommit(datos.subida) && !conCommit(datos.yaEstabaHecho);
}

/** El id corto de una tarjeta, igual que el del Coordinador (trabajador-tablero/lib/git.mjs: idCorto): las últimas 8 letras y números. */
export function idCortoDeTarjeta(id: string): string {
  return String(id).replace(/[^A-Za-z0-9]/g, "").slice(-8);
}

/** El título de la tarjeta única de limpieza de un repo. Las tareas de limpieza se buscan por este título exacto. */
export function tituloDeLimpieza(repo: string): string {
  return `Limpieza: main trae errores viejos (${repo})`;
}

/** El comienzo fijo del título de la tarjeta de mejora de diseño. Una tarjeta que ya lo lleva nunca crea otra (sin cadena). */
export const PREFIJO_MEJORAR_DISENO = "Mejorar diseño de ";

/** El título de la tarjeta que mejora el diseño de una pantalla. Se busca por este título exacto. */
export function tituloDeMejorarDiseno(pantalla: string): string {
  return `${PREFIJO_MEJORAR_DISENO}${pantalla}`;
}

/** Los tipos de causa externa (31-oct-2026) y el comienzo fijo del título de su tarjeta. "choque" no crea tarjeta: espera a la otra. */
export const PREFIJOS_DE_CAUSA_EXTERNA = { vigilancia: "Vigilancia:", main_roto: "Main roto:", servidor: "Servidor:" } as const;
/**
 * Arreglo de subida (24-nov-2026): la subida se revirtió por un error de código o de arranque y el Coordinador pide la tarjeta que
 * lo arregla. Va aparte de PREFIJOS_DE_CAUSA_EXTERNA: esa lista tiene que ser igual a la de trabajador-tablero/lib/diagnostico.mjs
 * (lo exige probar-trabajador.mjs) y el Coordinador se cambia en la parte 3.
 */
export const PREFIJO_DE_ARREGLO_DE_SUBIDA = "Arreglo de subida:";
export type TipoDeCausaExterna = keyof typeof PREFIJOS_DE_CAUSA_EXTERNA | "choque" | "subida";

/** Cuántas subidas revertidas aguanta una tarjeta: con la tercera ya no se pide arreglo y el Coordinador escala con /error. */
export const TOPE_INTENTOS_DE_SUBIDA = 3;
/** La línea final del detalle de un arreglo de subida (la lee el Coordinador: sube solo a producción). */
export const LINEA_SUBE_SOLO = "Al terminar: sube solo a producción";
const MAXIMO_LINEAS_DEL_LOG = 4000;

/** Cuántas subidas revertidas lleva la tarjeta: los intentos con categoría `subida_revertida`. */
export function intentosDeSubida(intentos: readonly { categoria: string }[]): number {
  return intentos.filter((intento) => intento.categoria === "subida_revertida").length;
}

/**
 * El detalle de la tarjeta "Arreglo de subida": la causa sencilla, las líneas del log, el commit deshecho y el revert y, al final y
 * una sola vez, "Al terminar: sube solo a producción". Máximo 20.000 letras.
 */
export function detalleDeArregloDeSubida(datos: { detalle: string; lineas?: string | null; reversion?: ReversionDelTrabajador | null }): string {
  const sinLaFinal = (texto: string) =>
    texto
      .split("\n")
      .filter((linea) => linea.trim().replace(/\.$/, "").toLowerCase() !== LINEA_SUBE_SOLO.toLowerCase())
      .join("\n")
      .trim();
  const partes = [sinLaFinal(datos.detalle)];
  const lineas = sinLaFinal(datos.lineas ?? "");
  if (lineas) partes.push(`Líneas del log:\n${lineas}`);
  if (datos.reversion && (datos.reversion.commit || datos.reversion.revert)) {
    partes.push(`Commit deshecho: ${datos.reversion.commit ?? "?"} · Revert: ${datos.reversion.revert ?? "?"}`);
  }
  const cuerpo = partes.filter(Boolean).join("\n\n").slice(0, 20_000 - LINEA_SUBE_SOLO.length - 2);
  return `${cuerpo}\n\n${LINEA_SUBE_SOLO}`;
}

/**
 * Lo que manda el Coordinador en /causa-externa, validado: { tipo, titulo, detalle, referencia } o un texto con el problema.
 * El título de una tarjeta de causa empieza con su prefijo fijo (así el Coordinador no puede crear tarjetas con cualquier título) y
 * tiene máximo 200 letras; "choque" trae `referencia` (id o título de la otra tarjeta) y no crea nada.
 */
export function causaExternaDeEntrada(
  cuerpo: Record<string, unknown>,
):
  | {
      tipo: TipoDeCausaExterna;
      titulo: string;
      detalle: string;
      referencia: string | null;
      /** Solo en "subida": el commit deshecho y el revert, y las líneas del log (opcionales). */
      reversion?: ReversionDelTrabajador | null;
      lineas?: string | null;
    }
  | string {
  const tipo = cuerpo.tipo;
  const texto = (valor: unknown, n: number) => (typeof valor === "string" ? valor.trim().slice(0, n) : "");
  if (tipo === "choque") {
    const referencia = texto(cuerpo.referencia, 200);
    if (!referencia) return "Falta la referencia: el id o el título de la tarjeta con la que choca.";
    return { tipo, titulo: referencia, detalle: texto(cuerpo.detalle, 4000), referencia };
  }
  if (tipo === "subida") {
    const titulo = typeof cuerpo.titulo === "string" ? cuerpo.titulo.replace(/\s+/g, " ").trim() : "";
    const prefijo = PREFIJO_DE_ARREGLO_DE_SUBIDA;
    if (!titulo.startsWith(prefijo) || titulo.length <= prefijo.length || titulo.length > 200) return `El título de la tarjeta de arreglo tiene que empezar con "${prefijo}" (máximo 200 letras).`;
    const detalle = texto(cuerpo.detalle, 4000);
    if (!detalle) return "Falta el detalle de la causa.";
    const lineas = typeof cuerpo.lineas === "string" ? cuerpo.lineas.replace(/\r\n/g, "\n").trim().slice(0, MAXIMO_LINEAS_DEL_LOG) : "";
    return { tipo, titulo, detalle, referencia: null, reversion: reversionDeEntrada(cuerpo.reversion), lineas: lineas || null };
  }
  if (typeof tipo !== "string" || !(tipo in PREFIJOS_DE_CAUSA_EXTERNA)) return "El tipo de causa externa no existe (vigilancia, main_roto, servidor, subida o choque).";
  const prefijo = PREFIJOS_DE_CAUSA_EXTERNA[tipo as keyof typeof PREFIJOS_DE_CAUSA_EXTERNA];
  const titulo = typeof cuerpo.titulo === "string" ? cuerpo.titulo.replace(/\s+/g, " ").trim() : "";
  if (!titulo.startsWith(prefijo) || titulo.length <= prefijo.length || titulo.length > 200) return `El título de la tarjeta de causa tiene que empezar con "${prefijo}" (máximo 200 letras).`;
  const detalle = texto(cuerpo.detalle, 4000);
  if (!detalle) return "Falta el detalle de la causa.";
  return { tipo: tipo as TipoDeCausaExterna, titulo, detalle, referencia: null };
}

/** ¿Puede el Coordinador hacer `accion` con una tarjeta en `estado`? */
export function puedeElTrabajador(accion: AccionDelTrabajador, estado: EstadoTarjetaTablero): Veredicto {
  const regla = TRANSICIONES_DEL_TRABAJADOR[accion];
  if (!regla) return "Esa acción del Coordinador no existe.";
  if (!regla.desde.includes(estado)) {
    return `La tarjeta está ${estado}: "${accion}" solo vale desde ${regla.desde.join(" o ")}.`;
  }
  return null;
}

/** Hay al menos una zona y todas son CHATS o BOT_VENTAS (las que nunca esperan el sí final del dueño). */
export function soloChatsOBot(zonas: readonly string[]): boolean {
  return zonas.length > 0 && zonas.every((zona) => zona === "CHATS" || zona === "BOT_VENTAS");
}

/** ¿El motivo de espera habla de gasto en Meta Ads? (sin importar mayúsculas ni tildes). Ese sí sigue siendo del dueño. */
export function esGastoEnMetaAds(esperaPor: string | null | undefined): boolean {
  if (typeof esperaPor !== "string") return false;
  const limpio = esperaPor.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return limpio.includes("gasto") && limpio.includes("meta ads");
}

/** ¿El motivo de espera habla de gasto en Meta Ads? (gasto en Meta Ads, presupuesto, activar campañas…; sin mayúsculas ni tildes). */
export function esperaPorGastoEnMetaAds(esperaPor: string | null | undefined): boolean {
  if (typeof esperaPor !== "string" || !esperaPor.trim()) return false;
  if (esGastoEnMetaAds(esperaPor)) return true;
  // Las mismas palabras de gasto que frenan un plan (reglas-riesgo.ts). Con `tareaAprobadaPorElDueno` se salta el dinero de
  // Gestión: así un motivo que habla de saldos Y de presupuesto igual se reconoce como gasto en Meta Ads.
  return /Meta Ads/.test(porQueElPlanEsperaTuSi(esperaPor, { tareaAprobadaPorElDueno: true }) ?? "");
}

/** ¿El motivo de espera habla de dinero? ("dinero", "plata", o abonos, saldos, nómina, comisiones, facturación, pagos). */
export function esperaPorDinero(esperaPor: string | null | undefined): boolean {
  if (typeof esperaPor !== "string" || !esperaPor.trim()) return false;
  const limpio = esperaPor.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/\b(dinero|plata)\b/.test(limpio)) return true;
  return /dinero/.test(porQueLaTareaEsperaTuSi({ titulo: esperaPor, detalle: "", zonaProtegida: [], zonasQueEsperan: [] }) ?? "");
}

/**
 * ¿El motivo de espera es una prueba extra de zona que FALLÓ? (un envío nuevo de mensajes a clientes, o falta la simulación
 * del libro V3 o su versión anterior). Eso no es un "sí final": el cambio no está comprobado y no sube, tenga o no sí humano.
 */
export function esperaPorZonaQueFalla(esperaPor: string | null | undefined): boolean {
  if (typeof esperaPor !== "string") return false;
  const limpio = esperaPor.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return /envio (nuevo )?de mensaje|falta la simulacion v3|falta el numero de la version/.test(limpio);
}

/**
 * Un solo sí de verdad (1-nov-2026): ¿este motivo de espera todavía frena la subida? El gasto en Meta Ads (siempre: es
 * plata que se gasta sola, igual que en porQueElPlanEsperaTuSi), el dinero de una tarea que NO tiene un sí humano
 * (`tareaAprobadaPorElDueno === false`) y una prueba extra de zona que falló. Un supuesto de negocio, el dinero de una
 * tarea aprobada a mano o la prueba extra que solo faltaba escribir ya no frenan. Sin el dato (`undefined`) el dinero no
 * frena: así se comportaba antes con `subeSolo` (el CRM siempre lo manda).
 */
export function esperaFrenaLaSubida(esperaPor: string | null | undefined, tareaAprobadaPorElDueno?: boolean): boolean {
  if (esperaPorZonaQueFalla(esperaPor) || esperaPorGastoEnMetaAds(esperaPor)) return true;
  return tareaAprobadaPorElDueno === false && esperaPorDinero(esperaPor);
}

/**
 * A qué estado pasa la tarjeta con el /resultado (sin "sí final", 1-nov-2026): SUBIENDO (pendiente: el Coordinador la
 * sube enseguida) si todo pasó, el Coordinador dice que sube solo (o la tarjeta hereda el sí del dueño) y la tarjeta no
 * tiene una zona que pida el sí (BOT_VENTAS, META_ADS, LIBRO_V3 y CHATS ya suben solas, ver ZONAS_QUE_SUBEN_SOLAS),
 * aunque `esperaPor` diga dinero de Gestión o un supuesto de negocio. Excepciones que quedan en POR_REVISAR
 * (esperaFrenaLaSubida): el gasto en Meta Ads, el dinero sin sí humano a la tarea y una prueba extra de zona que falló;
 * y una migración destructiva. Si no sube y la tarjeta es solo de CHATS / BOT_VENTAS (y no espera por gasto en Meta Ads), pasa a ERROR
 * como hasta ahora: esas zonas nunca esperan al dueño.
 */
export function destinoDelResultado(datos: {
  paso: boolean;
  subeSolo: boolean;
  zonaProtegida: readonly string[];
  /** El dueño ya aprobó esta tarjeta y nada nuevo toca dinero ni Meta Ads (heredaAprobacionDelDueno): sube aunque el Coordinador no lo dijera. */
  aprobacionHeredada?: boolean;
  /** Lo que el Coordinador dejó como motivo de espera (resultado.esperaPor). */
  esperaPor?: string | null;
  /** ¿Una persona aprobó la TAREA (pantalla o voz, tareaAprobadaPorElDuenoEnElHistorial)? false = nadie: el dinero espera. */
  tareaAprobadaPorElDueno?: boolean;
  /** Lo destructivo de la migración (resultado.migracionDestructiva): con algo, nunca sube sola. */
  migracionDestructiva?: readonly string[] | null;
  /**
   * La tarjeta cae en la regla Features (23-nov-2026): sin "sí final". Si pasó las pruebas sube sola en todas las zonas.
   * Solo esperan al dueño el gasto de verdad en Meta Ads (`gastoEnMetaAds` con motivo) y una migración destructiva; una prueba
   * extra de zona que falló va a ERROR con su motivo (no se queda esperando un sí).
   */
  features?: boolean;
  /** Con `features`: el motivo de gasto de verdad en Meta Ads (gastoDeVerdadEnMetaAds), o null. */
  gastoEnMetaAds?: string | null;
}): "SUBIENDO" | "POR_REVISAR" | "ERROR" {
  if (datos.features && FEATURES_AUTO_APROBAR) {
    if (!datos.paso || datos.gastoEnMetaAds || datos.migracionDestructiva?.length) return "POR_REVISAR";
    return esperaPorZonaQueFalla(datos.esperaPor) ? "ERROR" : "SUBIENDO";
  }
  if (!datos.paso || zonasQuePidenTuSi(datos.zonaProtegida).length > 0) return "POR_REVISAR";
  const frena = esperaFrenaLaSubida(datos.esperaPor, datos.tareaAprobadaPorElDueno) || Boolean(datos.migracionDestructiva?.length);
  if ((datos.subeSolo || datos.aprobacionHeredada) && !frena) return "SUBIENDO";
  return soloChatsOBot(datos.zonaProtegida) && !esGastoEnMetaAds(datos.esperaPor) ? "ERROR" : "POR_REVISAR";
}

/* ───────────────────────────────────────────── el sí del dueño se hereda (27-oct-2026) ── */

/** Lo que queda en el historial cuando el sí del dueño se hereda al reconstruir la tarea. */
export const TEXTO_APROBACION_HEREDADA = "sube sola: el dueño ya la había aprobado (regla del dueño 27-oct)";

/**
 * ¿El historial de la tarjeta trae un sí del dueño? Una fila "aprobar" hecha por una persona (en pantalla o por voz): las
 * aprobaciones automáticas (via "automatica") no cuentan. Sirve para tarea, plan o subir. Sin base.
 */
export function aprobacionDelDuenoEnElHistorial(filas: readonly { accion: string; despues: unknown }[]): boolean {
  return filas.some((fila) => {
    if (fila.accion !== "aprobar") return false;
    const via = (fila.despues as { via?: unknown } | null)?.via;
    return via === "pantalla" || via === "voz";
  });
}

/**
 * ¿El dueño aprobó la TAREA (30-oct-2026)? Una fila "aprobar" con momento "tarea" y via "pantalla" o "voz" (como las
 * escribe registroDeAprobacion). La aprobación automática (via "automatica") o una fila sin via no cuentan. Una hija que
 * heredó el sí de su madre con via "pantalla" cuenta. Sin base.
 */
export function tareaAprobadaPorElDuenoEnElHistorial(filas: readonly { accion: string; despues: unknown }[]): boolean {
  return filas.some((fila) => {
    if (fila.accion !== "aprobar") return false;
    const despues = fila.despues as { momento?: unknown; via?: unknown } | null;
    return despues?.momento === "tarea" && (despues.via === "pantalla" || despues.via === "voz");
  });
}

/**
 * ¿La ÚLTIMA aprobación del plan la dio una persona (pantalla o voz) y no la aprobación automática? (29-oct-2026) El
 * Coordinador no construye un plan con preguntas abiertas que se aprobó solo; si el dueño lo aprobó tal cual, sí.
 * `filas`: las filas "aprobar" del historial, de la más nueva a la más vieja.
 */
export function planAprobadoPorElDuenoEnElHistorial(filas: readonly { accion: string; despues: unknown }[]): boolean {
  const ultima = filas.find((fila) => fila.accion === "aprobar" && (fila.despues as { momento?: unknown } | null)?.momento === "plan");
  const via = (ultima?.despues as { via?: unknown } | null | undefined)?.via;
  return via === "pantalla" || via === "voz";
}

/** ¿Lo que dejó el Coordinador en `esperaPor` es solo que faltaba su prueba extra (no un envío ni un gasto)? */
export function esperaSoloPorLaPruebaExtra(esperaPor: string | null | undefined): boolean {
  return typeof esperaPor === "string" && /^falta la prueba de que/i.test(esperaPor.trim());
}

/**
 * Regla del dueño (27-oct-2026): lo que él ya aprobó vale aunque la tarea se reconstruya o se repare; no se le pide dos veces.
 * Hereda solo si el historial trae su sí, el motivo de espera del Coordinador no frena (esperaFrenaLaSubida: un envío nuevo
 * en chats, la simulación V3, gasto en Meta Ads o dinero de una tarea sin sí humano), el plan y la tarjeta no tocan dinero
 * ni gasto en Meta Ads (con la tarea aprobada a mano, el dinero de Gestión no frena: un solo sí, 1-nov-2026) y la migración no
 * es destructiva. Devuelve el motivo de por qué NO hereda, o null si hereda.
 */
export function porQueNoHeredaLaAprobacion(datos: {
  historial: readonly { accion: string; despues: unknown }[];
  titulo: string;
  detalle: string;
  plan: string | null;
  esperaPor?: string | null;
  migracionDestructiva?: readonly string[] | null;
}): string | null {
  if (!aprobacionDelDuenoEnElHistorial(datos.historial)) return "no hay un sí del dueño en el historial";
  // Un solo sí de verdad (1-nov-2026): con el sí humano ya dado, el motivo del Coordinador no frena. Solo el gasto en Meta
  // Ads, el dinero de una tarea que nadie aprobó a mano o una prueba extra de zona que falló (esperaFrenaLaSubida).
  const tareaAprobada = tareaAprobadaPorElDuenoEnElHistorial(datos.historial);
  if (datos.esperaPor && !esperaSoloPorLaPruebaExtra(datos.esperaPor) && esperaFrenaLaSubida(datos.esperaPor, tareaAprobada)) {
    return `el Coordinador dejó un motivo para esperar (${datos.esperaPor})`;
  }
  if (datos.migracionDestructiva?.length) return "la migración tiene cambios destructivos";
  const plan = porQueElPlanEsperaTuSi(datos.plan ?? "", { tareaAprobadaPorElDueno: tareaAprobada });
  if (plan) return plan;
  // Con la tarea aprobada a mano, que su texto hable de dinero ya no pide otro sí.
  if (tareaAprobada) return null;
  return porQueLaTareaEsperaTuSi({ titulo: datos.titulo, detalle: datos.detalle, zonaProtegida: [], zonasQueEsperan: [] });
}

/* ───────────────────────────────────────────────────────────────────── aprobaciones ── */

export const MOMENTOS_DE_APROBACION = ["tarea", "plan", "subir"] as const;
export type MomentoDeAprobacion = (typeof MOMENTOS_DE_APROBACION)[number];

export const NOMBRE_DEL_MOMENTO: Record<MomentoDeAprobacion, string> = {
  tarea: "la tarea",
  plan: "el plan",
  subir: "subir a producción",
};

export type ViaDeAprobacion = "pantalla" | "voz";

/**
 * El sí final (subir a producción) lo da SOLO el dueño del negocio. Si algún día se quiere que un
 * aprobador con `puedeSubir` también pueda, se cambia esto a false (y nada más).
 */
export const SI_FINAL_SOLO_DUENO = true;

/* ──────────────────────────────────────────────────────────── aprobador de Sistemas (prueba) ── */

/** El alcance de Emanuel como responsable de Sistemas. */
export const ALCANCE_SISTEMAS = "SISTEMAS";
/** Las áreas de Tecnología que puede aprobar (las demás, como Ventas o Marketing, son del dueño). */
export const AREAS_DE_TECNOLOGIA: readonly AreaDeAlerta[] = ["CRM Ventas", "Gestión", "CRM Marketplace", "Coordinador", "General"];
/** Último día (incluido, día de Bogotá) del periodo de prueba. Prorrogar = cambiar este valor o el ajuste del negocio. */
export const PRUEBA_SISTEMAS_HASTA = "2026-11-29";
export const MENSAJE_DINERO_O_META = "Esta tarjeta toca dinero o Meta Ads: la aprueba Alexander.";

/** ¿Sigue vigente el permiso de prueba? Compara el día de Bogotá (UTC-5 todo el año) con el último día. */
export function permisoDeSistemasVigente(ahora: Date, hasta: string = PRUEBA_SISTEMAS_HASTA): boolean {
  const hoy = new Date(ahora.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(hasta) && hoy <= hasta;
}

/** Lo que se mira de una tarjeta para saber si Emanuel la puede aprobar. */
export type TarjetaParaSistemas = {
  titulo: string;
  detalle: string;
  plan: string | null;
  area: string | null;
  /** Lo que no se puede editar a mano (el resumen y las pruebas del Coordinador, el motivo del riesgo): también cuenta para el límite. */
  extra?: string | null;
};

/** ¿La tarjeta toca dinero de Gestión o Meta Ads? Mira el título, la descripción, el plan, el área y la zona. Ante la duda, sí. */
export function tarjetaTocaDineroOMetaAds(tarjeta: TarjetaParaSistemas, zonaProtegida: readonly string[]): boolean {
  if (zonaProtegida.includes("META_ADS")) return true;
  return tocaDineroOMetaAds([tarjeta.titulo, tarjeta.detalle, tarjeta.plan ?? "", tarjeta.area ?? "", tarjeta.extra ?? ""].join("\n"));
}

/**
 * ¿Por qué un aprobador SISTEMAS NO puede con esta tarjeta? null = puede. Sin saber la tarjeta, no puede.
 * Un área desconocida solo se acepta si la tarjeta es de un repo de desarrollo (es trabajo técnico).
 */
export function vetoDeSistemas(
  persona: PersonaQueAprueba,
  tarjeta: TarjetaParaSistemas | null | undefined,
  repo: string | null,
  zonaProtegida: readonly string[],
  ahora: Date,
): string | null {
  if (!permisoDeSistemasVigente(ahora, persona.sistemasHasta)) {
    return "El permiso de prueba de Sistemas ya venció: aprueba el dueño del negocio.";
  }
  if (!tarjeta) return "No se pudo comprobar de qué área es la tarjeta: la aprueba el dueño del negocio.";
  if (zonaProtegida.length) return "Esta tarjeta toca una zona protegida: la aprueba solo el dueño, en la pantalla.";
  if (tarjetaTocaDineroOMetaAds(tarjeta, zonaProtegida)) return MENSAJE_DINERO_O_META;
  const area = leerAreaDeAlerta(tarjeta.area ?? "");
  const esTecnologia = area
    ? AREAS_DE_TECNOLOGIA.includes(area)
    : Boolean(repo) && (REPOS_DE_DESARROLLO as readonly string[]).includes(repo as string);
  return esTecnologia ? null : "Tu permiso de Sistemas cubre solo tarjetas de Tecnología (CRM Ventas, Gestión, CRM Marketplace, Coordinador y General).";
}

export function esMomento(valor: unknown): valor is MomentoDeAprobacion {
  return typeof valor === "string" && (MOMENTOS_DE_APROBACION as readonly string[]).includes(valor);
}

/** Texto en minúsculas, sin tildes y con espacios simples, para comparar lo que dijo la persona. */
function normalizar(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * ¿El texto de confirmación dice de verdad "sí, apruebo"? Al menos 8 caracteres, con la palabra "sí"
 * (o "si") y la palabra "apruebo", sin importar tildes ni mayúsculas. "No apruebo" no vale.
 */
export function textoDeConfirmacionValido(texto: unknown): Veredicto {
  const COMO = 'Tiene que ser lo que dijo la persona, por ejemplo: "sí, apruebo".';
  if (typeof texto !== "string" || texto.trim().length < 8) {
    return `Falta el texto de confirmación (mínimo 8 caracteres). ${COMO}`;
  }
  const limpio = normalizar(texto);
  if (!/(^|[^a-z])si([^a-z]|$)/.test(limpio) || !/(^|[^a-z])apruebo([^a-z]|$)/.test(limpio)) {
    return `El texto de confirmación tiene que decir "sí" y "apruebo". ${COMO}`;
  }
  if (/(^|[^a-z])no (lo )?apruebo([^a-z]|$)/.test(limpio)) {
    return 'El texto dice "no apruebo": no se aprueba.';
  }
  return null;
}

/**
 * ¿El texto de confirmación dice de verdad "sí, bórrala"? Al menos 8 caracteres, con la palabra "sí"
 * (o "si") y una palabra de borrar ("borra", "bórrala", "bórralo", "elimínala"...), sin importar
 * tildes ni mayúsculas. "No la borres" no vale. Lo usa borrar_tarjeta (borrado por voz).
 */
export function textoDeConfirmacionParaBorrar(texto: unknown): Veredicto {
  const COMO = 'Tiene que ser lo que dijo la persona, por ejemplo: "sí, bórrala".';
  if (typeof texto !== "string" || texto.trim().length < 8) {
    return `Falta el texto de confirmación (mínimo 8 caracteres). ${COMO}`;
  }
  const limpio = normalizar(texto);
  if (!/(^|[^a-z])si([^a-z]|$)/.test(limpio) || !/(^|[^a-z])(borr|elimin)[a-z]*/.test(limpio)) {
    return `El texto de confirmación tiene que decir "sí" y "borrar" (bórrala, elimínala). ${COMO}`;
  }
  if (/(^|[^a-z])no (la |lo )?(borr|elimin)/.test(limpio)) {
    return 'El texto dice "no la borres": no se borra.';
  }
  return null;
}

/**
 * ¿El texto de confirmación dice de verdad "sí, márcala hecha"? Al menos 8 caracteres, con la palabra
 * "sí" (o "si") y "hecha" o "hecho", sin importar tildes ni mayúsculas. "No la marques hecha" no vale.
 * Lo usa cambiar_estado_tarjeta para el HECHO a mano por voz.
 */
export function textoDeConfirmacionParaHecho(texto: unknown): Veredicto {
  const COMO = 'Tiene que ser lo que dijo la persona, por ejemplo: "sí, márcala hecha".';
  if (typeof texto !== "string" || texto.trim().length < 8) {
    return `Falta el texto de confirmación (mínimo 8 caracteres). ${COMO}`;
  }
  const limpio = normalizar(texto);
  if (!/(^|[^a-z])si([^a-z]|$)/.test(limpio) || !/(^|[^a-z])hech[ao]([^a-z]|$)/.test(limpio)) {
    return `El texto de confirmación tiene que decir "sí" y "hecha" (o "hecho"). ${COMO}`;
  }
  // Cualquier "no" o una pregunta (¿sí la marco hecha?) no es una orden del dueño.
  if (/(^|[^a-z])(no|nunca|tampoco)([^a-z]|$)/.test(limpio) || /[?¿]/.test(texto)) {
    return 'El texto tiene un "no" o es una pregunta: no es una orden clara de marcarla hecha.';
  }
  if (!/(^|[^a-z])(marc|pon|dej|cierr|pas|dal)[a-z]*/.test(limpio)) {
    return `El texto de confirmación tiene que decir "márcala" (o "ponla", "déjala") además de "sí" y "hecha". ${COMO}`;
  }
  return null;
}

/**
 * ¿El texto de confirmación dice de verdad "sí, escríbelo en el cerebro"? Al menos 8 caracteres, con la
 * palabra "sí" (o "si") y un verbo de escribir ("escribe", "escríbelo", "guárdalo", "anótalo", "agrégalo",
 * "pásalo"), sin importar tildes ni mayúsculas. Cualquier "no" o una pregunta no es una orden del dueño.
 * Lo usa cerebro_escribir (escribir en el Drive por voz).
 */
export function textoDeConfirmacionParaCerebro(texto: unknown): Veredicto {
  const COMO = 'Tiene que ser lo que dijo la persona, por ejemplo: "sí, escríbelo en el cerebro".';
  if (typeof texto !== "string" || texto.trim().length < 8) {
    return `Falta el texto de confirmación (mínimo 8 caracteres). ${COMO}`;
  }
  const limpio = normalizar(texto);
  if (!/(^|[^a-z])si([^a-z]|$)/.test(limpio) || !/(^|[^a-z])(escrib|guard|anot|agreg|pas|document)[a-z]*/.test(limpio)) {
    return `El texto de confirmación tiene que decir "sí" y escribir/guardar ("escríbelo", "guárdalo"). ${COMO}`;
  }
  if (/(^|[^a-z])(no|nunca|tampoco)([^a-z]|$)/.test(limpio) || /[?¿]/.test(texto)) {
    return 'El texto tiene un "no" o es una pregunta: no es una orden clara de escribirlo en el cerebro.';
  }
  return null;
}

/** Lo que se sabe de la cuenta que aprueba para decidir si es la dueña del negocio. */
export type CuentaQueAprueba = {
  nombre: string;
  correo: string | null;
  /** User.role: ADMIN (de la plataforma), EMPLEADO o CLIENTE. */
  tipoCuenta: string | null;
  /** Es miembro activo de este negocio. */
  miembroActivo: boolean;
  /** Su rol en el negocio (WorkspaceMember.role), si es miembro activo. */
  rolEnNegocio: string | null;
  /** Es la cuenta dueña registrada de este negocio (Workspace.ownerId). */
  esDuenaRegistrada: boolean;
  /** La dueña registrada del negocio, para decirla en el error. */
  duena: { nombre: string; correo: string | null } | null;
};

/**
 * ¿Esta cuenta es la dueña del negocio para el Tablero IA? Tiene que ser miembro activo y, además:
 *  - la cuenta dueña registrada de ESE negocio (Workspace.ownerId), sea CLIENTE o ADMIN de la
 *    plataforma (Alexander usa una cuenta ADMIN para su negocio); o
 *  - una cuenta CLIENTE con rol OWNER en el negocio (la regla de siempre).
 * Ser ADMIN de la plataforma por sí solo no da poder de dueño: un ADMIN que no es la dueña registrada
 * de este negocio no lo es. Solo para el Tablero IA: client-workspace-access.ts no cambia.
 */
export function esDuenoDelNegocio(cuenta: CuentaQueAprueba): boolean {
  if (!cuenta.miembroActivo) return false;
  if (cuenta.esDuenaRegistrada && (cuenta.tipoCuenta === "CLIENTE" || cuenta.tipoCuenta === "ADMIN")) return true;
  return cuenta.tipoCuenta === "CLIENTE" && cuenta.rolEnNegocio === "OWNER";
}

/**
 * Por qué esta cuenta no cuenta como dueña del negocio, con su nombre y correo, y qué hacer. null si
 * es la dueña. Por voz, la cuenta es la de la clave de Claude: la que la creó.
 */
export function motivoNoEsDueno(cuenta: CuentaQueAprueba, via: ViaDeAprobacion): string | null {
  if (esDuenoDelNegocio(cuenta)) return null;
  const quien = `${cuenta.nombre}${cuenta.correo ? ` (${cuenta.correo})` : ""}`;
  const duena = cuenta.duena
    ? `la dueña es ${cuenta.duena.nombre}${cuenta.duena.correo ? `, ${cuenta.duena.correo}` : ""}`
    : "el negocio no tiene cuenta dueña registrada";
  let motivo: string;
  if (!cuenta.miembroActivo) {
    motivo = cuenta.esDuenaRegistrada
      ? "está registrada como dueña, pero no es miembro activo de este negocio"
      : `no es miembro activo de este negocio (${duena})`;
  } else if (cuenta.tipoCuenta === "ADMIN") {
    motivo = `es ADMIN de la plataforma, pero no es la cuenta dueña de este negocio (${duena})`;
  } else if (cuenta.tipoCuenta === "CLIENTE") {
    motivo = `es CLIENTE, pero no es dueña de este negocio (${duena})`;
  } else {
    motivo = `es una cuenta ${cuenta.tipoCuenta ?? "sin tipo"}, no la dueña de este negocio (${duena})`;
  }
  if (via === "voz") {
    const queHacer =
      !cuenta.miembroActivo && cuenta.esDuenaRegistrada
        ? "Hay que volver a activarla como miembro del negocio."
        : "Crea la clave de Claude entrando con la cuenta dueña y cámbiala en Claude.";
    return `La conexión llegó con la cuenta ${quien}: ${motivo}. ${queHacer}`;
  }
  return `Entraste con la cuenta ${quien}: ${motivo}.`;
}

export type PersonaQueAprueba = {
  /** Dueña del negocio (esDuenoDelNegocio). Aprueba todo implícitamente y es la única con el sí final. */
  esDueno: boolean;
  /** ADMIN de la plataforma: como en la fase 1, aprueba la tarea y el plan en la pantalla. */
  esAdminPlataforma: boolean;
  /** Su fila en AprobadorTablero, si la tiene. */
  aprobador: { alcance: string; puedeSubir: boolean } | null;
  /** Último día (AAAA-MM-DD) del permiso de un aprobador SISTEMAS; sin valor, PRUEBA_SISTEMAS_HASTA. */
  sistemasHasta?: string;
  /** La cuenta, para decir en el error con quién llegó y por qué no es la dueña. */
  cuenta?: CuentaQueAprueba;
};

/**
 * ¿Esta persona puede responder por voz la pregunta del Coordinador en esta tarjeta? null = puede; si no, el texto del error.
 * Nunca mientras el Coordinador la trabaja (salvo con una duda que sigue sin responder: ahí en cualquier estado). La cuenta dueña siempre; Sistemas solo si vetoDeSistemas (ya calculado) no lo impide.
 * Si la tarjeta no espera respuesta, lo dice el servicio («Esta tarjeta no está esperando una respuesta del dueño.»).
 */
export function puedeResponderPorVoz(datos: {
  estado: string;
  persona: PersonaQueAprueba;
  vetoDeSistemas: string | null;
  /** Hay una duda que sigue (sigueCon) sin responder: se puede responder en cualquier estado, aunque el Coordinador trabaje. */
  conDudaQueSigue?: boolean;
}): string | null {
  if (!datos.conDudaQueSigue && ["PLANEANDO", "EN_CURSO", "SUBIENDO"].includes(datos.estado)) {
    return "El Coordinador está trabajando esta tarjeta ahora: no se responde hasta que la suelte.";
  }
  const { persona } = datos;
  if (persona.esDueno) return null;
  if (persona.aprobador?.alcance === ALCANCE_SISTEMAS) return datos.vetoDeSistemas;
  return `Solo responde el dueño del negocio (o Sistemas en tarjetas de Tecnología). Llegó la cuenta ${persona.cuenta?.nombre ?? "desconocida"}.`;
}

/** " " + el motivo de por qué no es la dueña, si se sabe la cuenta; "" si no. */
function conLaCuenta(persona: PersonaQueAprueba, via: ViaDeAprobacion) {
  const motivo = persona.cuenta ? motivoNoEsDueno(persona.cuenta, via) : null;
  return motivo ? ` ${motivo}` : "";
}

export type PedidoDeAprobacion = {
  momento: unknown;
  via: ViaDeAprobacion;
  origen: OrigenCambio;
  estado: EstadoTarjetaTablero;
  requiereAprobacion: boolean;
  usaEstados: boolean;
  repo: string | null;
  zonaProtegida: readonly string[];
  tienePlan: boolean;
  /** resultado.paso del Coordinador (solo cuenta true). */
  resultadoPaso: boolean;
  textoConfirmacion?: unknown;
  persona: PersonaQueAprueba;
  /**
   * La vía de la última aprobación vigente (del historial; null si no hay). Con ella, una APROBADO o PLAN_APROBADO que
   * espera la pantalla (aprobada por voz y toca LIBRO_V3 / META_ADS, 28-oct-2026) se puede volver a aprobar en la pantalla.
   */
  viaDeLaUltimaAprobacion?: string | null;
  /** La tarjeta (para el aprobador SISTEMAS: su área y si toca dinero o Meta Ads). */
  tarjeta?: TarjetaParaSistemas | null;
  /** El momento de la aprobación (solo cambia la vigencia del permiso de prueba; por defecto, ahora). */
  ahora?: Date;
};

/** ¿Esta persona puede aprobar este momento de esta tarjeta? (sin mirar el estado) */
export function personaPuedeAprobarMomento(
  persona: PersonaQueAprueba,
  momento: MomentoDeAprobacion,
  via: ViaDeAprobacion,
  repo: string | null,
  zonaProtegida: readonly string[],
  tarjeta?: TarjetaParaSistemas | null,
  ahora: Date = new Date(),
): Veredicto {
  const esSistemas = !persona.esDueno && persona.aprobador?.alcance === ALCANCE_SISTEMAS;
  if (momento === "subir") {
    // Emanuel (prueba): da el sí final solo en lo suyo; todo lo demás sigue siendo del dueño.
    if (esSistemas) return vetoDeSistemas(persona, tarjeta, repo, zonaProtegida, ahora);
    const puede = persona.esDueno || (!SI_FINAL_SOLO_DUENO && Boolean(persona.aprobador?.puedeSubir));
    return puede ? null : `El sí final (subir a producción) lo da solo el dueño del negocio.${conLaCuenta(persona, via)}`;
  }
  if (zonaProtegida.length && !persona.esDueno) {
    return `Esta tarjeta toca una zona protegida: la aprueba solo el dueño, en la pantalla.${conLaCuenta(persona, via)}`;
  }
  if (persona.esDueno) return null;
  if (via === "pantalla" && persona.esAdminPlataforma) return null;
  const alcance = persona.aprobador?.alcance;
  if (alcance === ALCANCE_SISTEMAS) return vetoDeSistemas(persona, tarjeta, repo, zonaProtegida, ahora);
  if (alcance === "TODO") return null;
  if (alcance === "DESARROLLO") {
    return repo && (REPOS_DE_DESARROLLO as readonly string[]).includes(repo)
      ? null
      : "Tu alcance es DESARROLLO: apruebas solo tarjetas con repo gestion o aizencrm.";
  }
  return `No puedes aprobar en este tablero: aprueba el dueño del negocio o un aprobador que él agregue.${conLaCuenta(persona, via)}`;
}

/**
 * ¿A qué estado pasa la tarjeta al aprobar ese momento desde ese estado? Error si no corresponde.
 *  - tarea: POR_APROBAR -> APROBADO; desde ERROR (reintentar) -> APROBADO, y el Coordinador planea de nuevo.
 *  - plan:  PLAN_LISTO -> PLAN_APROBADO; desde ERROR (reintentar con el mismo plan) -> PLAN_APROBADO.
 *  - subir: POR_REVISAR con resultado.paso = true -> SUBIENDO (pendiente: lo toma el Coordinador).
 *  - `esperaLaPantalla` (28-oct-2026): una APROBADO / PLAN_APROBADO que el Coordinador no toma por la vía de su aprobación
 *    se vuelve a aprobar (queda en el mismo estado, con la aprobación nueva en el historial).
 */
export function destinoDeLaAprobacion(
  momento: MomentoDeAprobacion,
  estado: EstadoTarjetaTablero,
  datos: { repo: string | null; tienePlan: boolean; resultadoPaso: boolean; esperaLaPantalla?: boolean },
): { a: EstadoTarjetaTablero } | { error: string } {
  if (momento === "tarea") {
    if (estado === "POR_APROBAR") return { a: "APROBADO" };
    if (estado === "ERROR") return { a: "APROBADO" };
    if (estado === "APROBADO" && datos.esperaLaPantalla) return { a: "APROBADO" };
    if (estado === "APROBADO") return { error: "La tarea ya está aprobada." };
    return { error: `La tarea se aprueba cuando está POR_APROBAR (o se reintenta desde ERROR). Está ${estado}.` };
  }
  if (!datos.repo) {
    return { error: "Esta tarjeta no tiene repo: no la ejecuta el Coordinador, así que no tiene plan ni subida. Se aprueba la tarea." };
  }
  if (momento === "plan") {
    if (estado === "PLAN_APROBADO" && datos.esperaLaPantalla && datos.tienePlan) return { a: "PLAN_APROBADO" };
    if (estado !== "PLAN_LISTO" && estado !== "ERROR") {
      return { error: `El plan se aprueba cuando está PLAN_LISTO (o se reintenta desde ERROR). Está ${estado}.` };
    }
    if (!datos.tienePlan) return { error: "La tarjeta no tiene plan todavía: no hay plan que aprobar." };
    return { a: "PLAN_APROBADO" };
  }
  if (estado !== "POR_REVISAR") {
    return { error: `Subir a producción se aprueba cuando está POR_REVISAR. Está ${estado}.` };
  }
  if (!datos.resultadoPaso) {
    return { error: "El Coordinador no dijo que todo pasó (resultado.paso no es sí): no se sube. Revisa el resultado." };
  }
  return { a: "SUBIENDO" };
}

/** La regla completa de una aprobación (la pantalla y aprobar_tarjeta del MCP). */
export function puedeAprobarMomento(pedido: PedidoDeAprobacion): { a: EstadoTarjetaTablero; momento: MomentoDeAprobacion } | { error: string } {
  if (!esMomento(pedido.momento)) {
    return { error: `Momento desconocido. Van: ${MOMENTOS_DE_APROBACION.join(", ")}.` };
  }
  const momento = pedido.momento;
  if (!pedido.requiereAprobacion || !pedido.usaEstados) {
    return { error: "Ese tipo de tarjeta no pide aprobación: no hay nada que aprobar." };
  }
  if (pedido.origen === "TRABAJADOR") {
    return { error: "El Coordinador nunca aprueba." };
  }
  if ((pedido.origen === "MCP") !== (pedido.via === "voz")) {
    return { error: "Por el MCP se aprueba solo con la confirmación de la persona (via voz); en la pantalla, con el botón." };
  }
  if (pedido.via === "voz") {
    // Bot de ventas, Meta Ads, libro V3 y chats se aprueban también por voz (chats desde el 26-oct-2026).
    const soloPantalla = zonasQuePidenTuSi(pedido.zonaProtegida);
    if (soloPantalla.length) {
      return {
        error: `Esta tarjeta toca una zona protegida (${soloPantalla.join(", ")}): se aprueba solo en la pantalla.`,
      };
    }
    const texto = textoDeConfirmacionValido(pedido.textoConfirmacion);
    if (texto) return { error: texto };
  }
  const quien = personaPuedeAprobarMomento(pedido.persona, momento, pedido.via, pedido.repo, pedido.zonaProtegida, pedido.tarjeta, pedido.ahora);
  if (quien) return { error: quien };
  const destino = destinoDeLaAprobacion(momento, pedido.estado, {
    repo: pedido.repo,
    tienePlan: pedido.tienePlan,
    resultadoPaso: pedido.resultadoPaso,
    // Solo en la pantalla: volver a aprobar por voz no la destraba (para LIBRO_V3 / META_ADS la voz no basta).
    esperaLaPantalla:
      pedido.via === "pantalla" &&
      pedido.viaDeLaUltimaAprobacion !== undefined &&
      !laAprobacionDejaArrancar(pedido.zonaProtegida, pedido.viaDeLaUltimaAprobacion),
  });
  if ("error" in destino) return destino;
  return { a: destino.a, momento };
}

/** Lo que queda en `HistorialTarjeta.despues` de una aprobación. */
export type RegistroDeAprobacion = {
  estado: EstadoTarjetaTablero;
  momento: MomentoDeAprobacion;
  via: ViaDeAprobacion;
  quienNombre: string;
  userId: string;
  textoConfirmacion: string | null;
  /** "aprobado por voz" o "aprobado en pantalla". */
  como: string;
  /** true cuando aprobó Emanuel con el permiso de prueba de Sistemas (queda marcado en el historial). */
  periodoDePrueba?: true;
};

export function registroDeAprobacion(datos: Omit<RegistroDeAprobacion, "como">): RegistroDeAprobacion {
  const como = datos.via === "voz" ? "aprobado por voz" : "aprobado en pantalla";
  return { ...datos, como: datos.periodoDePrueba ? `${como} (periodo de prueba)` : como };
}

/* ───────────────────────────────────────────────────────────────────── hecho a mano ── */

export const MAXIMO_NOTA_HECHO_A_MANO = 500;

/**
 * El commit de un HECHO a mano: el código del cambio (de 7 a 40 letras y números) o un link de GitHub.
 * null si no vino (es opcional); el texto limpio si está bien; { error } si está mal escrito.
 */
export function commitDeEntrada(valor: unknown): string | null | { error: string } {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "string") return { error: "El commit tiene que ser texto: el código (7 a 40 letras y números) o un link de GitHub." };
  const limpio = valor.trim();
  if (!limpio) return null;
  if (/^[0-9a-f]{7,40}$/i.test(limpio)) return limpio;
  if (/^https:\/\/github\.com\/\S+$/i.test(limpio) && limpio.length <= 300) return limpio;
  return { error: "El commit está mal escrito: tiene que ser el código del cambio (7 a 40 letras y números, como abc1234) o un link de GitHub (https://github.com/...)." };
}

export type PedidoDeHechoAMano = {
  via: ViaDeAprobacion;
  origen: OrigenCambio;
  estado: EstadoTarjetaTablero;
  usaEstados: boolean;
  repo: string | null;
  textoConfirmacion?: unknown;
  nota: unknown;
  commit?: unknown;
  persona: PersonaQueAprueba;
};

/**
 * ¿Esta persona puede marcar hecho a mano? El dueño del negocio y, desde el 3-nov-2026 (decisión del
 * dueño: "personal de confianza", sin fecha de vencimiento), Emanuel: el aprobador con alcance SISTEMAS.
 * Para él NO se usa vetoDeSistemas (el filtro de dinero y Meta Ads ni el vencimiento de la prueba): el
 * hecho a mano solo cambia el estado de la tarjeta. Los demás aprobadores y el ADMIN de la plataforma, no.
 */
export function personaPuedeMarcarHechoAMano(persona: PersonaQueAprueba): boolean {
  return persona.esDueno || marcaHechoAManoPorSistemas(persona);
}

/** true cuando el que marca hecho a mano es Emanuel (Sistemas) y no el dueño: así queda en el historial. */
export function marcaHechoAManoPorSistemas(persona: PersonaQueAprueba): boolean {
  return !persona.esDueno && persona.aprobador?.alcance === ALCANCE_SISTEMAS;
}

/**
 * La regla de "marcar hecho a mano": una tarjeta CON repo en ERROR, FALLIDO o POR_REVISAR (nunca
 * mientras el Coordinador la tiene) la pasa a HECHO el dueño del negocio o Emanuel (Sistemas)
 * (personaPuedeMarcarHechoAMano), con una nota obligatoria (hasta 500 letras) y el commit opcional. Por
 * voz (MCP), además, el texto "sí, márcala hecha". Devuelve la nota y el commit ya limpios, o el error.
 */
export function puedeMarcarHechoAMano(
  pedido: PedidoDeHechoAMano,
): { nota: string; commit: string | null } | { error: string } {
  if (!pedido.usaEstados) return { error: "Las tarjetas de ese tipo (como Área) son carpetas: no tienen estado." };
  if (pedido.origen === "TRABAJADOR") return { error: "El Coordinador no marca hecho a mano." };
  if ((pedido.origen === "MCP") !== (pedido.via === "voz")) {
    return { error: "Por el MCP se marca solo con la confirmación del dueño (via voz); en la pantalla, con el botón." };
  }
  if (!pedido.repo) return { error: "Esta tarjeta no tiene repo: el HECHO a mano es solo para las que ejecuta el Coordinador." };
  if (estaTrabajando(pedido.estado)) {
    return { error: `El Coordinador tiene esta tarjeta en este momento (${pedido.estado}): no se marca hecha hasta que termine o falle.` };
  }
  if (!sePuedeMarcarHechoAMano(pedido.estado)) {
    return { error: `Solo se marca hecha a mano una tarjeta en ERROR, FALLIDO o POR_REVISAR. Está ${pedido.estado}.` };
  }
  if (pedido.via === "voz") {
    const texto = textoDeConfirmacionParaHecho(pedido.textoConfirmacion);
    if (texto) return { error: `${texto} ${COMO_MARCAR_HECHO_A_MANO}` };
  }
  if (!personaPuedeMarcarHechoAMano(pedido.persona)) {
    return { error: `Marcar hecho a mano lo hace solo el dueño del negocio o Emanuel (Sistemas).${conLaCuenta(pedido.persona, pedido.via)}` };
  }
  const nota = typeof pedido.nota === "string" ? pedido.nota.trim() : "";
  if (!nota) return { error: "Falta la nota: escribe en pocas palabras qué se hizo por fuera." };
  if (nota.length > MAXIMO_NOTA_HECHO_A_MANO) {
    return { error: `La nota es muy larga (máximo ${MAXIMO_NOTA_HECHO_A_MANO} letras).` };
  }
  const commit = commitDeEntrada(pedido.commit);
  if (commit !== null && typeof commit === "object") return commit;
  return { nota, commit };
}

/** Lo que queda en `HistorialTarjeta.despues` de un HECHO a mano (la acción es "estado"). */
export type RegistroDeHechoAMano = {
  estado: "HECHO";
  hechoAMano: true;
  via: ViaDeAprobacion;
  quienNombre: string;
  userId: string;
  nota: string;
  commit: string | null;
  textoConfirmacion: string | null;
  /** true cuando la marcó Emanuel (el aprobador SISTEMAS) y no el dueño. */
  porSistemas?: true;
  /** "marcado hecho a mano por el dueño (nombre)" o "marcado hecho a mano por Sistemas (nombre)". */
  como: string;
};

export function registroDeHechoAMano(datos: Omit<RegistroDeHechoAMano, "estado" | "hechoAMano" | "como">): RegistroDeHechoAMano {
  const quien = datos.porSistemas ? "Sistemas" : "el dueño";
  return { ...datos, estado: "HECHO", hechoAMano: true, como: `marcado hecho a mano por ${quien} (${datos.quienNombre})` };
}

/** ¿Este cambio del historial es un HECHO a mano? Lo dice su `despues`. */
export function esHechoAMano(cambio: { accion: string; despues: unknown }) {
  const despues = cambio.despues as { hechoAMano?: unknown } | null;
  return cambio.accion === "estado" && despues?.hechoAMano === true;
}

/* ───────────────────────────────────────────────────────────────────── el resultado ── */

export type ResultadoDelTrabajador = {
  resumen: string;
  pruebas: string;
  paso: boolean;
  rama: string | null;
  linkRama: string | null;
  commit: string | null;
  migracion: string | null;
  /** El Coordinador la quiere subir sola (su `subirSolo` está prendido). El CRM decide (destinoDelResultado). */
  subeSolo: boolean;
  /** El commit de main sobre el que construyó: si main no cambió, al subir no vuelve a compilar. */
  base: string | null;
  /** Qué motor hizo cada paso (23-oct-2026): { plan, construir, revisar } = "claude" | "codex". Solo si vino. */
  motor?: MotoresDelResultado;
  /** Qué modelo (Opus, Sonnet...) hizo cada paso. Lo elige el Coordinador con reglas fijas. Solo si vino. */
  modelo?: ModelosDelResultado;
  /** Los archivos que de verdad cambió (para la última revisión de riesgo). Solo si vino. */
  archivos?: string[];
  /** Lo destructivo que encontró en la migración nueva (DROP, UPDATE...). [] = nada. Solo si vino. */
  migracionDestructiva?: string[];
  /** Dónde se construyó (25-oct-2026): "aizen1", "nube" u "orquestador" (1-nov-2026). Solo si vino (un Coordinador viejo no lo manda). */
  construidoEn?: LugarDeConstruccion;
  /** El link de la sesión de Claude en la nube (solo claude.ai/code/session_…). Solo si se construyó en la nube. */
  linkSesion?: string;
  /** Cuántos segundos dijo la nube que tardó (la línea "resultado:" de su commit). */
  segundosNube?: number;
  /** El link de la corrida del workflow de GitHub Actions que probó la rama (solo github.com). Solo si vino. */
  linkWorkflow?: string;
  /** Dónde se compiló y probó: "github-actions" (la corrida de arriba), "aizen1" o "nube". Solo si vino. */
  verificadoEn?: VerificadoEn;
  /**
   * Por qué NO sube sola aunque su zona suba sola (24-oct-2026): "gasto en Meta Ads", "falta la simulación V3",
   * "mensaje nuevo a clientes". Lo escribe el Coordinador; la tarjeta lo muestra como "espera tu sí (motivo)" (solo si es gasto en Meta Ads o una zona que no sea de
   * CHATS / BOT_VENTAS) o, en CHATS / BOT_VENTAS, como el motivo del ERROR "construido, no sube: ...".
   */
  esperaPor?: string;
};

export type VerificadoEn = "github-actions" | "aizen1" | "nube";

export type MotoresDelResultado = Partial<Record<"plan" | "construir" | "revisar", "claude" | "codex">>;

/** Los motores que manda el Coordinador, limpios: solo pasos y motores conocidos. */
function motoresDeEntrada(valor: unknown): MotoresDelResultado | null {
  if (!valor || typeof valor !== "object") return null;
  const motores: MotoresDelResultado = {};
  for (const paso of ["plan", "construir", "revisar"] as const) {
    const motor = (valor as Record<string, unknown>)[paso];
    if (motor === "claude" || motor === "codex") motores[paso] = motor;
  }
  return Object.keys(motores).length ? motores : null;
}

const textoCorto = (valor: unknown, maximo: number) => (typeof valor === "string" ? valor.trim().slice(0, maximo) : "");
const textoONull = (valor: unknown, maximo: number) => textoCorto(valor, maximo) || null;

/** Lo que manda el Coordinador en /resultado, limpio. Un link que no sea https no se guarda. */
export function resultadoDeEntrada(valor: unknown): ResultadoDelTrabajador {
  const datos = (valor && typeof valor === "object" ? valor : {}) as Record<string, unknown>;
  const resumen = textoCorto(datos.resumen, 8000);
  if (!resumen) throw new Error("Falta el resumen del resultado.");
  const link = textoONull(datos.linkRama, 500);
  const motor = motoresDeEntrada(datos.motor);
  const modelo = modelosDeEntrada(datos.modelo);
  const archivos = archivosDeEntrada(datos.archivos);
  const destructivo = migracionDestructivaDeEntrada(datos.migracionDestructiva);
  const construidoEn = lugarDeEntrada(datos.construidoEn);
  // El link solo se guarda si se construyó en la nube (o en el orquestador) y es de claude.ai (nada de otros sitios).
  const linkSesion = esLugarDeLaNube(construidoEn) ? linkDeSesionDeEntrada(datos.linkSesion) : null;
  const segundosNube = esLugarDeLaNube(construidoEn) && typeof datos.segundosNube === "number" && Number.isFinite(datos.segundosNube) && datos.segundosNube >= 0 ? Math.round(datos.segundosNube) : null;
  // El link del workflow solo se guarda si es de github.com (nada de otros sitios).
  const enlaceWorkflow = textoONull(datos.linkWorkflow, 500);
  const linkWorkflow = enlaceWorkflow && /^https:\/\/github\.com\//.test(enlaceWorkflow) ? enlaceWorkflow : null;
  const esperaPor = textoONull(datos.esperaPor, 200);
  const verificadoEn: VerificadoEn | null = datos.verificadoEn === "github-actions" || datos.verificadoEn === "aizen1" || datos.verificadoEn === "nube" ? datos.verificadoEn : null;
  return {
    ...(construidoEn ? { construidoEn } : {}),
    ...(linkWorkflow ? { linkWorkflow } : {}),
    ...(verificadoEn ? { verificadoEn } : {}),
    ...(linkSesion ? { linkSesion } : {}),
    ...(segundosNube !== null ? { segundosNube } : {}),
    ...(motor ? { motor } : {}),
    ...(modelo ? { modelo } : {}),
    // Se guardan 100; la revisión de riesgo (trabajador.ts) mira la lista completa (hasta 300) del cuerpo.
    ...(archivos ? { archivos: archivos.slice(0, 100) } : {}),
    // Un `true` suelto (sin lista) se guarda como ["algo"]: no se pierde la señal de migración destructiva.
    ...(Array.isArray(destructivo) ? { migracionDestructiva: destructivo } : destructivo === true ? { migracionDestructiva: ["algo"] } : {}),
    resumen,
    pruebas: textoCorto(datos.pruebas, 8000),
    paso: datos.paso === true,
    rama: textoONull(datos.rama, 200),
    linkRama: link && /^https:\/\//.test(link) ? link : null,
    commit: textoONull(datos.commit, 80),
    migracion: textoONull(datos.migracion, 300),
    subeSolo: datos.subeSolo === true,
    base: textoONull(datos.base, 80),
    ...(esperaPor ? { esperaPor } : {}),
  };
}

/** Lo que vigiló el Coordinador 30 minutos después de subir una tarjeta de zona que sube sola. */
export type VigilanciaDeLaSubida = {
  zona: string;
  minutos: number;
  ok: boolean;
};

export function vigilanciaDeEntrada(valor: unknown): VigilanciaDeLaSubida | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const datos = valor as Record<string, unknown>;
  const zona = textoCorto(datos.zona, 80);
  if (!zona) return null;
  const minutos = typeof datos.minutos === "number" && Number.isFinite(datos.minutos) && datos.minutos >= 0 ? Math.round(datos.minutos) : 0;
  return { zona, minutos, ok: datos.ok === true };
}

/** La frase de la tarjeta cuando subió sola y se vigiló: "Subió sola (zona X) — vigilancia 30 min OK". */
export function fraseDeLaVigilancia(vigilancia: VigilanciaDeLaSubida): string {
  const zona = vigilancia.zona
    .split(",")
    .map((una) => una.trim())
    .map((una) => (esZona(una) ? NOMBRE_DE_LA_ZONA[una] : una))
    .join(", ");
  return `Subió sola (zona ${zona}) — vigilancia ${vigilancia.minutos} min OK`;
}

/**
 * Las 3 líneas fijas con que el agente termina de construir (26-oct-2026): "Qué se hizo:", "Qué se ve ahora:" y
 * "Qué revisar juntos:". El Coordinador las manda con la subida; cada una se recorta y las vacías se descartan.
 * Sin ninguna, null (el resumen del día se ve como antes).
 */
export type ResumenDeTresLineas = { hizo?: string; ahora?: string; revisar?: string };

export function resumenDeTresLineasDeEntrada(valor: unknown): ResumenDeTresLineas | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const datos = valor as Record<string, unknown>;
  const limpia = (dato: unknown) => textoCorto(dato, 300).replace(/\s+/g, " ").trim();
  const hizo = limpia(datos.hizo);
  const ahora = limpia(datos.ahora);
  const revisar = limpia(datos.revisar);
  if (!hizo && !ahora && !revisar) return null;
  return { ...(hizo ? { hizo } : {}), ...(ahora ? { ahora } : {}), ...(revisar ? { revisar } : {}) };
}

/**
 * El porqué de una reparación (27-nov-2026, parte 3 de «si una reparación falla por el mismo motivo, no repetir igual»): la causa
 * en una frase, qué cambia en el intento siguiente y por qué es distinto del anterior. El Coordinador lo manda con /reparar,
 * /soltar y /error, y queda en el `despues` de la fila del historial (se ve en ver_historial_tarjeta). Cada texto en una línea y
 * de máximo 300 letras; los vacíos se descartan. Sin ninguno (o un Coordinador viejo que no lo manda), null: no cambia nada.
 */
export type PorQueDeLaReparacion = { causa?: string; queCambia?: string; porQueEsDistinto?: string };

export function porQueDeEntrada(valor: unknown): PorQueDeLaReparacion | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const datos = valor as Record<string, unknown>;
  const limpia = (dato: unknown) => (typeof dato === "string" ? dato.replace(/\s+/g, " ").trim().slice(0, 300) : "");
  const causa = limpia(datos.causa);
  const queCambia = limpia(datos.queCambia);
  const porQueEsDistinto = limpia(datos.porQueEsDistinto);
  if (!causa && !queCambia && !porQueEsDistinto) return null;
  return { ...(causa ? { causa } : {}), ...(queCambia ? { queCambia } : {}), ...(porQueEsDistinto ? { porQueEsDistinto } : {}) };
}

/** Un link https (el del commit en GitHub), o null. */
export function linkDeEntrada(valor: unknown): string | null {
  const link = textoONull(valor, 500);
  return link && /^https:\/\//.test(link) ? link : null;
}

/** El plan como lo manda el trabajador: texto con saltos, no vacío, máximo 20.000 caracteres. */
export function planDeEntrada(valor: unknown): string {
  const plan = typeof valor === "string" ? valor.replace(/\r\n/g, "\n").trim().slice(0, 20_000) : "";
  if (!plan) throw new Error("Falta el plan.");
  return plan;
}

export type ReversionDelTrabajador = {
  /** El commit que se subió y no arrancó. */
  commit: string | null;
  /** El commit del revert en main (null si no se pudo deshacer). */
  revert: string | null;
  /** true = se deshizo; false = no se pudo (URGENTE: revisar a mano). */
  ok: boolean;
};

/** La reversión que manda el Coordinador en /error cuando el despliegue falló después de subir, o null. */
export function reversionDeEntrada(valor: unknown): ReversionDelTrabajador | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const datos = valor as Record<string, unknown>;
  return { commit: textoONull(datos.commit, 80), revert: textoONull(datos.revert, 80), ok: datos.ok === true };
}

/**
 * Lo que se guarda cuando el Coordinador manda a ERROR (o a reparar) sin motivo (30-oct-2026): nunca un texto vacío ni
 * uno sin datos, para que la tarjeta diga al menos en qué etapa y en qué intento pasó.
 */
export function sinMotivoDelCoordinador(etapa: string, intento: number, que: "motivo" | "causa" = "motivo"): string {
  return `El Coordinador no mandó ${que} (etapa ${etapa}, intento ${intento}).`;
}

/** El motivo de un error del Coordinador. */
export function motivoDeEntrada(valor: unknown, porDefecto = "El Coordinador no dijo el motivo."): string {
  const motivo = typeof valor === "string" ? valor.trim().slice(0, 4000) : "";
  return motivo || porDefecto;
}

/* ───────────────────────────────────────────────────────────────────── reparar, partir y esperar ── */

/*
  Cuando algo falla (24-oct-2026), el Coordinador diagnostica (categoría y causa en una línea), repara (no
  repite lo mismo), parte la tarjeta si es muy grande, espera si es el límite de Claude, y escala al dueño
  con un resumen de máximo 3 líneas después de TOPE_DE_REPARACIONES reparaciones. Cada paso deja una fila en
  IntentoTarjeta (el historial que se ve en la tarjeta). Las categorías y acciones son las mismas en el
  Coordinador (trabajador-tablero/lib/diagnostico.mjs).
*/

/** Cuántas reparaciones seguidas se le permiten a una tarjeta; la siguiente falla se escala al dueño. */
export const TOPE_DE_REPARACIONES = 3;
/** Cuántas esperas seguidas (sin contar como intento) aguanta antes de escalar. */
export const TOPE_DE_ESPERAS_SEGUIDAS = 5;
/** En cuántas partes se puede partir una tarjeta (de 2 a 4). */
export const MAXIMO_DE_PARTES = 4;
export const MINIMO_DE_PARTES = 2;

export const CATEGORIAS_DE_INTENTO = [
  "limite_claude",
  "pc_sobrecargado",
  "tiempo_agotado",
  "no_compila",
  "fallan_pruebas",
  "lint",
  "choca_con_main",
  "migracion",
  "no_cambio_nada",
  "carpeta_trabada",
  "tarea_muy_grande",
  "coordinador_cortado",
  "sesion_atascada",
  // 29-oct-2026: la nube no dejó resultado (o no dio señal) / dejó un commit "pregunta:" / el plan tiene preguntas abiertas.
  // El Coordinador no las repara solas: van directo a ERROR con el link (diagnostico.mjs: SIN_REPARACION_AUTOMATICA).
  "nube_sin_resultado",
  "nube_pregunta",
  "plan_con_preguntas",
  // 29-oct-2026: los 4 revisores (seguridad, experiencia, diseño, código) siguieron pidiendo cambios tras 2 vueltas de
  // corrección (trabajador-tablero/lib/revisores.mjs). Tampoco se repara sola: va a ERROR con lo que pidió el revisor.
  "revision_no_paso",
  // 29-oct-2026: la sesión de la nube iba a quedar sin el repo conectado (o la sesión fija del proyecto no responde): no puede subir
  // su rama. Tampoco se repara sola (trabajador-tablero/lib/nube.mjs: chequeo previo).
  "nube_sin_acceso_repo",
  // 31-oct-2026: lo nuevo de main y la tarea no encajan aunque el rebase no tuvo conflicto de texto. Siempre escala, no se
  // repara sola (diagnostico.mjs: SIN_REPARACION_AUTOMATICA).
  "choque_de_logica",
  // 24-nov-2026: la subida se revirtió por un error de código o de arranque. Sí cuenta como intento; con TOPE_INTENTOS_DE_SUBIDA
  // ya no se pide arreglo (causa-externa tipo "subida") y la tarjeta queda en ERROR, en la página de Alertas, sin WhatsApp.
  "subida_revertida",
  // 27-nov-2026: el plan nombra archivos del otro repo; el Coordinador le cambia el repo a la tarjeta y la vuelve a planear
  // (acción "cambiar-repo"). No cuenta como intento; tope TOPE_DE_CAMBIOS_DE_REPO.
  "repo_equivocado",
  // 27-nov-2026 (incidente T-956): DEPENDE_DE a una tarjeta HECHA a mano o FALLIDA cuyo código no está en main. Va directo a
  // ERROR con el motivo, sin reparación (trabajador-tablero/lib/diagnostico.mjs: SIN_REPARACION_AUTOMATICA).
  "depende_de_sin_main",
  // 29-nov-2026: el agente anota que le faltó una decisión del dueño y asumió algo (acción "decision-faltante"). Es solo un
  // registro: NO cuenta como intento y no cambia el estado de la tarjeta.
  "decision_faltante",
  // 9-dic-2026: la sesión del Coordinador dejó de latir 10 min y el reloj del CRM soltó la tarjeta. No cuenta como intento ni como
  // espera seguida, y nunca lleva a ERROR (queda en el historial marcada «no cuenta»).
  "sesion_muerta",
  "otra",
] as const;
export type CategoriaDeIntento = (typeof CATEGORIAS_DE_INTENTO)[number];

export const ACCIONES_DE_INTENTO = ["reparar", "partir", "esperar", "escalar"] as const;
export type AccionDeIntento = (typeof ACCIONES_DE_INTENTO)[number];

/** Cómo se dice en la pantalla lo que se hizo en cada intento. */
export const NOMBRE_DE_LA_ACCION_DE_INTENTO: Record<AccionDeIntento, string> = {
  reparar: "Reparó",
  partir: "La partió",
  esperar: "Esperó",
  escalar: "Te la pasó",
};

export const MAXIMO_CAUSA_DEL_INTENTO = 200;
export const MAXIMO_ERROR_DEL_INTENTO = 6000;
export const MAXIMO_LINEAS_DEL_RESUMEN = 3;
const MAXIMO_LINEA_DEL_RESUMEN = 300;
const MAXIMO_TITULO_DE_LA_PARTE = 120;
const MAXIMO_DETALLE_DE_LA_PARTE = 4000;
const MAXIMO_TITULO_DE_LA_TARJETA = 200;

export function esCategoria(valor: unknown): valor is CategoriaDeIntento {
  return typeof valor === "string" && (CATEGORIAS_DE_INTENTO as readonly string[]).includes(valor);
}

/** La categoría que manda el Coordinador: null si no vino, "otra" si no es una de la lista. */
export function categoriaDeEntrada(valor: unknown): CategoriaDeIntento | null {
  if (typeof valor !== "string" || !valor.trim()) return null;
  const limpia = valor.trim().toLowerCase();
  return esCategoria(limpia) ? limpia : "otra";
}

/** La causa en UNA línea (la primera con texto, espacios simples, máximo 200 letras). */
export function causaDeEntrada(valor: unknown, porDefecto = "El Coordinador no dijo la causa."): string {
  const lineas = typeof valor === "string" ? valor.split(/\r?\n/) : [];
  const primera = lineas.map((linea) => linea.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return primera.slice(0, MAXIMO_CAUSA_DEL_INTENTO) || porDefecto;
}

/** El error técnico de un intento, recortado a 6000 letras; null si no vino. */
export function errorDeIntentoDeEntrada(valor: unknown): string | null {
  const texto = typeof valor === "string" ? valor.trim().slice(0, MAXIMO_ERROR_DEL_INTENTO) : "";
  return texto || null;
}

/** El resumen que escribe el Coordinador al escalar: máximo 3 líneas con texto (cada una hasta 300 letras). */
export function resumenDeEscalada(valor: unknown, porDefecto = "El Coordinador no dijo el motivo."): string {
  const lineas = (typeof valor === "string" ? valor.split(/\r?\n/) : [])
    .map((linea) => linea.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAXIMO_LINEAS_DEL_RESUMEN)
    .map((linea) => linea.slice(0, MAXIMO_LINEA_DEL_RESUMEN));
  return lineas.join("\n") || porDefecto;
}

/**
 * Las estrategias que el Coordinador puede sugerir al reparar (solo se anotan en la causa del intento). 25-nov-2026: además de
 * opus y partir, sesion_nueva (la nube no dio señal: otra sesión), plan_nuevo, arreglo y nube.
 */
export const ESTRATEGIAS_DE_REPARACION = ["opus", "partir", "sesion_nueva", "plan_nuevo", "arreglo", "nube"] as const;
export type EstrategiaDeReparacion = (typeof ESTRATEGIAS_DE_REPARACION)[number];

/** La estrategia que sugiere el Coordinador al reparar: solo se anota (ESTRATEGIAS_DE_REPARACION); null si no vino o no es una. */
export function estrategiaDeEntrada(valor: unknown): EstrategiaDeReparacion | null {
  const limpia = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  return (ESTRATEGIAS_DE_REPARACION as readonly string[]).includes(limpia) ? (limpia as EstrategiaDeReparacion) : null;
}

/** La causa con la estrategia anotada al final, sin pasar de 200 letras. */
export function causaConEstrategia(causa: string, estrategia: EstrategiaDeReparacion | null): string {
  if (!estrategia) return causa;
  const cola = ` (estrategia: ${estrategia})`;
  return `${causa.slice(0, MAXIMO_CAUSA_DEL_INTENTO - cola.length)}${cola}`;
}

/* ── cambiar de repo (27-nov-2026) ── */

/** Cuántas veces se le puede cambiar el repo a una tarjeta; con estos cambios hechos, /cambiar-repo contesta 409. */
export const TOPE_DE_CAMBIOS_DE_REPO = 2;
const PREFIJO_DEL_CAMBIO_DE_REPO = "cambió de repo:";

/**
 * La línea del historial (y la causa del intento) de /cambiar-repo: "cambió de repo: <viejo> → <nuevo> (<causa>)" si el repo
 * cambia de verdad, o "vuelve a planear (<causa>)" si no llegó repo (o es el mismo).
 */
export function notaDeCambioDeRepo(viejo: string | null, nuevo: string | null, causa: string): string {
  if (!nuevo || nuevo === viejo) return `vuelve a planear (${causa})`;
  return `${PREFIJO_DEL_CAMBIO_DE_REPO} ${viejo ?? "sin repo"} → ${nuevo} (${causa})`;
}

/** Cuántas veces ya se le cambió el repo: las filas de intento "repo_equivocado" con un repo distinto (no las de solo volver a planear). */
export function cambiosDeRepo(intentos: readonly { categoria: string; causa?: string | null }[]): number {
  return intentos.filter((intento) => intento.categoria === "repo_equivocado" && (intento.causa ?? "").startsWith(PREFIJO_DEL_CAMBIO_DE_REPO)).length;
}

/** ¿Se puede cambiar de repo (o volver a planear por repo equivocado) una vez más? Con TOPE_DE_CAMBIOS_DE_REPO hechos, no. */
export function puedeCambiarDeRepo(cambios: number): Veredicto {
  return cambios >= TOPE_DE_CAMBIOS_DE_REPO
    ? `Ya se le cambió el repo ${cambios} veces (el tope es ${TOPE_DE_CAMBIOS_DE_REPO}): sigue con la reparación normal.`
    : null;
}

/** La etapa del intento: la que dice el Coordinador si es válida; si no, la que corresponde al estado de la tarjeta. */
export function etapaDeEntrada(valor: unknown, estado: EstadoTarjetaTablero): EtapaDelTrabajador {
  const limpia = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  if (limpia === "planear" || limpia === "construir" || limpia === "subir") return limpia;
  return ETAPA_DEL_ESTADO[estado] ?? "construir";
}

/**
 * A qué estado de la fila vuelve una tarjeta que se repara (sin ERROR). 25-nov-2026 (parte 3 de «las 4 fallas repetidas»): con la
 * estrategia `plan_nuevo` vuelve SIEMPRE a APROBADO, para planearse otra vez con el main de hoy (el plan viejo queda en el historial
 * de intentos). Con cualquier otra estrategia, o sin estrategia, como siempre.
 */
export function estadoTrasReparar(estado: EstadoTarjetaTablero, estrategia: EstrategiaDeReparacion | null = null): EstadoTarjetaTablero {
  if (estrategia === "plan_nuevo") return "APROBADO";
  return estado === "PLANEANDO" ? "APROBADO" : "PLAN_APROBADO";
}

/*
  TOPE DE INTENTOS REALES (28-nov-2026, parte 2 de «máximo 2 intentos por tarjeta»: el lado del CRM). El criterio es el mismo que
  usa el Coordinador en trabajador-tablero/lib/diagnostico.mjs (parte 1): las funciones de abajo y las de ese archivo DEBEN ser
  iguales (la lista de categorías que no cuentan, qué fila cuenta y desde dónde se cuenta). Si cambia una, cambia la otra.
*/

/** Cuántos intentos reales aguanta una tarjeta: con la falla que lo completa se escala (queda en ERROR y solo el dueño la mueve). */
export const TOPE_DE_INTENTOS_REALES = 2;

/** Lo que dejan las esperas por causa externa en la causa del intento: no son falla de la tarea y no se cuentan. */
export const MARCA_DE_CAUSA_EXTERNA = "[causa externa]";

/** Categorías que NO son falla de la tarea: no cuentan como intento real. Debe ser igual a NO_CUENTAN_COMO_INTENTO de diagnostico.mjs. */
export const NO_CUENTAN_COMO_INTENTO: ReadonlySet<string> = new Set([
  "limite_claude",
  "choca_con_main",
  "esperar_dependencia",
  "pc_sobrecargado",
  "carpeta_trabada",
  "sin_sesion",
]);

type IntentoParaContar = { accion?: string | null; categoria?: string | null; causa?: string | null };

/** ¿Este intento guardado cuenta como intento real? (sin mirar dónde empezó la cuenta; ver intentosReales) */
export function cuentaComoIntentoReal(intento: IntentoParaContar | null | undefined): boolean {
  if (!intento) return false;
  const categoria = String(intento.categoria ?? "");
  if (NO_CUENTAN_COMO_INTENTO.has(categoria)) return false;
  // 29-nov-2026: «decisión faltante» es solo un registro de lo que el agente asumió, no una falla de la tarea. Va aparte de
  // NO_CUENTAN_COMO_INTENTO porque esa lista tiene que ser igual a la de trabajador-tablero/lib/diagnostico.mjs.
  if (categoria === "decision_faltante" || categoria === "sesion_muerta") return false;
  // La reversión "falsa" no es falla del código; las esperas por causa externa llevan su marca o su acción propia.
  if (categoria === "reversion_falsa" || /reversi[oó]n falsa|no suma al tope de subidas/i.test(String(intento.causa ?? ""))) return false;
  if (intento.accion === "depender" || intento.accion === "causa_externa" || String(intento.causa ?? "").includes(MARCA_DE_CAUSA_EXTERNA)) return false;
  // Cada construcción o reparación que falló.
  if (intento.accion === "reparar" || intento.accion === "escalar") return true;
  // Cada subida revertida y cada cambio por repo equivocado.
  if (categoria === "subida_revertida" || categoria === "repo_equivocado") return true;
  // Cada vuelta soltada sin error pero con categoría (nube_sin_acceso_repo, coordinador_cortado…).
  return intento.accion === "esperar" && categoria !== "";
}

/** Los intentos desde la última escalada (la fila que dejó la tarjeta en ERROR). Sin escalada, todos. */
function intentosDesdeLaUltimaEscalada<T extends IntentoParaContar>(intentos: readonly (T | null | undefined)[] | null | undefined): T[] {
  const lista = (intentos ?? []).filter((intento): intento is T => Boolean(intento));
  const indice = lista.map((intento) => intento.accion).lastIndexOf("escalar");
  return indice >= 0 ? lista.slice(indice + 1) : lista;
}

/** Cuántos intentos reales lleva la tarjeta (del más viejo al más nuevo), contando desde la última escalada. Puro. */
export function intentosReales(intentos: readonly (IntentoParaContar | null | undefined)[] | null | undefined): number {
  return intentosDesdeLaUltimaEscalada(intentos).filter(cuentaComoIntentoReal).length;
}

/** Los intentos reales de una tarjeta que YA está en ERROR: su última fila es la `escalar` que la dejó ahí y es el último intento. */
export function intentosRealesDeUnaTarjetaEnError(intentos: readonly (IntentoParaContar | null | undefined)[] | null | undefined): number {
  const lista = (intentos ?? []).filter((intento): intento is IntentoParaContar => Boolean(intento));
  return lista.at(-1)?.accion === "escalar" ? intentosReales(lista.slice(0, -1)) + 1 : intentosReales(lista);
}

/**
 * ¿Se puede intentar otra vez? `intentos` son los de ahora (del más viejo al más nuevo), SIN la falla que se está contando.
 * Contando esa falla, si ya son TOPE_DE_INTENTOS_REALES devuelve el texto de por qué no. Con `yaEnError` la tarjeta ya está en
 * ERROR (la recogida): su última escalada ya es el último intento, no se suma otro.
 */
export function puedeIntentarOtraVez(
  intentos: readonly (IntentoParaContar | null | undefined)[] | null | undefined,
  { yaEnError = false }: { yaEnError?: boolean } = {},
): Veredicto {
  const reales = yaEnError ? intentosRealesDeUnaTarjetaEnError(intentos) : intentosReales(intentos) + 1;
  return reales >= TOPE_DE_INTENTOS_REALES
    ? `llegó al tope de ${TOPE_DE_INTENTOS_REALES} intentos: no se prueba otra vez; queda en ERROR con su explicación y solo el dueño la mueve con Reintentar.`
    : null;
}

/** ¿Se puede reparar una vez más? Con TOPE_DE_REPARACIONES hechas, no: el Coordinador tiene que escalar (/error). */
export function puedeReparar(reparaciones: number): Veredicto {
  return reparaciones >= TOPE_DE_REPARACIONES
    ? `Ya lleva ${reparaciones} reparaciones (el tope es ${TOPE_DE_REPARACIONES}): escala con /error y un resumen para el dueño.`
    : null;
}

/** Las esperas seguidas: las filas que no cuentan como intento después de la última que sí cuenta (lista del más viejo al más nuevo). */
export function esperasSeguidas(intentos: readonly { cuentaComoIntento: boolean; categoria?: string }[]): number {
  let esperas = 0;
  // Las filas "decision_faltante" y "sesion_muerta" son solo un registro: ni cuentan como intento ni como espera.
  for (let i = intentos.length - 1; i >= 0 && !intentos[i].cuentaComoIntento; i -= 1) {
    if (intentos[i].categoria !== "decision_faltante" && intentos[i].categoria !== "sesion_muerta") esperas += 1;
  }
  return esperas;
}

/**
 * Cuántos choques con main seguidos se reconstruyen sin gastar una reparación (31-oct-2026); el siguiente escala. Igual a
 * TOPE_DE_CHOQUES_SEGUIDOS de trabajador-tablero/lib/diagnostico.mjs.
 */
export const TOPE_DE_CHOQUES_SEGUIDOS = 3;

/** Los choques con main seguidos: las filas choca_con_main entre las que no cuentan después de la última que sí cuenta. */
export function choquesSeguidos(intentos: readonly { cuentaComoIntento: boolean; categoria: string }[]): number {
  let choques = 0;
  for (let i = intentos.length - 1; i >= 0 && !intentos[i].cuentaComoIntento; i -= 1) {
    if (intentos[i].categoria === "choca_con_main") choques += 1;
  }
  return choques;
}

/** ¿Se puede reconstruir un choque con main sin contarlo? Con TOPE_DE_CHOQUES_SEGUIDOS seguidos, no: escala con /error. */
export function puedeReconstruirPorChoque(choques: number): Veredicto {
  return choques >= TOPE_DE_CHOQUES_SEGUIDOS
    ? `Ya chocó con main ${choques} veces seguidas (el tope es ${TOPE_DE_CHOQUES_SEGUIDOS}): escala con /error y un resumen para el dueño.`
    : null;
}

export type ParteDeLaTarjeta = { titulo: string; detalle: string };

/** Las partes que manda el Coordinador en /partir: de 2 a 4, cada una con título y detalle. Lanza si no cumplen. */
export function partesDeEntrada(valor: unknown): ParteDeLaTarjeta[] {
  if (!Array.isArray(valor)) throw new Error(`Faltan las partes: manda de ${MINIMO_DE_PARTES} a ${MAXIMO_DE_PARTES}.`);
  if (valor.length < MINIMO_DE_PARTES || valor.length > MAXIMO_DE_PARTES) {
    throw new Error(`Se parte en ${MINIMO_DE_PARTES} a ${MAXIMO_DE_PARTES} partes (llegaron ${valor.length}).`);
  }
  return valor.map((cruda, indice) => {
    const parte = (cruda && typeof cruda === "object" ? cruda : {}) as Record<string, unknown>;
    const titulo = textoCorto(parte.titulo, MAXIMO_TITULO_DE_LA_PARTE).replace(/\s+/g, " ");
    const detalle = textoCorto(parte.detalle, MAXIMO_DETALLE_DE_LA_PARTE);
    if (!titulo) throw new Error(`A la parte ${indice + 1} le falta el título.`);
    if (!detalle) throw new Error(`A la parte ${indice + 1} le falta el detalle.`);
    return { titulo, detalle };
  });
}

/** "<título de la madre> — parte N: <título>", sin pasar de 200 letras (se recorta el de la madre). */
export function tituloDeLaParte(tituloMadre: string, numero: number, titulo: string): string {
  const cola = ` — parte ${numero}: ${titulo}`;
  if (cola.length >= MAXIMO_TITULO_DE_LA_TARJETA) return `Parte ${numero}: ${titulo}`.slice(0, MAXIMO_TITULO_DE_LA_TARJETA);
  return `${tituloMadre.slice(0, MAXIMO_TITULO_DE_LA_TARJETA - cola.length)}${cola}`;
}

/** El detalle de una parte: empieza con "Parte N de M de «<título de la madre>»." y sigue lo que toca hacer. */
export function detalleDeLaParte(tituloMadre: string, numero: number, total: number, detalle: string): string {
  return `Parte ${numero} de ${total} de «${tituloMadre}».\n\n${detalle}`;
}

export type PartidaDelResultado = { hijas: string[]; causa: string; cuando: string };

/** `resultado.partida` de una madre partida (o null si no está partida). */
export function partidaDelResultado(resultado: unknown): PartidaDelResultado | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const partida = (resultado as Record<string, unknown>).partida;
  if (!partida || typeof partida !== "object" || Array.isArray(partida)) return null;
  const datos = partida as Record<string, unknown>;
  const hijas = Array.isArray(datos.hijas) ? datos.hijas.filter((id): id is string => typeof id === "string") : [];
  if (!hijas.length) return null;
  return {
    hijas,
    causa: typeof datos.causa === "string" ? datos.causa : "",
    cuando: typeof datos.cuando === "string" ? datos.cuando : "",
  };
}

/** ¿Se puede partir? No si ya está partida ni si es una parte (esParte). */
export function puedePartir(datos: { yaPartida: boolean; esParte: boolean }): Veredicto {
  if (datos.yaPartida) return "La tarjeta ya está partida.";
  if (datos.esParte) return "Esta tarjeta ya es una parte de otra: no se parte más (repárala o escálala).";
  return null;
}

/** Las tarjetas que el Coordinador crea solo (24-nov-2026): una causa externa, la limpieza de main o una parte de una tarjeta partida. */
export type TarjetaDelCoordinador = "causa-externa" | "limpieza" | "mejorar-diseno" | "parte";

/**
 * De quién cuelga una tarjeta que crea el Coordinador solo (pedido del dueño, 23-nov-2026: "que lo meta a Features"). Nunca queda
 * suelta en la vista principal: en el tablero de Features cuelga del Área Features, por su id fijo (nunca por el nombre).
 *  - causa externa, limpieza y mejorar diseño: de Features (Desarrollos).
 *  - parte: si la original ya está dentro de Features (`ancestrosDeLaOriginal` la nombra), la regla de siempre (`padreDeLaParte`:
 *    de la original o del padre de la original); si no, de Features.
 *  - en otro tablero (ahí no está Features): una parte sigue la regla de siempre y las otras cuelgan del padre de la original;
 *    solo queda sin padre si la original tampoco tenía.
 * `padreDeLaParte` es el padre que la parte tendría con la regla de siempre (solo cuenta con `caso` "parte").
 */
export function padreDeTarjetaDelCoordinador(datos: {
  caso: TarjetaDelCoordinador;
  tableroId: string;
  idDeLaOriginal: string;
  padreDeLaOriginal: string | null;
  ancestrosDeLaOriginal: readonly string[];
  padreDeLaParte?: string | null;
}): string | null {
  const deSiempre = datos.caso === "parte" ? (datos.padreDeLaParte ?? datos.padreDeLaOriginal) : datos.padreDeLaOriginal;
  if (datos.tableroId !== TABLERO_DE_FEATURES_ID) return deSiempre ?? null;
  const dentroDeFeatures = datos.idDeLaOriginal === TARJETA_AREA_FEATURES_ID || datos.ancestrosDeLaOriginal.includes(TARJETA_AREA_FEATURES_ID);
  if (datos.caso === "parte" && dentroDeFeatures && deSiempre) return deSiempre;
  return TARJETA_AREA_FEATURES_ID;
}

/**
 * ¿Poner `origenId -> destinoId` como dependencia crearía un ciclo? Sí si ya hay un camino de dependencias
 * de destino a origen (o si son la misma tarjeta): entonces ninguna de las dos se podría tomar nunca.
 * `dependencias` son las flechas que ya son dependencia (esDependencia = true).
 */
export function dependenciaHaceCiclo(
  dependencias: readonly { origenId: string; destinoId: string }[],
  origenId: string,
  destinoId: string,
): boolean {
  if (origenId === destinoId) return true;
  const visto = new Set<string>([destinoId]);
  const pendientes = [destinoId];
  while (pendientes.length) {
    const actual = pendientes.pop() as string;
    for (const flecha of dependencias) {
      if (flecha.origenId !== actual || visto.has(flecha.destinoId)) continue;
      if (flecha.destinoId === origenId) return true;
      visto.add(flecha.destinoId);
      pendientes.push(flecha.destinoId);
    }
  }
  return false;
}

/**
 * Qué hacer para que `origenId -> destinoId` quede como flecha de dependencia (11-dic-2026): la tabla tiene UNIQUE (origenId, destinoId)
 * sin mirar si es dependencia. Si ya había una flecha simple entre las dos (p. ej. la de «Ajustar T-n» hacia T-n, puesta al crearla),
 * crear otra daba P2002 -> 500 «No se pudo completar.» y la tarjeta se replanificaba en bucle. Entonces:
 *  - "ya_es": ya es dependencia, no se toca;
 *  - "convertir": hay una flecha simple, se pasa a dependencia (update de esa fila, con su id);
 *  - "crear": no hay ninguna, se crea.
 * `conexiones` son TODAS las flechas del tablero (esDependencia true o false).
 */
export function accionDeFlechaDeDependencia(
  conexiones: readonly { id?: string; origenId: string; destinoId: string; esDependencia: boolean }[],
  origenId: string,
  destinoId: string,
): { accion: "ya_es" | "convertir" | "crear"; id?: string } {
  const existente = conexiones.find((flecha) => flecha.origenId === origenId && flecha.destinoId === destinoId);
  if (!existente) return { accion: "crear" };
  if (existente.esDependencia) return { accion: "ya_es", id: existente.id };
  return { accion: "convertir", id: existente.id };
}

/**
 * La madre pasa a HECHO cuando todas sus hijas están HECHO. `hijasVivas` = las hijas de la partida que no
 * están borradas, con su estado. Sin hijas vivas no se cierra sola.
 */
export function madreSeCierra(hijasVivas: readonly { estado: string }[]): boolean {
  return hijasVivas.length > 0 && hijasVivas.every((hija) => hija.estado === "HECHO");
}


/* ───────────────────────────────────────────────── esperando a otra, recoger errores viejos (26-oct-2026) ── */

/** Cuántas veces se recoge una misma tarjeta en ERROR; la tercera falla se queda en ERROR con su línea. */
export const TOPE_DE_RECOGIDAS_POR_TARJETA = 2;
/** Cuántas tarjetas se recogen por día. */
export const TOPE_DE_RECOGIDAS_POR_DIA = 6;

/** Los estados desde los que una dependencia "está trabada": nadie la va a terminar sin que el dueño mire. */
const ESTADOS_QUE_NO_AVANZAN = ["ERROR", "FALLIDO"] as const;

/**
 * La etiqueta "Esperando a «X»" de una tarjeta que depende de otras que no están HECHO. `origenes` son las tarjetas de
 * las que depende (sin borrar y de un tipo con estados). null si no espera a nadie. Si alguna está en ERROR o FALLIDO
 * lo dice: "Esperando a «X», que está en error" (así no se queda trabada para siempre sin que nadie lo sepa).
 */
export function etiquetaEsperando(origenes: readonly { titulo: string; estado: string }[]): string | null {
  const pendientes = origenes.filter((origen) => origen.estado !== "HECHO");
  if (!pendientes.length) return null;
  const nombres = pendientes.map((origen) => `«${origen.titulo}»`);
  const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
  const trabadas = pendientes.filter((origen) => (ESTADOS_QUE_NO_AVANZAN as readonly string[]).includes(origen.estado));
  // POR_REVISAR no está trabada: ya construyó y pasó (o espera por dinero sin sí); solo cambia el texto, no quién aprueba.
  const porRevisar = pendientes.filter((origen) => origen.estado === "POR_REVISAR");
  if (pendientes.length === 1 && porRevisar.length === 1) return `Esperando a ${lista}: la parte 1 está en Por revisar`;
  if (!trabadas.length && !porRevisar.length) return `Esperando a ${lista}`;
  if (trabadas.length === 1 && pendientes.length === 1) {
    return `Esperando a ${lista}, que está ${trabadas[0].estado === "ERROR" ? "en error" : "fallida"}`;
  }
  const avisos: string[] = [];
  if (trabadas.length) {
    avisos.push(`${trabadas.map((origen) => `«${origen.titulo}»`).join(" y ")} ${trabadas.length === 1 ? "está" : "están"} en error o fallidas`);
  }
  if (porRevisar.length) {
    avisos.push(`${porRevisar.map((origen) => `«${origen.titulo}»`).join(" y ")} ${porRevisar.length === 1 ? "está" : "están"} en Por revisar`);
  }
  return `Esperando a ${lista}; ${avisos.join("; ")}`;
}

export type RecogidaDelResultado = { veces: number; ultima: string | null; linea: string | null };

/** `resultado.recogida` de una tarjeta: cuántas veces se recogió, cuándo y la línea para el dueño (si dejó una). */
export function recogidaDelResultado(resultado: unknown): RecogidaDelResultado {
  const vacia: RecogidaDelResultado = { veces: 0, ultima: null, linea: null };
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return vacia;
  const recogida = (resultado as Record<string, unknown>).recogida;
  if (!recogida || typeof recogida !== "object" || Array.isArray(recogida)) return vacia;
  const datos = recogida as Record<string, unknown>;
  const veces = Number(datos.veces);
  return {
    veces: Number.isFinite(veces) && veces > 0 ? Math.floor(veces) : 0,
    ultima: typeof datos.ultima === "string" ? datos.ultima : null,
    linea: typeof datos.linea === "string" && datos.linea.trim() ? datos.linea : null,
  };
}

// 29-nov-2026 («si ya está en main, HECHO sin construir»): un "no cambió nada" ya no se reintenta igual. `ya_hecha` cierra la tarjeta
// (HECHO con el commit de main) y `plan_nuevo` la vuelve a APROBADO (con `repo`, cambiándole el repo) para planearla otra vez.
export const DECISIONES_DE_RECOGER = ["reintentar", "partir", "dueno", "ya_hecha", "plan_nuevo"] as const;
export type DecisionDeRecoger = (typeof DECISIONES_DE_RECOGER)[number];

/** La decisión que manda el Coordinador al recoger: null si no es una de la lista. */
export function decisionDeRecogerDeEntrada(valor: unknown): DecisionDeRecoger | null {
  const limpia = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  return (DECISIONES_DE_RECOGER as readonly string[]).includes(limpia) ? (limpia as DecisionDeRecoger) : null;
}

/** ¿Se puede recoger esta tarjeta? Máximo TOPE_DE_RECOGIDAS_POR_TARJETA veces. */
export function puedeRecoger(resultado: unknown): Veredicto {
  const { veces } = recogidaDelResultado(resultado);
  if (veces >= TOPE_DE_RECOGIDAS_POR_TARJETA) {
    return `Ya se recogió ${veces} veces: se queda en ERROR con su línea y no se reintenta sola otra vez.`;
  }
  return null;
}

/**
 * A dónde vuelve una tarjeta en ERROR que se reintenta: con plan ya hecho vuelve a PLAN_APROBADO (a construir); sin plan,
 * a APROBADO (a planear). El dueño ya había aprobado la tarea (y el plan, si lo hay) antes de que fallara.
 */
export function estadoTrasRecoger(plan: string | null | undefined): EstadoTarjetaTablero {
  return plan && plan.trim() ? "PLAN_APROBADO" : "APROBADO";
}

/** El estado en que quedan las hijas de una partida: desde PLANEANDO (aún sin plan) APROBADO; desde EN_CURSO, PLAN_APROBADO. */
export function estadoDeLasHijas(estadoDeLaMadre: EstadoTarjetaTablero): EstadoTarjetaTablero {
  return estadoDeLaMadre === "PLANEANDO" ? "APROBADO" : "PLAN_APROBADO";
}

/** La línea para el dueño: una sola línea, de máximo 300 letras; "" si no vino. */
export function lineaParaElDueno(valor: unknown): string {
  const texto = typeof valor === "string" ? valor.replace(/\s+/g, " ").trim() : "";
  return texto.slice(0, 300);
}

/* ─────────────────────────────── madres partidas, huérfanas y "cerrar como fallida" (26-oct-2026) ── */

/*
  Una MADRE PARTIDA (resultado.partida con sus hijas) se queda donde estaba (PLANEANDO o EN_CURSO) sin candado:
  es "partida, esperando a sus partes" y nadie la toma. Se cierra sola cuando TODAS sus partes vivas
  terminaron: HECHO si todas quedaron HECHO, FALLIDO si alguna quedó FALLIDO (cierreDeLaMadre). Antes solo
  se cerraba si todas quedaban HECHO, y solo cuando una parte subía: con una parte FALLIDO quedaba colgada
  para siempre (como «Paralelo de verdad», 26-oct). /tomar también revisa las madres colgadas en cada vuelta.

  HUÉRFANA = una tarjeta con repo en PLANEANDO o EN_CURSO, sin candado (trabajoVenceEn NULL), que no es una
  madre esperando partes vivas: nadie la está trabajando y nunca vencería. /tomar la pasa a ERROR después de
  MINUTOS_PARA_HUERFANA sin cambios. Una SUBIENDO sin candado NO es huérfana: es la SUBIENDO pendiente (el sí
  final ya se dio y espera que el Coordinador la tome).
*/

/** Los estados en que una parte ya terminó (bien o mal): la madre no espera más por ella. */
export const ESTADOS_FINALES_DE_LA_PARTE = ["HECHO", "FALLIDO"] as const;

const esFinalDeLaParte = (estado: string) => (ESTADOS_FINALES_DE_LA_PARTE as readonly string[]).includes(estado);

/**
 * Cómo se cierra una madre partida según sus hijas vivas (no borradas): null si alguna sigue en camino (o no
 * hay ninguna viva: entonces no se cierra sola y, sin partes que esperar, la recoge /tomar como huérfana);
 * HECHO si todas quedaron HECHO; FALLIDO si todas terminaron y alguna quedó FALLIDO.
 */
export function cierreDeLaMadre(hijasVivas: readonly { estado: string }[]): "HECHO" | "FALLIDO" | null {
  if (!hijasVivas.length || !hijasVivas.every((hija) => esFinalDeLaParte(hija.estado))) return null;
  return hijasVivas.every((hija) => hija.estado === "HECHO") ? "HECHO" : "FALLIDO";
}

/** La nota del historial cuando la madre se cierra sola. */
export function notaDelCierreDeLaMadre(hijasVivas: readonly { estado: string }[], cierre: "HECHO" | "FALLIDO"): string {
  if (cierre === "HECHO") return `terminada: sus ${hijasVivas.length} partes están hechas`;
  const fallidas = hijasVivas.filter((hija) => hija.estado === "FALLIDO").length;
  return `cerrada como fallida: ${fallidas} de sus ${hijasVivas.length} partes quedaron fallidas`;
}

/** ¿Una madre partida sigue esperando a sus partes? (tiene partida y al menos una hija viva que no terminó) */
export function esperaASusPartes(resultado: unknown, hijasVivas: readonly { estado: string }[]): boolean {
  return Boolean(partidaDelResultado(resultado)) && hijasVivas.length > 0 && cierreDeLaMadre(hijasVivas) === null;
}

/** Minutos sin cambios que tiene que llevar una PLANEANDO o EN_CURSO sin candado para que /tomar la dé por huérfana. */
export const MINUTOS_PARA_HUERFANA = 30;

// Tres líneas, como MOTIVO_VENCIDA.
export const MOTIVO_HUERFANA = [
  "Quedó huérfana: nadie la estaba trabajando (estaba en planear o construir sin el candado del Coordinador).",
  "No se volvió a intentar sola.",
  "Necesita que la veas: pulsa Reintentar o, si ya no va, Cerrar como fallida.",
].join("\n");

/** Los estados desde los que el dueño cierra una tarjeta con repo como fallida en la pantalla. */
export const ESTADOS_QUE_SE_CIERRAN_COMO_FALLIDA = ["ERROR", "PLANEANDO", "EN_CURSO"] as const;

export type PedidoDeCerrarComoFallida = {
  origen: OrigenCambio;
  estado: EstadoTarjetaTablero;
  usaEstados: boolean;
  repo: string | null;
  /** El candado del Coordinador (null = nadie la tiene). */
  trabajoVenceEn: Date | null;
  ahora: Date;
  /** Es una madre partida con partes vivas que no terminaron (se cierra sola cuando terminen). */
  esperaPartes: boolean;
  persona: PersonaQueAprueba;
};

/**
 * "Cerrar como fallida" (26-oct-2026): el dueño (o el ADMIN de la plataforma), en la pantalla, abandona una
 * tarjeta con repo que está en ERROR o que quedó huérfana (PLANEANDO o EN_CURSO sin candado vigente). Nunca
 * una que el Coordinador tiene con el candado vigente, ni una SUBIENDO (pudo haber empujado a main), ni una
 * madre que espera a sus partes. Queda FALLIDO (desde ahí se puede marcar hecha a mano).
 */
export function puedeCerrarComoFallida(pedido: PedidoDeCerrarComoFallida): Veredicto {
  if (pedido.origen !== "PANTALLA") return "Cerrar como fallida se hace solo en la pantalla, con el botón.";
  if (!pedido.usaEstados) return "Las tarjetas de ese tipo (como Área) son carpetas: no tienen estado.";
  if (!pedido.repo) return "Esta tarjeta no tiene repo: sin repo se marca FALLIDO con el estado de siempre.";
  if (!pedido.persona.esDueno && !pedido.persona.esAdminPlataforma) {
    return `Cerrar como fallida lo hace solo el dueño del negocio (o el ADMIN de la plataforma).${conLaCuenta(pedido.persona, "pantalla")}`;
  }
  if (!(ESTADOS_QUE_SE_CIERRAN_COMO_FALLIDA as readonly string[]).includes(pedido.estado)) {
    return `Solo se cierra como fallida una tarjeta en ERROR o una que quedó huérfana (planeando o en curso sin el Coordinador). Está ${pedido.estado}.`;
  }
  if (pedido.estado !== "ERROR") {
    if (pedido.trabajoVenceEn && pedido.trabajoVenceEn.getTime() > pedido.ahora.getTime()) {
      return `El Coordinador tiene esta tarjeta en este momento (${pedido.estado}): no se cierra hasta que termine o falle.`;
    }
    if (pedido.esperaPartes) {
      return "Esta tarjeta está partida y espera a sus partes: se cierra sola cuando terminen (cierra las partes si ya no van).";
    }
  }
  return null;
}

/** Lo que queda en `HistorialTarjeta.despues` (acción "estado", origen PANTALLA) al cerrar como fallida. */
export type RegistroDeCierreComoFallida = {
  estado: "FALLIDO";
  cerradaComoFallida: true;
  via: "pantalla";
  quienNombre: string;
  userId: string;
  /** "cerrada como fallida por el dueño (nombre)". */
  como: string;
  /** Si estaba huérfana (PLANEANDO o EN_CURSO sin candado), para que el historial lo diga. */
  huerfana: boolean;
};

export function registroDeCierreComoFallida(datos: {
  quienNombre: string;
  userId: string;
  antes: EstadoTarjetaTablero;
  esDueno: boolean;
}): RegistroDeCierreComoFallida {
  return {
    estado: "FALLIDO",
    cerradaComoFallida: true,
    via: "pantalla",
    quienNombre: datos.quienNombre,
    userId: datos.userId,
    como: `cerrada como fallida por ${datos.esDueno ? "el dueño" : "el ADMIN"} (${datos.quienNombre})`,
    huerfana: datos.antes !== "ERROR",
  };
}

/**
 * El estado con que queda una tarjeta EN_CURSO de la fase 1 (sin repo, a mano) cuando le ponen repo: POR_APROBAR.
 * EN_CURSO con repo es un estado del Coordinador (con candado); dejarla ahí la volvía huérfana (nadie la toma
 * y nunca vence: «Retroactivos en Gestión», 26-oct). Desde POR_APROBAR se aprueba (o se aprueba sola) y el
 * Coordinador la toma desde el principio. Cualquier otro caso deja el estado como venía.
 */
export function estadoAlPonerRepo(estado: EstadoTarjetaTablero, repoAntes: string | null, repoFinal: string | null): EstadoTarjetaTablero {
  return !repoAntes && repoFinal && estado === "EN_CURSO" ? "POR_APROBAR" : estado;
}

/* ─────────────────────────────── responder las preguntas del Coordinador (parte 1: reglas puras) ── */

/** Lo que el dueño contesta en la tarjeta: el texto (1 a 4000 letras) y quién lo escribió (máximo 100; sin nombre, «dueño»). */
export function respuestaDelDuenoDeEntrada(cuerpo: Record<string, unknown>): { texto: string; quien: string } | string {
  const texto = typeof cuerpo?.texto === "string" ? cuerpo.texto.trim() : "";
  if (!texto) return "Falta la respuesta: escribe qué le contestas al Coordinador.";
  if (texto.length > 4000) return "La respuesta es muy larga (máximo 4000 letras).";
  const quienBruto = cuerpo.quien;
  if (quienBruto !== undefined && quienBruto !== null && typeof quienBruto !== "string") return "Quién responde tiene que ser un texto (máximo 100 letras).";
  const quien = typeof quienBruto === "string" ? quienBruto.trim() : "";
  if (quien.length > 100) return "Quién responde es muy largo (máximo 100 letras).";
  return { texto, quien: quien || "dueño" };
}

/**
 * La respuesta del dueño guardada en resultado.respuestaDelDueno (parte 1), lista para que el Coordinador siga con ella.
 * Devuelve null si no hay resultado, no hay respuesta, el texto queda vacío o `cuando` no es una fecha válida.
 * Texto y pregunta se recortan a 4000 letras (el mismo tope de la respuesta).
 */
export function respuestaDelDuenoDelResultado(resultado: unknown): { texto: string; pregunta: string | null; cuando: string } | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const respuesta = (resultado as Record<string, unknown>).respuestaDelDueno;
  if (!respuesta || typeof respuesta !== "object" || Array.isArray(respuesta)) return null;
  const datos = respuesta as Record<string, unknown>;
  const texto = typeof datos.texto === "string" ? datos.texto.trim().slice(0, 4000) : "";
  if (!texto) return null;
  if (typeof datos.cuando !== "string" || Number.isNaN(new Date(datos.cuando).getTime())) return null;
  const pregunta = typeof datos.pregunta === "string" ? datos.pregunta.trim().slice(0, 4000) : "";
  return { texto, pregunta: pregunta || null, cuando: datos.cuando };
}

// Los textos con que el Coordinador marca una pregunta al dueño (trabajador-tablero/lib/etapas.mjs).
const INICIO_PLAN_CON_PREGUNTA = "APROBAR PLAN: ESPERA TU SÍ — el agente necesita";
const INICIO_RESUMEN_NECESITA = "El agente necesita";
const RESUMEN_DE_SESION_CON_PREGUNTA = /^La sesión de .+ hizo una pregunta/;

type TarjetaConPregunta = { estado: string; plan?: string | null; resultado?: unknown };

function objetoDe(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
}

function planConPregunta(plan: string | null | undefined): boolean {
  return (plan ?? "").trimStart().startsWith(INICIO_PLAN_CON_PREGUNTA);
}

function resumenConPregunta(resultado: unknown): boolean {
  const resumen = objetoDe(resultado).resumen;
  if (typeof resumen !== "string") return false;
  const texto = resumen.trimStart();
  return texto.startsWith(INICIO_RESUMEN_NECESITA) || RESUMEN_DE_SESION_CON_PREGUNTA.test(texto);
}

/** Las categorías de una pregunta previa (29-nov-2026). */
export const CATEGORIAS_DE_PREGUNTA_PREVIA = ["plata", "politica", "caso_raro", "clienta"] as const;
export type CategoriaDePreguntaPrevia = (typeof CATEGORIAS_DE_PREGUNTA_PREVIA)[number];

/** Cuántas veces puede preguntar antes de planear una misma tarjeta (la 4.ª ronda da 409). */
export const TOPE_DE_RONDAS_PREVIAS = 3;

/** La pregunta previa guardada en resultado.preguntaPrevia: { pregunta, categoria, ronda, cuando, respondidaEn? }. */
export type PreguntaPrevia = {
  pregunta: string;
  categoria: CategoriaDePreguntaPrevia;
  ronda: number;
  cuando: string;
  respondidaEn?: string;
  /** Lo que contestó el dueño en esa ronda (29-nov-2026). */
  respuesta?: string;
};

function preguntaPreviaDe(resultado: unknown): PreguntaPrevia | null {
  const dato = objetoDe(resultado).preguntaPrevia;
  if (!dato || typeof dato !== "object" || Array.isArray(dato)) return null;
  const d = dato as Record<string, unknown>;
  if (typeof d.pregunta !== "string" || !d.pregunta.trim()) return null;
  return d as unknown as PreguntaPrevia;
}

/** Cuántas rondas de preguntas previas lleva la tarjeta: las del historial `preguntasPrevias[]`. */
export function rondasPrevias(resultado: unknown): number {
  const historial = objetoDe(resultado).preguntasPrevias;
  const guardadas = Array.isArray(historial) ? historial.length : 0;
  return Math.max(guardadas, preguntaPreviaDe(resultado) ? 1 : 0);
}

/** ¿La tarjeta espera una pregunta previa? APROBADO con resultado.preguntaPrevia sin `respondidaEn`. */
export function esperaPreguntaPrevia({ estado, resultado }: { estado: string; resultado?: unknown }): boolean {
  if (estado !== "APROBADO") return false;
  const previa = preguntaPreviaDe(resultado);
  return previa !== null && !previa.respondidaEn;
}

/** Horas sin respuesta a partir de las cuales una pregunta de caso raro o de la clienta deja de frenar la tarjeta (9-dic-2026). */
export const HORAS_PARA_SOLTAR_PREGUNTA_PREVIA = 12;
/** Las categorías que se sueltan a las 12 h (SEO se trata como caso raro). Plata y política esperan sin límite. */
export const CATEGORIAS_QUE_SE_SUELTAN = ["caso_raro", "clienta"] as const;

/**
 * ¿La pregunta previa ya no frena la tarjeta? Sí si es de caso raro o de la clienta y lleva más de 12 h sin respuesta (cuenta desde
 * `cuando`; sin fecha válida sigue esperando). Las de plata y política nunca se sueltan. La MISMA regla está en sql-trabajador.ts.
 */
export function preguntaPreviaVencida(previa: Pick<PreguntaPrevia, "categoria" | "cuando"> | null, ahora: Date = new Date()): boolean {
  if (!previa || !(CATEGORIAS_QUE_SE_SUELTAN as readonly string[]).includes(previa.categoria)) return false;
  const desde = typeof previa.cuando === "string" ? Date.parse(previa.cuando) : Number.NaN;
  return Number.isFinite(desde) && ahora.getTime() - desde > HORAS_PARA_SOLTAR_PREGUNTA_PREVIA * 3_600_000;
}

/** La pregunta previa que FRENA la tarjeta (esperaPreguntaPrevia y todavía no vencida a las 12 h); null si no frena ninguna. */
export function preguntaPreviaQueEspera({ estado, resultado }: { estado: string; resultado?: unknown }, ahora: Date = new Date()): PreguntaPrevia | null {
  if (!esperaPreguntaPrevia({ estado, resultado })) return null;
  const previa = preguntaPreviaDe(resultado);
  return preguntaPreviaVencida(previa, ahora) ? null : previa;
}

/** Un texto (para el 409) si la tarjeta ya hizo TOPE_DE_RONDAS_PREVIAS rondas; null si todavía puede preguntar. */
export function puedePreguntarAntes(resultado: unknown): string | null {
  return rondasPrevias(resultado) >= TOPE_DE_RONDAS_PREVIAS
    ? `Esta tarjeta ya hizo ${TOPE_DE_RONDAS_PREVIAS} rondas de preguntas antes de planear: que el agente decida con lo que tiene.`
    : null;
}

/** Letras máximas de una pregunta previa (8-dic-2026: eran 500 y el Coordinador mandaba 200; ahora llega completa). */
export const TOPE_DE_LETRAS_DE_LA_PREGUNTA_PREVIA = 2000;

/** Letras máximas de `sigueCon` (la opción que se sigue mientras el dueño contesta). */
export const TOPE_DE_LETRAS_DE_SIGUE_CON = 500;

/**
 * La entrada de `preguntar`: la pregunta (una línea, máximo 2000 letras) y su categoría; un texto si algo falta o está mal.
 * `sigueCon` (opcional, una línea, máximo 500 letras): la opción que se sigue mientras tanto. Con `sigueCon` la duda NO frena la
 * tarjeta (ver resultadoConDudaQueSigue). Sin `sigueCon` todo queda como siempre.
 */
export function preguntaPreviaDeEntrada(cuerpo: Record<string, unknown>): { pregunta: string; categoria: CategoriaDePreguntaPrevia; sigueCon?: string } | string {
  const pregunta = typeof cuerpo?.pregunta === "string" ? cuerpo.pregunta.replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_LA_PREGUNTA_PREVIA) : "";
  if (!pregunta) return "Falta la pregunta.";
  const categoria = cuerpo.categoria;
  if (typeof categoria !== "string" || !(CATEGORIAS_DE_PREGUNTA_PREVIA as readonly string[]).includes(categoria)) {
    return `La categoría tiene que ser una de: ${CATEGORIAS_DE_PREGUNTA_PREVIA.join(", ")}.`;
  }
  const bruto = cuerpo.sigueCon;
  if (bruto === undefined || bruto === null) return { pregunta, categoria: categoria as CategoriaDePreguntaPrevia };
  if (typeof bruto !== "string") return "sigueCon tiene que ser un texto corto con la opción que se sigue mientras tanto.";
  const sigueCon = bruto.replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_SIGUE_CON);
  if (!sigueCon) return { pregunta, categoria: categoria as CategoriaDePreguntaPrevia };
  return { pregunta, categoria: categoria as CategoriaDePreguntaPrevia, sigueCon };
}

/* ─────────────── dudas que siguen (sigueCon): preguntas que NO frenan la tarjeta ── */

/** Una duda que sigue, guardada en resultado.dudasQueSiguen[]: la tarjeta siguió con `sigueCon` mientras el dueño contesta. */
export type DudaQueSigue = {
  pregunta: string;
  categoria?: CategoriaDePreguntaPrevia;
  sigueCon: string;
  cuando: string;
  respondida: boolean;
  respondidaEn?: string;
  respuesta?: string;
  /** Cuándo se le avisó al dueño por WhatsApp (una sola vez, sin recordatorio): avisarDudasQueSiguen. */
  avisadaEn?: string;
  /* Duda en dos pasos (T-1200 ajuste): saludo, y solo si la persona contesta, la pregunta corta. Todo opcional: las dudas viejas (avisadaEn) no se tocan. */
  /** Usuario de la persona del Equipo a la que va la duda. */
  para?: string;
  /** Agente que pregunta, en mayúsculas sin acentos (p. ej. «TECNICO»): sale en la firma. Sin él, COORDINADOR. */
  de?: string;
  saludoEn?: string;
  insistidoEn?: string;
  contestoEn?: string;
  preguntadaEn?: string;
  cerradaEn?: string;
  preguntaCorta?: string;
  conversacion?: MensajeDeLaDuda[];
};

/** Un mensaje de la conversación de una duda: de la persona o del agente (el Coordinador). */
export type MensajeDeLaDuda = { quien: "persona" | "agente"; texto: string; cuando: string };

/** Las dudas que siguen guardadas en el resultado (las que no tienen forma válida se ignoran). */
export function dudasQueSiguen(resultado: unknown): DudaQueSigue[] {
  const lista = objetoDe(resultado).dudasQueSiguen;
  if (!Array.isArray(lista)) return [];
  return lista.filter((d): d is DudaQueSigue => {
    if (!d || typeof d !== "object" || Array.isArray(d)) return false;
    const f = d as Record<string, unknown>;
    return typeof f.pregunta === "string" && typeof f.sigueCon === "string" && typeof f.cuando === "string";
  });
}

/** ¿Hay una duda que sigue sin responder? Con una, el dueño puede responder con la tarjeta en cualquier estado. */
export function tieneDudaQueSigue(resultado: unknown): boolean {
  return dudasQueSiguen(resultado).some((d) => d.respondida !== true);
}

/**
 * El resultado con una duda que sigue nueva: queda en `dudasQueSiguen[]` con respondida:false. NO toca `preguntaPrevia` ni
 * `preguntasPrevias` (por eso no cuenta para el tope de rondas ni deja la tarjeta «esperando respuesta») y no quita el error.
 */
export function resultadoConDudaQueSigue(resultado: unknown, entrada: { pregunta: string; categoria: CategoriaDePreguntaPrevia; sigueCon: string; para?: string; de?: string }, ahora: Date) {
  const previo = objetoDe(resultado);
  const nueva: DudaQueSigue = { pregunta: entrada.pregunta, categoria: entrada.categoria, sigueCon: entrada.sigueCon, cuando: ahora.toISOString(), respondida: false, ...(entrada.para ? { para: entrada.para } : {}), ...(entrada.de ? { de: entrada.de } : {}) };
  return { ...previo, dudasQueSiguen: [...dudasQueSiguen(resultado), nueva] };
}

/** El resultado con todas las dudas que siguen marcadas como respondidas (con la respuesta del dueño). */
export function resultadoConDudasRespondidas(resultado: unknown, ahora: Date, texto: string) {
  const previo = objetoDe(resultado);
  if (!tieneDudaQueSigue(resultado)) return previo;
  const nuevas = dudasQueSiguen(resultado).map((d) => (d.respondida === true ? d : { ...d, respondida: true, respondidaEn: ahora.toISOString(), respuesta: texto.slice(0, 4000) }));
  return { ...previo, dudasQueSiguen: nuevas };
}

/** ¿La respuesta es solo un «sí»? («sí», «ok», «dale», «de acuerdo»…): se anota y no hace falta ajustar nada. */
export function esRespuestaSoloAfirmativa(texto: string): boolean {
  const limpio = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(si|ok|okay|vale|dale|listo|claro|de acuerdo|esta bien|perfecto|correcto|adelante)( (si|ok|dale|gracias|perfecto))?$/.test(limpio);
}

/** ¿La tarjeta ya se construyó o se está construyendo / subiendo? Entonces responder una duda crea una tarjeta de ajuste. */
export function tarjetaYaConstruida(estado: string): boolean {
  return ["EN_CURSO", "SUBIENDO", "POR_REVISAR", "HECHO"].includes(estado);
}

/**
 * Al guardar un resultado nuevo (plan, subida, error), lo que llegó mientras tanto no se pierde: la respuesta del dueño más
 * nueva y las dudas que siguen que ya estén guardadas en la tarjeta (`fresco`) pasan al resultado nuevo.
 */
export function conservarLoQueLlegoTarde(nuevo: Record<string, unknown>, fresco: unknown): Record<string, unknown> {
  const f = objetoDe(fresco);
  const salida = { ...nuevo };
  const respF = objetoDe(f.respuestaDelDueno);
  const respN = objetoDe(salida.respuestaDelDueno);
  if (typeof respF.cuando === "string" && (typeof respN.cuando !== "string" || respF.cuando > respN.cuando)) salida.respuestaDelDueno = f.respuestaDelDueno;
  if (Array.isArray(f.dudasQueSiguen)) salida.dudasQueSiguen = f.dudasQueSiguen;
  return salida;
}

/** El resultado con la pregunta nueva: queda en `preguntaPrevia` y se suma al historial `preguntasPrevias[]`. */
export function resultadoConPreguntaPrevia(resultado: unknown, entrada: { pregunta: string; categoria: CategoriaDePreguntaPrevia }, ahora: Date) {
  const previo = objetoDe(resultado);
  const historial = Array.isArray(previo.preguntasPrevias) ? previo.preguntasPrevias : [];
  const nueva: PreguntaPrevia = { ...entrada, ronda: rondasPrevias(resultado) + 1, cuando: ahora.toISOString() };
  const sinError = { ...previo };
  delete sinError.error;
  return { ...sinError, preguntaPrevia: nueva, preguntasPrevias: [...historial, nueva] };
}

/**
 * Marca la pregunta previa como respondida (en `preguntaPrevia` y en su fila del historial). Con `texto` (lo que contestó el dueño)
 * también lo guarda en `respuesta` de esa ronda, para que cada ronda conserve su propia respuesta.
 */
export function resultadoConPreguntaRespondida(resultado: unknown, ahora: Date, texto?: string) {
  const previo = objetoDe(resultado);
  const previa = preguntaPreviaDe(resultado);
  if (!previa) return previo;
  const extra = texto ? { respuesta: texto } : {};
  const respondida = { ...previa, respondidaEn: ahora.toISOString(), ...extra };
  const historial = Array.isArray(previo.preguntasPrevias) ? (previo.preguntasPrevias as Record<string, unknown>[]) : [];
  const nuevo = historial.map((fila) => (fila && fila.ronda === previa.ronda && !fila.respondidaEn ? { ...fila, respondidaEn: respondida.respondidaEn, ...extra } : fila));
  return { ...previo, preguntaPrevia: respondida, preguntasPrevias: nuevo.length ? nuevo : [respondida] };
}

/** La entrada de `decision-faltante`: categoría (una de las 4 de las preguntas previas), lo que faltó y lo que se asumió; un texto si algo está mal. */
export function decisionFaltanteDeEntrada(
  cuerpo: Record<string, unknown>,
): { categoria: CategoriaDePreguntaPrevia; falto: string; asumio: string } | string {
  const categoria = cuerpo?.categoria;
  if (typeof categoria !== "string" || !(CATEGORIAS_DE_PREGUNTA_PREVIA as readonly string[]).includes(categoria)) {
    return `La categoría tiene que ser una de: ${CATEGORIAS_DE_PREGUNTA_PREVIA.join(", ")}.`;
  }
  const limpiar = (valor: unknown) => (typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, 500) : "");
  const falto = limpiar(cuerpo.falto);
  if (!falto) return "Falta decir qué decisión faltaba (falto).";
  const asumio = limpiar(cuerpo.asumio);
  if (!asumio) return "Falta decir qué se asumió (asumio).";
  return { categoria: categoria as CategoriaDePreguntaPrevia, falto, asumio };
}

/** Lo que se conserva del historial de preguntas previas cuando el plan o el resultado reemplazan el resultado (si no, el tope volvería a cero). */
export function historialDePreguntasPrevias(resultado: unknown): Record<string, unknown> {
  const previo = objetoDe(resultado);
  return {
    ...(previo.preguntaPrevia ? { preguntaPrevia: previo.preguntaPrevia } : {}),
    ...(previo.preguntasPrevias ? { preguntasPrevias: previo.preguntasPrevias } : {}),
    // Las dudas que siguen (sigueCon) también se conservan: un plan guardado no las borra.
    ...(previo.dudasQueSiguen ? { dudasQueSiguen: previo.dudasQueSiguen } : {}),
  };
}

/** ¿La tarjeta está esperando que el dueño conteste? ERROR (cualquier motivo), PLAN_LISTO o POR_REVISAR con pregunta, o una pregunta previa. */
export function esperaRespuestaDelDueno({ estado, plan, resultado }: TarjetaConPregunta): boolean {
  if (esperaPreguntaPrevia({ estado, resultado })) return true;
  if (estado === "ERROR") return true;
  if (estado === "PLAN_LISTO") return planConPregunta(plan);
  if (estado === "POR_REVISAR") return resumenConPregunta(resultado);
  return false;
}

/** A qué estado vuelve la tarjeta al contestar: APROBADO si se paró al planear, PLAN_APROBADO si se paró al construir o subir. Nunca POR_APROBAR. */
export function estadoTrasResponder({ estado, plan, resultado }: TarjetaConPregunta): EstadoTarjetaTablero {
  if (esperaPreguntaPrevia({ estado, resultado })) return "APROBADO";
  if (estado === "PLAN_LISTO" && planConPregunta(plan)) return "APROBADO";
  if (estado === "POR_REVISAR" && resumenConPregunta(resultado)) return "PLAN_APROBADO";
  if (estado === "ERROR") {
    const en = objetoDe(objetoDe(resultado).error).en;
    if (en === "PLANEANDO") return "APROBADO";
    if ((en === "EN_CURSO" || en === "SUBIENDO") && plan && plan.trim()) return "PLAN_APROBADO";
  }
  return estadoTrasRecoger(plan);
}

/** La pregunta que se le hizo al dueño, en una sola línea de máximo 500 letras; null si no hay. */
export function preguntaDeLaTarjeta({ estado, plan, resultado }: TarjetaConPregunta): string | null {
  const unaLinea = (texto: string) => texto.replace(/\s+/g, " ").trim().slice(0, 500) || null;
  if (esperaPreguntaPrevia({ estado, resultado })) return unaLinea(preguntaPreviaDe(resultado)?.pregunta ?? "");
  if (estado === "ERROR") {
    const motivo = objetoDe(objetoDe(resultado).error).motivo;
    return typeof motivo === "string" ? unaLinea(motivo) : null;
  }
  if (estado === "PLAN_LISTO" && planConPregunta(plan)) {
    const primera = (plan ?? "").trimStart().split("\n")[0].slice(INICIO_PLAN_CON_PREGUNTA.length);
    return unaLinea(primera);
  }
  if (estado === "POR_REVISAR" && resumenConPregunta(resultado)) {
    const resumen = String(objetoDe(resultado).resumen).trimStart().split("\n")[0];
    return unaLinea(resumen);
  }
  return null;
}

/** Con la respuesta del dueño la tarjeta tiene un solo intento más de reparar: si falla, el Coordinador escala con /error. */
export const REPARACIONES_TRAS_RESPONDER = TOPE_DE_REPARACIONES;

export function reparacionesTrasResponder(actuales: number): number {
  return Math.max(actuales, REPARACIONES_TRAS_RESPONDER);
}

/** Las reparaciones tras responder: una pregunta previa NO suma reparación (no fue una falla); lo demás, igual que reparacionesTrasResponder. */
export function reparacionesAlResponder(tarjeta: TarjetaConPregunta, actuales: number): number {
  return esperaPreguntaPrevia(tarjeta) ? actuales : reparacionesTrasResponder(actuales);
}

/** La primera duda que sigue sin responder y sin avisar al dueño (la que toca mandar por WhatsApp), o null. */
export function dudaQueSigueSinAvisar(resultado: unknown): DudaQueSigue | null {
  return dudasQueSiguen(resultado).find((d) => d.respondida !== true && !d.avisadaEn) ?? null;
}

/** El resultado con esa duda marcada como ya avisada (se reconoce por su pregunta y su `cuando`); lo demás queda igual. */
export function resultadoConDudaAvisada(resultado: unknown, duda: Pick<DudaQueSigue, "pregunta" | "cuando">, ahora: Date) {
  const previo = objetoDe(resultado);
  const nuevas = dudasQueSiguen(resultado).map((d) => (d.pregunta === duda.pregunta && d.cuando === duda.cuando && !d.avisadaEn ? { ...d, avisadaEn: ahora.toISOString() } : d));
  return { ...previo, dudasQueSiguen: nuevas };
}

/* ─────────────── duda en dos pasos: reglas de tiempo y de selección (funciones puras) ── */

const HORA_MS = 3_600_000;
/** Horas entre el saludo y la única insistencia. */
export const HORAS_PARA_INSISTIR_EN_LA_DUDA = 2;
/** Horas sin ningún movimiento para cerrar la duda. */
export const HORAS_PARA_CERRAR_LA_DUDA = 24;
/** Mensajes de la conversación que se guardan (los últimos). */
export const TOPE_DE_MENSAJES_DE_LA_DUDA = 20;
/** Colombia es UTC-5. Misma regla de noche que `enSilencioDeAvisos` (avisos-al-dueno.ts): de 21:00 a 7:00. No se importa de allá para no hacer un ciclo. */
const COLOMBIA_MS = 5 * HORA_MS;
const HORA_INICIO_DE_LA_NOCHE = 21;
const HORA_FIN_DE_LA_NOCHE = 7;

/** Cuándo insistir: saludo + 2 h; si cae de noche en Colombia (21 a 7), a las 7:00 a. m. de Colombia siguientes. */
export function cuandoInsistir(saludoEn: Date): Date {
  const candidata = new Date(saludoEn.getTime() + HORAS_PARA_INSISTIR_EN_LA_DUDA * HORA_MS);
  const local = new Date(candidata.getTime() - COLOMBIA_MS);
  const hora = local.getUTCHours();
  if (hora >= HORA_INICIO_DE_LA_NOCHE || hora < HORA_FIN_DE_LA_NOCHE) {
    const dia = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hora >= HORA_INICIO_DE_LA_NOCHE ? 1 : 0), HORA_FIN_DE_LA_NOCHE);
    return new Date(dia + COLOMBIA_MS);
  }
  return candidata;
}

/** ¿Toca la única insistencia? Con saludo, sin insistencia, sin respuesta y sin cierre, y ya pasó la hora. */
export function tocaInsistir(duda: DudaQueSigue, ahora: Date): boolean {
  if (!duda.saludoEn || duda.insistidoEn || duda.contestoEn || duda.cerradaEn || duda.respondida === true) return false;
  const saludo = new Date(duda.saludoEn);
  if (Number.isNaN(saludo.getTime())) return false;
  return ahora.getTime() >= cuandoInsistir(saludo).getTime();
}

/** ¿Es una duda en dos pasos todavía abierta? Con saludo y sin cierre ni respuesta. */
export function dudaAbierta(duda: DudaQueSigue): boolean {
  return Boolean(duda.saludoEn) && !duda.cerradaEn && duda.respondida !== true;
}

/** ¿Se cierra por falta de movimiento? Su último movimiento (último mensaje, o la insistencia, o el saludo) tiene más de 24 h. */
export function debeCerrarse(duda: DudaQueSigue, ahora: Date): boolean {
  const ultimoMensaje = duda.conversacion?.length ? duda.conversacion[duda.conversacion.length - 1].cuando : undefined;
  const ultimo = ultimoMensaje ?? duda.insistidoEn ?? duda.saludoEn;
  if (!ultimo) return false;
  const cuando = new Date(ultimo).getTime();
  if (Number.isNaN(cuando)) return false;
  return ahora.getTime() - cuando > HORAS_PARA_CERRAR_LA_DUDA * HORA_MS;
}

/** Una duda con la persona a la que le toca (su número, o "dueno" si no hay número guardado) y la tarjeta donde está. */
export type DudaDeUnaPersona<T = string> = { tarjeta: T; duda: DudaQueSigue; persona: string };

/**
 * Las dudas nuevas a las que les toca el saludo: sin respuesta, sin `avisadaEn` (formato T-1200), sin `saludoEn` ni cierre. Una sola
 * conversación abierta por persona: si ya tiene una abierta (en cualquier tarjeta) no sale nada, y de las nuevas solo la primera de
 * cada persona (la siguiente espera). Una abierta que ya cumplió las 24 h se cierra en esta pasada y no estorba. Pura.
 */
export function dudasParaSaludar<T>(lista: readonly DudaDeUnaPersona<T>[], ahora: Date): DudaDeUnaPersona<T>[] {
  const ocupadas = new Set(lista.filter((x) => dudaAbierta(x.duda) && !debeCerrarse(x.duda, ahora)).map((x) => x.persona));
  const salen: DudaDeUnaPersona<T>[] = [];
  for (const x of lista) {
    const d = x.duda;
    if (d.respondida === true || d.avisadaEn || d.saludoEn || d.cerradaEn || d.contestoEn) continue;
    if (ocupadas.has(x.persona)) continue;
    ocupadas.add(x.persona);
    salen.push(x);
  }
  return salen;
}

/** La duda con un mensaje más en la conversación; se quedan los últimos 20. */
export function conMensajeDeConversacion(duda: DudaQueSigue, quien: MensajeDeLaDuda["quien"], texto: string, ahora: Date): DudaQueSigue {
  const conversacion = [...(duda.conversacion ?? []), { quien, texto, cuando: ahora.toISOString() }].slice(-TOPE_DE_MENSAJES_DE_LA_DUDA);
  return { ...duda, conversacion };
}

/** ¿La respuesta es un «no» (no, ahora no, no puedo, después…)? Limpia el texto igual que esRespuestaSoloAfirmativa. */
export function esUnNo(texto: string): boolean {
  const limpio = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(no|nop|nope|ahora no|no puedo|no ahora|no gracias|no por ahora|no por el momento|ahorita no|despues|mas tarde|luego|en otro momento|estoy ocupado|estoy ocupada|ocupado|ocupada)$/.test(limpio);
}

/** El resultado con la duda cambiada: se busca por pregunta + cuando (como resultadoConDudaAvisada). */
export function resultadoConDudaActualizada(resultado: unknown, duda: Pick<DudaQueSigue, "pregunta" | "cuando">, cambios: Partial<DudaQueSigue>) {
  const previo = objetoDe(resultado);
  const nuevas = dudasQueSiguen(resultado).map((d) => (d.pregunta === duda.pregunta && d.cuando === duda.cuando ? { ...d, ...cambios } : d));
  return { ...previo, dudasQueSiguen: nuevas };
}
