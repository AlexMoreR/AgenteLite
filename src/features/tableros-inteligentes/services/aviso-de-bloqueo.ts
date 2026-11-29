// Aviso de bloqueo: reglas puras (sin base de datos y sin envíos) del WhatsApp que se le manda al dueño cuando el Coordinador
// lleva más de 1 hora quieto porque todo lo que queda en la fila espera a tarjetas en ERROR.
//
// Pedido de Alexander el 28-nov-2026: el Coordinador estuvo ~11 h con «Trabajando 0 de 5» y nadie se enteró. Igual que el aviso
// de parada, lleva un formato FIJO de 3 líneas (encabezado, «T-número: …» y el link), por eso no pasa por `aTresLineas`.
import { codigoDeTarjeta } from "./reglas";
import { tituloCorto } from "./resumen-corto";
import { linkDeLaTarjeta } from "./tableros";

const ENCABEZADO = "👩‍💻 *COORDINADOR*";
const PREGUNTA_FIJA = "¿La reintento, la parto o la cierro?";

/** Minutos que tiene que durar el bloqueo antes de avisar. */
export const MINUTOS_DE_BLOQUEO_PARA_AVISAR = 60;
/** Estados que ya no esperan nada: no cuentan como «esperando» ni se sigue la cadena a través de ellas. */
const ESTADOS_TERMINADOS = ["HECHO", "FALLIDO"];

export type TarjetaEnError = { id: string; numero?: number | null; titulo?: string | null };
/** Una flecha de dependencia: el DESTINO espera al ORIGEN. */
export type FlechaDeDependencia = { origenId: string; destinoId: string; estadoDestino?: string | null };
export type QuienTraba = { id: string; numero: number | null; titulo: string; esperan: number };

/**
 * ¿Qué tarjeta en ERROR deja más tarjetas esperando? Sigue las flechas hacia abajo (A en ERROR → B → C: A traba 2), así encuentra
 * la primera de la cadena. Si dos empatan, gana la de número T más bajo (sin número va al final). Un círculo no la cuelga: cada
 * tarjeta se cuenta una sola vez. Devuelve null si ninguna en ERROR tiene a nadie esperando.
 */
export function quienTraba(errores: readonly TarjetaEnError[], flechas: readonly FlechaDeDependencia[]): QuienTraba | null {
  const hijos = new Map<string, FlechaDeDependencia[]>();
  for (const flecha of flechas) {
    const lista = hijos.get(flecha.origenId);
    if (lista) lista.push(flecha);
    else hijos.set(flecha.origenId, [flecha]);
  }
  let mejor: QuienTraba | null = null;
  for (const error of errores) {
    const vistas = new Set<string>([error.id]);
    const pendientes = [error.id];
    let esperan = 0;
    while (pendientes.length) {
      const actual = pendientes.pop() as string;
      for (const flecha of hijos.get(actual) ?? []) {
        if (vistas.has(flecha.destinoId)) continue;
        vistas.add(flecha.destinoId);
        if (flecha.estadoDestino && ESTADOS_TERMINADOS.includes(flecha.estadoDestino)) continue;
        esperan += 1;
        pendientes.push(flecha.destinoId);
      }
    }
    if (esperan === 0) continue;
    const numero = typeof error.numero === "number" && Number.isFinite(error.numero) ? error.numero : null;
    const gana = !mejor || esperan > mejor.esperan || (esperan === mejor.esperan && (numero ?? Infinity) < (mejor.numero ?? Infinity));
    if (gana) mejor = { id: error.id, numero, titulo: error.titulo ?? "", esperan };
  }
  return mejor;
}

/** Las cuatro condiciones de «quieto por error» (el Coordinador en línea, nada en marcha, nada que tomar y alguien esperando a un ERROR). */
export function estaQuietoPorError(entrada: { enLinea: boolean; enMarcha: number; paraTomar: number; traba: QuienTraba | null }): boolean {
  return entrada.enLinea && entrada.enMarcha === 0 && entrada.paraTomar === 0 && entrada.traba !== null;
}

/** Lo que se guarda entre vueltas (campo `bloqueo` del estado de avisos). `avisadoDe` es el id de la tarjeta que ya se avisó. */
export type EstadoDeBloqueo = { desde: string | null; avisadoDe: string | null };
export const ESTADO_DE_BLOQUEO_VACIO: EstadoDeBloqueo = { desde: null, avisadoDe: null };

/** Lo guardado, si tiene la forma de siempre; si no, vacío. */
export function estadoDeBloqueoDeValor(valor: unknown): EstadoDeBloqueo {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return { ...ESTADO_DE_BLOQUEO_VACIO };
  const { desde, avisadoDe } = valor as Record<string, unknown>;
  return {
    desde: typeof desde === "string" && Number.isFinite(Date.parse(desde)) ? desde : null,
    avisadoDe: typeof avisadoDe === "string" && avisadoDe ? avisadoDe : null,
  };
}

/**
 * Avanza el estado un paso. Quieto: anota desde cuándo; pasada 1 hora y sin haber avisado de esa misma tarjeta, `avisar` es
 * true. La marca `avisadoDe` NO la pone esta regla: solo se guarda si el mensaje salió. Si deja de estar quieto, se reinicia.
 */
export function avanzarBloqueo(
  anterior: EstadoDeBloqueo,
  entrada: { quieto: boolean; trabaId: string | null; ahora: Date },
): { estado: EstadoDeBloqueo; avisar: boolean } {
  if (!entrada.quieto || !entrada.trabaId) return { estado: { ...ESTADO_DE_BLOQUEO_VACIO }, avisar: false };
  const desde = anterior.desde && Number.isFinite(Date.parse(anterior.desde)) ? anterior.desde : entrada.ahora.toISOString();
  const minutos = (entrada.ahora.getTime() - Date.parse(desde)) / 60_000;
  const avisar = minutos >= MINUTOS_DE_BLOQUEO_PARA_AVISAR && anterior.avisadoDe !== entrada.trabaId;
  return { estado: { desde, avisadoDe: anterior.avisadoDe }, avisar };
}

/** El texto del WhatsApp: exactamente 3 líneas unidas con \n. */
export function textoDelAvisoDeBloqueo(traba: QuienTraba): string {
  const codigo = codigoDeTarjeta(traba.numero);
  const nombre = codigo || tituloCorto(traba.titulo) || "Tarjeta";
  const tarjetas = `${traba.esperan} tarjeta${traba.esperan === 1 ? "" : "s"}`;
  return [ENCABEZADO, `*${nombre}:* Estoy quieto: ${nombre} en ERROR traba ${tarjetas}. ${PREGUNTA_FIJA}`, linkDeLaTarjeta(traba.id)].join("\n");
}
