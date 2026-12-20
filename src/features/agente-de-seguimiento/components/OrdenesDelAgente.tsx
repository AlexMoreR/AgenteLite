import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";

import { NOMBRE_DEL_ESTADO } from "../dominio/ordenes";
import type { OrdenConResultado } from "../servicios/ordenes";

const hora = (fecha: Date) => fecha.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" });

/** Las órdenes que el dueño le dio al agente (por MCP) y su resultado. Solo lee. Regla de diseño: cero texto explicativo. */
export function OrdenesDelAgente({ ordenes }: { ordenes: OrdenConResultado[] }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Órdenes</CardTitle>
      </CardHeader>
      <CardContent>
        {ordenes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin órdenes</p>
        ) : (
          <ItemGroup className="gap-2">
            {ordenes.map((orden) => (
              <Item key={orden.numero} variant="outline" size="sm" className="flex-wrap">
                <ItemContent className="min-w-0">
                  <ItemTitle className="max-w-full flex-wrap">
                    <Badge variant="outline">Orden {orden.numero}</Badge>
                    <span className="text-sm font-normal text-muted-foreground">
                      {orden.quien} · {hora(orden.confirmadaEn)}
                    </span>
                  </ItemTitle>
                  <ItemDescription className="line-clamp-none whitespace-pre-wrap break-words text-foreground">{orden.orden}</ItemDescription>
                  <ItemDescription className="line-clamp-none break-words tabular-nums">
                    {orden.numeros.programados ? `${orden.numeros.programados} programados · ` : ""}
                    {orden.numeros.enviados} enviados · {orden.numeros.respondieron} respondieron · {orden.numeros.calientes} calientes
                    {orden.numeros.cancelados ? ` · ${orden.numeros.cancelados} cancelados` : ""}
                  </ItemDescription>
                  <details>
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Ver chats ({orden.mensajes.length})</summary>
                    <ul className="space-y-3 pt-1">
                      {orden.mensajes.map((mensaje) => (
                        <li key={mensaje.conversationId} className="min-w-0 space-y-1 border-t pt-2 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={`/cliente/chats?chatKey=agent:${mensaje.conversationId}`} className="break-words font-medium underline-offset-4 hover:underline">
                              {mensaje.cliente}
                            </Link>
                            <Badge variant="secondary">{NOMBRE_DEL_ESTADO[mensaje.estado]}</Badge>
                            {mensaje.respondio ? <Badge variant="secondary">Respondió</Badge> : null}
                            {mensaje.caliente ? <Badge>Caliente</Badge> : null}
                            {mensaje.hora ? <span className="text-xs text-muted-foreground">{hora(mensaje.hora)}</span> : null}
                          </div>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">{mensaje.texto}</p>
                          {mensaje.motivo ? <p className="break-words text-xs text-muted-foreground">{mensaje.motivo}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  );
}
