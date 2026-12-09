// AVISO DE LA FILA (8-dic-2026, aprobado por el dueño): reglas puras (sin base de datos y sin envíos) del WhatsApp que se le
// manda al dueño cuando el Coordinador le hace una pregunta antes de planear, del recordatorio cada 2 horas mientras no la
// responda y del aviso de una tarjeta APROBADO / PLAN_APROBADO que lleva más de 1 hora en la fila sin que se tome.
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
/** Una tarjeta en la fila avisa cuando lleva más de 1 hora sin que se tome. */
export const HORAS_PARA_AVISAR_EN_FILA = 1;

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
 * espera a otra tarjeta, sesión sin señal, error, Coordinador apagado, límite de uso de Claude, sin puesto libre y, si nada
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
  if (entrada.limiteDeUso?.alcanzado) return `Límite de uso de Claude${entrada.limiteDeUso.texto ? ` (${entrada.limiteDeUso.texto})` : ""}`;
  const { trabajando, meta } = entrada;
  if (typeof trabajando === "number" && typeof meta === "number" && trabajando >= meta) return `Sin puesto libre (${trabajando} de ${meta})`;
  return "Lista, se toma en la próxima vuelta";
}

/** Una tarjeta APROBADO que espera la respuesta del dueño a una pregunta previa. `cuando`: ISO de la pregunta. */
export type PreguntaEsperando = { id: string; numero: number | null; titulo: string; pregunta: string; categoria: string; ronda: number; cuando: string };
/** Una tarjeta APROBADO / PLAN_APROBADO en la fila con el motivo por el que no se toma. `desde`: ISO de su entrada a la fila. */
export type TarjetaEnFila = { id: string; numero: number | null; titulo: string; estado: string; desde: string; motivo: string };

/** Por tarjeta: la marca de lo último avisado ("pregunta|ronda 2" o "fila") y cuándo salió. */
export type EstadoDeRecordatorios = Record<string, { marca: string; avisadoEn: string }>;

export type PorAvisar = {
  preguntas: (PreguntaEsperando & { nueva: boolean })[];
  quietas: (TarjetaEnFila & { horas: number })[];
};

export const marcaDeLaPregunta = (pregunta: Pick<PreguntaEsperando, "ronda">) => `pregunta|ronda ${pregunta.ronda}`;
const MARCA_DE_LA_FILA = "fila";

function horasDesde(iso: string | null | undefined, ahora: Date): number {
  const antes = Date.parse(iso ?? "");
  return Number.isFinite(antes) ? (ahora.getTime() - antes) / MS_HORA : Number.POSITIVE_INFINITY;
}

/**
 * Qué se avisa ahora. Una pregunta nueva (o una ronda nueva) sale enseguida, también de noche. Una pregunta ya avisada se
 * recuerda cada 2 horas; una tarjeta de la fila avisa cuando lleva más de 1 hora y después cada 2 horas. Recordatorios y
 * quietas respetan el silencio de la noche (`enSilencio`). Una tarjeta que espera respuesta nunca sale también como quieta.
 */
export function decidirAvisosDeLaFila(entrada: {
  preguntas: readonly PreguntaEsperando[];
  quietas: readonly TarjetaEnFila[];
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
  const conPregunta = new Set(entrada.preguntas.map((pregunta) => pregunta.id));
  const quietas: PorAvisar["quietas"] = [];
  if (!enSilencio) {
    for (const tarjeta of entrada.quietas) {
      if (conPregunta.has(tarjeta.id)) continue;
      const horas = horasDesde(tarjeta.desde, ahora);
      if (!Number.isFinite(horas) || horas < HORAS_PARA_AVISAR_EN_FILA) continue;
      if (horasDesde(estado[tarjeta.id]?.avisadoEn, ahora) < HORAS_ENTRE_RECORDATORIOS) continue;
      quietas.push({ ...tarjeta, horas });
    }
  }
  return { preguntas, quietas };
}

/**
 * El estado después de avisar: anota lo que salió y olvida las tarjetas que ya no esperan (si vuelven, avisan de nuevo).
 * `completo`: se miró también la fila (sin ella, solo se olvidan las preguntas que ya no esperan).
 */
export function estadoTrasAvisar(entrada: {
  estado: EstadoDeRecordatorios;
  salieron: PorAvisar | null;
  preguntas: readonly PreguntaEsperando[];
  quietas: readonly TarjetaEnFila[] | null;
  ahora: Date;
}): EstadoDeRecordatorios {
  const nuevo: EstadoDeRecordatorios = {};
  const preguntas = new Set(entrada.preguntas.map((pregunta) => pregunta.id));
  const enFila = entrada.quietas ? new Set(entrada.quietas.map((tarjeta) => tarjeta.id)) : null;
  for (const [id, anotado] of Object.entries(entrada.estado)) {
    const sigue = preguntas.has(id) || (enFila ? enFila.has(id) : anotado.marca === MARCA_DE_LA_FILA);
    if (sigue) nuevo[id] = anotado;
  }
  const cuando = entrada.ahora.toISOString();
  for (const pregunta of entrada.salieron?.preguntas ?? []) nuevo[pregunta.id] = { marca: marcaDeLaPregunta(pregunta), avisadoEn: cuando };
  for (const tarjeta of entrada.salieron?.quietas ?? []) nuevo[tarjeta.id] = { marca: MARCA_DE_LA_FILA, avisadoEn: cuando };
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
  if (!porAvisar.preguntas.length && !porAvisar.quietas.length) return "";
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
  for (const tarjeta of porAvisar.quietas) {
    lineas.push(`⏳ *${nombreDe(tarjeta)}* lleva ${duracion(tarjeta.horas)} en la fila sin que se tome: ${tarjeta.motivo}`, linkDeLaTarjeta(tarjeta.id));
  }
  return lineas.join("\n");
}

/** Cuántas líneas tiene como mucho el aviso (para que `aTresLineas` no lo corte): 3 por pregunta, 2 por quieta y el encabezado. */
export function lineasDelAvisoDeLaFila(porAvisar: PorAvisar): number {
  return 1 + porAvisar.preguntas.length * 3 + porAvisar.quietas.length * 2;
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

/**
 * El WhatsApp de una duda que sigue (la tarjeta no se frena): 5 líneas de persona y, solo si es corto, el link al final.
 * Sin categorías ni «no se planea hasta que respondas». No hay recordatorio: sale una vez (ver avisarDudasQueSiguen).
 */
export function textoDeLaDudaQueSigue(duda: DudaPorAvisar, nombreDelDueno: string | null | undefined): string {
  const codigo = codigoDeTarjeta(duda.numero) || "esta tarjeta";
  const titulo = tituloCorto(duda.titulo) || "Tarjeta";
  const nombre = primerNombreDelDueno(nombreDelDueno);
  const sigueCon = unaLinea(duda.sigueCon ?? "").replace(/[.\s]+$/, "");
  const lineas = [
    "👩‍💻 *COORDINADOR*",
    `Hola${nombre ? ` ${nombre}` : ""}, te tengo una duda con la ${codigo} (${titulo}), ¿me ayudas a responder?`,
    unaLinea(duda.pregunta),
    sigueCon ? `Mientras tanto sigo con: ${sigueCon}.` : LINEA_SIGUE_POR_OMISION,
    `Si quieres otra cosa, respóndeme aquí o dile a Claude «responde la ${codigo}: …».`,
  ];
  const link = linkDeLaTarjeta(duda.id);
  if (link.length <= MAXIMO_LINK_DE_LA_DUDA) lineas.push(link);
  return lineas.join("\n");
}
