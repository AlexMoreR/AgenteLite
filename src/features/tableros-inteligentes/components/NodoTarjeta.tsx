"use client";

import { memo, useRef } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

import { cn } from "@/lib/utils";
import { ANCHO_CENTRO, ANCHO_TARJETA } from "../services/disposicion";
import type { Contadores } from "../services/niveles";
import { colorDeTipoValido, inicialDeLaPersona } from "../services/reglas";
import { NOMBRE_DE_PRIORIDAD, type Prioridad } from "../services/reglas-trabajador";
import { COLOR_DE_PRIORIDAD, COLOR_ESPERANDO_RESPUESTA } from "./colores";
import { IconoDeTipo } from "./IconoDeTipo";
import { esTipoBaseDeDatos } from "../services/reglas-base-de-datos";

export type DatosNodoTarjeta = {
  titulo: string;
  /** Código corto ("T-123"); vacío o ausente si la tarjeta no tiene número. */
  codigo?: string;
  /** Cuántas hijas (no borradas) tiene: si tiene, tocarla entra a su nivel. */
  hijas: number;
  /** Ella y toda su descendencia (services/niveles.ts, contadoresRecursivos). */
  contadores: Contadores;
  /** Es la tarjeta del nivel actual (la del centro): tocarla abre su ficha. */
  esNivel: boolean;
  atenuado: boolean;
  /** El nombre de su responsable (se dibuja su inicial en un circulito); null si no tiene. */
  responsable: string | null;
  /** Color (hex), ícono y nombre de su tipo: pintan la tarjeta. */
  colorTipo: string | null;
  iconoTipo: string | null;
  nombreTipo: string | null;
  /** Abre la ficha sin entrar (mantener presionada una tarjeta con hijas). */
  alAbrirFicha: () => void;
  /** La prioridad (21-nov-2026): Urgente, Alta y Baja llevan etiqueta de color; Media (o sin dato) no. */
  prioridad?: Prioridad;
  /** La pregunta previa del Coordinador sin contestar, en una línea (29-nov-2026); ausente o null si no espera respuesta. */
  preguntaPrevia?: string | null;
};

export type NodoDeTarjeta = Node<DatosNodoTarjeta, "tarjeta">;

const ESPERA_PRESIONADO = 500;
const TOLERANCIA_MOVIMIENTO = 8;

/** Las líneas de contadores: "76 te toca · 1 en curso" y "21 siguen"; "sin tareas" si todo es 0. */
export function lineasDeContadores({ teToca, enCurso, siguen, hecho }: Contadores): string[] {
  const primera = [teToca ? `${teToca} te toca` : null, enCurso ? `${enCurso} en curso` : null].filter(Boolean).join(" · ");
  const segunda = siguen ? `${siguen} ${siguen === 1 ? "sigue" : "siguen"}` : "";
  const lineas = [primera, segunda].filter(Boolean);
  if (lineas.length) return lineas;
  return [hecho ? `${hecho} ${hecho === 1 ? "hecha" : "hechas"}` : "sin tareas"];
}

/**
 * Una tarjeta en el mapa como ETIQUETA de solo texto, al estilo del tablero "Tareas Magilus": el
 * nombre en negrita (hasta 3 líneas; entero al pasar el mouse) y debajo los contadores que no son cero. Fondo blanco y borde gris suave; el color del tipo va
 * solo en el ícono; si tiene algo que "te toca", todo el borde es rojo. La del centro (el nivel actual) es más grande, con borde grueso y sombra. Ancho según el texto, sin pasar de las medidas de services/disposicion.ts.
 * Mantener presionada una con hijas abre su ficha sin entrar.
 */
