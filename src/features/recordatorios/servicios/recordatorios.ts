// Recordatorios internos del equipo (parte 1): crear, listar, marcar hecho, cambiar la hora y borrar, con los permisos de
// dominio/reglas.ts. Todavía no manda WhatsApp (eso es de las partes siguientes): aquí solo queda la fila y el aviso PENDIENTE.
import { numeroDeAvisosDeLaPersona } from "@/features/avisos-gravedad/servicios/enrutador";
import { prisma } from "@/lib/prisma";
import { normalizarTelefono, telefonoGuardado } from "@/features/tableros-inteligentes/services/avisos-al-dueno";
import { elegirMiembro } from "@/features/tableros-inteligentes/services/reglas";
import { esDuenoDelNegocio } from "@/features/tableros-inteligentes/services/reglas-trabajador";
import { miembrosDelNegocio } from "@/features/tableros-inteligentes/services/tableros";

import {
  ADVERTENCIA_SIN_NUMERO,
  horaFuturaPedida,
  inicioDelDiaDeBogota,
  motivoNoPuedeCambiarOBorrar,
  motivoNoPuedeCrear,
  NO_ES_DEL_NEGOCIO,
  motivoNoPuedeMarcarHecho,
  permisosDelRecordatorio,
  textoDeHoraDeBogota,
  textoPedido,
  type ActorDeRecordatorios,
  type PermisosDelRecordatorio,
} from "../dominio/reglas";

export type ContextoDeRecordatorios = { workspaceId: string; actorUserId: string };

export type RecordatorioVista = {
  id: string;
  paraUserId: string;
  paraNombre: string;
  creadoPorUserId: string;
  /** El nombre de quien lo puso. */
  creadoPorNombre: string;
  texto: string;
  fechaHora: Date;
  hechoEn: Date | null;
  hechoPorUserId: string | null;
  aviso: string;
  avisoMotivo: string | null;
  intentos: number;
  avisadoEn: Date | null;
  creadoEn: Date;
};

const SIN_NOMBRE = "Alguien que ya no está";
const LIMITE_DE_LA_LISTA = 200;
const NO_LO_ENCUENTRO = "No encuentro ese recordatorio. Pide la lista y usa el id que sale ahí.";

/** Los datos de la fila que se necesitan para armar la vista (el modelo de Prisma los trae todos). */
type Fila = Omit<RecordatorioVista, "paraNombre" | "creadoPorNombre"> & { workspaceId: string; borradoEn: Date | null };

/**
 * Quién actúa: si es miembro activo del negocio y si es el dueño. Para el dueño se reusa esDuenoDelNegocio con la misma
 * cuenta que arma esLaCuentaDuena (aprobacion-automatica.ts): un administrador que no es el dueño registrado no lo es.
 */
async function actorDe(contexto: ContextoDeRecordatorios): Promise<ActorDeRecordatorios> {
  const [usuario, miembro, negocio] = await Promise.all([
    prisma.user.findUnique({ where: { id: contexto.actorUserId }, select: { role: true } }),
    prisma.workspaceMember.findFirst({
      where: { workspaceId: contexto.workspaceId, userId: contexto.actorUserId, isActive: true },
      select: { role: true },
    }),
    prisma.workspace.findUnique({ where: { id: contexto.workspaceId }, select: { ownerId: true } }),
  ]);
  const ownerId = negocio?.ownerId ?? null;
  const cuenta = {
    nombre: "",
    correo: null,
    tipoCuenta: usuario?.role ?? null,
    miembroActivo: Boolean(miembro),
    rolEnNegocio: miembro?.role ?? null,
    esDuenaRegistrada: Boolean(ownerId) && ownerId === contexto.actorUserId,
    duena: null,
  };
  return { userId: contexto.actorUserId, miembroActivo: cuenta.miembroActivo, esDueno: esDuenoDelNegocio(cuenta) };
}

