import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";

import type { NumerosDeVersion } from "../dominio/versiones";
import type { VersionesDelAgente as Datos } from "../servicios/versiones";

const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium" }) : null);

function ListaDeVersiones({ titulo, versiones }: { titulo: string; versiones: NumerosDeVersion[] }) {
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-muted-foreground">{titulo}</div>
      <ItemGroup className="gap-2">
        {versiones.map((v) => (
          <Item key={v.version} variant="outline" size="sm" className="flex-wrap">
            <ItemContent className="min-w-0">
              <ItemTitle className="max-w-full flex-wrap">
                <span className="font-medium">v{v.version}</span>
                {v.esLaActual ? <Badge variant="secondary">Actual</Badge> : null}
                {v.desde ? <span className="text-sm font-normal text-muted-foreground">{fecha(v.desde)}</span> : null}
              </ItemTitle>
              <ItemDescription className="line-clamp-none break-words">{v.resumen}</ItemDescription>
              <ItemDescription className="line-clamp-none break-words tabular-nums">
                {v.enviados} enviados · {v.porcentajeQueRespondio}% respondió ({v.respondieron}) · {v.calientes} calientes · {v.ventas} ventas
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
    </div>
  );
}

/** Los números de cada versión de las instrucciones y de los tiempos (#44). Regla de diseño: cero texto explicativo. */
export function VersionesDelAgente({ datos }: { datos: Datos }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Versiones</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ListaDeVersiones titulo="Instrucciones" versiones={datos.instrucciones} />
        <ListaDeVersiones titulo="Tiempos" versiones={datos.tiempos} />
      </CardContent>
    </Card>
  );
}
