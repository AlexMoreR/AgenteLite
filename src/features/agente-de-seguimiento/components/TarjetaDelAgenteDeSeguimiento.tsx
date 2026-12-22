"use client";

import { ClockIcon, FilmIcon, MoreHorizontalIcon, NotebookPenIcon, SplitIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import type { FlujoDelCrm, FlujosPorEtapa } from "../dominio/flujos";
import { textoCortoDelHorario, type HorarioDelAgente } from "../dominio/horario";
import type { TiemposPorEtapa } from "../dominio/tiempos";
import type { ResultadosDelPaso } from "../dominio/variantes";
import { FlujosDelAgenteDeSeguimiento } from "./FlujosDelAgenteDeSeguimiento";
import { InstruccionesDelAgenteDeSeguimiento } from "./InstruccionesDelAgenteDeSeguimiento";
import { InterruptorDelAgenteDeSeguimiento } from "./InterruptorDelAgenteDeSeguimiento";
import { PruebaABDelAgente } from "./PruebaABDelAgente";
import { TiemposDelAgenteDeSeguimiento } from "./TiemposDelAgenteDeSeguimiento";

type Modal = "instrucciones" | "tiempos" | "flujos" | "prueba" | null;

/**
 * La tarjeta del agente: el interruptor y los tres puntos con "Instrucciones", "Tiempos" y "Flujos", cada uno en su modal
 * (pedido de Alex del 14-dic-2026: antes eran dos tarjetas sueltas en la pantalla). Debajo del interruptor, el horario en que
 * escribe (20-dic-2026): solo se muestra; se cambia por MCP (cambiar_horario_del_agente_de_seguimientos).
 * "Prueba A/B" (22-dic-2026): la A y la B de cada paso con sus números, ganadora y retadora.
 * El menú es Base UI: las opciones usan onClick (onSelect se ignora).
 */
export function TarjetaDelAgenteDeSeguimiento({
  activo,
  instrucciones,
  tiempos,
  horario,
  flujos,
  flujosDisponibles,
  pruebaAB,
}: {
  activo: boolean;
  instrucciones: string;
  tiempos: TiemposPorEtapa;
  horario: HorarioDelAgente;
  flujos: FlujosPorEtapa;
  flujosDisponibles: FlujoDelCrm[];
  pruebaAB: ResultadosDelPaso[];
}) {
  const [abierto, setAbierto] = useState<Modal>(null);
  const cerrarSi = (abrir: boolean) => {
    if (!abrir) setAbierto(null);
  };

  return (
    <Card size="sm">
      <CardContent className="flex items-center gap-2 text-sm">
        <div className="min-w-0 flex-1 space-y-1">
          <InterruptorDelAgenteDeSeguimiento activo={activo} />
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ClockIcon className="size-3.5 shrink-0" aria-hidden />
            <span>
              <span className="sr-only">Horario: </span>
              {textoCortoDelHorario(horario)}
            </span>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11">
                <MoreHorizontalIcon />
                <span className="sr-only">Opciones del agente</span>
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setAbierto("instrucciones")}>
              <NotebookPenIcon />
              Instrucciones
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setAbierto("tiempos")}>
              <ClockIcon />
              Tiempos
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setAbierto("flujos")}>
              <FilmIcon />
              Flujos
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setAbierto("prueba")}>
              <SplitIcon />
              Prueba A/B
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardContent>

      <Dialog open={abierto === "instrucciones"} onOpenChange={cerrarSi}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Instrucciones</DialogTitle>
          </DialogHeader>
          <InstruccionesDelAgenteDeSeguimiento instrucciones={instrucciones} />
        </DialogContent>
      </Dialog>

      <Dialog open={abierto === "tiempos"} onOpenChange={cerrarSi}>
        <DialogContent className="flex! max-h-[88vh] flex-col sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tiempos</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <TiemposDelAgenteDeSeguimiento tiempos={tiempos} />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={abierto === "flujos"} onOpenChange={cerrarSi}>
        <DialogContent className="flex! max-h-[88vh] flex-col sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Flujos</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <FlujosDelAgenteDeSeguimiento flujos={flujos} disponibles={flujosDisponibles} />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={abierto === "prueba"} onOpenChange={cerrarSi}>
        <DialogContent className="flex! max-h-[88vh] flex-col sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Prueba A/B</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <PruebaABDelAgente pasos={pruebaAB} />
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
