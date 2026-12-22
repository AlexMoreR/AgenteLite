"use client";

import { TrophyIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { cambiarVarianteDelAgenteAction } from "@/app/actions/agente-de-seguimiento-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import {
  TEXTO_MAXIMO_DE_LA_VARIANTE,
  type CambioDeVariantes,
  type Letra,
  type NumerosDeLaVariante,
  type ResultadosDelPaso,
} from "../dominio/variantes";

/**
 * La prueba A/B por paso (22-dic-2026), dentro del modal "Prueba A/B": por cada paso, la A y la B con sus números
 * (% respondió en 24 h y % compró, desde 30 envíos), editar cada guía, declarar ganadora y cargar una retadora.
 * Regla de diseño: cero texto explicativo, solo etiquetas cortas, datos y botones.
 */
export function PruebaABDelAgente({ pasos }: { pasos: ResultadosDelPaso[] }) {
  const [pendiente, empezar] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [guardadoEn, setGuardadoEn] = useState<string | null>(null);

  const cambiar = (cambio: CambioDeVariantes, clave: string) => {
    setError(null);
    setGuardadoEn(null);
    empezar(async () => {
      const resultado = await cambiarVarianteDelAgenteAction(cambio);
      if (resultado.ok) setGuardadoEn(clave);
      else setError(resultado.error);
    });
  };

  const activas = pasos.filter((paso) => paso.variantes.some((v) => v.activa));
  if (activas.length === 0) return <p className="text-sm text-muted-foreground">Sin variantes</p>;

  return (
    <div className="space-y-3">
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {activas.map((paso) => {
        const a = paso.variantes.find((v) => v.activa && v.letra === "A");
        const b = paso.variantes.find((v) => v.activa && v.letra === "B");
        return (
          <Card key={paso.paso} size="sm">
            <CardHeader>
              <CardTitle className="text-sm">{paso.paso}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {a ? (
                <Variante
                  key={a.varianteId}
                  paso={paso.paso}
                  variante={a}
                  ganando={paso.vaGanando === "A"}
                  conRival={Boolean(b)}
                  pendiente={pendiente}
                  guardado={guardadoEn}
                  onCambiar={cambiar}
                />
              ) : null}
              {b ? (
                <Variante
                  key={b.varianteId}
                  paso={paso.paso}
                  variante={b}
                  ganando={paso.vaGanando === "B"}
                  conRival
                  pendiente={pendiente}
                  guardado={guardadoEn}
                  onCambiar={cambiar}
                />
              ) : (
                <Retadora paso={paso.paso} pendiente={pendiente} guardado={guardadoEn} onCambiar={cambiar} />
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function numeros(v: NumerosDeLaVariante): string {
  if (v.porcentajeDeRespuesta === null) return `${v.envios} de 30 envíos`;
  return `${v.porcentajeDeRespuesta} % respondió · ${v.porcentajeDeVenta} % compró · ${v.envios} envíos`;
}

function Variante({
  paso,
  variante,
  ganando,
  conRival,
  pendiente,
  guardado,
  onCambiar,
}: {
  paso: string;
  variante: NumerosDeLaVariante;
  ganando: boolean;
  conRival: boolean;
  pendiente: boolean;
  guardado: string | null;
  onCambiar: (cambio: CambioDeVariantes, clave: string) => void;
}) {
  const letra = (variante.letra ?? "A") as Letra;
  const [texto, setTexto] = useState(variante.texto ?? "");
  const id = `variante-${paso}-${letra}`.replace(/\s+/g, "-");
  const clave = `${paso}|${letra}`;
  const cambiado = texto.trim() !== (variante.texto ?? "").trim();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id} className="text-sm font-semibold">
          {letra}
        </Label>
        <span className="text-xs text-muted-foreground tabular-nums">{numeros(variante)}</span>
        {ganando ? (
          <Badge variant="secondary">
            <TrophyIcon aria-hidden />
            Va ganando
          </Badge>
        ) : null}
      </div>
      <Textarea id={id} value={texto} rows={3} maxLength={TEXTO_MAXIMO_DE_LA_VARIANTE} disabled={pendiente} onChange={(e) => setTexto(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={pendiente || !cambiado || !texto.trim()}
          onClick={() => onCambiar({ accion: "cambiar", paso, letra, texto }, clave)}
        >
          Guardar
        </Button>
        {conRival ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={pendiente}
            onClick={() => onCambiar({ accion: "declarar_ganadora", paso, letra }, clave)}
          >
            Gana {letra}
          </Button>
        ) : null}
        {guardado === clave ? <span className="text-xs text-muted-foreground">Guardado</span> : null}
      </div>
    </div>
  );
}

function Retadora({
  paso,
  pendiente,
  guardado,
  onCambiar,
}: {
  paso: string;
  pendiente: boolean;
  guardado: string | null;
  onCambiar: (cambio: CambioDeVariantes, clave: string) => void;
}) {
  const [texto, setTexto] = useState("");
  const id = `retadora-${paso}`.replace(/\s+/g, "-");
  const clave = `${paso}|B`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-semibold">
        B
      </Label>
      <Textarea id={id} value={texto} rows={3} maxLength={TEXTO_MAXIMO_DE_LA_VARIANTE} disabled={pendiente} onChange={(e) => setTexto(e.target.value)} />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={pendiente || !texto.trim()}
          onClick={() => onCambiar({ accion: "cambiar", paso, letra: "B", texto }, clave)}
        >
          Cargar retadora
        </Button>
        {guardado === clave ? <span className="text-xs text-muted-foreground">Guardado</span> : null}
      </div>
    </div>
  );
}
