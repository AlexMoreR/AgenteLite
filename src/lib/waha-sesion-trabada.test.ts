// Sesion de WAHA trabada en STARTING (Ventas 1, 08-dic-2026). Correr: npm run test:waha-sesion-trabada
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { asegurarSesionWaha, sesionWahaTrabada, TOPE_ARRANCANDO_MS } from "./waha";

const conexion = { baseUrl: "http://waha.test", apiToken: "clave-de-prueba" };

/** Un WAHA de mentira: la sesion responde con el estado que se le ponga; anota stop y start. */
function wahaFalso(sesion: string, estadoInicial: string) {
  const estado = { actual: estadoInicial };
  const pedidos: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const ruta = String(url).replace("http://waha.test", "");
    const metodo = init?.method ?? "GET";
    if (metodo !== "GET") pedidos.push(`${metodo} ${ruta}`);
    if (metodo === "GET" && ruta === `/api/sessions/${sesion}`) {
      return new Response(JSON.stringify({ name: sesion, status: estado.actual }), { status: 200 });
    }
    return new Response("", { status: 200 });
  }) as typeof fetch;
  return { estado, pedidos };
}

test("sesionWahaTrabada: caida, o en STARTING desde hace 2 minutos o mas", () => {
  assert.equal(sesionWahaTrabada("FAILED", undefined, 0), true);
  assert.equal(sesionWahaTrabada("STOPPED", undefined, 0), true);
  assert.equal(sesionWahaTrabada("STARTING", 0, TOPE_ARRANCANDO_MS - 1), false);
  assert.equal(sesionWahaTrabada("STARTING", 0, TOPE_ARRANCANDO_MS), true);
  assert.equal(sesionWahaTrabada("STARTING", undefined, 10 * TOPE_ARRANCANDO_MS), false);
  // Nunca una que anda o que espera el QR.
  assert.equal(sesionWahaTrabada("WORKING", 0, 10 * TOPE_ARRANCANDO_MS), false);
  assert.equal(sesionWahaTrabada("SCAN_QR_CODE", 0, 10 * TOPE_ARRANCANDO_MS), false);
});

test("una sesion pegada en STARTING se apaga y se prende a los 2 minutos, y no antes", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const { pedidos } = wahaFalso("ventas-1", "STARTING");
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-1" });
    mock.timers.tick(TOPE_ARRANCANDO_MS - 1000);
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-1" });
    assert.deepEqual(pedidos, [], "antes de 2 minutos no se toca: puede estar arrancando de verdad");

    mock.timers.tick(1000);
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-1" });
    assert.deepEqual(pedidos, ["POST /api/sessions/ventas-1/stop", "POST /api/sessions/ventas-1/start"]);

    // Despues del reinicio vuelve a STARTING: el reloj arranca de cero, no se reinicia otra vez enseguida.
    mock.timers.tick(TOPE_ARRANCANDO_MS - 1000);
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-1" });
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-1" });
    assert.equal(pedidos.length, 2);
  } finally {
    mock.timers.reset();
  }
});

test("si sale de STARTING (aparece el QR) el reloj se borra", async () => {
  mock.timers.enable({ apis: ["Date"], now: 5_000_000 });
  try {
    const { estado, pedidos } = wahaFalso("admin-qr", "STARTING");
    await asegurarSesionWaha({ connection: conexion, sesion: "admin-qr" });
    mock.timers.tick(60_000);
    estado.actual = "SCAN_QR_CODE";
    await asegurarSesionWaha({ connection: conexion, sesion: "admin-qr" });
    mock.timers.tick(60_000);
    estado.actual = "STARTING";
    await asegurarSesionWaha({ connection: conexion, sesion: "admin-qr" });
    mock.timers.tick(90_000);
    await asegurarSesionWaha({ connection: conexion, sesion: "admin-qr" });
    assert.deepEqual(pedidos, [], "cuenta desde la ultima vez que entro a STARTING, no desde la primera");
  } finally {
    mock.timers.reset();
  }
});

test("una sesion andando (WORKING) nunca se reinicia", async () => {
  mock.timers.enable({ apis: ["Date"], now: 9_000_000 });
  try {
    const { pedidos } = wahaFalso("ventas-2", "WORKING");
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-2" });
    mock.timers.tick(60 * 60_000);
    await asegurarSesionWaha({ connection: conexion, sesion: "ventas-2" });
    assert.deepEqual(pedidos, []);
  } finally {
    mock.timers.reset();
  }
});
