import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

import type { DatosDelPanel } from "../servicios/panel";
import { InstruccionesDelAgenteDeSeguimiento } from "./InstruccionesDelAgenteDeSeguimiento";
import { InterruptorDelAgenteDeSeguimiento } from "./InterruptorDelAgenteDeSeguimiento";
import { TiemposDelAgenteDeSeguimiento } from "./TiemposDelAgenteDeSeguimiento";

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
 */
export function PanelDelAgenteDeSeguimiento({ datos, vistaPrevia }: { datos: DatosDelPanel; vistaPrevia: boolean }) {
  return (
    <div className="space-y-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle>Agente de seguimientos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <InterruptorDelAgenteDeSeguimiento activo={datos.activo} />
          <InstruccionesDelAgenteDeSeguimiento instrucciones={datos.instrucciones} />
        </CardContent>
      </Card>

      <TiemposDelAgenteDeSeguimiento tiempos={datos.tiempos} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Numero titulo="Enviados (7 días)" valor={datos.ultimos7Dias.enviados} />
        <Numero titulo="Respondieron" valor={datos.ultimos7Dias.respondieron} />
        <Numero titulo="Calientes" valor={datos.ultimos7Dias.calientes} />
        <Numero titulo="Ventas después del seguimiento" valor={datos.ultimos7Dias.ventas} />
      </div>

      <Card size="sm">
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle>Próximos a escribir ({datos.totalProximos})</CardTitle>
          {!vistaPrevia && datos.proximos.length > 0 ? (
            <Link href="/cliente/agente-de-seguimiento?vista=texto" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              Ver el texto que mandaría
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          {datos.proximos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin pendientes</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Clienta</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead>Toque</TableHead>
                  <TableHead>Asesora</TableHead>
                  <TableHead>Sin contestar desde</TableHead>
                  <TableHead>Lo que mandaría</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {datos.proximos.map((proximo) => (
                  <TableRow key={proximo.conversationId}>
                    <TableCell className="font-medium">{proximo.cliente}</TableCell>
                    <TableCell>{proximo.etapa ? <Badge variant="outline">{proximo.etapa}</Badge> : "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{proximo.toque}</Badge>
                    </TableCell>
                    <TableCell>{proximo.asesora ?? "Sin asesora"}</TableCell>
                    <TableCell>{hora(proximo.silencioDesde)}</TableCell>
                    <TableCell className="max-w-md whitespace-pre-wrap text-muted-foreground">
                      {proximo.texto
                        ? `${proximo.conFoto ? "Foto del producto con su precio: " : ""}${proximo.texto}`
                        : (proximo.sinTexto ?? "—")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Clienta</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead>Toque</TableHead>
                  <TableHead>Lo que se le mandó</TableHead>
                  <TableHead>Su respuesta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {datos.enviadosHoy.map((envio) => (
                  <TableRow key={envio.id}>
                    <TableCell className="font-medium">
                      {envio.cliente}
                      <div className="text-xs font-normal text-muted-foreground">{hora(envio.enviadoEn)}</div>
                    </TableCell>
                    <TableCell>{envio.etapa ? <Badge variant="outline">{envio.etapa}</Badge> : "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{envio.toque}</Badge>
                    </TableCell>
                    <TableCell className="max-w-md whitespace-pre-wrap text-muted-foreground">{envio.texto ?? "—"}</TableCell>
                    <TableCell className="max-w-xs whitespace-pre-wrap">{envio.respuesta ?? <span className="text-muted-foreground">Sin respuesta</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
