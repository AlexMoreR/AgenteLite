"use client";

import { useState, useTransition } from "react";

import { cambiarInterruptorDelAgenteDeSeguimientoAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Switch } from "@/components/ui/switch";

/** El interruptor del agente de seguimientos. Empieza apagado: con él apagado no sale ningún mensaje. */
export function InterruptorDelAgenteDeSeguimiento({ activo }: { activo: boolean }) {
  const [valor, setValor] = useState(activo);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  const cambiar = (nuevo: boolean) => {
    setError(null);
    empezar(async () => {
      const resultado = await cambiarInterruptorDelAgenteDeSeguimientoAction(nuevo);
      if (resultado.ok) setValor(resultado.activo);
      else setError(resultado.error);
    });
  };

  return (
    <div className="space-y-1">
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>Activo</span>
        <Switch checked={valor} disabled={pendiente} onCheckedChange={cambiar} />
      </label>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
