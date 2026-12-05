"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { usePresenciaDeChats } from "./usePresenciaDeChats";
import Link from "next/link";
import { BadgeCheck, Check, CheckCheck, Facebook, FileText, Image as ImageIcon, Instagram, LoaderCircle, Lock, Mic, Pin, Sticker, UserRound, Video } from "lucide-react";
import { WhatsAppGlyph } from "@/components/icons/whatsapp-glyph";
import { Badge } from "@/components/ui/badge";
import { CrmStageControl } from "./crm-stage-control";
import { ConversationRowMenu } from "./conversation-row-menu";
import { useChatsFijados } from "./chats-fijados-store";
import { TAG_BADGE_CLASS, getTagBadgeColors } from "@/lib/tag-badge";
import { ContactAvatar } from "./contact-avatar";
import { EtiquetaSinResponder } from "./etiqueta-sin-responder";
import { marcaDeEspera, type ColorDeEspera } from "@/features/chats/domain/espera-de-chats";
import { warmConversationCache } from "./chat-conversation-warmup";
import { clearPendingConversationSelection, setPendingConversationSelection } from "./chat-selection-store";
import { alternarMarcado, hayMarcados, useEstaMarcado } from "./seleccion-de-chats-store";
import { readConversationFromCache } from "./chat-history-cache";
import {
  ALTO_DE_FILA,
  UMBRAL_PARA_RECORTAR,
  calcularVentanaDeLaLista,
  clavesAPrecargar,
  type VentanaDeLaLista,
} from "./ventana-de-la-lista";
import { MARGEN_AL_SOLTAR_MS, acomodarListaQuieta } from "./lista-quieta";
import { iniciarMedicion, terminarMedicionAlPintar } from "@/lib/metricas-chats";
import { CRM_STAGE_META } from "@/features/crm/domain/crm-config";
import { candadoVigente } from "@/features/chats/domain/candado-no-reasignar";
import type { CrmStage } from "@/features/crm/types";
import { horaDeLista } from "@/lib/hora-de-lista";
import type { SharedInboxConversationItem } from "./shared-inbox";
import { textoSinFormato } from "./texto-sin-formato";

// Logs de depuración desactivados (ensuciaban la consola en desarrollo).
const CHAT_LIST_DEBUG = false;

function debugConversationList(...args: unknown[]) {
  if (!CHAT_LIST_DEBUG) {
    return;
  }

  console.log("[ConversationList]", ...args);
}

// Hoy: la hora · ayer: "Ayer" · esta semana: el día · más atrás: dd/mm/aaaa (como WhatsApp).
function formatConversationTime(value: Date) {
  return horaDeLista(value);
}

function renderChannelBadgeIcon(channelType?: SharedInboxConversationItem["channelType"]) {
  if (channelType === "whatsapp_official") return <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-white" />;
  if (channelType === "instagram") return <Instagram className="h-3.5 w-3.5 shrink-0 text-white" />;
  if (channelType === "facebook") return <Facebook className="h-3.5 w-3.5 shrink-0 text-white" />;
  if (channelType === "whatsapp") return <WhatsAppGlyph className="h-3.5 w-3.5 shrink-0 text-white" />;
  return null;
}

function renderIncomingCountLabel(count?: number | null) {
  if (!count || count <= 0) {
    return null;
  }

  return count > 99 ? "99+" : String(count);
}

function getConversationPreview(conversation: SharedInboxConversationItem) {
  // Sin los signos de formato de WhatsApp (*negrita*, _cursiva_...): en la fila se veian crudos.
  const content = textoSinFormato(conversation.lastMessage);
  if (content) return content;
  if (conversation.lastMessageType === "AUDIO") return "Audio";
  if (conversation.lastMessageType === "IMAGE") return "Foto";
  if (conversation.lastMessageType === "VIDEO") return "Video";
  if (conversation.lastMessageType === "STICKER") return "Sticker";
  if (conversation.lastMessageType === "DOCUMENT") return "Documento";
  if (conversation.lastMessageType === "LOCATION") return "Ubicación";
  return "Sin mensajes visibles aun.";
}

function renderConversationPreview(conversation: SharedInboxConversationItem) {
  if (conversation.lastMessageType === "AUDIO" && !conversation.lastMessage?.trim()) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Mic className="h-3.5 w-3.5 shrink-0" />
        <span>Audio</span>
      </span>
    );
  }
  if (conversation.lastMessageType === "IMAGE" && !conversation.lastMessage?.trim()) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <ImageIcon className="h-3.5 w-3.5 shrink-0" />
        <span>Foto</span>
      </span>
    );
  }
  if (conversation.lastMessageType === "VIDEO" && !conversation.lastMessage?.trim()) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Video className="h-3.5 w-3.5 shrink-0" />
        <span>Video</span>
      </span>
    );
  }
  if (conversation.lastMessageType === "DOCUMENT" && !conversation.lastMessage?.trim()) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <FileText className="h-3.5 w-3.5 shrink-0" />
        <span>Documento</span>
      </span>
    );
  }
  if (conversation.lastMessageType === "STICKER" && !conversation.lastMessage?.trim()) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Sticker className="h-3.5 w-3.5 shrink-0" />
        <span>Sticker</span>
      </span>
    );
  }
  return getConversationPreview(conversation);
}

function getConversationAvatarClassName() {
  return "size-12 after:border-0";
}

