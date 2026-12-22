import { pesos } from "@/lib/contraentrega";
import type { ContraentregaDeGestion } from "@/lib/envios-gestion";

import type { Accion, ReglaV3 } from "../domain/reglas";

/**
 * Issue #65 (Alexander, 22-dic-2026). Cuando la clienta da su ciudad, el bot responde AL INSTANTE con
 * el envío y el total que dice Gestión y recién ahí pasa a la asesora. Parte pura: sin red ni base.
 * Pruebas: npm run test:agente-v3-envio.
 */

/** Lo que el motor necesita de una ubicación de Gestión (un subconjunto de `UbicacionDeGestion`). */
export type UbicacionParaElBot = {
  nombre: string;
  departamento: string;
  exacta: boolean;
  cotizacion: { tipo: string | null; envio: number | null; total: number | null } | null;
  contraentrega: ContraentregaDeGestion | null;
};

/** Lo que devuelve la herramienta `buscarEnvio`: la búsqueda en Gestión + el producto de la charla. */
export type BusquedaDeEnvio = {
  resultados: UbicacionParaElBot[];
  /** Precio del producto según Gestión (por si la cotización no trae el total). */
  precioDelProducto: number | null;
  /** ¿El producto de la charla es el combo de camillas? */
  esCombo: boolean;
};

export type RespuestaDeEnvio =
  /** Hay precio: este texto sale y luego la asesora entra sabiendo que ya vio el total. */
  | { tipo: "total"; texto: string; resumen: string }
  /** Hay varias ciudades con ese nombre: se pregunta el departamento y no se pasa a la asesora. */
  | { tipo: "departamento"; texto: string }
  /** Sin precio cargado: todo sigue como hoy, con la nota. */
  | { tipo: "sin_precio"; nota: string };

export const NOTA_SIN_PRECIO = "ciudad sin precio de envío cargado";
export const ETAPA_CALIENTE = "Caliente";
/** Gestión tiene este tiempo; pasado, el chat pasa a la asesora como hoy. */
export const ESPERA_DE_GESTION_MS = 5_000;

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const PREFIJOS =
  /^(?:hola[,!. ]+|buenas(?: tardes| noches| dias)?[,!. ]+)?(?:(?:yo )?(?:estoy|vivo|resido|soy|me encuentro|te escribo|escribo)\s+(?:en|de|desde)|mi ciudad es|la ciudad es|desde|en|de)\s+/i;

/**
 * La ciudad que escribió la clienta: «Canalete cordoba» → «Canalete cordoba»; «Estoy en Pasto,
 * ¿cuánto vale el envío?» → «Pasto». Devuelve los candidatos a buscar, del más limpio al texto entero.
 */
