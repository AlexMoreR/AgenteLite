/**
 * El primer link de un texto (http o https), sin el signo de puntuación que lo cierra.
 * Lo usa la sección "Enlaces" del buscador de chats.
 */
export function primerEnlace(texto: string): string | null {
  const encontrado = texto.match(/https?:\/\/[^\s<>"']+/i)?.[0];
  if (!encontrado) return null;
  return encontrado.replace(/[),.;:!?¡¿*_]+$/, "");
}

/** El dominio de un link, sin "www.", para mostrarlo como título. */
export function dominioDelEnlace(enlace: string): string {
  try {
    return new URL(enlace).hostname.replace(/^www\./i, "");
  } catch {
    return enlace;
  }
}
