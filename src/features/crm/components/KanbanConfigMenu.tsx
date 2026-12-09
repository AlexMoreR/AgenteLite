"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MoreVertical } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { KanbanConfig } from "@/lib/kanban-config";

const URL_CONFIG = "/api/cliente/crm/kanban-config";

function soloDigitos(valor: string) {
  return valor.replace(/[^0-9]/g, "");
}

/**
 * Menu de tres puntos del Kanban (solo dueño y administradores).
 * Parte 2: solo la pestaña "Excluir equipo". Al guardar manda la configuracion COMPLETA
 * (con los tableros tal como llegaron) para no perder columnas ni tableros de otras partes.
 */
export function KanbanConfigMenu({ config }: { config: KanbanConfig }) {
  const router = useRouter();
  const [abierto, setAbierto] = React.useState(false);
  const [base, setBase] = React.useState<KanbanConfig>(config);
  const [excluirEquipo, setExcluirEquipo] = React.useState(config.excluirEtiquetaEquipo);
  const [numeros, setNumeros] = React.useState<string[]>(config.numerosExcluidos);
  const [nuevo, setNuevo] = React.useState("");
  const [aviso, setAviso] = React.useState("");
  const [error, setError] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  const cargar = React.useCallback((cfg: KanbanConfig) => {
    setBase(cfg);
    setExcluirEquipo(cfg.excluirEtiquetaEquipo);
    setNumeros(cfg.numerosExcluidos);
  }, []);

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
    setGuardando(true);
    setError("");
    try {
      const res = await fetch(URL_CONFIG, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          excluirEtiquetaEquipo: excluirEquipo,
          numerosExcluidos: numeros,
          tableros: base.tableros,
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
                    placeholder="Número, por ejemplo 3001234567"
                    className="h-11 sm:h-9"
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
          </Tabs>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" className="h-11 sm:h-9" disabled={guardando} onClick={guardar}>
              {guardando ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
