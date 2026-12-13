import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { JobTablero, ResultadoChequeo } from "@/lib/factory-status";
import {
  ETIQUETAS_CHEQUEO,
  TEXTO_RESULTADO,
  TEXTO_RIESGO,
  formatearCosto,
  repoCorto,
  tiempoDeTarjeta,
} from "@/lib/factory-status-tablero";

// Verde y naranja no tienen token en el tema: mismo patrón suave que usan otras pantallas.
const ESTILO_CHEQUEO: Record<ResultadoChequeo, string> = {
  pass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
  fail: "border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-300",
  pending: "border-dashed border-border bg-transparent text-muted-foreground",
};

const CHEQUEOS = ["build", "code", "tests", "security"] as const;

// Etapa actual del trabajo, como badge (la vista es una sola lista).
const ESTADO: Record<JobTablero["column"], string> = {
  entrada: "Entrada",
  especificacion: "Especificación",
  construccion: "Construcción",
  revision: "En revisión",
  aprobacion: "Aprobación",
  necesita_humano: "Necesita humano",
  terminado: "Terminado",
};

// Color suave por etapa, para distinguirlas de un vistazo.
const COLOR_ESTADO: Partial<Record<JobTablero["column"], string>> = {
  entrada: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  especificacion:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  construccion:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  revision:
    "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  aprobacion:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

function Rondas({ job }: { job: JobTablero }) {
  if (!job.rounds.length)
    return <p className="text-xs text-muted-foreground">Aún sin revisión</p>;
  return (
    <ul className="space-y-1">
      {job.rounds.map((ronda) => (
        <li key={ronda.n} className="flex flex-wrap items-center gap-1">
          <span className="w-6 text-xs font-medium text-muted-foreground">
            R{ronda.n}
          </span>
          {CHEQUEOS.map((chequeo) => {
            const resultado = ronda.checks[chequeo];
            const texto = `${ETIQUETAS_CHEQUEO[chequeo]}: ${TEXTO_RESULTADO[resultado]}`;
            return (
              <Badge
                key={chequeo}
                variant="outline"
                className={cn(ESTILO_CHEQUEO[resultado])}
                title={texto}
                aria-label={texto}
              >
                {ETIQUETAS_CHEQUEO[chequeo]}
              </Badge>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

export function TarjetaTrabajo({
  job,
  ahora,
}: {
  job: JobTablero;
  ahora: number;
}) {
  const tiempo = tiempoDeTarjeta(job, ahora);
  return (
    <Card size="sm" className="gap-2">
      <div className="flex items-start justify-between gap-2 px-(--card-spacing)">
        <p className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-foreground">
          {job.state === "active" ? (
            <span
              className="relative flex size-2 shrink-0"
              title="Trabajando ahora"
              aria-label="Trabajando ahora"
            >
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
          ) : null}
          <a
            href={job.issueUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-primary underline-offset-4 hover:underline"
          >
            #{job.issue}
          </a>
          <span className="truncate">· {job.shortName}</span>
        </p>
        <Badge variant="secondary">{repoCorto(job.repo)}</Badge>
      </div>

      <div className="space-y-2 px-(--card-spacing)">
        <p className="line-clamp-2 text-sm text-foreground">{job.title}</p>

        <div className="flex flex-wrap items-center gap-1.5">
          {job.column === "terminado" && job.outcome ? (
            <Badge
              variant={job.outcome === "merged" ? "default" : "destructive"}
            >
              {job.outcome === "merged" ? "Fusionado" : "Rechazado"}
            </Badge>
          ) : null}
          {job.column !== "terminado" ? (
            <Badge
              variant={
                job.column === "necesita_humano" ? "destructive" : "outline"
              }
              className={cn(COLOR_ESTADO[job.column])}
            >
              {ESTADO[job.column]}
            </Badge>
          ) : job.outcome ? null : (
            <Badge variant="secondary">Terminado</Badge>
          )}
          {job.state === "stopped" ? (
            <Badge variant="destructive">Detenido</Badge>
          ) : null}
          <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            <Badge
              variant="outline"
              title="Riesgo del cambio"
              aria-label={`Riesgo: ${job.risk ? TEXTO_RIESGO[job.risk] : "sin dato"}`}
            >
              {job.risk ? TEXTO_RIESGO[job.risk] : "—"}
            </Badge>
            <span title="Costo estimado por Hermes">
              {formatearCosto(job.costUsd)}
            </span>
            <span title="Tiempo que lleva">{tiempo ?? "—"}</span>
          </span>
        </div>

        {job.pr ? (
          <a
            href={job.pr.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block text-xs text-primary underline-offset-4 hover:underline"
          >
            PR #{job.pr.number}
          </a>
        ) : null}

        <Separator />
        <Rondas job={job} />
      </div>
    </Card>
  );
}
