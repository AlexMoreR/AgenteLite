"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState, useTransition } from "react";

import { guardarTiemposDelAgenteAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

import {
  PERDIDO_DIAS_MAXIMOS,
  TIEMPOS_INICIALES,
  TIEMPOS_MAXIMOS_POR_ETAPA,
  armarTiempos,
  erroresDeLosEditables,
  separarTiempos,
  type Tiempo,
  type TiemposEditables,
  type TiemposPorEtapa,
  type Unidad,
} from "../dominio/tiempos";

const UNIDADES: ReadonlyArray<{ valor: Unidad; nombre: string }> = [
  { valor: "min", nombre: "Minutos" },
  { valor: "h", nombre: "Horas" },
  { valor: "d", nombre: "Días" },
];

const numeroDelCampo = (texto: string) => (texto === "" ? Number.NaN : Number(texto));

/** Cantidad + unidad de un tiempo. */
function CampoDeTiempo({ tiempo, etiqueta, deshabilitado, cambiar }: { tiempo: Tiempo; etiqueta: string; deshabilitado: boolean; cambiar: (t: Tiempo) => void }) {
  return (
    <>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={999}
        aria-label={`${etiqueta}: cantidad`}
        className="min-h-11 w-24"
        value={Number.isFinite(tiempo.valor) ? tiempo.valor : ""}
        disabled={deshabilitado}
        onChange={(evento) => cambiar({ ...tiempo, valor: numeroDelCampo(evento.target.value) })}
      />
      <NativeSelect
        aria-label={`${etiqueta}: unidad`}
        className="min-h-11"
        value={tiempo.unidad}
        disabled={deshabilitado}
        onChange={(evento) => cambiar({ ...tiempo, unidad: evento.target.value as Unidad })}
      >
        {UNIDADES.map((unidad) => (
          <NativeSelectOption key={unidad.valor} value={unidad.valor}>
            {unidad.nombre}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </>
  );
}

/**
 * El primer seguimiento por grupo (solo bienvenida / venía conversando, que también vale para cotización), la lista de
 * después (igual para todas: agregar, quitar, cambiar) y "Perdido a los X días". Va dentro del modal "Tiempos".
 */
export function TiemposDelAgenteDeSeguimiento({ tiempos }: { tiempos: TiemposPorEtapa }) {
  const [actual, setActual] = useState<TiemposEditables>(() => separarTiempos(tiempos) ?? (separarTiempos(TIEMPOS_INICIALES) as TiemposEditables));
  const [estado, setEstado] = useState<"quieto" | "guardado">("quieto");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  const cambiar = (parte: Partial<TiemposEditables>) => {
    setEstado("quieto");
    setActual((previo) => ({ ...previo, ...parte }));
  };
  const despues = actual.despues;

  const guardar = () => {
    const errores = erroresDeLosEditables(actual);
    if (errores.length) {
      setError(errores[0]);
      return;
    }
    setError(null);
    const armados = armarTiempos(actual);
    empezar(async () => {
      const resultado = await guardarTiemposDelAgenteAction(armados);
      if (resultado.ok) {
        setActual(separarTiempos(armados) ?? actual);
        setEstado("guardado");
      } else setError(resultado.error);
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">Primer seguimiento</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-28 text-sm">Solo bienvenida</span>
          <CampoDeTiempo tiempo={actual.primeroBienvenida} etiqueta="Solo bienvenida" deshabilitado={pendiente} cambiar={(t) => cambiar({ primeroBienvenida: t })} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-28 text-sm">Conversando</span>
          <CampoDeTiempo tiempo={actual.primeroConversando} etiqueta="Conversando" deshabilitado={pendiente} cambiar={(t) => cambiar({ primeroConversando: t })} />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Después</p>
        {despues.map((tiempo, indice) => (
          <div key={indice} className="flex items-center gap-2">
            <CampoDeTiempo
              tiempo={tiempo}
              etiqueta={`Después ${indice + 1}`}
              deshabilitado={pendiente}
              cambiar={(t) => cambiar({ despues: despues.map((d, i) => (i === indice ? t : d)) })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              aria-label="Quitar"
              disabled={pendiente}
              onClick={() => cambiar({ despues: despues.filter((_, i) => i !== indice) })}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          disabled={pendiente || despues.length + 1 >= TIEMPOS_MAXIMOS_POR_ETAPA}
          onClick={() => cambiar({ despues: [...despues, { valor: 1, unidad: "d" }] })}
        >
          <PlusIcon data-icon="inline-start" />
          Agregar
        </Button>
      </div>

      <div className="flex items-center gap-2">
        <Label htmlFor="perdido-dias">Perdido a los</Label>
        <Input
          id="perdido-dias"
          type="number"
          inputMode="numeric"
          min={1}
          max={PERDIDO_DIAS_MAXIMOS}
          className="min-h-11 w-24"
          value={Number.isFinite(actual.perdidoDias) ? actual.perdidoDias : ""}
          disabled={pendiente}
          onChange={(evento) => cambiar({ perdidoDias: numeroDelCampo(evento.target.value) })}
        />
        <span className="text-sm">días</span>
      </div>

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
