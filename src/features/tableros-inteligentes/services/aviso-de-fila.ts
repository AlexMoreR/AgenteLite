// AVISO DE LA FILA (8-dic-2026, aprobado por el dueño): reglas puras (sin base de datos y sin envíos) del WhatsApp que se le
// manda al dueño cuando el Coordinador le hace una pregunta antes de planear y del recordatorio cada 2 horas mientras no la
// responda. El aviso de «una tarjeta lleva 1 hora en la fila» se quitó el 9-dic-2026: lo reemplaza el VIGILANTE DE LA FILA (abajo:
// decidirVigilante), que a los 15 min libera candados y deja la señal «recupérate» y a los 30 min avisa con el motivo exacto.
//
// Antes de esto la pregunta solo quedaba en la tarjeta (APROBADO «esperando respuesta», que /candidatas y /tomar saltan): el
// panel la mostraba en la fila sin motivo y 8 tarjetas quedaron paradas días sin que el dueño supiera. La parte con la base y el
// envío está en avisos-al-dueno.ts (revisarPreguntasYFila).
import { codigoDeTarjeta } from "./reglas";
import { MINUTOS_SIN_LATIDO } from "./reglas-trabajador";
import { tituloCorto } from "./resumen-corto";
import { linkDeLaTarjeta } from "./tableros";

const MS_HORA = 3_600_000;
/** Un recordatorio por tarjeta como mucho cada 2 horas (pregunta sin responder o tarjeta quieta en la fila). */
export const HORAS_ENTRE_RECORDATORIOS = 2;

/** Las categorías de la pregunta previa, como se le dicen al dueño. */
export const NOMBRE_DE_LA_CATEGORIA: Record<string, string> = {
  plata: "plata",
  politica: "política",
  caso_raro: "caso raro",
  clienta: "lo que ve la clienta",
};

/** "Espera tu respuesta (política): <la pregunta completa>": el motivo de la fila en el panel y en ver_coordinador. */
export function motivoDeEsperaRespuesta(pregunta: { pregunta: string; categoria?: string | null }): string {
  const categoria = pregunta.categoria ? NOMBRE_DE_LA_CATEGORIA[pregunta.categoria] ?? pregunta.categoria : null;
  return `Espera tu respuesta${categoria ? ` (${categoria})` : ""}: ${pregunta.pregunta.replace(/\s+/g, " ").trim()}`;
}

/** Cuántos minutos sin latido y se muestra el aviso «Sesión sin señal» en una tarjeta tomada (se libera a los MINUTOS_SIN_LATIDO). */
export const MINUTOS_PARA_AVISAR_SIN_SENAL = 3;

/**
 * El motivo de UNA tarjeta de la fila (9-dic-2026): siempre devuelve un texto, nunca vacío. Orden: espera tu respuesta,
 * espera a otra tarjeta, sesión sin señal, error, Coordinador apagado, sesión de Claude vencida, pausa por uso de Claude, límite de uso, sin puesto libre y, si nada
 * de eso, «Lista, se toma en la próxima vuelta». `sinSenalMin`: minutos desde el último latido de la sesión que la tiene
 * tomada (null si nadie la tiene). `trabajando` y `meta`: los puestos del Coordinador.
 */
export function motivoDeLaTarjetaDeLaFila(entrada: {
  pregunta?: { pregunta: string; categoria?: string | null } | null;
  espera?: string | null;
  sinSenalMin?: number | null;
  error?: string | null;
  enLinea: boolean;
  sesionClaudeTexto?: string | null;
  limiteDeUso?: { alcanzado: boolean; texto?: string | null } | null;
  /** El texto de la pausa por uso de Claude («Pausado por uso de Claude hasta…») si está pausado y vigente; si no, null. */
  pausaDeUsoTexto?: string | null;
  trabajando?: number | null;
  meta?: number | null;
}): string {
  if (entrada.pregunta) return motivoDeEsperaRespuesta(entrada.pregunta);
  const espera = entrada.espera?.trim();
  if (espera) return /^espera/i.test(espera) ? espera : `Espera a la tarjeta «${espera}»`;
  const minutos = entrada.sinSenalMin;
  if (typeof minutos === "number" && Number.isFinite(minutos) && minutos >= MINUTOS_PARA_AVISAR_SIN_SENAL) {
    return `Sesión sin señal hace ${Math.floor(minutos)} min (se libera a los ${MINUTOS_SIN_LATIDO})`;
  }
  const error = entrada.error?.replace(/\s+/g, " ").trim();
  if (error) return `Error: ${error}`;
  if (!entrada.enLinea) return "Coordinador apagado";
  if (entrada.sesionClaudeTexto) return entrada.sesionClaudeTexto;
  if (entrada.pausaDeUsoTexto) return entrada.pausaDeUsoTexto;
  if (entrada.limiteDeUso?.alcanzado) return `Límite de uso de Claude${entrada.limiteDeUso.texto ? ` (${entrada.limiteDeUso.texto})` : ""}`;
  const { trabajando, meta } = entrada;
  if (typeof trabajando === "number" && typeof meta === "number" && trabajando >= meta) return `Sin puesto libre (${trabajando} de ${meta})`;
  return "Lista, se toma en la próxima vuelta";
}

