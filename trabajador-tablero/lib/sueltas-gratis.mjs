// SUELTAS SIN INTENTO POR DEPENDENCIA (11-dic-2026). Incidente «Ajustar T-1259 a tu respuesta»: la sesión de plan pedía esperar a otra
// tarjeta, el CRM contestaba 500 al poner la flecha (bug ya arreglado en el CRM) y el Coordinador soltaba la tarjeta «sin error ni
// intento» una y otra vez: 19 planes con Opus en 14 minutos. Aunque el CRM falle por otra causa, soltar gratis no puede ser infinito:
//   - se permiten `maximo` sueltas sin intento por tarjeta (2 por defecto, config `dependencia.maximoSueltasSinIntento`);
//   - la siguiente cuenta como intento real (bucle.mjs lanza un error con la causa escrita);
//   - la cuenta sobrevive a reinicios: <carpetaTrabajo>/sueltas-gratis.json { "<idTarjeta>": { n, ultima } };
//   - una flecha puesta bien (o una tarjeta que ya terminó) borra su cuenta; las de más de 3 días se olvidan.
import fs from "node:fs";
import path from "node:path";

export const SUELTAS_POR_DEFECTO = { maximoSueltasSinIntento: 2, reintentosDeLaLlamada: 1 };
const OLVIDAR_DESPUES_MS = 3 * 24 * 3600 * 1000;

export const rutaDeSueltasGratis = (carpetaTrabajo) => path.join(carpetaTrabajo, "sueltas-gratis.json");

function leer(carpetaTrabajo) {
  try {
    const datos = JSON.parse(fs.readFileSync(rutaDeSueltasGratis(carpetaTrabajo), "utf8").replace(/^﻿/, ""));
    return datos && typeof datos === "object" && !Array.isArray(datos) ? datos : {};
  } catch {
    return {};
  }
}

function guardar(carpetaTrabajo, datos) {
  fs.mkdirSync(carpetaTrabajo, { recursive: true });
  const ruta = rutaDeSueltasGratis(carpetaTrabajo);
  fs.writeFileSync(`${ruta}.tmp`, `${JSON.stringify(datos, null, 2)}\n`);
  fs.renameSync(`${ruta}.tmp`, ruta);
}

/**
 * Cuenta una suelta sin intento más para la tarjeta. -> { n, gratis }: `n` = sueltas contadas con esta, `gratis` = true si todavía
 * entra en el máximo (false = ya no es gratis: cuenta como intento real). Nunca lanza: sin carpeta o con el disco lleno cuenta en memoria.
 */
const enMemoria = new Map();
export function contarSueltaGratis(carpetaTrabajo, tarjetaId, { maximo = SUELTAS_POR_DEFECTO.maximoSueltasSinIntento, ahora = Date.now() } = {}) {
  let datos = {};
  try {
    datos = carpetaTrabajo ? leer(carpetaTrabajo) : {};
    for (const [id, fila] of Object.entries(datos)) if (!(ahora - Date.parse(fila?.ultima) < OLVIDAR_DESPUES_MS)) delete datos[id];
    const n = (Number(datos[tarjetaId]?.n) || 0) + 1;
    datos[tarjetaId] = { n, ultima: new Date(ahora).toISOString() };
    if (carpetaTrabajo) guardar(carpetaTrabajo, datos);
    enMemoria.set(tarjetaId, n);
    return { n, gratis: n <= maximo };
  } catch {
    const n = (enMemoria.get(tarjetaId) ?? 0) + 1;
    enMemoria.set(tarjetaId, n);
    return { n, gratis: n <= maximo };
  }
}

/** Borra la cuenta de la tarjeta (la dependencia por fin se puso, o la tarjeta terminó). */
export function olvidarSueltasGratis(carpetaTrabajo, tarjetaId) {
  enMemoria.delete(tarjetaId);
  try {
    if (!carpetaTrabajo) return;
    const datos = leer(carpetaTrabajo);
    if (!(tarjetaId in datos)) return;
    delete datos[tarjetaId];
    guardar(carpetaTrabajo, datos);
  } catch {
    // queda la cuenta vieja: como mucho cuesta un intento antes de tiempo
  }
}
