"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Ban,
  Check,
  ChevronLeft,
  CircleCheck,
  Clock3,
  Copy,
  MoreVertical,
  Pin,
  PinOff,
  RotateCcw,
  Tag as TagIcon,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react";
import { toast } from "sonner";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { assignChatAction, updateConversationStatusAction, type AssignableMember } from "@/app/actions/chats-actions";
import { pedirMiembros } from "@/components/chats/assign-chat-control";
import {
  CHAT_SNOOZED_EVENT,
  CHAT_STATUS_CHANGED_EVENT,
  type ChatSnoozedDetail,
  type ChatStatusChangedDetail,
} from "@/components/chats/chat-inbox-types";
import { irALaBandejaLimpia } from "@/components/chats/ir-a-la-bandeja-limpia";
import { snoozeLeadAction } from "@/app/actions/crm-actions";
import { fijarChatAction } from "@/app/actions/chats-fijados-actions";
import { ponerFijados } from "@/components/chats/chats-fijados-store";
import { usePuedeBloquear } from "@/components/chats/permisos-de-la-bandeja-store";
import { bloquearContactoAction } from "@/app/actions/bloqueo-actions";
import { getContactTagIdsAction, toggleContactTagAction, type EtiquetaItem } from "@/app/actions/chats-actions";
import { etiquetasQueCoinciden, pedirEtiquetas } from "@/components/chats/chat-tags-control";
import { getTagBadgeColors } from "@/lib/tag-badge";

/**
 * El menú de una fila de la bandeja.
 *
 * Son las decisiones que se toman REPASANDO la lista, sin abrir cada chat: resolver lo que ya se
 * cerró, posponer lo que sigue pero no hoy, y copiar el número para pegarlo en otro lado. La
 * etapa NO está acá a propósito: se cambia tocando su chapita, que es lo que uno intenta al verla.
 *
 * "Asignar asesora" SÍ se resuelve acá, y "Etiquetas" abre la conversación. La diferencia es
 * cuándo se pide el dato: la lista del equipo se pide al TOCAR el botón, no al dibujar la fila,
 * así que los 1.800 chats de la bandeja siguen sin costar una consulta cada uno. Además se
 * comparte la misma lista cacheada del selector del chat (un pedido por minuto para toda la
 * pantalla).
 *
 * Antes este botón solo llevaba al chat: prometía asignar y lo único que hacía era navegar, así
 * que desde la bandeja no había forma de quitarle un chat a alguien ni de pasárselo a otra
 * (Alex, 25-09-2026, mirando la pantalla de Stheffani).
 */

const POSPONER_HORAS = 24;