/** Una tarjeta APROBADO que espera la respuesta del dueño a una pregunta previa. `cuando`: ISO de la pregunta. */
export type PreguntaEsperando = { id: string; numero: number | null; titulo: string; pregunta: string; categoria: string; ronda: number; cuando: string };

/** Por tarjeta: la marca de lo último avisado ("pregunta|ronda 2") y cuándo salió. */
export type EstadoDeRecordatorios = Record<string, { marca: string; avisadoEn: string }>;

export type PorAvisar = {
  preguntas: (PreguntaEsperando & { nueva: boolean })[];
};

export const marcaDeLaPregunta = (pregunta: Pick<PreguntaEsperando, "ronda">) => `pregunta|ronda ${pregunta.ronda}`;

function horasDesde(iso: string | null | undefined, ahora: Date): number {
  const antes = Date.parse(iso ?? "");
  return Number.isFinite(antes) ? (ahora.getTime() - antes) / MS_HORA : Number.POSITIVE_INFINITY;
}

/**
 * Qué se avisa ahora. Una pregunta nueva (o una ronda nueva) sale enseguida, también de noche. Una pregunta ya avisada se
 * recuerda cada 2 horas, salvo en el silencio de la noche (`enSilencio`).
 */
export function decidirAvisosDeLaFila(entrada: {
  preguntas: readonly PreguntaEsperando[];
  estado: EstadoDeRecordatorios;
  ahora: Date;
  enSilencio: boolean;
}): PorAvisar {
  const { estado, ahora, enSilencio } = entrada;
  const preguntas: PorAvisar["preguntas"] = [];
  for (const pregunta of entrada.preguntas) {
    const anterior = estado[pregunta.id];
    const nueva = !anterior || anterior.marca !== marcaDeLaPregunta(pregunta);
    if (nueva) preguntas.push({ ...pregunta, nueva: true });
    else if (!enSilencio && horasDesde(anterior.avisadoEn, ahora) >= HORAS_ENTRE_RECORDATORIOS) preguntas.push({ ...pregunta, nueva: false });
  }
  return { preguntas };
}

/** El estado después de avisar: anota lo que salió y olvida las preguntas que ya no esperan (si vuelven, avisan de nuevo). */
export function estadoTrasAvisar(entrada: {
  estado: EstadoDeRecordatorios;
  salieron: PorAvisar | null;
  preguntas: readonly PreguntaEsperando[];
  ahora: Date;
}): EstadoDeRecordatorios {
  const nuevo: EstadoDeRecordatorios = {};
  const preguntas = new Set(entrada.preguntas.map((pregunta) => pregunta.id));
  for (const [id, anotado] of Object.entries(entrada.estado)) {
    if (preguntas.has(id)) nuevo[id] = anotado;
  }
  const cuando = entrada.ahora.toISOString();
  for (const pregunta of entrada.salieron?.preguntas ?? []) nuevo[pregunta.id] = { marca: marcaDeLaPregunta(pregunta), avisadoEn: cuando };
  return nuevo;
}

const nombreDe = (tarjeta: { numero: number | null; titulo: string }) => {
  const codigo = codigoDeTarjeta(tarjeta.numero);
  const titulo = tituloCorto(tarjeta.titulo) || "Tarjeta";
  return codigo ? `${codigo} «${titulo}»` : `«${titulo}»`;
};

