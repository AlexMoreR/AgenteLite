/**
 * AGENTE DE SEGUIMIENTOS: la PRUEBA A/B POR PASO (decisión de Alexander, 22-dic-2026). Código puro, sin base ni Next.
 *
 * Cada paso de la escalera (15 min, 1 h, 3 d, 7 d) tiene una guía de lo que toca decir en ese paso: la variante A y,
 * si hay prueba, la B. El agente reparte mitad y mitad (siempre la misma letra para el mismo chat y la misma pareja) y
 * la IA escribe el mensaje leyendo el chat, con la guía de su letra encima. Cada envío guarda su letra y el id de la
 * variante (`SeguimientoDelAgente.variante` / `varianteId`): cambiar el texto de una variante le da un id nuevo, así
 * los números de antes no se mezclan con los de ahora.
 *
 * Con 30 envíos o más por variante se dan el % de respuesta (en 24 h y antes del siguiente seguimiento) y el % de venta.
 * Se declara ganadora (queda como A, sin B) y se carga una retadora nueva (B), desde la pantalla o por MCP. Se guarda con
 * versión, historial y deshacer (servicios/ajustes.ts, AJUSTE_VARIANTES), igual que las instrucciones.
 */

export type Letra = "A" | "B";

export type Variante = {
  /** "v7": cambia si cambia el texto (los números van por id). */
  id: string;
  texto: string;
  /** Desde cuándo está activa (ISO). */
  desde: string;
};

export type PruebaDelPaso = { a: Variante; b: Variante | null };

export type VariantesPorPaso = {
  /** Por el nombre corto del paso: "15 min", "1 h", "3 d", "7 d". */
  pasos: Record<string, PruebaDelPaso>;
  /** El número del próximo id ("v" + número). */
  siguiente: number;
};

/** Envíos mínimos por variante para dar sus % y comparar. */
export const ENVIOS_MINIMOS_POR_VARIANTE = 30;
export const TEXTO_MAXIMO_DE_LA_VARIANTE = 600;
const VENTANA_DE_RESPUESTA_MS = 24 * 60 * 60 * 1000;
const DESDE_DE_FABRICA = "2026-12-22T00:00:00.000Z";

/** Los pasos de la escalera, en orden. */
export const PASOS_DE_LA_ESCALERA = ["15 min", "1 h", "3 d", "7 d"] as const;

/**
 * Lo de fábrica (versión 0). Las A son las de Alexander (22-dic-2026); las B son retadoras para empezar a medir y se
 * cambian desde la pantalla o por MCP. El tono sale de las instrucciones del agente; aquí va solo el papel de cada paso.
 */
export const VARIANTES_DE_FABRICA: VariantesPorPaso = {
  pasos: {
    "15 min": {
      a: {
        id: "v1",
        texto:
          "Pregunta si sigue por ahí y retoma lo último que quedó pendiente en el chat (las fotos, la ciudad o los datos), en una sola línea. Saludo neutro según la hora, sin apelativos. Ej.: «Buen día, ¿sigues por ahí? ¿A qué ciudad te lo enviaríamos?»",
        desde: DESDE_DE_FABRICA,
      },
      b: {
        id: "v2",
        texto:
          "Sin preguntar si sigue ahí: retoma directo lo último que quedó pendiente con una pregunta fácil de contestar. Sin apelativos. Ej.: «¿Me cuentas en qué ciudad estás? Así te digo cuánto te queda con envío.»",
        desde: DESDE_DE_FABRICA,
      },
    },
    "1 h": {
      a: {
        id: "v3",
        texto:
          "Dale algo concreto de valor (el precio con su descuento, si ya está en el chat o en el catálogo) y una pregunta. Ej.: «El combo completo está en 989.000, antes 1.199.000. ¿Te lo separo?»",
        desde: DESDE_DE_FABRICA,
      },
      b: {
        id: "v4",
        texto:
          "Cuéntale en una línea qué trae el producto y cierra con una pregunta. No supongas que tiene negocio, local o espacio. Ej.: «El combo trae camilla, escalera, silla y auxiliar. ¿Te lo separo?»",
        desde: DESDE_DE_FABRICA,
      },
    },
    "3 d": {
      a: {
        id: "v5",
        texto:
          "Pídele la decisión, con cómo lo separa. Saludo según la hora y sin apelativos. Ej.: «Buenas tardes, ¿te animas con el combo? Lo separas con el 50 % o contraentrega.»",
        desde: DESDE_DE_FABRICA,
      },
      b: {
        id: "v6",
        texto:
          "Pregúntale qué le falta para decidirse y ofrécele resolver su duda. Saludo según la hora y sin apelativos. Ej.: «Buenas tardes, ¿qué te falta para animarte con el combo? Si tienes alguna duda, te la resuelvo.»",
        desde: DESDE_DE_FABRICA,
      },
    },
    "7 d": {
      a: {
        id: "v7",
        texto:
          "Cierre amable: dile que no le escribes más para no molestar y que ahí lo tienes cuando quiera. Sin apelativos. Ej.: «No te escribo más para no molestarte. Si más adelante quieres el combo, aquí te lo tengo. ¡Éxitos!»",
        desde: DESDE_DE_FABRICA,
      },
      b: {
        id: "v8",
        texto:
          "Cierre amable con una última pregunta suave para dejar la puerta abierta. Sin apelativos. Ej.: «Te dejo de escribir para no molestarte. ¿Lo dejamos para más adelante? Aquí te lo tengo cuando quieras.»",
        desde: DESDE_DE_FABRICA,
      },
    },
  },
  siguiente: 9,
};

