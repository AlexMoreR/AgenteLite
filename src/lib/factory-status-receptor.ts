import { createHmac, timingSafeEqual } from "node:crypto";

import { fotoFabricaSchema, type FotoFabrica } from "@/lib/factory-status";

/*
  Receptor del estado de la fábrica: firma y reglas de seguridad, sin base ni `next` para poder probarlo solo.
  Firma: HMAC-SHA256 en hex minúscula de `timestamp + "." + cuerpo crudo`, con clave FACTORY_STATUS_SECRET.
  Solo servidor (usa node:crypto).
*/

export const MAX_BYTES_CUERPO = 64 * 1024;
export const MAX_DESFASE_SEGUNDOS = 300;

export function firmarFoto(secreto: string, timestamp: string, cuerpo: string): string {
  return createHmac("sha256", secreto).update(`${timestamp}.${cuerpo}`).digest("hex");
}

function firmaCoincide(esperada: string, recibida: string): boolean {
  // Antes de timingSafeEqual (que lanza con largos distintos) se exige hex de 64 caracteres.
  if (!/^[0-9a-f]{64}$/.test(recibida)) return false;
  return timingSafeEqual(Buffer.from(esperada, "hex"), Buffer.from(recibida, "hex"));
}

export type EntradaRecepcion = {
  secreto: string | undefined;
  cuerpo: string;
  timestamp: string | null;
  firma: string | null;
  /** Segundos Unix de "ahora". */
  ahora: number;
};

export type ResultadoRecepcion =
  | { ok: true; foto: FotoFabrica }
  | { ok: false; status: 401 | 404 | 413 };

/**
 * Decide si un envío es válido. Los fallos no dicen el motivo (el status es lo único que sale):
 * 404 sin secreto en el servidor (función apagada), 413 por tamaño, 401 por firma, hora o forma.
 */
export function validarRecepcion(entrada: EntradaRecepcion): ResultadoRecepcion {
  if (!entrada.secreto) return { ok: false, status: 404 };
  if (Buffer.byteLength(entrada.cuerpo, "utf8") > MAX_BYTES_CUERPO) return { ok: false, status: 413 };

  const { timestamp, firma } = entrada;
  if (!timestamp || !firma || !/^\d{1,12}$/.test(timestamp)) return { ok: false, status: 401 };
  if (Math.abs(entrada.ahora - Number(timestamp)) > MAX_DESFASE_SEGUNDOS) return { ok: false, status: 401 };
  if (!firmaCoincide(firmarFoto(entrada.secreto, timestamp, entrada.cuerpo), firma)) {
    return { ok: false, status: 401 };
  }

  let json: unknown;
  try {
    json = JSON.parse(entrada.cuerpo);
  } catch {
    return { ok: false, status: 401 };
  }
  const resultado = fotoFabricaSchema.safeParse(json);
  if (!resultado.success) return { ok: false, status: 401 };
  return { ok: true, foto: resultado.data };
}

/**
 * Receptor completo con el guardado inyectado. `guardar` escribe solo si el `seq` es mayor al guardado y
 * devuelve `false` cuando no escribió (repetido o menor → 409).
 */
export async function recibirFoto(
  entrada: EntradaRecepcion,
  guardar: (foto: FotoFabrica) => Promise<boolean>,
): Promise<204 | 401 | 404 | 409 | 413> {
  const resultado = validarRecepcion(entrada);
  if (!resultado.ok) return resultado.status;
  return (await guardar(resultado.foto)) ? 204 : 409;
}
