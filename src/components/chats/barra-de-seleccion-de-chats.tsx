"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Ban,
  Check,
  CircleCheck,
  Clock3,
  Copy,
  Minus,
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
import {
  assignChatAction,
  getContactTagIdsAction,
  toggleContactTagAction,
  updateConversationStatusAction,
  type AssignableMember,
  type EtiquetaItem,
} from "@/app/actions/chats-actions";
import { snoozeLeadAction } from "@/app/actions/crm-actions";
import { fijarChatAction } from "@/app/actions/chats-fijados-actions";
import { bloquearContactoAction } from "@/app/actions/bloqueo-actions";
import { pedirMiembros } from "@/components/chats/assign-chat-control";
import { etiquetasQueCoinciden, pedirEtiquetas } from "@/components/chats/chat-tags-control";
import {
  CHAT_SNOOZED_EVENT,
  CHAT_STATUS_CHANGED_EVENT,
  type ChatSnoozedDetail,
  type ChatStatusChangedDetail,
} from "@/components/chats/chat-inbox-types";
import { ponerFijados } from "@/components/chats/chats-fijados-store";
import { usePuedeBloquear } from "@/components/chats/permisos-de-la-bandeja-store";
import { limpiarMarcados, useChatsMarcados, type ChatMarcado } from "@/components/chats/seleccion-de-chats-store";
import { getTagBadgeColors } from "@/lib/tag-badge";

/**
 * La barra de arriba con chats marcados, en el celular (Alex, 05-dic-2026: "que en celular al
 * tenerlo marcado aparezcan las opciones arriba en el header, tipo WhatsApp").
 *
 * Tapa el encabezado mientras haya chats marcados (seleccion-de-chats-store) y tiene las mismas
 * opciones que los 3 puntos de la fila, aplicadas a TODOS los marcados: fijar, resolver, asignar,
 * etiquetas y, en "más", posponer, copiar los números y bloquear. Son las mismas acciones del
 * servidor que usa el menú de la fila, una vez por chat.
 */

const POSPONER_HORAS = 24;

type Vista = "asignar" | "etiquetas" | "mas" | null;

