import { leerConfigDeAvisos, numeroDeAvisosDe } from "@/features/agente-v3/servicios/avisos";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { prisma } from "@/lib/prisma";

import { avisoAlQuePidioPrendido } from "./aviso-al-que-pidio";
import { enviarAlDueno, lineaAdmin, normalizarTelefono, telefonoGuardado, validarTelefonoDelDueno } from "./avisos-al-dueno";
import { PEDIDA_POR_AGENTE, PEDIDA_POR_ALEXANDER } from "./reglas";
import { alReabrir, linkDeLaTarjeta } from "./tableros";

/*
  RESPUESTA AL AVISO "LISTO" (parte 3 de 3 de avisarle por WhatsApp a quien pidió un arreglo). La persona responde por la
  línea Admin "funciona" o "no funciona" y el CRM lo lee:

    funciona      se crea el AvisoTarjetaEquipo 'confirmada' (paran los recordatorios) y se anota en el historial.
    no funciona   si `reaperturas` < 2: la tarjeta sale de HECHO (queda por aprobar para que Alexander la vuelva a aprobar),
                  `reaperturas` sube 1, el texto completo queda en el historial como comentario y se contesta
                  "Listo, la reabrimos". Si ya va en 2: no se reabre; se le avisa a Alexander y a quien pidió.
    otra          no cambia nada; el texto queda en el historial y se contesta "Responde solo funciona o no funciona".

  Solo actúa si: el interruptor de la parte 2 está prendido, el mensaje llegó por la línea Admin, el teléfono es de una
  persona activa del Equipo (o de Alexander) y esa persona tiene un aviso 'listo' ENVIADO sin 'confirmada' (el más
  reciente). Si no, devuelve { atendida: false } y el mensaje sigue su camino normal. Vale la última respuesta: tras un
  'no funciona' (que no confirma) puede llegar un 'funciona'. Las contestaciones salen siempre por la línea Admin.
*/

export const TOPE_DE_REAPERTURAS = 2;
export const RESPUESTA_REABIERTA = "Listo, la reabrimos";
export const RESPUESTA_NO_ENTENDIDA = "Responde solo funciona o no funciona";
const MAXIMO_TEXTO_GUARDADO = 2000;

export type Respuesta = "funciona" | "no_funciona" | "otra";

/** Qué quiso decir la persona. Sin importar mayúsculas, tildes ni signos; "no funciona" se revisa antes que "funciona". */
export function interpretarRespuesta(texto: string): Respuesta {
  const limpio = String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (/\bno (me )?funciona\b/.test(limpio)) return "no_funciona";
  if (/\bfunciona\b/.test(limpio)) return "funciona";
  return "otra";
}

export type TarjetaDelAviso = {
  id: string;
  numero: number;
  titulo: string;
  estado: string;
  reaperturas: number;
  pedidaPor: string | null;
  /** ¿El tipo de la tarjeta pasa por POR_APROBAR? Si no, se reabre en IDEA. */
  requiereAprobacion: boolean;
};

export type PersonaQueResponde = { nombre: string; esAlexander: boolean };

export type DependenciasDeLaRespuesta = {
  prendido(workspaceId: string): Promise<boolean>;
  /** ¿El canal por el que llegó el mensaje es la línea Admin de este negocio? */
  esLineaAdmin(workspaceId: string, channelId: string): Promise<boolean>;
  /** Quién es este teléfono: una persona activa del Equipo o Alexander; null si nadie. */
  quienEs(workspaceId: string, telefono: string): Promise<{ nombre: string; pedidaPor: string[]; esAlexander: boolean } | null>;
  /** La tarjeta del aviso 'listo' ENVIADO más reciente de esas personas que aún no tiene 'confirmada'. */
  tarjetaPorConfirmar(workspaceId: string, pedidaPor: string[]): Promise<TarjetaDelAviso | null>;
  confirmar(workspaceId: string, tarjetaId: string): Promise<void>;
  /** Reabre la tarjeta (sale de HECHO, reaperturas + 1) y deja el texto completo en el historial. false si otra vuelta ya la cambió. */
  reabrir(tarjeta: TarjetaDelAviso, texto: string, quien: string): Promise<boolean>;
  anotarEnHistorial(tarjetaId: string, nota: string, texto: string | null): Promise<void>;
  /** Por la línea Admin. Nunca lanza. */
  enviar(workspaceId: string, telefono: string, texto: string): Promise<boolean>;
  avisarAAlexander(workspaceId: string, texto: string): Promise<void>;
};

