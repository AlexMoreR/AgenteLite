"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCadaTantoVisible } from "@/hooks/use-cada-tanto-visible";
import type { EstadoGuardado, JobTablero } from "@/lib/factory-status";
import { avisoSinSenal, hayTarjetasActivas } from "@/lib/factory-status-tablero";

import { TarjetaTrabajo } from "./tarjeta-trabajo";

const CADA_MS = 10_000;
const RELOJ_MS = 30_000;

const SIN_TARJETAS: JobTablero[] = [];

// Periodo de lo terminado: lo que está en curso siempre se ve. "Hoy" cuenta desde la medianoche de Colombia.
const PERIODOS = [
  { id: "hoy", texto: "Hoy" },
  { id: "15d", texto: "15 días" },
  { id: "1m", texto: "1 mes" },
] as const;
type Periodo = (typeof PERIODOS)[number]["id"];

function desdeDelPeriodo(periodo: Periodo, ahora: number): number {
  if (periodo === "15d") return ahora - 15 * 86_400_000;
  if (periodo === "1m") return ahora - 30 * 86_400_000;
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(ahora));
  return Date.parse(`${dia}T00:00:00-05:00`);
}

// Una sola lista (pedido de Alexander, 12-dic-2026): el estado va como badge en cada tarjeta.
const VISTAS = [
  { id: "abierto", texto: "Abierto" },
  { id: "activo", texto: "Activo" },
  { id: "cerrado", texto: "Cerrado" },
] as const;
type Vista = (typeof VISTAS)[number]["id"];

function esCerrado(job: JobTablero): boolean {
  return job.column === "terminado" || job.state === "done" || job.state === "stopped";
}

function enVista(job: JobTablero, vista: Vista): boolean {
  if (vista === "activo") return job.state === "active";
  if (vista === "cerrado") return esCerrado(job);
  return !esCerrado(job);
}

function marca(job: JobTablero): number {
  const ms = Date.parse(job.finishedAt ?? job.startedAt ?? "");
  return Number.isNaN(ms) ? 0 : ms;
}

function enPeriodo(job: JobTablero, desde: number): boolean {
  if (job.state === "queued" || job.state === "active") return true;
  const fecha = Date.parse(job.finishedAt ?? job.startedAt ?? "");
  return Number.isNaN(fecha) || fecha >= desde;
}

export function PanelFabrica() {
  const [estado, setEstado] = useState<EstadoGuardado | null>(null);
  const [cargado, setCargado] = useState(false);
  const [falloLectura, setFalloLectura] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
  const [periodo, setPeriodo] = useState<Periodo>("hoy");
  const [vista, setVista] = useState<Vista>("abierto");
  // Evita acumular consultas si una tarda más que el intervalo.
  const leyendo = useRef(false);

  const leer = useCallback(async () => {
    if (leyendo.current) return;
    leyendo.current = true;
    try {
      const respuesta = await fetch("/api/admin/fabrica", { cache: "no-store" });
      const datos = (await respuesta.json()) as { ok?: boolean; estado?: EstadoGuardado | null };
      if (!respuesta.ok || !datos.ok) throw new Error("lectura");
      setEstado(datos.estado ?? null);
      setFalloLectura(false);
    } catch {
      // Se conserva lo último que se mostró.
      setFalloLectura(true);
    } finally {
      leyendo.current = false;
      setCargado(true);
      setAhora(Date.now());
    }
  }, []);

  useEffect(() => {
    void leer();
  }, [leer]);
  useCadaTantoVisible(leer, CADA_MS);
  // Reloj interno: refresca los tiempos de las tarjetas aunque no llegue información nueva.
  useCadaTantoVisible(() => setAhora(Date.now()), RELOJ_MS);

  const jobs = estado?.foto.v === 2 ? estado.foto.jobs : SIN_TARJETAS;
  const desde = desdeDelPeriodo(periodo, ahora);
  const delPeriodo = useMemo(() => jobs.filter((job) => enPeriodo(job, desde)), [jobs, desde]);
  const lista = useMemo(
    () => delPeriodo.filter((job) => enVista(job, vista)).sort((a, b) => marca(b) - marca(a)),
    [delPeriodo, vista],
  );

  if (!cargado) {
    return (
      <div className="flex gap-3 overflow-x-auto" aria-label="Cargando el tablero">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-48 min-w-72 flex-1" />
        ))}
      </div>
    );
  }

  const aviso = estado ? avisoSinSenal(Date.parse(estado.receivedAt), hayTarjetasActivas(jobs), ahora) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-1.5" role="group" aria-label="Estado">
        {VISTAS.map((opcion) => (
          <button
            key={opcion.id}
            type="button"
            onClick={() => setVista(opcion.id)}
            aria-pressed={vista === opcion.id}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              vista === opcion.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {opcion.texto} {delPeriodo.filter((job) => enVista(job, opcion.id)).length}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5" role="group" aria-label="Periodo">
        {PERIODOS.map((opcion) => (
          <button
            key={opcion.id}
            type="button"
            onClick={() => setPeriodo(opcion.id)}
            aria-pressed={periodo === opcion.id}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              periodo === opcion.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {opcion.texto}
          </button>
        ))}
      </div>
      </div>
      {falloLectura ? (
        <p className="text-xs text-muted-foreground">No se pudo actualizar; se muestra lo último y se reintenta solo.</p>
      ) : null}
      {!estado ? (
        <Card>
          <p className="px-(--card-spacing) text-sm text-muted-foreground">Aún no llega información de la fábrica.</p>
        </Card>
      ) : estado.foto.v === 1 ? (
        <Card>
          <p className="px-(--card-spacing) text-sm text-muted-foreground">
            Esperando la nueva versión del envío de la fábrica.
          </p>
        </Card>
      ) : (
        <>
          {aviso ? <Badge variant="destructive">{aviso}</Badge> : null}
          <div className="mx-auto max-w-2xl space-y-2">
            {lista.length ? (
              lista.map((job) => <TarjetaTrabajo key={job.id} job={job} ahora={ahora} />)
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">Sin trabajos.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
