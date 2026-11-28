"use client";

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronLeft, ListFilter, Search, X, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/*
  Los filtros de Desarrollos (28-nov-2026, pedido de Alex, al estilo de las tablas de hoy): un buscador y un botón
  «Filtros» que abre una lista de lo que se puede mirar (con su propio buscador); al elegir uno salen sus valores. Cada
  filtro puesto queda como etiqueta con ✕ al lado del botón. El estado de los filtros lo lleva quien lo usa.
*/

export type AtributoDeFiltro = {
  clave: string;
  nombre: string;
  icono: LucideIcon;
  opciones: { valor: string; nombre: string }[];
};

export function FiltrosDeDesarrollos({
  atributos,
  valores,
  alElegir,
  busqueda,
  alBuscar,
  hayFiltros,
  alLimpiar,
}: {
  atributos: AtributoDeFiltro[];
  /** clave del atributo → valor elegido ("" = sin filtro). */
  valores: Record<string, string>;
  alElegir: (clave: string, valor: string) => void;
  busqueda: string;
  alBuscar: (texto: string) => void;
  hayFiltros: boolean;
  alLimpiar: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [atributo, setAtributo] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const elegido = atributos.find((candidato) => candidato.clave === atributo) ?? null;
  const limpio = texto.trim().toLowerCase();
  const cerrar = () => {
    setAbierto(false);
    setAtributo(null);
    setTexto("");
  };
  const puestos = atributos.filter((candidato) => valores[candidato.clave]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative">
        <span className="sr-only">Buscar un desarrollo</span>
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={busqueda}
          onChange={(evento) => alBuscar(evento.target.value)}
          placeholder="Buscar"
          className="h-7 w-40 pl-7 text-[0.8rem] md:text-[0.8rem]"
        />
      </label>

      <Popover.Root
        open={abierto}
        onOpenChange={(abrir) => {
          if (abrir) setAbierto(true);
          else cerrar();
        }}
      >
        {/* El botón de shadcn, tamaño sm (28 px), como el resto de la app. */}
        <Popover.Trigger render={<Button variant="outline" size="sm" className="data-[popup-open]:bg-muted" />}>
          <ListFilter />
          Filtros
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner className="isolate z-50 outline-none" side="bottom" align="start" sideOffset={6}>
            <Popover.Popup className="w-56 overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none">
              <div className="flex items-center gap-1 border-b px-2">
                {elegido ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAtributo(null);
                      setTexto("");
                    }}
                    className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                    aria-label="Volver"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                ) : null}
                <input
                  autoFocus
                  value={texto}
                  onChange={(evento) => setTexto(evento.target.value)}
                  placeholder={elegido ? `Buscar en ${elegido.nombre.toLowerCase()}…` : "Buscar un filtro…"}
                  aria-label="Buscar un filtro"
                  className="h-8 min-w-0 flex-1 bg-transparent px-1 text-[0.8rem] outline-none placeholder:text-muted-foreground"
                />
              </div>
              <div className="max-h-72 overflow-y-auto p-1">
                {!elegido
                  ? atributos
                      .filter((candidato) => candidato.nombre.toLowerCase().includes(limpio))
                      .map((candidato) => (
                        <button
                          key={candidato.clave}
                          type="button"
                          onClick={() => {
                            setAtributo(candidato.clave);
                            setTexto("");
                          }}
                          className="flex min-h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[0.8rem] hover:bg-muted"
                        >
                          <candidato.icono className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                          {candidato.nombre}
                        </button>
                      ))
                  : elegido.opciones
                      .filter((opcion) => opcion.nombre.toLowerCase().includes(limpio))
                      .map((opcion) => {
                        const activo = valores[elegido.clave] === opcion.valor;
                        return (
                          <button
                            key={opcion.valor}
                            type="button"
                            onClick={() => {
                              alElegir(elegido.clave, activo ? "" : opcion.valor);
                              cerrar();
                            }}
                            className="flex min-h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[0.8rem] hover:bg-muted"
                          >
                            <span className="min-w-0 flex-1 truncate">{opcion.nombre}</span>
                            {activo ? <Check className="size-3.5 shrink-0" /> : null}
                          </button>
                        );
                      })}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      {puestos.map((candidato) => (
        <span key={candidato.clave} className="flex h-7 items-center gap-1 rounded-full border bg-muted/50 pr-1 pl-2.5 text-xs">
          <candidato.icono className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{candidato.nombre}:</span>
          <span className="font-medium">
            {candidato.opciones.find((opcion) => opcion.valor === valores[candidato.clave])?.nombre ?? valores[candidato.clave]}
          </span>
          <button
            type="button"
            onClick={() => alElegir(candidato.clave, "")}
            className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            aria-label={`Quitar el filtro ${candidato.nombre}`}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}

      {hayFiltros ? (
        <Button variant="ghost" size="sm" className="ml-auto" onClick={alLimpiar}>
          Limpiar
        </Button>
      ) : null}
    </div>
  );
}