export type ResultadoDeLaRespuesta = { atendida: false } | { atendida: true; respuesta: Respuesta; tarjetaId: string };

export async function atenderRespuestaAlAviso(
  datos: { workspaceId: string; channelId: string; telefono: string; texto: string },
  deps: DependenciasDeLaRespuesta = dependenciasReales,
): Promise<ResultadoDeLaRespuesta> {
  const { workspaceId, channelId, telefono } = datos;
  const texto = String(datos.texto ?? "").trim();
  if (!texto || !telefono) return { atendida: false };
  if (!(await deps.prendido(workspaceId))) return { atendida: false };
  if (!(await deps.esLineaAdmin(workspaceId, channelId))) return { atendida: false };
  const persona = await deps.quienEs(workspaceId, telefono);
  if (!persona) return { atendida: false };
  const tarjeta = await deps.tarjetaPorConfirmar(workspaceId, persona.pedidaPor);
  if (!tarjeta) return { atendida: false };

  const respuesta = interpretarRespuesta(texto);
  const codigo = `T-${tarjeta.numero}`;
  const guardado = texto.slice(0, MAXIMO_TEXTO_GUARDADO);

  if (respuesta === "funciona") {
    await deps.confirmar(workspaceId, tarjeta.id);
    await deps.anotarEnHistorial(tarjeta.id, `confirmada: ${persona.nombre} respondió que funciona`, guardado);
    return { atendida: true, respuesta, tarjetaId: tarjeta.id };
  }

  if (respuesta === "no_funciona") {
    if (tarjeta.reaperturas < TOPE_DE_REAPERTURAS) {
      const reabierta = await deps.reabrir(tarjeta, guardado, persona.nombre);
      if (reabierta) await deps.enviar(workspaceId, telefono, RESPUESTA_REABIERTA);
      return { atendida: true, respuesta, tarjetaId: tarjeta.id };
    }
    // Ya se reabrió 2 veces: no se reabre más. Alexander decide.
    await deps.anotarEnHistorial(tarjeta.id, `no se reabrió: ya lleva ${TOPE_DE_REAPERTURAS} reaperturas; ${persona.nombre} dice que no funciona`, guardado);
    const aviso = `${codigo} lleva ${TOPE_DE_REAPERTURAS} reaperturas y ${persona.nombre} dice que sigue sin funcionar. Ya no se reabre sola: ${linkDeLaTarjeta(tarjeta.id)}`;
    await deps.avisarAAlexander(workspaceId, aviso).catch(() => undefined);
    if (!persona.esAlexander) {
      await deps.enviar(workspaceId, telefono, `Tu pedido ${codigo} sigue con problemas. Ya le avisamos a Alexander para que lo revise.`);
    }
    return { atendida: true, respuesta, tarjetaId: tarjeta.id };
  }

  await deps.anotarEnHistorial(tarjeta.id, `respuesta sin entender de ${persona.nombre}`, guardado);
  await deps.enviar(workspaceId, telefono, RESPUESTA_NO_ENTENDIDA);
  return { atendida: true, respuesta, tarjetaId: tarjeta.id };
}

/* ───────────────────────────────────────────────────────────────────── lo real: base y línea Admin ── */

const ultimos10 = (valor: string | null | undefined) => String(valor ?? "").replace(/\D/g, "").slice(-10);
const mismoNumero = (a: string | null | undefined, b: string | null | undefined) => ultimos10(a).length === 10 && ultimos10(a) === ultimos10(b);