function duracion(horas: number): string {
  if (horas >= 48) return `${Math.floor(horas / 24)} días`;
  const enteras = Math.floor(horas);
  return `${enteras} h`;
}

/**
 * El WhatsApp: el encabezado y, por tarjeta, su código, título y lo que pasa. Una pregunta va completa, con la categoría y
 * cómo responder (por voz con Claude o en el link de la tarjeta). Sin nada que avisar, "".
 */
export function textoDelAvisoDeLaFila(porAvisar: PorAvisar, ahora: Date): string {
  if (!porAvisar.preguntas.length) return "";
  const lineas = ["👩‍💻 *COORDINADOR*"];
  for (const pregunta of porAvisar.preguntas) {
    const categoria = NOMBRE_DE_LA_CATEGORIA[pregunta.categoria] ?? pregunta.categoria;
    const espera = pregunta.nueva ? "" : ` (recordatorio: lleva ${duracion(horasDesde(pregunta.cuando, ahora))} esperando)`;
    const codigo = codigoDeTarjeta(pregunta.numero);
    lineas.push(
      `❓ *${nombreDe(pregunta)}* no se planea hasta que respondas${espera}. Pregunta (${categoria}):`,
      pregunta.pregunta.replace(/\s+/g, " ").trim(),
      `Para responder: dile a Claude por voz «responde la pregunta de ${codigo || "esta tarjeta"}: …» o escríbela en la tarjeta: ${linkDeLaTarjeta(pregunta.id)}`,
    );
  }
  return lineas.join("\n");
}

/** Cuántas líneas tiene como mucho el aviso (para que `aTresLineas` no lo corte): 3 por pregunta y el encabezado. */
export function lineasDelAvisoDeLaFila(porAvisar: PorAvisar): number {
  return 1 + porAvisar.preguntas.length * 3;
}

/* ─────────────── dudas que siguen (sigueCon): la duda con tono de persona, una sola vez y sin recordatorio ── */

/** Un link más largo que esto no va en el WhatsApp de una duda que sigue (el mensaje es de persona, no un enlace pesado). */
export const MAXIMO_LINK_DE_LA_DUDA = 100;
/** Líneas del WhatsApp de una duda que sigue: encabezado, saludo, pregunta, «mientras tanto», «si quieres otra cosa» y el link. */
export const LINEAS_DE_LA_DUDA = 6;

/** La línea «Mientras tanto…» cuando la duda no trae `sigueCon`. */
export const LINEA_SIGUE_POR_OMISION = "Mientras tanto sigo con lo que dice el plan.";

export type DudaPorAvisar = { id: string; numero: number | null; titulo: string; pregunta: string; sigueCon?: string | null };

const unaLinea = (texto: string) => texto.replace(/\s+/g, " ").trim();

/** Solo el primer nombre del dueño («Alexander Moreno» → «Alexander»); sin nombre, "". */
export function primerNombreDelDueno(nombre: string | null | undefined): string {
  return unaLinea(nombre ?? "").split(" ")[0] ?? "";
}

/* ─────────────── duda en dos pasos (parte 1: solo los textos, todavía no se envían) ── */

/** Máximo de palabras de la pregunta corta. */
export const PALABRAS_DE_LA_PREGUNTA_CORTA = 15;

/** El texto en una línea y con 15 palabras como máximo (si se corta, termina en «…»). */
export function cortarA15Palabras(texto: string): string {
  const palabras = unaLinea(texto).split(" ").filter(Boolean);
  if (palabras.length <= PALABRAS_DE_LA_PREGUNTA_CORTA) return palabras.join(" ");
  return `${palabras.slice(0, PALABRAS_DE_LA_PREGUNTA_CORTA).join(" ").replace(/[.,;:\s]+$/, "")}…`;
}

/** Nombres de la empresa o de la cuenta: nunca se usan como nombre de persona en el saludo. */
const NOMBRES_DE_EMPRESA = ["magilus"];

/** El nombre con que se saluda: Alexander es «Alex»; el nombre de la empresa cuenta como «sin nombre» (""). */
export function nombreParaSaludarLaDuda(nombre: string | null | undefined): string {
  const primero = primerNombreDelDueno(nombre);
  const clave = primero.toLowerCase();
  if (NOMBRES_DE_EMPRESA.includes(clave)) return "";
  return clave === "alexander" ? "Alex" : primero;
}

