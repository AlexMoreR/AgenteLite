// VIGILANTE DE LA FILA (9-dic-2026, parte 3 de 4 de «Coordinador: que la fila nunca se quede parada en silencio»). El reloj del CRM
// (api/cron/follows) lo llama cada minuto. Reemplaza el aviso de «1 hora en la fila». Las reglas puras están en aviso-de-fila.ts
// (decidirVigilante); aquí solo se lee la vista del Coordinador, se guarda el estado y se actúa:
//  - a los 15 min sin que arranque nada (con tomables, puesto libre y sin límite de uso): suelta los candados sin latido
//    (liberarCandadosSinLatido), deja la señal «recupérate» (se entrega en la respuesta del latido) y lo anota en el historial;
//  - pausa por uso de Claude vigente: es normal, no cuenta ni avisa; si dura más de 12 h manda un solo mensaje (pausa de la semana);
//  - a los 30 min: WhatsApp a Alexander con el motivo exacto, máx. 1 cada 2 h y nunca de 9 p. m. a 7 a. m.
// NO reinicia el PC: solo avisa. Estado en AppSetting `tablero:vigilante-fila:<negocio>` (sin tablas nuevas).
import { prisma } from "@/lib/prisma";
import {
  ESTADO_DEL_VIGILANTE_VACIO,
  LINEAS_DEL_AVISO_DEL_VIGILANTE,
  LINEAS_DE_LA_PAUSA_SEMANAL,
  decidirVigilante,
  textoDeLaPausaSemanal,
  textoDelAvisoDelVigilante,
  type EstadoDelVigilante,
} from "./aviso-de-fila";
import { anotarEnHistorial, avisosPrendidos, enSilencioDeAvisos, enviarAlDueno, guardarEstadoDeAvisos, leerEstadoDeAvisos, motivoDeLaFilaLibre } from "./avisos-al-dueno";
import { dejarSenalRecuperate, vistaDelCoordinador, type VistaDelCoordinador } from "./coordinador-en-vivo";
import { diaYHoraDeBogotaTexto } from "./reglas-coordinador-en-vivo";
import { liberarCandadosSinLatido } from "./trabajador";
import { linkDelCoordinador } from "./tableros";

export const claveDelVigilanteDeLaFila = (workspaceId: string) => `tablero:vigilante-fila:${workspaceId}`;

export async function leerEstadoDelVigilante(workspaceId: string): Promise<EstadoDelVigilante> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveDelVigilanteDeLaFila(workspaceId) }, select: { value: true } });
  try {
    const leido = JSON.parse(fila?.value ?? "{}") as Partial<EstadoDelVigilante>;
    const fecha = (valor: unknown) => (typeof valor === "string" && Number.isFinite(Date.parse(valor)) ? valor : null);
    return {
      sinArrancarDesde: fecha(leido.sinArrancarDesde),
      enCurso: Array.isArray(leido.enCurso) ? leido.enCurso.filter((id): id is string => typeof id === "string") : [],
      recuperadoEn: fecha(leido.recuperadoEn),
      avisadoEn: fecha(leido.avisadoEn),
      pausaSemanalAvisadaHasta: fecha(leido.pausaSemanalAvisadaHasta),
    };
  } catch {
    return { ...ESTADO_DEL_VIGILANTE_VACIO };
  }
}

