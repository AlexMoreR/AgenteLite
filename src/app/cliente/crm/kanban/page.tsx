import type { Metadata } from "next";
import { CrmKanbanBoard } from "@/features/crm/components/CrmKanbanBoard";
import { SelectorDeAsesora } from "@/features/crm/components/SelectorDeAsesora";
import { getAuthorizedCrmKanbanData } from "../_lib";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ClienteCrmKanbanPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const pedido = typeof params.userId === "string" ? params.userId.trim() : "";
  const tablero = typeof params.tablero === "string" ? params.tablero.trim() : "";
  const data = await getAuthorizedCrmKanbanData(pedido, tablero);

  return (
    <section className="space-y-3 p-6">
      {/* Sin barra de totales arriba (la pidio quitar Alex; el Registro la conserva). Los filtros van
          en la misma fila que en el Registro. */}
      <CrmKanbanBoard
        columns={data.columns}
        referenceNow={data.generatedAt}
        soloLectura={data.soloLectura}
        esAdmin={data.esAdmin}
        kanbanConfig={data.kanbanConfig}
        tableroId={data.tableroId}
        filtroExtra={
          data.asesoras.length > 0 ? (
            <SelectorDeAsesora asesoras={data.asesoras} elegida={data.asesoraElegida} />
          ) : null
        }
      />
    </section>
  );
}