/** Nombres por userId: primero los miembros activos y, para quien ya no figura, su usuario. */
async function nombresDe(workspaceId: string, ids: string[]): Promise<Map<string, string>> {
  const nombres = new Map<string, string>();
  const faltan = new Set(ids);
  if (!faltan.size) return nombres;
  for (const miembro of await miembrosDelNegocio(workspaceId)) {
    if (faltan.delete(miembro.userId)) nombres.set(miembro.userId, miembro.nombre);
  }
  if (faltan.size) {
    const usuarios = await prisma.user.findMany({ where: { id: { in: [...faltan] } }, select: { id: true, name: true, email: true } });
    for (const usuario of usuarios) nombres.set(usuario.id, usuario.name?.trim() || usuario.email);
  }
  return nombres;
}

async function aVistas(workspaceId: string, filas: Fila[]): Promise<RecordatorioVista[]> {
  const nombres = await nombresDe(workspaceId, [...new Set(filas.flatMap((fila) => [fila.paraUserId, fila.creadoPorUserId]))]);
  return filas.map((fila) => {
    const { workspaceId: _workspaceId, borradoEn: _borradoEn, ...resto } = fila;
    return {
      ...resto,
      paraNombre: nombres.get(fila.paraUserId) ?? SIN_NOMBRE,
      creadoPorNombre: nombres.get(fila.creadoPorUserId) ?? SIN_NOMBRE,
    };
  });
}

/** Un recordatorio del negocio que no esté borrado, o el error. */
async function buscarRecordatorio(workspaceId: string, id: unknown) {
  const limpio = typeof id === "string" ? id.trim() : "";
  if (!limpio) throw new Error(NO_LO_ENCUENTRO);
  const fila = await prisma.recordatorio.findFirst({ where: { id: limpio, workspaceId, borradoEn: null } });
  if (!fila) throw new Error(NO_LO_ENCUENTRO);
  return fila;
}

/* ─────────────────────────────────────────────────────────────────────── a quién avisar ── */

/**
 * El número de WhatsApp al que se le avisa a una persona: su número de avisos en Mi empresa → Equipo. Si la persona es el
 * dueño y no está en esa lista, el teléfono guardado en Mi empresa → Claude (la misma combinación de equipoSinNumeroDeAvisos).
 * null si no tiene ninguno.
 */
export async function numeroParaAvisar(workspaceId: string, userId: string): Promise<string | null> {
  const delEquipo = normalizarTelefono(await numeroDeAvisosDeLaPersona(workspaceId, userId));
  if (delEquipo) return delEquipo;
  const negocio = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
  if (negocio?.ownerId && negocio.ownerId === userId) return (await telefonoGuardado(workspaceId)) ?? null;
  return null;
}

/* ──────────────────────────────────────────────────────────────────────────── acciones ── */

export type EntradaDeRecordatorio = { para: unknown; texto: unknown; fechaHora: unknown };

/** Crea un recordatorio para una persona del negocio (por nombre o email). Sin número, se crea igual y avisa. */
export async function crearRecordatorio(
  contexto: ContextoDeRecordatorios,
  entrada: EntradaDeRecordatorio,
  ahora: Date = new Date(),
): Promise<{ recordatorio: RecordatorioVista; advertencia: string | null }> {
  const actor = await actorDe(contexto);
  const noPuede = motivoNoPuedeCrear(actor);
  if (noPuede) throw new Error(noPuede);

  const texto = textoPedido(entrada.texto);
  if ("error" in texto) throw new Error(texto.error);
  const hora = horaFuturaPedida(entrada.fechaHora, ahora);
  if ("error" in hora) throw new Error(hora.error);
  const persona = elegirMiembro(await miembrosDelNegocio(contexto.workspaceId), entrada.para, "responsable");
  if ("error" in persona) throw new Error(persona.error);

  const fila = await prisma.recordatorio.create({
    data: {
      workspaceId: contexto.workspaceId,
      paraUserId: persona.miembro.userId,
      creadoPorUserId: contexto.actorUserId,
      texto: texto.texto,
      fechaHora: hora.fechaHora,
    },
  });
  const sinNumero = !(await numeroParaAvisar(contexto.workspaceId, persona.miembro.userId));
  const [recordatorio] = await aVistas(contexto.workspaceId, [fila]);
  return { recordatorio, advertencia: sinNumero ? `${persona.miembro.nombre} ${ADVERTENCIA_SIN_NUMERO}` : null };
}