async function guardarEstadoDelVigilante(workspaceId: string, estado: EstadoDelVigilante) {
  const key = claveDelVigilanteDeLaFila(workspaceId);
  const value = JSON.stringify(estado);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

type VistaDelVigilante = Pick<VistaDelCoordinador, "enLinea" | "tareas" | "fila" | "trabajando" | "meta" | "uso" | "sesionClaude" | "motivoBajoMeta"> & { usoDeClaude?: Pick<VistaDelCoordinador["usoDeClaude"], "estado" | "texto" | "reiniciaEn"> };

/** El motivo exacto: el de la primera tarjeta tomable (el mismo texto del panel y de ver_coordinador, parte 2) o, si no trae, el de la fila libre. */
export function motivoDelVigilante(vista: VistaDelVigilante, ahora: Date = new Date()): string {
  const propio = vista.fila.siguientes.find((item) => item.motivo?.trim())?.motivo?.trim();
  return propio || motivoDeLaFilaLibre(vista, ahora);
}

/** Anota en el historial de avisos. Nunca lanza: si falla, el estado del vigilante igual se guarda (si no, el aviso se repetiría cada minuto). */
async function anotarSinRiesgo(workspaceId: string, aviso: Parameters<typeof anotarEnHistorial>[1]) {
  try {
    const historial = await leerEstadoDeAvisos(workspaceId);
    anotarEnHistorial(historial, aviso);
    await guardarEstadoDeAvisos(workspaceId, historial);
  } catch (error) {
    console.warn("[vigilante-de-la-fila] no se pudo anotar en el historial", error instanceof Error ? error.message : String(error));
  }
}

/** Revisa UN negocio. Devuelve si dejó la señal y si salió el WhatsApp. Lanza si la base falla (quien llama lo atrapa). */
export async function vigilarLaFila(workspaceId: string, ahora: Date, vistaArmada?: VistaDelVigilante): Promise<{ recupero: boolean; aviso: boolean }> {
  const [vista, estado] = await Promise.all([vistaArmada ?? vistaDelCoordinador(workspaceId, ahora), leerEstadoDelVigilante(workspaceId)]);
  const tomables = vista.fila.siguientes.length;
  const decision = decidirVigilante({
    estado,
    tomables,
    puestoLibre: vista.trabajando < vista.meta,
    limiteDeUso: vista.uso?.limiteAlcanzado === true,
    // Pausa por uso de Claude (interruptor activo y «pausado»): es una pausa normal, no una fila parada.
    pausaDeUso: vista.usoDeClaude?.estado === "pausado" ? { reiniciaEn: vista.usoDeClaude.reiniciaEn } : null,
    enCurso: vista.tareas.map((tarea) => tarea.tarjetaId),
    ahora,
    enSilencio: enSilencioDeAvisos(ahora),
  });
  let nuevo = decision.estado;
  let recupero = false;
  let aviso = false;
  if (decision.recuperar) {
    // La señal va primero: si soltar los candados falla, el Coordinador igual se entera. Una falla no frena el aviso de los 30 min.
    await dejarSenalRecuperate(workspaceId, ahora);
    let soltadas = 0;
    try {
      soltadas = (await liberarCandadosSinLatido(ahora)).liberadas.length;
    } catch (error) {
      console.warn("[vigilante-de-la-fila] no se pudieron soltar los candados", error instanceof Error ? error.message : String(error));
    }
    recupero = true;
    await anotarSinRiesgo(workspaceId, {
      cuando: ahora.toISOString(),
      tipo: "vigilante_recuperate",
      texto: `Vigilante de la fila: ${Math.floor(decision.minutos)} min con ${tomables} tomable(s), puesto libre y nada arrancó. Soltó ${soltadas} candado(s) sin latido y dejó la señal «recupérate».`,
      salio: false,
      motivo: "solo se anotó (no es un WhatsApp)",
    });
  }
  if (decision.avisar && (await avisosPrendidos(workspaceId))) {
    const texto = textoDelAvisoDelVigilante({ tomables, minutos: decision.minutos, motivo: motivoDelVigilante(vista, ahora) }, linkDelCoordinador());
    const envio = await enviarAlDueno(workspaceId, texto, LINEAS_DEL_AVISO_DEL_VIGILANTE);
    aviso = envio.salio;
    // El tope de 2 h solo corre si el mensaje salió: si falla, se reintenta en la próxima vuelta.
    if (envio.salio) nuevo = { ...nuevo, avisadoEn: ahora.toISOString() };
    else console.warn("[vigilante-de-la-fila] no salió el aviso", envio.motivo);
    await anotarSinRiesgo(workspaceId, { cuando: ahora.toISOString(), tipo: "vigilante_fila", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
  }
  if (decision.avisarPausaSemanal && decision.reanudaEn && (await avisosPrendidos(workspaceId))) {
    const cuando = diaYHoraDeBogotaTexto(decision.reanudaEn);
    if (cuando) {
      const texto = textoDeLaPausaSemanal(cuando.dia, cuando.hora);
      const envio = await enviarAlDueno(workspaceId, texto, LINEAS_DE_LA_PAUSA_SEMANAL);
      aviso = aviso || envio.salio;
      // Solo se da por avisada si salió: si falla, se reintenta en la próxima vuelta.
      if (envio.salio) nuevo = { ...nuevo, pausaSemanalAvisadaHasta: decision.reanudaEn };
      else console.warn("[vigilante-de-la-fila] no salió el aviso de la pausa semanal", envio.motivo);
      await anotarSinRiesgo(workspaceId, { cuando: ahora.toISOString(), tipo: "vigilante_fila", texto, salio: envio.salio, motivo: envio.salio ? null : `no salió: ${envio.motivo}` });
    }
  }
  if (JSON.stringify(nuevo) !== JSON.stringify(estado)) await guardarEstadoDelVigilante(workspaceId, nuevo);
  return { recupero, aviso };
}

/** La vuelta de cada minuto: el vigilante de cada negocio, cada uno en su try/catch. */
export async function vigilarLaFilaDeTodos(ahora = new Date()): Promise<{ recuperaciones: number; avisos: number }> {
  const negocios = await prisma.tableroInteligente.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
  let recuperaciones = 0;
  let avisos = 0;
  for (const { workspaceId } of negocios) {
    try {
      const { recupero, aviso } = await vigilarLaFila(workspaceId, ahora);
      if (recupero) recuperaciones += 1;
      if (aviso) avisos += 1;
    } catch (error) {
      console.error("[vigilante-de-la-fila] no se pudo revisar el negocio", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { recuperaciones, avisos };
}
