import { leerEstadoGuardado, type EstadoGuardado } from "@/lib/factory-status";

/*
  Aviso de "la fábrica está parada" (issue #52). El CRM guarda la última foto de la fábrica (factory-status);
  si hay trabajo (issues en cola o uno activo) y la fábrica no da señal o no avanza, se le avisa a Alexander.
  Este archivo es puro: la base, la alerta y el WhatsApp entran como `piezas` (ver fabrica-parada-db.ts).
  Solo el dueño recibe el aviso; nunca una clienta. No toca el agente de seguimientos.
*/

export const CLAVE_AVISO_FABRICA = "fabrica:aviso-parada";
export const ORIGEN_FABRICA = "Fábrica de software";
export const CLAVE_ALERTA_FABRICA = "FABRICA:parada";

const MINUTO = 60_000;
export const MINUTOS_SIN_SENAL = 30;
export const MINUTOS_SIN_AVANCE_EN_COLA = 30;
/** Un trabajo activo puede pasar 30 min en la corrida de pruebas sin eventos. */
export const MINUTOS_SIN_AVANCE_ACTIVO = 60;
export const HORAS_ENTRE_AVISOS = 6;
/** Si el aviso no salió, se reintenta cada tanto (no cada minuto). */
export const MINUTOS_REINTENTO = 30;

export type AvisoDado = { en: string; salio: boolean };
export type EstadoAvisoFabrica = { huella: string; cambioEn: string; aviso: AvisoDado | null };

export type Parada = { motivo: "sin_senal" | "sin_avance"; minutos: number; enCola: number; hayActivo: boolean };

type Trabajo = { enCola: number; hayActivo: boolean; huella: string; ultimaMarca: number | null };

