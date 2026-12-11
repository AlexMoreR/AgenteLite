import { MAX_BYTES_CUERPO, recibirFoto } from "@/lib/factory-status-receptor";
import { guardarFotoFabrica } from "@/lib/factory-status-db";

export const dynamic = "force-dynamic";

/*
  Receptor público (sin sesión) de la foto del estado de la fábrica. Se protege con firma HMAC, no con login.
  Las reglas están en src/lib/factory-status.ts. Ni el cuerpo ni las cabeceras van a los logs, y los fallos
  responden solo un status, sin motivo.
*/
export async function POST(req: Request) {
  const secreto = process.env.FACTORY_STATUS_SECRET || undefined;
  if (!secreto) return new Response(null, { status: 404 });

  // Si el tamaño ya viene declarado y pasa el máximo, no se lee el cuerpo.
  const declarado = Number(req.headers.get("content-length") ?? "0");
  if (declarado > MAX_BYTES_CUERPO) return new Response(null, { status: 413 });

  try {
    const cuerpo = await req.text();
    const status = await recibirFoto(
      {
        secreto,
        cuerpo,
        timestamp: req.headers.get("x-factory-timestamp"),
        firma: req.headers.get("x-factory-signature"),
        ahora: Math.floor(Date.now() / 1000),
      },
      guardarFotoFabrica,
    );
    return new Response(null, { status });
  } catch {
    console.error("[factory-estado] no se pudo guardar la foto");
    return new Response(null, { status: 500 });
  }
}
