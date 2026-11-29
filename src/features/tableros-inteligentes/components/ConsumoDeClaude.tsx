"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { anotarConsumoAManoAction, leerConsumoSemanaAction, type ConsumoSemanaVista } from "@/app/actions/consumo-claude-actions";

import { semanaBogota } from "../services/reglas-consumo-claude";

/*
  "Consumo de la semana" (T-587, parte 3): cuánto costó cada pieza (estimado, no es un cobro), qué parte del total es,
  corridas y reintentos; un formulario para anotar a mano lo que no se mide solo; y el % de uso hora por hora.
*/

const SEMANAS_ATRAS = 8;
const TIPOS = [
  { valor: "rutina", texto: "Rutina", pideNombre: "Nombre de la rutina" },
  { valor: "coach", texto: "Coach", pideNombre: null },
  { valor: "agente", texto: "Agente de área", pideNombre: "Área del agente" },
  { valor: "conversaciones-alexander", texto: "Conversaciones de Alexander", pideNombre: null },
] as const;

const usd = (n: number) => `US$ ${n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const textoDeSemana = (lunes: string, i: number) => (i === 0 ? "Esta semana" : `Semana del ${lunes.slice(8, 10)}/${lunes.slice(5, 7)}`);
const horaCorta = (hora: string) => `${hora.slice(8, 10)}/${hora.slice(5, 7)} ${hora.slice(11, 13)}:00`;

export function ConsumoDeClaude() {
  const semanas = useMemo(() => {
    const ahora = Date.now();
    return Array.from({ length: SEMANAS_ATRAS }, (_, i) => semanaBogota(new Date(ahora - i * 7 * 86_400_000)));
  }, []);
  const [semana, setSemana] = useState(semanas[0].lunes);
  const [consumo, setConsumo] = useState<ConsumoSemanaVista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, guardar] = useTransition();
  const [tipo, setTipo] = useState<(typeof TIPOS)[number]["valor"]>("rutina");
  const [nombre, setNombre] = useState("");
  const [semanaForm, setSemanaForm] = useState(semanas[0].lunes);
  const [modo, setModo] = useState<"costo" | "porcentaje">("costo");
  const [monto, setMonto] = useState("");
  const [errorDelForm, setErrorDelForm] = useState<string | null>(null);
  // La última semana pedida: una respuesta lenta de otra semana no pisa a la actual.
  const pedida = useRef(semana);

  const cargar = useCallback(async (lunes: string) => {
    pedida.current = lunes;
    setCargando(true);
    const r = await leerConsumoSemanaAction(lunes);
    if (pedida.current !== lunes) return;
    if (r.ok) {
      setConsumo(r.consumo);
      setError(null);
    } else setError(r.error);
    setCargando(false);
  }, []);

  useEffect(() => {
    void cargar(semana);
  }, [semana, cargar]);

  const tipoActual = TIPOS.find((t) => t.valor === tipo) ?? TIPOS[0];
  const enviar = (evento: React.FormEvent) => {
    evento.preventDefault();
    const limpio = nombre.trim();
    if (tipoActual.pideNombre && !limpio) return void toast.error(`Escribe: ${tipoActual.pideNombre.toLowerCase()}.`);
    const pieza = tipo === "rutina" || tipo === "agente" ? `${tipo === "rutina" ? "rutina" : "agente"}:${limpio}` : tipo;
    setErrorDelForm(null);
    guardar(async () => {
      const r = await anotarConsumoAManoAction({ pieza, semana: semanaForm, ...(modo === "costo" ? { costoUsd: monto } : { porcentaje: monto }) });
      if (r.ok) {
        const i = semanas.findIndex((x) => x.lunes === semanaForm);
        toast.success(`Anotado: ${usd(r.costoUsd)} (${textoDeSemana(semanaForm, i).toLowerCase()})`);
        setMonto("");
        setSemana(semanaForm);
        await cargar(semanaForm);
      } else {
        setErrorDelForm(r.error);
        toast.error(r.error);
      }
    });
  };

  const historial = consumo?.historial ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Semana</span>
          <NativeSelect size="sm" value={semana} onChange={(e) => setSemana(e.target.value)} aria-label="Semana del consumo">
            {semanas.map((s, i) => (
              <NativeSelectOption key={s.lunes} value={s.lunes}>
                {textoDeSemana(s.lunes, i)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {cargando ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Cargando" /> : null}
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/10 px-3 py-2 text-sm">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" disabled={cargando} onClick={() => void cargar(semana)}>
            Reintentar
          </Button>
        </div>
      ) : null}

      {consumo && !error ? (
        consumo.piezas.length ? (
          <div className={`rounded-xl border bg-card ${cargando ? "opacity-60" : ""}`} aria-busy={cargando}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pieza</TableHead>
                  <TableHead className="text-right">Costo estimado</TableHead>
                  <TableHead className="text-right">% del total</TableHead>
                  <TableHead className="text-right">Corridas</TableHead>
                  <TableHead className="text-right">En reintentos</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {consumo.piezas.map((p) => (
                  <TableRow key={p.pieza}>
                    <TableCell>
                      {p.pieza}
                      {p.aMano ? <span className="ml-2 rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground">a mano</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{usd(p.costoUsd)}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.porcentaje} %</TableCell>
                    <TableCell className="text-right tabular-nums">{p.corridas}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.reintentos ? `${usd(p.reintentosUsd)} (${p.reintentos})` : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">Total {usd(consumo.totalUsd)}. El costo es una estimación, no un cobro.</p>
          </div>
        ) : (
          <p className="rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground">Esta semana todavía no hay consumo guardado.</p>
        )
      ) : null}

      <form onSubmit={enviar} className="space-y-2 rounded-xl border bg-card px-3 py-2 text-sm">
        <p className="font-medium">Anotar a mano</p>
        <p className="text-xs text-muted-foreground">Las rutinas, el Coach, los agentes de área y tus conversaciones no se miden solos.</p>
        {modo === "porcentaje" ? <p className="text-xs text-muted-foreground">El % se pasa a dólares con lo medido de esa semana; si no hay nada medido, anota dólares.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1">
            <span className="block text-muted-foreground">Pieza</span>
            <NativeSelect size="sm" value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} aria-label="Tipo de pieza">
              {TIPOS.map((t) => (
                <NativeSelectOption key={t.valor} value={t.valor}>
                  {t.texto}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          {tipoActual.pideNombre ? (
            <label className="space-y-1">
              <span className="block text-muted-foreground">{tipoActual.pideNombre}</span>
              <Input value={nombre} maxLength={80} onChange={(e) => setNombre(e.target.value)} className="w-44" />
            </label>
          ) : null}
          <label className="space-y-1">
            <span className="block text-muted-foreground">Semana</span>
            <NativeSelect size="sm" value={semanaForm} onChange={(e) => setSemanaForm(e.target.value)} aria-label="Semana a anotar">
              {semanas.map((s, i) => (
                <NativeSelectOption key={s.lunes} value={s.lunes}>
                  {textoDeSemana(s.lunes, i)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className="space-y-1">
            <span className="block text-muted-foreground">Anotar en</span>
            <NativeSelect size="sm" value={modo} onChange={(e) => setModo(e.target.value as typeof modo)} aria-label="Dólares o porcentaje">
              <NativeSelectOption value="costo">Dólares</NativeSelectOption>
              <NativeSelectOption value="porcentaje">% de uso</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="space-y-1">
            <span className="block text-muted-foreground">{modo === "costo" ? "Costo (US$)" : "% de uso"}</span>
            <Input type="number" inputMode="decimal" min="0" step="any" value={monto} onChange={(e) => setMonto(e.target.value)} className="w-28" required />
          </label>
          <Button type="submit" size="sm" disabled={guardando}>
            {guardando ? <Loader2 className="size-4 animate-spin" /> : null}
            Anotar
          </Button>
        </div>
        {errorDelForm ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {errorDelForm}
          </p>
        ) : null}
      </form>

      <div className="space-y-1">
        <h3 className="text-xs font-semibold text-muted-foreground">% de uso, hora por hora</h3>
        {historial.length ? (
          <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl border bg-card px-3 py-2 text-sm">
            {[...historial].reverse().map((h) => (
              <li key={h.hora} className="flex items-center gap-2">
                <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{horaCorta(h.hora)}</span>
                <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" role="presentation">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.max(2, Math.min(100, h.semanaPct ?? 0))}%` }} />
                </div>
                <span className="w-24 shrink-0 text-right text-xs tabular-nums">
                  {h.semanaPct == null ? "semana —" : `semana ${h.semanaPct} %`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground">Todavía no hay uso guardado en esta semana.</p>
        )}
      </div>
    </div>
  );
}
