// El LATIDO del Coordinador (24-oct-2026): cada 15 s le manda al CRM (POST /api/trabajador/latido, con la misma
// clave) lo que tiene en las manos y cómo está el PC, para la pestaña "Coordinador en vivo" del Tablero IA.
//
//   - Es solo información: si el CRM no contesta (o es uno viejo que no conoce la ruta), el Coordinador sigue
//     trabajando igual. Nunca lanza ni frena el bucle: el error se anota una vez por cambio.
//   - Nunca hay dos latidos en vuelo: si el anterior no volvió, se salta el turno.
//   - Si el CRM deja de recibirlo más de 2 minutos, el panel dice "Coordinador apagado o sin conexión".
import { areaPermitidaDeConfig } from "./area-permitida.mjs";
import { lineaDeRecuperacion } from "./diagnostico.mjs";
import { leerCarga } from "./recursos.mjs";

export const CADA_SEGUNDOS_DEL_LATIDO = 15;

/**
 * Lo que dice el latido de UNA tarjeta mientras construye (POST /api/trabajador/tablero/<id>/latido): { lugar, sesion? }.
 * En la nube el CRM le da 180 min; con el modo orquestador (1-nov-2026, `orquestador` = el id de la sesión fija) dice lugar
 * "orquestador" y el link de la sesión fija, y el CRM le da 24 h (MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR).
 * El panel "Coordinador en vivo" (armarLatido) sigue diciendo "nube": ese lugar no existe allá.
 */
export function datosDelLatidoDeConstruir({ lugar, linkSesion = null, orquestador = null }) {
  if (lugar === "nube" && orquestador) return { lugar: "orquestador", sesion: linkSesion || `https://claude.ai/code/${orquestador}` };
  return { lugar: lugar === "nube" ? "nube" : "aizen1", ...(linkSesion ? { sesion: linkSesion } : {}) };
}

/** Los cupos de la vuelta como { cupos, enFila, corriendo } si los tres son enteros; si no, null. */
function cuposDelLatido(cupos) {
  if (!cupos || typeof cupos !== "object") return null;
  const { cupos: puestos, enFila, corriendo } = cupos;
  return [puestos, enFila, corriendo].every(Number.isInteger) ? { cupos: puestos, enFila, corriendo } : null;
}

/**
 * El cuerpo del latido: lo que da el planificador (`estado()`) más la carga del PC. `medidor` da CPU y memoria
 * en %, `carga` (leerCarga) memoria y disco en GB. Todo lo que no se pueda leer va en null.
 */
export function armarLatido({ estado, medidor, carga, nombre = "aizen1", areaPermitidaId = null }) {
  let medida = null;
  try {
    medida = medidor?.medir() ?? null;
  } catch {
    medida = null;
  }
  return {
    nombre,
    tareas: estado.tareas,
    carga: {
      cpu: medida?.cpu ?? null,
      memoriaPorciento: medida?.memoria ?? null,
      memoriaUsadaGb: carga?.memoriaUsadaGb ?? null,
      memoriaTotalGb: carga?.memoriaTotalGb ?? null,
      discoLibreGb: carga?.discoLibreGb ?? null,
      discoTotalGb: carga?.discoTotalGb ?? null,
      esperandoPc: estado.esperandoPc === true,
      motivoEspera: estado.motivoEspera ?? null,
    },
    uso: estado.uso,
    // Pausa por uso de Claude: el porcentaje de la sesión y de la semana, el interruptor, el umbral y si está pausado.
    pausaUso: estado.pausaUso ?? null,
    // 24-nov-2026: la sesión de Claude de aizen1: { vencida, desde, revisadaEn } (vencida = no se toman tarjetas).
    sesionClaude: estado.sesionClaude ?? null,
    // 27-nov-2026: cada espera con { tarjetaId, motivo, tipo, contra } (tipo: choque, nube, aizen1, agente, version o motor;
    // contra: el id de la tarjeta con la que choca, o null).
    esperas: (estado.esperas ?? []).map((espera) => ({
      tarjetaId: espera.tarjetaId,
      motivo: espera.motivo,
      tipo: espera.tipo ?? null,
      contra: espera.contra ?? null,
    })),
    // 31-oct-2026: puestos disponibles, en fila y corriendo (el CRM guarda los máximos del día para el resumen de las 9 p. m.).
    // 27-nov-2026: `cupos` va como objeto { cupos, enFila, corriendo }, solo si los tres son enteros (si no, null).
    cupos: cuposDelLatido(estado.cupos),
    enFila: Number.isInteger(estado.enFila) ? estado.enFila : null,
    corriendo: Number.isInteger(estado.corriendo) ? estado.corriendo : null,
    // 31-oct-2026 (parte 4): el ajuste automático del cupo de la nube: { estado, desde, hasta, diasQuedan, repos: { <repo>: { cupo, … } } }.
    ajusteCupos: estado.ajusteCupos ?? null,
    // 24-nov-2026: el id del Área Features configurada; el CRM lo guarda y filtra con él. Sin la clave no va (nada nuevo).
    ...(areaPermitidaId ? { areaPermitidaId } : {}),
  };
}

