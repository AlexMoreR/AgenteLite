// Relleno de huecos con WAHA GOWS (Ventas 1, 08-dic-2026): los chats no traen updatedAt sino
// conversationTimestamp en segundos. Correr: npm run test:waha-chats-por-actividad
import assert from "node:assert/strict";
import { test } from "node:test";

import { listarChatsWaha, marcaDeTiempoEnMs } from "./waha";

const conexion = { baseUrl: "http://waha.test", apiToken: "clave-de-prueba" };

test("marcaDeTiempoEnMs: segundos, ms y texto quedan en ms", () => {
  assert.equal(marcaDeTiempoEnMs(1_796_684_400), 1_796_684_400_000);
  assert.equal(marcaDeTiempoEnMs(1_796_684_400_000), 1_796_684_400_000);
  assert.equal(marcaDeTiempoEnMs("1796684400"), 1_796_684_400_000);
  assert.equal(marcaDeTiempoEnMs("2026-12-07T23:00:00.000Z"), Date.UTC(2026, 11, 7, 23));
  assert.equal(marcaDeTiempoEnMs(undefined), null);
  assert.equal(marcaDeTiempoEnMs("no es fecha"), null);
  assert.equal(marcaDeTiempoEnMs(0), null);
});

test("porActividad pide /chats ordenado por conversationTimestamp y devuelve la actividad en ms", async () => {
  const pedidos: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    pedidos.push(String(url).replace("http://waha.test", ""));
    return new Response(
      JSON.stringify([
        { id: "573001234567@c.us", conversationTimestamp: 1_796_684_400 },
        { id: "92599629176927@lid", conversationTimestamp: 1_796_684_500 },
        { id: "1203630@g.us", conversationTimestamp: 1_796_684_600 },
      ]),
      { status: 200 },
    );
  }) as typeof fetch;

  const chats = await listarChatsWaha({ connection: conexion, sesion: "ventas-1", limite: 500, porActividad: true });

  assert.deepEqual(pedidos, ["/api/ventas-1/chats?sortBy=conversationTimestamp&sortOrder=desc&limit=500"]);
  // Los @lid y los grupos se saltan, como siempre.
  assert.deepEqual(chats, [
    { id: "573001234567@c.us", nombre: null, foto: null, actividadMs: 1_796_684_400_000 },
  ]);
});
