"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpLeft, Camera, Compass, ExternalLink, FileText, Mic, Music, Play, Video } from "lucide-react";

import { dominioDelEnlace } from "@/lib/primer-enlace";
import { ContactAvatar } from "./contact-avatar";
import { toProxiedMediaUrl } from "./chat-inbox-media";
import { borrarChatsRecientes, type ChatReciente } from "./busqueda-de-chats-store";
import type { MensajeEncontrado } from "./chat-inbox-types";

/*
  Las secciones del buscador de chats que copian a WhatsApp (Alex, 19-10-2026): "Búsquedas
  recientes" al tocar la caja, y "Mensajes" debajo de los chats encontrados. En el celular, con el
  buscador a pantalla completa (05-dic-2026), también "Chats" como título y "Archivos" (Fotos y
  Enlaces).
*/

/** El título de cada sección del buscador, grande como en WhatsApp. */
export function TituloDeSeccion({ children }: { children: ReactNode }) {
  return <h3 className="px-4 pb-1 pt-4 text-xl font-bold text-foreground">{children}</h3>;
}

export type ChatParaAbrir = { chatKey: string; nombre: string; telefono: string; avatarUrl: string | null };

/** La fila de caras de arriba, con los ultimos chats abiertos desde el buscador. */
export function ChatsRecientes({
  recientes,
  alAbrir,
}: {
  recientes: ChatReciente[];
  alAbrir: (chat: ChatParaAbrir) => void;
}) {
  return (
    <section
      // El dedo NO saca el foco de la caja: si lo sacara, la fila se esconderia antes del toque.
      onPointerDown={(evento) => evento.preventDefault()}
      className="border-b border-border bg-card px-3 py-3"
      aria-label="Búsquedas recientes"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-foreground">Búsquedas recientes</h3>
        <button
          type="button"
          onClick={borrarChatsRecientes}
          className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground transition hover:bg-muted/70"
        >
          Borrar todo
        </button>
      </div>
      <div className="-mx-1 flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {recientes.map((chat) => (
          <button
            key={chat.chatKey}
            type="button"
            onClick={() => alAbrir(chat)}
            className="flex w-[76px] shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-1 text-center transition hover:bg-muted/60"
          >
            <ContactAvatar
              avatarUrl={chat.avatarUrl}
              label={chat.nombre}
              className="size-14 rounded-full"
              fallbackClassName="rounded-full bg-muted text-muted-foreground"
            />
            <span className="line-clamp-2 w-full break-words text-[12px] leading-tight text-foreground">
              {chat.nombre}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function horaDelMensaje(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "";
  const hoy = new Date();
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  if (fecha.toDateString() === hoy.toDateString()) {
    return fecha.toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
  }
  if (fecha.toDateString() === ayer.toDateString()) {
    return "Ayer";
  }
  return fecha.toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

/** El texto con lo buscado en negrita, sin importar mayusculas. */
function ConLoBuscadoResaltado({ texto, buscado }: { texto: string; buscado: string }) {
  const q = buscado.trim();
  if (!q) return <>{texto}</>;
  const partes: Array<{ texto: string; coincide: boolean }> = [];
  const enMinusculas = texto.toLowerCase();
  const qMinusculas = q.toLowerCase();
  let desde = 0;
  for (;;) {
    const donde = enMinusculas.indexOf(qMinusculas, desde);
    if (donde < 0) {
      partes.push({ texto: texto.slice(desde), coincide: false });
      break;
    }
    if (donde > desde) partes.push({ texto: texto.slice(desde, donde), coincide: false });
    partes.push({ texto: texto.slice(donde, donde + q.length), coincide: true });
    desde = donde + q.length;
  }
  return (
    <>
      {partes.map((parte, indice) =>
        parte.coincide ? (
          <strong key={indice} className="font-semibold text-foreground">
            {parte.texto}
          </strong>
        ) : (
          <span key={indice}>{parte.texto}</span>
        ),
      )}
    </>
  );
}

/** La seccion "Mensajes": cada mensaje que contiene lo buscado, para abrir el chat ahi. */
export function MensajesEncontradosLista({
  mensajes,
  buscado,
  alAbrir,
}: {
  mensajes: MensajeEncontrado[];
  buscado: string;
  alAbrir: (chat: ChatParaAbrir, messageId: string) => void;
}) {
  return (
    <section aria-label="Mensajes encontrados" className="bg-card">
      <TituloDeSeccion>Mensajes</TituloDeSeccion>
      <ul className="divide-y divide-border">
        {mensajes.map((mensaje) => (
          <li key={mensaje.id}>
            <button
              type="button"
              onClick={() =>
                alAbrir(
                  {
                    chatKey: mensaje.chatKey,
                    nombre: mensaje.nombre,
                    telefono: mensaje.telefono,
                    avatarUrl: mensaje.avatarUrl,
                  },
                  mensaje.id,
                )
              }
              className="flex w-full flex-col gap-0.5 px-4 py-2.5 text-left transition hover:bg-muted/50"
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[14px] font-semibold text-foreground">{mensaje.nombre}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{horaDelMensaje(mensaje.createdAt)}</span>
              </span>
              <span className="flex min-w-0 items-start gap-1 text-[13px] leading-snug text-muted-foreground">
                {mensaje.esDeUnAudio ? <Mic className="mt-0.5 size-3.5 shrink-0" aria-label="Dicho en un audio" /> : null}
                <span className="line-clamp-2 min-w-0">
                  {mensaje.deQuien === "nosotros" ? "Tú: " : ""}
                  <ConLoBuscadoResaltado texto={mensaje.fragmento} buscado={buscado} />
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- Archivos */

/*
  Los mismos de WhatsApp, menos GIF y Encuestas: el CRM no los guarda como tipo aparte (un GIF llega
  como video). Ver /api/cliente/chats/buscar-archivos.
*/
export type TipoDeArchivo = "fotos" | "enlaces" | "videos" | "documentos" | "audios";

type ArchivoEncontrado = {
  id: string;
  chatKey: string;
  nombre: string;
  telefono: string;
  avatarUrl: string | null;
  url: string;
  texto: string;
  deQuien: "cliente" | "nosotros";
  createdAt: string;
};

const FILAS_DE_ARCHIVOS: Array<{ tipo: TipoDeArchivo; titulo: string; Icono: typeof Camera; vacio: string }> = [
  { tipo: "fotos", titulo: "Fotos", Icono: Camera, vacio: "No hay fotos" },
  { tipo: "enlaces", titulo: "Enlaces", Icono: Compass, vacio: "No hay enlaces" },
  { tipo: "videos", titulo: "Videos", Icono: Video, vacio: "No hay videos" },
  { tipo: "documentos", titulo: "Documentos", Icono: FileText, vacio: "No hay documentos" },
  { tipo: "audios", titulo: "Audio", Icono: Music, vacio: "No hay audios" },
];

function filaDe(tipo: TipoDeArchivo) {
  return FILAS_DE_ARCHIVOS.find((fila) => fila.tipo === tipo) ?? FILAS_DE_ARCHIVOS[0];
}

/** La seccion "Archivos": cada tipo abre su vista (filtrada por lo escrito). */
export function ArchivosDelBuscador({ alElegir }: { alElegir: (tipo: TipoDeArchivo) => void }) {
  return (
    <section aria-label="Archivos" className="bg-card">
      <TituloDeSeccion>Archivos</TituloDeSeccion>
      {/* La línea entre filas va solo bajo el texto, como en WhatsApp. */}
      <ul>
        {FILAS_DE_ARCHIVOS.map(({ tipo, titulo, Icono }, indice) => (
          <li key={tipo}>
            <button
              type="button"
              onClick={() => alElegir(tipo)}
              className="flex w-full items-center gap-4 pl-4 text-left transition hover:bg-muted/50"
            >
              <Icono className="size-6 shrink-0 text-[#25D366]" aria-hidden="true" />
              <span
                className={`flex flex-1 items-center gap-3 py-3 pr-4 ${
                  indice < FILAS_DE_ARCHIVOS.length - 1 ? "border-b border-border" : ""
                }`}
              >
                <span className="flex-1 text-[16px] text-foreground">{titulo}</span>
                <ArrowUpLeft
                  className="size-6 shrink-0 rounded-full border border-muted-foreground/50 p-0.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * El nombre de un documento, legible: el texto del mensaje o, si no hay, el archivo guardado sin el
 * código que le pone el servidor adelante ("1789663367353-LAVACABEZAS_DE_PORCELANA.pdf" →
 * "LAVACABEZAS DE PORCELANA.pdf"). Si el nombre era solo un código, "Documento PDF".
 */
export function nombreDelDocumento(texto: string, url: string): string {
  if (texto.trim()) return texto.trim();
  let archivo = "";
  try {
    archivo = decodeURIComponent(new URL(url, "http://localhost").pathname.split("/").pop() ?? "");
  } catch {
    archivo = "";
  }
  const extension = /\.([a-z0-9]{2,5})$/i.exec(archivo)?.[1] ?? "";
  const sinCodigo = archivo.replace(/^\d{10,}-/, "");
  const base = extension ? sinCodigo.slice(0, -(extension.length + 1)) : sinCodigo;
  const esSoloCodigo = !base || /^[0-9a-f-]{16,}$/i.test(base);
  if (esSoloCodigo) return extension ? `Documento ${extension.toUpperCase()}` : "Documento";
  return `${base.replace(/_/g, " ")}${extension ? `.${extension}` : ""}`;
}

/** Una fila de lista (enlaces, documentos y audios): quién, cuándo, el detalle y un botón opcional. */
function FilaDeArchivo({
  archivo,
  buscado,
  icono,
  destacado,
  detalle,
  alAbrir,
  accion,
}: {
  archivo: ArchivoEncontrado;
  buscado: string;
  icono?: ReactNode;
  destacado?: string;
  detalle: string;
  alAbrir: () => void;
  accion?: ReactNode;
}) {
  return (
    <li className="flex items-stretch">
      <button
        type="button"
        onClick={alAbrir}
        className="flex min-w-0 flex-1 items-start gap-3 px-4 py-2.5 text-left transition hover:bg-muted/50"
      >
        {icono ? (
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            {icono}
          </span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[14px] font-semibold text-foreground">{archivo.nombre}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">{horaDelMensaje(archivo.createdAt)}</span>
          </span>
          {destacado ? <span className="truncate text-[13px] font-medium text-primary">{destacado}</span> : null}
          {detalle ? (
            <span className="line-clamp-2 min-w-0 text-[13px] leading-snug text-muted-foreground">
              {archivo.deQuien === "nosotros" ? "Tú: " : ""}
              <ConLoBuscadoResaltado texto={detalle} buscado={buscado} />
            </span>
          ) : null}
        </span>
      </button>
      {accion}
    </li>
  );
}

/**
 * Los archivos de los chats de un tipo, filtrados por lo escrito: fotos y videos en cuadricula,
 * el resto en lista. Tocar uno abre el chat en ese mensaje.
 */
export function VistaDeArchivos({
  tipo,
  buscado,
  alAbrir,
}: {
  tipo: TipoDeArchivo;
  buscado: string;
  alAbrir: (chat: ChatParaAbrir, messageId: string) => void;
}) {
  const consulta = `${tipo}|${buscado.trim()}`;
  const [resultado, setResultado] = useState<{ consulta: string; archivos: ArchivoEncontrado[]; fallo: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const espera = window.setTimeout(async () => {
      try {
        const respuesta = await fetch(
          `/api/cliente/chats/buscar-archivos?tipo=${tipo}&q=${encodeURIComponent(buscado.trim())}`,
          { credentials: "same-origin", cache: "no-store", signal: controller.signal },
        );
        const datos = (await respuesta.json().catch(() => null)) as { ok?: boolean; archivos?: ArchivoEncontrado[] } | null;
        setResultado({
          consulta,
          archivos: datos?.ok && Array.isArray(datos.archivos) ? datos.archivos : [],
          fallo: !datos?.ok,
        });
      } catch {
        if (!controller.signal.aborted) setResultado({ consulta, archivos: [], fallo: true });
      }
    }, 250);
    return () => {
      window.clearTimeout(espera);
      controller.abort();
    };
  }, [consulta, tipo, buscado]);

  const fila = filaDe(tipo);
  const enCuadricula = tipo === "fotos" || tipo === "videos";
  const vigente = resultado?.consulta === consulta ? resultado : null;
  const abrir = (archivo: ArchivoEncontrado) =>
    alAbrir(
      { chatKey: archivo.chatKey, nombre: archivo.nombre, telefono: archivo.telefono, avatarUrl: archivo.avatarUrl },
      archivo.id,
    );

  let contenido: ReactNode;
  if (!vigente) {
    contenido = enCuadricula ? (
      <div className="grid grid-cols-3 gap-0.5 px-0.5 pt-2">
        {Array.from({ length: 9 }, (_, indice) => (
          <div key={indice} className="aspect-square animate-pulse bg-muted" />
        ))}
      </div>
    ) : (
      <p className="px-4 py-6 text-sm text-muted-foreground">Buscando…</p>
    );
  } else if (vigente.archivos.length === 0) {
    contenido = (
      <p className="px-4 py-6 text-sm text-muted-foreground">
        {vigente.fallo
          ? "No se pudo buscar. Revisa la conexión e intenta otra vez."
          : `${fila.vacio} de los últimos 90 días que coincidan.`}
      </p>
    );
  } else if (enCuadricula) {
    contenido = (
      <div className="grid grid-cols-3 gap-0.5 px-0.5 pt-2">
        {vigente.archivos.map((archivo) => (
          <button
            key={archivo.id}
            type="button"
            onClick={() => abrir(archivo)}
            className="relative aspect-square overflow-hidden bg-muted"
            aria-label={`${tipo === "fotos" ? "Foto" : "Video"} de ${archivo.nombre}, ${horaDelMensaje(archivo.createdAt)}`}
          >
            {tipo === "fotos" ? (
              // eslint-disable-next-line @next/next/no-img-element -- fotos del chat, mismo proxy que las burbujas
              <img src={toProxiedMediaUrl(archivo.url)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
            ) : (
              <>
                {/* Solo los datos del video (el primer cuadro); se ve al abrir el chat. */}
                <video
                  src={`${toProxiedMediaUrl(archivo.url)}#t=0.1`}
                  preload="metadata"
                  muted
                  playsInline
                  className="pointer-events-none size-full object-cover"
                />
                <Play className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 fill-white text-white drop-shadow" aria-hidden="true" />
              </>
            )}
            <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1.5 py-0.5 text-left text-[10px] text-white">
              {archivo.nombre}
            </span>
          </button>
        ))}
      </div>
    );
  } else {
    contenido = (
      <ul className="divide-y divide-border">
        {vigente.archivos.map((archivo) =>
          tipo === "enlaces" ? (
            <FilaDeArchivo
              key={archivo.id}
              archivo={archivo}
              buscado={buscado}
              destacado={dominioDelEnlace(archivo.url)}
              detalle={archivo.texto}
              alAbrir={() => abrir(archivo)}
              accion={
                <a
                  href={archivo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Abrir ${dominioDelEnlace(archivo.url)}`}
                  title="Abrir el enlace"
                  className="inline-flex w-12 shrink-0 items-center justify-center text-muted-foreground transition hover:text-foreground"
                >
                  <ExternalLink className="size-4" />
                </a>
              }
            />
          ) : tipo === "documentos" ? (
            <FilaDeArchivo
              key={archivo.id}
              archivo={archivo}
              buscado={buscado}
              icono={<FileText className="size-5" />}
              detalle={nombreDelDocumento(archivo.texto, archivo.url)}
              alAbrir={() => abrir(archivo)}
              accion={
                <a
                  href={toProxiedMediaUrl(archivo.url, nombreDelDocumento(archivo.texto, archivo.url))}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Abrir el documento"
                  title="Abrir el documento"
                  className="inline-flex w-12 shrink-0 items-center justify-center text-muted-foreground transition hover:text-foreground"
                >
                  <ExternalLink className="size-4" />
                </a>
              }
            />
          ) : (
            <FilaDeArchivo
              key={archivo.id}
              archivo={archivo}
              buscado={buscado}
              icono={<Mic className="size-5" />}
              detalle={archivo.texto || "Nota de voz"}
              alAbrir={() => abrir(archivo)}
            />
          ),
        )}
      </ul>
    );
  }

  return (
    <section aria-label={fila.titulo} className="bg-card pb-6">
      <TituloDeSeccion>{fila.titulo}</TituloDeSeccion>
      {contenido}
    </section>
  );
}
