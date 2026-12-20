// Issue #50: con «datos antes de la asesora» la regla de la ciudad manda el formulario. Correr: npm run test:datos-de-cotizacion
import assert from "node:assert/strict";
import { test } from "node:test";

import { TEXTO_DEL_FORMULARIO } from "@/lib/datos-de-cotizacion";
import type { Accion, ReglaV3 } from "../domain/reglas";
import { accionesConFormulario } from "./ejecutar";

const ciudad: ReglaV3 = {
  id: "ciudad",
  nombre: "Dice la ciudad (ya vio fotos o precio)",
  cuando: { tipo: "intencion", descripcion: "dice su ciudad" },
  entonces: [],
  activa: true,
};
const otra: ReglaV3 = { ...ciudad, id: "precio", nombre: "Pregunta el precio" };
const acciones: Accion[] = [
  { tipo: "mensaje", texto: "Te atiende una asesora" },
  { tipo: "cambiar_etapa_crm", etapa: "COTIZANDO" },
  { tipo: "avisar_asesor", motivo: "dijo su ciudad" },
  { tipo: "pausar_ia" },
];
const si = async () => true;
const no = async () => false;

test("apagado, sin herramienta o con error: las acciones quedan iguales", async () => {
  assert.deepEqual(await accionesConFormulario(ciudad, acciones, no), acciones);
  assert.deepEqual(await accionesConFormulario(ciudad, acciones, undefined), acciones);
  assert.deepEqual(
    await accionesConFormulario(ciudad, acciones, async () => {
      throw new Error("base caída");
    }),
    acciones,
  );
});

test("prendido: la regla de la ciudad manda el formulario, sin avisar ni pausar", async () => {
  const resultado = await accionesConFormulario(ciudad, acciones, si);
  assert.deepEqual(resultado, [
    { tipo: "mensaje", texto: TEXTO_DEL_FORMULARIO },
    { tipo: "cambiar_etapa_crm", etapa: "COTIZANDO" },
  ]);
});

test("prendido: otra regla, o una de ciudad que no pasa a asesora, no cambia", async () => {
  assert.deepEqual(await accionesConFormulario(otra, acciones, si), acciones);
  assert.deepEqual(await accionesConFormulario(null, acciones, si), acciones);
  const sinAsesora: Accion[] = [{ tipo: "mensaje", texto: "Hola" }];
  assert.deepEqual(await accionesConFormulario(ciudad, sinAsesora, si), sinAsesora);
});
