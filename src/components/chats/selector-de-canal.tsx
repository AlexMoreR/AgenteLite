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
 * El encabezado de Chats: "Chats" y al lado un selector con Todos y cada línea (Ventas 1, Ventas 2,
 * Admin...) que esta persona puede ver (Alex, 05-dic-2026). Son los mismos enlaces del submenú de la
 * barra lateral, así que cambiar acá es lo mismo que tocar la línea allá.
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
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-base font-medium text-foreground">Chats</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="inline-flex h-8 min-w-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label="Elegir la línea de los chats"
        >
          <span className="truncate">{actual?.title ?? "Todos"}</span>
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
    </div>
  );
}