function aMs(valor: string | null | undefined): number | null {
  const ms = valor ? Date.parse(valor) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

/** Qué hay en la foto: cuánta cola, si hay uno activo y una huella que cambia cuando algo avanza. */
export function trabajoDeLaFoto(foto: EstadoGuardado["foto"]): Trabajo {
  if (foto.v === 1) {
    let enCola = 0;
    let hayActivo = false;
    let ultimaMarca: number | null = null;
    const partes: string[] = [];
    for (const repo of foto.repos) {
      enCola += repo.queue.length;
      partes.push(`${repo.repo}|q:${repo.queue.map((item) => item.number).join(",")}`);
      if (repo.active?.state === "active") {
        hayActivo = true;
        partes.push(`a:${repo.active.issue}|${repo.active.stage}|${repo.active.updatedAt ?? ""}|${repo.active.events.length}`);
        const marca = aMs(repo.active.updatedAt);
        if (marca !== null && (ultimaMarca === null || marca > ultimaMarca)) ultimaMarca = marca;
      }
    }
    return { enCola, hayActivo, huella: partes.join(";"), ultimaMarca };
  }
  const enCola = foto.jobs.filter((job) => job.column === "entrada" || job.state === "queued").length;
  const activos = foto.jobs.filter((job) => job.state === "active");
  const partes = [
    ...foto.jobs.filter((job) => job.state === "queued").map((job) => `q:${job.id}`),
    ...activos.map((job) => `a:${job.id}|${job.stage ?? ""}|${job.column}|${job.rounds.map((ronda) => `${ronda.n}${Object.values(ronda.checks).join("")}`).join(",")}`),
  ];
  return { enCola, hayActivo: activos.length > 0, huella: partes.join(";"), ultimaMarca: null };
}

export type Evaluacion = {
  parada: Parada | null;
  mandar: boolean;
  estado: EstadoAvisoFabrica | null;
};

/**
 * Decide si la fábrica está parada y si toca avisar. `guardado` es lo que quedó en AppSetting (o null).
 * - Sin foto, o sin trabajo (nada en cola ni activo): no hay parada y el aviso se olvida.
 * - Sin señal: la última foto llegó hace más de 30 min.
 * - Sin avance: llegan fotos pero la huella no cambia hace más de 30 min (60 si hay un trabajo activo).
 * - Un aviso por parada; otro a las 6 h si sigue parada; si no salió, se reintenta a los 30 min.
 */
export function evaluarFabrica(input: { estado: EstadoGuardado | null; guardado: EstadoAvisoFabrica | null; ahora: Date }): Evaluacion {
  const { estado, guardado } = input;
  const ahoraMs = input.ahora.getTime();
  if (!estado) return { parada: null, mandar: false, estado: guardado };
  const trabajo = trabajoDeLaFoto(estado.foto);
  if (trabajo.enCola === 0 && !trabajo.hayActivo) {
    return { parada: null, mandar: false, estado: { huella: trabajo.huella, cambioEn: input.ahora.toISOString(), aviso: null } };
  }

  // Desde cuándo no cambia nada. Con foto v1 vale también la hora de avance del trabajo activo.
  let cambioMs = guardado && guardado.huella === trabajo.huella ? (aMs(guardado.cambioEn) ?? ahoraMs) : ahoraMs;
  if (trabajo.ultimaMarca !== null && trabajo.ultimaMarca <= ahoraMs && (!guardado || guardado.huella !== trabajo.huella)) {
    cambioMs = trabajo.ultimaMarca;
  }
  const recibidaMs = aMs(estado.receivedAt) ?? ahoraMs;

  let parada: Parada | null = null;
  const minutosSinFoto = (ahoraMs - recibidaMs) / MINUTO;
  const minutosSinAvance = (ahoraMs - cambioMs) / MINUTO;
  if (minutosSinFoto > MINUTOS_SIN_SENAL) {
    parada = { motivo: "sin_senal", minutos: Math.floor(minutosSinFoto), enCola: trabajo.enCola, hayActivo: trabajo.hayActivo };
  } else if (minutosSinAvance > (trabajo.hayActivo ? MINUTOS_SIN_AVANCE_ACTIVO : MINUTOS_SIN_AVANCE_EN_COLA)) {
    parada = { motivo: "sin_avance", minutos: Math.floor(minutosSinAvance), enCola: trabajo.enCola, hayActivo: trabajo.hayActivo };
  }

  const base = { huella: trabajo.huella, cambioEn: new Date(cambioMs).toISOString() };
  if (!parada) return { parada: null, mandar: false, estado: { ...base, aviso: null } };

  const previo = guardado?.aviso ?? null;
  const espera = previo ? (previo.salio ? HORAS_ENTRE_AVISOS * 60 : MINUTOS_REINTENTO) * MINUTO : 0;
  const mandar = !previo || ahoraMs - (aMs(previo.en) ?? 0) >= espera;
  return { parada, mandar, estado: { ...base, aviso: previo } };
}

/** "1 h 5 min" / "45 min". */
function duracion(minutos: number): string {
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `${horas} h ${resto} min` : `${horas} h`;
}

export function tituloDeLaParada(parada: Parada): string {
  const cola = parada.enCola === 1 ? "1 issue en cola" : `${parada.enCola} issues en cola`;
  return parada.motivo === "sin_senal"
    ? `La fábrica no da señal hace ${duracion(parada.minutos)} (${cola})`
    : `La fábrica lleva ${duracion(parada.minutos)} sin avanzar (${cola})`;
}

export function leerEstadoAviso(valor: string | null | undefined): EstadoAvisoFabrica | null {
  if (!valor) return null;
  try {
    const crudo = JSON.parse(valor) as Partial<EstadoAvisoFabrica>;
    if (typeof crudo.huella !== "string" || typeof crudo.cambioEn !== "string") return null;
    const aviso = crudo.aviso && typeof crudo.aviso.en === "string" ? { en: crudo.aviso.en, salio: crudo.aviso.salio === true } : null;
    return { huella: crudo.huella, cambioEn: crudo.cambioEn, aviso };
  } catch {
    return null;
  }
}

export type PiezasDeFabrica = {
  ahora: () => Date;
  leerFoto: () => Promise<string | null>;
  leerEstado: () => Promise<string | null>;
  guardarEstado: (valor: string) => Promise<void>;
  /** Guarda la alerta y manda el WhatsApp corto SOLO al dueño. Dice si el WhatsApp salió. */
  avisar: (pedido: { titulo: string; detalle: string }) => Promise<boolean>;
  registrar: (mensaje: string) => void;
};

export type ResultadoRevision = { parada: Parada | null; avisada: boolean };

/** Una revisión (la llama el reloj cada minuto). Nunca lanza. */
export async function revisarFabricaParada(piezas: PiezasDeFabrica): Promise<ResultadoRevision> {
  try {
    const [foto, guardado] = await Promise.all([piezas.leerFoto(), piezas.leerEstado()]);
    const ahora = piezas.ahora();
    const previo = leerEstadoAviso(guardado);
    const { parada, mandar, estado } = evaluarFabrica({ estado: leerEstadoGuardado(foto), guardado: previo, ahora });
    let avisada = false;
    if (parada && mandar && estado) {
      try {
        avisada = await piezas.avisar({
          titulo: tituloDeLaParada(parada),
          detalle: `Última foto de la fábrica y trabajo en cola sin movimiento. Revisar la PC de la fábrica (aizen1) y la pantalla /admin/fabrica.`,
        });
      } catch (error) {
        piezas.registrar(`[fabrica-parada] el aviso falló: ${error instanceof Error ? error.message : String(error)}`);
      }
      estado.aviso = { en: ahora.toISOString(), salio: avisada };
    }
    if (estado && JSON.stringify(estado) !== JSON.stringify(previo)) await piezas.guardarEstado(JSON.stringify(estado));
    return { parada, avisada };
  } catch (error) {
    piezas.registrar(`[fabrica-parada] no se pudo revisar: ${error instanceof Error ? error.message : String(error)}`);
    return { parada: null, avisada: false };
  }
}
