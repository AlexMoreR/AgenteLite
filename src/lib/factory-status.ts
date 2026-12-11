import { z } from "zod";

/*
  Estado de la fábrica de software de Hermes (aizen1), recibido en el CRM.

  El dispatcher de Hermes EMPUJA una foto firmada a POST /api/factory/estado y el CRM la guarda en una sola
  fila de AppSetting (`factoryStatus`). La pantalla /admin/fabrica la lee. Este archivo no toca la base ni
  `next`: es el esquema, los tipos y las reglas de tiempo. La pantalla (cliente) lo importa, por eso
  aquí NO va `node:crypto`: la firma y el receptor están en factory-status-receptor.ts.
*/

export const FACTORY_STATUS_SETTING_KEY = "factoryStatus";
export const MAX_REPOS = 10;
export const MAX_COLA = 100;
export const MAX_EVENTOS = 6;

const ETAPAS = ["ingest", "spec", "build", "validate", "pr"] as const;
export type EtapaFabrica = (typeof ETAPAS)[number];
export const ETAPAS_DE_LA_FABRICA: readonly EtapaFabrica[] = ETAPAS;

// Recorta en vez de rechazar: un título largo no debe tumbar la foto entera.
const texto = (max: number) => z.string().transform((valor) => valor.trim().slice(0, max));
const fecha = texto(40);

const eventoSchema = z.strictObject({
  at: fecha,
  stage: z.enum(ETAPAS),
  text: texto(200),
});

const etapasSchema = z.strictObject({
  ingest: fecha.optional(),
  spec: fecha.optional(),
  build: fecha.optional(),
  validate: fecha.optional(),
  pr: fecha.optional(),
});

const jobSchema = z.strictObject({
  issue: z.number().int().nonnegative(),
  title: texto(300),
  branch: texto(120),
  stage: z.enum(ETAPAS),
  state: z.enum(["active", "done", "stopped"]),
  result: z.enum(["ready", "draft"]).nullable().optional(),
  startedAt: fecha.nullable().optional(),
  updatedAt: fecha.nullable().optional(),
  stages: etapasSchema,
  events: z.array(eventoSchema).max(MAX_EVENTOS),
});

const repoSchema = z.strictObject({
  repo: texto(100),
  checkedAt: fecha.nullable(),
  queue: z.array(z.strictObject({ number: z.number().int().nonnegative(), title: texto(300) })).max(MAX_COLA),
  active: jobSchema.nullable(),
  last: jobSchema.nullable(),
});

export const fotoFabricaV1Schema = z.strictObject({
  v: z.literal(1),
  seq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  generatedAt: fecha,
  repos: z.array(repoSchema).max(MAX_REPOS),
});

/*
  Formato v2 (tablero kanban): una lista plana de trabajos, cada uno con su columna, rondas de revisión,
  riesgo y costo estimado. La columna la decide aizen1; el CRM solo la valida y la dibuja.
*/
export const COLUMNAS_FABRICA = [
  "entrada",
  "especificacion",
  "construccion",
  "revision",
  "aprobacion",
  "necesita_humano",
  "terminado",
] as const;
export type ColumnaFabrica = (typeof COLUMNAS_FABRICA)[number];

export const MAX_JOBS = 60;
export const MAX_RONDAS = 5;

const resultadoChequeo = z.enum(["pass", "fail", "pending"]);
export type ResultadoChequeo = z.infer<typeof resultadoChequeo>;

const rondaSchema = z.strictObject({
  n: z.number().int().min(1).max(20),
  checks: z.strictObject({
    build: resultadoChequeo,
    code: resultadoChequeo,
    tests: resultadoChequeo,
    security: resultadoChequeo,
  }),
});

// Solo enlaces de GitHub con esta forma exacta: sin otros esquemas, parámetros ni `@`.
const urlGithub = (tipo: "issues" | "pull") =>
  z.string().regex(new RegExp(`^https://github\\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/${tipo}/[0-9]+$`));

const jobV2Schema = z
  .strictObject({
    id: texto(120),
    repo: texto(100),
    issue: z.number().int().nonnegative(),
    issueUrl: urlGithub("issues"),
    pr: z.strictObject({ number: z.number().int().nonnegative(), url: urlGithub("pull") }).nullable(),
    shortName: texto(80),
    title: texto(300),
    column: z.enum(COLUMNAS_FABRICA),
    outcome: z.enum(["merged", "rejected"]).nullable(),
    stage: z.enum(ETAPAS).nullable(),
    state: z.enum(["queued", "active", "done", "stopped"]),
    rounds: z.array(rondaSchema).max(MAX_RONDAS),
    risk: z.enum(["low", "medium", "high"]).nullable(),
    costUsd: z.number().finite().nonnegative().nullable(),
    startedAt: fecha.nullable(),
    finishedAt: fecha.nullable(),
  })
  .refine((job) => job.outcome === null || job.column === "terminado", {
    message: "outcome solo va con la columna terminado",
    path: ["outcome"],
  });

export const fotoFabricaV2Schema = z.strictObject({
  v: z.literal(2),
  seq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  generatedAt: fecha,
  repos: z.array(z.strictObject({ repo: texto(100), checkedAt: fecha.nullable() })).max(MAX_REPOS),
  jobs: z.array(jobV2Schema).max(MAX_JOBS),
});

// El receptor acepta v1 y v2: aizen1 sigue enviando v1 hasta que esta versión esté desplegada.
export const fotoFabricaSchema = z.union([fotoFabricaV1Schema, fotoFabricaV2Schema]);

export type FotoFabricaV1 = z.infer<typeof fotoFabricaV1Schema>;
export type FotoFabricaV2 = z.infer<typeof fotoFabricaV2Schema>;
export type JobTablero = FotoFabricaV2["jobs"][number];
export type FotoFabrica = FotoFabricaV1 | FotoFabricaV2;
export type RepoFabrica = FotoFabricaV1["repos"][number];
export type JobFabrica = NonNullable<RepoFabrica["active"]>;

/** Lo que se guarda en la fila: la foto y cuándo llegó. */
export type EstadoGuardado = { receivedAt: string; foto: FotoFabrica };

/** Lee lo guardado en la fila; devuelve null si está vacío o dañado. */
export function leerEstadoGuardado(valor: string | null | undefined): EstadoGuardado | null {
  if (!valor) return null;
  try {
    const crudo = JSON.parse(valor) as { receivedAt?: unknown; foto?: unknown };
    const foto = fotoFabricaSchema.safeParse(crudo.foto);
    if (!foto.success || typeof crudo.receivedAt !== "string") return null;
    return { receivedAt: crudo.receivedAt, foto: foto.data };
  } catch {
    return null;
  }
}

export const MINUTOS_SIN_SENAL_ACTIVA = 5;
export const MINUTOS_SIN_SENAL_INACTIVA = 25;

/** "3 min", "2 h 5 min", "45 s". */
export function formatearDuracion(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  if (total < 60) return `${total} s`;
  const minutos = Math.floor(total / 60);
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `${horas} h ${resto} min` : `${horas} h`;
}

/** Texto del aviso de datos viejos, o null si la foto está al día. */
export function avisoDatosViejos(receivedAtMs: number, hayJobActivo: boolean, ahoraMs: number): string | null {
  const segundos = (ahoraMs - receivedAtMs) / 1000;
  const limite = (hayJobActivo ? MINUTOS_SIN_SENAL_ACTIVA : MINUTOS_SIN_SENAL_INACTIVA) * 60;
  return segundos > limite ? `Sin señal desde hace ${formatearDuracion(segundos)}` : null;
}
