"use client";

import Link from "next/link";
import { BadgeCheck, Check, ChevronDown, MessageSquareText } from "lucide-react";

import { WhatsAppGlyph } from "@/components/icons/whatsapp-glyph";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type CanalDelMenu = {
  title: string;
  url: string;
  kind?: "general" | "evolution" | "official";
};

const claveDe = (url: string) => new URL(url, "http://localhost").searchParams.get("connection")?.trim() || "";

/**
 * El encabezado de Chats: el título ES el selector, como el de Espacio ("Empresa Magilus ⌄"). Dice
 * "Chats" con Todos y el nombre de la línea con una elegida (Ventas 1, Ventas 2, Admin...); el menú
 * trae Todos y cada línea que esta persona puede ver (Alex, 05-dic-2026). Son los mismos
 * enlaces del submenú de la barra lateral: cambiar acá es lo mismo que tocar la línea allá.
 *
 * Con una sola línea (o ninguna) no hay nada que elegir: queda solo el título.
 */
export function SelectorDeCanal({
  canales,
  claveActual,
}: {
  canales: CanalDelMenu[];
  claveActual: string;
}) {
  if (canales.length < 2) {
    const unico = canales.find((canal) => claveDe(canal.url) === claveActual);
    return <span className="truncate text-base font-medium text-foreground">{unico?.title ?? "Chats"}</span>;
  }

  const actual = canales.find((canal) => claveDe(canal.url) === claveActual) ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex min-h-9 min-w-0 max-w-[60vw] items-center gap-1 rounded-md px-1.5 text-base font-medium text-foreground hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-md"
        aria-label="Elegir la línea de los chats"
      >
        <span className="truncate">{actual?.title ?? "Chats"}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-44">
        <DropdownMenuItem render={<Link href="/cliente/chats" prefetch={false} />}>
          <MessageSquareText />
          <span className="flex-1">Todos</span>
          {actual ? null : <Check className="text-primary" />}
        </DropdownMenuItem>
        {canales.map((canal) => {
          const elegido = actual?.url === canal.url;
          return (
            <DropdownMenuItem key={canal.url} render={<Link href={canal.url} prefetch={false} />}>
              {canal.kind === "official" ? <BadgeCheck /> : canal.kind === "evolution" ? <WhatsAppGlyph /> : <MessageSquareText />}
              <span className="flex-1">{canal.title}</span>
              {elegido ? <Check className="text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
