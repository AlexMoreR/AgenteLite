"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, LoaderCircle, Mic, X } from "lucide-react";

import { ConLoBuscadoResaltado, horaDelMensaje } from "@/components/chats/buscador-de-chats-secciones";
import type { MensajeEncontrado } from "@/components/chats/chat-inbox-types";
import { Input } from "@/components/ui/input";
import { LETRAS_PARA_BUSCAR_EN_EL_CHAT } from "@/lib/buscar-en-el-chat";

/*
  EL BUSCADOR DE MENSAJES DE UN CHAT (Alex, 29-dic-2026), en el lugar del encabezado, como WhatsApp.

  Al escribir sale la lista de mensajes; al tocar uno el chat va hasta el y con las flechas se pasa al
  anterior (mas viejo) o al siguiente. Se sale con la flecha de atras, la X o Esc. Al cambiar de chat
  se cierra solo: el panel se monta de nuevo por cada chat.
*/

type Encontrado = Pick<MensajeEncontrado, "id" | "fragmento" | "esDeUnAudio" | "deQuien" | "createdAt">;
type Respuesta = { q: string; mensajes: Encontrado[]; hayMas: boolean; fallo: boolean };

const ESPERA_MS = 250;
const SIN_RESPUESTA: Respuesta = { q: "", mensajes: [], hayMas: false, fallo: false };
const CLASES_BOTON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-foreground transition hover:bg-muted disabled:opacity-40";

export function BuscarEnElChat({
  chatKey,
  alIr,
  alCerrar,
}: {
  chatKey: string;
  alIr: (messageId: string) => void;
  alCerrar: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [respuesta, setRespuesta] = useState<Respuesta>(SIN_RESPUESTA);
  /** El resultado en el que esta parada la vista; -1 = todavia ninguno. */
  const [actual, setActual] = useState(-1);
  const [listaAbierta, setListaAbierta] = useState(true);
  const caja = useRef<HTMLInputElement>(null);

  // En el mismo toque que lo abre: si no, el iPhone no saca el teclado.
  useLayoutEffect(() => {
    caja.current?.focus();
  }, []);

  const q = texto.trim();
  const sePuedeBuscar = q.length >= LETRAS_PARA_BUSCAR_EN_EL_CHAT;
  useEffect(() => {
    if (!sePuedeBuscar) return;
    const control = new AbortController();
    const espera = window.setTimeout(async () => {
      try {
        const pedido = await fetch(
          `/api/cliente/chats/buscar-en-el-chat?chatKey=${encodeURIComponent(chatKey)}&q=${encodeURIComponent(q)}`,
          { credentials: "same-origin", cache: "no-store", signal: control.signal },
        );
        const datos = (await pedido.json()) as { ok?: boolean; mensajes?: Encontrado[]; hayMas?: boolean };
        if (!datos.ok || !Array.isArray(datos.mensajes)) throw new Error("respuesta");
        setRespuesta({ q, mensajes: datos.mensajes, hayMas: Boolean(datos.hayMas), fallo: false });
      } catch {
        if (!control.signal.aborted) setRespuesta({ ...SIN_RESPUESTA, q, fallo: true });
      }
    }, ESPERA_MS);
    return () => {
      window.clearTimeout(espera);
      control.abort();
    };
  }, [chatKey, q, sePuedeBuscar]);

  // Solo cuentan los resultados de lo que esta escrito AHORA.
  const lista = sePuedeBuscar && respuesta.q === q ? respuesta : null;
  const mensajes = lista?.mensajes ?? [];
  const buscando = sePuedeBuscar && !lista;

  const irA = (indice: number) => {
    const mensaje = mensajes[indice];
    if (!mensaje) return;
    setActual(indice);
    setListaAbierta(false);
    alIr(mensaje.id);
  };

  return (
    <div
      role="search"
      onKeyDown={(evento) => {
        if (evento.key === "Escape") {
          evento.stopPropagation();
          alCerrar();
        }
      }}
    >
      <form
        className="flex min-w-0 items-center gap-1"
        onSubmit={(evento) => {
          evento.preventDefault();
          irA(actual + 1);
        }}
      >
        <button type="button" onClick={alCerrar} aria-label="Salir de la búsqueda" title="Volver" className={CLASES_BOTON}>
          <ArrowLeft className="size-5" />
        </button>
        <div className="relative min-w-0 flex-1">
          <Input
            ref={caja}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={80}
            value={texto}
            onChange={(evento) => {
              setTexto(evento.target.value);
              setActual(-1);
              setListaAbierta(true);
            }}
            onClick={() => setListaAbierta(true)}
            placeholder="Buscar mensajes"
            aria-label="Buscar mensajes en este chat"
            className="h-9 rounded-full px-4 pr-20"
          />
          <span
            role="status"
            className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[12px] tabular-nums text-muted-foreground"
          >
            {buscando ? (
              <LoaderCircle className="size-4 animate-spin" aria-label="Buscando" />
            ) : mensajes.length > 0 ? (
              `${actual >= 0 ? `${actual + 1} de ` : ""}${mensajes.length}${lista?.hayMas ? "+" : ""}`
            ) : null}
          </span>
        </div>
        {mensajes.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => irA(actual + 1)}
              disabled={actual + 1 >= mensajes.length}
              aria-label="Mensaje anterior"
              title="Anterior"
              className={CLASES_BOTON}
            >
              <ChevronUp className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => irA(actual - 1)}
              disabled={actual <= 0}
              aria-label="Mensaje siguiente"
              title="Siguiente"
              className={CLASES_BOTON}
            >
              <ChevronDown className="size-5" />
            </button>
          </>
        ) : null}
        <button type="button" onClick={alCerrar} aria-label="Cerrar la búsqueda" title="Cerrar" className={CLASES_BOTON}>
          <X className="size-5" />
        </button>
      </form>

      {lista && listaAbierta ? (
        <div className="absolute inset-x-0 top-full max-h-[min(26rem,calc(var(--app-viewport-height,100dvh)*0.55))] overflow-y-auto overscroll-contain border-b border-border bg-card shadow-lg">
          {mensajes.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-muted-foreground">
              {lista.fallo ? "No se pudo buscar" : "Sin resultados"}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {mensajes.map((mensaje, indice) => (
                <li key={mensaje.id}>
                  <button
                    type="button"
                    onClick={() => {
                      // Guarda el teclado del celular: lo que se quiere ver ahora es el chat.
                      caja.current?.blur();
                      irA(indice);
                    }}
                    aria-current={indice === actual ? "true" : undefined}
                    className="flex min-h-11 w-full items-start gap-2 px-4 py-2 text-left text-[13px] leading-snug text-muted-foreground transition hover:bg-muted/50 aria-[current=true]:bg-muted"
                  >
                    {mensaje.esDeUnAudio ? <Mic className="mt-0.5 size-3.5 shrink-0" aria-label="Dicho en un audio" /> : null}
                    <span className="line-clamp-2 min-w-0 flex-1 break-words">
                      {mensaje.deQuien === "nosotros" ? "Tú: " : ""}
                      <ConLoBuscadoResaltado texto={mensaje.fragmento} buscado={q} />
                    </span>
                    <span className="shrink-0 text-[11px]">{horaDelMensaje(mensaje.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
