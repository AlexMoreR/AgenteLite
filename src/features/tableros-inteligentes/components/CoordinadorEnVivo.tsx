"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { cambiarPausaPorUsoAction, guardarMetaTrabajandoAction } from "@/app/actions/tableros-inteligentes-actions";

import { useRefrescoDelCoordinador } from "../hooks/useRefrescoDelTablero";
import type { CargaVista, ItemDeFila, TareaEnVivo, VistaDelCoordinador } from "../services/coordinador-en-vivo";
import {
  DISCO_LIBRE_AMARILLO_GB,
  DISCO_LIBRE_ROJO_GB,
  LIMITE_AMARILLO,
  LIMITE_ROJO,
  META_TRABAJANDO_MAXIMA,
  MEDICION_DE_PREGUNTAS_VACIA,
  MEDICION_DE_DECISIONES_VACIA,
  META_TRABAJANDO_MINIMA,
  MINUTOS_BAJO_META_PARA_AVISAR,
  duracionTexto,
  haceTexto,
  horaDeBogotaTexto,
  type Semaforo,
} from "../services/reglas-coordinador-en-vivo";
import { linkDeLaTarjetaEnPantalla } from "./DialogoDeTablero";
import { ConsumoDeClaude } from "./ConsumoDeClaude";
import { CuadritosDeRevision, LineaDePasos } from "./PasosDelCoordinador";

const UMBRALES_DE_PAUSA = [50, 60, 70, 75, 80, 85, 90, 95];

/*
  La pestaña "Coordinador en vivo" de Tablero IA (24-oct-2026). Solo lectura, salvo el interruptor y el umbral de la pausa por uso de Claude (solo el dueño).
  Se actualiza sola cada 12 s con la pestaña a la vista (useRefrescoDelCoordinador) y está pensada primero
  para el celular: una sola columna, lo más importante arriba (qué se construye, dónde, y si el PC está
  ahogado) y todo en palabras sencillas. Si el último latido tiene más de 2 minutos, arriba sale en rojo
  "Coordinador apagado o sin conexión" y los bloques de lo que vive en el PC se ven atenuados.
*/

const COLOR_DEL_SEMAFORO: Record<Semaforo, { punto: string; barra: string; texto: string }> = {
  verde: { punto: "bg-emerald-500", barra: "bg-emerald-500", texto: "El PC está bien" },
  amarillo: { punto: "bg-amber-500", barra: "bg-amber-500", texto: "El PC anda ocupado" },
  rojo: { punto: "bg-red-500", barra: "bg-red-500", texto: "El PC está ahogado" },
};

const colorDeLaBarra = (porciento: number): string =>
  porciento > LIMITE_ROJO ? "bg-red-500" : porciento >= LIMITE_AMARILLO ? "bg-amber-500" : "bg-emerald-500";

function Bloque({ titulo, id, atenuado = false, children }: { titulo: string; id: string; atenuado?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={`space-y-2 ${atenuado ? "opacity-60" : ""}`}>
      <h2 id={id} className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {titulo}
      </h2>
      {children}
    </section>
  );
}

