/*
  DATOS DE COTIZACIÓN ANTES DE LA ASESORA (issue #50, Alexander 16-dic-2026). Parte pura, sin base.

  Con el interruptor prendido, el chat no pasa a la asesora apenas la clienta escribe: el bot le pide
  los datos de la cotización («sin ningún compromiso») y recién cuando la clienta los manda, o pasan
  los minutos configurados sin que conteste, se asigna. Que el agente pida asesora (la clienta pide
  una persona o el bot no sabe) NO pasa por aquí: se asigna de una.

  Apagado (por defecto) no cambia nada: la decisión de reparto-cuando-lo-necesita.ts ni mira esto.
  Pruebas: npm run test:datos-de-cotizacion.
*/

export const CAMPOS_DEL_FORMULARIO = [
  "Nombre y apellido",
  "NIT o C.C.",
  "Correo",
  "Teléfono",
  "Dirección",
  "Ciudad y barrio",
  "Departamento",
  "Color",
] as const;

/** Lo que el bot le manda a la clienta cuando dice su ciudad (el que ya usan las asesoras). */
export const TEXTO_DEL_FORMULARIO = `Perfecto, te hago la cotización sin ningún compromiso. Mándame estos datos:\n${CAMPOS_DEL_FORMULARIO.join("\n")}`;

export const MINUTOS_PARA_DATOS_POR_DEFECTO = 15;
export const MINUTOS_PARA_DATOS_MAXIMO = 240;
/** Sin formulario pedido: tras tanto sin contestarle a la clienta, la red (rescate) la pasa a una asesora. */
export const ESPERA_SIN_FORMULARIO_MINUTOS = 30;

export type ConfigDeDatosAntes = { activo: boolean; minutos: number };

export const CONFIG_DE_DATOS_POR_DEFECTO: Readonly<ConfigDeDatosAntes> = Object.freeze({
  activo: false,
  minutos: MINUTOS_PARA_DATOS_POR_DEFECTO,
});

export const claveConfigDeDatosAntes = (workspaceId: string) => `reparto:datos:${workspaceId}`;

/** Minutos válidos (1 a 240, enteros); otra cosa = el valor por defecto. */
export function minutosValidos(valor: unknown): number {
  const numero = typeof valor === "string" && valor.trim() !== "" ? Number(valor) : valor;
  return typeof numero === "number" && Number.isInteger(numero) && numero >= 1 && numero <= MINUTOS_PARA_DATOS_MAXIMO
    ? numero
    : MINUTOS_PARA_DATOS_POR_DEFECTO;
}

export function completarConfigDeDatosAntes(valor: unknown): ConfigDeDatosAntes {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return { ...CONFIG_DE_DATOS_POR_DEFECTO };
  const crudo = valor as Record<string, unknown>;
  return { activo: crudo.activo === true || crudo.activo === "true", minutos: minutosValidos(crudo.minutos) };
}

export function leerConfigDeDatosAntesDeTexto(texto: string | null | undefined): ConfigDeDatosAntes {
  try {
    return completarConfigDeDatosAntes(texto ? JSON.parse(texto) : null);
  } catch {
    return { ...CONFIG_DE_DATOS_POR_DEFECTO };
  }
}

export type MensajeDeDatos = {
  direction: string;
  type?: string | null;
  content?: string | null;
  createdAt?: Date | string | number | null;
  borrado?: boolean;
};

const sinTildes = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** ¿Este texto saliente es el formulario de cotización? (nombre + documento + correo, aunque lo edite una asesora). */
export function esFormularioDeCotizacion(texto: string | null | undefined): boolean {
  const limpio = sinTildes(texto ?? "").replace(/\*/g, "");
  if (!limpio) return false;
  const campos = [/nombre y apellido/, /\b(nit|c\.?\s?c\.?|cedula)\b/, /correo/, /telefono/, /direccion/, /departamento/, /color/];
  return campos.filter((campo) => campo.test(limpio)).length >= 4;
}