const dependenciasReales: DependenciasDeLaRespuesta = {
  prendido: avisoAlQuePidioPrendido,
  async esLineaAdmin(workspaceId, channelId) {
    const [linea, canal] = await Promise.all([
      lineaAdmin(workspaceId),
      prisma.whatsAppChannel.findFirst({ where: { id: channelId, workspaceId }, select: { evolutionInstanceName: true } }),
    ]);
    return Boolean(linea && canal?.evolutionInstanceName && canal.evolutionInstanceName === linea.instancia);
  },
  async quienEs(workspaceId, telefono) {
    const [miembros, config, guardado] = await Promise.all([
      prisma.workspaceMember.findMany({ where: { workspaceId, isActive: true }, select: { userId: true, user: { select: { name: true } } } }),
      leerConfigDeAvisos(workspaceId).catch(() => null),
      telefonoGuardado(workspaceId).catch(() => null),
    ]);
    const pedidaPor: string[] = [];
    let nombre: string | null = null;
    let esAlexander = false;
    for (const miembro of miembros) {
      const numero = normalizarTelefono(numeroDeAvisosDe(config, miembro.userId));
      if (numero && mismoNumero(numero, telefono)) {
        pedidaPor.push(miembro.userId);
        nombre ??= miembro.user?.name?.trim().split(/\s+/)[0] || null;
      }
    }
    if (guardado && mismoNumero(guardado, telefono)) {
      const alexander = await validarTelefonoDelDueno(workspaceId, guardado);
      if (alexander.ok) {
        esAlexander = true;
        pedidaPor.push(PEDIDA_POR_ALEXANDER, PEDIDA_POR_AGENTE);
        nombre ??= "Alexander";
      }
    }
    return pedidaPor.length ? { nombre: nombre ?? "La persona", pedidaPor, esAlexander } : null;
  },
  async tarjetaPorConfirmar(workspaceId, pedidaPor) {
    const tarjetas = await prisma.tarjetaTablero.findMany({
      where: { borradoEn: null, pedidaPor: { in: pedidaPor }, tablero: { workspaceId } },
      select: { id: true, numero: true, titulo: true, estado: true, reaperturas: true, pedidaPor: true, tipo: { select: { requiereAprobacion: true } } },
    });
    if (!tarjetas.length) return null;
    const ids = tarjetas.map((t) => t.id);
    const filas = await prisma.avisoTarjetaEquipo.findMany({
      where: { workspaceId, tarjetaId: { in: ids }, motivo: { in: ["listo", "confirmada"] } },
      select: { tarjetaId: true, motivo: true, estado: true, enviadoEn: true },
    });
    const confirmadas = new Set(filas.filter((f) => f.motivo === "confirmada").map((f) => f.tarjetaId));
    const listo = filas
      .filter((f) => f.motivo === "listo" && f.estado === "ENVIADO" && !confirmadas.has(f.tarjetaId))
      .sort((a, b) => (b.enviadoEn?.getTime() ?? 0) - (a.enviadoEn?.getTime() ?? 0))[0];
    const tarjeta = tarjetas.find((t) => t.id === listo?.tarjetaId);
    return tarjeta ? { id: tarjeta.id, numero: tarjeta.numero, titulo: tarjeta.titulo, estado: tarjeta.estado, reaperturas: tarjeta.reaperturas, pedidaPor: tarjeta.pedidaPor, requiereAprobacion: tarjeta.tipo.requiereAprobacion } : null;
  },
  async confirmar(workspaceId, tarjetaId) {
    await prisma.avisoTarjetaEquipo
      .create({ data: { workspaceId, tarjetaId, motivo: "confirmada", estado: "YA_VISTO", detalle: "confirmada: respondió que funciona" } })
      .catch((error) => {
        // Ya existía (índice único tarjetaId + motivo): nada que hacer.
        if ((error as { code?: string } | null)?.code !== "P2002") throw error;
      });
  },
  async reabrir(tarjeta, texto, quien) {
    const estado = tarjeta.requiereAprobacion ? "POR_APROBAR" : "IDEA";
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: tarjeta.id, reaperturas: tarjeta.reaperturas, borradoEn: null },
        data: { estado, reaperturas: { increment: 1 }, trabajoVenceEn: null, ...alReabrir(estado) },
      });
      if (hecho.count !== 1) return false;
      await tx.historialTarjeta.create({
        data: { tarjetaId: tarjeta.id, quien: "sistema:respuesta-al-aviso", origen: "TRABAJADOR", accion: "estado", antes: { estado: tarjeta.estado }, despues: { estado, comentario: texto, nota: `reabierta: ${quien} dijo que no funciona`, reaperturas: tarjeta.reaperturas + 1 } },
      });
      return true;
    });
  },
  async anotarEnHistorial(tarjetaId, nota, texto) {
    await prisma.historialTarjeta.create({
      data: { tarjetaId, quien: "sistema:respuesta-al-aviso", origen: "TRABAJADOR", accion: "editar", despues: texto ? { nota, comentario: texto } : { nota } },
    });
  },
  async enviar(workspaceId, telefono, texto) {
    const linea = await lineaAdmin(workspaceId);
    if (!linea) return false;
    try {
      await sendEvolutionTextMessageWithReconnect({ instanceName: linea.instancia, phoneNumber: telefono, text: texto });
      return true;
    } catch (error) {
      console.warn("[respuesta-al-aviso] no salió la contestación", { error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  async avisarAAlexander(workspaceId, texto) {
    await enviarAlDueno(workspaceId, texto);
  },
};
