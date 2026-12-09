import {
  borrarRecordatorio,
  cambiarHoraRecordatorio,
  crearRecordatorio,
  listarRecordatorios,
  marcarRecordatorioHecho,
  type RecordatorioVista,
} from "@/features/recordatorios/servicios/recordatorios";
import { textoDeHoraDeBogota } from "@/features/recordatorios/dominio/reglas";

/*
  RECORDATORIOS INTERNOS DEL EQUIPO por el MCP (parte 3).

  Son avisos para las personas del equipo (por WhatsApp, desde la línea interna): NUNCA se mandan a clientes.
  Quién llama y el negocio salen de la clave del MCP; los permisos los pone el servicio
  (src/features/recordatorios/servicios/recordatorios.ts) y sus errores salen como texto claro.
*/

type Contexto = { workspaceId: string; userId: string };
type Argumentos = Record<string, unknown>;

const ESCRIBE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const BORRA = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
const SOLO_LECTURA = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

const INTERNO = " Es un recordatorio INTERNO del equipo: nunca se manda a clientes.";
const FORMATO_HORA = "Hora de Colombia: 'AAAA-MM-DD HH:mm' (por ejemplo 2026-12-10 15:30) o ISO con zona.";

export const HERRAMIENTAS_MCP_RECORDATORIOS = [
  {
    name: "crear_recordatorio",
    title: "Crear un recordatorio",
    description:
      "Crea un recordatorio para una persona del equipo; a la hora indicada le llega un WhatsApp desde la línea interna (Admin). " +
      "Si quien habla no dijo para quién es, es para quien habla: pon su nombre o email en `persona`. " +
      "Si la hora ya pasó devuelve error y no crea nada. Si la persona no tiene número guardado, se crea igual y la respuesta trae una advertencia: avísale a quien habla que no le llegará WhatsApp." +
      INTERNO,
    inputSchema: {
      type: "object",
      properties: {
        persona: { type: "string", description: "Para quién es: nombre o email de una persona activa del negocio." },
        texto: { type: "string", description: "Qué hay que recordar (máximo 500 caracteres)." },
        fecha_hora: { type: "string", description: `Cuándo avisar. ${FORMATO_HORA} Tiene que ser una hora futura.` },
      },
      required: ["persona", "texto", "fecha_hora"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "listar_recordatorios",
    title: "Listar recordatorios",
    description:
      "Los recordatorios que no están borrados, del más próximo al más lejano, con quién lo puso, para quién es, si ya está hecho y el estado del aviso por WhatsApp. " +
      "Solo el dueño ve los de todas las personas; los demás ven los suyos y los que ellos pusieron." +
      INTERNO,
    inputSchema: {
      type: "object",
      properties: {
        persona: { type: "string", description: "Solo los de esta persona: nombre o email (opcional)." },
        desde: { type: "string", description: "Primer día, AAAA-MM-DD, incluido (opcional)." },
        hasta: { type: "string", description: "Último día, AAAA-MM-DD, incluido (opcional)." },
      },
      additionalProperties: false,
    },
    annotations: SOLO_LECTURA,
  },
  {
    name: "marcar_recordatorio_hecho",
    title: "Marcar un recordatorio como hecho",
    description:
      "Marca un recordatorio como hecho. Puede quien lo recibe, quien lo puso o el dueño. El id sale de listar_recordatorios." + INTERNO,
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "El id del recordatorio." } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "cambiar_hora_recordatorio",
    title: "Cambiar la hora de un recordatorio",
    description:
      "Cambia la hora de un recordatorio y vuelve a quedar pendiente de aviso. Solo quien lo puso o el dueño. La hora nueva tiene que ser futura." +
      INTERNO,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "El id del recordatorio." },
        fecha_hora: { type: "string", description: `La hora nueva. ${FORMATO_HORA}` },
      },
      required: ["id", "fecha_hora"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "borrar_recordatorio",
    title: "Borrar un recordatorio",
    description:
      "Borra un recordatorio (borrado suave: deja de salir en la lista y no se avisa). Solo quien lo puso o el dueño." + INTERNO,
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "El id del recordatorio." } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: BORRA,
  },
] as const;

const NOMBRES = new Set<string>(HERRAMIENTAS_MCP_RECORDATORIOS.map((herramienta) => herramienta.name));

export function esHerramientaDeRecordatorios(nombre: string) {
  return NOMBRES.has(nombre);
}

const fecha = (valor: Date | null) => (valor ? textoDeHoraDeBogota(valor) : null);

function aSalida(r: RecordatorioVista) {
  return {
    id: r.id,
    para: r.paraNombre,
    puesto_por: r.creadoPorNombre,
    texto: r.texto,
    fecha_hora: fecha(r.fechaHora), // hora de Colombia
    hecho: Boolean(r.hechoEn),
    hecho_en: fecha(r.hechoEn),
    estado_del_aviso: r.aviso,
    ...(r.avisoMotivo ? { motivo_del_aviso: r.avisoMotivo } : {}),
    avisado_en: fecha(r.avisadoEn),
  };
}

export async function ejecutarHerramientaMcpRecordatorios(
  nombre: string,
  args: Argumentos,
  contexto: Contexto,
  ahora: Date = new Date(),
): Promise<unknown> {
  // Quien llama y el negocio salen de la clave del MCP, nunca de los argumentos.
  const ctx = { workspaceId: contexto.workspaceId, actorUserId: contexto.userId };
  switch (nombre) {
    case "crear_recordatorio": {
      const { recordatorio, advertencia } = await crearRecordatorio(
        ctx,
        { para: args.persona, texto: args.texto, fechaHora: args.fecha_hora },
        ahora,
      );
      return { recordatorio: aSalida(recordatorio), ...(advertencia ? { advertencia } : {}) };
    }
    case "listar_recordatorios": {
      const lista = await listarRecordatorios(ctx, { persona: args.persona, desde: args.desde, hasta: args.hasta });
      return {
        total: lista.length,
        recordatorios: lista.map(aSalida),
        ...(lista.length ? {} : { aviso: "No hay recordatorios con ese filtro." }),
      };
    }
    case "marcar_recordatorio_hecho":
      return { recordatorio: aSalida(await marcarRecordatorioHecho(ctx, args.id, ahora)) };
    case "cambiar_hora_recordatorio":
      return { recordatorio: aSalida(await cambiarHoraRecordatorio(ctx, args.id, args.fecha_hora, ahora)) };
    case "borrar_recordatorio": {
      const { id } = await borrarRecordatorio(ctx, args.id, ahora);
      return { id, borrado: true };
    }
    default:
      throw new Error(`Herramienta desconocida: ${nombre}`);
  }
}
