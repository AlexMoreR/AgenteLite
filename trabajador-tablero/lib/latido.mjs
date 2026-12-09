// El LATIDO del Coordinador (24-oct-2026): cada 15 s le manda al CRM (POST /api/trabajador/latido, con la misma
// clave) lo que tiene en las manos y cómo está el PC, para la pestaña "Coordinador en vivo" del Tablero IA.
//
//   - Es solo información: si el CRM no contesta (o es uno viejo que no conoce la ruta), el Coordinador sigue
//     trabajando igual. Nunca lanza ni frena el bucle: el error se anota una vez por cambio.
//   - 9-dic-2026: si la respuesta trae `recuperate: true` (la señal del vigilante de la fila), el Coordinador revisa las sesiones
//     sin señal, las suelta y vuelve a pedir tarea (planificador.recuperar).
//   - Nunca hay dos latidos en vuelo: si el anterior no volvió, se salta el turno.
//   - Si el CRM deja de recibirlo más de 2 minutos, el panel dice "Coordinador apagado o sin conexión".
import { areaPermitidaDeConfig } from "./area-permitida.mjs";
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

/**
 * El latido de UNA tarjeta (POST /api/trabajador/tablero/<id>/latido), cada `latidoSegundos` mientras una sesión la trabaja. Devuelve la
 * función `latir()` (nunca lanza). 9-dic-2026: el cuerpo lleva `tomadaEn` (cuándo la tomó ESTA sesión, de /tomar): así el CRM reconoce si
 * la tarjeta ya es de otra sesión o ya se soltó por falta de latido, y la rechaza con 409/404 -> `alRechazar()` corta esta sesión (sin
 * ERROR ni intento). El latido aceptado llama `alLatir()` (la hora de la última señal de la guardia sin señal).
 */
export function crearLatidoDeTarjeta({ crm, tarjeta, datosDelLatido = () => undefined, registro, alLatir = null, alRechazar = null }) {
  return async () => {
    try {
      const propios = tarjeta.tomadaEn ? { tomadaEn: tarjeta.tomadaEn } : null;
      const datos = datosDelLatido();
      await crm.latido(tarjeta.id, datos || propios ? { ...(datos ?? {}), ...(propios ?? {}) } : undefined);
      alLatir?.();
      return true;
    } catch (error) {
      registro.aviso(`latido de ${tarjeta.id}: ${error.message}`);
      if (error.status === 409 || error.status === 404) alRechazar?.(error);
      return false;
    }
  };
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
      // 9-dic-2026: la señal «recupérate» del vigilante de la fila (el CRM la entrega una sola vez): se revisan las sesiones sin señal, se
      // sueltan, se recalcula la fila y se vuelve a pedir tarea (planificador.recuperar). No frena el latido ni lanza: va aparte y una a la vez.
      if (respuesta?.recuperate === true && !recuperando) {
        recuperando = true;
        Promise.resolve()
          .then(() => planificador.recuperar?.())
          .catch((error) => registro.aviso(`señal «recupérate»: no pude recuperar (${String(error?.message ?? error).split("\n")[0]})`))
          .finally(() => {
            recuperando = false;
          });
      }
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

  return { latirYa, parar: () => clearInterval(reloj) };
}