/** Quién firma una duda cuando no trae `de` (las dudas guardadas antes son todas del Coordinador). */
export const AGENTE_POR_OMISION = "COORDINADOR";

/** El nombre del agente para la firma: mayúsculas, sin acentos, solo letras, números y «_» (máximo 30). Vacío o raro → COORDINADOR. */
export function nombreDeLaFirma(agente: string | null | undefined): string {
  const limpio = String(agente ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);
  return limpio || AGENTE_POR_OMISION;
}

/** La línea de la firma: «👩‍💻 *COORDINADOR*» (o la de otro agente). */
export const firmaDe = (agente?: string | null) => `👩‍💻 *${nombreDeLaFirma(agente)}*`;

/**
 * Pone la firma de quien pregunta como primera línea del mensaje. La pone el código, no la IA. Si el texto ya empieza con una firma
 * («👩‍💻 *…*») no se repite.
 */
export function conFirma(texto: string, agente?: string | null): string {
  const limpio = texto.replace(/^\s+/, "");
  if (/^👩‍💻 \*[^*\n]+\*(\n|$)/.test(limpio)) return limpio;
  return `${firmaDe(agente)}\n${limpio}`;
}

/** Primer paso: la firma y el saludo, 2 líneas. Sin nombre (o solo el de la empresa) va «Hola, ¿me ayudas con una duda?». */
export function textoDelSaludoDeLaDuda(nombre: string | null | undefined, agente?: string | null): string {
  const primero = nombreParaSaludarLaDuda(nombre);
  return conFirma(`Hola${primero ? ` ${primero}` : ""}, ¿me ayudas con una duda?`, agente);
}

/** Segundo paso (si la persona contesta): la firma, la pregunta corta y «Mientras tanto sigo con …». 3 líneas, sin T-n, categoría ni link. */
export function textoDeLaPreguntaDeLaDuda(preguntaCorta: string, sigueCon: string | null | undefined, agente?: string | null): string {
  const sigue = unaLinea(sigueCon ?? "").replace(/[.\s]+$/, "");
  return conFirma([cortarA15Palabras(preguntaCorta), sigue ? `Mientras tanto sigo con ${sigue}.` : LINEA_SIGUE_POR_OMISION].join("\n"), agente);
}

/* ─────────────── VIGILANTE DE LA FILA (9-dic-2026, parte 3 de 4): que la fila nunca se quede parada en silencio ── */

/** Si hay tareas tomables, puesto libre y nada arrancó en 15 min: se sueltan los candados sin latido y queda la señal «recupérate». */
export const MINUTOS_PARA_RECUPERAR = 15;
/** Si a los 30 min sigue igual: WhatsApp al dueño con el motivo exacto. No reinicia el PC: solo avisa. */
export const MINUTOS_PARA_AVISAR_LA_FILA = 30;
/** Como mucho un WhatsApp del vigilante cada 2 horas. */
export const HORAS_ENTRE_AVISOS_DEL_VIGILANTE = 2;

/**
 * Lo que el vigilante recuerda entre vueltas. `sinArrancarDesde`: desde cuándo hay tomables, puesto libre y sin límite y no arrancó
 * nada (null si no se da la situación). `enCurso`: las tarjetas que estaban en marcha la vuelta anterior (una nueva = algo arrancó).
 * `recuperadoEn`: cuándo dejó la señal en este episodio. `avisadoEn`: el último WhatsApp (se conserva entre episodios: el tope de
 * 2 h vale siempre).
 */
export type EstadoDelVigilante = {
  sinArrancarDesde: string | null;
  enCurso: string[];
  recuperadoEn: string | null;
  avisadoEn: string | null;
  /** La hora de reanudación (ISO) de la pausa semanal que ya se avisó; solo existe mientras esa pausa sigue. Evita repetir el mensaje. */
  pausaSemanalAvisada?: string;
};
export const ESTADO_DEL_VIGILANTE_VACIO: EstadoDelVigilante = { sinArrancarDesde: null, enCurso: [], recuperadoEn: null, avisadoEn: null };