// Badge de etapa del CRM debajo del avatar. Estilo tag (mismo idioma visual que las etiquetas),
// con el color de la etapa. whitespace-nowrap para que la palabra quede COMPLETA aunque sea
// ancha ("Descartado"): la columna del avatar se hizo mas ancha a proposito para que entre.
function renderStageBadge(crmStage?: string | null) {
  const stage = (crmStage ?? "").trim() as CrmStage;
  const meta = CRM_STAGE_META[stage];
  if (!meta) {
    return null;
  }

  return (
    <span
      className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full border px-2 py-[2px] text-[11px] font-semibold leading-[1.3] ${meta.borderClassName} ${meta.backgroundClassName} ${meta.accentClassName}`}
      title={`Etapa: ${meta.label}`}
    >
      {meta.label}
    </span>
  );
}

/**
 * Cuántas etiquetas mostrar antes del contador "+N".
 *
 * Eran 3, y con exactamente 3 la cuenta daba cero: no salía el "+N" y la tercera igual se
 * cortaba contra el borde de la tarjeta. Quedaba una etiqueta a medias y nada que dijera que
 * había más. Con 2, la tercera en adelante se resume en el contador, que es el punto.
 */
const MAX_VISIBLE_TAGS = 2;

/** Los colores de la marca «espera N min»: los mismos tonos de la etiqueta "Sin responder". */
const COLORES_DE_ESPERA: Record<ColorDeEspera, string> = {
  gris: "bg-muted text-muted-foreground",
  ambar: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  rojo: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300",
};

// Muestra hasta MAX_VISIBLE_TAGS etiquetas en una sola fila. Se encogen y se cortan
// (truncate) para compartir el ancho disponible; si hay más, agrega un badge "+N".

function ConversationTagsRow({
  tags,
  conversationId,
  sinResponderDesde,
  esperaDesde,
  ahora,
  resuelto,
}: {
  tags: NonNullable<SharedInboxConversationItem["tags"]>;
  conversationId: string;
  /** Desde cuando espera el cliente (null o undefined = no espera). */
  sinResponderDesde: SharedInboxConversationItem["sinResponderDesde"];
  /** Desde cuando espera a una PERSONA (del /counts). undefined = no esta esperando. */
  esperaDesde: SharedInboxConversationItem["esperaDesde"];
  /** La hora del reloj de la lista (solo llega a las filas que esperan). */
  ahora: number | undefined;
  resuelto: boolean;
}) {
  const visibleTags = tags.slice(0, MAX_VISIBLE_TAGS);
  const hidden = tags.length - visibleTags.length;
  /*
    «espera N min» (el cliente espera a una persona; el bot no cuenta) va de primera, en esta misma
    linea de alto fijo: la fila no cambia de alto y la lista virtual no salta. Si esta, reemplaza a
    "Sin responder · X min": son dos relojes del mismo cliente esperando, y juntos daban dos minutos
    distintos en la misma fila.
  */
  const espera = !resuelto && esperaDesde && ahora !== undefined ? marcaDeEspera(esperaDesde, ahora) : null;
  // "Sin responder · X min" va de primera, antes de las etiquetas, y sale aunque no haya ninguna.
  const conMarca = !espera && Boolean(sinResponderDesde) && !resuelto;

  // La etapa NO va aca: vive debajo del avatar, alineada con esta misma fila. Estuvo un rato en
  // los dos lugares y se veia dos veces por conversacion.
  // El lugar se reserva SIEMPRE (aunque no haya etiquetas): todas las filas miden lo mismo y la
  // lista puede calcular sin medir que filas se ven (ver ventana-de-la-lista).
  if (!visibleTags.length && !conMarca && !espera) {
    return <div className="h-[22px]" aria-hidden="true" />;
  }

  return (
    <div className="h-[22px] pt-0.5">
      <div className="flex flex-nowrap items-center gap-1 overflow-hidden">
        {espera ? (
          <Badge
            className={`shrink-0 border-transparent shadow-none ${TAG_BADGE_CLASS} normal-case ${COLORES_DE_ESPERA[espera.color]}`}
            title="El cliente espera respuesta de una persona"
          >
            {espera.texto}
          </Badge>
        ) : null}
        {conMarca ? <EtiquetaSinResponder desde={sinResponderDesde ?? null} resuelto={resuelto} /> : null}
        {visibleTags.map((tag) => (
          <Badge
            key={`${conversationId}:${tag.label}`}
            className={`min-w-0 max-w-[130px] border-transparent shadow-none ${TAG_BADGE_CLASS}`}
            style={getTagBadgeColors(tag.color)}
            title={tag.label}
          >
            <span className="truncate">{tag.label}</span>
          </Badge>
        ))}
        {hidden > 0 ? (
          <Badge className="shrink-0 border-0 bg-muted px-2 py-1 text-[10px] font-semibold text-muted-foreground shadow-none">
            +{hidden}
          </Badge>
        ) : null}
      </div>
    </div>
  );
}

const ConversationListItem = memo(function ConversationListItem({
  conversation,
  isSelected,
  fijado,
  ahora,
  onSelect,
  onPrefetch,
}: {
  conversation: SharedInboxConversationItem;
  isSelected: boolean;
  fijado: boolean;
  /** La hora del reloj de la lista; undefined en las filas que no esperan (asi no se redibujan). */
  ahora: number | undefined;
  onSelect: (conversation: SharedInboxConversationItem) => void;
  onPrefetch: (conversation: SharedInboxConversationItem) => void;
}) {
  const incomingCountLabel = renderIncomingCountLabel(conversation.incomingCount);
  const previewText = renderConversationPreview(conversation);
  // "escribiendo…" del cliente de ESTA fila, si esta escribiendo ahora.
  const escribiendo = usePresenciaDeChats(conversation.secondaryLabel);
  // Etapa ya limpia, para decidir que se dibuja debajo de la foto.
  const etapaDeLaFila = (conversation.crmStage ?? "").trim() as CrmStage;
  /*
    Marcar en el celular, como en WhatsApp (Alex, 05-dic-2026): mantener apretado marca la fila y,
    mientras haya marcadas, tocar otra la suma o la quita en vez de abrirla. Las opciones salen en
    la barra de arriba (BarraDeSeleccionDeChats). Solo con el dedo: el mouse no marca.
  */
  const marcado = useEstaMarcado(conversation.id);
  const apretado = useRef<{ temporizador: number; x: number; y: number } | null>(null);
  const saltarClic = useRef(false);
  const esTactil = useRef(false);
  const marcarEsta = () =>
    alternarMarcado({
      chatKey: conversation.id,
      conversationId: conversation.id.replace(/^(agent|official):/, ""),
      source: conversation.source,
      contactId: conversation.contactId ?? null,
      phoneNumber: conversation.secondaryLabel ?? null,
      status: conversation.status ?? "OPEN",
      fijado,
    });
  const soltar = () => {
    if (apretado.current) {
      window.clearTimeout(apretado.current.temporizador);
      apretado.current = null;
    }
  };

  return (
    <Link
      href={conversation.href}
      // Sigue siendo un <a> real (accesibilidad, abrir en pestana nueva con ctrl/cmd), pero sin
      // el prefetch automatico de Next: al entrar en viewport precargaria el server component
      // de /cliente/chats —la parte cara— por CADA chat visible, trabajo que ya no se usa.
      prefetch={false}
      onPointerDown={(event) => {
        esTactil.current = event.pointerType === "touch";
        if ("button" in event && event.button !== 0) {
          return;
        }

        // Solo CALENTAR el chat, nunca abrirlo. Antes aca se llamaba a onPreviewSelect para
        // adelantar la apertura, y era inofensivo porque la vista no cambiaba hasta que
        // terminaba la navegacion (en el click). Ahora la seleccion ES el chat abierto, asi
        // que hacerlo en pointerdown abria el chat con solo apoyar el dedo: en el celular no
        // se podia scrollear la lista. El chat se abre en onClick, que NO dispara si el dedo
        // arrastra para scrollear. El calentado igual conserva la velocidad.
        onPrefetch(conversation);
      }}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
          return;
        }

        event.preventDefault();
        // El clic que sigue al apretón largo ya marcó: no abre ni desmarca.
        if (saltarClic.current) {
          saltarClic.current = false;
          return;
        }
        if (hayMarcados()) {
          marcarEsta();
          return;
        }
        onSelect(conversation);
      }}
      onTouchStart={(event) => {
        const dedo = event.touches[0];
        if (!dedo || event.touches.length > 1) {
          soltar();
          return;
        }
        soltar();
        saltarClic.current = false;
        apretado.current = {
          x: dedo.clientX,
          y: dedo.clientY,
          temporizador: window.setTimeout(() => {
            apretado.current = null;
            saltarClic.current = true;
            navigator.vibrate?.(25);
            marcarEsta();
          }, 450),
        };
      }}
      onTouchMove={(event) => {
        const dedo = event.touches[0];
        // Si el dedo se mueve es que está bajando la lista: no es un apretón.
        if (apretado.current && dedo && Math.hypot(dedo.clientX - apretado.current.x, dedo.clientY - apretado.current.y) > 10) {
          soltar();
        }
      }}
      onTouchEnd={soltar}
      onTouchCancel={soltar}
      // Sin esto, mantener apretado un enlace abre el menú del navegador ("Abrir en pestaña nueva").
      onContextMenu={(event) => {
        if (esTactil.current) {
          event.preventDefault();
        }
      }}
      onMouseEnter={() => onPrefetch(conversation)}
      onFocus={() => onPrefetch(conversation)}
      /*
        Alto FIJO (ALTO_DE_FILA) y la linea divisoria va en la fila (antes era divide-y en la caja).
        Asi la cuenta de que filas se ven es exacta y el navegador no corrige la posicion al bajar,
        que era lo que hacia temblar o pegar la lista (05-11-2026).
      */
      style={ESTILO_DE_FILA}
      className={`group relative grid w-full grid-cols-[62px_minmax(0,1fr)] items-start gap-1.5 overflow-hidden border-b border-border px-3 py-2.5 transition-[background-color,box-shadow,transform] duration-200 [-webkit-touch-callout:none] max-md:select-none md:grid-cols-[62px_minmax(0,1fr)] md:px-3 ${
        marcado
          ? "bg-primary/15"
          : isSelected
          ? "bg-primary/10"
          : "hover:bg-muted/50 hover:shadow-[inset_0_0_0_1px_rgba(16,185,129,0.08)]"
        }`}
    >
      <span
        className={`absolute inset-y-3 left-0 w-1 rounded-r-full ${
          isSelected ? "bg-[var(--primary)]" : "bg-transparent group-hover:bg-emerald-400/70"
        }`}
      />

      {/*
        Columna del avatar: 62px (antes 68) y gap-1.5, para que no quede tanto aire entre la foto y
        el nombre (Alex, 05-dic-2026); "Caliente" sigue entrando entera. La etapa va abajo con mt-auto: asi cae en la MISMA linea horizontal
        que la fila de etiquetas de la derecha, en vez de flotar a media altura.
      */}
      <div className="flex flex-col items-center gap-1 self-stretch">
        <div className="relative size-12 shrink-0">
          <ContactAvatar
            avatarUrl={conversation.avatarUrl}
            label={conversation.label ?? conversation.secondaryLabel ?? ""}
            className={getConversationAvatarClassName()}
            fallbackClassName="rounded-full bg-muted text-muted-foreground"
            miniatura
          />

          {marcado ? (
            <span className="absolute -bottom-1 -right-1 z-10 inline-flex size-[20px] items-center justify-center rounded-full bg-[var(--primary)] text-white ring-2 ring-background">
              <Check className="size-3.5" strokeWidth={3} />
            </span>
          ) : null}

          {conversation.channelType ? (
            <span className="absolute -bottom-1 -right-1 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#25D366] text-white shadow-[0_1px_4px_rgba(15,23,42,0.18)]">
              {renderChannelBadgeIcon(conversation.channelType)}
            </span>
          ) : null}
        </div>

        {/* Al tocar la etapa se elige la nueva: es lo que uno intenta al verla. El clic se corta
            porque la fila entera es un enlace al chat. En TODOS los chats, tambien los de Nuevo: una
            pastilla chica gris que dice "Nuevo" y abre el selector, igual que la de "Caliente"
            (Alex, 11-11-2026: al quitar el "---" se habia perdido el selector). */}
        {conversation.contactId && CRM_STAGE_META[etapaDeLaFila] ? (
          <span
            className="mt-auto"
            onClick={(evento) => {
              evento.preventDefault();
              evento.stopPropagation();
            }}
          >
            <CrmStageControl
              contactId={conversation.contactId}
              stage={etapaDeLaFila}
              variant="chip"
            />
          </span>
        ) : (
          <span className="mt-auto">{renderStageBadge(conversation.crmStage)}</span>
        )}
      </div>

      <div className="min-w-0 space-y-[1px] overflow-hidden">
        {/*
          La asesora a la izquierda y la LINEA a la derecha, justo arriba de los tres puntos
          (Alex, 22-sep-2026): viendo "Todas" se mezclan los chats de varias lineas -Ventas 1,
          Ventas 2, Prueba- y sin esto no se sabe por cual entro cada uno sin abrirlo.
        */}
        <div className="flex min-w-0 items-center justify-between gap-1 text-[10px] leading-[1.1]">
          <span className="flex min-w-0 items-center gap-1">
            <UserRound className="h-3 w-3 shrink-0 text-muted-foreground" />
            <span
              className={`min-w-0 truncate font-medium ${
                conversation.assignedToName ? "text-foreground/70" : "text-muted-foreground italic"
              }`}
            >
              {conversation.assignedToName ?? "---"}
            </span>
            {/* Candado "No reasignar": la asesora pidio conservar este chat (se apaga solo a las 24 h
                o con Ganado/Perdido, ver candado-no-reasignar.ts). */}
            {candadoVigente({ noReasignarAt: conversation.noReasignarAt, crmStage: conversation.crmStage }) ? (
              <span title="No reasignar" aria-label="No reasignar" role="img" className="inline-flex shrink-0">
                <Lock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </span>
            ) : null}
          </span>
          {conversation.channelName ? (
            <span className="shrink-0 truncate text-muted-foreground/70" title={conversation.channelName}>
              {conversation.channelName}
            </span>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex flex-1 items-center gap-1.5">
            <p className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[1.12] text-black md:text-[14px] dark:text-foreground">
              {conversation.label}
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] md:text-[10px] ${
              incomingCountLabel ? "text-[#1DDA61]" : "text-muted-foreground"
            }`}
          >
            {conversation.lastMessageAt ? formatConversationTime(conversation.lastMessageAt) : ""}
          </span>
          {fijado ? (
            <Pin className="size-3 shrink-0 rotate-45 text-muted-foreground" aria-label="Chat fijado" />
          ) : null}
          {/*
            Cambiar la etapa sin abrir el chat: al repasar la bandeja uno ya sabe en que quedo
            cada lead, y tener que entrar a cada uno para moverlo era el paso que no se hacia.

            Va dentro de un <Link>, asi que el clic se corta aca: si no, tocar los tres puntos
            abria la conversacion por debajo del modal.
          */}
          <ConversationRowMenu
            chatKey={conversation.id}
            fijado={fijado}
            /*
              El id de la fila viene con el prefijo del origen (`agent:` / `official:`), que es
              como la bandeja distingue las dos fuentes. Mandandolo asi al servidor, la busqueda
              no encontraba nada y resolver desde el menu contestaba "Conversacion no encontrada".
            */
            conversationId={conversation.id.replace(/^(agent|official):/, "")}
            source={conversation.source}
            contactId={conversation.contactId ?? null}
            phoneNumber={conversation.secondaryLabel ?? null}
            status={conversation.status ?? "OPEN"}
            chatHref={conversation.href}
          />
        </div>

        {/* Preview + contador de no leidos alineados a la derecha (patron WhatsApp):
            hora y contador forman una sola columna de estado y el avatar queda libre. */}
        <div className="mt-0.5 flex min-w-0 max-w-full items-center gap-2 overflow-hidden">
          {/*
            El acuse del ultimo mensaje, SOLO si es nuestro.

            Al mensaje del cliente no le corresponde: nosotros no le decimos a el si lo recibimos.
            Es la misma regla de WhatsApp, y sirve para leer la lista de un vistazo: un chulo solo
            significa "todavia no le llego", que es distinto de "no me contesto".
          */}
          {escribiendo ? null : conversation.lastMessageDirection === "OUTBOUND" && conversation.lastMessageStatus ? (
            <span className="shrink-0 text-muted-foreground" aria-hidden="true">
              {conversation.lastMessageStatus === "READ" ? (
                <CheckCheck className="size-4 text-sky-500" />
              ) : conversation.lastMessageStatus === "DELIVERED" ? (
                <CheckCheck className="size-4" />
              ) : conversation.lastMessageStatus === "SENT" ? (
                <Check className="size-4" />
              ) : null}
            </span>
          ) : null}
          {/*
            Mientras el cliente escribe, la fila lo dice en vez del ultimo mensaje.

            Es lo mismo que hace WhatsApp, y es informacion que caduca en segundos: mostrarla donde
            uno esta mirando -la lista- es lo que la hace util. El acuse se esconde mientras dura,
            porque hablan de mensajes distintos y juntos confunden.
          */}
          <p
            className={`block min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[14px] leading-[1.12] md:text-[14px] ${
              escribiendo ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
            }`}
          >
            {escribiendo === "grabando"
              ? "grabando audio…"
              : escribiendo
                ? "escribiendo…"
                : previewText}
          </p>
          {incomingCountLabel ? (
            <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[#1DDA61] px-1.5">
              <span className="text-[10px] font-semibold leading-none text-white">
                {incomingCountLabel}
              </span>
            </span>
          ) : null}
        </div>

        <ConversationTagsRow
          tags={conversation.tags ?? []}
          conversationId={conversation.id}
          sinResponderDesde={conversation.sinResponderDesde}
          esperaDesde={conversation.esperaDesde}
          ahora={ahora}
          resuelto={conversation.status === "CLOSED" || conversation.status === "ARCHIVED"}
        />
      </div>
    </Link>
  );
});

