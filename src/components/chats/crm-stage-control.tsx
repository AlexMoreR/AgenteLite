"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import { updateCrmStageAction } from "@/app/actions/crm-actions";
import { refrescarTrasAccionDelChat } from "@/components/chats/refrescar-tras-accion-del-chat";
import {
  CRM_LOST_REASONS,
  CRM_STAGE_META,
  CRM_STAGE_ORDER,
  LARGO_DEL_OTRO_MOTIVO,
  MOTIVO_OTRO,
  motivoOtroConDetalle,
} from "@/features/crm/domain/crm-config";
import type { CrmStage } from "@/features/crm/types";
import { CampoDeCotizacion } from "@/features/crm/components/CampoDeCotizacion";
import { normalizarCotizacion } from "@/features/crm/domain/cotizacion-de-gestion";

/**
 * Cuanta gente hay en cada etapa, compartido por todas las filas.
 *
 * El selector se abre desde cientos de conversaciones: si cada una pidiera el conteo, abrir la
 * lista serian cientos de consultas para un numero que cambia de a poco. Se pide una vez y se
 * reusa durante medio minuto.
 */
const VIDA_DEL_CONTEO_MS = 30_000;
let conteoEnMemoria: { datos: Record<string, number>; pedidoEn: number } | null = null;
let conteoEnVuelo: Promise<Record<string, number>> | null = null;

async function traerConteoDeEtapas(): Promise<Record<string, number>> {
  if (conteoEnMemoria && Date.now() - conteoEnMemoria.pedidoEn < VIDA_DEL_CONTEO_MS) {
    return conteoEnMemoria.datos;
  }
  if (conteoEnVuelo) {
    return conteoEnVuelo;
  }

  conteoEnVuelo = fetch("/api/cliente/crm/conteo-etapas", {
    credentials: "same-origin",
    cache: "no-store",
  })
    .then((respuesta) => (respuesta.ok ? respuesta.json() : null))
    .then((datos: { conteo?: Record<string, number> } | null) => {
      const conteo = datos?.conteo ?? {};
      conteoEnMemoria = { datos: conteo, pedidoEn: Date.now() };
      return conteo;
    })
    .catch(() => ({}))
    .finally(() => {
      conteoEnVuelo = null;
    });

  return conteoEnVuelo;
}

type CrmStageControlProps = {
  contactId: string;
  stage: CrmStage;
  /**
   * Como se abre el selector.
   *
   * "pill" es el boton de color con el nombre de la etapa (cabecera del chat). "chip" es la
   * chapita chica que va en la fila de etiquetas de la lista de chats: ahi tiene que verse como
   * una etiqueta mas, no como un boton, pero se toca y abre el mismo selector.
   */
  variant?: "pill" | "chip";
  /**
   * El chat abierto donde esta el control (la cabecera del chat). Con un chat de WhatsApp normal,
   * cambiar la etapa ya no vuelve a pedir la pantalla entera: trae solo ese chat y su fila (ver
   * refrescar-tras-accion-del-chat.ts). Sin esto (la fila de la lista) queda como siempre.
   */
  conversationId?: string;
  source?: "agent" | "official";
};


// Color de relleno del botón por etapa.
const STAGE_BUTTON_CLASS: Record<CrmStage, string> = {
  NUEVO: "bg-slate-400 hover:bg-slate-500",
  CALIFICADO: "bg-cyan-500 hover:bg-cyan-600",
  PROPUESTA: "bg-yellow-500 hover:bg-yellow-600",
  NEGOCIACION: "bg-orange-500 hover:bg-orange-600",
  GANADO: "bg-emerald-500 hover:bg-emerald-600",
  PERDIDO: "bg-red-600 hover:bg-red-700",
};

