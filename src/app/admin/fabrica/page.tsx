import { PanelFabrica } from "./panel-fabrica";

export const dynamic = "force-dynamic";

// La puerta (solo ADMIN, rol leído de la base) es el layout de /admin.
export default function FabricaPage() {
  return (
    <section className="app-page space-y-4 px-4 py-4 md:px-6">
      <h1 className="sr-only">Fábrica</h1>
      <PanelFabrica />
    </section>
  );
}
