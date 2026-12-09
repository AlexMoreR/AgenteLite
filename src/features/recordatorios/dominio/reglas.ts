// Reglas puras de los recordatorios internos del equipo (sin base, sin prisma): hora de Bogotá, permisos,
// cuándo toca avisar y el texto del WhatsApp. Las usa el servicio y las prueban scripts/check-recordatorios.mjs.

export const ZONA_HORARIA = "America/Bogota";
/** Bogotá va siempre 5 horas detrás de la hora universal (UTC-5) y no cambia de horario en el año. */
const DESFASE_BOGOTA_MS = 5 * 60 * 60 * 1000;

export const ESTADOS_AVISO = ["PENDIENTE", "ENVIANDO", "ENVIADO", "FALLO", "SIN_NUMERO", "NO_SE_AVISO"] as const;
export type EstadoAviso = (typeof ESTADOS_AVISO)[number];

export const MAX_INTENTOS = 3;
/** Un recordatorio que lleva más de esto vencido ya no se avisa: se marca NO_SE_AVISO. */
export const VENTANA_DE_AVISO_MS = 12 * 60 * 60 * 1000;
export const LARGO_MAXIMO_DEL_TEXTO = 500;

export const ERROR_HORA_PASADA = "esa hora ya pasó, dime una hora futura";
export const ERROR_HORA_NO_ENTENDIDA = "no entendí la fecha y hora: escríbela como 2026-12-10 15:30 (hora de Bogotá)";
export const ADVERTENCIA_SIN_NUMERO = "no tiene número guardado: no le llegará WhatsApp";

/* ─────────────────────────────────────────────────────────────────── hora de Bogotá ── */

/**
 * Lee una fecha y hora escrita en hora de Bogotá ("2026-12-10 15:30" o "2026-12-10T15:30", con segundos
 * opcionales) y la devuelve como instante. Si trae "Z" o un desfase (-05:00) se respeta tal cual. Sin hora
 * ("2026-12-10") no vale: un recordatorio necesita hora. Devuelve null si no se entiende o la fecha no existe.
 */
export function fechaHoraDeBogota(valor: unknown): Date | null {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  const texto = typeof valor === "string" ? valor.trim() : "";
  if (!texto) return null;
  const conZona = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:\d{2})$/i.exec(texto);
  if (conZona) {
    const fecha = new Date(`${conZona[1]}T${conZona[2]}${conZona[3].toUpperCase()}`);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }
  const hallado = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(texto);
  if (!hallado) return null;
  const [anio, mes, dia, hora, minuto, segundo] = hallado.slice(1).map((parte) => (parte === undefined ? 0 : Number(parte)));
  const utc = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, segundo));
  // Fecha que no existe (31 de febrero, hora 25...): Date la "corrige" y aquí se rechaza.
  if (utc.getUTCFullYear() !== anio || utc.getUTCMonth() !== mes - 1 || utc.getUTCDate() !== dia) return null;
  if (hora > 23 || minuto > 59 || segundo > 59) return null;
  return new Date(utc.getTime() + DESFASE_BOGOTA_MS);
}

/** El inicio (00:00 en Bogotá) del día "AAAA-MM-DD", o null si no se entiende. */
export function inicioDelDiaDeBogota(valor: unknown): Date | null {
  const texto = typeof valor === "string" ? valor.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? fechaHoraDeBogota(`${texto} 00:00`) : null;
}

/** Cómo se ve una fecha en hora de Bogotá: "2026-12-10 15:30". */
export function textoDeHoraDeBogota(fecha: Date): string {
  return new Date(fecha.getTime() - DESFASE_BOGOTA_MS).toISOString().slice(0, 16).replace("T", " ");
}

/** ¿La hora todavía no llega? La hora exacta de ahora ya no cuenta como futura. */
export function esHoraFutura(fechaHora: Date, ahora: Date): boolean {
  return fechaHora.getTime() > ahora.getTime();
}

/** Lee la hora y comprueba que sea futura. Devuelve la fecha o el error para decirle a la persona. */
export function horaFuturaPedida(valor: unknown, ahora: Date): { fechaHora: Date } | { error: string } {
  const fechaHora = fechaHoraDeBogota(valor);
  if (!fechaHora) return { error: ERROR_HORA_NO_ENTENDIDA };
  if (!esHoraFutura(fechaHora, ahora)) return { error: ERROR_HORA_PASADA };
  return { fechaHora };
}

/* ───────────────────────────────────────────────────────────────────────── permisos ── */

/**
 * Quién es la persona que actúa. `esDueno` ya viene decidido con la regla del Tablero IA (esDuenoDelNegocio):
 * un administrador de la plataforma que no es el dueño registrado del negocio NO es dueño.
 */
export type ActorDeRecordatorios = { userId: string; miembroActivo: boolean; esDueno: boolean };
export type RecordatorioParaPermisos = { paraUserId: string; creadoPorUserId: string };