export function ciudadesDelMensaje(mensaje: string): string[] {
  const texto = mensaje.replace(/\s+/g, " ").trim();
  if (!texto) return [];
  const candidatos: string[] = [];
  // Se quitan las preguntas («¿cuánto vale el envío?») y se queda con lo que afirma.
  const sinPreguntas = texto.replace(/¿[^?]*\?/g, " ").replace(/[^.,;!\n]*\?/g, " ");
  for (const parte of sinPreguntas.split(/[,;.!\n]/)) {
    const limpio = parte
      .trim()
      .replace(PREFIJOS, "")
      .replace(/[¿?¡!"']/g, "")
      .trim();
    if (limpio.length >= 2 && limpio.length <= 60 && !candidatos.includes(limpio)) candidatos.push(limpio);
  }
  const entero = texto.replace(/[¿?¡!]/g, "").trim();
  if (entero.length >= 2 && entero.length <= 80 && !candidatos.includes(entero)) candidatos.push(entero);
  return candidatos.slice(0, 2);
}

function valorValido(valor: number | null | undefined): valor is number {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0;
}

/** Contraentrega solo cuando Gestión dice que aplica y trae un valor de envío. */
function envioContraentregaValido(dato: ContraentregaDeGestion | null): number | null {
  return dato && dato.aplica === true && valorValido(dato.envio) ? dato.envio : null;
}

/** Elige la ubicación o dice qué hacer: total, preguntar el departamento, o sin precio. */
export function responderConElEnvio(busqueda: BusquedaDeEnvio): RespuestaDeEnvio {
  const exactas = busqueda.resultados.filter((lugar) => lugar.exacta);
  if (exactas.length === 0) return { tipo: "sin_precio", nota: NOTA_SIN_PRECIO };

  // Mismo nombre en distintos departamentos: se pregunta, no se adivina.
  const departamentos = [...new Set(exactas.map((lugar) => normalizar(lugar.departamento)).filter(Boolean))];
  const mismoNombre = exactas.every((lugar) => normalizar(lugar.nombre) === normalizar(exactas[0].nombre));
  if (mismoNombre && departamentos.length > 1) {
    const nombres = [...new Set(exactas.map((lugar) => lugar.departamento).filter(Boolean))].slice(0, 4);
    return { tipo: "departamento", texto: `Hay varios sitios llamados ${exactas[0].nombre} (${nombres.join(", ")}). ¿En qué departamento estás?` };
  }

  const lugar = exactas[0];
  const cotizacion = lugar.cotizacion;
  const tipo = (cotizacion?.tipo ?? "").toUpperCase();
  const total = valorValido(cotizacion?.total) ? cotizacion.total : null;
  const sitio = lugar.nombre;
  let primera: string;
  if (tipo === "GRATIS") {
    const valor = total ?? busqueda.precioDelProducto;
    if (!valorValido(valor)) return { tipo: "sin_precio", nota: NOTA_SIN_PRECIO };
    primera = `Envío gratis a ${sitio}. Total ${pesos(valor)}.`;
    return armar(primera, valor, busqueda, lugar);
  }
  if (tipo === "ADICIONAL") {
    if (!valorValido(cotizacion?.envio) || total === null) return { tipo: "sin_precio", nota: NOTA_SIN_PRECIO };
    primera = `Envío a ${sitio}: ${pesos(cotizacion.envio)}. Total ${pesos(total)}.`;
    return armar(primera, total, busqueda, lugar);
  }
  // COTIZAR, NO_LLEGA o cualquier otra cosa: no se inventa.
  return { tipo: "sin_precio", nota: NOTA_SIN_PRECIO };
}

function armar(primera: string, total: number, busqueda: BusquedaDeEnvio, lugar: UbicacionParaElBot): RespuestaDeEnvio {
  const lineas = [primera];
  if (busqueda.esCombo) {
    const contraentrega = envioContraentregaValido(lugar.contraentrega);
    lineas.push(
      contraentrega !== null
        ? `Pagas 50 % para separarlo o contraentrega (envío contraentrega ${pesos(contraentrega)}).`
        : "Lo separas pagando el 50 %.",
    );
  }
  lineas.push("¿Te lo separo?");
  return { tipo: "total", texto: lineas.join("\n"), resumen: `${lugar.nombre}, total ${pesos(total)}` };
}

/** Misma condición que el formulario del #50: la regla de intención de la ciudad que pasa a asesora. */
export function esReglaDeCiudadConAsesora(regla: ReglaV3 | null, acciones: Accion[]): regla is ReglaV3 {
  if (!regla || regla.cuando.tipo !== "intencion" || !/ciudad/i.test(regla.nombre)) return false;
  return acciones.some((accion) => accion.tipo === "avisar_asesor" || accion.tipo === "pausar_ia");
}

function conNota(acciones: Accion[], nota: string): Accion[] {
  return acciones.map((accion) =>
    accion.tipo === "avisar_asesor" && !accion.motivo.includes(nota) ? { ...accion, motivo: `${accion.motivo} (${nota})` } : accion,
  );
}

/**
 * Las acciones de la regla de la ciudad con el envío adelante. Si no hay herramienta, la regla no es
 * la de la ciudad, Gestión tarda más de 5 s o falla: las acciones quedan como hoy (y, si Gestión
 * contestó sin precio, con la nota en el aviso).
 */
export async function accionesConEnvio(
  regla: ReglaV3 | null,
  acciones: Accion[],
  mensaje: string,
  buscar: ((ciudad: string) => Promise<BusquedaDeEnvio | null>) | undefined,
  espera = ESPERA_DE_GESTION_MS,
): Promise<{ acciones: Accion[]; respondio: boolean }> {
  if (!buscar || !esReglaDeCiudadConAsesora(regla, acciones)) return { acciones, respondio: false };

  let resultado: RespuestaDeEnvio | null = null;
  let hubo = false;
  try {
    for (const ciudad of ciudadesDelMensaje(mensaje)) {
      let temporizador: ReturnType<typeof setTimeout> | undefined;
      const busqueda = await Promise.race([
        buscar(ciudad),
        new Promise<null>((resolver) => {
          temporizador = setTimeout(() => resolver(null), espera);
        }),
      ]).finally(() => clearTimeout(temporizador));
      if (!busqueda) break; // Gestión no respondió: a la asesora, como hoy.
      hubo = true;
      resultado = responderConElEnvio(busqueda);
      if (resultado.tipo !== "sin_precio") break;
    }
  } catch {
    return { acciones, respondio: false };
  }
  if (!resultado || !hubo) return { acciones, respondio: false };

  if (resultado.tipo === "sin_precio") return { acciones: conNota(acciones, resultado.nota), respondio: false };
  if (resultado.tipo === "departamento") {
    // Se pregunta el departamento: no se avisa ni se pausa, la clienta contesta y el bot sigue.
    return { acciones: [{ tipo: "mensaje", texto: resultado.texto }], respondio: true };
  }

  const motivoNuevo = `El cliente ya vio el total (${resultado.resumen}): sigue con el cierre`;
  const restantes = acciones.filter(
    (accion) =>
      accion.tipo !== "mensaje" &&
      accion.tipo !== "responder_con_ia" &&
      accion.tipo !== "flujo" &&
      accion.tipo !== "cambiar_etapa_crm" &&
      accion.tipo !== "avisar_asesor",
  );
  const trasElMensaje: Accion[] = [
    { tipo: "cambiar_etapa_crm", etapa: ETAPA_CALIENTE },
    { tipo: "avisar_asesor", motivo: motivoNuevo },
  ];
  // Orden: mensaje → Caliente → aviso → el resto (pausar IA, activar producto...).
  return { acciones: [{ tipo: "mensaje", texto: resultado.texto }, ...trasElMensaje, ...restantes], respondio: true };
}