export function ConversationRowMenu({
  chatKey,
  fijado = false,
  conversationId,
  source = "agent",
  contactId,
  phoneNumber,
  status,
  chatHref,
}: {
  /** La clave con prefijo (`agent:` / `official:`), que es como se guardan los fijados. */
  chatKey: string;
  fijado?: boolean;
  conversationId: string;
  /*
    De donde sale la conversacion. Las de la API oficial viven en otra tabla, y resolverlas
    buscandolas entre las del agente no las encuentra nunca.
  */
  source?: "agent" | "official";
  contactId: string | null;
  phoneNumber: string | null;
  status: "OPEN" | "PENDING" | "CLOSED" | "ARCHIVED";
  chatHref: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [isPending, startTransition] = useTransition();
  // Segunda vista del mismo menú: la lista del equipo.
  const [vistaAsignar, setVistaAsignar] = useState(false);
  const [miembros, setMiembros] = useState<AssignableMember[] | null>(null);
  const [errorMiembros, setErrorMiembros] = useState<string | null>(null);
  const [asignando, setAsignando] = useState(false);
  /*
    Cuarta vista: las etiquetas, con buscador, sin abrir el chat (Alex, 03-10-2026). Antes
    "Etiquetas" llevaba al chat, y para etiquetar diez filas habia que entrar a diez chats. La
    lista del negocio sale de la misma cache que el selector del chat; la de este contacto se pide
    al abrir.
  */
  const [vistaEtiquetas, setVistaEtiquetas] = useState(false);
  const [etiquetas, setEtiquetas] = useState<EtiquetaItem[] | null>(null);
  const [asignadas, setAsignadas] = useState<Set<string>>(new Set());
  const [busquedaEtiqueta, setBusquedaEtiqueta] = useState("");
  const [errorEtiquetas, setErrorEtiquetas] = useState<string | null>(null);
  // Tercera vista: confirmar el bloqueo. Bloquear corta al cliente en WhatsApp: no va de un toque.
  const [vistaBloquear, setVistaBloquear] = useState(false);
  const puedeBloquear = usePuedeBloquear() && source === "agent" && Boolean(contactId);
  const resuelto = status === "CLOSED" || status === "ARCHIVED";

  const cerrarYCorrer = useCallback((accion: () => Promise<void>) => {
    setAbierto(false);
    startTransition(async () => {
      await accion();
    });
  }, []);

  const alternarResuelto = () =>
    cerrarYCorrer(async () => {
      const resultado = await updateConversationStatusAction({
        conversationId,
        status: resuelto ? "OPEN" : "CLOSED",
        source,
      });
      if (resultado?.error) {
        toast.error(resultado.error);
        return;
      }
      toast.success(resuelto ? "Conversación reabierta" : "Conversación resuelta");
      /*
        La bandeja escucha esto para sacar la fila en el acto.

        Su refresco solo agrega y actualiza, nunca quita: sin el aviso, uno resolvia desde el menu
        y el chat se quedaba ahi, como si no hubiera pasado nada. Es lo mismo que ya hace el boton
        "Resolver" de adentro del chat.
      */
      window.dispatchEvent(
        new CustomEvent<ChatStatusChangedDetail>(CHAT_STATUS_CHANGED_EVENT, {
          detail: { conversationId, source, resolved: !resuelto },
        }),
      );
      irALaBandejaLimpia(router, !resuelto, conversationId);
    });

  const posponer = () =>
    cerrarYCorrer(async () => {
      if (!contactId) {
        return;
      }
      const hasta = new Date(Date.now() + POSPONER_HORAS * 60 * 60 * 1000);
      const resultado = await snoozeLeadAction({ contactId, hasta: hasta.toISOString() });
      if (resultado?.error) {
        toast.error(resultado.error);
        return;
      }
      toast.success("Pospuesto hasta mañana");
      router.refresh();
    });

  /*
    La lista del equipo se pide al TOCAR "Asignar asesora", no antes: es lo que permite tenerla
    en la fila sin que la bandeja pague una consulta por cada uno de sus 1.800 chats.
  */
  const abrirAsignar = useCallback(() => {
    setVistaAsignar(true);
    if (miembros !== null || errorMiembros) {
      return;
    }
    void pedirMiembros().then((resultado) => {
      if (resultado.error || !resultado.members) {
        setErrorMiembros(resultado.error ?? "No se pudo cargar el equipo");
        return;
      }
      setMiembros(resultado.members);
    });
  }, [miembros, errorMiembros]);

  const asignar = useCallback(
    (userId: string | null) => {
      if (asignando) {
        return;
      }
      setAsignando(true);
      startTransition(async () => {
        const resultado = await assignChatAction({
          conversationId,
          assignToUserId: userId,
          source,
          // La lista se reordena sola cuando entra un mensaje: si algun dia aparecen asignaciones
          // que nadie recuerda haber hecho, saber que salieron de aca es la mitad de la respuesta.
          origen: "menu-de-la-lista",
        }).catch(() => ({ error: "No se pudo asignar" }));
        setAsignando(false);

        if (resultado.error) {
          toast.error(resultado.error);
          return;
        }

        toast.success(userId ? "Chat asignado" : "Asignación quitada");
        setAbierto(false);
        setVistaAsignar(false);
        router.refresh();
      });
    },
    [asignando, conversationId, source, router],
  );

  /*
    Fijar arriba de la bandeja, como en WhatsApp: hasta 3 y solo para quien lo fija (ver
    lib/chats-fijados). La lista se reordena en el acto con lo que devuelve el servidor.
  */
  const alternarFijado = () =>
    cerrarYCorrer(async () => {
      const resultado = await fijarChatAction({ chatKey, fijar: !fijado }).catch(() => ({
        error: "No se pudo fijar",
      }));
      if ("error" in resultado) {
        toast.error(resultado.error);
        return;
      }
      ponerFijados(resultado.fijados);
      toast.success(fijado ? "Chat desfijado" : "Chat fijado arriba");
    });

  /*
    Bloquear: en WhatsApp, en todas las lineas donde tiene chat, y fuera de la bandeja y del CRM
    (ver lib/bloqueo-de-contactos). Solo duenio y admin; se desbloquea desde Contactos.
  */
  const bloquear = () =>
    cerrarYCorrer(async () => {
      if (!contactId) {
        return;
      }
      const resultado = await bloquearContactoAction({ contactId }).catch(() => ({
        error: "No se pudo bloquear",
      }));
      setVistaBloquear(false);
      if ("error" in resultado) {
        toast.error(resultado.error);
        return;
      }
      if (resultado.lineasConError.length > 0) {
        toast.warning(
          `Bloqueado en el CRM, pero en WhatsApp no se pudo en: ${resultado.lineasConError
            .map((fila) => fila.linea)
            .join(", ")}.`,
        );
      } else {
        toast.success("Contacto bloqueado. Se desbloquea desde Contactos.");
      }
      // Salen de la bandeja en el acto todos sus chats, no solo esta fila: puede tener uno por linea.
      for (const id of new Set([conversationId, ...resultado.chatIds])) {
        window.dispatchEvent(
          new CustomEvent<ChatSnoozedDetail>(CHAT_SNOOZED_EVENT, { detail: { conversationId: id, source } }),
        );
      }
      irALaBandejaLimpia(router, true, conversationId);
    });

  const abrirEtiquetas = () => {
    if (!contactId) return;
    setVistaEtiquetas(true);
    setBusquedaEtiqueta("");
    setErrorEtiquetas(null);
    void Promise.all([pedirEtiquetas(), getContactTagIdsAction(contactId)])
      .then(([lista, deEste]) => {
        setEtiquetas(lista.items ?? []);
        setAsignadas(new Set(deEste.tagIds ?? []));
      })
      .catch(() => setErrorEtiquetas("No se pudieron cargar las etiquetas"));
  };

  const alternarEtiqueta = (etiqueta: EtiquetaItem) => {
    if (!contactId || !etiquetas) return;
    const antes = asignadas;
    const despues = new Set(asignadas);
    if (despues.has(etiqueta.id)) despues.delete(etiqueta.id);
    else despues.add(etiqueta.id);
    setAsignadas(despues);
    startTransition(async () => {
      const resultado = await toggleContactTagAction(contactId, etiqueta.id).catch(() => ({ error: "No se pudo guardar" }));
      if (resultado.error) {
        setAsignadas(antes);
        toast.error(resultado.error);
        return;
      }
      // La fila (y el chat, si esta abierto) se enteran por el mismo evento que usa el selector del chat.
      window.dispatchEvent(
        new CustomEvent("chat-tags-updated", {
          detail: {
            contactId,
            tags: etiquetas.filter((item) => despues.has(item.id)).map((item) => ({ label: item.name, color: item.color })),
            assignedTagIds: Array.from(despues),
          },
        }),
      );
    });
  };

  const copiarNumero = () => {
    setAbierto(false);
    if (!phoneNumber) {
      return;
    }
    void navigator.clipboard
      ?.writeText(phoneNumber)
      .then(() => toast.success("Número copiado"))
      .catch(() => toast.error("No se pudo copiar."));
  };

  return (
    /* La fila entera es un enlace al chat: sin cortar el clic, abrir el menú abría la
       conversación por debajo. */
    /*
      Los 3 puntos (Alex, 05-dic-2026): en el computador salen solo al pasar el mouse por la fila
      (y quedan mientras el menú está abierto), y si no, no ocupan lugar; en el celular no salen: ahí se mantiene apretado
      el chat y las opciones aparecen arriba, en la barra (BarraDeSeleccionDeChats).
    */
    <span
      // Flotan arriba a la derecha de la fila, encima del nombre de la línea (que se oculta con
      // group-hover:invisible en conversation-list), sin ocupar lugar: al
      // aparecer no corren la hora ni nada (Alex, 05-dic-2026: "que no agrande, que solo aparezca").
      className={`shrink-0 max-md:hidden md:absolute md:right-2 md:top-0.5 md:z-10 ${
        abierto ? "md:opacity-100" : "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
      }`}
      onClick={(evento) => {
        evento.preventDefault();
        evento.stopPropagation();
      }}
    >
      <Popover
        open={abierto}
        onOpenChange={(siguiente) => {
          setAbierto(siguiente);
          if (!siguiente) {
            setVistaBloquear(false);
            setVistaEtiquetas(false);
          }
        }}
      >
        <PopoverTrigger
          /*
            Se ve de 28 px pero en el celular se toca en 40 px (el before: agranda el area sin mover
            la fila). Con 28 px, errar por poco abria el chat en vez del menu.
          */
          className="relative inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition before:absolute before:-inset-1.5 before:rounded-full before:content-[''] hover:bg-muted hover:text-foreground md:before:hidden"
          aria-label="Acciones de la conversación"
          title="Acciones"
          disabled={isPending}
        >
          <MoreVertical className="size-4" />
        </PopoverTrigger>

        <PopoverContent
          align="end"
          side="bottom"
          sideOffset={6}
          className="w-56 rounded-lg border border-border bg-popover p-1 leading-5 shadow-[0_12px_32px_-12px_rgba(15,23,42,0.30)]"
        >
          {vistaEtiquetas ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => setVistaEtiquetas(false)}
                className="mb-1 flex items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] text-muted-foreground transition hover:text-foreground"
              >
                <ChevronLeft className="size-3.5" />
                Etiquetas
              </button>
              <input
                value={busquedaEtiqueta}
                onChange={(evento) => setBusquedaEtiqueta(evento.target.value)}
                placeholder="Buscar etiqueta"
                aria-label="Buscar etiqueta"
                autoFocus
                className="mx-1 mb-1 h-8 rounded-lg border border-border bg-background px-2.5 text-[16px] text-foreground outline-none focus:border-[var(--primary)] md:text-[13px]"
              />
              <div className="max-h-64 overflow-y-auto">
                {errorEtiquetas ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">{errorEtiquetas}</p>
                ) : etiquetas === null ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Cargando…</p>
                ) : etiquetasQueCoinciden(etiquetas, busquedaEtiqueta).length === 0 ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Ninguna etiqueta con ese nombre.</p>
                ) : (
                  etiquetasQueCoinciden(etiquetas, busquedaEtiqueta).map((etiqueta) => (
                    <button
                      key={etiqueta.id}
                      type="button"
                      onClick={() => alternarEtiqueta(etiqueta)}
                      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition hover:bg-muted"
                    >
                      <TagIcon className="size-3.5 shrink-0 fill-current" style={{ color: getTagBadgeColors(etiqueta.color).color }} />
                      <span className="min-w-0 flex-1 truncate">{etiqueta.name}</span>
                      {asignadas.has(etiqueta.id) ? <Check className="size-3.5 shrink-0 text-[var(--primary)]" /> : null}
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : vistaBloquear ? (
            <div className="flex flex-col gap-2 p-1.5">
              <p className="text-[13px] font-semibold text-foreground">¿Bloquear este contacto?</p>
              <p className="text-[12px] leading-snug text-muted-foreground">
                Se bloquea en WhatsApp: ya no podrá escribir ni llamar a ninguna de nuestras líneas. Sus
                chats salen de la bandeja y del CRM. Se puede desbloquear desde Contactos.
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setVistaBloquear(false)}
                  className="rounded-lg px-3 py-1.5 text-[12.5px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={bloquear}
                  disabled={isPending}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-rose-700 disabled:opacity-60"
                >
                  Bloquear
                </button>
              </div>
            </div>
          ) : vistaAsignar ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => setVistaAsignar(false)}
                className="mb-1 flex items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] text-muted-foreground transition hover:text-foreground"
              >
                <ChevronLeft className="size-3.5" />
                Asignar asesora
              </button>
              <div className="max-h-64 overflow-y-auto">
                {errorMiembros ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">{errorMiembros}</p>
                ) : miembros === null ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Cargando…</p>
                ) : miembros.length === 0 ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">No hay a quién asignar.</p>
                ) : (
                  <>
                    {miembros.map((miembro) => (
                      <Opcion
                        key={miembro.id}
                        icono={<UserRoundCheck className="size-4" />}
                        texto={miembro.name?.trim() || miembro.email}
                        onClick={() => asignar(miembro.id)}
                      />
                    ))}
                    <div className="-mx-1 my-0.5 h-px bg-border" />
                    <Opcion
                      icono={<UserRoundX className="size-4" />}
                      texto="Quitar asignación"
                      onClick={() => asignar(null)}
                    />
                  </>
                )}
              </div>
            </div>
          ) : (
          <>
          <Opcion
            icono={fijado ? <PinOff className="size-4" /> : <Pin className="size-4" />}
            texto={fijado ? "Desfijar chat" : "Fijar chat"}
            onClick={alternarFijado}
          />
          <Opcion
            icono={resuelto ? <RotateCcw className="size-4" /> : <CircleCheck className="size-4" />}
            texto={resuelto ? "Reabrir conversación" : "Marcar como resuelto"}
            onClick={alternarResuelto}
          />
          {contactId ? (
            <Opcion
              icono={<Clock3 className="size-4" />}
              texto="Posponer hasta mañana"
              onClick={posponer}
            />
          ) : null}

          <div className="-mx-1 my-0.5 h-px bg-border" />

          <Opcion
            icono={<UserRoundCheck className="size-4" />}
            texto="Asignar asesora"
            onClick={abrirAsignar}
          />
          {contactId ? (
            <Opcion icono={<TagIcon className="size-4" />} texto="Etiquetas" onClick={abrirEtiquetas} />
          ) : (
            <Opcion
              icono={<TagIcon className="size-4" />}
              texto="Etiquetas"
              onClick={() => {
                setAbierto(false);
                router.push(chatHref);
              }}
            />
          )}

          {phoneNumber ? (
            <>
              <div className="-mx-1 my-0.5 h-px bg-border" />
              <Opcion icono={<Copy className="size-4" />} texto="Copiar número" onClick={copiarNumero} />
            </>
          ) : null}

          {puedeBloquear ? (
            <>
              <div className="-mx-1 my-0.5 h-px bg-border" />
              <Opcion
                icono={<Ban className="size-4" />}
                texto="Bloquear contacto"
                peligro
                onClick={() => setVistaBloquear(true)}
              />
            </>
          ) : null}
          </>
          )}
        </PopoverContent>
      </Popover>
    </span>
  );
}

function Opcion({
  icono,
  texto,
  onClick,
  peligro = false,
}: {
  icono: React.ReactNode;
  texto: string;
  onClick: () => void;
  /** En rojo: acciones que cortan algo con el cliente (bloquear). */
  peligro?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition ${
        peligro
          ? "text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
          : "text-foreground hover:bg-muted"
      }`}
    >
      <span className={`shrink-0 ${peligro ? "" : "text-foreground/80"}`}>{icono}</span>
      <span className="min-w-0 truncate">{texto}</span>
    </button>
  );
}
