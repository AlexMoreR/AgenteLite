// TARJETAS SIN SEÑAL (18-nov-2026, decisión del dueño; 10-dic-2026: a los 10 min y sin contar intentos).
// El 18-nov había 17 tarjetas tomadas por el Coordinador (PLANEANDO, EN_CURSO, SUBIENDO), algunas desde el 9-nov, sin que
// ninguna sesión las trabajara: aizen1 estuvo apagado por un corte de luz, el Coordinador reiniciado no las soltó (/arranque
// soltó 0) y las SUBIENDO no vencen solas. Hubo que soltarlas a mano.
//
// El CRM guarda el candado `trabajoVenceEn` y desde la parte 1 de «que la fila nunca se quede parada» también suelta solo, cada
// minuto, lo que lleva 10 min sin latido (fila `sesion_muerta`, «no cuenta»). Esta guardia es el respaldo del lado del Coordinador
// (el CRM puede estar caído, o la tarjeta quedar en SUBIENDO): el Coordinador lleva su propio archivo,
// <carpetaTrabajo>/sin-latido.json, con cada tarjeta que toma y la hora de su última señal (el último latido que el CRM aceptó).
// Revisarla NO usa Claude: solo compara horas (y, si hace falta, mira la rama en GitHub).
//
//   1. CADA 15 MIN (config.sinLatido.revisarCadaMinutos) se mira cada tarjeta tomada. Una que lleva MÁS DE 10 MIN
//      (config.sinLatido.minutosSinSenal) sin señal y que ninguna sesión viva de este Coordinador trabaja se suelta sola
//      (/soltar con la categoría `sesion_muerta`) y vuelve a la fila para lanzarse en una sesión NUEVA desde main.
//   2. Una sesión muerta NO cuenta como intento ni como espera seguida y NUNCA lleva a ERROR por esta causa: no hay segundo
//      intento ni WhatsApp de este lado (si se repite muchas veces seguidas, el CRM avisa al dueño: parte 2).
//   3. Si la sesión se quedó con una PREGUNTA (el commit vacío "pregunta: …" que deja la sesión de la nube, nube.mjs:
//      preguntaDelCommit), la tarjeta pasa a ERROR con la pregunta escrita para que el dueño la conteste.
//   4. Una tarjeta en las manos de una sesión viva (aizen1 o nube) nunca se toca: el reloj corre desde su ÚLTIMA señal, no desde
//      que se tomó. La nube también manda latido: lo manda este mismo Coordinador cada minuto mientras espera a la sesión (procesar).
//      Si el CRM rechaza el latido (409: la tarjeta ya se soltó o la tiene otra sesión), procesar corta esa sesión (bucle.mjs).
//   5. El CRM da 502 a ratos y eso no es sesión muerta: si no se puede LEER el CRM (/candidatas), esa revisión no suelta nada y los
//      10 min vuelven a contar desde la última falla del CRM.
//   6. Al ARRANCAR el Coordinador (después de un apagón o una actualización) no queda ninguna sesión viva: lo que quedó tomado se
//      retoma enseguida, sin esperar y sin contar como intento (el culpable fue el apagón, no la sesión):
//      /arranque suelta lo que tiene candado y retomarAlArrancar suelta el resto (SUBIENDO, que no vence sola).
// Cuando una etapa termina, la tarjeta sale del archivo.
// Todo lo del sistema (reloj, crm, archivo, GitHub) entra por parámetros para probarlo sin red.
import fs from "node:fs";
import path from "node:path";

/** Cada cuántos minutos se revisan las tarjetas tomadas (por defecto; config.sinLatido.revisarCadaMinutos). */
export const MINUTOS_ENTRE_REVISIONES = 15;

/** Sin señal por más de esto, la sesión se da por muerta y la tarjeta se suelta (por defecto; config.sinLatido.minutosSinSenal). */
export const MINUTOS_SIN_SENAL = 10;

/** Si no se puede mirar la rama de una pregunta posible, la tarjeta espera hasta este múltiplo de los minutos sin señal y después se suelta igual. */
const VECES_QUE_ESPERA_LA_PREGUNTA = 4;