/* ----------------------------------------------------------------------------------------------
   Leer, validar y comparar
---------------------------------------------------------------------------------------------- */

const limpiar = (texto: string) => texto.replace(/\s+/g, " ").trim();

function leerVariante(crudo: unknown): Variante | null {
  const v = crudo as Partial<Variante> | null;
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || typeof v.texto !== "string") return null;
  return { id: v.id, texto: v.texto, desde: typeof v.desde === "string" ? v.desde : DESDE_DE_FABRICA };
}

/** Lo guardado (JSON) o lo que llega de la pantalla. null = ilegible. */
export function leerVariantesCrudas(crudo: unknown): VariantesPorPaso | null {
  const dato = crudo as { pasos?: Record<string, unknown>; siguiente?: unknown } | null;
  if (!dato || typeof dato !== "object" || !dato.pasos || typeof dato.pasos !== "object") return null;
  if (typeof dato.siguiente !== "number" || !Number.isInteger(dato.siguiente)) return null;
  const pasos: Record<string, PruebaDelPaso> = {};
  for (const [paso, valor] of Object.entries(dato.pasos)) {
    const prueba = valor as { a?: unknown; b?: unknown } | null;
    const a = leerVariante(prueba?.a);
    if (!a) return null;
    const b = prueba?.b === null || prueba?.b === undefined ? null : leerVariante(prueba.b);
    if (prueba?.b && !b) return null;
    pasos[paso] = { a, b };
  }
  return { pasos, siguiente: dato.siguiente };
}

export function erroresDeLasVariantes(valor: VariantesPorPaso): string[] {
  const errores: string[] = [];
  const ids = new Set<string>();
  for (const [paso, prueba] of Object.entries(valor.pasos)) {
    for (const [letra, variante] of [["A", prueba.a], ["B", prueba.b]] as const) {
      if (!variante) continue;
      if (!limpiar(variante.texto)) errores.push(`${paso}: la variante ${letra} está vacía.`);
      if (variante.texto.length > TEXTO_MAXIMO_DE_LA_VARIANTE) errores.push(`${paso}: la variante ${letra} pasa de ${TEXTO_MAXIMO_DE_LA_VARIANTE} caracteres.`);
      if (ids.has(variante.id)) errores.push(`${paso}: el id ${variante.id} está repetido.`);
      ids.add(variante.id);
    }
  }
  return errores;
}

export function mismasVariantes(a: VariantesPorPaso, b: VariantesPorPaso): boolean {
  const firma = (valor: VariantesPorPaso) =>
    JSON.stringify(
      Object.keys(valor.pasos)
        .sort()
        .map((paso) => [paso, valor.pasos[paso].a.id, limpiar(valor.pasos[paso].a.texto), valor.pasos[paso].b?.id ?? null, limpiar(valor.pasos[paso].b?.texto ?? "")]),
    );
  return firma(a) === firma(b);
}

/* ----------------------------------------------------------------------------------------------
   Cambios (cada uno devuelve un valor nuevo; no toca el de entrada)
---------------------------------------------------------------------------------------------- */

export type CambioDeVariantes =
  /** Cambia el texto de la A o de la B (id nuevo: sus números empiezan de cero). Con B y sin B = carga una retadora. */
  | { accion: "cambiar"; paso: string; letra: Letra; texto: string }
  /** La ganadora queda como A y el paso se queda sin B hasta cargar otra retadora. */
  | { accion: "declarar_ganadora"; paso: string; letra: Letra }
  /** Quita la B: todo el paso sale con la A. */
  | { accion: "quitar_b"; paso: string };

