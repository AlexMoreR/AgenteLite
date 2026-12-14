"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState, useTransition } from "react";

import { guardarTiemposDelAgenteAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

import {
  ETAPAS,
  NOMBRE_DE_LA_ETAPA,
  PERDIDO_DIAS_MAXIMOS,
  TIEMPOS_MAXIMOS_POR_ETAPA,
  erroresDeLosTiempos,
  normalizarTiempos,
  type Etapa,
  type Tiempo,
  type TiemposPorEtapa,
  type Unidad,
} from "../dominio/tiempos";

const UNIDADES: ReadonlyArray<{ valor: Unidad; nombre: string }> = [
  { valor: "min", nombre: "Minutos" },
  { valor: "h", nombre: "Horas" },
  { valor: "d", nombre: "Días" },
];

/** Los tiempos por etapa: lista editable (agregar, quitar, cambiar) y "Perdido a los X días". Solo etiquetas cortas y campos. */
export function TiemposDelAgenteDeSeguimiento({ tiempos }: { tiempos: TiemposPorEtapa }) {
  const [actual, setActual] = useState<TiemposPorEtapa>(tiempos);
  const [estado, setEstado] = useState<"quieto" | "guardado">("quieto");
  const [error, setError] = useState<string | null>(null);
  const [pendiente, empezar] = useTransition();

  const cambiarLista = (etapa: Etapa, lista: Tiempo[]) => {
    setEstado("quieto");
    setActual((previo) => ({ ...previo, etapas: { ...previo.etapas, [etapa]: lista } }));
  };

  const guardar = () => {
    const ordenados = normalizarTiempos(actual);
    const errores = erroresDeLosTiempos(ordenados);
    if (errores.length) {
      setError(errores[0]);
      return;
    }
    setError(null);
    empezar(async () => {
      const resultado = await guardarTiemposDelAgenteAction(ordenados);
      if (resultado.ok) {
        setActual(ordenados);
        setEstado("guardado");
      } else setError(resultado.error);
    });
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Tiempos</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {ETAPAS.map((etapa) => (
          <fieldset key={etapa} className="space-y-2">
            <legend className="text-sm font-medium">{NOMBRE_DE_LA_ETAPA[etapa]}</legend>
            {actual.etapas[etapa].map((tiempo, indice) => (
              <div key={indice} className="flex items-center gap-2">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={999}
                  aria-label="Cantidad"
                  className="min-h-11 w-24"
                  value={Number.isFinite(tiempo.valor) ? tiempo.valor : ""}
                  disabled={pendiente}
                  onChange={(evento) =>
                    cambiarLista(
                      etapa,
                      actual.etapas[etapa].map((t, i) => (i === indice ? { ...t, valor: evento.target.value === "" ? Number.NaN : Number(evento.target.value) } : t)),
                    )
                  }
                />
                <NativeSelect
                  aria-label="Unidad"
                  className="min-h-11"
                  value={tiempo.unidad}
                  disabled={pendiente}
                  onChange={(evento) =>
                    cambiarLista(
                      etapa,
                      actual.etapas[etapa].map((t, i) => (i === indice ? { ...t, unidad: evento.target.value as Unidad } : t)),
                    )
                  }
                >
                  {UNIDADES.map((unidad) => (
                    <NativeSelectOption key={unidad.valor} value={unidad.valor}>
                      {unidad.nombre}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label="Quitar"
                  disabled={pendiente || actual.etapas[etapa].length <= 1}
                  onClick={() =>
                    cambiarLista(
                      etapa,
                      actual.etapas[etapa].filter((_, i) => i !== indice),
                    )
                  }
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
              disabled={pendiente || actual.etapas[etapa].length >= TIEMPOS_MAXIMOS_POR_ETAPA}
              onClick={() => cambiarLista(etapa, [...actual.etapas[etapa], { valor: 1, unidad: "d" }])}
            >
              <PlusIcon data-icon="inline-start" />
              Agregar
            </Button>
          </fieldset>
        ))}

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
            onChange={(evento) => {
              setEstado("quieto");
              setActual((previo) => ({ ...previo, perdidoDias: evento.target.value === "" ? Number.NaN : Number(evento.target.value) }));
            }}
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
      </CardContent>
    </Card>
  );
}
