"use client";

import { useState, useTransition } from "react";

import {
  borrarRecordatorioAction,
  cambiarHoraRecordatorioAction,
  crearRecordatorioAction,
  marcarRecordatorioHechoAction,
  type ResultadoDeRecordatorio,
} from "@/app/actions/recordatorios-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { BloqueDeRecordatoriosDeMiDia, RecordatorioDeMiDia } from "../servicios/recordatorios";

/** El bloque "Recordatorios" de Mi día: lista, formulario para crear y los botones que cada persona puede usar. */

const ETIQUETA_DEL_AVISO: Record<string, { texto: string; variante: "secondary" | "outline" | "destructive" }> = {
  PENDIENTE: { texto: "Pendiente", variante: "secondary" },
  ENVIANDO: { texto: "Pendiente", variante: "secondary" },
  ENVIADO: { texto: "Avisado", variante: "outline" },
  SIN_NUMERO: { texto: "Sin número", variante: "secondary" },
  FALLO: { texto: "No se pudo avisar", variante: "destructive" },
  NO_SE_AVISO: { texto: "No se avisó", variante: "secondary" },
};

const BOTON = "h-11 md:h-8"; // 44 px en el celular
const CAMPO = "h-11 md:h-8";
const SELECTOR = "[&_select]:h-11 md:[&_select]:h-8"; // el alto va en el <select> de dentro

function etiquetaDe(recordatorio: RecordatorioDeMiDia) {
  return recordatorio.hecho ? { texto: "Hecho", variante: "outline" as const } : (ETIQUETA_DEL_AVISO[recordatorio.aviso] ?? ETIQUETA_DEL_AVISO.PENDIENTE);
}

/** "2026-12-10 15:30" → "2026-12-10T15:30", lo que pide el campo de fecha y hora. */
const paraElCampo = (fechaHora: string) => fechaHora.replace(" ", "T");

export function RecordatoriosDeMiDia({ bloque }: { bloque: BloqueDeRecordatoriosDeMiDia }) {
  const [pendiente, empezar] = useTransition();
  const [mensaje, setMensaje] = useState<{ tipo: "error" | "aviso" | "ok"; texto: string } | null>(null);
  const [filtro, setFiltro] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [nuevaHora, setNuevaHora] = useState("");
  const [para, setPara] = useState(bloque.miUserId);
  const [texto, setTexto] = useState("");
  const [fechaHora, setFechaHora] = useState("");

  const visibles = bloque.recordatorios.filter((r) => !filtro || r.paraUserId === filtro);

  function correr(accion: () => Promise<ResultadoDeRecordatorio>, alTerminar?: () => void, textoOk?: string) {
    setMensaje(null);
    empezar(async () => {
      const res = await accion();
      if (!res.ok) return setMensaje({ tipo: "error", texto: res.error ?? "No se pudo guardar. Intenta de nuevo." });
      alTerminar?.();
      if (res.advertencia) setMensaje({ tipo: "aviso", texto: res.advertencia });
      else if (textoOk) setMensaje({ tipo: "ok", texto: textoOk });
    });
  }

  function crear(evento: React.FormEvent) {
    evento.preventDefault();
    correr(
      () => crearRecordatorioAction({ para, texto, fechaHora }),
      () => {
        setTexto("");
        setFechaHora("");
      },
      "Recordatorio guardado.",
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recordatorios ({bloque.recordatorios.length})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={crear} className="grid gap-3 md:grid-cols-[12rem_1fr_13rem_auto] md:items-end">
          <div className="space-y-1">
            <Label htmlFor="recordatorio-para">Para quién</Label>
            <NativeSelect id="recordatorio-para" className={`w-full ${SELECTOR}`} value={para} onChange={(e) => setPara(e.target.value)}>
              {bloque.personas.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.userId === bloque.miUserId ? `${p.nombre} (yo)` : p.nombre}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="recordatorio-texto">Qué hay que recordar</Label>
            <Textarea id="recordatorio-texto" rows={2} maxLength={500} required value={texto} onChange={(e) => setTexto(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="recordatorio-hora">Fecha y hora (Bogotá)</Label>
            <Input id="recordatorio-hora" type="datetime-local" required className={CAMPO} value={fechaHora} onChange={(e) => setFechaHora(e.target.value)} />
          </div>
          <Button type="submit" className={BOTON} disabled={pendiente}>
            Guardar
          </Button>
        </form>

        {mensaje ? (
          <p
            role={mensaje.tipo === "error" ? "alert" : "status"}
            className={mensaje.tipo === "error" ? "text-sm text-destructive" : mensaje.tipo === "aviso" ? "text-sm text-amber-700 dark:text-amber-300" : "text-sm text-muted-foreground"}
          >
            {mensaje.texto}
          </p>
        ) : null}

        {bloque.esDueno ? (
          <div className="space-y-1">
            <Label htmlFor="recordatorio-filtro">Ver los de</Label>
            <NativeSelect id="recordatorio-filtro" className={`w-full md:w-64 ${SELECTOR}`} value={filtro} onChange={(e) => setFiltro(e.target.value)}>
              <option value="">Todas las personas</option>
              {bloque.personas.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.nombre}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}

        {visibles.length ? (
          <ul className="space-y-2">
            {visibles.map((r) => {
              const etiqueta = etiquetaDe(r);
              return (
                <li key={r.id} className="space-y-2 rounded-md border border-border bg-background/60 px-3 py-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 break-words text-sm font-medium text-foreground">{r.texto}</p>
                    <Badge variant={etiqueta.variante}>{etiqueta.texto}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {r.fechaHora} · Para: {r.paraUserId === bloque.miUserId ? "ti" : r.paraNombre} · Te lo dejó: {r.creadoPorNombre}
                  </p>
                  {editando === r.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input type="datetime-local" aria-label="Nueva fecha y hora (Bogotá)" className={`${CAMPO} w-full sm:w-56`} value={nuevaHora} onChange={(e) => setNuevaHora(e.target.value)} />
                      <Button
                        className={BOTON}
                        disabled={pendiente || !nuevaHora}
                        onClick={() => correr(() => cambiarHoraRecordatorioAction(r.id, nuevaHora), () => setEditando(null), "Hora cambiada.")}
                      >
                        Guardar hora
                      </Button>
                      <Button variant="outline" className={BOTON} onClick={() => setEditando(null)}>
                        Cancelar
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {r.puedeMarcarHecho && !r.hecho ? (
                        <Button variant="outline" className={BOTON} disabled={pendiente} onClick={() => correr(() => marcarRecordatorioHechoAction(r.id))}>
                          Hecho
                        </Button>
                      ) : null}
                      {r.puedeCambiarHora ? (
                        <Button
                          variant="outline"
                          className={BOTON}
                          disabled={pendiente}
                          onClick={() => {
                            setEditando(r.id);
                            setNuevaHora(paraElCampo(r.fechaHora));
                          }}
                        >
                          Cambiar hora
                        </Button>
                      ) : null}
                      {r.puedeBorrar ? (
                        <Button variant="destructive" className={BOTON} disabled={pendiente} onClick={() => correr(() => borrarRecordatorioAction(r.id))}>
                          Borrar
                        </Button>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No hay recordatorios para hoy ni próximos.</p>
        )}
      </CardContent>
    </Card>
  );
}
