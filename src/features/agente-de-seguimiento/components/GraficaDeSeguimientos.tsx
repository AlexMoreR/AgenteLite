"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

import type { PuntoDelDia } from "../dominio/medicion";

const CONFIG = {
  paraSeguimiento: { label: "Para seguimiento", color: "var(--chart-2)" },
  recuperados: { label: "Recuperados", color: "var(--primary)" },
} satisfies ChartConfig;

/** "2026-12-14" → "14/12". */
const diaCorto = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;

/** Barras por día: a cuántas les tocaba seguimiento y cuántas volvieron a contestar. */
export function GraficaDeSeguimientos({ puntos }: { puntos: PuntoDelDia[] }) {
  const datos = puntos.map((punto) => ({ ...punto, etiqueta: diaCorto(punto.fecha) }));
  return (
    <ChartContainer config={CONFIG} className="aspect-auto h-48 w-full">
      <BarChart data={datos} margin={{ top: 8, right: 0, bottom: 0, left: -20 }} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="etiqueta" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
        <YAxis tickLine={false} axisLine={false} width={40} allowDecimals={false} domain={[0, "auto"]} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="paraSeguimiento" fill="var(--color-paraSeguimiento)" radius={2} isAnimationActive={false} />
        <Bar dataKey="recuperados" fill="var(--color-recuperados)" radius={2} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  );
}
