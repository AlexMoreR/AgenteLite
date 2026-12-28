"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { guardarAsignacion, guardarDatosAntes, type DatosDeAsignacion } from "@/app/actions/asignacion-actions";
import { MINUTOS_PARA_DATOS_MAXIMO, type ConfigDeDatosAntes } from "@/lib/datos-de-cotizacion";
import { Ayuda } from "@/components/ui/ayuda";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { ConfigDeAsignacion } from "@/lib/reparto-cuando-lo-necesita";

/* La explicación de cada interruptor no va en la vista: sale en el (?) de la tarjeta. */
const INTERRUPTORES: Array<{ clave: keyof ConfigDeAsignacion; titulo: string; detalle: string }> = [
  {
    clave: "agentePide",
    titulo: "El agente pide asesora",
    detalle: "El agente pide ayuda o se pausa la IA, haya mandado fotos o no.",
  },
  {
    clave: "clientaPreguntaPlataOEntrega",
    titulo: "La clienta escribe",
    detalle: "Una pregunta, la ciudad, un «sí» o un audio. El mensaje con el que entró no cuenta.",
  },
  {
    clave: "asesoraEscribe",
    titulo: "Una asesora escribe",
    detalle: "Si el chat no tiene asesora, se le queda a la que escribe.",
  },
  {
    clave: "comoAntes",
    titulo: "Al responder la bienvenida",
    detalle: "Se asigna apenas la clienta responde. Prendido, los otros tres no cuentan.",
  },
];

/**
 * Formulario de Equipo > Asignación: los cuatro interruptores, quién está en el reparto de cada línea
 * de ventas y los minutos de la regla de demora. Un solo botón Guardar.
 */
