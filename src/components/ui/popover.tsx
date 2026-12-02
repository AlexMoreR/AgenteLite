"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";

function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root {...props} />;
}

function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 8,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          // En tema negro toma el color de los menús (antes quedaba blanco con letra blanca).
          // data-slot: el calendario adentro se vuelve transparente en vez de pintar un cuadro negro.
          "z-50 w-72 rounded-2xl border border-[rgba(148,163,184,0.18)] bg-white p-4 text-sm leading-6 text-slate-600 shadow-[0_24px_60px_-36px_rgba(15,23,42,0.35)] outline-none dark:border-border dark:bg-popover dark:text-popover-foreground",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverContent };
