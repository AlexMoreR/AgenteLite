"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, MoreVertical, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { KanbanColumna, KanbanConfig, KanbanTablero } from "@/lib/kanban-config";

const URL_CONFIG = "/api/cliente/crm/kanban-config";
const MAX_NOMBRE_COLUMNA = 30;
const MAX_NOMBRE_TABLERO = 60;
const MAX_TABLEROS = 20;

type Etiqueta = { id: string; name: string };

function idNuevo() {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function soloDigitos(valor: string) {
  return valor.replace(/[^0-9]/g, "");
}

/**
 * Menu de tres puntos del Kanban (solo dueño y administradores).
 * Pestañas "Excluir equipo", "Columnas" (del tablero elegido: renombrar, subir/bajar y ocultar) y "Tableros"
 * (crear con etiqueta opcional, renombrar y borrar; «ventas» no se borra). Al guardar manda la configuracion COMPLETA.
 */
export function KanbanConfigMenu({ config }: { config: KanbanConfig }) {
  const router = useRouter();
  const [abierto, setAbierto] = React.useState(false);
  const [excluirEquipo, setExcluirEquipo] = React.useState(config.excluirEtiquetaEquipo);
  const [numeros, setNumeros] = React.useState<string[]>(config.numerosExcluidos);
  const [tableros, setTableros] = React.useState<KanbanTablero[]>(config.tableros);
  const [idColumnas, setIdColumnas] = React.useState("ventas");
  const [etiquetas, setEtiquetas] = React.useState<Etiqueta[]>([]);
  const [nombreTablero, setNombreTablero] = React.useState("");
  const [etiquetaTablero, setEtiquetaTablero] = React.useState("");
  const [nuevo, setNuevo] = React.useState("");
  const [aviso, setAviso] = React.useState("");
  const [error, setError] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  const cargar = React.useCallback((cfg: KanbanConfig) => {
    setTableros(cfg.tableros);
    setIdColumnas((actual) => (cfg.tableros.some((t) => t.id === actual) ? actual : "ventas"));
    setExcluirEquipo(cfg.excluirEtiquetaEquipo);
    setNumeros(cfg.numerosExcluidos);
  }, []);

  const tableroDeColumnas = tableros.find((t) => t.id === idColumnas) ?? tableros[0];
  const columnas: KanbanColumna[] = tableroDeColumnas?.columnas ?? [];
  const setColumnas = (cambio: (actual: KanbanColumna[]) => KanbanColumna[]) =>
    setTableros((lista) => lista.map((t) => (t.id === tableroDeColumnas?.id ? { ...t, columnas: cambio(t.columnas) } : t)));
  const nombreTableroInvalido = (nombre: string) => nombre.trim().length === 0 || nombre.length > MAX_NOMBRE_TABLERO;
  const hayTableroInvalido = tableros.some((t) => nombreTableroInvalido(t.nombre));
  // Sin la lista cargada no se sabe el nombre: no se acusa de «borrada» una etiqueta que quizá existe.
  const textoDeEtiqueta = (id: string) => {
    if (etiquetas.length === 0) return "Solo clientas con una etiqueta.";
    const nombre = etiquetas.find((e) => e.id === id)?.name;
    // Con la lista completa (menos de 200) una etiqueta ausente ya no existe; con 200 puede estar mas alla del tope.
    if (nombre) return `Solo clientas con la etiqueta ${nombre}.`;
    return etiquetas.length >= 200 ? "Solo clientas con una etiqueta." : "Su etiqueta ya no existe: no muestra clientas.";
  };

  const crearTablero = () => {
    const nombre = nombreTablero.trim();
    if (!nombre) {
      setAviso("Escribe el nombre del tablero.");
      return;
    }
    if (tableros.length >= MAX_TABLEROS) {
      setAviso(`Máximo ${MAX_TABLEROS} tableros.`);
      return;
    }
    const ventas = tableros.find((t) => t.id === "ventas");
    setAviso("");
    setTableros((lista) => [
      ...lista,
      {
        id: idNuevo(),
        nombre: nombre.slice(0, MAX_NOMBRE_TABLERO),
        etiquetaId: etiquetaTablero || null,
        // Las columnas se copian de Ventas.
        columnas: (ventas?.columnas ?? []).map((c) => ({ ...c })),
      },
    ]);
    setNombreTablero("");
    setEtiquetaTablero("");
  };

  const nombreInvalido = (nombre: string) => nombre.trim().length === 0 || nombre.length > MAX_NOMBRE_COLUMNA;
  const hayNombreInvalido = tableros.some((t) => t.columnas.some((c) => nombreInvalido(c.nombre)));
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
    setNombreTablero("");
    setEtiquetaTablero("");
    setAviso("");
    setError("");
    cargar(config);
    // Carga lo guardado; si falla, quedan los datos con que llego la pagina.
    fetch(URL_CONFIG, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.ok && json.config) cargar(json.config as KanbanConfig);
        if (json?.ok && Array.isArray(json.etiquetas)) setEtiquetas(json.etiquetas as Etiqueta[]);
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
    if (hayTableroInvalido) {
      setError(`El nombre de cada tablero debe tener entre 1 y ${MAX_NOMBRE_TABLERO} caracteres.`);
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
          tableros: tableros.map((t) => ({
            ...t,
            nombre: t.nombre.trim(),
            columnas: t.columnas.map((c) => ({ ...c, nombre: c.nombre.trim() })),
          })),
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
              <TabsTrigger value="tableros">Tableros</TabsTrigger>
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
              {tableros.length > 1 ? (
                <NativeSelect
                  value={tableroDeColumnas?.id ?? "ventas"}
                  aria-label="Tablero a editar"
                  onChange={(evento) => setIdColumnas(evento.target.value)}
                  className="h-11 w-full [&_select]:h-11 sm:h-9 sm:[&_select]:h-9"
                >
                  {tableros.map((t) => (
                    <NativeSelectOption key={t.id} value={t.id}>
                      {t.nombre}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : null}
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

            <TabsContent value="tableros" className="space-y-4 pt-3">
              <ul className="max-h-60 space-y-3 overflow-y-auto">
                {tableros.map((t, indice) => (
                  <li key={t.id} className="space-y-1">
                    <div className="flex items-center gap-1">
                      <Input
                        value={t.nombre}
                        aria-label={`Nombre del tablero ${indice + 1}`}
                        aria-invalid={nombreTableroInvalido(t.nombre)}
                        className="h-11 min-w-0 flex-1 sm:h-9"
                        onChange={(event) =>
                          setTableros((lista) => lista.map((x) => (x.id === t.id ? { ...x, nombre: event.target.value } : x)))
                        }
                      />
                      {t.id !== "ventas" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                          aria-label={`Borrar el tablero ${t.nombre}`}
                          onClick={() => {
                            setTableros((lista) => lista.filter((x) => x.id !== t.id));
                            setIdColumnas((actual) => (actual === t.id ? "ventas" : actual));
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {t.id === "ventas"
                        ? "Todas las clientas."
                        : t.etiquetaId
                          ? textoDeEtiqueta(t.etiquetaId)
                          : "Todas las clientas."}
                    </p>
                    {nombreTableroInvalido(t.nombre) ? (
                      <p className="text-sm text-destructive">Entre 1 y {MAX_NOMBRE_TABLERO} caracteres.</p>
                    ) : null}
                  </li>
                ))}
              </ul>

              <div className="space-y-2 border-t pt-3">
                <p className="text-sm font-medium">Nuevo tablero</p>
                <Input
                  value={nombreTablero}
                  placeholder="Nombre (ej. Postventa)"
                  aria-label="Nombre del tablero nuevo"
                  className="h-11 w-full sm:h-9"
                  onChange={(event) => {
                    setNombreTablero(event.target.value);
                    setAviso("");
                  }}
                />
                <NativeSelect
                  value={etiquetaTablero}
                  aria-label="Etiqueta del tablero nuevo"
                  onChange={(evento) => setEtiquetaTablero(evento.target.value)}
                  className="h-11 w-full [&_select]:h-11 sm:h-9 sm:[&_select]:h-9"
                >
                  <NativeSelectOption value="">Sin etiqueta (todas las clientas)</NativeSelectOption>
                  {etiquetas.map((e) => (
                    <NativeSelectOption key={e.id} value={e.id}>
                      {e.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <p className="text-sm text-muted-foreground">Las columnas se copian de Ventas.</p>
                <Button type="button" variant="outline" className="h-11 w-full sm:h-9 sm:w-auto" onClick={crearTablero}>
                  Crear tablero
                </Button>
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
            <Button type="button" className="h-11 sm:h-9" disabled={guardando || hayNombreInvalido || hayTableroInvalido} onClick={guardar}>
              {guardando ? "Guardando…" : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
