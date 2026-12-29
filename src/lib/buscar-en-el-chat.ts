/*
  BUSCAR MENSAJES DENTRO DE UN CHAT (menu de tres puntos, Alex, 29-dic-2026). Lo que no toca la base.

  Sin importar mayusculas ni tildes: se escribe "cotizacion" y se encuentra "Cotización". La base hace
  lo mismo con translate() usando las MISMAS letras (CON_TILDE y SIN_TILDE).
*/

export const LETRAS_PARA_BUSCAR_EN_EL_CHAT = 2;
export const RESULTADOS_EN_EL_CHAT = 200;

export const CON_TILDE = "áéíóúüñÁÉÍÓÚÜÑ";
export const SIN_TILDE = "aeiouunaeiouun";

/** Minusculas y sin tildes, letra por letra: el resultado mide lo mismo que el original. */
export function sinTildes(texto: string): string {
  return Array.from({ length: texto.length }, (_, i) => {
    const letra = texto[i];
    const donde = CON_TILDE.indexOf(letra);
    if (donde >= 0) return SIN_TILDE[donde];
    const minuscula = letra.toLowerCase();
    return minuscula.length === 1 ? minuscula : letra;
  }).join("");
}

/** El patron para LIKE: lo escrito, sin tildes, con % _ y \ tomados como letras. */
export function patronDeBusqueda(q: string): string {
  return `%${sinTildes(q.trim()).replace(/[\\%_]/g, "\\$&")}%`;
}

export function contieneLoBuscado(texto: string | null | undefined, q: string): boolean {
  return Boolean(texto) && sinTildes(texto ?? "").includes(sinTildes(q.trim()));
}

const LARGO_DEL_FRAGMENTO = 110;

/** El pedazo del texto alrededor de lo encontrado, con "…" si se corta. */
export function fragmentoAlrededor(texto: string, q: string): string {
  const limpio = texto.replace(/\s+/g, " ").trim();
  if (limpio.length <= LARGO_DEL_FRAGMENTO) return limpio;
  const donde = sinTildes(limpio).indexOf(sinTildes(q.trim()));
  const inicio = Math.max(0, (donde < 0 ? 0 : donde) - 35);
  const fin = Math.min(limpio.length, inicio + LARGO_DEL_FRAGMENTO);
  return `${inicio > 0 ? "…" : ""}${limpio.slice(inicio, fin)}${fin < limpio.length ? "…" : ""}`;
}

/** El texto partido en pedazos, marcando los que coinciden con lo buscado (para ponerlos en negrita). */
export function partirPorLoBuscado(texto: string, buscado: string): Array<{ texto: string; coincide: boolean }> {
  const q = sinTildes(buscado.trim());
  if (!q) return [{ texto, coincide: false }];
  const comparable = sinTildes(texto);
  const partes: Array<{ texto: string; coincide: boolean }> = [];
  let desde = 0;
  for (;;) {
    const donde = comparable.indexOf(q, desde);
    if (donde < 0) break;
    if (donde > desde) partes.push({ texto: texto.slice(desde, donde), coincide: false });
    partes.push({ texto: texto.slice(donde, donde + q.length), coincide: true });
    desde = donde + q.length;
  }
  if (desde < texto.length) partes.push({ texto: texto.slice(desde), coincide: false });
  return partes;
}
