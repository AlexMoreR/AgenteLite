"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";

import { documentoDeDesarrolloAction, type DesarrolloParaPanel } from "@/app/actions/tablero-ia-features-actions";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { linksDelDesarrollo, seccionesDelDesarrollo } from "../services/documento-de-desarrollo";
import { etiquetaDelRepo } from "../services/tablero-de-features-filtros";
import { NOMBRE_DEL_ESTADO, esEstado } from "../services/reglas";
import { linkDeLaTarjetaEnPantalla } from "./DialogoDeTablero";

/*
  Desarrollos (28-nov-2026): al tocar un desarrollo de la tabla, su DOCUMENTO en un panel a la derecha, como una página:
  el título, sus datos y abajo qué se pidió, el plan y el resultado (lo que ya guarda la tarjeta). Solo lee.
  «Abrir la ficha» lleva a la ficha de siempre, donde están los botones (aprobar, reintentar, historial).
*/

type Estado = { id: string; desarrollo: DesarrolloParaPanel | null; error: string | null };

export function PanelDeDesarrollo({ tarjetaId, alCerrar }: { tarjetaId: string | null; alCerrar: () => void }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const desarrollo = estado && estado.id === tarjetaId ? estado.desarrollo : null;
  const error = estado && estado.id === tarjetaId ? estado.error : null;

  useEffect(() => {
    if (!tarjetaId) return;
    let cancelado = false;
    void documentoDeDesarrolloAction(tarjetaId)
      .catch(() => ({ ok: false as const, error: "No se pudo leer: revisa la conexión." }))
      .then((resultado) => {
        if (cancelado) return;
        setEstado(
          resultado.ok
            ? { id: tarjetaId, desarrollo: resultado.desarrollo, error: null }
            : { id: tarjetaId, desarrollo: null, error: resultado.error },
        );
      });
    return () => {
      cancelado = true;
    };
  }, [tarjetaId]);

  const secciones = desarrollo ? seccionesDelDesarrollo(desarrollo) : [];
  const links = desarrollo ? linksDelDesarrollo(desarrollo.resultado) : [];

  return (
    <Sheet open={tarjetaId !== null} onOpenChange={(abrir) => (abrir ? undefined : alCerrar())}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle className="pr-8 text-2xl leading-tight font-bold">{desarrollo?.titulo ?? "Desarrollo"}</SheetTitle>
          <SheetDescription className="sr-only">Lo que se pidió, el plan y el resultado de este desarrollo</SheetDescription>
          {desarrollo ? (
            <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Código</dt>
              <dd className="tabular-nums">{desarrollo.codigo}</dd>
              <dt className="text-muted-foreground">Estado</dt>
              <dd>{esEstado(desarrollo.estado) ? NOMBRE_DEL_ESTADO[desarrollo.estado] : desarrollo.estado}</dd>
              <dt className="text-muted-foreground">Sistema</dt>
              <dd>{etiquetaDelRepo(desarrollo.repo)}</dd>
              <dt className="text-muted-foreground">Área</dt>
              <dd>{desarrollo.area || "—"}</dd>
            </dl>
          ) : null}
        </SheetHeader>

        {error ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">{error}</p>
        ) : !desarrollo ? (
          <div className="flex justify-center py-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : (
          <div className="space-y-6 px-6 py-5">
            {secciones.map((seccion) => (
              <section key={seccion.titulo}>
                <h3 className="mb-1.5 text-sm font-semibold">{seccion.titulo}</h3>
                <p className={cn("text-[15px] leading-7 whitespace-pre-wrap break-words", seccion.vacia && "text-muted-foreground")}>
                  {seccion.texto}
                </p>
              </section>
            ))}
            <div className="flex flex-wrap gap-2 border-t pt-4">
              {links.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm hover:bg-muted"
                >
                  <ExternalLink className="size-4" />
                  {link.texto}
                </a>
              ))}
              <Button variant="outline" className="h-9" onClick={() => window.location.assign(linkDeLaTarjetaEnPantalla(desarrollo.id))}>
                Abrir la ficha
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
