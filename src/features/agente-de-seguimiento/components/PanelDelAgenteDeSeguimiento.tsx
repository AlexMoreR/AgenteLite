import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { cn } from "@/lib/utils";

import type { DatosDelPanel } from "../servicios/panel";
import { TarjetaDelAgenteDeSeguimiento } from "./TarjetaDelAgenteDeSeguimiento";

const hora = (fecha: Date) => fecha.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" });

function Numero({ titulo, valor }: { titulo: string; valor: number }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-xs font-medium text-muted-foreground">{titulo}</CardTitle>
      </CardHeader>
      <CardContent className="text-2xl font-semibold">{valor.toLocaleString("es-CO")}</CardContent>
    </Card>
  );
}

/**
 * La pantalla del agente de seguimientos: interruptor, a quién le escribiría ahora (con el texto), lo enviado hoy con la
 * respuesta de la clienta y los números. Solo lee; lo único que cambia algo es el interruptor.
 * Regla de diseño: cero texto explicativo, solo título, botones, interruptor, etiquetas cortas y datos.
 * Las listas son de una columna (celular primero): cada clienta es un Item, sin tablas que se corten de lado.
 */
export function PanelDelAgenteDeSeguimiento({ datos, vistaPrevia }: { datos: DatosDelPanel; vistaPrevia: boolean }) {
  return (
    <div className="space-y-4">
      <TarjetaDelAgenteDeSeguimiento
        activo={datos.activo}
        instrucciones={datos.instrucciones}
        tiempos={datos.tiempos}
        horario={datos.horario}
        flujos={datos.flujos}
        flujosDisponibles={datos.flujosDisponibles}
        pruebaAB={datos.pruebaAB}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Numero titulo="Enviados (7 días)" valor={datos.ultimos7Dias.enviados} />
        <Numero titulo="Respondieron" valor={datos.ultimos7Dias.respondieron} />
        <Numero titulo="Calientes" valor={datos.ultimos7Dias.calientes} />
        <Numero titulo="Ventas después del seguimiento" valor={datos.ultimos7Dias.ventas} />
      </div>

      <Card size="sm">
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex flex-wrap items-center gap-2">
            Próximos a escribir ({datos.totalProximos})
            {datos.saltados > 0 ? <Badge variant="outline">Atrasados sin enviar: {datos.saltados}</Badge> : null}
          </CardTitle>
          {!vistaPrevia && datos.proximos.length > 0 ? (
            <Link href="/cliente/agente-de-seguimiento?vista=texto" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-11 px-3")}>
              Ver el texto que mandaría
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          {datos.proximos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin pendientes</p>
          ) : (
            <ItemGroup className="gap-2">
              {datos.proximos.map((proximo) => (
                <Item key={proximo.conversationId} variant="outline" size="sm">
                  <ItemContent className="min-w-0">
                    <ItemTitle className="max-w-full flex-wrap">
                      <span className="break-words font-medium">{proximo.cliente}</span>
                      <Badge variant="outline">Etapa {proximo.etapa ?? "—"}</Badge>
                      <Badge variant="secondary">{proximo.toque}</Badge>
                      {proximo.flujo ? <Badge variant="secondary">Flujo: {proximo.flujo}</Badge> : null}
                    </ItemTitle>
                    <ItemDescription className="line-clamp-none break-words">
                      {proximo.asesora ?? "Sin asesora"} · {hora(proximo.silencioDesde)}
                    </ItemDescription>
                    {proximo.programadoPara ? (
                      <ItemDescription className="line-clamp-none break-words font-medium text-foreground">
                        Sale {hora(proximo.programadoPara)}
                      </ItemDescription>
                    ) : null}
                    <ItemDescription className="line-clamp-none whitespace-pre-wrap break-words">
                      {proximo.texto
                        ? `${proximo.conFoto ? "Foto del producto con su precio: " : ""}${proximo.texto}`
                        : proximo.flujo
                          ? "—"
                          : (proximo.sinTexto ?? "—")}
                    </ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>
            Enviados hoy ({datos.hoy.enviados}, respondieron {datos.hoy.respondieron})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {datos.enviadosHoy.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin envíos hoy</p>
          ) : (
            <ItemGroup className="gap-2">
              {datos.enviadosHoy.map((envio) => (
                <Item key={envio.id} variant="outline" size="sm">
                  <ItemContent className="min-w-0">
                    <ItemTitle className="max-w-full flex-wrap">
                      <span className="break-words font-medium">{envio.cliente}</span>
                      {envio.etapa ? <Badge variant="outline">Etapa {envio.etapa}</Badge> : null}
                      <Badge variant="secondary">{envio.toque}</Badge>
                      {envio.flujo ? <Badge variant="secondary">Flujo: {envio.flujo}</Badge> : null}
                    </ItemTitle>
                    <ItemDescription className="line-clamp-none break-words">{hora(envio.enviadoEn)}</ItemDescription>
                    <ItemDescription className="line-clamp-none whitespace-pre-wrap break-words">{envio.texto ?? "—"}</ItemDescription>
                    <ItemDescription className={cn("line-clamp-none whitespace-pre-wrap break-words", envio.respuesta ? "text-foreground" : null)}>
                      {envio.respuesta ?? "Sin respuesta"}
                    </ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>

      {datos.noSalieronHoy.length > 0 ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>No salieron hoy ({datos.noSalieronHoy.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ItemGroup className="gap-2">
              {datos.noSalieronHoy.map((fila) => (
                <Item key={fila.id} variant="outline" size="sm">
                  <ItemContent className="min-w-0">
                    <ItemTitle className="max-w-full flex-wrap">
                      <span className="break-words font-medium">{fila.cliente}</span>
                      <Badge variant="secondary">{fila.toque}</Badge>
                    </ItemTitle>
                    <ItemDescription className="line-clamp-none break-words">{hora(fila.cuando)}</ItemDescription>
                    {fila.texto ? <ItemDescription className="line-clamp-none whitespace-pre-wrap break-words">{fila.texto}</ItemDescription> : null}
                    <ItemDescription className="line-clamp-none break-words text-foreground">{fila.motivo}</ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
