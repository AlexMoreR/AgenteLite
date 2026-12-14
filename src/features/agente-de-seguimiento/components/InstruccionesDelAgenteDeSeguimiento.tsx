"use client";

import { useState, useTransition } from "react";

import { guardarInstruccionesDelAgenteAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { INSTRUCCIONES_MAXIMAS } from "../dominio/instrucciones";

/** El cuadro "Instrucciones": texto libre de Alexander. El agente lo lee antes de cada mensaje. Solo etiqueta, campo y botón. */
export function InstruccionesDelAgenteDeSeguimiento({ instrucciones }: { instrucciones: string }) {
  const [texto, setTexto] = useState(instrucciones);
  const [estado, setEstado] = useState<"quieto" | "guardado" | "error">("quieto");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  const guardar = () => {
    setEstado("quieto");
    setError(null);
    empezar(async () => {
      const resultado = await guardarInstruccionesDelAgenteAction(texto);
      if (resultado.ok) setEstado("guardado");
      else {
        setEstado("error");
        setError(resultado.error);
      }
    });
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="instrucciones-del-agente" className="sr-only">
        Instrucciones
      </Label>
      <Textarea
        id="instrucciones-del-agente"
        value={texto}
        maxLength={INSTRUCCIONES_MAXIMAS}
        rows={6}
        disabled={pendiente}
        onChange={(evento) => {
          setTexto(evento.target.value);
          setEstado("quieto");
        }}
      />
      <div className="flex items-center gap-3">
        <Button type="button" className="min-h-11 min-w-11" disabled={pendiente} onClick={guardar}>
          Guardar
        </Button>
        {estado === "guardado" ? <span className="text-xs text-muted-foreground">Guardado</span> : null}
        {error ? <span className="text-xs text-destructive">{error}</span> : null}
      </div>
    </div>
  );
}
