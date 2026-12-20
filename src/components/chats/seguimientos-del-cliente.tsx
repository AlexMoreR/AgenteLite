"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { FileText, Film, Loader2, Mic, Workflow } from "lucide-react";
import { toast } from "sonner";
import { cancelarSeguimientoDelChatAction, editarSeguimientoDelChatAction } from "@/app/actions/follow-actions";
import { rutaParaMostrar } from "@/components/chats/biblioteca-guardada";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ahoraEnBogotaParaInput, formatoBogota, MAXIMO_DIAS_FECHA_EXACTA } from "@/features/seguimientos/dominio/fecha-exacta";
import type { PiezaDelSeguimiento, SeguimientoDelCliente } from "@/features/seguimientos/dominio/seguimientos-del-cliente";

/*
  "VER SEGUIMIENTOS" del chat (Alex, 11-nov-2026: "ver los seguimientos de ese cliente"; 18-dic-2026, #58: en el menú de los
  tres puntos, con Editar y Cancelar). Los de este cliente: los pendientes arriba (el más próximo primero), con lo que lleva
  cada uno, quién lo programó (el agente o una persona), su estado y el motivo si se canceló. Los pendientes se pueden editar
  (texto y hora) o cancelar. Los automáticos también se ven, para que la asesora sepa qué le va a llegar al cliente.
*/