export const NO_ES_DEL_NEGOCIO = "Solo las personas activas del negocio manejan recordatorios.";
export const SOLO_QUIEN_LO_PUSO = "Solo quien puso el recordatorio o el dueño del negocio puede hacer eso.";
export const SOLO_LOS_SUYOS = "Solo quien recibe el recordatorio, quien lo puso o el dueño del negocio puede marcarlo como hecho.";

/** Crear: cualquier miembro activo, para cualquier persona. null = puede. */
export function motivoNoPuedeCrear(actor: ActorDeRecordatorios): string | null {
  return actor.miembroActivo ? null : NO_ES_DEL_NEGOCIO;
}

/** Cambiar la hora o borrar: quien lo creó o el dueño. Quien solo lo recibe no. null = puede. */
export function motivoNoPuedeCambiarOBorrar(actor: ActorDeRecordatorios, rec: RecordatorioParaPermisos): string | null {
  if (!actor.miembroActivo) return NO_ES_DEL_NEGOCIO;
  return actor.esDueno || rec.creadoPorUserId === actor.userId ? null : SOLO_QUIEN_LO_PUSO;
}

/** Marcar hecho: quien lo recibe, quien lo creó o el dueño. null = puede. */
export function motivoNoPuedeMarcarHecho(actor: ActorDeRecordatorios, rec: RecordatorioParaPermisos): string | null {
  if (!actor.miembroActivo) return NO_ES_DEL_NEGOCIO;
  return actor.esDueno || rec.paraUserId === actor.userId || rec.creadoPorUserId === actor.userId ? null : SOLO_LOS_SUYOS;
}

/** ¿El actor ve este recordatorio en su lista? El dueño ve todos; cada quien, los suyos y los que puso. */
export function puedeVerRecordatorio(actor: ActorDeRecordatorios, rec: RecordatorioParaPermisos): boolean {
  return actor.miembroActivo && (actor.esDueno || rec.paraUserId === actor.userId || rec.creadoPorUserId === actor.userId);
}

/** Lo que puede hacer el actor con un recordatorio: se calcula en el servidor y se manda a la pantalla (los botones). */
export type PermisosDelRecordatorio = { puedeMarcarHecho: boolean; puedeCambiarHora: boolean; puedeBorrar: boolean };

export function permisosDelRecordatorio(actor: ActorDeRecordatorios, rec: RecordatorioParaPermisos): PermisosDelRecordatorio {
  const cambiarOBorrar = motivoNoPuedeCambiarOBorrar(actor, rec) === null;
  return { puedeMarcarHecho: motivoNoPuedeMarcarHecho(actor, rec) === null, puedeCambiarHora: cambiarOBorrar, puedeBorrar: cambiarOBorrar };
}

/* ───────────────────────────────────────────────────────────────────────────── aviso ── */

export type RecordatorioParaAvisar = {
  aviso: string;
  borradoEn: Date | null;
  hechoEn: Date | null;
  fechaHora: Date;
};

/** Pendiente de verdad: aviso PENDIENTE, sin borrar y sin marcar hecho. */
const estaPendiente = (rec: RecordatorioParaAvisar) => rec.aviso === "PENDIENTE" && !rec.borradoEn && !rec.hechoEn;

/** ¿Toca avisar ahora? La hora ya llegó y no pasaron más de 12 horas. */
export function tocaAvisar(rec: RecordatorioParaAvisar, ahora: Date): boolean {
  if (!estaPendiente(rec)) return false;
  const t = rec.fechaHora.getTime();
  return t <= ahora.getTime() && t >= ahora.getTime() - VENTANA_DE_AVISO_MS;
}

/** ¿Ya es muy viejo para avisarlo? (pendiente y con más de 12 horas vencido: se marca NO_SE_AVISO). */
export function yaNoSeAvisa(rec: RecordatorioParaAvisar, ahora: Date): boolean {
  return estaPendiente(rec) && rec.fechaHora.getTime() < ahora.getTime() - VENTANA_DE_AVISO_MS;
}

/** ¿Quedan intentos? (máximo 3). */
export const quedanIntentos = (intentos: number): boolean => intentos < MAX_INTENTOS;

/** El WhatsApp del aviso. */
export function textoDelAviso(texto: string, nombreDeQuienLoDejo: string): string {
  return `⏰ Recordatorio: ${texto.trim()}. Te lo dejó: ${nombreDeQuienLoDejo.trim()}.`;
}

/** Limpia el texto del recordatorio. Devuelve el texto o el error. */
export function textoPedido(valor: unknown): { texto: string } | { error: string } {
  const texto = typeof valor === "string" ? valor.replace(/\s+/g, " ").trim() : "";
  if (!texto) return { error: "Falta el texto del recordatorio: qué hay que recordar." };
  if (texto.length > LARGO_MAXIMO_DEL_TEXTO) return { error: `El texto es muy largo: máximo ${LARGO_MAXIMO_DEL_TEXTO} letras.` };
  return { texto };
}