export type FiltroDeLista = {
  /** Solo los de esta persona (nombre o email). El dueño ve todos; quien no es dueño, solo los suyos y los que puso. */
  persona?: unknown;
  /** Primer día (AAAA-MM-DD, hora de Bogotá), incluido. */
  desde?: unknown;
  /** Último día (AAAA-MM-DD, hora de Bogotá), incluido. */
  hasta?: unknown;
};

/** La lista de recordatorios, por persona y rango de fechas. Nunca salen los borrados. */
export async function listarRecordatorios(contexto: ContextoDeRecordatorios, filtro: FiltroDeLista = {}): Promise<RecordatorioVista[]> {
  const actor = await actorDe(contexto);
  if (!actor.miembroActivo) throw new Error("Solo las personas activas del negocio manejan recordatorios.");

  const filtros: Record<string, unknown>[] = [];
  const hayPersona = typeof filtro.persona === "string" ? Boolean(filtro.persona.trim()) : filtro.persona != null;
  if (hayPersona) {
    const persona = elegirMiembro(await miembrosDelNegocio(contexto.workspaceId), filtro.persona, "responsable");
    if ("error" in persona) throw new Error(persona.error);
    filtros.push({ paraUserId: persona.miembro.userId });
  }
  if (!actor.esDueno) filtros.push({ OR: [{ paraUserId: contexto.actorUserId }, { creadoPorUserId: contexto.actorUserId }] });

  const rango: { gte?: Date; lt?: Date } = {};
  if (filtro.desde != null && filtro.desde !== "") {
    const inicio = inicioDelDiaDeBogota(filtro.desde);
    if (!inicio) throw new Error('La fecha "desde" debe ser AAAA-MM-DD.');
    rango.gte = inicio;
  }
  if (filtro.hasta != null && filtro.hasta !== "") {
    const fin = inicioDelDiaDeBogota(filtro.hasta);
    if (!fin) throw new Error('La fecha "hasta" debe ser AAAA-MM-DD.');
    rango.lt = new Date(fin.getTime() + 24 * 60 * 60 * 1000);
  }

  const filas = await prisma.recordatorio.findMany({
    where: {
      workspaceId: contexto.workspaceId,
      borradoEn: null,
      ...(rango.gte || rango.lt ? { fechaHora: rango } : {}),
      ...(filtros.length ? { AND: filtros } : {}),
    },
    orderBy: [{ fechaHora: "asc" }, { creadoEn: "asc" }],
    take: LIMITE_DE_LA_LISTA,
  });
  return aVistas(contexto.workspaceId, filas);
}

/** Marca un recordatorio como hecho (quien lo recibe, quien lo puso o el dueño). Si ya estaba hecho, no lo pisa. */
export async function marcarRecordatorioHecho(
  contexto: ContextoDeRecordatorios,
  id: unknown,
  ahora: Date = new Date(),
): Promise<RecordatorioVista> {
  const actor = await actorDe(contexto);
  const fila = await buscarRecordatorio(contexto.workspaceId, id);
  const noPuede = motivoNoPuedeMarcarHecho(actor, fila);
  if (noPuede) throw new Error(noPuede);
  const guardada = fila.hechoEn
    ? fila
    : await prisma.recordatorio.update({ where: { id: fila.id }, data: { hechoEn: ahora, hechoPorUserId: contexto.actorUserId } });
  return (await aVistas(contexto.workspaceId, [guardada]))[0];
}

