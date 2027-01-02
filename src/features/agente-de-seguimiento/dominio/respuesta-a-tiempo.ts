/**
 * AGENTE DE SEGUIMIENTOS: LA ÚNICA CUENTA de "¿respondió?" (issue 73, 1-ene-2027). Código puro, sin base ni Next.
 *
 * Un seguimiento cuenta como respondido si el cliente escribió en las 24 h siguientes y antes del siguiente seguimiento.
 * `SeguimientoDelAgente.respondioEn` guarda el primer mensaje del cliente después del envío, llegue cuando llegue (de ahí
 * salen el aviso a la asesora y "Perdido"); lo que se MUESTRA como número pasa siempre por aquí: la pantalla, las
 * versiones, las órdenes, flujo contra texto y la prueba A/B.
 *
 * Los porcentajes solo miran envíos que ya cumplieron sus 24 h, respondidos o no (#67).
 */

export const VENTANA_DE_RESPUESTA_MS = 24 * 60 * 60 * 1000;

export type EnvioConRespuesta = { conversationId: string; creadoEn: Date; respondioEn: Date | null; estado?: string };

export function respondioATiempo(envio: Pick<EnvioConRespuesta, "creadoEn" | "respondioEn">, siguienteEnvio: Date | null): boolean {
  if (!envio.respondioEn) return false;
  const limite = Math.min(envio.creadoEn.getTime() + VENTANA_DE_RESPUESTA_MS, siguienteEnvio ? siguienteEnvio.getTime() : Infinity);
  return envio.respondioEn.getTime() > envio.creadoEn.getTime() && envio.respondioEn.getTime() <= limite;
}

/** ¿Ya pasaron las 24 h que tiene el cliente para contestar? Antes de eso no entra en los porcentajes. */
export function yaSeMide(envio: Pick<EnvioConRespuesta, "creadoEn">, ahora: Date): boolean {
  return envio.creadoEn.getTime() + VENTANA_DE_RESPUESTA_MS <= ahora.getTime();
}

/**
 * Las mismas filas y en el mismo orden, con `respondioEn` en null si la respuesta llegó tarde o después de otro seguimiento.
 * `siguienteEn` es el siguiente seguimiento que salió al mismo chat. Las filas que no salieron (estado distinto de ENVIADO)
 * ni cuentan como respondidas ni cortan la ventana. Hay que pasarle todos los envíos del chat desde el más viejo que se mire.
 */
export function conRespuestaATiempo<T extends EnvioConRespuesta>(filas: readonly T[]): Array<T & { siguienteEn: Date | null }> {
  const salio = (fila: T) => fila.estado === undefined || fila.estado === "ENVIADO";
  const horasPorChat = new Map<string, number[]>();
  for (const fila of filas) {
    if (!salio(fila)) continue;
    const horas = horasPorChat.get(fila.conversationId);
    if (horas) horas.push(fila.creadoEn.getTime());
    else horasPorChat.set(fila.conversationId, [fila.creadoEn.getTime()]);
  }
  for (const horas of horasPorChat.values()) horas.sort((a, b) => a - b);
  return filas.map((fila) => {
    if (!salio(fila)) return { ...fila, respondioEn: null, siguienteEn: null };
    const siguiente = (horasPorChat.get(fila.conversationId) ?? []).find((hora) => hora > fila.creadoEn.getTime());
    const siguienteEn = siguiente === undefined ? null : new Date(siguiente);
    return { ...fila, respondioEn: respondioATiempo(fila, siguienteEn) ? fila.respondioEn : null, siguienteEn };
  });
}

/** Una respuesta vieja solo se anota: no avisa a la asesora, no escribe en el chat ni mueve al lead (issue 73). */
export const MINUTOS_PARA_AVISAR = 30;

export function respuestaReciente(respondioEn: Date, ahora: Date): boolean {
  return ahora.getTime() - respondioEn.getTime() <= MINUTOS_PARA_AVISAR * 60_000;
}