export function CrmStageControl({ contactId, stage, variant = "pill", conversationId, source = "agent" }: CrmStageControlProps) {
  const chatAbierto = source === "agent" && conversationId?.trim() ? conversationId.trim() : null;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [currentStage, setCurrentStage] = useState<CrmStage>(stage);
  const [error, setError] = useState<string | null>(null);
  // Segundo paso del modal: eligio "Descartado" y falta el motivo.
  const [askingLostReason, setAskingLostReason] = useState(false);
  // Tercer paso: eligio "Otro" y tiene que escribir cual fue la razon.
  const [escribiendoOtro, setEscribiendoOtro] = useState(false);
  const [otroDetalle, setOtroDetalle] = useState("");
  // Paso de Ganado: el numero de cotizacion de Gestion, obligatorio (ver cotizacion-de-gestion.ts).
  const [pidiendoCotizacion, setPidiendoCotizacion] = useState(false);
  const [cotizacion, setCotizacion] = useState("");
  // Para leerlo desde los oyentes de la ventana sin volver a registrarlos. Escribiendo la razon de
  // "Otro" o la cotizacion, el panel no se cierra al aparecer el teclado del celular.
  const escribiendoOtroRef = useRef(false);
  useEffect(() => {
    escribiendoOtroRef.current = escribiendoOtro || pidiendoCotizacion;
  }, [escribiendoOtro, pidiendoCotizacion]);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setCurrentStage(stage);
  }, [stage]);

  const commitStage = useCallback(
    (nextStage: CrmStage, lostReason?: string, wonQuoteRef?: string) => {
      setError(null);
      const previousStage = currentStage;
      setCurrentStage(nextStage);
      setOpen(false);
      setAskingLostReason(false);
      setEscribiendoOtro(false);
      setOtroDetalle("");
      setPidiendoCotizacion(false);
      setCotizacion("");
      startTransition(async () => {
        const result = await updateCrmStageAction({
          contactId,
          status: nextStage,
          lostReason,
          wonQuoteRef,
          ...(chatAbierto ? { desdeElChat: true, conversationIdDelChat: chatAbierto } : {}),
        });
        if (result?.error) {
          setCurrentStage(previousStage);
          setError(result.error);
          // Antes el error solo quedaba en el `title` del boton y nadie lo veia: la etapa volvia
          // atras sin explicacion.
          toast.error(result.error, { duration: 10000 });
          return;
        }
        /*
          Desde el chat abierto: solo ese chat y su fila (la etapa ya se ve, es optimista). Si el
          contacto tiene otro chat, esa fila tambien cambio de etapa: ahi la pantalla entera.
        */
        if (chatAbierto && !result.tocaOtrosChats) {
          void refrescarTrasAccionDelChat({ conversationId: chatAbierto, refrescarTodo: () => router.refresh() });
          return;
        }
        router.refresh();
      });
    },
    [chatAbierto, contactId, currentStage, router],
  );

  const handleSelect = useCallback(
    (nextStage: CrmStage) => {
      if (nextStage === currentStage) {
        setOpen(false);
        return;
      }

      // Descartar pide el motivo en un segundo paso, dentro del mismo modal. Es el unico dato
      // del CRM que no se puede deducir de la conversacion —por que se cayo la venta lo sabe
      // solo quien vende— y sin el, el informe de razones de perdida no existe. Se pregunta
      // aca, en el momento en que ella ya tiene la respuesta en la cabeza, y no despues.
      if (nextStage === "PERDIDO") {
        setError(null);
        setAskingLostReason(true);
        return;
      }

      // Ganado pide el numero de cotizacion de Gestion, en el mismo panel (Alex, 02-10-2026).
      if (nextStage === "GANADO") {
        setError(null);
        setCotizacion("");
        setPidiendoCotizacion(true);
        return;
      }

      commitStage(nextStage);
    },
    [commitStage, currentStage],
  );

  const currentLabel = CRM_STAGE_META[currentStage].label;

  /*
    Cerrar tocando afuera o con Escape.

    Un modal se cierra solo con su boton; un panel anclado tiene que cerrarse como cualquier menu,
    porque uno lo abre de paso y sigue trabajando.
  */
  const menuRef = useRef<HTMLDivElement | null>(null);
  const botonRef = useRef<HTMLButtonElement | null>(null);
  /*
    El panel se dibuja FUERA de la lista, contra la pantalla.

    Dentro de la fila quedaba cortado: la lista de chats tiene su propio recorte y su scroll, y
    cualquier cosa que se salga de la fila se corta contra ese borde. Se veia apenas una franja
    blanca asomando. Por eso se mide donde quedo la etiqueta y se dibuja encima de todo.
  */
  const [posicion, setPosicion] = useState<{
    left: number;
    /** Se ancla por ARRIBA o por ABAJO, segun de que lado haya lugar. */
    top?: number;
    bottom?: number;
    alto: number;
  } | null>(null);
  const [conteo, setConteo] = useState<Record<string, number>>(() => conteoEnMemoria?.datos ?? {});

  useEffect(() => {
    if (!open) {
      setPosicion(null);
      return;
    }

    const ubicar = () => {
      const caja = botonRef.current?.getBoundingClientRect();
      if (!caja) {
        return;
      }
      const ancho = 224;
      const margen = 12;
      // Se pega al boton, pero sin salirse de la pantalla por ninguno de los dos lados.
      const izquierda = Math.min(
        Math.max(margen, caja.left),
        Math.max(margen, window.innerWidth - ancho - margen),
      );

      /*
        Se abre para ARRIBA cuando abajo no hay lugar.

        Salia siempre para abajo, asi que al tocar una etiqueta de las ultimas filas la lista de
        etapas nacia contra el borde de la pantalla y se veia cortada por la mitad: justo las
        etapas de mas abajo, que son las que uno va a elegir.

        Anclando por `bottom` no hace falta saber cuanto mide el panel antes de dibujarlo: se le
        dice donde termina y el crece hacia arriba solo.
      */
      const espacioAbajo = window.innerHeight - caja.bottom - margen;
      const espacioArriba = caja.top - margen;
      const abreAbajo = espacioAbajo >= 240 || espacioAbajo >= espacioArriba;

      setPosicion(
        abreAbajo
          ? { left: izquierda, top: caja.bottom + 6, alto: Math.max(120, espacioAbajo - 6) }
          : {
              left: izquierda,
              bottom: window.innerHeight - caja.top + 6,
              alto: Math.max(120, espacioArriba - 6),
            },
      );
    };

    ubicar();
    // El conteo se pide al ABRIR, no al pintar la fila: si no, serian cientos de consultas por
    // un dato que casi nadie mira.
    void traerConteoDeEtapas().then(setConteo);
    /*
      Si la lista se desplaza con el panel abierto se cierra: seguirlo seria peor -quedaria
      flotando lejos de la fila que lo abrio-.

      PERO no el desplazamiento que provoca el propio clic. Al tocar la chapita, el navegador le
      da el foco al boton y desplaza la lista para dejarlo a la vista; eso disparaba el cierre en
      el mismo instante en que se abria. Medido: al enfocar una chapita de las de abajo, la lista
      salta de 0 a 2042 pixeles. El panel se abria y moria, y desde afuera se veia como que el
      boton no hacia nada. Justo las filas de mas abajo, que son las que uno mira.

      Por eso se ignoran los desplazamientos de los primeros 400 ms: es el tiempo del salto del
      navegador, y nadie alcanza a desplazar a mano en ese rato.
    */
    const abiertoDesde = Date.now();
    const cerrar = () => {
      if (Date.now() - abiertoDesde < 400) {
        return;
      }
      /*
        Escribiendo adentro del panel (la razon de "Otro") NO se cierra.

        En el celular, tocar el campo abre el teclado: la pantalla cambia de alto y se desplaza para
        mostrar el campo. Eso disparaba este cierre y la asesora no alcanzaba a escribir nada
        (14-sep-2026). Mientras el foco este adentro, el panel solo se reacomoda.
      */
      /*
        Y tampoco mientras se esta en el paso de escribir la razon, aunque el foco ya no este en el campo.

        Al tocar "Descartar" en el celular, el campo pierde el foco, el teclado se cierra y la pantalla
        cambia de alto ANTES de que llegue el toque: el panel se cerraba y el descarte no se guardaba
        (Maria, 14-sep-2026). En ese paso el panel solo se cierra con Descartar, la flecha o tocando afuera.
      */
      if (escribiendoOtroRef.current || menuRef.current?.contains(document.activeElement)) {
        ubicar();
        return;
      }
      setOpen(false);
    };
    window.addEventListener("resize", cerrar);
    window.addEventListener("scroll", cerrar, true);
    return () => {
      window.removeEventListener("resize", cerrar);
      window.removeEventListener("scroll", cerrar, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const alTocarAfuera = (evento: MouseEvent) => {
      const destino = evento.target as Node;
      // El panel vive fuera de este contenedor, asi que se revisan los dos por separado.
      if (
        !menuRef.current?.contains(destino) &&
        !botonRef.current?.contains(destino)
      ) {
        setOpen(false);
        setAskingLostReason(false);
        setPidiendoCotizacion(false);
      }
    };
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") {
        setOpen(false);
        setAskingLostReason(false);
        setPidiendoCotizacion(false);
      }
    };
    document.addEventListener("mousedown", alTocarAfuera);
    document.addEventListener("keydown", alTeclear);
    return () => {
      document.removeEventListener("mousedown", alTocarAfuera);
      document.removeEventListener("keydown", alTeclear);
    };
  }, [open]);

  return (
    /*
      Panel anclado a la etiqueta, NO un modal.

      Cambiar de etapa es un gesto chico y frecuente: un modal a pantalla completa tapa la
      conversacion, oscurece todo y hay que cerrarlo aparte. Se abre pegado a la etiqueta que
      tocaste, como el panel de filtros, y se cierra tocando afuera.
    */
    <div className="relative inline-flex max-w-full">
      <button
        ref={botonRef}
        type="button"
        disabled={isPending}
        /*
          El clic no le da el foco al boton, y asi el navegador no desplaza la lista.

          Es la mitad del arreglo: sin esto, el salto ocurre igual y el panel aparece corrido de
          la fila que lo abrio. Con teclado el boton se sigue enfocando normal.
        */
        onMouseDown={(evento) => evento.preventDefault()}
        onClick={() => setOpen((abierto) => !abierto)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={error ?? `Etapa CRM: ${currentLabel}`}
        className={
          variant === "chip"
            ? `inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-full border px-1.5 py-[2px] text-[10px] font-semibold leading-[1.3] transition disabled:opacity-60 ${CRM_STAGE_META[currentStage].borderClassName} ${CRM_STAGE_META[currentStage].backgroundClassName} ${CRM_STAGE_META[currentStage].accentClassName}`
            : `inline-flex h-7 max-w-[160px] items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-white transition disabled:opacity-60 ${STAGE_BUTTON_CLASS[currentStage]}`
        }
      >
        <span className="truncate">{currentLabel}</span>
        {variant === "chip" ? null : <ChevronDown className="h-3 w-3 shrink-0 opacity-80" />}
      </button>

      {open && posicion && typeof document !== "undefined"
        ? createPortal(
        <div
          ref={menuRef}
          /*
            Los clics del panel NO salen del panel.

            El panel se dibuja en otra parte de la pagina (portal), pero para React sigue estando
            DENTRO de la fila de la lista, que es un enlace al chat y corta los clics con
            preventDefault. El clic en "Descartar" (motivo Otro) o "Marcar Ganado" subia hasta ahi
            y el preventDefault cancelaba el envio del formulario: el boton no hacia nada (Alex,
            05-10-2026). Cortandolo aca, el formulario se envia y el chat no se abre.
          */
          onClick={(evento) => evento.stopPropagation()}
          style={{
            ...(posicion.top === undefined ? {} : { top: posicion.top }),
            ...(posicion.bottom === undefined ? {} : { bottom: posicion.bottom }),
            left: posicion.left,
            width: 224,
            // Si aun asi no entra -una pantalla muy baja, el teclado abierto-, se desplaza adentro.
            maxHeight: posicion.alto,
          }}
          className="fixed z-[100] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover shadow-[0_18px_50px_-24px_rgba(15,23,42,0.35)]"
        >
          {/*
            Sin titulo: la lista de etapas de colores ya dice que es esto, y el renglon gastaba
            espacio en una pantalla de celular. La cabecera queda solo para poder VOLVER cuando se
            esta eligiendo el motivo de la perdida.
          */}
          {pidiendoCotizacion ? (
            <button
              type="button"
              onClick={() => setPidiendoCotizacion(false)}
              className="flex w-full items-center gap-1.5 border-b border-border px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground transition hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Venta ganada
            </button>
          ) : null}
          {askingLostReason ? (
            <button
              type="button"
              onClick={() => (escribiendoOtro ? setEscribiendoOtro(false) : setAskingLostReason(false))}
              className="flex w-full items-center gap-1.5 border-b border-border px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground transition hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              ¿Por qué se perdió?
            </button>
          ) : null}

          <div className="max-h-[60vh] overflow-y-auto py-1">
            {pidiendoCotizacion ? (
              <form
                className="space-y-2 px-3 py-2"
                onSubmit={(evento) => {
                  evento.preventDefault();
                  if (normalizarCotizacion(cotizacion)) {
                    commitStage("GANADO", undefined, cotizacion);
                  }
                }}
              >
                <CampoDeCotizacion valor={cotizacion} onCambio={setCotizacion} autoFocus />
                <button
                  type="submit"
                  disabled={isPending || !normalizarCotizacion(cotizacion)}
                  className="w-full rounded-md bg-emerald-600 px-3 py-1.5 text-[13px] font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  Marcar Ganado
                </button>
              </form>
            ) : askingLostReason && escribiendoOtro ? (
              <form
                className="space-y-2 px-3 py-2"
                onSubmit={(evento) => {
                  evento.preventDefault();
                  if (otroDetalle.trim()) {
                    commitStage("PERDIDO", motivoOtroConDetalle(otroDetalle));
                  }
                }}
              >
                <input
                  autoFocus
                  value={otroDetalle}
                  maxLength={LARGO_DEL_OTRO_MOTIVO}
                  onChange={(evento) => setOtroDetalle(evento.target.value)}
                  placeholder="¿Cuál fue la razón?"
                  // 16px en el celular: por debajo de eso el iPhone hace zoom al tocar el campo.
                  className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-[16px] text-foreground outline-none focus:border-[var(--primary)] md:text-[13px]"
                />
                <button
                  type="submit"
                  disabled={isPending || !otroDetalle.trim()}
                  className="w-full rounded-md bg-red-600 px-3 py-1.5 text-[13px] font-medium text-white transition hover:bg-red-700 disabled:opacity-50"
                >
                  Descartar
                </button>
              </form>
            ) : askingLostReason
              ? CRM_LOST_REASONS.map((reason) => (
                  <button
                    key={reason.value}
                    type="button"
                    disabled={isPending}
                    onClick={() =>
                      reason.value === MOTIVO_OTRO ? setEscribiendoOtro(true) : commitStage("PERDIDO", reason.value)
                    }
                    className="flex w-full items-center px-3 py-2 text-left text-[13px] text-foreground transition hover:bg-muted disabled:opacity-50"
                  >
                    {reason.label}
                  </button>
                ))
              : CRM_STAGE_ORDER.map((stageValue) => (
                  <button
                    key={stageValue}
                    type="button"
                    disabled={isPending}
                    onClick={() => handleSelect(stageValue)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition hover:bg-muted disabled:opacity-50"
                  >
                    {/* La MISMA pastilla que se ve en la lista y en el chat. */}
                    <span
                      className={`inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-[3px] text-[12px] font-semibold leading-[1.3] ${CRM_STAGE_META[stageValue].borderClassName} ${CRM_STAGE_META[stageValue].backgroundClassName} ${CRM_STAGE_META[stageValue].accentClassName}`}
                    >
                      {CRM_STAGE_META[stageValue].label}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {/*
                        Cuanta gente hay ahi. Ver que "Tibio" tiene 0 y "Frio" mil dice mas del
                        embudo que cualquier informe, y lo dice justo cuando uno va a mover a
                        alguien.
                      */}
                      {conteo[stageValue] === undefined ? null : (
                        <span className="text-[12px] font-medium tabular-nums text-muted-foreground">
                          {conteo[stageValue]}
                        </span>
                      )}
                      {stageValue === currentStage ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : null}
                    </span>
                  </button>
                ))}
          </div>
        </div>,
        document.body,
          )
        : null}
    </div>
  );
}
