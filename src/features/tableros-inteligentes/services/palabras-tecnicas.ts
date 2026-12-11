/*
  Palabras técnicas que el Coordinador NO debe usar al hablarle a Alexander por WhatsApp (dudas en dos pasos).
  Es una copia aparte de la lista del Coordinador (trabajador-tablero/lib/decisiones-del-dueno.mjs): el CRM no puede leer ese archivo.
  Se acepta tener dos listas parecidas.
*/
export const PALABRAS_TECNICAS: readonly string[] = [
  "mcp",
  "ruta",
  "endpoint",
  "campo",
  "deploy",
  "main",
  "api",
  "codigo",
  "json",
  "prisma",
  "servidor",
  "version",
  "build",
  "rama",
  "commit",
  "webhook",
  "base de datos",
  "migracion",
  "firma",
  "formato interno",
];

const sinTildes = (texto: string) => texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Palabras enteras (con su plural «s» o «es»): «ruta» encuentra «rutas», pero «rutina» no.
const BUSCADOR = new RegExp(
  `(?<![a-z0-9])(${PALABRAS_TECNICAS.map((p) => escapar(p).replace(/ /g, "\\s+")).join("|")})(?:es|s)?(?![a-z0-9])`,
  "g",
);

/** Las palabras técnicas que aparecen en el texto (sin repetir, en minúscula y sin tildes). Busca palabras enteras. */
export function palabrasTecnicasEn(texto: string): string[] {
  const halladas = new Set<string>();
  for (const m of sinTildes(texto).matchAll(BUSCADOR)) halladas.add(m[1].replace(/\s+/g, " "));
  return [...halladas];
}