function Barra({ nombre, valor, porciento, color }: { nombre: string; valor: string; porciento: number | null; color: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{nombre}</span>
        <span className="font-medium tabular-nums">{valor}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="presentation">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(2, Math.min(100, porciento ?? 0))}%` }} />
      </div>
    </div>
  );
}

function FichaDeTarea({ tarea, ahora }: { tarea: TareaEnVivo; ahora: number }) {
  const empezo = tarea.inicioEn ? haceTexto(ahora - Date.parse(tarea.inicioEn)) : null;
  return (
    <li className="space-y-2 rounded-xl border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <Link
          href={linkDeLaTarjetaEnPantalla(tarea.tarjetaId)}
          className="line-clamp-2 text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={tarea.titulo}
        >
          {tarea.titulo}
        </Link>
        <span className="shrink-0 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">{tarea.etapaTexto}</span>
      </div>
      {tarea.pasos ? <LineaDePasos pasos={tarea.pasos} /> : null}
      {tarea.revision ? <CuadritosDeRevision revision={tarea.revision} /> : null}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {tarea.agente ? <span className="rounded-full border px-2 py-0.5 font-medium">{tarea.agente}</span> : null}
        <span className="rounded-full border px-2 py-0.5">En {tarea.lugarTexto}</span>
        {tarea.modeloTexto ? <span className="rounded-full border px-2 py-0.5">{tarea.modeloTexto}</span> : null}
        <span className="rounded-full border px-2 py-0.5">{tarea.enQueVa}</span>
        {empezo ? <span className="rounded-full border px-2 py-0.5">Empezó {empezo}</span> : null}
      </div>
      {tarea.linkSesion || tarea.linkWorkflow ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {tarea.linkSesion ? (
            <a href={tarea.linkSesion} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
              Ver la sesión <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
          {tarea.linkWorkflow ? (
            <a href={tarea.linkWorkflow} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
              Ver el workflow <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function CargaDeAizen1({ carga }: { carga: CargaVista }) {
  const semaforo = carga.semaforo;
  const color = semaforo ? COLOR_DEL_SEMAFORO[semaforo] : null;
  const memoria =
    carga.memoriaUsadaGb !== null && carga.memoriaTotalGb !== null
      ? `${carga.memoriaUsadaGb} / ${carga.memoriaTotalGb} GB`
      : carga.memoriaPorciento !== null
        ? `${carga.memoriaPorciento} %`
        : "—";
  const memoriaPorciento =
    carga.memoriaPorciento ?? (carga.memoriaUsadaGb !== null && carga.memoriaTotalGb ? Math.round((100 * carga.memoriaUsadaGb) / carga.memoriaTotalGb) : null);
  const discoPoco =carga.discoLibreGb !== null && carga.discoLibreGb < DISCO_LIBRE_AMARILLO_GB;
  return (
    <div className="space-y-3 rounded-xl border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className={`size-4 shrink-0 rounded-full ${color?.punto ?? "bg-muted-foreground"}`} aria-hidden />
        <span className="text-sm font-semibold">{color?.texto ?? "Sin datos de carga"}</span>
      </div>
      {carga.cpu !== null ? <Barra nombre="Procesador" valor={`${carga.cpu} %`} porciento={carga.cpu} color={colorDeLaBarra(carga.cpu)} /> : null}
      {memoriaPorciento !== null ? <Barra nombre="Memoria" valor={memoria} porciento={memoriaPorciento} color={colorDeLaBarra(memoriaPorciento)} /> : null}
      {carga.discoLibreGb !== null ? (
        <Barra
          nombre="Disco libre"
          valor={`${carga.discoLibreGb} GB`}
          porciento={carga.discoTotalGb ? (100 * carga.discoLibreGb) / carga.discoTotalGb : null}
          color={carga.discoLibreGb < DISCO_LIBRE_ROJO_GB ? "bg-red-500" : discoPoco ? "bg-amber-500" : "bg-emerald-500"}
        />
      ) : null}
      {carga.esperandoPc ? (
        <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-sm font-medium">
          Esperando a que el PC se desocupe{carga.motivoEspera ? ` (${carga.motivoEspera})` : ""}
        </p>
      ) : null}
    </div>
  );
}

/** `numerar`: las tomables van con su turno (1., 2., …); cada una trae su motivo debajo. */
function ListaDeFila({ items, numerar = false }: { items: ItemDeFila[]; numerar?: boolean }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item, indice) => (
        <li key={item.tarjetaId} className="flex items-start gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          {numerar ? <span className="mt-px w-5 shrink-0 text-muted-foreground tabular-nums">{indice + 1}.</span> : null}
          <div className="min-w-0">
            <Link href={linkDeLaTarjetaEnPantalla(item.tarjetaId)} className="line-clamp-2 font-medium hover:underline" title={item.titulo}>
              {item.titulo}
            </Link>
            {item.motivo ? <span className="block whitespace-pre-line break-words text-xs text-muted-foreground">{item.motivo}</span> : null}
            {item.esperaA ? (
              <Link href={linkDeLaTarjetaEnPantalla(item.esperaA.tarjetaId)} className="line-clamp-1 text-xs hover:underline" title={item.esperaA.titulo}>
                Ver «{item.esperaA.titulo}»
              </Link>
            ) : null}
            {item.pasos ? (
              <div className="mt-1">
                <LineaDePasos pasos={item.pasos} />
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** "Uso de Claude" (26-oct-2026): porcentaje de la sesión y la semana, el estado y el interruptor de la pausa (solo el dueño lo mueve). */
function UsoDeClaude({ uso, sesionVencida }: { uso: VistaDelCoordinador["usoDeClaude"]; sesionVencida: boolean }) {
  const [ocupado, empezar] = useTransition();
  const cambiar = (cambios: { activa?: boolean; umbral?: number }, bien: string) =>
    empezar(async () => {
      const resultado = await cambiarPausaPorUsoAction(cambios);
      if (resultado.ok) toast.success(bien);
      else toast.error(resultado.error);
    });
  // Con la sesión de Claude vencida, ese aviso (arriba) manda: el uso no se resalta como motivo de la pausa.
  const resaltado = !sesionVencida && (uso.estado === "pausado" || uso.estado === "sin_lectura");
  return (
    <div className="space-y-2">
      <p className={`rounded-xl border px-3 py-2 text-sm ${resaltado ? "border-amber-500/50 bg-amber-500/10 font-medium" : "bg-card"}`}>{uso.texto}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-3 py-2 text-sm">
        <label className="flex items-center gap-2">
          <Switch
            checked={uso.activa}
            disabled={ocupado}
            onCheckedChange={(valor) => cambiar({ activa: Boolean(valor) }, valor ? `La pausa por uso está prendida al ${uso.umbral} %` : "La pausa por uso quedó apagada")}
          />
          <span>Parar todo al llegar al umbral</span>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Umbral</span>
          <NativeSelect
            size="sm"
            value={uso.umbral}
            disabled={ocupado}
            onChange={(evento) => cambiar({ umbral: Number(evento.target.value) }, `El umbral quedó en ${evento.target.value} %`)}
            aria-label="Umbral de uso de Claude"
          >
            {UMBRALES_DE_PAUSA.map((valor) => (
              <NativeSelectOption key={valor} value={valor}>
                {valor} %
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
    </div>
  );
}

/** "1.5" -> "1,5" (las horas de hoy, como se escriben en Colombia). */
const horasTexto = (horas: number) => String(horas).replace(".", ",");

/**
 * La meta de tareas trabajando (27-nov-2026): "Trabajando X de N" y el motivo; con 15 minutos o más por debajo, un recuadro
 * rojo como el de "Coordinador apagado". Abajo, las horas de hoy con la meta cumplida y "Mínimo trabajando a la vez" (1 a 20),
 * que solo el dueño cambia.
 */
function MetaTrabajando({ vista, ahora, esDueno, alGuardar }: { vista: VistaDelCoordinador; ahora: number; esDueno: boolean; alGuardar: () => void }) {
  const [borrador, setBorrador] = useState<string | null>(null);
  const [ocupado, empezar] = useTransition();
  const causa = vista.motivoBajoMeta ? vista.motivoBajoMeta.replace(/\s*—\s*\d+ de \d+ trabajando\s*$/, "") : null;
  const desde = vista.bajoMetaDesde ? Date.parse(vista.bajoMetaDesde) : NaN;
  const enRojo = Boolean(causa) && Number.isFinite(desde) && ahora - desde >= MINUTOS_BAJO_META_PARA_AVISAR * 60_000;
  // Quién traba (28-nov-2026): la tarjeta en ERROR que deja más tarjetas esperando; en rojo cuando el recuadro está rojo.
  const traba = vista.trabaMas ? (
    <p className={`text-sm break-words ${enRojo ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
      Lo traba{" "}
      <Link href={vista.trabaMas.link} className="font-medium underline-offset-2 hover:underline">
        {vista.trabaMas.codigo ? `${vista.trabaMas.codigo} ` : ""}«{vista.trabaMas.titulo}»
      </Link>{" "}
      (en ERROR): esperan {vista.trabaMas.esperan} tarjeta{vista.trabaMas.esperan === 1 ? "" : "s"}
    </p>
  ) : null;
  const valor = borrador ?? String(vista.meta);
  const numero = Number(valor);
  const valido = Number.isInteger(numero) && numero >= META_TRABAJANDO_MINIMA && numero <= META_TRABAJANDO_MAXIMA;
  const guardar = () =>
    empezar(async () => {
      const resultado = await guardarMetaTrabajandoAction(numero);
      if (resultado.ok) {
        toast.success(`El mínimo quedó en ${numero} trabajando a la vez`);
        setBorrador(null);
        alGuardar();
      } else toast.error(resultado.error);
    });
  return (
    <div className="space-y-2">
      {enRojo ? (
        <div role="alert" className="rounded-xl border border-red-500/50 bg-red-500/10 px-4 py-3">
          <p className="text-base font-semibold text-red-600 dark:text-red-400">
            Trabajando {vista.trabajando} de {vista.meta}
          </p>
          {traba}
        </div>
      ) : (
        <div className="rounded-xl border bg-card px-3 py-2 text-sm">
          <p className="font-medium">
            Trabajando {vista.trabajando} de {vista.meta}
            {causa ? null : <span className="font-normal text-muted-foreground"> · meta cumplida</span>}
          </p>
          {traba}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-3 py-2 text-sm">
        <span className="text-muted-foreground">Hoy: {horasTexto(vista.horasConMetaHoy)} h con la meta cumplida</span>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(evento) => {
            evento.preventDefault();
            if (esDueno && valido && !ocupado) guardar();
          }}
        >
          <label htmlFor="cev-meta" className="text-muted-foreground">
            Mínimo trabajando a la vez
          </label>
          <Input
            id="cev-meta"
            type="number"
            inputMode="numeric"
            min={META_TRABAJANDO_MINIMA}
            max={META_TRABAJANDO_MAXIMA}
            step={1}
            value={valor}
            disabled={!esDueno || ocupado}
            onChange={(evento) => setBorrador(evento.target.value)}
            aria-invalid={!valido}
            aria-describedby={esDueno ? undefined : "cev-meta-nota"}
            className="h-8 w-20"
          />
          <Button type="submit" size="sm" variant="outline" disabled={!esDueno || ocupado || !valido || numero === vista.meta}>
            {ocupado ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Guardar
          </Button>
          {!esDueno ? (
            <span id="cev-meta-nota" className="text-xs text-muted-foreground">
              Solo el dueño la cambia
            </span>
          ) : !valido ? (
            <span className="text-xs text-red-600 dark:text-red-400">
              Un número de {META_TRABAJANDO_MINIMA} a {META_TRABAJANDO_MAXIMA}
            </span>
          ) : null}
        </form>
      </div>
    </div>
  );
}

function Contenido({ vista, ahora, esDueno, alGuardar }: { vista: VistaDelCoordinador; ahora: number; esDueno: boolean; alGuardar: () => void }) {
  const apagado = !vista.enLinea;
  const hora = horaDeBogotaTexto(vista.ultimoLatidoEn);
  const { hoy, fila, uso } = vista;
  // Las preguntas antes de planear (29-nov-2026): si el dato no llega, se ve en cero.
  const preguntas = vista.preguntasPrevias ?? MEDICION_DE_PREGUNTAS_VACIA;
  const decisiones = vista.decisionesFaltantes ?? MEDICION_DE_DECISIONES_VACIA;
  const { mediana, maximo } = preguntas.minutosEsperando;
  const tiempoEsperando = mediana === null || maximo === null ? "—" : `${mediana} / ${maximo} min`;
  return (
    <div className="space-y-6">
      {apagado ? (
        <div role="alert" className="rounded-xl border border-red-500/50 bg-red-500/10 px-4 py-3">
          <p className="text-base font-semibold text-red-600 dark:text-red-400">Coordinador apagado o sin conexión</p>
          <p className="text-sm text-muted-foreground">
            {vista.ultimoLatidoEn ? `Último latido a las ${hora} (${haceTexto(ahora - Date.parse(vista.ultimoLatidoEn))}). Lo de abajo es el último dato conocido.` : "Todavía no ha mandado ningún latido."}
          </p>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="size-2.5 rounded-full bg-emerald-500" aria-hidden />
          Coordinador en línea{vista.nombre ? ` (${vista.nombre})` : ""}
        </p>
      )}

      {typeof vista.trabajando === "number" ? <MetaTrabajando vista={vista} ahora={ahora} esDueno={esDueno} alGuardar={alGuardar} /> : null}

      {vista.sesionClaude?.texto ? (
        <p role="status" className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm font-medium break-words">
          {vista.sesionClaude.texto}
        </p>
      ) : null}

      <Bloque titulo="Ahora mismo" id="cev-ahora" atenuado={apagado}>
        {vista.tareas.length ? (
          <ul className="space-y-2">
            {vista.tareas.map((tarea) => (
              <FichaDeTarea key={tarea.tarjetaId} tarea={tarea} ahora={ahora} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">No hay ninguna tarea en marcha.</p>
        )}
      </Bloque>

      <Bloque titulo="Carga de aizen1" id="cev-carga" atenuado={apagado}>
        {vista.carga ? <CargaDeAizen1 carga={vista.carga} /> : <p className="text-sm text-muted-foreground">Sin datos todavía.</p>}
      </Bloque>

      <Bloque titulo="Fila" id="cev-fila">
        {fila.siguientes.length ? <ListaDeFila items={fila.siguientes} numerar /> : <p className="text-sm text-muted-foreground">No hay nada esperando su turno.</p>}
        {vista.esperanTuRespuesta?.tarjetas.length ? (
          <div className="space-y-1.5 pt-1">
            <h3 className="text-xs font-medium text-muted-foreground">Esperan tu respuesta</h3>
            <ListaDeFila items={vista.esperanTuRespuesta.tarjetas} />
          </div>
        ) : null}
        {fila.bloqueadas.length ? (
          <div className="space-y-1.5 pt-1">
            <h3 className="text-xs font-medium text-muted-foreground">Bloqueadas</h3>
            <ListaDeFila items={fila.bloqueadas} />
          </div>
        ) : null}
      </Bloque>

      <Bloque titulo="En error y esperando" id="cev-error">
        <div className="grid grid-cols-2 gap-2 text-center">
          {[
            { nombre: "En error", valor: vista.errores.cantidad },
            { nombre: "Esperando a otra", valor: vista.esperandoAOtra.cantidad },
          ].map(({ nombre, valor }) => (
            <div key={nombre} className="rounded-xl border bg-card px-2 py-2">
              <p className="text-xl font-semibold tabular-nums">{valor}</p>
              <p className="text-xs text-muted-foreground">{nombre}</p>
            </div>
          ))}
        </div>
        {vista.esperandoAOtra.esperanTuSiFinal > 0 ? (
          <p className="text-xs text-muted-foreground">
            {vista.esperandoAOtra.esperanTuSiFinal} en Por revisar
          </p>
        ) : null}
        {vista.errores.tarjetas.length ? (
          <div className="space-y-1.5 pt-1">
            <h3 className="text-xs font-medium text-muted-foreground">En error</h3>
            <ListaDeFila items={vista.errores.tarjetas} />
          </div>
        ) : null}
        {vista.esperandoAOtra.tarjetas.length ? (
          <div className="space-y-1.5 pt-1">
            <h3 className="text-xs font-medium text-muted-foreground">Esperando a otra</h3>
            <ListaDeFila items={vista.esperandoAOtra.tarjetas} />
          </div>
        ) : null}
      </Bloque>

      <Bloque titulo="Hoy" id="cev-hoy">
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { nombre: "Terminadas", valor: hoy.terminadas },
            { nombre: "Falladas", valor: hoy.falladas },
            { nombre: "Reparadas", valor: hoy.reparadas },
          ].map(({ nombre, valor }) => (
            <div key={nombre} className="rounded-xl border bg-card px-2 py-2">
              <p className="text-xl font-semibold tabular-nums">{valor}</p>
              <p className="text-xs text-muted-foreground">{nombre}</p>
            </div>
          ))}
        </div>
        {hoy.trabajos.length ? (
          <ul className="space-y-1.5">
            {hoy.trabajos.map((trabajo) => (
              <li key={trabajo.tarjetaId} className="flex items-start justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                <Link href={linkDeLaTarjetaEnPantalla(trabajo.tarjetaId)} className="line-clamp-2 min-w-0 hover:underline" title={trabajo.titulo}>
                  {trabajo.resultado === "terminada" ? "✅" : "❌"} {trabajo.titulo}
                </Link>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {duracionTexto(trabajo.duracionMinutos)}
                  {trabajo.reparaciones ? ` · ${trabajo.reparaciones} rep.` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Bloque>

      <Bloque titulo="Preguntas antes de planear (7 días)" id="cev-preguntas">
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { nombre: "Tarjetas preguntadas", valor: String(preguntas.tarjetasPreguntadas) },
            { nombre: "Respuestas llegadas", valor: String(preguntas.respuestasLlegadas) },
            { nombre: "Tiempo esperando", valor: tiempoEsperando },
          ].map(({ nombre, valor }) => (
            <div key={nombre} className="rounded-xl border bg-card px-2 py-2">
              <p className={cn("break-words font-semibold tabular-nums", valor.length > 4 ? "text-sm leading-7" : "text-xl")}>{valor}</p>
              <p className="text-xs text-muted-foreground">{nombre}</p>
            </div>
          ))}
        </div>
      </Bloque>

      <Bloque titulo="Decisiones faltantes (7 días)" id="cev-decisiones">
        <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5">
          {[
            { nombre: "Total", valor: decisiones.total },
            { nombre: "Plata", valor: decisiones.porCategoria.plata },
            { nombre: "Política", valor: decisiones.porCategoria.politica },
            { nombre: "Caso raro", valor: decisiones.porCategoria.caso_raro },
            { nombre: "Clienta", valor: decisiones.porCategoria.clienta },
          ].map(({ nombre, valor }) => (
            <div key={nombre} className="rounded-xl border bg-card px-2 py-2">
              <p className="text-xl font-semibold tabular-nums">{valor}</p>
              <p className="text-xs text-muted-foreground">{nombre}</p>
            </div>
          ))}
        </div>
        {decisiones.ultimas.length ? (
          <ul className="space-y-2">
            {decisiones.ultimas.map((item, i) => (
              <li key={`${item.tarjetaId ?? "x"}-${item.cuando}-${i}`} className="rounded-xl border bg-card px-3 py-2 text-sm">
                <p className="break-words">{item.linea}</p>
                <p className="break-words text-xs text-muted-foreground">
                  {item.titulo ?? "Tarjeta"} · {haceTexto(ahora - Date.parse(item.cuando))}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </Bloque>

      <Bloque titulo="Uso de Claude" id="cev-uso" atenuado={apagado}>
        <UsoDeClaude uso={vista.usoDeClaude} sesionVencida={Boolean(vista.sesionClaude?.texto)} />
        {uso.limiteAlcanzado ? <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm font-medium">{uso.texto}</p> : null}
      </Bloque>

      {esDueno ? (
        <Bloque titulo="Consumo de la semana" id="cev-consumo" atenuado={apagado}>
          <ConsumoDeClaude />
        </Bloque>
      ) : null}
    </div>
  );
}

export function CoordinadorEnVivo() {
  const { vista, error, esDueno, preguntarYa } = useRefrescoDelCoordinador(true);
  const [ahora, setAhora] = useState(() => Date.now());
  // El "hace 14 min" se renueva solo cada 20 s (no hace falta preguntar al servidor para eso).
  useEffect(() => {
    const reloj = window.setInterval(() => setAhora(Date.now()), 20_000);
    return () => window.clearInterval(reloj);
  }, []);

  return (
    <section aria-labelledby="titulo-coordinador" className="space-y-4">
      <div>
        <h1 id="titulo-coordinador" className="text-lg font-semibold">
          Coordinador en vivo
        </h1>
      </div>
      {error ? (
        <p role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          No se pudo actualizar{vista ? ": se ve lo último que llegó." : "."}
        </p>
      ) : null}
      {vista ? <Contenido vista={vista} ahora={ahora} esDueno={esDueno} alGuardar={preguntarYa} /> : error ? null : <p className="text-sm text-muted-foreground">Cargando…</p>}
    </section>
  );
}