/**
 * Arranca el latido. `planificador.estado()` sale de bucle.mjs y `medidor` de recursos.mjs; `leer` (la carga en GB)
 * se puede reemplazar en las pruebas. Devuelve { latirYa, parar }.
 */
export function crearLatido({ crm, config, registro, planificador, medidor, cadaSegundos = CADA_SEGUNDOS_DEL_LATIDO, leer = leerCarga }) {
  let enVuelo = false;
  let ultimoFallo = "";

  let recuperando = false;
  /** Atiende la señal de recuperación: una a la vez; lo que haga queda en el registro (y en la bitácora de la sesión). Nunca lanza. */
  async function recuperar() {
    if (recuperando || typeof planificador.recuperarDeLaSenal !== "function") return;
    recuperando = true;
    try {
      registro.aviso("recuperación: el CRM vio la fila parada; reviso las sesiones sin señal y vuelvo a pedir tarea");
      const hechas = await planificador.recuperarDeLaSenal();
      registro.info(lineaDeRecuperacion(hechas));
    } catch (error) {
      registro.aviso(`recuperación: no pude atender la señal (${String(error?.message ?? error).split("\n")[0]}); el bucle sigue como siempre`);
    } finally {
      recuperando = false;
    }
  }

  async function latirYa() {
    if (enVuelo) return false;
    enVuelo = true;
    try {
      const cuerpo = armarLatido({
        estado: planificador.estado(),
        medidor,
        carga: leer(config.carpetaTrabajo),
        areaPermitidaId: areaPermitidaDeConfig(config),
      });
      const respuesta = await crm.latidoDelCoordinador(cuerpo);
      // El CRM devuelve el interruptor y el umbral de la pausa por uso (los que se cambian en el panel).
      if (respuesta?.pausaUso) planificador.ajustarPausaUso?.(respuesta.pausaUso);
      // 10-dic-2026: la señal de recuperación (vigilante de la fila del CRM): revisar sesiones sin señal, soltarlas, recalcular la fila y volver a pedir tarea.
      // Va aparte del latido (sin esperarla): un fallo ahí nunca hace fallar el latido ni frena el bucle.
      if (respuesta?.recuperate === true) void recuperar();
      if (ultimoFallo) registro.info("el latido al CRM volvió a funcionar");
      ultimoFallo = "";
      return true;
    } catch (error) {
      const mensaje = String(error?.message ?? error);
      if (mensaje !== ultimoFallo) registro.aviso(`latido al CRM: ${mensaje} (el Coordinador sigue trabajando; el panel puede decir que está apagado)`);
      ultimoFallo = mensaje;
      return false;
    } finally {
      enVuelo = false;
    }
  }

  const reloj = setInterval(() => void latirYa(), Math.max(1, cadaSegundos) * 1000);
  reloj.unref?.();
  void latirYa();

  return { latirYa, recuperar, parar: () => clearInterval(reloj) };
}
