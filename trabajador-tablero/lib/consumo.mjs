// Consumo de Claude por corrida (T-587, paso 2, parte 1).
// `claude -p --output-format json` devuelve, además del texto, los tokens, el costo y el modelo. Aquí viven las reglas
// PURAS para leer esa salida y armar la fila; lo único con efecto es anotarCorrida (una línea en un archivo local).
// Nada de esto cambia lo que ve el resto del Coordinador: leerSalidaClaude siempre entrega el `texto`.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Los pasos en que el Coordinador corre Claude. */
export const PASOS_DE_CONSUMO = ["plan", "construir", "revisar", "reparar", "revision-previa", "medir", "manual", "diagnosticar", "choque", "partir"];

/** El archivo (dentro de la carpeta de trabajo) donde se anota cada corrida hasta que se mande al CRM. */
export const ARCHIVO_DE_CONSUMO = "consumo-pendiente.jsonl";

/** El último objeto JSON de la salida (la salida puede traer líneas de aviso antes), o null. */
function ultimoJson(texto) {
  const entero = String(texto ?? "").trim();
  const lineas = entero.split(/\r?\n/).reverse();
  for (const candidato of [entero, ...lineas]) {
    if (!candidato.startsWith("{")) continue;
    try {
      const datos = JSON.parse(candidato);
      if (datos && typeof datos === "object" && !Array.isArray(datos)) return datos;
    } catch {
      // No es JSON: la siguiente.
    }
  }
  return null;
}

const numero = (valor) => (Number.isFinite(Number(valor)) && valor !== null && valor !== "" && valor !== undefined ? Number(valor) : 0);

/**
 * leerSalidaClaude(stdout, { modelo }) -> { texto, medido, ... }. Nunca lanza.
 * Con JSON válido y `result` de texto: { texto, medido: true, modelo, tokensEntrada, tokensSalida, cacheLeida, cacheCreada,
 * costoUsd, segundos, esError }. Si no, { texto: stdout tal cual, medido: false }.
 */
export function leerSalidaClaude(stdout, { modelo = null } = {}) {
  const crudo = typeof stdout === "string" ? stdout : String(stdout ?? "");
  try {
    const datos = ultimoJson(crudo);
    if (!datos || typeof datos.result !== "string") return { texto: crudo, medido: false };
    const uso = datos.usage && typeof datos.usage === "object" ? datos.usage : {};
    const delModelo = datos.modelUsage && typeof datos.modelUsage === "object" ? Object.keys(datos.modelUsage)[0] : null;
    return {
      texto: datos.result,
      medido: true,
      modelo: delModelo || modelo || null,
      tokensEntrada: numero(uso.input_tokens),
      tokensSalida: numero(uso.output_tokens),
      cacheLeida: numero(uso.cache_read_input_tokens),
      cacheCreada: numero(uso.cache_creation_input_tokens),
      costoUsd: numero(datos.total_cost_usd),
      segundos: numero(datos.duration_ms) / 1000,
      esError: datos.is_error === true,
    };
  } catch {
    return { texto: crudo, medido: false };
  }
}

/** El modelo que se pidió con --model en los argumentos (o null). */
export function modeloDeLosArgumentos(argumentos) {
  const i = Array.isArray(argumentos) ? argumentos.indexOf("--model") : -1;
  return i >= 0 && typeof argumentos[i + 1] === "string" ? argumentos[i + 1] : null;
}

/** La fila de una corrida: un idCorrida único + lo que se midió. Lanza si el paso no es uno de los válidos. */
export function registroDeCorrida({ tarjetaId, paso, intento = 1, ok, ...medida }) {
  if (!PASOS_DE_CONSUMO.includes(paso)) throw new Error(`paso de consumo inválido: ${paso}`);
  return {
    idCorrida: crypto.randomUUID(),
    tarjetaId: tarjetaId == null ? null : String(tarjetaId),
    paso,
    intento: Number.isFinite(Number(intento)) ? Number(intento) : 1,
    ok: Boolean(ok),
    fecha: new Date().toISOString(),
    ...medida,
  };
}

/** Agrega la fila como una línea de <carpetaTrabajo>/consumo-pendiente.jsonl. Si falla, solo lo registra: nunca rompe la corrida. */
export function anotarCorrida(carpetaTrabajo, fila, registro = null) {
  try {
    fs.mkdirSync(carpetaTrabajo, { recursive: true });
    fs.appendFileSync(path.join(carpetaTrabajo, ARCHIVO_DE_CONSUMO), `${JSON.stringify(fila)}\n`);
    return true;
  } catch (error) {
    try {
      (registro?.aviso ?? registro?.info)?.call(registro, `consumo: no se pudo anotar la corrida (${String(error?.message ?? error).split("\n")[0]})`);
    } catch {
      // El log tampoco responde: no pasa nada.
    }
    return false;
  }
}

/**
 * Lee las filas pendientes de <carpeta>/consumo-pendiente.jsonl. -> { filas, dañadas } (dañadas = líneas que no son un objeto JSON
 * con idCorrida: se descartan al quitar las mandadas). Nunca lanza: sin archivo, { filas: [], dañadas: 0 }.
 */
export function leerPendientes(carpeta) {
  const resultado = { filas: [], dañadas: 0 };
  let contenido;
  try {
    contenido = fs.readFileSync(path.join(carpeta, ARCHIVO_DE_CONSUMO), "utf8");
  } catch {
    return resultado;
  }
  for (const linea of contenido.split(/\r?\n/)) {
    if (!linea.trim()) continue;
    try {
      const fila = JSON.parse(linea);
      if (fila && typeof fila === "object" && !Array.isArray(fila) && typeof fila.idCorrida === "string") resultado.filas.push(fila);
      else resultado.dañadas += 1;
    } catch {
      resultado.dañadas += 1;
    }
  }
  return resultado;
}

/**
 * Quita del archivo las filas cuyo idCorrida se mandó (y las líneas dañadas). Vuelve a leer el archivo en ese momento y lo reescribe
 * sin espera en medio (todo síncrono), así las filas que el Coordinador agregó mientras se mandaba el lote no se pierden.
 * -> { quitadas, dañadas }. Nunca lanza.
 */
export function quitarMandadas(carpeta, ids, registro = null) {
  try {
    const mandados = new Set(ids);
    const { filas, dañadas } = leerPendientes(carpeta);
    const quedan = filas.filter((fila) => !mandados.has(fila.idCorrida));
    if (quedan.length === filas.length && !dañadas) return { quitadas: 0, dañadas: 0 };
    const archivo = path.join(carpeta, ARCHIVO_DE_CONSUMO);
    const temporal = `${archivo}.tmp`;
    fs.writeFileSync(temporal, quedan.map((fila) => `${JSON.stringify(fila)}\n`).join(""));
    fs.renameSync(temporal, archivo);
    if (dañadas) registro?.aviso?.(`consumo: se descartaron ${dañadas} línea(s) dañadas de ${ARCHIVO_DE_CONSUMO}`);
    return { quitadas: filas.length - quedan.length, dañadas };
  } catch (error) {
    registro?.aviso?.(`consumo: no se pudo reescribir el archivo (${String(error?.message ?? error).split("\n")[0]})`);
    return { quitadas: 0, dañadas: 0 };
  }
}