/** ¿Lo que escribió la clienta trae los datos? Un correo, tres renglones o tres campos nombrados. */
export function mandoLosDatos(texto: string | null | undefined): boolean {
  const crudo = (texto ?? "").trim();
  if (!crudo) return false;
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(crudo)) return true;
  if (crudo.split(/\r?\n/).filter((linea) => linea.trim()).length >= 3) return true;
  const limpio = sinTildes(crudo);
  return [/nombre/, /\b(nit|c\.?\s?c\.?|cedula)\b/, /telefono|celular/, /direccion/, /departamento/, /barrio/, /color/].filter((campo) =>
    campo.test(limpio),
  ).length >= 3;
}

const horaDe = (mensaje: { createdAt?: Date | string | number | null }) =>
  mensaje.createdAt == null ? Number.NaN : new Date(mensaje.createdAt).getTime();

export type EstadoDeLosDatos =
  | { estado: "sin_formulario" }
  | { estado: "esperando"; faltanMinutos: number }
  | { estado: "mando_los_datos" }
  | { estado: "se_acabo_el_tiempo" };

/**
 * Dónde va el formulario en este chat. Mira el último formulario que salió (de salida, no nota del
 * sistema) y qué escribió la clienta después. Sin fecha en los mensajes no se puede medir el tiempo:
 * se asume que sigue esperando solo si no hay `ahora`; con `ahora` y sin fecha, se da por vencido
 * (prefiere que la clienta no se quede sin asesora).
 */
export function estadoDeLosDatos(input: {
  mensajes: ReadonlyArray<MensajeDeDatos>;
  minutos: number;
  ahora: Date;
}): EstadoDeLosDatos {
  const validos = input.mensajes
    .filter((m) => !m.borrado && (m.type ?? "TEXT").toUpperCase() !== "SYSTEM")
    .map((m, indice) => ({ m, indice, hora: horaDe(m) }))
    .sort((a, b) =>
      !Number.isNaN(a.hora) && !Number.isNaN(b.hora) && a.hora !== b.hora ? a.hora - b.hora : a.indice - b.indice,
    );

  let posicion = -1;
  validos.forEach(({ m }, i) => {
    if (m.direction === "OUTBOUND" && esFormularioDeCotizacion(m.content)) posicion = i;
  });
  if (posicion === -1) return { estado: "sin_formulario" };

  const despues = validos.slice(posicion + 1).filter(({ m }) => m.direction === "INBOUND");
  if (despues.some(({ m }) => mandoLosDatos(m.content))) return { estado: "mando_los_datos" };

  const hora = validos[posicion].hora;
  if (Number.isNaN(hora)) return { estado: "se_acabo_el_tiempo" };
  const pasaron = (input.ahora.getTime() - hora) / 60_000;
  return pasaron >= input.minutos
    ? { estado: "se_acabo_el_tiempo" }
    : { estado: "esperando", faltanMinutos: Math.ceil(input.minutos - pasaron) };
}

/** ¿Con el interruptor prendido ya toca asignar por lo que escribió la clienta? */
export function yaTocaAsignarPorLosDatos(input: {
  mensajes: ReadonlyArray<MensajeDeDatos>;
  minutos: number;
  ahora: Date;
}): { toca: boolean; estado: EstadoDeLosDatos["estado"] } {
  const { estado } = estadoDeLosDatos(input);
  if (estado === "sin_formulario") {
    /*
      El bot todavía no pidió los datos (la clienta no dijo su ciudad). Se espera, pero no para siempre:
      si la clienta lleva ESPERA_SIN_FORMULARIO_MINUTOS sin que nadie le conteste, que la tome una asesora.
    */
    const ultima = input.mensajes
      .filter((m) => !m.borrado && m.direction === "INBOUND" && (m.type ?? "TEXT").toUpperCase() !== "SYSTEM")
      .map(horaDe)
      .filter((hora) => !Number.isNaN(hora))
      .sort((a, b) => b - a)[0];
    const vencio = ultima != null && (input.ahora.getTime() - ultima) / 60_000 >= ESPERA_SIN_FORMULARIO_MINUTOS;
    return { toca: vencio, estado };
  }
  return { toca: estado === "mando_los_datos" || estado === "se_acabo_el_tiempo", estado };
}
