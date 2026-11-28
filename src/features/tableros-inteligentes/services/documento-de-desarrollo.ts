/*
  Desarrollos (28-nov-2026, pedido de Alex): el DOCUMENTO de un desarrollo, armado con lo que ya guarda su tarjeta.
  Un solo texto con tres partes: qué se pidió (el detalle), el plan (lo escribe la IA antes de construir) y el
  resultado (qué hizo, las pruebas y el commit; o por qué falló). No guarda nada: solo lee la tarjeta.

  Puro (sin base ni Next) para que lo use la pantalla. Prueba: npm run test:documento-de-desarrollo.
*/

import type { ResultadoVista } from "./tableros";

export type SeccionDelDesarrollo = { titulo: string; texto: string; vacia: boolean };
export type LinkDelDesarrollo = { texto: string; url: string };

const limpio = (texto: string | null | undefined) => (typeof texto === "string" ? texto.trim() : "");

export function seccionesDelDesarrollo(tarjeta: {
  detalle: string | null | undefined;
  plan: string | null | undefined;
  resultado: ResultadoVista | null | undefined;
}): SeccionDelDesarrollo[] {
  const pedido = limpio(tarjeta.detalle);
  const plan = limpio(tarjeta.plan);
  const resultado = tarjeta.resultado ?? null;

  const partes: string[] = [];
  if (limpio(resultado?.resumen)) partes.push(limpio(resultado?.resumen));
  if (limpio(resultado?.pruebas)) partes.push(`Pruebas: ${limpio(resultado?.pruebas)}`);
  const commit = limpio(resultado?.subida?.commit) || limpio(resultado?.commit);
  if (commit) partes.push(`Commit: ${commit}`);
  if (resultado?.subida?.resumenVigilancia) partes.push(limpio(resultado.subida.resumenVigilancia));
  const error = resultado?.error;
  if (error && (limpio(error.motivo) || limpio(error.causa))) {
    partes.push(`Falló${limpio(error.en) ? ` en ${limpio(error.en)}` : ""}: ${limpio(error.causa) || limpio(error.motivo)}`);
  }

  return [
    { titulo: "Qué se pidió", texto: pedido || "No se escribió el detalle del pedido.", vacia: !pedido },
    { titulo: "Plan", texto: plan || "Todavía no hay plan: la IA lo escribe antes de construir.", vacia: !plan },
    {
      titulo: "Resultado",
      texto: partes.length ? partes.join("\n\n") : "Todavía no hay resultado: sale cuando termina de construir.",
      vacia: !partes.length,
    },
  ];
}

/** Los links que valen la pena del resultado: el commit subido, la rama y la sesión donde se construyó. */
export function linksDelDesarrollo(resultado: ResultadoVista | null | undefined): LinkDelDesarrollo[] {
  const links: LinkDelDesarrollo[] = [];
  const agregar = (texto: string, url: string | null | undefined) => {
    if (typeof url === "string" && /^https?:\/\//.test(url.trim())) links.push({ texto, url: url.trim() });
  };
  agregar("Ver el cambio subido", resultado?.subida?.linkCommit);
  agregar("Ver la rama", resultado?.linkRama);
  agregar("Ver las pruebas", resultado?.linkWorkflow);
  agregar("Ver la sesión", resultado?.linkSesion);
  return links;
}
