// El revisor AL ENVIAR (issue 67): si el texto no pasa justo antes de salir, no sale.
// Correr: npm run test:revisor-al-enviar
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { cargar, RAIZ } from "./supervisor-cargar.mjs";

let chat = [];
let falla = false;
const { revisarTextosAlEnviar, SIN_LECTURA_DEL_CHAT } = cargar("src/features/seguimientos/services/revisor-al-enviar.ts", {
  "@/lib/prisma": {
    prisma: {
      message: {
        findMany: async () => {
          if (falla) throw new Error("sin base");
          return chat.map((content) => ({ content, transcripcion: null, createdAt: new Date() }));
        },
      },
    },
  },
});
const revisar = (textos, extra = {}) => revisarTextosAlEnviar({ workspaceId: "ws", contactId: "c", textos, ...extra });

chat = ["Hola, me interesa el COMBO de estética (camilla, escalera)", "¿Cuánto vale?"];
assert.match(await revisar(["Reina, ¿para qué tipo de *clientas* vas a usar el combo?"]), /reina/);
assert.match(await revisar(["Me contaste que es para Cali, ¿cierto?"]), /me contaste/);
assert.match(await revisar(["¿Ya tienes listo el *local*?"]), /local/);
assert.equal(await revisar(["¿Para cuándo necesitas el *combo*? 📅"]), null);
assert.match(await revisar(["¿Para cuándo lo necesitas?", "Quedo atenta, amiga"]), /amiga/);
assert.equal(await revisar(["Mira nuestro salón de exhibición"], { soloApelativos: true }), null);
chat = ["Es para mi local nuevo"];
assert.equal(await revisar(["¿Ya tienes listo el *local*?"]), null);
falla = true;
assert.equal(await revisar(["Hola"]), SIN_LECTURA_DEL_CHAT);
assert.equal(await revisar(["", null]), null);

// Los tres caminos de envío pasan por el revisor antes de mandar.
for (const [archivo, envio] of [
  ["src/features/agente-v3/servicios/seguimientos.ts", "await sendEvolutionTextMessageWithReconnect("],
  ["src/features/agente-de-seguimiento/servicios/ordenes.ts", "await mandarYGuardar("],
  ["src/features/seguimientos/services/follows.ts", "const sendResult = await sendFollowMessage("],
]) {
  const codigo = fs.readFileSync(path.join(RAIZ, archivo), "utf8");
  const revision = codigo.indexOf("await revisarTextosAlEnviar(", archivo.endsWith("follows.ts") ? codigo.indexOf("async function executeFollowRecord") : 0);
  assert.ok(revision > 0 && codigo.indexOf(envio, revision) > revision, `${archivo}: el revisor va antes del envío`);
}
console.log("revisor al enviar: pruebas ok");