function copia(valor: VariantesPorPaso): VariantesPorPaso {
  return { pasos: Object.fromEntries(Object.entries(valor.pasos).map(([paso, p]) => [paso, { a: { ...p.a }, b: p.b ? { ...p.b } : null }])), siguiente: valor.siguiente };
}

/** Aplica un cambio. Lanza con un texto para la persona si no se puede. */
export function aplicarCambio(valor: VariantesPorPaso, cambio: CambioDeVariantes, ahora: Date): VariantesPorPaso {
  const nuevo = copia(valor);
  const prueba = nuevo.pasos[cambio.paso];
  if (!prueba && !(cambio.accion === "cambiar" && cambio.letra === "A")) {
    throw new Error(`No hay variantes para el paso «${cambio.paso}». Los pasos son: ${Object.keys(valor.pasos).join(", ")}.`);
  }
  if (cambio.accion === "cambiar") {
    const texto = cambio.texto.trim();
    if (!texto) throw new Error("El texto de la variante no puede quedar vacío. Para quitar la B usa «quitar_b».");
    const actual = cambio.letra === "A" ? prueba?.a : prueba?.b;
    if (actual && limpiar(actual.texto) === limpiar(texto)) throw new Error(`La variante ${cambio.letra} de ${cambio.paso} ya dice eso: no hay nada que cambiar.`);
    const variante: Variante = { id: `v${nuevo.siguiente}`, texto, desde: ahora.toISOString() };
    nuevo.siguiente += 1;
    if (!prueba) nuevo.pasos[cambio.paso] = { a: variante, b: null };
    else if (cambio.letra === "A") prueba.a = variante;
    else prueba.b = variante;
    return nuevo;
  }
  if (cambio.accion === "declarar_ganadora") {
    if (!prueba.b) throw new Error(`${cambio.paso} no tiene variante B: no hay a quién ganarle.`);
    prueba.a = cambio.letra === "A" ? prueba.a : prueba.b;
    prueba.b = null;
    return nuevo;
  }
  if (!prueba.b) throw new Error(`${cambio.paso} no tiene variante B.`);
  prueba.b = null;
  return nuevo;
}

/* ----------------------------------------------------------------------------------------------
   El reparto mitad y mitad
---------------------------------------------------------------------------------------------- */

/** Un número estable (FNV-1a de 32 bits): el mismo chat y la misma pareja dan siempre la misma letra. */
function numeroEstable(texto: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < texto.length; i += 1) {
    hash ^= texto.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export type VarianteElegida = { letra: Letra; variante: Variante };

/** La variante de este chat en este paso. Sin B, siempre la A. Sin prueba para el paso, null (sale sin guía, como antes). */
export function elegirVariante(prueba: PruebaDelPaso | null | undefined, conversationId: string): VarianteElegida | null {
  if (!prueba) return null;
  if (!prueba.b) return { letra: "A", variante: prueba.a };
  const letra: Letra = numeroEstable(`${conversationId}|${prueba.a.id}|${prueba.b.id}`) % 2 === 0 ? "A" : "B";
  return { letra, variante: letra === "A" ? prueba.a : prueba.b };
}

/** El bloque del pedido a la IA: el papel de este paso, con la guía de su variante. */
export function bloqueDelPaso(paso: string, guia: string | null | undefined): string | null {
  const texto = guia?.trim();
  if (!texto) return null;
  return [
    `PASO DE ESTE SEGUIMIENTO: ${paso}. Lo que toca decir en este paso (síguelo; el ejemplo es solo una guía, adáptalo a lo que habló la clienta y usa solo precios que ya estén en el chat o en el catálogo). Si algo de esta guía choca con las INSTRUCCIONES DEL DUEÑO, mandan las del dueño (saludo, trato, lo que no se supone):`,
    texto,
  ].join("\n");
}

/* ----------------------------------------------------------------------------------------------
   Los resultados por paso y variante
---------------------------------------------------------------------------------------------- */

/** Una fila de `SeguimientoDelAgente` (lo que hace falta para contar). */
export type EnvioDelPaso = {
  id: string;
  conversationId: string;
  paso: string | null;
  variante: string | null;
  varianteId: string | null;
  estado: string;
  /** La hora en que salió (para ENVIADO). */
  creadoEn: Date;
  respondioEn: Date | null;
  compro: boolean;
  /** Lo que se le mandó (para los ejemplos). */
  texto?: string | null;
};

export type NumerosDeLaVariante = {
  letra: Letra | null;
  varianteId: string;
  /** El texto de la variante si sigue en las variantes de hoy; null si ya se cambió. */
  texto: string | null;
  activa: boolean;
  envios: number;
  respondieron: number;
  ventas: number;
  /** Enviados hace menos de 24 h y sin respuesta todavía: no cuentan aún. */
  esperando: number;
  porcentajeDeRespuesta: number | null;
  porcentajeDeVenta: number | null;
  /** "faltan datos (12 de 30 envíos)" o null si ya hay datos. */
  faltanDatos: string | null;
};

export type ResultadosDelPaso = {
  paso: string;
  variantes: NumerosDeLaVariante[];
  /** Las dos variantes activas tienen 30 envíos o más. */
  sePuedeComparar: boolean;
  /** La que va ganando (por % de respuesta; si empatan, por % de venta). null = sin datos o empate. */
  vaGanando: Letra | null;
};

const porcentaje = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : 0);

