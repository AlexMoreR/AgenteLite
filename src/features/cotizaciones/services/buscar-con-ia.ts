import { llamarIA } from "@/lib/ia-claude";
import type { CampoDeFicha, Sugerencias } from "./datos-de-cotizacion";

/*
  La pasada de IA de los datos de la cotización. Vive aparte de datos-de-cotizacion.ts porque ese archivo también lo importa la
  pantalla (cliente) y esto habla con la IA (solo servidor).
*/

const SISTEMA = `Eres un asistente que lee una conversacion de WhatsApp entre un negocio de mobiliario para salones de belleza y un cliente, y extrae SOLO los datos que el CLIENTE dio para hacerle una cotizacion.

Devuelves SOLO un JSON con estas claves:
- "fullName": el nombre y apellido del cliente, tal como lo dijo. Si solo dijo el nombre de pila, ponelo igual.
- "address": la direccion de entrega del cliente (calle, numero, barrio, conjunto, apartamento).
- "products": que productos pidio y cuantos, en una linea corta. Ej: "2 sillas de barberia negras, 1 lavacabezas".
- Y por cada uno, su frase: la frase TEXTUAL del cliente de donde lo sacaste, copiada tal cual, maximo 160 caracteres. Claves: "fraseFullName", "fraseAddress", "fraseProducts".

Reglas que no se rompen:
- Solo lo que dijo el CLIENTE. Las lineas que empiezan con NOSOTROS son nuestras: la direccion de nuestra bodega, nuestro nombre y los productos que le OFRECIMOS no cuentan.
- No adivines ni completes. Si el dato no esta, pon "" en el campo Y en su frase.
- La frase tiene que aparecer LITERAL en la conversacion. Si no la puedes copiar textual, el dato no esta: pon "".
- No inventes direcciones a partir de una ciudad, ni apellidos a partir de un nombre.`;

type RespuestaIA = {
  fullName?: unknown;
  address?: unknown;
  department?: unknown;
  products?: unknown;
  fraseFullName?: unknown;
  fraseAddress?: unknown;
  fraseDepartment?: unknown;
  fraseProducts?: unknown;
};

/** Los campos de texto libre: los unicos que justifican pagar una llamada a la IA. */
const CAMPOS_DE_IA: CampoDeFicha[] = ["fullName", "address", "department", "products"];

export async function buscarConIA(input: {
  workspaceId?: string | null;
  transcripcion: string;
  faltantes: CampoDeFicha[];
  model?: string;
}): Promise<Sugerencias> {
  const aBuscar = CAMPOS_DE_IA.filter((campo) => input.faltantes.includes(campo));
  if (!input.transcripcion.trim() || aBuscar.length === 0) {
    return {};
  }

  const respuesta = await llamarIA({
    workspaceId: input.workspaceId,
    origen: "datos-de-cotizacion",
    sistema: SISTEMA,
    usuario: input.transcripcion,
    temperatura: 0,
    maxTokens: 400,
    json: true,
    modeloOpenAI: input.model?.trim() || "gpt-4.1-mini",
  });
  const crudo = respuesta?.texto.trim();
  if (!crudo) {
    return {};
  }

  const datos = JSON.parse(crudo) as RespuestaIA;
  const texto = (valor: unknown, max: number) =>
    typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, max) : "";

  const leidos: Array<{ campo: CampoDeFicha; valor: string; frase: string }> = [
    {
      campo: "fullName",
      valor: texto(datos.fullName, 120),
      frase: texto(datos.fraseFullName, 160),
    },
    { campo: "address", valor: texto(datos.address, 200), frase: texto(datos.fraseAddress, 160) },
    {
      campo: "department",
      valor: texto(datos.department, 120),
      frase: texto(datos.fraseDepartment, 160),
    },
    {
      campo: "products",
      valor: texto(datos.products, 300),
      frase: texto(datos.fraseProducts, 160),
    },
  ];

  const sugerencias: Sugerencias = {};
  for (const item of leidos) {
    if (!aBuscar.includes(item.campo) || !item.valor) {
      continue;
    }
    /*
      Sin frase que respalde el dato, se descarta.

      Es la unica defensa barata contra la IA inventando: se le pide copiar la frase textual, y si
      no la copio es porque el dato no salio del chat. Ademas la frase es lo que hace verificable
      la sugerencia para quien la acepta de un toque.
    */
    if (!item.frase) {
      continue;
    }
    sugerencias[item.campo] = { valor: item.valor, frase: item.frase, fecha: null, como: "ia" };
  }
  return sugerencias;
}
