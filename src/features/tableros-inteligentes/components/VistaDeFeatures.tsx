"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Columns3, Loader2, Map as IconoMapa, RefreshCw, Table2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useCadaTantoVisible } from "@/hooks/use-cada-tanto-visible";
import { cn } from "@/lib/utils";
import { tableroDeFeaturesAction } from "@/app/actions/tablero-ia-features-actions";
import { NOMBRE_DE_PRIORIDAD, PRIORIDADES, type Prioridad } from "../services/reglas-trabajador";
import type { TableroDeFeatures } from "../services/tablero-de-features";
import { etiquetaDelRepo, filtrarTarjetas } from "../services/tablero-de-features-filtros";
import { COLOR_DE_PRIORIDAD } from "./colores";
import { PanelDeDesarrollo } from "./PanelDeDesarrollo";
import { RUTA_DEL_INICIO } from "./DialogoDeTablero";

/*
  DESARROLLOS (28-nov-2026, pedido de Alex: «todos los desarrollos en un solo lugar, en una tabla»): esta vista se llama
  Desarrollos y abre como TABLA (una fila por desarrollo: código, nombre, estado, sistema, área, prioridad, quién y cuándo);
  «Tablero» deja las columnas por estado de antes. Tocar un desarrollo abre su documento (PanelDeDesarrollo): lo pedido,
  el plan y el resultado. Todo sale de lo que cuelga del Área Features, que es donde cae todo pedido de desarrollo.

  Tablero IA, vista tipo tablero de Features (27-nov-2026, parte 2 de 3): una columna por estado de lo que cuelga del Área
  Features (?vista=features). Solo lectura: no mueve ninguna tarjeta. Se refresca sola cada 30 s con la pestaña a la vista.
  Clic en una tarjeta abre su ficha (?tarjeta=<id>), también las archivadas. «Ver como mapa» lleva al mapa del Área.
*/

const REFRESCO_MS = 30_000;
/** Qué vista abrió la última vez ('tablero' o 'mapa'): el botón «Features» del inicio la lee. */
export const CLAVE_VISTA_FEATURES = "tablero-ia:features:vista";

const guardarVista = (valor: "tablero" | "mapa") => {
  try {
    window.localStorage.setItem(CLAVE_VISTA_FEATURES, valor);
  } catch {
    // Navegador privado o sin permiso: no pasa nada, solo no se recuerda.
  }
};

// Los filtros (valor "" = Todos). En Repo, "sin" es «Sin repo» (la función de filtro usa "" para eso).
const SIN_REPO = "sin";
const REPOS = [
  { valor: "gestion", nombre: "Gestión" },
  { valor: "aizencrm", nombre: "CRM" },
  { valor: SIN_REPO, nombre: "Sin repo" },
];
const SIN_AREA = "sin";

/** Tabla (siempre abre así) o tablero (columnas por estado). */
type Modo = "tabla" | "tablero";

/** El color de la etiqueta de estado en la tabla, por su columna. */
const COLOR_DE_COLUMNA: Record<string, string> = {
  por_aprobar: "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100",
  aprobado: "bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100",
  planeando: "bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100",
  plan_listo: "bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100",
  en_curso: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100",
  por_revisar: "bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-100",
  subiendo: "bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-100",
  error: "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-100",
  hecho: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100",
  fallido: "bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200",
};

const FECHA_CORTA = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" });
const fechaCorta = (iso: string | null) => (iso ? FECHA_CORTA.format(new Date(iso)) : "—");

