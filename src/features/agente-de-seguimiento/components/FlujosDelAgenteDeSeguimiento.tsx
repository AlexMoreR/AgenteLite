"use client";

import { Trash2Icon } from "lucide-react";
import { useState, useTransition } from "react";

import { guardarFlujosDelAgenteAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

import { FLUJOS_MAXIMOS_POR_ETAPA, normalizarNombre, type FlujoDelCrm, type FlujosPorEtapa } from "../dominio/flujos";
import { ETAPAS, NOMBRE_DE_LA_ETAPA, type Etapa } from "../dominio/tiempos";

/**
 * Los flujos (fotos y videos del CRM) conectados a cada caso: por etapa se agregan y se quitan, varios por caso.
 * Va dentro del modal "Flujos". Regla de diseño: solo etiquetas cortas, lista, selector y botón.
 */
export function FlujosDelAgenteDeSeguimiento({ flujos, disponibles }: { flujos: FlujosPorEtapa; disponibles: FlujoDelCrm[] }) {
  const [actual, setActual] = useState<FlujosPorEtapa>(flujos);
  const [estado, setEstado] = useState<"quieto" | "guardado">("quieto");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  const cambiar = (etapa: Etapa, lista: FlujosPorEtapa[Etapa]) => {
    setEstado("quieto");
    setError(null);
    setActual((previo) => ({ ...previo, [etapa]: lista }));
  };

  const agregar = (etapa: Etapa, id: string) => {
    const flujo = disponibles.find((d) => d.id === id);
    if (!flujo) return;
    cambiar(etapa, [...actual[etapa], { nombre: flujo.nombre, id: flujo.id }]);
  };

  const guardar = () => {
    setError(null);
    empezar(async () => {
      const resultado = await guardarFlujosDelAgenteAction(actual);
      if (resultado.ok) setEstado("guardado");
      else setError(resultado.error);
    });
  };

  return (
    <div className="space-y-4">
      {ETAPAS.map((etapa) => {
        const lista = actual[etapa];
        const libres = disponibles.filter(
          (d) => !lista.some((f) => f.id === d.id || normalizarNombre(f.nombre) === normalizarNombre(d.nombre)),
        );
        return (
          <div key={etapa} className="space-y-2">
            <p className="text-sm font-medium">{NOMBRE_DE_LA_ETAPA[etapa]}</p>
            {lista.length === 0 ? <p className="text-sm text-muted-foreground">Sin flujos</p> : null}
            {lista.map((flujo, indice) => (
              <div key={`${flujo.id ?? flujo.nombre}-${indice}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-words text-sm">{flujo.nombre}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label={`Quitar ${flujo.nombre}`}
                  disabled={pendiente}
                  onClick={() => cambiar(etapa, lista.filter((_, i) => i !== indice))}
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            <NativeSelect
              aria-label={`Agregar flujo a la etapa ${etapa}`}
              className="min-h-11 w-full"
              value=""
              disabled={pendiente || lista.length >= FLUJOS_MAXIMOS_POR_ETAPA || libres.length === 0}
              onChange={(evento) => agregar(etapa, evento.target.value)}
            >
              <NativeSelectOption value="">Agregar flujo</NativeSelectOption>
              {libres.map((flujo) => (
                <NativeSelectOption key={flujo.id} value={flujo.id}>
                  {flujo.nombre}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        );
      })}

      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" className="min-h-11 min-w-11" disabled={pendiente} onClick={guardar}>
          Guardar
        </Button>
        {estado === "guardado" ? <span className="text-xs text-muted-foreground">Guardado</span> : null}
        {error ? <span className="text-xs text-destructive">{error}</span> : null}
      </div>
    </div>
  );
}
