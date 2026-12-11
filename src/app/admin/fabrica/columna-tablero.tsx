import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ColumnaTablero } from "@/lib/factory-status-tablero";

import { TarjetaTrabajo } from "./tarjeta-trabajo";

export function ColumnaTableroVista({ columna, ahora }: { columna: ColumnaTablero; ahora: number }) {
  const urgente = columna.id === "necesita_humano";
  const apagada = columna.id === "terminado";
  return (
    <section
      aria-label={columna.titulo}
      className={cn(
        "flex min-w-72 flex-1 flex-col gap-2 rounded-xl border p-2",
        urgente && "border-destructive/40 bg-destructive/10",
        apagada && "border-border bg-muted opacity-70",
        !urgente && !apagada && "border-border bg-card/50",
      )}
    >
      <header className="flex items-center justify-between gap-2 px-1">
        <h2 className={cn("text-sm font-semibold", urgente ? "text-destructive" : apagada ? "text-muted-foreground" : "text-foreground")}>
          {columna.titulo}
        </h2>
        <Badge variant={urgente ? "destructive" : "secondary"}>{columna.cantidad}</Badge>
      </header>
      {columna.tarjetas.length ? (
        columna.tarjetas.map((job) => <TarjetaTrabajo key={job.id} job={job} ahora={ahora} />)
      ) : (
        <p className="px-1 py-2 text-xs text-muted-foreground">Sin tarjetas</p>
      )}
    </section>
  );
}
