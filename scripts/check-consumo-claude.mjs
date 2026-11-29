// Pruebas de POST /api/trabajador/consumo y de guardarCorridas (T-587, parte 2): sin clave 401, el mismo idCorrida
// dos veces queda una sola vez, y un lote con una fila mala guarda las buenas. Usa un prisma FALSO: sin base ni red.
// Correr: npm run test:consumo-claude
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const guardadas = new Map();
const prismaFalso = {
  consumoClaude: {
    // Como la base: skipDuplicates salta el idCorrida que ya existe.
    createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      let count = 0;
      for (const fila of data) {
        if (guardadas.has(fila.idCorrida)) continue;
        guardadas.set(fila.idCorrida, fila);
        count += 1;
      }
      return { count };
    },
  },
};

class ErrorDelTrabajador extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
const trabajadorFalso = {
  ErrorDelTrabajador,
  validarClaveTrabajador: async (clave) => (clave === "aizen_trab_buena" ? { claveId: "c1", workspaceId: "ws1", nombre: "PC" } : null),
};
const respuestasFalsas = {
  NextResponse: class {
    constructor(cuerpo, init) {
      this.cuerpo = cuerpo;
      this.status = init?.status ?? 200;
    }
    static json(cuerpo, init) {
      const r = new this(cuerpo, init);
      r.json = async () => cuerpo;
      return r;
    }
  },
};
const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "next/server": respuestasFalsas,
  "./trabajador": trabajadorFalso,
  "@/features/tableros-inteligentes/services/trabajador": trabajadorFalso,
};
const ruta = cargar("src/app/api/trabajador/consumo/route.ts", mocks);

const pedido = (cabeceras, cuerpo) =>
  new Request("https://crm.test/api/trabajador/consumo", { method: "POST", headers: { "content-type": "application/json", ...cabeceras }, body: JSON.stringify(cuerpo) });
const CLAVE = { authorization: "Bearer aizen_trab_buena" };
const fila = (id, extra = {}) => ({
  idCorrida: id, tarjetaId: "t1", paso: "construir", intento: 1, ok: true, fecha: "2026-11-29T10:00:00.000Z",
  modelo: "claude-sonnet-5-5", tokensEntrada: 10, tokensSalida: 20, cacheLeida: 30, cacheCreada: 40, costoUsd: 0.42, segundos: 2.5, ...extra,
});

let pruebas = 0;
async function prueba(nombre, fn) {
  guardadas.clear();
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("sin Bearer (o con clave mala) responde 401 y no guarda nada", async () => {
  assert.equal((await ruta.POST(pedido({}, { filas: [fila("a")] }))).status, 401);
  assert.equal((await ruta.POST(pedido({ authorization: "Bearer aizen_trab_mala" }, { filas: [fila("a")] }))).status, 401);
  assert.equal(guardadas.size, 0);
});

await prueba("con clave guarda el lote y responde { guardadas }", async () => {
  const r = await ruta.POST(pedido(CLAVE, { filas: [fila("a"), fila("b")] }));
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.deepEqual([cuerpo.ok, cuerpo.guardadas, cuerpo.rechazadas], [true, 2, 0]);
  const g = guardadas.get("a");
  assert.equal(g.workspaceId, "ws1");
  assert.equal(g.pieza, "coordinador");
  assert.equal(g.origen, "coordinador");
  assert.equal(g.costoUsd, 0.42);
});

await prueba("el mismo idCorrida dos veces queda una sola vez", async () => {
  await ruta.POST(pedido(CLAVE, { filas: [fila("a")] }));
  const otra = await (await ruta.POST(pedido(CLAVE, { filas: [fila("a"), fila("a")] }))).json();
  assert.equal(otra.guardadas, 0);
  assert.equal(guardadas.size, 1);
});

await prueba("una fila mala no tumba el lote: guarda las buenas y cuenta bien", async () => {
  const malas = [null, "texto", fila(""), fila("x", { fecha: "no-es-fecha" }), fila("y", { costoUsd: -1 }), fila("z", { ok: "si" }), fila("w", { pieza: "otra cosa" }), fila("v", { origen: "raro" }), fila("u", { tokensSalida: "mucho" })];
  const r = await (await ruta.POST(pedido(CLAVE, { filas: [fila("b1"), ...malas, fila("b2", { pieza: "rutina:informe", origen: "manual" })] }))).json();
  assert.equal(r.guardadas, 2);
  assert.equal(r.rechazadas, malas.length);
  assert.deepEqual([...guardadas.keys()].sort(), ["b1", "b2"]);
  assert.equal(guardadas.get("b2").pieza, "rutina:informe");
});

await prueba("sin lista de filas, o con más de 200, responde 400", async () => {
  assert.equal((await ruta.POST(pedido(CLAVE, {}))).status, 400);
  assert.equal((await ruta.POST(pedido(CLAVE, { filas: Array.from({ length: 201 }, (_, i) => fila(`m${i}`)) }))).status, 400);
  assert.equal((await ruta.POST(pedido(CLAVE, { filas: Array.from({ length: 200 }, (_, i) => fila(`n${i}`)) }))).status, 200);
  assert.equal(guardadas.size, 200);
  assert.equal(ruta.GET().status, 405);
});

console.log(`\n${pruebas} pruebas pasaron`);