const ESTILO_DE_FILA = { height: ALTO_DE_FILA } as const;
// A cuantos px del fondo se pide la pagina siguiente: unas 6 filas antes, para que llegue a tiempo.
const DISTANCIA_PARA_CARGAR_MAS = 640;
// Cuanto se espera sin movimiento del scroll antes de precargar lo que quedo en pantalla.
const ESPERA_SIN_MOVIMIENTO_MS = 400;
// Despues de cambiar de pestaña o filtro se espera este rato antes de precargar lo que quedo en
// pantalla: la lista se reacomoda un instante despues y eso parece un desplazamiento.
const RATO_DEL_CAMBIO_DE_VISTA_MS = 500;
// Buscando se precargan solo los primeros resultados, al dejar de escribir.
const TOPE_DE_PRECARGA_BUSCANDO = 3;

export function ConversationList({
  conversations: conversacionesPorFecha,
  selectedConversationId,
  scrollContainerRef,
  hasMoreConversations = false,
  isLoadingMoreConversations = false,
  onLoadMoreConversations,
  versionDeVista = 0,
  sinPrecarga = false,
}: {
  /** Sube cuando la lista se reemplaza por un cambio de filtro: esa vez no se precarga nada. */
  versionDeVista?: number;
  /**
   * Se esta buscando: la lista no se congela (lista quieta) y solo se precargan los primeros
   * TOPE_DE_PRECARGA_BUSCANDO resultados, cuando se deja de escribir.
   */
  sinPrecarga?: boolean;
  conversations: SharedInboxConversationItem[];
  selectedConversationId: string;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  hasMoreConversations?: boolean;
  isLoadingMoreConversations?: boolean;
  onLoadMoreConversations?: () => void | Promise<void>;
}) {
  /*
    Los fijados arriba, en el orden en que se fijaron (ver lib/chats-fijados).

    Se reordena ACA, al dibujar, y no en la lista guardada: todo el resto de la bandeja -insertar,
    actualizar en tiempo real, paginar- depende de que la lista este ordenada por fecha, y meter el
    fijado ahi obligaria a tocar cada una de esas piezas. Un fijado que no esta en la lista cargada
    (por ser viejo o por no cumplir el filtro puesto) simplemente no se muestra: los trae aparte
    shared-inbox, con los mismos filtros.
  */
  const fijados = useChatsFijados();
  const ordenadas = useMemo(() => {
    if (fijados.length === 0) {
      return conversacionesPorFecha;
    }
    const arriba = fijados
      .map((clave) => conversacionesPorFecha.find((fila) => fila.id === clave))
      .filter((fila): fila is SharedInboxConversationItem => Boolean(fila));
    if (arriba.length === 0) {
      return conversacionesPorFecha;
    }
    const subidas = new Set(arriba.map((fila) => fila.id));
    return [...arriba, ...conversacionesPorFecha.filter((fila) => !subidas.has(fila.id))];
  }, [conversacionesPorFecha, fijados]);

  /*
    LISTA QUIETA (ver lista-quieta.ts): con el mouse encima, o con el dedo apoyado y hasta
    MARGEN_AL_SOLTAR_MS despues de soltar (y mientras siga deslizandose), ninguna fila cambia de
    lugar. Se reordeno una vez justo antes del clic y se abrio el chat equivocado.

    Buscando no se congela: los resultados cambian con cada letra y el mouse puede quedar quieto
    encima de la lista mientras se escribe.
  */
  const [sujeta, setSujeta] = useState(false);
  const quieta = sujeta && !sinPrecarga;
  // La lista tal como estaba al sujetarla. Cambiar de pestaña o filtro (versionDeVista) la renueva.
  const [base, setBase] = useState<{ filas: SharedInboxConversationItem[]; vista: number } | null>(null);
  // Se ajusta en el render (patron de React para estado que depende de props): asi el primer cuadro
  // sujeto ya es la lista que se estaba viendo, sin un cuadro de mas.
  if (!quieta && base) {
    setBase(null);
  } else if (quieta && (!base || base.vista !== versionDeVista)) {
    setBase({ filas: ordenadas, vista: versionDeVista });
  }
  const baseVigente = quieta && base && base.vista === versionDeVista ? base.filas : null;
  const listaQuieta = useMemo(
    () => (baseVigente ? acomodarListaQuieta(baseVigente, ordenadas) : null),
    [baseVigente, ordenadas],
  );
  // La pagina siguiente que se agrego al final pasa a ser parte de la base: si despues uno de esos
  // chats sube, se queda en su lugar como los demas.
  if (listaQuieta && listaQuieta.agregadasAlFinal > 0) {
    setBase({ filas: listaQuieta.filas, vista: versionDeVista });
  }
  const conversations = listaQuieta ? listaQuieta.filas : ordenadas;
  const hayCambiosEnEspera = Boolean(listaQuieta?.hayCambios);

  // El aviso "Hay mensajes nuevos": aplica el orden nuevo y sube al inicio. La lista sigue sujeta
  // (el puntero sigue encima), pero ya con el orden nuevo como base.
  const aplicarOrdenNuevo = useCallback(() => {
    setBase({ filas: ordenadas, vista: versionDeVista });
    scrollContainerRef?.current?.scrollTo({ top: 0 });
  }, [ordenadas, scrollContainerRef, versionDeVista]);

  useEffect(() => {
    const container = scrollContainerRef?.current;
    if (!container) {
      return;
    }
    const caja = container;

    // Si el mouse ya estaba encima al montar. Solo con mouse de verdad: en el celular :hover queda
    // pegado despues de un toque y la lista no se soltaria nunca.
    let mouseEncima = window.matchMedia("(hover: hover)").matches && caja.matches(":hover");
    let dedoApoyado = false;
    let soltando: number | null = null;

    function actualizar() {
      setSujeta(mouseEncima || dedoApoyado || soltando !== null);
    }
    function cancelarSoltar() {
      if (soltando !== null) {
        window.clearTimeout(soltando);
        soltando = null;
      }
    }
    function soltarEnUnRato() {
      cancelarSoltar();
      soltando = window.setTimeout(() => {
        soltando = null;
        actualizar();
      }, MARGEN_AL_SOLTAR_MS);
    }

    // El mouse (y el lapiz con hover). El dedo va por touch: pointercancel salta apenas el navegador
    // toma el gesto para desplazar, con el dedo todavia apoyado.
    function alEntrar(evento: PointerEvent) {
      if (evento.pointerType === "touch") return;
      mouseEncima = true;
      actualizar();
    }
    function alSalir(evento: PointerEvent) {
      if (evento.pointerType === "touch") return;
      mouseEncima = false;
      actualizar();
    }
    function alTocar() {
      cancelarSoltar();
      dedoApoyado = true;
      actualizar();
    }
    function alLevantar(evento: TouchEvent) {
      if (evento.touches.length > 0) return;
      dedoApoyado = false;
      soltarEnUnRato();
      actualizar();
    }
    // Despues de levantar el dedo la lista puede seguir deslizandose: el margen corre desde que para.
    function alDesplazar() {
      if (soltando !== null) soltarEnUnRato();
    }

    actualizar();
    caja.addEventListener("pointerenter", alEntrar);
    caja.addEventListener("pointerleave", alSalir);
    caja.addEventListener("touchstart", alTocar, { passive: true });
    caja.addEventListener("touchend", alLevantar, { passive: true });
    caja.addEventListener("touchcancel", alLevantar, { passive: true });
    caja.addEventListener("scroll", alDesplazar, { passive: true });
    return () => {
      cancelarSoltar();
      caja.removeEventListener("pointerenter", alEntrar);
      caja.removeEventListener("pointerleave", alSalir);
      caja.removeEventListener("touchstart", alTocar);
      caja.removeEventListener("touchend", alLevantar);
      caja.removeEventListener("touchcancel", alLevantar);
      caja.removeEventListener("scroll", alDesplazar);
    };
  }, [scrollContainerRef]);

  // Alto de la caja y primera fila visible. La fila solo cambia al cruzar una fila entera (108 px):
  // la lista se re-dibuja una vez por fila, no en cada cuadro del scroll.
  const [altoVisible, setAltoVisible] = useState(0);
  const [primeraFila, setPrimeraFila] = useState(0);
  const scrollFrameRef = useRef<number | null>(null);
  const prefetchedHrefsRef = useRef(new Set<string>());
  // Lista siempre fresca para el listener de popstate, sin re-suscribirlo en cada cambio.
  const conversationsRef = useRef(conversations);
  /**
   * Hay una pagina pidiendose ahora mismo. Se suelta cuando esa peticion termina.
   *
   * Antes esto guardaba el largo de la lista y no se volvia a pedir hasta que ese largo cambiara.
   * El problema es que una pagina puede traer cero chats nuevos y aun asi haber mas abajo (los
   * pospuestos se descartan despues de leerlos): con el largo igual, el candado no se abria nunca
   * y la lista quedaba trabada aunque quedaran cientos de chats.
   */
  const loadMoreInFlightRef = useRef(false);
  // El resaltado sale del prop, que ya es el chat abierto segun la fuente unica (shared-inbox lo
  // deriva con useOpenChatKey). Antes era `isPending && pendingId`, un estado local atado a la
  // transicion de router.push: sin navegacion isPending nunca seria true y el resaltado quedaria
  // pegado en el chat inicial. Al hacer click el store se actualiza sincronicamente, asi que
  // esto marca igual de rapido y con una sola fuente.
  const effectiveSelectedId = selectedConversationId;

  const handlePreviewSelect = useCallback((conversation: SharedInboxConversationItem) => {
    // Ya no hay estado local de seleccion: el store es la unica fuente y de ahi sale tanto el
    // resaltado como el chat que se abre.
    setPendingConversationSelection({
      id: conversation.id,
      chatKey: conversation.id,
      source: conversation.source,
      agentId: conversation.agentId ?? null,
      label: conversation.label,
      secondaryLabel: conversation.secondaryLabel,
      avatarUrl: conversation.avatarUrl ?? null,
      tags: conversation.tags ?? [],
      lastMessage: conversation.lastMessage,
      lastMessageType: conversation.lastMessageType ?? null,
      lastMessageDirection: conversation.lastMessageDirection ?? null,
      lastMessageAt: conversation.lastMessageAt ? conversation.lastMessageAt.toISOString() : null,
      channelType: conversation.channelType,
      cacheKey: conversation.id,
      phoneNumber: conversation.secondaryLabel,
      hasCache: Boolean(readConversationFromCache(conversation.id)),
    });
    void warmConversationCache(conversation.id);
  }, []);

  const handleSelect = useCallback((conversation: SharedInboxConversationItem) => {
    // Medicion: toque en la fila -> mensajes pintados (lo cierra shared-inbox).
    iniciarMedicion(`abrir:${conversation.id}`);
    // handlePreviewSelect ya dejo el chat elegido en el store, que es la fuente unica de verdad
    // de "que chat esta abierto": con eso alcanza para que la bandeja lo abra.
    handlePreviewSelect(conversation);

    // Antes esto hacia router.push(href). Como /cliente/chats es force-dynamic, cada click
    // re-ejecutaba ~10 consultas (lista completa, canales, tags, contadores, ultimos mensajes,
    // etapa CRM) para repintar una lista que YA estaba en pantalla; lo unico nuevo era el chat,
    // que el cliente carga solo (cache + /api/cliente/chats/live). Ahora solo actualizamos la
    // URL: Next 16 parchea pushState y despacha ACTION_RESTORE, que sincroniza la URL sin pedir
    // nada al servidor, y el deep-link sigue andando porque ahi si hay SSR.
    const href = conversation.href.trim();
    if (href) {
      window.history.pushState(null, "", href);
    }
  }, [handlePreviewSelect]);

  const handlePrefetch = useCallback((conversation: SharedInboxConversationItem) => {
    const href = conversation.href.trim();
    if (!href || prefetchedHrefsRef.current.has(href)) {
      return;
    }

    prefetchedHrefsRef.current.add(href);
    // Ya NO se precarga la pagina con el router (prefetch del href): abrir un chat no navega, asi
    // que precargar el server component solo dispararia las consultas caras de la pagina con pasar el mouse. Lo util es
    // calentar el chat en si, que es lo que se muestra.
    void warmConversationCache(conversation.id);
  }, []);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  /*
    UN solo reloj de 60 s para la marca «espera N min» de todas las filas (no uno por fila). Solo
    corre si alguna fila esta esperando, y solo llega a esas filas (las demas reciben undefined y su
    memo no se rompe). Con la pestaña oculta no sube; al volver se pone al dia de una. No pide nada
    al servidor: el dato llega con el /counts de cada minuto.
  */
  const hayEsperando = conversations.some((conversation) => Boolean(conversation.esperaDesde));
  const [ahoraDeEspera, setAhoraDeEspera] = useState(() => Date.now());
  useEffect(() => {
    if (!hayEsperando) return;
    const tic = () => {
      if (!document.hidden) setAhoraDeEspera(Date.now());
    };
    tic();
    const intervalo = setInterval(tic, 60_000);
    document.addEventListener("visibilitychange", tic);
    return () => {
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", tic);
    };
  }, [hayEsperando]);

  // Medicion: cerca del final -> la pagina siguiente ya pintada (la lista crecio).
  const largoAnteriorRef = useRef(conversations.length);
  useEffect(() => {
    if (conversations.length > largoAnteriorRef.current) {
      terminarMedicionAlPintar("pagina", "pagina_siguiente", { filas: conversations.length });
    }
    largoAnteriorRef.current = conversations.length;
  }, [conversations.length]);

  /*
    PRECARGA de los chats que se ven en pantalla (Alex, 05-10-2026; desde el 06-11-2026 son los
    visibles, no los 5 de arriba).

    Los que estan en pantalla son los que se van a abrir: se traen de a uno, cuando el navegador esta
    libre, y quedan en la cache para que se vean al instante al tocarlos. Es la misma precarga que
    ya se hacia al pasar el mouse, que NO abre el chat ni marca leidos. Va de a uno para no
    competir con lo que la asesora esta haciendo: la conexion de la oficina es lo que mas se nota.
    Como mucho TOPE_DE_PRECARGA (ver ventana-de-la-lista) y nunca un chat ya pedido en los ultimos
    30 minutos (ver chat-conversation-warmup).

    Al desplazarse se espera ESPERA_SIN_MOVIMIENTO_MS sin movimiento y se cancela la cola anterior;
    el chat que ya venia en camino termina antes de que arranque la cola nueva (nunca van dos a la vez).
  */
  const clavesEnPantalla = useMemo(
    () => clavesAPrecargar({ claves: conversations.map((conversation) => conversation.id), primeraFila, altoVisible }).join("|"),
    [altoVisible, conversations, primeraFila],
  );
  /*
    Cambiar de pestaña o filtro SI precarga lo que queda en pantalla (Alex, 11-11-2026: "que se vea
    todo al instante"; reemplaza la regla del 07-10-2026, que no precargaba nada al cambiar de vista).
    Sin esto, en "Mías" -la pestaña donde trabaja cada asesora- casi ningun chat estaba guardado y al
    abrirlo salia un solo mensaje y despues el resto. Medido: cada chat precargado le cuesta al
    servidor ~0,13 s y pesa 3-32 kB; en el iPhone se ven ~10.

    La lista se reacomoda un instante despues del cambio, asi que se espera a que quede quieta
    (RATO_DEL_CAMBIO_DE_VISTA_MS) y se traen los que quedaron en pantalla, de a uno, como siempre.
    Un chat ya pedido en los ultimos 30 min no se vuelve a pedir (chat-conversation-warmup).
  */
  // Si la lista se monta ya despues de un cambio de filtro (venia de una vista vacia), tambien espera.
  const versionPrecargadaRef = useRef(versionDeVista > 0 ? -1 : versionDeVista);
  const cambioDeVistaHastaRef = useRef(0);
  // El chat que se esta trayendo ahora: la cola nueva lo espera antes de pedir el siguiente.
  const precargaEnCaminoRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (versionPrecargadaRef.current !== versionDeVista) {
      versionPrecargadaRef.current = versionDeVista;
      cambioDeVistaHastaRef.current = Date.now() + RATO_DEL_CAMBIO_DE_VISTA_MS;
    }
    const enPantalla = clavesEnPantalla ? clavesEnPantalla.split("|") : [];
    const cola = clavesAPrecargar({
      claves: enPantalla,
      primeraFila: 0,
      altoVisible: enPantalla.length * ALTO_DE_FILA,
      /*
        Buscando, solo los primeros resultados (Alex, 11-11-2026): la lista cambia con cada letra, y
        como cada cambio cancela la espera, se traen cuando se deja de escribir.
      */
      ...(sinPrecarga ? { tope: TOPE_DE_PRECARGA_BUSCANDO } : {}),
    });
    if (cola.length === 0) {
      return;
    }
    // Recien cambiada la vista, se espera a que la lista se acomode; si se mueve, esto se cancela.
    const esperaMs = Math.max(ESPERA_SIN_MOVIMIENTO_MS, cambioDeVistaHastaRef.current - Date.now());

    let cancelado = false;
    let idleHandle: number | null = null;
    const espera = window.setTimeout(() => {
      const tarea = async () => {
        idleHandle = null;
        for (const clave of cola) {
          // El que venia en camino termina primero: nunca van dos a la vez.
          await precargaEnCaminoRef.current;
          if (cancelado) {
            return;
          }
          const pedido = warmConversationCache(clave);
          precargaEnCaminoRef.current = pedido;
          await pedido;
        }
      };
      if (typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(() => void tarea(), { timeout: 4000 });
      } else {
        void tarea();
      }
    }, esperaMs);
    return () => {
      cancelado = true;
      window.clearTimeout(espera);
      if (idleHandle !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [clavesEnPantalla, sinPrecarga, versionDeVista]);

  // Atras/adelante del navegador. Como abrir un chat usa history.pushState (sin navegacion),
  // Next no re-renderiza el server component al volver: escuchamos popstate y reconstruimos la
  // seleccion desde la URL, que es la fuente unica.
  useEffect(() => {
    function syncSelectionFromUrl() {
      const chatKey = new URL(window.location.href).searchParams.get("chatKey")?.trim() || "";
      if (!chatKey) {
        // Volvimos a la lista: hay que CERRAR el chat, no solo quitar el resaltado. En movil es
        // el chat abierto el que decide que vista se ve.
        clearPendingConversationSelection();
        return;
      }

      const match = conversationsRef.current.find((item) => item.id === chatKey);
      if (match) {
        handlePreviewSelect(match);
      }
    }

    window.addEventListener("popstate", syncSelectionFromUrl);
    return () => window.removeEventListener("popstate", syncSelectionFromUrl);
  }, [handlePreviewSelect]);

  /*
    Lo ultimo que se sabe de la carga de paginas, leido desde las escuchas del scroll sin tener que
    volver a montarlas en cada pagina. Antes el efecto dependia del largo de la lista y de la
    funcion de cargar: con cada pagina se desmontaba, se volvia a montar, revisaba el fondo otra vez
    y podia pedir la siguiente sin que la asesora bajara (cargas encadenadas).
  */
  const cargaRef = useRef({ hasMoreConversations, isLoadingMoreConversations, onLoadMoreConversations });
  useEffect(() => {
    cargaRef.current = { hasMoreConversations, isLoadingMoreConversations, onLoadMoreConversations };
  }, [hasMoreConversations, isLoadingMoreConversations, onLoadMoreConversations]);

  /** Pide la pagina siguiente si la asesora esta cerca del fondo. Es el UNICO camino para pedirla. */
  const revisarSiCargarMas = useCallback(() => {
    const container = scrollContainerRef?.current;
    const carga = cargaRef.current;
    if (
      !container ||
      !carga.hasMoreConversations ||
      carga.isLoadingMoreConversations ||
      !carga.onLoadMoreConversations ||
      loadMoreInFlightRef.current
    ) {
      return;
    }
    const distFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distFromBottom > DISTANCIA_PARA_CARGAR_MAS) {
      return;
    }
    debugConversationList("trigger load more", { distFromBottom });
    iniciarMedicion("pagina");
    loadMoreInFlightRef.current = true;
    void Promise.resolve(carga.onLoadMoreConversations()).finally(() => {
      loadMoreInFlightRef.current = false;
    });
  }, [scrollContainerRef]);

  // Las escuchas del scroll y del alto se montan UNA vez.
  useEffect(() => {
    const container = scrollContainerRef?.current;
    if (!container) {
      return;
    }

    const scrollContainer = container;

    function actualizarAlto() {
      const nextHeight = scrollContainer.clientHeight;
      setAltoVisible((current) => (current === nextHeight ? current : nextHeight));
    }

    function alDesplazar() {
      if (scrollFrameRef.current !== null) {
        return;
      }

      scrollFrameRef.current = window.requestAnimationFrame(() => {
        scrollFrameRef.current = null;
        const fila = Math.max(0, Math.floor(scrollContainer.scrollTop / ALTO_DE_FILA));
        setPrimeraFila((current) => (current === fila ? current : fila));
        revisarSiCargarMas();
      });
    }

    actualizarAlto();
    alDesplazar();
    scrollContainer.addEventListener("scroll", alDesplazar, { passive: true });

    const resizeObserver = new ResizeObserver(actualizarAlto);
    resizeObserver.observe(scrollContainer);

    return () => {
      if (scrollFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }

      scrollContainer.removeEventListener("scroll", alDesplazar);
      resizeObserver.disconnect();
    };
  }, [revisarSiCargarMas, scrollContainerRef]);

  // Llego una pagina o termino una carga: si la lista todavia no llena la caja (o la asesora sigue
  // al fondo), se pide la siguiente. Si no, nada: la proxima la pide el scroll.
  useEffect(() => {
    revisarSiCargarMas();
  }, [conversations.length, hasMoreConversations, isLoadingMoreConversations, revisarSiCargarMas]);

  const ventana: VentanaDeLaLista = useMemo(
    () =>
      calcularVentanaDeLaLista({
        total: conversations.length,
        scrollTop: primeraFila * ALTO_DE_FILA,
        altoVisible,
      }),
    [altoVisible, conversations.length, primeraFila],
  );

  const visibleConversations = useMemo(
    () => (conversations.length > UMBRAL_PARA_RECORTAR ? conversations.slice(ventana.inicio, ventana.fin) : conversations),
    [conversations, ventana.fin, ventana.inicio],
  );

  return (
    <>
      {/*
        El aviso va en una caja de alto CERO pegada arriba (sticky): flota sobre la primera fila sin
        correr ninguna hacia abajo, ni al aparecer ni al irse.
      */}
      {hayCambiosEnEspera ? (
        <div className="pointer-events-none sticky top-0 z-20 flex h-0 justify-center">
          <button
            type="button"
            onClick={aplicarOrdenNuevo}
            className="pointer-events-auto mt-2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground shadow-md"
          >
            Hay mensajes nuevos
          </button>
        </div>
      ) : null}

      {ventana.espacioArriba > 0 ?<div aria-hidden="true" style={{ height: ventana.espacioArriba }} /> : null}

      {visibleConversations.map((conversation) => (
        <ConversationListItem
          key={conversation.id || conversation.href}
          conversation={conversation}
          isSelected={effectiveSelectedId === conversation.id}
          fijado={fijados.includes(conversation.id)}
          ahora={conversation.esperaDesde ? ahoraDeEspera : undefined}
          onSelect={handleSelect}
          onPrefetch={handlePrefetch}
        />
      ))}

      {ventana.espacioAbajo > 0 ? <div aria-hidden="true" style={{ height: ventana.espacioAbajo }} /> : null}

      {/* El cargador va al final, despues de los espacios: entre ellos corria las filas de lugar. */}
      {isLoadingMoreConversations ? (
        <div className="flex items-center justify-center py-3" aria-live="polite" aria-label="Cargando más conversaciones">
          <LoaderCircle className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : null}
    </>
  );
}
