import { PanelFabrica } from "./panel-fabrica";

export const dynamic = "force-dynamic";

// La puerta (solo ADMIN, rol leído de la base) es el layout de /admin.
export default function FabricaPage() {
  return (
    <section className="app-page space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-foreground md:text-xl">Fábrica</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Estado en vivo de la fábrica de software de Hermes. Solo lectura.
        </p>
      </div>
      <PanelFabrica />
    </section>
  );
}
