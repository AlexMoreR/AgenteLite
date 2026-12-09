"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, MoreVertical } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { KanbanColumna, KanbanConfig } from "@/lib/kanban-config";

const URL_CONFIG = "/api/cliente/crm/kanban-config";
const MAX_NOMBRE_COLUMNA = 30;

function columnasDeVentas(cfg: KanbanConfig): KanbanColumna[] {
  return cfg.tableros.find((t) => t.id === "ventas")?.columnas ?? [];
}

function soloDigitos(valor: string) {
  return valor.replace(/[^0-9]/g, "");
}

/**
 * Menu de tres puntos del Kanban (solo dueño y administradores).
 * Pestañas "Excluir equipo" y "Columnas" (renombrar, subir/bajar y ocultar). Al guardar manda la configuracion COMPLETA
 * (con los tableros tal como llegaron) para no perder columnas ni tableros de otras partes.
 */
export function KanbanConfigMenu({ config }: { config: KanbanConfig }) {
  const router = useRouter();
  const [abierto, setAbierto] = React.useState(false);
  const [base, setBase] = React.useState<KanbanConfig>(config);
  const [excluirEquipo, setExcluirEquipo] = React.useState(config.excluirEtiquetaEquipo);
  const [numeros, setNumeros] = React.useState<string[]>(config.numerosExcluidos);
  const [columnas, setColumnas] = React.useState<KanbanColumna[]>(columnasDeVentas(config));
  const [nuevo, setNuevo] = React.useState("");
  const [aviso, setAviso] = React.useState("");
  const [error, setError] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  const cargar = React.useCallback((cfg: KanbanConfig) => {
    setBase(cfg);
    setExcluirEquipo(cfg.excluirEtiquetaEquipo);
    setNumeros(cfg.numerosExcluidos);
    setColumnas(columnasDeVentas(cfg));
  }, []);

  const nombreInvalido = (nombre: string) => nombre.trim().length === 0 || nombre.length > MAX_NOMBRE_COLUMNA;
  const hayNombreInvalido = columnas.some((c) => nombreInvalido(c.nombre));
  const cambiarColumna = (indice: number, cambio: Partial<KanbanColumna>) =>
    setColumnas((actual) => actual.map((c, i) => (i === indice ? { ...c, ...cambio } : c)));
  const mover = (indice: number, delta: number) =>
    setColumnas((actual) => {
      const destino = indice + delta;
      if (destino < 0 || destino >= actual.length) return actual;
      const copia = [...actual];
      [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
      return copia;
    });

  const abrir = (valor: boolean) => {
    setAbierto(valor);
    if (!valor) return;
    setNuevo("");
    setAviso("");
    setError("");
    cargar(config);
    // Carga lo guardado; si falla, quedan los datos con que llego la pagina.
    fetch(URL_CONFIG, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.ok && json.config) cargar(json.config as KanbanConfig);
      })
      .catch(() => undefined);
  };

  const agregar = () => {
    const digitos = soloDigitos(nuevo);
    if (digitos.length < 10) {
      setAviso("Escribe un número de teléfono con al menos 10 dígitos.");
      return;
    }
    setAviso("");
    if (!numeros.includes(digitos)) setNumeros((actual) => [...actual, digitos]);
    setNuevo("");
  };

  const guardar = async () => {
    if (hayNombreInvalido) {
      setError(`El nombre de cada columna debe tener entre 1 y ${MAX_NOMBRE_COLUMNA} caracteres.`);
      return;
    }
    setGuardando(true);
    setError("");
    try {
      const res = await fetch(URL_CONFIG, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          excluirEtiquetaEquipo: excluirEquipo,
          numerosExcluidos: numeros,
          // Solo cambian las columnas de «ventas»; los demás tableros quedan como llegaron.
          tableros: base.tableros.map((t) =>
            t.id === "ventas" ? { ...t, columnas: columnas.map((c) => ({ ...c, nombre: c.nombre.trim() })) } : t,
          ),
        }),
      });
      if (!res.ok) {
        setError(
          res.status === 403
            ? "Solo el dueño o un administrador puede cambiar esto."
            : "No se pudo guardar. Inténtalo de nuevo.",
        );
        return;
      }
      toast.success("Quedó guardado");
      setAbierto(false);
      router.refresh();
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-11 w-11 shrink-0 bg-card shadow-xs sm:h-9 sm:w-9"
        aria-label="Configurar el Kanban"
        title="Configurar el Kanban"
        onClick={() => abrir(true)}
      >
        <MoreVertical className="h-4 w-4" />
      </Button>

      <Dialog open={abierto} onOpenChange={abrir}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Configurar el Kanban</DialogTitle>
            <DialogDescription>Lo que escondes aquí sigue en Chats.</DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="equipo">
            <TabsList>
              <TabsTrigger value="equipo">Excluir equipo</TabsTrigger>
              <TabsTrigger value="columnas">Columnas</TabsTrigger>
            </TabsList>
            <TabsContent value="equipo" className="space-y-4 pt-3">
              <label className="flex items-start justify-between gap-3 text-sm">
                <span>Ocultar contactos con etiqueta EQUIPO y números del equipo</span>
                <Switch checked={excluirEquipo} onCheckedChange={setExcluirEquipo} aria-label="Ocultar equipo" />
              </label>

              <div className="space-y-2">
                <p className="text-sm font-medium">Números excluidos</p>
                {numeros.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No hay números excluidos.</p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-y-auto">
                    {numeros.map((numero) => (
                      <li key={numero} className="flex items-center justify-between gap-2 text-sm">
                        <span className="tabular-nums">{numero}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-11 sm:h-8"
                          onClick={() => setNumeros((actual) => actual.filter((n) => n !== numero))}
                        >
                          Quitar
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-2">
                  <Input
                    value={nuevo}
                    inputMode="tel"
                    placeholder="Ej. 3001234567"
                    className="h-11 min-w-0 flex-1 sm:h-9"
                    onChange={(event) => {
                      setNuevo(event.target.value);
                      setAviso("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        agregar();
                      }
                    }}
                  />
                  <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={agregar}>
                    Agregar
                  </Button>
                </div>
                {aviso ? <p className="text-sm text-destructive">{aviso}</p> : null}
              </div>
            </TabsContent>

            <TabsContent value="columnas" className="space-y-2 pt-3">
              <ul className="max-h-80 space-y-3 overflow-y-auto">
                {columnas.map((columna, indice) => (
                  <li key={columna.stage} className="space-y-1">
                    <div className="flex items-center gap-1">
                      <Input
                        value={columna.nombre}
                        aria-label={`Nombre de la columna ${indice + 1}`}
                        aria-invalid={nombreInvalido(columna.nombre)}
                        className="h-11 min-w-0 flex-1 sm:h-9"
                        onChange={(event) => cambiarColumna(indice, { nombre: event.target.value })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                        aria-label="Subir columna"
                        disabled={indice === 0}
                        onClick={() => mover(indice, -1)}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                        aria-label="Bajar columna"
                        disabled={indice === columnas.length - 1}
                        onClick={() => mover(indice, 1)}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                    </div>
                    <label className="flex min-h-11 items-center justify-between gap-3 text-sm text-muted-foreground sm:min-h-0">
                      <span>Ocultar columna</span>
                      <Switch
                        checked={columna.oculta}
                        onCheckedChange={(valor) => cambiarColumna(indice, { oculta: valor })}
                        aria-label={`Ocultar ${columna.nombre}`}
                      />
                    </label>
                    {nombreInvalido(columna.nombre) ? (
                      <p className="text-sm text-destructive">Entre 1 y {MAX_NOMBRE_COLUMNA} caracteres.</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </TabsContent>
          </Tabs>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" className="h-11 sm:h-9" disabled={guardando || hayNombreInvalido} onClick={guardar}>
              {guardando ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