/** ¿Esa respuesta cuenta para este envío? En 24 h y antes del siguiente seguimiento enviado al mismo chat. */
export function respondioATiempo(envio: Pick<EnvioDelPaso, "creadoEn" | "respondioEn">, siguienteEnvio: Date | null): boolean {
  if (!envio.respondioEn) return false;
  const limite = Math.min(envio.creadoEn.getTime() + VENTANA_DE_RESPUESTA_MS, siguienteEnvio ? siguienteEnvio.getTime() : Infinity);
  return envio.respondioEn.getTime() > envio.creadoEn.getTime() && envio.respondioEn.getTime() <= limite;
}

/** Los números por paso y variante, con las variantes de hoy para saber cuál es A y cuál B. */
export function resultadosPorPaso(envios: readonly EnvioDelPaso[], variantes: VariantesPorPaso, ahora: Date): ResultadosDelPaso[] {
  const enviados = envios.filter((e) => e.estado === "ENVIADO").sort((a, b) => a.creadoEn.getTime() - b.creadoEn.getTime());
  const porChat = new Map<string, EnvioDelPaso[]>();
  for (const e of enviados) porChat.set(e.conversationId, [...(porChat.get(e.conversationId) ?? []), e]);

  type Cuenta = { envios: number; respondieron: number; ventas: number; esperando: number; letra: Letra | null };
  const cuentas = new Map<string, Map<string, Cuenta>>();
  for (const e of enviados) {
    if (!e.paso || !e.varianteId) continue;
    const delPaso = cuentas.get(e.paso) ?? new Map<string, Cuenta>();
    cuentas.set(e.paso, delPaso);
    const cuenta = delPaso.get(e.varianteId) ?? { envios: 0, respondieron: 0, ventas: 0, esperando: 0, letra: e.variante === "B" ? "B" : "A" };
    delPaso.set(e.varianteId, cuenta);
    const siguiente = siguienteDelChat(porChat.get(e.conversationId) ?? [], e);
    const respondio = respondioATiempo(e, siguiente);
    // Solo cuentan los envíos que ya cumplieron sus 24 h, respondidos o no (22-dic-2026): contar a los que ya respondieron
    // y dejar afuera a los que todavía esperan inflaba el %.
    if (e.creadoEn.getTime() + VENTANA_DE_RESPUESTA_MS > ahora.getTime()) {
      cuenta.esperando += 1;
      continue;
    }
    cuenta.envios += 1;
    if (respondio) cuenta.respondieron += 1;
    if (e.compro) cuenta.ventas += 1;
  }

  const pasos = [...new Set([...Object.keys(variantes.pasos), ...cuentas.keys()])].sort(
    (a, b) => ordenDelPaso(a) - ordenDelPaso(b) || a.localeCompare(b),
  );
  return pasos.map((paso) => {
    const prueba = variantes.pasos[paso];
    const delPaso = cuentas.get(paso) ?? new Map<string, Cuenta>();
    const activas: Array<[Letra, Variante]> = prueba ? ([["A", prueba.a], ...(prueba.b ? [["B", prueba.b]] : [])] as Array<[Letra, Variante]>) : [];
    const ids = [...activas.map(([, v]) => v.id), ...[...delPaso.keys()].filter((id) => !activas.some(([, v]) => v.id === id))];
    const lista: NumerosDeLaVariante[] = ids.map((id) => {
      const activa = activas.find(([, v]) => v.id === id);
      const c = delPaso.get(id) ?? { envios: 0, respondieron: 0, ventas: 0, esperando: 0, letra: null };
      const conDatos = c.envios >= ENVIOS_MINIMOS_POR_VARIANTE;
      return {
        letra: activa ? activa[0] : c.letra,
        varianteId: id,
        texto: activa ? activa[1].texto : null,
        activa: Boolean(activa),
        envios: c.envios,
        respondieron: c.respondieron,
        ventas: c.ventas,
        esperando: c.esperando,
        porcentajeDeRespuesta: conDatos ? porcentaje(c.respondieron, c.envios) : null,
        porcentajeDeVenta: conDatos ? porcentaje(c.ventas, c.envios) : null,
        faltanDatos: conDatos ? null : `faltan datos (${c.envios} de ${ENVIOS_MINIMOS_POR_VARIANTE} envíos)`,
      };
    });
    const [a, b] = [lista.find((v) => v.activa && v.letra === "A"), lista.find((v) => v.activa && v.letra === "B")];
    const sePuedeComparar = Boolean(a && b && a.porcentajeDeRespuesta !== null && b.porcentajeDeRespuesta !== null);
    let vaGanando: Letra | null = null;
    if (sePuedeComparar && a && b) {
      const dif = (a.porcentajeDeRespuesta ?? 0) - (b.porcentajeDeRespuesta ?? 0) || (a.porcentajeDeVenta ?? 0) - (b.porcentajeDeVenta ?? 0);
      vaGanando = dif > 0 ? "A" : dif < 0 ? "B" : null;
    }
    return { paso, variantes: lista, sePuedeComparar, vaGanando };
  });
}

