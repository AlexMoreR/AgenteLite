"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCadaTantoVisible } from "@/hooks/use-cada-tanto-visible";
import type { EstadoGuardado, JobTablero } from "@/lib/factory-status";
import { agruparPorColumna, avisoSinSenal, hayTarjetasActivas } from "@/lib/factory-status-tablero";

import { ColumnaTableroVista } from "./columna-tablero";

const CADA_MS = 10_000;
const RELOJ_MS = 30_000;

const SIN_TARJETAS: JobTablero[] = [];

export function PanelFabrica() {
  const [estado, setEstado] = useState<EstadoGuardado | null>(null);
  const [cargado, setCargado] = useState(false);
  const [falloLectura, setFalloLectura] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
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
  const columnas = useMemo(() => agruparPorColumna(jobs), [jobs]);

  if (!cargado) {
    return (
      <div className="flex gap-3 overflow-x-auto" aria-label="Cargando el tablero">
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-48 min-w-72 flex-1" />
        ))}
      </div>
    );
  }

  const aviso = estado ? avisoSinSenal(Date.parse(estado.receivedAt), hayTarjetasActivas(jobs), ahora) : null;

  return (
    <div className="space-y-3">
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
          <div className="flex gap-3 overflow-x-auto pb-2">
            {columnas.map((columna) => (
              <ColumnaTableroVista key={columna.id} columna={columna} ahora={ahora} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