export function BarraDeSeleccionDeChats() {
  const marcados = useChatsMarcados();
  const pathname = usePathname();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [vista, setVista] = useState<Vista>(null);
  const [confirmarBloqueo, setConfirmarBloqueo] = useState(false);
  const [miembros, setMiembros] = useState<AssignableMember[] | null>(null);
  const [errorMiembros, setErrorMiembros] = useState<string | null>(null);
  const [etiquetas, setEtiquetas] = useState<EtiquetaItem[] | null>(null);
  // contactId → ids de sus etiquetas.
  const [delContacto, setDelContacto] = useState<Map<string, Set<string>>>(new Map());
  const [busqueda, setBusqueda] = useState("");
  const puedeBloquearAlguno = usePuedeBloquear();

  // Al salir de Chats, o al pasar al computador (girar la tablet), se desmarca todo.
  useEffect(() => {
    limpiarMarcados();
  }, [pathname]);
  useEffect(() => {
    const ancho = window.matchMedia("(min-width: 768px)");
    const alCambiar = () => {
      if (ancho.matches) limpiarMarcados();
    };
    ancho.addEventListener("change", alCambiar);
    return () => ancho.removeEventListener("change", alCambiar);
  }, []);

  if (marcados.length === 0) {
    return null;
  }

  const conContacto = marcados.filter((chat): chat is ChatMarcado & { contactId: string } => Boolean(chat.contactId));
  const todosFijados = marcados.every((chat) => chat.fijado);
  const todosResueltos = marcados.every((chat) => chat.status === "CLOSED" || chat.status === "ARCHIVED");
  const bloqueables = conContacto.filter((chat) => chat.source === "agent");
  const numeros = marcados.map((chat) => chat.phoneNumber).filter((numero): numero is string => Boolean(numero));

  /** Corre la acción y desmarca todo al terminar. */
  const correr = (accion: () => Promise<void>) => {
    setVista(null);
    setConfirmarBloqueo(false);
    startTransition(async () => {
      await accion();
      limpiarMarcados();
    });
  };

  const fijar = () =>
    correr(async () => {
      const fijar = !todosFijados;
      const aCambiar = marcados.filter((chat) => chat.fijado !== fijar);
      let error: string | null = null;
      for (const chat of aCambiar) {
        const resultado = await fijarChatAction({ chatKey: chat.chatKey, fijar }).catch(() => ({ error: "No se pudo fijar" }));
        if ("error" in resultado) {
          error = resultado.error;
          break;
        }
        ponerFijados(resultado.fijados);
      }
      if (error) toast.error(error);
      else toast.success(fijar ? "Fijados arriba" : "Desfijados");
    });

  const resolver = () =>
    correr(async () => {
      const resolvio = !todosResueltos;
      const aCambiar = marcados.filter((chat) => (chat.status === "CLOSED" || chat.status === "ARCHIVED") !== resolvio);
      let fallaron = 0;
      for (const chat of aCambiar) {
        const resultado = await updateConversationStatusAction({
          conversationId: chat.conversationId,
          status: resolvio ? "CLOSED" : "OPEN",
          source: chat.source,
        }).catch(() => ({ error: "No se pudo" }));
        if (resultado?.error) {
          fallaron += 1;
          continue;
        }
        // La bandeja escucha esto para sacar la fila en el acto (igual que el menú de la fila).
        window.dispatchEvent(
          new CustomEvent<ChatStatusChangedDetail>(CHAT_STATUS_CHANGED_EVENT, {
            detail: { conversationId: chat.conversationId, source: chat.source, resolved: resolvio },
          }),
        );
      }
      if (fallaron > 0) toast.error(`No se pudieron ${resolvio ? "resolver" : "reabrir"} ${fallaron}`);
      else toast.success(resolvio ? `${plural(aCambiar.length, "resuelta", "resueltas")}` : `${plural(aCambiar.length, "reabierta", "reabiertas")}`);
      router.refresh();
    });

  const abrirAsignar = () => {
    setVista("asignar");
    if (miembros !== null) return;
    setErrorMiembros(null);
    void pedirMiembros().then((resultado) => {
      if (resultado.error || !resultado.members) {
        setErrorMiembros(resultado.error ?? "No se pudo cargar el equipo");
        return;
      }
      setMiembros(resultado.members);
    });
  };

  const asignar = (userId: string | null) =>
    correr(async () => {
      let fallaron = 0;
      for (const chat of marcados) {
        const resultado = await assignChatAction({
          conversationId: chat.conversationId,
          assignToUserId: userId,
          source: chat.source,
          origen: "menu-de-la-lista",
        }).catch(() => ({ error: "No se pudo asignar" }));
        if (resultado.error) fallaron += 1;
      }
      if (fallaron > 0) toast.error(`No se pudieron asignar ${fallaron} de ${marcados.length}`);
      else toast.success(userId ? `${plural(marcados.length, "asignado", "asignados")}` : "Asignación quitada");
      router.refresh();
    });

  const abrirEtiquetas = () => {
    setVista("etiquetas");
    setBusqueda("");
    setEtiquetas(null);
    void Promise.all([pedirEtiquetas(), ...conContacto.map((chat) => getContactTagIdsAction(chat.contactId))])
      .then(([lista, ...deCadaUno]) => {
        setEtiquetas(lista.items ?? []);
        setDelContacto(new Map(conContacto.map((chat, i) => [chat.contactId, new Set(deCadaUno[i]?.tagIds ?? [])])));
      })
      .catch(() => {
        toast.error("No se pudieron cargar las etiquetas");
        setVista(null);
      });
  };

  /** Si todos la tienen, se la quita a todos; si no, se la pone a los que les falta. */
  const alternarEtiqueta = (etiqueta: EtiquetaItem) => {
    if (!etiquetas) return;
    const contactos = [...new Set(conContacto.map((chat) => chat.contactId))];
    const todosLaTienen = contactos.every((id) => delContacto.get(id)?.has(etiqueta.id));
    const aCambiar = contactos.filter((id) => Boolean(delContacto.get(id)?.has(etiqueta.id)) === todosLaTienen);
    const antes = delContacto;
    const despues = new Map([...delContacto].map(([id, ids]) => [id, new Set(ids)]));
    for (const id of aCambiar) {
      const ids = despues.get(id) ?? new Set<string>();
      if (todosLaTienen) ids.delete(etiqueta.id);
      else ids.add(etiqueta.id);
      despues.set(id, ids);
    }
    setDelContacto(despues);
    startTransition(async () => {
      for (const contactId of aCambiar) {
        const resultado = await toggleContactTagAction(contactId, etiqueta.id).catch(() => ({ error: "No se pudo guardar" }));
        if (resultado.error) {
          setDelContacto(antes);
          toast.error(resultado.error);
          return;
        }
        const ids = despues.get(contactId) ?? new Set<string>();
        // La fila se entera por el mismo evento que usa el selector del chat.
        window.dispatchEvent(
          new CustomEvent("chat-tags-updated", {
            detail: {
              contactId,
              tags: etiquetas.filter((item) => ids.has(item.id)).map((item) => ({ label: item.name, color: item.color })),
              assignedTagIds: Array.from(ids),
            },
          }),
        );
      }
    });
  };

  const posponer = () =>
    correr(async () => {
      const hasta = new Date(Date.now() + POSPONER_HORAS * 60 * 60 * 1000).toISOString();
      let fallaron = 0;
      for (const contactId of new Set(conContacto.map((chat) => chat.contactId))) {
        const resultado = await snoozeLeadAction({ contactId, hasta }).catch(() => ({ error: "No se pudo" }));
        if (resultado?.error) fallaron += 1;
      }
      if (fallaron > 0) toast.error(`No se pudieron posponer ${fallaron}`);
      else toast.success("Pospuestos hasta mañana");
      router.refresh();
    });

  const copiar = () => {
    setVista(null);
    void navigator.clipboard
      ?.writeText(numeros.join("\n"))
      .then(() => toast.success(numeros.length === 1 ? "Número copiado" : `${numeros.length} números copiados`))
      .catch(() => toast.error("No se pudo copiar."));
    limpiarMarcados();
  };

  const bloquear = () =>
    correr(async () => {
      setConfirmarBloqueo(false);
      let fallaron = 0;
      for (const contactId of new Set(bloqueables.map((chat) => chat.contactId))) {
        const resultado = await bloquearContactoAction({ contactId }).catch(() => ({ error: "No se pudo bloquear" }));
        if ("error" in resultado) {
          fallaron += 1;
          continue;
        }
        for (const id of resultado.chatIds) {
          window.dispatchEvent(new CustomEvent<ChatSnoozedDetail>(CHAT_SNOOZED_EVENT, { detail: { conversationId: id, source: "agent" } }));
        }
      }
      if (fallaron > 0) toast.error(`No se pudieron bloquear ${fallaron}`);
      else toast.success("Bloqueados. Se desbloquean desde Contactos.");
      router.refresh();
    });

  const etiquetasVisibles = etiquetas ? etiquetasQueCoinciden(etiquetas, busqueda) : [];
  const contactosUnicos = [...new Set(conContacto.map((chat) => chat.contactId))];

  return (
    <div className="absolute inset-0 z-10 flex items-center gap-0.5 bg-sidebar px-1.5 pt-[env(safe-area-inset-top)] text-sidebar-foreground md:hidden">
      <BotonDeBarra
        etiqueta="Desmarcar"
        onClick={() => {
          setVista(null);
          setConfirmarBloqueo(false);
          limpiarMarcados();
        }}
      >
        <ArrowLeft className="size-5" />
      </BotonDeBarra>
      <span className="ml-1 min-w-0 flex-1 truncate text-base font-medium tabular-nums text-foreground">{marcados.length}</span>

      <BotonDeBarra etiqueta={todosFijados ? "Desfijar" : "Fijar"} onClick={fijar} disabled={isPending}>
        {todosFijados ? <PinOff className="size-5" /> : <Pin className="size-5" />}
      </BotonDeBarra>
      <BotonDeBarra etiqueta={todosResueltos ? "Reabrir" : "Resolver"} onClick={resolver} disabled={isPending}>
        {todosResueltos ? <RotateCcw className="size-5" /> : <CircleCheck className="size-5" />}
      </BotonDeBarra>

      <Popover open={vista === "asignar"} onOpenChange={(abrir) => (abrir ? abrirAsignar() : setVista(null))}>
        <PopoverTrigger asChild>
          <BotonDeBarra etiqueta="Asignar asesora" disabled={isPending}>
            <UserRoundCheck className="size-5" />
          </BotonDeBarra>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-60 rounded-lg p-1 leading-5">
          <p className="px-2.5 py-1.5 text-[12px] text-muted-foreground">Asignar {plural(marcados.length, "chat", "chats")} a</p>
          <div className="max-h-72 overflow-y-auto">
            {errorMiembros ? (
              <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">{errorMiembros}</p>
            ) : miembros === null ? (
              <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Cargando…</p>
            ) : (
              <>
                {miembros.map((miembro) => (
                  <Opcion key={miembro.id} icono={<UserRoundCheck className="size-4" />} texto={miembro.name?.trim() || miembro.email} onClick={() => asignar(miembro.id)} />
                ))}
                <div className="-mx-1 my-0.5 h-px bg-border" />
                <Opcion icono={<UserRoundX className="size-4" />} texto="Quitar asignación" onClick={() => asignar(null)} />
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>

      {contactosUnicos.length > 0 ? (
        <Popover
          open={vista === "etiquetas"}
          onOpenChange={(abrir) => {
            if (abrir) abrirEtiquetas();
            else {
              setVista(null);
              // Al cerrar las etiquetas ya se guardó todo: se desmarca, como al terminar las demás.
              limpiarMarcados();
            }
          }}
        >
          <PopoverTrigger asChild>
            <BotonDeBarra etiqueta="Etiquetas" disabled={isPending}>
              <TagIcon className="size-5" />
            </BotonDeBarra>
          </PopoverTrigger>
          <PopoverContent align="end" sideOffset={6} className="w-64 rounded-lg p-1 leading-5">
            <input
              value={busqueda}
              onChange={(evento) => setBusqueda(evento.target.value)}
              placeholder="Buscar etiqueta"
              aria-label="Buscar etiqueta"
              className="mx-1 mb-1 h-8 w-[calc(100%-0.5rem)] rounded-lg border border-border bg-background px-2.5 text-[16px] text-foreground outline-none focus:border-[var(--primary)]"
            />
            <div className="max-h-72 overflow-y-auto">
              {etiquetas === null ? (
                <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Cargando…</p>
              ) : etiquetasVisibles.length === 0 ? (
                <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">Ninguna etiqueta con ese nombre.</p>
              ) : (
                etiquetasVisibles.map((etiqueta) => {
                  const cuantos = contactosUnicos.filter((id) => delContacto.get(id)?.has(etiqueta.id)).length;
                  return (
                    <button
                      key={etiqueta.id}
                      type="button"
                      onClick={() => alternarEtiqueta(etiqueta)}
                      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium text-foreground transition hover:bg-muted"
                    >
                      <TagIcon className="size-3.5 shrink-0 fill-current" style={{ color: getTagBadgeColors(etiqueta.color).color }} />
                      <span className="min-w-0 flex-1 truncate">{etiqueta.name}</span>
                      {cuantos === contactosUnicos.length ? (
                        <Check className="size-3.5 shrink-0 text-[var(--primary)]" />
                      ) : cuantos > 0 ? (
                        // La tienen algunos: tocarla se la pone a los que les falta.
                        <Minus className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}

      <Popover
        open={vista === "mas"}
        onOpenChange={(abrir) => {
          setVista(abrir ? "mas" : null);
          if (!abrir) setConfirmarBloqueo(false);
        }}
      >
        <PopoverTrigger asChild>
          <BotonDeBarra etiqueta="Más opciones" disabled={isPending}>
            <MoreVertical className="size-5" />
          </BotonDeBarra>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-60 rounded-lg p-1 leading-5">
          {confirmarBloqueo ? (
            <div className="flex flex-col gap-2 p-1.5">
              <p className="text-[13px] font-semibold text-foreground">
                ¿Bloquear {plural(new Set(bloqueables.map((chat) => chat.contactId)).size, "contacto", "contactos")}?
              </p>
              <p className="text-[12px] leading-snug text-muted-foreground">
                Se bloquean en WhatsApp: ya no podrán escribir ni llamar a ninguna de nuestras líneas. Sus chats salen de la bandeja y del CRM. Se
                desbloquean desde Contactos.
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmarBloqueo(false)}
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
          ) : (
            <>
              {conContacto.length > 0 ? <Opcion icono={<Clock3 className="size-4" />} texto="Posponer hasta mañana" onClick={posponer} /> : null}
              {numeros.length > 0 ? (
                <Opcion icono={<Copy className="size-4" />} texto={numeros.length === 1 ? "Copiar número" : "Copiar números"} onClick={copiar} />
              ) : null}
              {puedeBloquearAlguno && bloqueables.length > 0 ? (
                <>
                  <div className="-mx-1 my-0.5 h-px bg-border" />
                  <Opcion icono={<Ban className="size-4" />} texto={bloqueables.length === 1 ? "Bloquear contacto" : "Bloquear contactos"} peligro onClick={() => setConfirmarBloqueo(true)} />
                </>
              ) : null}
            </>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function plural(cantidad: number, uno: string, varios: string) {
  return `${cantidad} ${cantidad === 1 ? uno : varios}`;
}

function BotonDeBarra({
  etiqueta,
  children,
  ...resto
}: { etiqueta: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={etiqueta}
      title={etiqueta}
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground transition hover:bg-muted disabled:opacity-50"
      {...resto}
    >
      {children}
    </button>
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
  peligro?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition ${
        peligro ? "text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10" : "text-foreground hover:bg-muted"
      }`}
    >
      <span className={`shrink-0 ${peligro ? "" : "text-foreground/80"}`}>{icono}</span>
      <span className="min-w-0 truncate">{texto}</span>
    </button>
  );
}