export type DecisionDelVigilante = {
  estado: EstadoDelVigilante;
  /** Soltar los candados sin latido y dejar la señal «recupérate» (una vez por episodio). */
  recuperar: boolean;
  /** Mandar el WhatsApp (el que llama guarda `avisadoEn` solo si salió). */
  avisar: boolean;
  /** Minutos que lleva sin arrancar (0 si la situación no se da). */
  minutos: number;
  /** Mandar el mensaje único de la pausa semanal (el que llama guarda `pausaSemanalAvisada` solo si salió). */
  avisarPausaSemanal: boolean;
  /** La hora de reanudación (ISO) de la pausa por uso vigente; null si no hay. */
  pausaReiniciaEn: string | null;
};

/** Una pausa por uso de Claude de más de 12 h es la de la semana: lleva su propio mensaje. Menos que eso es una pausa normal y no se avisa. */
export const HORAS_DE_PAUSA_SEMANAL = 12;

/** La hora de reanudación (ISO) si el Coordinador está pausado por uso de Claude con el interruptor activo y la hora aún no llega; si no, null. */
export function pausaDeUsoVigente(uso: { estado: string; reiniciaEn?: string | null } | null | undefined, ahora: Date): string | null {
  if (!uso || uso.estado !== "pausado") return null;
  const reinicia = Date.parse(uso.reiniciaEn ?? "");
  return Number.isFinite(reinicia) && reinicia > ahora.getTime() ? new Date(reinicia).toISOString() : null;
}

/**
 * La regla del vigilante, pura. Se activa solo con tareas tomables (sin contar las que esperan respuesta), un puesto libre y sin
 * límite de uso. Algo que arranca (una tarjeta nueva en curso) o la situación que se deshace reinicia la cuenta.
 * A los 15 min: recuperar. A los 30 min: avisar, como mucho 1 cada 2 h, y no de 9 p. m. a 7 a. m. (si sigue igual, sale a las 7 a. m.).
 */
export function decidirVigilante(entrada: {
  estado: EstadoDelVigilante;
  tomables: number;
  puestoLibre: boolean;
  limiteDeUso: boolean;
  /** Hora de reanudación (ISO) de la pausa por uso de Claude vigente (ver `pausaDeUsoVigente`); null o sin ella: no hay pausa. */
  pausaReiniciaEn?: string | null;
  enCurso: readonly string[];
  ahora: Date;
  enSilencio: boolean;
}): DecisionDelVigilante {
  const { ahora, enSilencio } = entrada;
  const reinicio = Date.parse(entrada.pausaReiniciaEn ?? "");
  const pausada = Number.isFinite(reinicio) && reinicio > ahora.getTime();
  const pausaReiniciaEn = pausada ? new Date(reinicio).toISOString() : null;
  const semanal = pausada && (reinicio - ahora.getTime()) / MS_HORA > HORAS_DE_PAUSA_SEMANAL;
  const yaAvisada = pausada && !!entrada.estado.pausaSemanalAvisada;
  const avisarPausaSemanal = semanal && !yaAvisada && !enSilencio;
  // Una pausa normal es silencio total: no cuenta minutos, no recupera y no avisa.
  const activo = entrada.tomables > 0 && entrada.puestoLibre && !entrada.limiteDeUso && !pausada;
  const previos = new Set(entrada.estado.enCurso);
  const arranco = entrada.enCurso.some((id) => !previos.has(id));
  const enCurso = [...entrada.enCurso];
  const base = { enCurso, avisadoEn: entrada.estado.avisadoEn, ...(yaAvisada ? { pausaSemanalAvisada: entrada.estado.pausaSemanalAvisada } : {}) };
  if (!activo) return { estado: { ...base, sinArrancarDesde: null, recuperadoEn: null }, recuperar: false, avisar: false, minutos: 0, avisarPausaSemanal, pausaReiniciaEn };
  const desdeGuardado = Date.parse(entrada.estado.sinArrancarDesde ?? "");
  const reinicia = arranco || !Number.isFinite(desdeGuardado);
  const desde = reinicia ? ahora.getTime() : desdeGuardado;
  const recuperadoEn = reinicia ? null : entrada.estado.recuperadoEn;
  const minutos = Math.max(0, (ahora.getTime() - desde) / 60_000);
  const recuperar = minutos >= MINUTOS_PARA_RECUPERAR && !recuperadoEn;
  const ultimoAviso = Date.parse(entrada.estado.avisadoEn ?? "");
  const hayTope = Number.isFinite(ultimoAviso) && (ahora.getTime() - ultimoAviso) / MS_HORA < HORAS_ENTRE_AVISOS_DEL_VIGILANTE;
  const avisar = minutos >= MINUTOS_PARA_AVISAR_LA_FILA && !enSilencio && !hayTope;
  return {
    estado: { ...base, sinArrancarDesde: new Date(desde).toISOString(), recuperadoEn: recuperar ? ahora.toISOString() : recuperadoEn },
    recuperar,
    avisar,
    minutos,
    avisarPausaSemanal: false,
    pausaReiniciaEn: null,
  };
}