export function AsignacionForm({ datos, datosAntes }: { datos: DatosDeAsignacion; datosAntes: ConfigDeDatosAntes }) {
  const router = useRouter();
  const [pendiente, empezar] = useTransition();
  const [datosActivo, setDatosActivo] = useState(datosAntes.activo);
  const [datosMinutos, setDatosMinutos] = useState(String(datosAntes.minutos));
  const [interruptores, setInterruptores] = useState<ConfigDeAsignacion>(datos.interruptores);
  const [fuera, setFuera] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      datos.lineas.map((linea) => [linea.id, linea.asesoras.filter((a) => !a.enElReparto).map((a) => a.id)]),
    ),
  );
  const [aviso, setAviso] = useState(String(datos.minutosAviso));
  const [reasignar, setReasignar] = useState(String(datos.minutosReasignar));
  const [error, setError] = useState("");

  function cambiarReparto(lineaId: string, asesoraId: string) {
    setFuera((actual) => {
      const lista = actual[lineaId] ?? [];
      return {
        ...actual,
        [lineaId]: lista.includes(asesoraId) ? lista.filter((id) => id !== asesoraId) : [...lista, asesoraId],
      };
    });
  }

  function guardar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setError("");
    empezar(async () => {
      let resultado: Awaited<ReturnType<typeof guardarAsignacion>>;
      try {
        resultado = await guardarAsignacion({
          interruptores,
          lineas: datos.lineas.filter((linea) => !linea.abierta).map((linea) => ({ id: linea.id, fuera: fuera[linea.id] ?? [] })),
          minutosAviso: aviso,
          minutosReasignar: reasignar,
        });
      } catch {
        setError("No se pudo guardar. Intenta de nuevo.");
        return;
      }
      if ("error" in resultado) {
        setError(resultado.error);
        return;
      }
      try {
        const datosGuardados = await guardarDatosAntes({ activo: datosActivo, minutos: datosMinutos });
        if ("error" in datosGuardados) {
          setError(datosGuardados.error);
          return;
        }
      } catch {
        setError("No se pudo guardar. Intenta de nuevo.");
        return;
      }
      toast.success("Asignación guardada");
      router.refresh();
    });
  }

  return (
    <form onSubmit={guardar} className="flex flex-col gap-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center text-sm">
            Cuándo se asigna
            <Ayuda
              titulo="Cuándo se asigna"
              puntos={INTERRUPTORES.map(({ clave, titulo, detalle }) => (
                <span key={clave}>
                  <strong className="font-medium text-foreground">{titulo}:</strong> {detalle}
                </span>
              ))}
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {INTERRUPTORES.map(({ clave, titulo }) => {
            // Con «Al responder la bienvenida» prendido, los otros tres no cuentan: se ven apagados.
            const apagadoPorComoAntes = clave !== "comoAntes" && interruptores.comoAntes;
            return (
              <div key={clave} className="flex min-h-11 items-center justify-between gap-3">
                <Label
                  htmlFor={`asignacion-${clave}`}
                  className={`min-w-0 text-sm leading-snug ${apagadoPorComoAntes ? "text-muted-foreground" : ""}`}
                >
                  {titulo}
                </Label>
                <Switch
                  id={`asignacion-${clave}`}
                  checked={interruptores[clave]}
                  onCheckedChange={(valor) => setInterruptores((actual) => ({ ...actual, [clave]: valor }))}
                  disabled={apagadoPorComoAntes}
                  aria-label={titulo}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="flex h-11 items-center gap-3">
            <Switch
              id="asignacion-datos-antes"
              checked={datosActivo}
              onCheckedChange={setDatosActivo}
              aria-label="Datos antes de la asesora"
            />
            <Label htmlFor="asignacion-datos-antes" className="text-sm leading-snug">
              Datos antes de la asesora
            </Label>
          </div>
          <div className="space-y-1">
            <Label htmlFor="asignacion-datos-minutos">Esperar (min)</Label>
            <Input
              id="asignacion-datos-minutos"
              type="number"
              inputMode="numeric"
              min={1}
              max={MINUTOS_PARA_DATOS_MAXIMO}
              step={1}
              value={datosMinutos}
              onChange={(evento) => setDatosMinutos(evento.target.value)}
              disabled={!datosActivo}
              className="h-11 w-24"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center text-sm">
            Quién está en el reparto
            <Ayuda
              titulo="Quién está en el reparto"
              puntos={[
                "Fuera del reparto no le llegan chats nuevos, pero sigue en la línea y atiende los suyos.",
                "Si una línea queda sin nadie, sus chats nuevos entran sin asesora.",
                "Una línea de «Todo el equipo» no tiene asesoras fijas: su reparto se arma en Conexión.",
              ]}
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {datos.lineas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin líneas de ventas</p>
          ) : (
            datos.lineas.map((linea) => {
              const listaFuera = fuera[linea.id] ?? [];
              const enElReparto = linea.asesoras.filter((a) => !listaFuera.includes(a.id)).length;
              return (
                <div key={linea.id} className="space-y-2">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="break-words">{linea.nombre}</span>
                    {!linea.abierta ? (
                      <Badge variant="secondary">
                        {enElReparto} de {linea.asesoras.length} en el reparto
                      </Badge>
                    ) : (
                      <Badge variant="secondary">Todo el equipo</Badge>
                    )}
                  </p>
                  {linea.abierta ? null : (
                    <>
                      <ul className="space-y-1.5">
                        {linea.asesoras.map((asesora) => {
                          const estaFuera = listaFuera.includes(asesora.id);
                          return (
                            <li key={asesora.id} className="flex items-center justify-between gap-3">
                              <span className="min-w-0 truncate text-sm">{asesora.nombre}</span>
                              <Button
                                type="button"
                                size="sm"
                                variant={estaFuera ? "outline" : "default"}
                                aria-pressed={!estaFuera}
                                aria-label={`${asesora.nombre} en ${linea.nombre}: ${estaFuera ? "fuera del reparto" : "en el reparto"}`}
                                onClick={() => cambiarReparto(linea.id, asesora.id)}
                                className="shrink-0"
                              >
                                {estaFuera ? "Fuera" : "En el reparto"}
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                      {enElReparto === 0 ? (
                        <p className="text-xs text-destructive">Nadie en el reparto</p>
                      ) : null}
                    </>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center text-sm">
            Demora de la asesora
            <Ayuda
              titulo="Demora de la asesora"
              puntos={[
                "Si la asesora no responde, se le avisa y después el chat pasa a otra.",
                "Se prende o se apaga en Equipo.",
              ]}
            />
            <Badge variant={datos.demoraPrendida ? "default" : "secondary"}>
              {datos.demoraPrendida ? "Prendida" : "Apagada"}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="asignacion-minutos-aviso">Avisar a los (min)</Label>
              <Input
                id="asignacion-minutos-aviso"
                type="number"
                inputMode="numeric"
                min={1}
                max={120}
                step={1}
                value={aviso}
                onChange={(evento) => setAviso(evento.target.value)}
                className="w-24"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="asignacion-minutos-reasignar">Pasar a otra a los (min)</Label>
              <Input
                id="asignacion-minutos-reasignar"
                type="number"
                inputMode="numeric"
                min={2}
                max={120}
                step={1}
                value={reasignar}
                onChange={(evento) => setReasignar(evento.target.value)}
                className="w-24"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pendiente}>
          {pendiente ? "Guardando…" : "Guardar"}
        </Button>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