/** La marca que deja el /soltar en la causa del intento (así se reconoce en el historial del CRM). */
export const MARCA_SIN_LATIDO = "sin señal de la sesión";

/** Lo que se suelta y no se vuelve a tomar se olvida a los 14 días (el archivo no crece para siempre). */
const DIAS_PARA_OLVIDAR = 14;

const MINUTO = 60_000;
const HORA = 3_600_000;

export const rutaDeSinLatido = (carpetaTrabajo) => path.join(carpetaTrabajo, "sin-latido.json");

/** El archivo, o null si no existe o no se puede leer. */
export function leerSinLatido(carpetaTrabajo) {
  try {
    const datos = JSON.parse(fs.readFileSync(rutaDeSinLatido(carpetaTrabajo), "utf8").replace(/^﻿/, ""));
    return datos && typeof datos === "object" && datos.tarjetas && typeof datos.tarjetas === "object" ? datos : null;
  } catch {
    return null;
  }
}

function guardarSinLatido(carpetaTrabajo, datos) {
  fs.mkdirSync(carpetaTrabajo, { recursive: true });
  const ruta = rutaDeSinLatido(carpetaTrabajo);
  fs.writeFileSync(`${ruta}.tmp`, `${JSON.stringify(datos, null, 2)}\n`);
  fs.renameSync(`${ruta}.tmp`, ruta);
}

/** El motivo de ERROR cuando la sesión se quedó con una pregunta: la pregunta escrita y qué hacer. */
export function motivoDeLaPregunta(pregunta) {
  return [`La sesión de la nube hizo una pregunta y paró: ${pregunta}`, "Necesita que la contestes: responde en el detalle de la tarjeta y apruébala de nuevo."].join("\n");
}

/**
 * La guardia. `vivas()` -> los ids de las tarjetas que tienen ahora las sesiones de este Coordinador (aizen1 y nube).
 * `preguntaDeLaTarjeta(entrada, id)` (opcional) -> la pregunta que dejó la sesión (texto) o null; si lanza, no se pudo mirar.
 *   tomada(tarjeta, hacer)       al tomar una tarjeta (la anota con la hora y el contador).
 *   latio(id)                    cada latido que el CRM aceptó.
 *   termino(id, { ok })          al terminar la etapa: ok la saca; si no, solo deja de estar en las manos.
 *   revisar({ forzar })          cada `revisarCadaMinutos`: suelta (sesion_muerta) o deja con su pregunta las que llevan más de
 *                                `minutosSinSenal` sin señal. -> { sueltas, errores, preguntas }
 *   arranco(sueltas)             tras /arranque: lo que el CRM soltó deja de estar en las manos (no cuenta como intento).
 *   retomarAlArrancar(sueltas)   tras /arranque: suelta lo demás que quedó tomado (SUBIENDO) sin esperar. -> los ids retomados
 */