/** El siguiente seguimiento ENVIADO al mismo chat después de este (corta la ventana de respuesta). */
function siguienteDelChat(envios: readonly EnvioDelPaso[], envio: EnvioDelPaso): Date | null {
  let siguiente: Date | null = null;
  for (const otro of envios) {
    if (otro.conversationId !== envio.conversationId || otro.estado !== "ENVIADO") continue;
    if (otro.creadoEn.getTime() <= envio.creadoEn.getTime()) continue;
    if (!siguiente || otro.creadoEn.getTime() < siguiente.getTime()) siguiente = otro.creadoEn;
  }
  return siguiente;
}

/**
 * Ejemplos de una variante: los más nuevos que respondieron a tiempo y los que no (ya con sus 24 h cumplidas o con otro
 * seguimiento después). Para leerlos y entender por qué gana una.
 */
export function ejemplosDeLaVariante(
  envios: readonly EnvioDelPaso[],
  paso: string,
  varianteId: string,
  ahora: Date,
  cuantos = 5,
): { respondieron: EnvioDelPaso[]; noRespondieron: EnvioDelPaso[] } {
  const suyos = envios
    .filter((e) => e.estado === "ENVIADO" && e.paso === paso && e.varianteId === varianteId)
    .sort((a, b) => b.creadoEn.getTime() - a.creadoEn.getTime());
  const respondieron: EnvioDelPaso[] = [];
  const noRespondieron: EnvioDelPaso[] = [];
  for (const e of suyos) {
    const siguiente = siguienteDelChat(envios, e);
    if (respondioATiempo(e, siguiente)) {
      if (respondieron.length < cuantos) respondieron.push(e);
    } else if ((siguiente || e.creadoEn.getTime() + VENTANA_DE_RESPUESTA_MS <= ahora.getTime()) && noRespondieron.length < cuantos) {
      noRespondieron.push(e);
    }
    if (respondieron.length >= cuantos && noRespondieron.length >= cuantos) break;
  }
  return { respondieron, noRespondieron };
}

/** Para ordenar "15 min", "1 h", "3 d"… por su duración; lo que no se entiende va al final. */
export function ordenDelPaso(paso: string): number {
  const encontrado = /^(\d+)\s*(min|h|d)$/.exec(paso.trim());
  if (!encontrado) return Number.MAX_SAFE_INTEGER;
  const valor = Number(encontrado[1]);
  return valor * (encontrado[2] === "d" ? 1_440 : encontrado[2] === "h" ? 60 : 1);
}

/** Para decir por voz o mostrar: "A 32 % (12 de 37) · B 18 % (6 de 33)". */
export function textoDeLosNumeros(v: NumerosDeLaVariante): string {
  if (v.porcentajeDeRespuesta === null) return v.faltanDatos ?? "sin datos";
  return `${v.porcentajeDeRespuesta} % respondió (${v.respondieron} de ${v.envios}) · ${v.porcentajeDeVenta} % compró (${v.ventas})`;
}
