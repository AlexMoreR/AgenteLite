/**
 * LOS MUNICIPIOS que el cliente nombra y que no están en la lista corta de ciudades de la cotización (issue 74, 1-ene-2027:
 * «San Gil Santander» y «Bagre - Antioquia» no se reconocían y el agente volvía a preguntar la ciudad). Código puro.
 */
import { CIUDADES } from "@/features/cotizaciones/services/datos-de-cotizacion";
import { CIUDADES_POR_DEPARTAMENTO, DEPARTAMENTOS, limpiarTexto } from "@/features/pauta/dominio/departamentos";

/** También son palabras de todos los días (o apellidos): solo cuentan con el departamento al lado. */
const TAMBIEN_ES_PALABRA = new Set([
  "la mesa", "la plata", "la union", "la primavera", "la virginia", "el banco", "el retiro", "el cerrito", "el bordo", "plato", "honda",
  "tame", "suba", "cota", "andes", "pradera", "remedios", "socorro", "purificacion", "providencia", "animas", "pacho", "libano",
  "novita", "miranda", "fonseca", "velez", "pizarro", "salamina", "silvania", "kennedy", "ricaurte", "montenegro", "pamplona",
  "malaga", "sevilla", "madrid", "ginebra", "segovia", "santa catalina", "arjona", "galapa",
]);

const YA_ESTAN = new Set(CIUDADES.map(limpiarTexto));
const DEPARTAMENTO = DEPARTAMENTOS.map((d) => limpiarTexto(d.nombre))
  .concat("valle", "guajira", "norte santander", "n de santander")
  .join("|");
const ANTES = "soy de|somos de|soy del|vivo en|vivimos en|estoy en|estamos en|queda en|es en|desde|para|hasta|ciudad de|municipio de";

type Municipio = { nombre: string; limpio: string };

/** Los más largos primero: «Carmen de Viboral» antes que una parte suya. */
const MUNICIPIOS: Municipio[] = Object.values(CIUDADES_POR_DEPARTAMENTO)
  .flat()
  .map((nombre) => ({ nombre, limpio: limpiarTexto(nombre) }))
  .filter((m) => m.limpio && !YA_ESTAN.has(m.limpio))
  .sort((a, b) => b.limpio.length - a.limpio.length);

function loNombra(renglon: string, municipio: Municipio): boolean {
  // «El Bagre» también se escribe «Bagre».
  const nombre = municipio.limpio.startsWith("el ") ? `(?:el )?${municipio.limpio.slice(3)}` : municipio.limpio;
  if (new RegExp(`(^| )${nombre} (${DEPARTAMENTO})( |$)`).test(renglon)) return true;
  if (TAMBIEN_ES_PALABRA.has(municipio.limpio)) return false;
  if (new RegExp(`^(en |a |de |para )?${nombre}$`).test(renglon)) return true;
  if (new RegExp(`(^| )(${ANTES}) (la )?${nombre}( |$)`).test(renglon)) return true;
  // De dos palabras o más y que no empieza por artículo («San Gil», «Puerto Boyacá»): no se confunde con nada.
  return / /.test(municipio.limpio) && !/^(el|la|los|las) /.test(municipio.limpio) && new RegExp(`(^| )${nombre}( |$)`).test(renglon);
}

/** El municipio que nombra el texto (fuera de la lista corta), o null. Mira renglón por renglón y el texto entero. */
export function municipioDelTexto(texto: string): string | null {
  const renglones = [...texto.split(/\n+/), texto].map(limpiarTexto).filter(Boolean);
  for (const municipio of MUNICIPIOS) {
    if (renglones.some((renglon) => loNombra(renglon, municipio))) return municipio.nombre;
  }
  return null;
}