function NodoTarjetaBase({ data, selected }: NodeProps<NodoDeTarjeta>) {
  // Una base de datos (28-nov-2026) no tiene tareas: dice lo que es.
  const lineas = esTipoBaseDeDatos(data.nombreTipo) ? ["base de datos"] : lineasDeContadores(data.contadores);
  const teToca = data.contadores.teToca > 0;
  const centro = data.esNivel;
  const colorTipo = colorDeTipoValido(data.colorTipo);

  // Mantener presionado: abre la ficha y se come el toque que viene después (no entra).
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inicio = useRef<{ x: number; y: number } | null>(null);
  const disparado = useRef(false);
  const cancelar = () => {
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = null;
    inicio.current = null;
  };

  return (
    <div
      style={{
        maxWidth: centro ? ANCHO_CENTRO : ANCHO_TARJETA,
        minWidth: centro ? 120 : 90,
      }}
      // 27-oct-2026 (decisión del dueño): todas las tarjetas en blanco con borde gris suave; el color del tipo va
      // solo en el ícono; "te toca" vuelve a ser el contorno rojo de toda la tarjeta.
      className={cn(
        "relative flex w-max select-none flex-col items-center justify-center overflow-hidden rounded-md border bg-white text-center leading-tight text-zinc-900 transition-opacity [-webkit-touch-callout:none] dark:bg-zinc-900 dark:text-zinc-100",
        centro ? "min-h-14 gap-0.5 border-2 px-4 py-2 shadow-md" : "min-h-11 px-2.5 py-1.5",
        teToca
          ? "border-rose-500 dark:border-rose-500"
          : centro
            ? "border-zinc-300 dark:border-zinc-600"
            : "border-zinc-200 dark:border-zinc-700",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        data.atenuado && "opacity-25",
      )}
      onPointerDown={(evento) => {
        disparado.current = false;
        if (centro || data.hijas === 0) return;
        inicio.current = { x: evento.clientX, y: evento.clientY };
        temporizador.current = setTimeout(() => {
          disparado.current = true;
          temporizador.current = null;
          data.alAbrirFicha();
        }, ESPERA_PRESIONADO);
      }}
      onPointerMove={(evento) => {
        const desde = inicio.current;
        if (desde && Math.hypot(evento.clientX - desde.x, evento.clientY - desde.y) > TOLERANCIA_MOVIMIENTO) cancelar();
      }}
      onPointerUp={cancelar}
      onPointerLeave={cancelar}
      onPointerCancel={cancelar}
      title={data.nombreTipo ? `${data.nombreTipo}: ${data.titulo}` : data.titulo}
      onContextMenu={(evento) => evento.preventDefault()}
      onClickCapture={(evento) => {
        if (!disparado.current) return;
        disparado.current = false;
        evento.stopPropagation();
      }}
    >
      {/* Las líneas se dibujan solas: los puntos de conexión no se muestran ni se arrastran. */}
      <Handle type="target" position={Position.Top} className="!pointer-events-none !opacity-0" isConnectable={false} />
      {data.responsable ? (
        <span
          className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-zinc-900 text-[9px] font-semibold leading-none text-zinc-50 dark:bg-zinc-100 dark:text-zinc-900"
          title={`Responsable: ${data.responsable}`}
          aria-label={`Responsable: ${data.responsable}`}
        >
          {inicialDeLaPersona(data.responsable)}
        </span>
      ) : null}
      {data.codigo ? (
        <span className="max-w-full truncate text-[11px] font-medium leading-none tabular-nums text-zinc-500 dark:text-zinc-400">
          {data.codigo}
        </span>
      ) : null}
      {data.prioridad && data.prioridad !== "MEDIA" ? (
        <span className={cn("mt-0.5 rounded-full border px-1.5 text-[10px] font-medium leading-tight", COLOR_DE_PRIORIDAD[data.prioridad])}>
          {NOMBRE_DE_PRIORIDAD[data.prioridad]}
        </span>
      ) : null}
      {data.preguntaPrevia ? (
        <span
          className={cn("mt-0.5 rounded-full border px-1.5 text-[10px] font-medium leading-tight", COLOR_ESPERANDO_RESPUESTA)}
          title={data.preguntaPrevia}
        >
          Esperando respuesta
        </span>
      ) : null}
      {/* El título: hasta 3 líneas (con o sin contadores) y entero al pasar el mouse. */}
      <p className={cn("line-clamp-3 max-w-full break-words font-semibold", centro ? "text-sm" : "text-xs")}>
        {colorTipo ? (
          <IconoDeTipo icono={data.iconoTipo} color={colorTipo} className="mr-1 -mt-0.5 inline-block size-3.5 align-middle" />
        ) : null}
        {data.titulo}
      </p>
      {data.preguntaPrevia ? (
        <p className="max-w-full truncate text-[11px] text-amber-800 dark:text-amber-200">{data.preguntaPrevia}</p>
      ) : null}
      {lineas.map((linea) => (
        <p
          key={linea}
          className={cn(
            "max-w-full truncate tabular-nums",
            centro ? "text-xs opacity-80" : "text-[11px] text-zinc-500 dark:text-zinc-400",
          )}
        >
          {linea}
        </p>
      ))}
      <Handle type="source" position={Position.Bottom} className="!pointer-events-none !opacity-0" isConnectable={false} />
    </div>
  );
}

export const NodoTarjeta = memo(NodoTarjetaBase);
