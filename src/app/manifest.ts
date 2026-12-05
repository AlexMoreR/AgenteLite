import type { MetadataRoute } from "next";
import { getSystemBrandName } from "@/lib/system-settings";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brandName = await getSystemBrandName();

  return {
    name: brandName,
    short_name: brandName,
    description: "Panel de trabajo para chats, CRM, contactos y gestion comercial.",
    // Mismo destino que al entrar por el navegador: /cliente decide (Chats, Mi día o bienvenida).
    // Ojo: Android CONGELA este valor al instalar, asi que las apps ya instaladas van a seguir
    // abriendo donde abrian; por eso el middleware tambien redirige "/" (ver ahi la nota).
    start_url: "/cliente",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    // Blanco como el encabezado (Alex, 05-dic-2026): ver generateViewport en app/layout.
    theme_color: "#ffffff",
    lang: "es-CO",
    categories: ["business", "productivity"],
    icons: [
      {
        src: "/icon?size=192",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon?size=512",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon?size=512",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