export function VistaDeFeatures() {
  const router = useRouter();
  const [tablero, setTablero] = useState<TableroDeFeatures | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [area, setArea] = useState("");
  const [repo, setRepo] = useState("");
  const [prioridad, setPrioridad] = useState("");
  const [modo, elegirModo] = useState<Modo>("tabla");
  const [abierto, setAbierto] = useState<string | null>(null);

  // Evita escribir el estado si la respuesta llega cuando la vista ya no está en pantalla.
  const vigente = useRef(true);
  const leer = useCallback(async () => {
    setLeyendo(true);
    try {
      const respuesta = await tableroDeFeaturesAction();
      if (!vigente.current) return;
      if (respuesta.ok) {
        setTablero(respuesta.tablero);
        setError(respuesta.tablero.error ?? null);
      } else {
        setError(respuesta.error);
      }
    } catch {
      if (vigente.current) setError("No se pudo leer el tablero de Features. Toca Actualizar para reintentar.");
    } finally {
      if (vigente.current) setLeyendo(false);
    }
  }, []);

  useEffect(() => {
    vigente.current = true;
    guardarVista("tablero");
    void leer();
    return () => {
      vigente.current = false;
    };
  }, [leer]);

  // Con la pestaña oculta no se pide nada; al salir de la vista el reloj se apaga.
  useCadaTantoVisible(leer, REFRESCO_MS);

  const columnas = useMemo(() => {
    if (!tablero) return [];
    return tablero.columnas.map((columna) => ({
      ...columna,
      tarjetas: filtrarTarjetas(columna.tarjetas, {
        area: area === "" ? null : area === SIN_AREA ? "" : area,
        repo: repo === "" ? null : repo === SIN_REPO ? "" : repo,
        prioridad: prioridad === "" ? null : (prioridad as Prioridad),
      }),
    }));
  }, [tablero, area, repo, prioridad]);

  // La tabla: todas en una lista, en el orden de las columnas (por estado), con el nombre de su columna.
  const filas = useMemo(
    () => columnas.flatMap((columna) => columna.tarjetas.map((tarjeta) => ({ ...tarjeta, columna: columna.clave, nombreDeColumna: columna.nombre }))),
    [columnas],
  );

  const hayFiltros = area !== "" || repo !== "" || prioridad !== "";
  const limpiar = () => {
    setArea("");
    setRepo("");
    setPrioridad("");
  };

  const verComoMapa = () => {
    if (!tablero?.areaFeaturesId) return;
    guardarVista("mapa");
    router.push(`${RUTA_DEL_INICIO}?area=${encodeURIComponent(tablero.areaFeaturesId)}`);
  };

  // Sin el Área Features (o sin permiso, o si falló la lectura) se dice por qué, sin dejar la vista en blanco.
  if (error && (!tablero || tablero.error)) {
    return (
      <section aria-labelledby="titulo-features" className="min-w-0 space-y-3">
        <h2 id="titulo-features" className="text-lg font-semibold">
          Desarrollos
        </h2>
        <div role="alert" className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
          <p>{error}</p>
          <Button type="button" variant="outline" className="mt-4 gap-1.5" onClick={() => void leer()} disabled={leyendo}>
            <RefreshCw className={cn("size-4", leyendo && "animate-spin")} />
            Actualizar
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="titulo-features" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <h2 id="titulo-features" className="text-lg font-semibold">
            Desarrollos
          </h2>
          <p className="text-sm text-muted-foreground">
            Todo lo que se pidió desarrollar, en un solo lugar. Toca uno para ver lo pedido, el plan y el resultado.
          </p>
        </div>
        <div className="flex overflow-hidden rounded-lg border" role="group" aria-label="Cómo ver los desarrollos">
          <button
            type="button"
            onClick={() => elegirModo("tabla")}
            aria-pressed={modo === "tabla"}
            className={cn("flex h-9 items-center gap-1.5 px-3 text-sm", modo === "tabla" ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60")}
          >
            <Table2 className="size-4" />
            Tabla
          </button>
          <button
            type="button"
            onClick={() => elegirModo("tablero")}
            aria-pressed={modo === "tablero"}
            className={cn("flex h-9 items-center gap-1.5 border-l px-3 text-sm", modo === "tablero" ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60")}
          >
            <Columns3 className="size-4" />
            Tablero
          </button>
        </div>
        <Button type="button" variant="outline" className="gap-1.5" onClick={verComoMapa} disabled={!tablero?.areaFeaturesId}>
          <IconoMapa className="size-4" />
          Ver como mapa
        </Button>
        <Button type="button" variant="outline" className="gap-1.5" onClick={() => void leer()} disabled={leyendo}>
          <RefreshCw className={cn("size-4", leyendo && "animate-spin")} />
          Actualizar
        </Button>
      </div>

      {/* Los filtros se acomodan en varias líneas en el celular. */}
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="Filtrar por área" value={area} onChange={(evento) => setArea(evento.target.value)}>
          <NativeSelectOption value="">Área: todas</NativeSelectOption>
          {(tablero?.areas ?? []).map((nombre) => (
            <NativeSelectOption key={nombre} value={nombre}>
              {nombre}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value={SIN_AREA}>Sin área</NativeSelectOption>
        </NativeSelect>
        <NativeSelect aria-label="Filtrar por repo" value={repo} onChange={(evento) => setRepo(evento.target.value)}>
          <NativeSelectOption value="">Repo: todos</NativeSelectOption>
          {REPOS.map(({ valor, nombre }) => (
            <NativeSelectOption key={valor} value={valor}>
              {nombre}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Filtrar por prioridad" value={prioridad} onChange={(evento) => setPrioridad(evento.target.value)}>
          <NativeSelectOption value="">Prioridad: todas</NativeSelectOption>
          {PRIORIDADES.map((clave) => (
            <NativeSelectOption key={clave} value={clave}>
              {NOMBRE_DE_PRIORIDAD[clave]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {hayFiltros ? (
          <Button type="button" variant="ghost" onClick={limpiar}>
            Limpiar
          </Button>
        ) : null}
      </div>

      {!tablero ? (
        <Loader2 className="mx-auto animate-spin text-muted-foreground" aria-label="Cargando" />
      ) : modo === "tabla" ? (
        <div className="max-w-full overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[56rem] border-collapse text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-20 px-3 py-2 font-medium">Código</th>
                <th className="px-3 py-2 font-medium">Desarrollo</th>
                <th className="w-36 px-3 py-2 font-medium">Estado</th>
                <th className="w-24 px-3 py-2 font-medium">Sistema</th>
                <th className="w-40 px-3 py-2 font-medium">Área</th>
                <th className="w-24 px-3 py-2 font-medium">Prioridad</th>
                <th className="w-36 px-3 py-2 font-medium">Creado por</th>
                <th className="w-20 px-3 py-2 font-medium">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((fila) => (
                <tr
                  key={fila.id}
                  tabIndex={0}
                  onClick={() => setAbierto(fila.id)}
                  onKeyDown={(evento) => {
                    if (evento.key === "Enter") setAbierto(fila.id);
                  }}
                  className="cursor-pointer border-t hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
                >
                  <td className="px-3 py-2.5 text-xs tabular-nums text-muted-foreground">{fila.codigo}</td>
                  <td className="px-3 py-2.5 font-medium">
                    <span className="line-clamp-2">{fila.titulo}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={cn("inline-block rounded px-1.5 py-0.5 text-xs", COLOR_DE_COLUMNA[fila.columna])}>
                      {fila.esIdea ? "Idea" : fila.nombreDeColumna.replace(/ \(.*\)$/, "")}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{etiquetaDelRepo(fila.repo)}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    <span className="line-clamp-1">{fila.area || "—"}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    {fila.prioridad !== "MEDIA" ? (
                      <span className={cn("rounded-full border px-1.5 text-[11px] font-medium", COLOR_DE_PRIORIDAD[fila.prioridad])}>
                        {NOMBRE_DE_PRIORIDAD[fila.prioridad]}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Media</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    <span className="line-clamp-1">{fila.creadaPor || "Sistema"}</span>
                  </td>
                  <td className="px-3 py-2.5 text-xs tabular-nums text-muted-foreground">{fechaCorta(fila.creadaEn)}</td>
                </tr>
              ))}
              {filas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-sm text-muted-foreground">
                    {hayFiltros ? "Ningún desarrollo con estos filtros." : "Todavía no hay desarrollos."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : (
        // Columnas de ancho fijo en una fila que se desliza a los lados: no ensanchan la página en el celular.
        <div className="flex max-w-full items-start gap-3 overflow-x-auto pb-2">
          {columnas.map((columna) => (
            <section
              key={columna.clave}
              aria-label={columna.nombre}
              className="flex w-72 shrink-0 flex-col rounded-xl border bg-muted/40"
            >
              <header className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
                <span className="truncate">{columna.nombre}</span>
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">{columna.tarjetas.length}</span>
              </header>
              <ol className="flex min-h-16 flex-col gap-2 px-2 pb-2">
                {columna.tarjetas.map((tarjeta) => (
                  <li key={tarjeta.id}>
                    <button
                      type="button"
                      onClick={() => setAbierto(tarjeta.id)}
                      className="block w-full rounded-lg border bg-card p-2.5 text-left text-sm shadow-xs transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="tabular-nums">{tarjeta.codigo}</span>
                        {tarjeta.esIdea ? <span className="rounded-full border px-1.5 text-[11px] font-medium">Idea</span> : null}
                        {/* Urgente resaltada; Media sin etiqueta, como el kanban de siempre. */}
                        {tarjeta.prioridad !== "MEDIA" ? (
                          <span
                            className={cn(
                              "ml-auto rounded-full border px-1.5 text-[11px] font-medium",
                              COLOR_DE_PRIORIDAD[tarjeta.prioridad],
                              tarjeta.prioridad === "URGENTE" && "font-semibold ring-1 ring-rose-400",
                            )}
                          >
                            {NOMBRE_DE_PRIORIDAD[tarjeta.prioridad]}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-1 line-clamp-2 font-medium leading-snug">{tarjeta.titulo}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {tarjeta.area ? <span className="truncate">{tarjeta.area}</span> : null}
                        <span>{etiquetaDelRepo(tarjeta.repo)}</span>
                      </span>
                    </button>
                  </li>
                ))}
                {columna.tarjetas.length === 0 ? (
                  <li className="px-1 py-3 text-center text-xs text-muted-foreground">Sin tarjetas</li>
                ) : null}
              </ol>
            </section>
          ))}
        </div>
      )}
      <PanelDeDesarrollo tarjetaId={abierto} alCerrar={() => setAbierto(null)} />
    </section>
  );
}
