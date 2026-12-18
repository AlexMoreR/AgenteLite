import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { MedicionDelAgente } from "@/features/agente-de-seguimiento/components/MedicionDelAgente";
import { OrdenesDelAgente } from "@/features/agente-de-seguimiento/components/OrdenesDelAgente";
import { PanelDelAgenteDeSeguimiento } from "@/features/agente-de-seguimiento/components/PanelDelAgenteDeSeguimiento";
import { VersionesDelAgente } from "@/features/agente-de-seguimiento/components/VersionesDelAgente";
import { leerVersiones } from "@/features/agente-de-seguimiento/servicios/versiones";
import { RESULTADOS, rangoDe } from "@/features/agente-de-seguimiento/dominio/medicion";
import { leerMedicion } from "@/features/agente-de-seguimiento/servicios/medicion";
import { agenteDeSeguimientoActivo } from "@/features/agente-de-seguimiento/servicios/candidatos";
import { leerOrdenes } from "@/features/agente-de-seguimiento/servicios/ordenes";
import { leerAjustesDelPanel, leerPanel } from "@/features/agente-de-seguimiento/servicios/panel";
import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { esJefeDelNegocio } from "@/lib/permisos-del-crm";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/*
  El agente de seguimientos (T-1277): un solo agente para todos los seguimientos. Sube APAGADO. La ven los mismos que
  ven los agentes de área (dueño y administradores). El texto que mandaría se calcula solo al pedirlo (?vista=texto),
  porque usa la IA.
*/
export default async function AgenteDeSeguimientoPage({ searchParams }: PageProps) {
  const access = await requireClientWorkspaceAccess("crm", { redirectTo: "/cliente" });
  if (!esJefeDelNegocio(access)) redirect("/cliente/crm/mi-dia");
  const consulta = await searchParams;
  const vistaPrevia = consulta.vista === "texto";
  const rango = rangoDe(consulta.rango);
  const pestana = RESULTADOS.find((r) => r === consulta.pestana) ?? "RECUPERADOS";

  const [activo, panel, ajustes, medicion, versiones, ordenes] = await Promise.all([
    agenteDeSeguimientoActivo(access.workspaceId),
    leerPanel(access.workspaceId, { vistaPrevia }),
    leerAjustesDelPanel(access.workspaceId),
    leerMedicion(access.workspaceId, rango.dias),
    leerVersiones(access.workspaceId),
    leerOrdenes(access.workspaceId, { cuantas: 20 }),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-5">
      <MedicionDelAgente datos={medicion} rango={rango.clave} pestana={pestana} />
      <PanelDelAgenteDeSeguimiento datos={{ ...panel, ...ajustes, activo }} vistaPrevia={vistaPrevia} />
      <OrdenesDelAgente ordenes={ordenes} />
      <VersionesDelAgente datos={versiones} />
    </div>
  );
}