const DIA_DE_LA_SEMANA_BOGOTA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", weekday: "long" });
const HORA_BOGOTA_AVISO = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit", hour12: true });

/** El mensaje único de la pausa semanal: «Sigo el lunes a las 3:00 p. m.» (día y hora de Bogotá, de la hora de reanudación). */
export function textoDelAvisoDePausaSemanal(reiniciaEn: string): string {
  const fecha = new Date(reiniciaEn);
  const dia = DIA_DE_LA_SEMANA_BOGOTA.format(fecha);
  const hora = HORA_BOGOTA_AVISO.format(fecha).replace(/[\u00a0\u202f]/g, " ");
  return ["👩‍💻 *COORDINADOR*", `Me pausé porque llegué al límite de uso de Claude de la semana. Sigo el ${dia} a las ${hora}${hora.endsWith(".") ? "" : "."}`].join("\n");
}

/** Las líneas del mensaje de la pausa semanal (para que `aTresLineas` no lo corte). */
export const LINEAS_DEL_AVISO_DE_PAUSA_SEMANAL = 2;

/** El motivo de relleno de la fila (el del panel): no explica nada; en el WhatsApp se cambia por la causa real. */
export const MOTIVO_DE_RELLENO = "Lista, se toma en la próxima vuelta";

/**
 * La causa en palabras sencillas para el WhatsApp del vigilante. El panel y ver_coordinador siguen con su texto; aquí solo se
 * reescribe lo que suena a jerga. Lo que no se reconoce pasa tal cual.
 */
export function causaEnPalabrasSencillas(motivo: string): string {
  const texto = unaLinea(motivo);
  if (texto === MOTIVO_DE_RELLENO) return "ninguna sesión del Coordinador ha tomado la tarea; revisa que aizen1 esté encendido";
  if (/^coordinador apagado$/i.test(texto) || /^el coordinador está apagado/i.test(texto)) return "el Coordinador está apagado o sin conexión; revisa que aizen1 esté encendido";
  if (/^sesión sin señal/i.test(texto)) return "la sesión que tenía la tarea dejó de dar señal; el sistema la suelta sola";
  if (/^error:/i.test(texto)) return `la tarea anterior terminó con un error (${texto.replace(/^error:\s*/i, "")})`;
  if (/^límite de uso de claude/i.test(texto) || /^claude llegó a su límite de uso/i.test(texto)) return "Claude llegó a su límite de uso y espera a que se reinicie";
  if (/^sin puesto libre/i.test(texto)) return "todos los puestos del Coordinador están ocupados con otras tareas";
  return texto;
}

/** El WhatsApp del vigilante: encabezado, cuánto lleva y el motivo exacto (el de la parte 2: el de la tarjeta primera de la fila) y el panel. */
export function textoDelAvisoDelVigilante(entrada: { tomables: number; minutos: number; motivo: string }, linkDelPanel: string): string {
  const minutos = Math.floor(entrada.minutos);
  const tareas = entrada.tomables === 1 ? "1 tarea lista para tomar" : `${entrada.tomables} tareas listas para tomar`;
  return ["👩‍💻 *COORDINADOR*", `⏳ Hay ${tareas} y nada arranca hace ${minutos} min: ${causaEnPalabrasSencillas(entrada.motivo)}`, linkDelPanel].join("\n");
}

/** Las líneas del aviso del vigilante (para que `aTresLineas` no lo corte). */
export const LINEAS_DEL_AVISO_DEL_VIGILANTE = 3;
