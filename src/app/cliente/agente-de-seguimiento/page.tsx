import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PanelDelAgenteDeSeguimiento } from "@/features/agente-de-seguimiento/components/PanelDelAgenteDeSeguimiento";
import { agenteDeSeguimientoActivo } from "@/features/agente-de-seguimiento/servicios/candidatos";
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
  const vistaPrevia = (await searchParams).vista === "texto";

  const [activo, panel, ajustes] = await Promise.all([
    agenteDeSeguimientoActivo(access.workspaceId),
    leerPanel(access.workspaceId, { vistaPrevia }),
    leerAjustesDelPanel(access.workspaceId),
  ]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-5">
      <PanelDelAgenteDeSeguimiento datos={{ ...panel, ...ajustes, activo }} vistaPrevia={vistaPrevia} />
    </div>
  );
}