const ESTILO_DEL_ESTADO: Record<SeguimientoDelCliente["estado"], { texto: string; clase: string }> = {
  PENDIENTE: { texto: "Programado", clase: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
  ENVIADO: { texto: "Enviado", clase: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  CANCELADO: { texto: "Cancelado", clase: "bg-muted text-muted-foreground" },
};

const DIA_MS = 24 * 60 * 60 * 1000;

function Pieza({ pieza }: { pieza: PiezaDelSeguimiento }) {
  const url = rutaParaMostrar(pieza.url);
  if (pieza.tipo === "IMAGE" && url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" loading="lazy" className="size-14 shrink-0 rounded-lg bg-muted object-cover" />
    );
  }
  const Icono = pieza.tipo === "AUDIO" ? Mic : pieza.tipo === "VIDEO" ? Film : pieza.tipo === "FLUJO" ? Workflow : FileText;
  const nombre = pieza.tipo === "AUDIO" ? "Audio" : pieza.tipo === "VIDEO" ? "Video" : pieza.tipo === "FLUJO" ? "Flujo" : "PDF";
  return (
    <span className="inline-flex h-14 shrink-0 items-center gap-1.5 rounded-lg bg-muted px-2.5 text-[12px] text-muted-foreground">
      <Icono className="size-4" />
      {nombre}
    </span>
  );
}

function Tarjeta({
  seguimiento,
  alCancelar,
  alEditar,
}: {
  seguimiento: SeguimientoDelCliente;
  alCancelar: (id: string) => void;
  alEditar: () => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(seguimiento.textoEditable ?? "");
  const [fecha, setFecha] = useState(() => ahoraEnBogotaParaInput(new Date(seguimiento.cuando)));
  const [ocupado, startTransition] = useTransition();
  const estilo = ESTILO_DEL_ESTADO[seguimiento.estado];
  const textoDelMensaje = seguimiento.piezas.map((pieza) => pieza.texto).find(Boolean) ?? null;
  const adjuntos = seguimiento.piezas.filter((pieza) => pieza.tipo !== "TEXT");

  const cancelar = () =>
    startTransition(async () => {
      const resultado = await cancelarSeguimientoDelChatAction(seguimiento.id);
      if ("error" in resultado) {
        toast.error(resultado.error);
        setConfirmando(false);
        return;
      }
      toast.success("Seguimiento cancelado");
      alCancelar(seguimiento.id);
    });

  const guardar = () =>
    startTransition(async () => {
      const resultado = await editarSeguimientoDelChatAction({
        followId: seguimiento.id,
        fechaExacta: fecha,
        texto: seguimiento.textoEditable === null ? null : texto,
      });
      if ("error" in resultado) {
        toast.error(resultado.error);
        return;
      }
      toast.success("Seguimiento guardado");
      setEditando(false);
      alEditar();
    });

  const ahora = new Date();
  return (
    <li className="min-w-0 space-y-1.5 rounded-xl border border-border bg-card p-2.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[13px] font-medium text-foreground">{formatoBogota(new Date(seguimiento.cuando))}</p>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${estilo.clase}`}>{estilo.texto}</span>
      </div>
      <p className="break-words text-[12px] text-muted-foreground">{seguimiento.origen}</p>
      {editando ? (
        <div className="min-w-0 space-y-2">
          {seguimiento.textoEditable !== null ? (
            <div className="space-y-1">
              <Label htmlFor={`texto-${seguimiento.id}`}>Mensaje</Label>
              <Textarea id={`texto-${seguimiento.id}`} value={texto} onChange={(evento) => setTexto(evento.target.value)} disabled={ocupado} maxLength={5000} />
            </div>
          ) : null}
          <div className="space-y-1">
            <Label htmlFor={`fecha-${seguimiento.id}`}>Fecha y hora</Label>
            <Input
              id={`fecha-${seguimiento.id}`}
              type="datetime-local"
              value={fecha}
              onChange={(evento) => setFecha(evento.target.value)}
              min={ahoraEnBogotaParaInput(ahora)}
              max={ahoraEnBogotaParaInput(new Date(ahora.getTime() + MAXIMO_DIAS_FECHA_EXACTA * DIA_MS))}
              disabled={ocupado}
              className="h-11"
            />
          </div>
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="ghost" className="h-11 px-4" onClick={() => setEditando(false)} disabled={ocupado}>
              Volver
            </Button>
            <Button
              type="button"
              className="h-11 px-4"
              onClick={guardar}
              disabled={ocupado || !fecha || (seguimiento.textoEditable !== null && texto.trim().length < 2)}
            >
              {ocupado ? <Loader2 className="size-4 animate-spin" /> : null}
              Guardar
            </Button>
          </div>
        </div>
      ) : (
        <>
          {textoDelMensaje ? <p className="line-clamp-3 whitespace-pre-wrap break-words text-[13px] text-foreground">{textoDelMensaje}</p> : null}
          {adjuntos.length ? (
            <div className="flex min-w-0 gap-1.5 overflow-x-auto">
              {adjuntos.map((pieza, indice) => (
                <Pieza key={`${pieza.tipo}-${indice}`} pieza={pieza} />
              ))}
            </div>
          ) : null}
          {seguimiento.motivo ? <p className="break-words text-[12px] text-muted-foreground">{seguimiento.motivo}</p> : null}
          {seguimiento.estado === "PENDIENTE" ? (
            <div className="flex justify-end gap-1.5 pt-0.5">
              {confirmando ? (
                <>
                  <Button type="button" variant="ghost" className="h-11 px-4" onClick={() => setConfirmando(false)} disabled={ocupado}>
                    No
                  </Button>
                  <Button type="button" variant="destructive" className="h-11 px-4" onClick={cancelar} disabled={ocupado}>
                    {ocupado ? <Loader2 className="size-4 animate-spin" /> : null}
                    Sí, cancelarlo
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setEditando(true)}>
                    Editar
                  </Button>
                  <Button type="button" variant="outline" className="h-11 px-4" onClick={() => setConfirmando(true)}>
                    Cancelar
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

export function SeguimientosDelCliente({ contactId }: { contactId: string | null }) {
  const [lista, setLista] = useState<SeguimientoDelCliente[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    if (!contactId) return;
    try {
      const respuesta = await fetch(`/api/cliente/chats/seguimientos?contactId=${encodeURIComponent(contactId)}`, { cache: "no-store" });
      const datos = (await respuesta.json().catch(() => null)) as { ok?: boolean; seguimientos?: SeguimientoDelCliente[]; error?: string } | null;
      if (!respuesta.ok || !datos?.ok || !Array.isArray(datos.seguimientos)) {
        setError(datos?.error || "No se pudieron cargar los seguimientos.");
        return;
      }
      setError(null);
      setLista(datos.seguimientos);
    } catch {
      setError("No se pudieron cargar los seguimientos. Revisa la conexión.");
    }
  }, [contactId]);

  useEffect(() => {
    // La carga escribe el estado recién cuando responde el servidor (nunca de inmediato).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar();
  }, [cargar]);

  if (!contactId) {
    return <p className="rounded-xl bg-muted p-3 text-[13px] text-muted-foreground">Sin contacto</p>;
  }
  if (error) {
    return (
      <div className="space-y-2 rounded-xl bg-muted p-3 text-[13px] text-muted-foreground">
        <p>{error}</p>
        <Button type="button" variant="outline" className="h-11 px-4" onClick={() => void cargar()}>
          Reintentar
        </Button>
      </div>
    );
  }
  if (!lista) {
    return (
      <p className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Cargando…
      </p>
    );
  }
  if (!lista.length) {
    return <p className="rounded-xl bg-muted p-3 text-[13px] text-muted-foreground">Sin seguimientos</p>;
  }
  const pendientes = lista.filter((seguimiento) => seguimiento.estado === "PENDIENTE").length;
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-[12px] text-muted-foreground">
        {pendientes === 1 ? "1 programado" : `${pendientes} programados`} · {lista.length} en total
      </p>
      <ul className="min-w-0 space-y-2">
        {lista.map((seguimiento) => (
          <Tarjeta
            key={seguimiento.id}
            seguimiento={seguimiento}
            alCancelar={(id) =>
              setLista((actual) =>
                (actual ?? []).map((item) => (item.id === id ? { ...item, estado: "CANCELADO", motivo: "Cancelado desde el chat" } : item)),
              )
            }
            alEditar={() => void cargar()}
          />
        ))}
      </ul>
    </div>
  );
}
