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

/** Cuántas filas salen por envío al CRM (el CRM acepta hasta 200). */
export const FILAS_POR_LOTE = 200;

/**
 * Lo que hay en consumo-pendiente.jsonl: { filas, dañadas }. Una línea que no es JSON, o sin idCorrida, es "dañada":
 * no se manda (trabaría el envío para siempre) y quitarMandadas la saca del archivo. Nunca lanza.
 */
export function leerPendientes(carpetaTrabajo) {
  const filas = [];
  let dañadas = 0;
  let crudo = "";
  try {
    crudo = fs.readFileSync(path.join(carpetaTrabajo, ARCHIVO_DE_CONSUMO), "utf8");
  } catch {
    return { filas, dañadas };
  }
  for (const linea of crudo.split(/\r?\n/)) {
    if (!linea.trim()) continue;
    try {
      const fila = JSON.parse(linea);
      if (fila && typeof fila === "object" && !Array.isArray(fila) && typeof fila.idCorrida === "string" && fila.idCorrida) filas.push(fila);
      else dañadas += 1;
    } catch {
      dañadas += 1;
    }
  }
  return { filas, dañadas };
}

/**
 * Saca del archivo las filas con esos idCorrida (y las líneas dañadas). Vuelve a LEER el archivo en este momento, y la
 * lectura y la escritura son síncronas y van juntas: las filas que llegaron mientras se mandaba el lote se conservan.
 * Escribe a un archivo temporal y lo renombra. -> cuántas líneas dañadas descartó.
 */
export function quitarMandadas(carpetaTrabajo, ids) {
  const mandadas = new Set(ids);
  const archivo = path.join(carpetaTrabajo, ARCHIVO_DE_CONSUMO);
  let crudo = "";
  try {
    crudo = fs.readFileSync(archivo, "utf8");
  } catch {
    return 0;
  }
  const quedan = [];
  let dañadas = 0;
  for (const linea of crudo.split(/\r?\n/)) {
    if (!linea.trim()) continue;
    try {
      const fila = JSON.parse(linea);
      if (!fila || typeof fila !== "object" || Array.isArray(fila) || typeof fila.idCorrida !== "string" || !fila.idCorrida) {
        dañadas += 1;
      } else if (!mandadas.has(fila.idCorrida)) {
        quedan.push(linea);
      }
    } catch {
      dañadas += 1;
    }
  }
  const temporal = `${archivo}.tmp`;
  fs.writeFileSync(temporal, quedan.length ? `${quedan.join("\n")}\n` : "");
  fs.renameSync(temporal, archivo);
  return dañadas;
}

/**
 * Manda al CRM lo pendiente, en lotes de hasta 200, y solo si el CRM respondió OK quita del archivo las filas de ese lote.
 * `enviar(filas)` es crm.enviarConsumo. Si falla, las filas quedan para el próximo ciclo. NUNCA lanza.
 * -> { enviadas, falló }
 */
export async function enviarPendientes(carpetaTrabajo, enviar, registro = null) {
  const avisar = (texto) => {
    try {
      (registro?.aviso ?? registro?.info)?.call(registro, texto);
    } catch {
      // El log no responde: no pasa nada.
    }
  };
  let enviadas = 0;
  try {
    const { filas, dañadas } = leerPendientes(carpetaTrabajo);
    if (dañadas) avisar(`consumo: ${dañadas} línea(s) dañada(s) en ${ARCHIVO_DE_CONSUMO}, se descartan`);
    if (!filas.length) {
      if (dañadas) quitarMandadas(carpetaTrabajo, []);
      return { enviadas, falló: false };
    }
    for (let i = 0; i < filas.length; i += FILAS_POR_LOTE) {
      const lote = filas.slice(i, i + FILAS_POR_LOTE);
      try {
        await enviar(lote);
      } catch (error) {
        avisar(`consumo: no se pudo mandar al CRM (${error?.status ?? "sin respuesta"}): ${String(error?.message ?? error).split("\n")[0]}; ${filas.length - i} fila(s) quedan para el próximo ciclo`);
        return { enviadas, falló: true };
      }
      quitarMandadas(carpetaTrabajo, lote.map((fila) => fila.idCorrida));
      enviadas += lote.length;
    }
    return { enviadas, falló: false };
  } catch (error) {
    avisar(`consumo: falló el envío (${String(error?.message ?? error).split("\n")[0]})`);
    return { enviadas, falló: true };
  }
}
