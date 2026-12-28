"use client"

import { CircleHelp } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/**
 * El (?) al lado de un título: la explicación se abre al tocarlo y no ocupa la pantalla.
 *
 * Es el ÚNICO lugar para un texto explicativo (Alex, 28-dic-2026; ver docs/diseno.md, regla 3). Uno por
 * tarjeta, junto a su título; nunca uno por campo.
 */
function Ayuda({ titulo, puntos }: { titulo: string; puntos: React.ReactNode[] }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Ayuda: ${titulo}`}
          className="-my-3 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground"
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={16}
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto border-border bg-popover text-popover-foreground"
      >
        <ul className="space-y-2 text-[13px] leading-5 text-muted-foreground">
          {puntos.map((punto, indice) => (
            <li key={indice}>{punto}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

export { Ayuda }
