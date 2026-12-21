"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Palette, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveProductColorsAction } from "@/app/actions/product-color-actions";
import type { ProductoV2Color } from "../types";

type Fila = ProductoV2Color & { clave: string };

let contador = 0;
const conClave = (color: ProductoV2Color): Fila => ({ ...color, clave: `c${(contador += 1)}` });

async function subirFoto(archivo: File): Promise<{ url?: string; error?: string }> {
  const formData = new FormData();
  formData.append("file", archivo);
  try {
    const respuesta = await fetch("/api/cliente/carta-de-colores/foto", { method: "POST", body: formData });
    const datos = (await respuesta.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
    if (!respuesta.ok || !datos?.ok || !datos.url) {
      return { error: datos?.error ?? "No se pudo subir la foto" };
    }
    return { url: datos.url };
  } catch {
    return { error: "No se pudo subir la foto" };
  }
}

/**
 * Atributo Color del producto: lista de colores con nombre y foto. Arriba, la vista: al tocar un color
 * se ve el producto en ese color. Abajo, editar: agregar, quitar, cambiar nombre y foto.
 */
export function ProductColorsEditor({ productId, colors }: { productId: string; colors: ProductoV2Color[] }) {
  const router = useRouter();
  const [filas, setFilas] = useState<Fila[]>(() => colors.map(conClave));
  const [elegida, setElegida] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const inputFoto = useRef<HTMLInputElement>(null);
  const [subiendoA, setSubiendoA] = useState<string | null>(null);

  const actual = filas.find((fila) => fila.clave === elegida) ?? filas[0] ?? null;

  const cambiar = (clave: string, parte: Partial<ProductoV2Color>) =>
    setFilas((previas) => previas.map((fila) => (fila.clave === clave ? { ...fila, ...parte } : fila)));

  const elegirFoto = async (archivo: File | undefined) => {
    const clave = subiendoA;
    if (!archivo || !clave) return;
    setOcupado(true);
    const resultado = await subirFoto(archivo);
    setOcupado(false);
    if (resultado.error || !resultado.url) {
      toast.error(resultado.error ?? "No se pudo subir la foto");
      return;
    }
    cambiar(clave, { foto: resultado.url });
  };

  const guardar = async () => {
    if (filas.some((fila) => !fila.nombre.trim())) {
      toast.error("Cada color necesita nombre");
      return;
    }
    setOcupado(true);
    try {
      const resultado = await saveProductColorsAction({
        productId,
        colores: filas.map((fila) => ({ nombre: fila.nombre, foto: fila.foto })),
      });
      if (resultado?.error) {
        toast.error(resultado.error);
        return;
      }
      toast.success("Colores guardados");
      router.refresh();
    } catch {
      toast.error("No se pudo guardar. Recarga la página e intenta de nuevo.");
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Card>
      <CardContent className="space-y-3">
        <Label>
          <Palette className="size-4 text-muted-foreground" />
          Color
        </Label>

        {actual ? (
          <div className="space-y-3">
            <div className="mx-auto flex aspect-square w-full max-w-sm items-center justify-center overflow-hidden rounded-lg bg-muted">
              {actual.foto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={actual.foto} alt={actual.nombre} className="size-full object-cover" />
              ) : (
                <span className="text-sm text-muted-foreground">Sin foto</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {filas.map((fila) => (
                <Button
                  key={fila.clave}
                  type="button"
                  variant="outline"
                  className={`h-11 min-w-0 max-w-full ${actual.clave === fila.clave ? "border-primary bg-primary/5" : ""}`}
                  aria-pressed={actual.clave === fila.clave}
                  onClick={() => setElegida(fila.clave)}
                >
                  <span className="truncate">{fila.nombre || "Sin nombre"}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Aún no hay colores</p>
        )}

        <div className="space-y-2">
          {filas.map((fila) => (
            <div key={fila.clave} className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11 shrink-0 overflow-hidden p-0"
                aria-label={`Foto de ${fila.nombre || "color"}`}
                disabled={ocupado}
                onClick={() => {
                  setSubiendoA(fila.clave);
                  inputFoto.current?.click();
                }}
              >
                {fila.foto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={fila.foto} alt="" className="size-full object-cover" />
                ) : (
                  <ImagePlus className="size-4" />
                )}
              </Button>
              <div className="min-w-0 flex-1">
                <Input
                  className="h-11"
                  value={fila.nombre}
                  maxLength={60}
                  placeholder="Nombre del color"
                  aria-label="Nombre del color"
                  onChange={(evento) => cambiar(fila.clave, { nombre: evento.target.value })}
                />
              </div>
              {!fila.foto ? (
                <Badge variant="secondary" className="shrink-0">
                  Sin foto
                </Badge>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                aria-label={`Quitar ${fila.nombre || "color"}`}
                onClick={() => setFilas((previas) => previas.filter((otra) => otra.clave !== fila.clave))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </div>

        <input
          ref={inputFoto}
          type="file"
          accept="image/jpeg,image/png"
          className="hidden"
          onChange={(evento) => {
            void elegirFoto(evento.target.files?.[0]);
            evento.target.value = "";
          }}
        />

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => setFilas((previas) => [...previas, conClave({ nombre: "", foto: null })])}
          >
            <Plus className="size-4" />
            Agregar color
          </Button>
          <Button type="button" className="h-11" disabled={ocupado} onClick={guardar}>
            Guardar colores
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
