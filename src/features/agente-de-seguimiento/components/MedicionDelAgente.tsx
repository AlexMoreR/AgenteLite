import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { ETIQUETA_DEL_RESULTADO, RANGOS, RESULTADOS, type ClaveDeRango, type Resultado } from "../dominio/medicion";
import type { DatosDeLaMedicion } from "../servicios/medicion";
import { GraficaDeSeguimientos } from "./GraficaDeSeguimientos";

const RUTA = "/cliente/agente-de-seguimiento";

const etapaLegible = (etapa: string | null) => (etapa ? etapa.charAt(0) + etapa.slice(1).toLowerCase().replace(/_/g, " ") : "—");

const enlaceDelChat = (conversationId: string) => `/cliente/chats?source=agent&chatKey=${encodeURIComponent(`agent:${conversationId}`)}&assigned=all`;

const etiquetaDe = (activo: boolean) => cn(buttonVariants({ variant: activo ? "secondary" : "ghost", size: "lg" }), "h-11 px-4");

function Dato({ titulo, valor }: { titulo: string; valor: number }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-muted-foreground">{titulo}</div>
      <div className="text-3xl font-semibold tabular-nums">{valor.toLocaleString("es-CO")}</div>
    </div>
  );
}

/**
 * Lo de arriba de la pantalla del agente de seguimientos (#28): rango, gráfica con los dos datos grandes y la lista de
 * resultados por clienta. Regla de diseño: cero texto explicativo.
 */
export function MedicionDelAgente({ datos, rango, pestana }: { datos: DatosDeLaMedicion; rango: ClaveDeRango; pestana: Resultado }) {
  const filas = datos.resultados.filter((fila) => fila.resultado === pestana);
  const hayDatos = datos.serie.paraSeguimiento > 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1">
        {RANGOS.map((r) => (
          <Link key={r.clave} href={`${RUTA}?rango=${r.clave}&pestana=${pestana}`} className={etiquetaDe(r.clave === rango)}>
            {r.etiqueta}
          </Link>
        ))}
      </div>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Seguimientos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Dato titulo="Para seguimiento" valor={datos.serie.paraSeguimiento} />
            <Dato titulo="Recuperados" valor={datos.serie.recuperados} />
          </div>
          {hayDatos ? <GraficaDeSeguimientos puntos={datos.serie.puntos} /> : <p className="text-sm text-muted-foreground">Aún no hay datos</p>}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Resultados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {RESULTADOS.map((resultado) => (
              <Link key={resultado} href={`${RUTA}?rango=${rango}&pestana=${resultado}`} className={etiquetaDe(resultado === pestana)}>
                {ETIQUETA_DEL_RESULTADO[resultado]} ({datos.conteo[resultado]})
              </Link>
            ))}
          </div>

          {datos.tasas.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Etapa</TableHead>
                  <TableHead className="text-right">Clientas</TableHead>
                  <TableHead className="text-right">Recuperación</TableHead>
                  <TableHead className="text-right">Venta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {datos.tasas.map((tasa) => (
                  <TableRow key={tasa.etapa}>
                    <TableCell className="font-medium">{etapaLegible(tasa.etapa)}</TableCell>
                    <TableCell className="text-right tabular-nums">{tasa.clientas}</TableCell>
                    <TableCell className="text-right tabular-nums">{tasa.tasaRecuperacion}%</TableCell>
                    <TableCell className="text-right tabular-nums">{tasa.tasaVenta}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}

          {filas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin clientas</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Clienta</TableHead>
                  <TableHead>Producto</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead className="text-right">Seguimientos</TableHead>
                  <TableHead>Mensaje</TableHead>
                  <TableHead>Chat</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((fila) => (
                  <TableRow key={fila.conversationId}>
                    <TableCell className="max-w-40 truncate font-medium">{fila.cliente}</TableCell>
                    <TableCell className="max-w-40 truncate">{fila.producto ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{etapaLegible(fila.etapa)}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fila.seguimientos}</TableCell>
                    <TableCell className="max-w-md whitespace-pre-wrap break-words text-muted-foreground">{fila.mensaje ?? "—"}</TableCell>
                    <TableCell>
                      <Link href={enlaceDelChat(fila.conversationId)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-11 px-3")}>
                        Abrir chat
                      </Link>
                    </TableCell>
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
