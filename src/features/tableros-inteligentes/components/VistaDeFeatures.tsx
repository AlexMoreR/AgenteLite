"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Check,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Flag,
  Layers,
  CircleX,
  Columns3,
  Eye,
  LayoutGrid,
  Loader,
  Loader2,
  Map as IconoMapa,
  RefreshCw,
  Table2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCadaTantoVisible } from "@/hooks/use-cada-tanto-visible";
import { cn } from "@/lib/utils";
import { tableroDeFeaturesAction } from "@/app/actions/tablero-ia-features-actions";
import { NOMBRE_DE_PRIORIDAD, PRIORIDADES, type Prioridad } from "../services/reglas-trabajador";
import type { TableroDeFeatures } from "../services/tablero-de-features";
import { etiquetaDelRepo, filtrarTarjetas } from "../services/tablero-de-features-filtros";
import { COLOR_DE_PRIORIDAD } from "./colores";
import { FiltrosDeDesarrollos, type AtributoDeFiltro } from "./FiltrosDeDesarrollos";
import { RUTA_DEL_INICIO, linkDeLaTarjetaEnPantalla } from "./DialogoDeTablero";

/*
  DESARROLLOS (28-nov-2026, pedido de Alex: «todos los desarrollos en un solo lugar, en una tabla»): esta vista se llama
  Desarrollos y abre como TABLA (una fila por desarrollo: código, nombre en una línea, estado, área y prioridad, a 12 px; sin «Creado por», fecha ni sistema, pedido de Alex);
  «Tablero» deja las columnas por estado de antes. Tocar un desarrollo abre su ficha de siempre (con sus acciones: aprobar,
  reintentar, historial). Todo sale de lo que cuelga del Área Features, que es donde cae todo pedido de desarrollo.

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

// Los filtros (valor "" = sin filtro). El de repo se quitó el 28-nov-2026 con la columna Sistema.
const SIN_AREA = "sin";

/** La ficha de siempre, marcada para que al cerrarla vuelva a Desarrollos (no se quede en el espacio). */
const fichaDesdeDesarrollos = (id: string) => `${linkDeLaTarjetaEnPantalla(id)}&desde=desarrollos`;

/** Tabla (siempre abre así) o tablero (columnas por estado). */
type Modo = "tabla" | "tablero";

/*
  La tabla muestra solo 5 estados (28-nov-2026, Alex: «¿por qué tantas?»). El Coordinador sigue con sus 12 por dentro;
  aquí se juntan: En fila (Idea, Por aprobar, Aprobado), En curso (Planeando, Plan listo, En curso, Subiendo), Por revisar,
  Hecho y Error (Error y Fallido). El modo Tablero sigue con las 10 columnas.
*/
// Como etiqueta con ícono (estilo Notion): el de En curso es naranja y gira solo si se está trabajando de verdad.
const ESTADOS_DE_LA_TABLA = [
  { clave: "en_fila", nombre: "En fila", icono: CircleDashed, colorDelIcono: "text-zinc-400" },
  { clave: "en_curso", nombre: "En curso", icono: Loader, colorDelIcono: "text-orange-500" },
  { clave: "por_revisar", nombre: "Por revisar", icono: Eye, colorDelIcono: "text-sky-500" },
  { clave: "hecho", nombre: "Hecho", icono: CircleCheck, colorDelIcono: "fill-emerald-500 text-white dark:text-card" },
  { clave: "error", nombre: "Error", icono: CircleX, colorDelIcono: "fill-rose-500 text-white dark:text-card" },
] as const;
/** Estados en que el Coordinador está trabajando ahora (no esperando a nadie): ahí el ícono gira. */
const TRABAJANDO = new Set(["PLANEANDO", "EN_CURSO", "SUBIENDO"]);
const ESTADO_DE_LA_COLUMNA: Record<string, (typeof ESTADOS_DE_LA_TABLA)[number]["clave"]> = {
  por_aprobar: "en_fila",
  aprobado: "en_fila",
  planeando: "en_curso",
  plan_listo: "en_curso",
  en_curso: "en_curso",
  subiendo: "en_curso",
  por_revisar: "por_revisar",
  hecho: "hecho",
  error: "error",
  fallido: "error",
};
const estadoDeLaTabla = (columna: string) =>
  ESTADOS_DE_LA_TABLA.find((estado) => estado.clave === ESTADO_DE_LA_COLUMNA[columna]) ?? ESTADOS_DE_LA_TABLA[0];


