"use client";

import { useCallback, useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useCadaTantoVisible } from "@/hooks/use-cada-tanto-visible";
import {
  ETAPAS_DE_LA_FABRICA,
  avisoDatosViejos,
  formatearDuracion,
  type EstadoGuardado,
  type JobFabrica,
  type RepoFabrica,
} from "@/lib/factory-status";

const CADA_MS = 7000;

const hora = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function horaDe(valor: string | null | undefined): string {
  if (!valor) return "—";
  const ms = Date.parse(valor);
  return Number.isNaN(ms) ? "—" : hora.format(ms);
}

function Etapas({ job }: { job: JobFabrica }) {
  const actual = ETAPAS_DE_LA_FABRICA.indexOf(job.stage);
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs">
      {ETAPAS_DE_LA_FABRICA.map((etapa, i) => {
        const hecha = i < actual || (i === actual && job.state === "done");
        const enCurso = i === actual && job.state !== "done";
        const variante = enCurso ? (job.state === "stopped" ? "destructive" : "default") : hecha ? "secondary" : "outline";
        return (
          <li key={etapa} className="flex items-center gap-1.5">
            <Badge variant={variante} className={enCurso || hecha ? "" : "opacity-50"}>
              {etapa}
            </Badge>
            {i < ETAPAS_DE_LA_FABRICA.length - 1 ? <span className="text-muted-foreground">→</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

function JobDetalle({ job, ahora }: { job: JobFabrica; ahora: number }) {
  const inicio = job.startedAt ? Date.parse(job.startedAt) : NaN;
  const transcurrido =
    job.state === "active" && !Number.isNaN(inicio) ? formatearDuracion((ahora - inicio) / 1000) : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">
          #{job.issue} {job.title}
        </span>
        {job.state === "stopped" ? <Badge variant="destructive">Detenido</Badge> : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Rama {job.branch}
        {transcurrido ? ` · hace ${transcurrido}` : ""}
      </p>
      <Etapas job={job} />
    </div>
  );
}

function RepoFabricaCard({ repo, ahora }: { repo: RepoFabrica; ahora: number }) {
  const job = repo.active;
  const eventos = (job ?? repo.last)?.events ?? [];
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{repo.repo}</h2>
        <Badge variant={job ? "default" : "outline"}>{job ? "Construyendo" : "Inactiva"}</Badge>
      </div>

      {job ? (
        <JobDetalle job={job} ahora={ahora} />
      ) : repo.last ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Último trabajo</p>
          <JobDetalle job={repo.last} ahora={ahora} />
        </div>
      ) : null}

      <div>
        <p className="text-xs font-medium text-muted-foreground">Log corto</p>
        {eventos.length ? (
          <ul className="mt-1 space-y-0.5 text-xs">
            {eventos.map((evento, i) => (
              <li key={`${evento.at}-${i}`} className="text-foreground">
                <span className="text-muted-foreground">
                  {horaDe(evento.at)} · {evento.stage} ·{" "}
                </span>
                {evento.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Sin eventos.</p>
        )}
      </div>

      <div>
        <p className="text-xs font-medium text-muted-foreground">Cola · revisada a las {horaDe(repo.checkedAt)}</p>
        {repo.queue.length ? (
          <ul className="mt-1 space-y-0.5 text-xs text-foreground">
            {repo.queue.map((item) => (
              <li key={item.number}>
                #{item.number} {item.title}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">Cola vacía</p>
        )}
      </div>
    </Card>
  );
}

export function PanelFabrica() {
  const [estado, setEstado] = useState<EstadoGuardado | null>(null);
  const [cargado, setCargado] = useState(false);
  const [falloLectura, setFalloLectura] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());

  const leer = useCallback(async () => {
    try {
      const respuesta = await fetch("/api/admin/fabrica", { cache: "no-store" });
      const datos = (await respuesta.json()) as { ok?: boolean; estado?: EstadoGuardado | null };
      if (!respuesta.ok || !datos.ok) throw new Error("lectura");
      setEstado(datos.estado ?? null);
      setFalloLectura(false);
    } catch {
      setFalloLectura(true);
    } finally {
      setCargado(true);
      setAhora(Date.now());
    }
  }, []);

  useEffect(() => {
    void leer();
  }, [leer]);
  useCadaTantoVisible(leer, CADA_MS);

  if (!cargado) return <p className="text-xs text-muted-foreground">Cargando…</p>;

  const repos = estado?.foto.repos ?? [];
  const aviso = estado ? avisoDatosViejos(Date.parse(estado.receivedAt), repos.some((r) => r.active), ahora) : null;

  return (
    <div className="space-y-3">
      {falloLectura ? <p className="text-xs text-destructive">No se pudo actualizar; se reintenta solo.</p> : null}
      {!estado ? (
        <Card>
          <p className="text-sm text-muted-foreground">Aún no llega información de la fábrica.</p>
        </Card>
      ) : (
        <>
          {aviso ? <Badge variant="destructive">{aviso}</Badge> : null}
          <div className="grid gap-3 lg:grid-cols-2">
            {repos.map((repo) => (
              <RepoFabricaCard key={repo.repo} repo={repo} ahora={ahora} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