export function crearGuardiaSinLatido({
  crm,
  config,
  registro,
  vivas = () => [],
  ahora = () => Date.now(),
  minutosSinSenal = config.sinLatido?.minutosSinSenal ?? MINUTOS_SIN_SENAL,
  revisarCadaMinutos = config.sinLatido?.revisarCadaMinutos ?? MINUTOS_ENTRE_REVISIONES,
  preguntaDeLaTarjeta = null,
}) {
  const carpeta = config.carpetaTrabajo;
  const limiteMs = minutosSinSenal * MINUTO;
  const cadaMs = revisarCadaMinutos * MINUTO;
  let ultimaRevision = null;
  let ultimaFallaDelCrm = 0;
  const leer = () => leerSinLatido(carpeta);
  const guardar = (datos) => {
    try {
      guardarSinLatido(carpeta, datos);
    } catch (error) {
      registro.aviso(`sin señal: no pude guardar ${rutaDeSinLatido(carpeta)} (${error?.message ?? error})`);
    }
  };
  const cambiar = (fn) => {
    const datos = leer() ?? { tarjetas: {} };
    fn(datos.tarjetas);
    guardar(datos);
  };
  const iso = () => new Date(ahora()).toISOString();
  /** Cuánto hace de su última señal; si el CRM no se pudo leer después, cuenta desde esa falla (sin latido por culpa del CRM no es sesión muerta). */
  const sinSenalMs = (entrada) => ahora() - Math.max(Date.parse(entrada.ultimoLatido ?? entrada.tomadaEn ?? "") || ahora(), ultimaFallaDelCrm);
  /** Lo que el CRM contesta cuando la tarjeta ya no está en su etapa: no hay nada atascado. */
  const yaNoEsta = (error) => error?.status === 409 || error?.status === 404;
  const olvidar = (id) => cambiar((tarjetas) => delete tarjetas[id]);

  return {
    tomada(tarjeta, hacer) {
      cambiar((tarjetas) => {
        tarjetas[tarjeta.id] = {
          titulo: tarjeta.titulo ?? null,
          repo: tarjeta.repo ?? null,
          rama: tarjeta.rama ?? null,
          etapa: hacer,
          tomadaEn: iso(),
          ultimoLatido: iso(),
          enLasManos: true,
        };
      });
    },
    latio(id) {
      cambiar((tarjetas) => {
        if (tarjetas[id]) tarjetas[id].ultimoLatido = iso();
      });
    },
    termino(id) {
      // La etapa terminó (bien o mal): nada queda pendiente de este lado. Si murió, la tarjeta ya vuelve a la fila por su camino.
      olvidar(id);
    },
    arranco(sueltas = []) {
      const soltadas = new Set(sueltas);
      for (const [id, entrada] of Object.entries(leer()?.tarjetas ?? {})) if (soltadas.has(id) && entrada.enLasManos) olvidar(id);
    },
    async retomarAlArrancar(sueltas = []) {
      const soltadas = new Set(sueltas);
      const retomadas = [];
      for (const [id, entrada] of Object.entries(leer()?.tarjetas ?? {})) {
        // Solo lo que quedó tomado y /arranque no soltó. En el arranque no hay ninguna sesión viva: todo lo tomado es del proceso anterior.
        if (!entrada.enLasManos || soltadas.has(id)) continue;
        const nombre = `"${entrada.titulo ?? id}" (${id})`;
        try {
          await crm.soltar(id, "El Coordinador volvió a arrancar: la retomo desde main (no cuenta como intento).", {
            categoria: "sesion_muerta",
            causa: "El Coordinador se reinició (apagón o actualización) y la sesión se perdió: se retoma sola, no cuenta como intento.",
            etapa: entrada.etapa ?? undefined,
          });
          registro.info(`arranque: retomo ${nombre} que quedó a medias al ${entrada.etapa}`);
          olvidar(id);
          retomadas.push(id);
        } catch (error) {
          if (yaNoEsta(error)) {
            registro.info(`arranque: ${nombre} ya no está al ${entrada.etapa} en el CRM (${error.message}); la olvido`);
            cambiar((t) => delete t[id]);
          } else registro.aviso(`arranque: no pude retomar ${nombre} (${error?.message ?? error}); la revisión de cada ${revisarCadaMinutos} min lo intenta`);
        }
      }
      return retomadas;
    },
    async revisar({ forzar = false } = {}) {
      const hechas = { sueltas: [], errores: [], preguntas: [] }; // `errores` queda siempre vacío: una sesión muerta ya no termina en ERROR
      // Barata: sin tarjetas atrasadas no hay ni una llamada al CRM; y solo corre cada `revisarCadaMinutos`.
      if (!forzar && ultimaRevision !== null && ahora() - ultimaRevision < cadaMs) return hechas;
      ultimaRevision = ahora();
      const datos = leer();
      if (!datos) return hechas;
      const enManos = new Set(vivas());
      const atrasadas = [];
      for (const [id, entrada] of Object.entries(datos.tarjetas)) {
        // Lo soltado que nadie volvió a tomar en DIAS_PARA_OLVIDAR se olvida.
        if (!entrada.enLasManos) {
          if (ahora() - (Date.parse(entrada.sueltaEn ?? "") || 0) > DIAS_PARA_OLVIDAR * 24 * HORA) cambiar((t) => delete t[id]);
          continue;
        }
        // Una sesión viva de este Coordinador la tiene: nunca se toca (su latido corre aparte).
        if (enManos.has(id)) continue;
        if (sinSenalMs(entrada) > limiteMs) atrasadas.push([id, entrada]);
      }
      if (!atrasadas.length) return hechas;
      // El CRM da 502 a ratos: sin poder leerlo no se sabe si la sesión murió o si solo fallaron sus latidos. No se suelta nada.
      if (typeof crm.candidatas === "function") {
        try {
          await crm.candidatas();
        } catch (error) {
          ultimaFallaDelCrm = ahora();
          registro.aviso(`sin señal: el CRM no contesta (${error?.message ?? error}); ${atrasadas.length} tarjeta(s) esperan, no suelto nada y los ${minutosSinSenal} min cuentan desde ahora`);
          return hechas;
        }
      }
      for (const [id, entrada] of atrasadas) {
        const quieta = sinSenalMs(entrada);
        const minutos = Math.floor(quieta / MINUTO);
        const etapa = entrada.etapa ?? undefined;
        const nombre = `"${entrada.titulo ?? id}" (${id})`;
        try {
          // ¿Se quedó con una pregunta? Va a ERROR con la pregunta; no cuenta como reintento.
          let pregunta = null;
          if (preguntaDeLaTarjeta) {
            try {
              pregunta = await preguntaDeLaTarjeta(entrada, id);
            } catch (error) {
              if (quieta <= limiteMs * VECES_QUE_ESPERA_LA_PREGUNTA) {
                registro.aviso(`sin señal: no pude mirar si ${nombre} dejó una pregunta (${error?.message ?? error}); espero a la próxima revisión`);
                continue;
              }
            }
          }
          if (pregunta) {
            await crm.error(id, motivoDeLaPregunta(pregunta), undefined, undefined, {
              categoria: "nube_pregunta",
              causa: `La sesión se quedó con una pregunta y paró (${minutos} min sin señal): ${pregunta}`,
              etapa,
            });
            registro.aviso(`sin señal: ${nombre} se quedó con una pregunta: pasa a ERROR con la pregunta escrita`);
            olvidar(id);
            hechas.preguntas.push(id);
          } else {
            // Sesión muerta: vuelve a la fila y se lanza en una sesión NUEVA. No cuenta como intento ni como espera seguida y nunca
            // termina en ERROR por esta causa (el CRM la anota como `sesion_muerta`, «no cuenta»).
            await crm.soltar(id, `El Coordinador la soltó sola: ${MARCA_SIN_LATIDO} (lleva ${minutos} min) y nadie la trabaja. Vuelve a la fila en una sesión nueva; no cuenta como intento.`, {
              categoria: "sesion_muerta",
              causa: `${MARCA_SIN_LATIDO} y nadie la trabajaba: se suelta y se lanza en una sesión nueva (no cuenta).`,
              etapa,
            });
            registro.aviso(`sin señal: ${nombre} llevaba ${minutos} min sin señal al ${etapa}: la solté y vuelve a la fila en una sesión nueva (sesion_muerta, no cuenta)`);
            olvidar(id);
            hechas.sueltas.push(id);
          }
        } catch (error) {
          // 409/404: la tarjeta ya no está en su etapa (el CRM la soltó o la pasó a ERROR, o terminó): no hay nada atascado.
          // Sin red (0) o el CRM caído (5xx): no se suelta nada y se reintenta en la próxima revisión.
          if (yaNoEsta(error)) {
            registro.info(`sin señal: ${nombre} ya no está al ${etapa} en el CRM (${error.message}); la olvido`);
            cambiar((t) => delete t[id]);
          } else {
            registro.aviso(`sin señal: no pude soltar ${nombre} (${error?.message ?? error}); lo intento en la próxima revisión`);
          }
        }
      }
      return hechas;
    },
  };
}