export function VistaDeFeatures() {
  const router = useRouter();
  const [tablero, setTablero] = useState<TableroDeFeatures | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [area, setArea] = useState("");
  const [estado, setEstado] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [prioridad, setPrioridad] = useState("");
  const [modo, elegirModo] = useState<Modo>("tabla");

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
        repo: null,
        prioridad: prioridad === "" ? null : (prioridad as Prioridad),
      }).filter((tarjeta) => {
        const buscado = busqueda.trim().toLowerCase();
        return !buscado || `${tarjeta.codigo} ${tarjeta.titulo}`.toLowerCase().includes(buscado);
      }),
    }));
  }, [tablero, area, prioridad, busqueda]);

  // La tabla: todas en una lista, en el orden de las columnas (por estado), con el nombre de su columna.
  const filas = useMemo(() => {
    const todas = columnas.flatMap((columna) => columna.tarjetas.map((tarjeta) => ({ ...tarjeta, estadoDeLaTabla: estadoDeLaTabla(columna.clave) })));
    // Orden (28-nov-2026, Alex): primero lo que el Coordinador está trabajando ahora, después lo que espera algo
    // (Por revisar, Error), luego la fila. Lo Hecho no sale salvo que se pida con Filtros → Estado → Hecho.
    const lugar = (fila: (typeof todas)[number]) => {
      const orden = ["en_curso", "por_revisar", "error", "en_fila", "hecho"].indexOf(fila.estadoDeLaTabla.clave);
      return orden * 2 + (fila.estadoDeLaTabla.clave === "en_curso" && !TRABAJANDO.has(fila.estado) ? 1 : 0);
    };
    return todas
      .filter((fila) => (estado ? fila.estadoDeLaTabla.clave === estado : fila.estadoDeLaTabla.clave !== "hecho"))
      .sort((a, b) => lugar(a) - lugar(b));
  }, [columnas, estado]);

  const hayFiltros = area !== "" || prioridad !== "" || estado !== "" || busqueda.trim() !== "";
  const limpiar = () => {
    setArea("");
    setPrioridad("");
    setEstado("");
    setBusqueda("");
  };

  // Lo que se puede filtrar (el botón «Filtros»): el Estado solo en la Tabla (en el Tablero ya son las columnas).
  const atributos: AtributoDeFiltro[] = [
    ...(modo === "tabla"
      ? [{ clave: "estado", nombre: "Estado", icono: CircleDot, opciones: ESTADOS_DE_LA_TABLA.map((uno) => ({ valor: uno.clave, nombre: uno.nombre })) }]
      : []),
    {
      clave: "area",
      nombre: "Área",
      icono: Layers,
      opciones: [...(tablero?.areas ?? []).map((nombre) => ({ valor: nombre, nombre })), { valor: SIN_AREA, nombre: "Sin área" }],
    },
    { clave: "prioridad", nombre: "Prioridad", icono: Flag, opciones: PRIORIDADES.map((clave) => ({ valor: clave, nombre: NOMBRE_DE_PRIORIDAD[clave] })) },
  ];
  const valores: Record<string, string> = { estado, area, prioridad };
  const elegirFiltro = (clave: string, valor: string) => {
    if (clave === "estado") setEstado(valor);
    if (clave === "area") setArea(valor);
    if (clave === "prioridad") setPrioridad(valor);
  };
  const barraDeFiltros = (
    <FiltrosDeDesarrollos
      atributos={atributos}
      valores={valores}
      alElegir={elegirFiltro}
      busqueda={busqueda}
      alBuscar={setBusqueda}
      hayFiltros={hayFiltros}
      alLimpiar={limpiar}
    />
  );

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
        <h2 id="titulo-features" className="mr-auto text-lg font-semibold">
          Desarrollos
        </h2>
        {/* Un solo cuadrito con todo (28-nov-2026, pedido de Alex): la vista, el mapa y Actualizar. */}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                className="size-10 shrink-0 bg-white md:size-9 dark:bg-card"
                aria-label="Vista y opciones"
                title="Vista y opciones"
              />
            }
          >
            {leyendo ? <Loader2 className="size-4 animate-spin" /> : <LayoutGrid className="size-4" />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => elegirModo("tabla")}>
              <Table2 />
              Tabla
              {modo === "tabla" ? <Check className="ml-auto" /> : null}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => elegirModo("tablero")}>
              <Columns3 />
              Tablero
              {modo === "tablero" ? <Check className="ml-auto" /> : null}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!tablero?.areaFeaturesId} onClick={verComoMapa}>
              <IconoMapa />
              Ver como mapa
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => window.location.assign(`${RUTA_DEL_INICIO}?vista=coordinador`)}>
              <Activity />
              Coordinador en vivo
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={leyendo} onClick={() => void leer()}>
              <RefreshCw />
              Actualizar
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!tablero ? (
        <Loader2 className="mx-auto animate-spin text-muted-foreground" aria-label="Cargando" />
      ) : modo === "tabla" ? (
        <div className="overflow-hidden rounded-xl border bg-white shadow-sm dark:bg-card">
          <div className="border-b px-3 py-2">{barraDeFiltros}</div>
          <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[38rem] table-fixed border-collapse text-xs">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-20 px-3 py-2 font-medium">Código</th>
                <th className="w-[45%] px-3 py-2 font-medium">Desarrollo</th>
                <th className="w-36 px-3 py-2 font-medium">Estado</th>
                <th className="w-40 px-3 py-2 font-medium">Área</th>
                <th className="w-24 px-3 py-2 font-medium">Prioridad</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((fila) => (
                <tr
                  key={fila.id}
                  tabIndex={0}
                  onClick={() => router.push(fichaDesdeDesarrollos(fila.id))}
                  onKeyDown={(evento) => {
                    if (evento.key === "Enter") router.push(fichaDesdeDesarrollos(fila.id));
                  }}
                  className="cursor-pointer border-t hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
                >
                  <td className="px-3 py-2.5 text-xs tabular-nums text-muted-foreground">{fila.codigo}</td>
                  {/* Una sola línea con «…» al final; el nombre entero, al pasar el mouse. */}
                  <td className="max-w-0 px-3 py-2.5 font-medium">
                    <span className="block truncate" title={fila.titulo}>
                      {fila.titulo}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border bg-white px-2 py-0.5 text-xs text-foreground dark:bg-card">
                      <fila.estadoDeLaTabla.icono
                        className={cn(
                          "size-3.5 shrink-0",
                          fila.estadoDeLaTabla.colorDelIcono,
                          TRABAJANDO.has(fila.estado) && "animate-spin [animation-duration:2.5s] motion-reduce:animate-none",
                        )}
                        aria-hidden
                      />
                      {fila.estadoDeLaTabla.nombre}
                    </span>
                  </td>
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
                </tr>
              ))}
              {filas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-10 text-center text-sm text-muted-foreground">
                    {hayFiltros ? "Ningún desarrollo con estos filtros." : "Todavía no hay desarrollos."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          </div>
        </div>
      ) : (
        <>
        <div className="rounded-xl border bg-white px-3 py-2 shadow-sm dark:bg-card">{barraDeFiltros}</div>
        {/* Columnas de ancho fijo en una fila que se desliza a los lados: no ensanchan la página en el celular. */}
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
                      onClick={() => router.push(fichaDesdeDesarrollos(tarjeta.id))}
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
        </>
      )}
    </section>
  );
}