/** Cambia la hora (quien lo puso o el dueño). El aviso vuelve a PENDIENTE con los intentos en 0. */
export async function cambiarHoraRecordatorio(
  contexto: ContextoDeRecordatorios,
  id: unknown,
  fechaHora: unknown,
  ahora: Date = new Date(),
): Promise<RecordatorioVista> {
  const actor = await actorDe(contexto);
  const fila = await buscarRecordatorio(contexto.workspaceId, id);
  const noPuede = motivoNoPuedeCambiarOBorrar(actor, fila);
  if (noPuede) throw new Error(noPuede);
  const hora = horaFuturaPedida(fechaHora, ahora);
  if ("error" in hora) throw new Error(hora.error);
  const guardada = await prisma.recordatorio.update({
    where: { id: fila.id },
    data: { fechaHora: hora.fechaHora, aviso: "PENDIENTE", avisoMotivo: null, intentos: 0, avisadoEn: null },
  });
  return (await aVistas(contexto.workspaceId, [guardada]))[0];
}

/** Borra un recordatorio (quien lo puso o el dueño). No saca la fila: le pone borradoEn. */
export async function borrarRecordatorio(
  contexto: ContextoDeRecordatorios,
  id: unknown,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  const actor = await actorDe(contexto);
  const fila = await buscarRecordatorio(contexto.workspaceId, id);
  const noPuede = motivoNoPuedeCambiarOBorrar(actor, fila);
  if (noPuede) throw new Error(noPuede);
  await prisma.recordatorio.update({ where: { id: fila.id }, data: { borradoEn: ahora } });
  return { id: fila.id };
}

/* ─────────────────────────────────────────────────────────────────────── bloque de Mi día ── */

export type RecordatorioDeMiDia = {
  id: string;
  texto: string;
  /** Fecha y hora en Bogotá: "2026-12-10 15:30". */
  fechaHora: string;
  paraUserId: string;
  paraNombre: string;
  creadoPorUserId: string;
  creadoPorNombre: string;
  aviso: string;
  hecho: boolean;
} & PermisosDelRecordatorio;

export type BloqueDeRecordatoriosDeMiDia = {
  recordatorios: RecordatorioDeMiDia[];
  /** Los miembros activos, para elegir a quién se le deja el recordatorio. */
  personas: { userId: string; nombre: string }[];
  esDueno: boolean;
  /** El userId de quien mira (para marcar "para mí"). */
  miUserId: string;
};

/**
 * Lo que necesita el bloque "Recordatorios" de Mi día: los de hoy y los próximos (sin borrados) con la visibilidad de
 * listarRecordatorios, los permisos ya calculados con reglas.ts y los miembros activos. Una sola consulta de recordatorios.
 */
export async function recordatoriosDeMiDia(contexto: ContextoDeRecordatorios, ahora: Date = new Date()): Promise<BloqueDeRecordatoriosDeMiDia> {
  const actor = await actorDe(contexto);
  if (!actor.miembroActivo) throw new Error(NO_ES_DEL_NEGOCIO);
  const hoy = textoDeHoraDeBogota(ahora).slice(0, 10);
  const [lista, personas] = await Promise.all([
    listarRecordatorios(contexto, { desde: hoy }),
    miembrosDelNegocio(contexto.workspaceId),
  ]);
  return {
    recordatorios: lista.map((r) => ({
      id: r.id,
      texto: r.texto,
      fechaHora: textoDeHoraDeBogota(r.fechaHora),
      paraUserId: r.paraUserId,
      paraNombre: r.paraNombre,
      creadoPorUserId: r.creadoPorUserId,
      creadoPorNombre: r.creadoPorNombre,
      aviso: r.aviso,
      hecho: Boolean(r.hechoEn),
      ...permisosDelRecordatorio(actor, r),
    })),
    personas: personas.map((p) => ({ userId: p.userId, nombre: p.nombre })),
    esDueno: actor.esDueno,
    miUserId: contexto.actorUserId,
  };
}
