// Pruebas de la ruta POST /api/trabajador/consumo y del servicio guardarCorridas (T-587, parte 2), con una base simulada:
// sin clave 401; el mismo idCorrida dos veces queda una sola vez; una fila mala no tumba el lote; el idCorrida es único
// POR NEGOCIO (el de otro negocio no descarta la fila de este). Sin base ni red.
// Correr: npm run test:consumo-claude
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

/** Las filas guardadas; la clave única es (workspaceId, idCorrida), como en la migración. */
const guardadas = new Map();
const prismaFalso = {
  consumoClaude: {
    createMany: async ({ data, skipDuplicates }) => {
      let count = 0;
      for (const fila of data) {
        const clave = `${fila.workspaceId}|${fila.idCorrida}`;
        if (guardadas.has(clave)) {
          if (skipDuplicates) continue;
          throw new Error("Unique constraint failed");
        }
        guardadas.set(clave, fila);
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
const contextoA = { claveId: "c1", workspaceId: "wsA", nombre: "Coordinador" };
const contextoB = { claveId: "c2", workspaceId: "wsB", nombre: "Otro" };
const claves = new Map([
  ["aizen_trab_a", contextoA],
  ["aizen_trab_b", contextoB],
]);
const trabajadorFalso = { ErrorDelTrabajador, validarClaveTrabajador: async (clave) => claves.get(clave) ?? null };
const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "next/server": {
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
  },
  "./trabajador": trabajadorFalso,
  "@/features/tableros-inteligentes/services/trabajador": trabajadorFalso,
};
const ruta = cargar("src/app/api/trabajador/consumo/route.ts", mocks);

const fila = (idCorrida, extra = {}) => ({
  idCorrida,
  fecha: "2026-11-29T10:00:00.000Z",
  pieza: "coordinador",
  paso: "plan",
  modelo: "claude-sonnet-5-5",
  tarjetaId: "t1",
  intento: 1,
  ok: true,
  tokensEntrada: 10,
  tokensSalida: 20,
  cacheLeida: 30,
  cacheCreada: 40,
  costoUsd: 0.42,
  segundos: 2.5,
  origen: "coordinador",
  ...extra,
});
const pedido = (cabeceras, cuerpo) =>
  new Request("https://crm.test/api/trabajador/consumo", { method: "POST", headers: { "content-type": "application/json", ...cabeceras }, body: JSON.stringify(cuerpo) });
const conClave = (clave, cuerpo) => pedido({ authorization: `Bearer ${clave}` }, cuerpo);

let pruebas = 0;
async function prueba(nombre, fn) {
  guardadas.clear();
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("sin Authorization Bearer, o con clave mala, 401 y no se guarda nada", async () => {
  assert.equal((await ruta.POST(pedido({}, { filas: [fila("x1")] }))).status, 401);
  assert.equal((await ruta.POST(conClave("aizen_trab_mala", { filas: [fila("x1")] }))).status, 401);
  assert.equal(guardadas.size, 0);
});

await prueba("con clave guarda el lote y devuelve guardadas; GET no existe", async () => {
  const r = await ruta.POST(conClave("aizen_trab_a", { filas: [fila("u1"), fila("u2", { paso: "construir", ok: false })] }));
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.equal(cuerpo.ok, true);
  assert.equal(cuerpo.guardadas, 2);
  assert.equal(guardadas.size, 2);
  assert.equal(guardadas.get("wsA|u1").workspaceId, "wsA");
  assert.equal(ruta.GET().status, 405);
});

await prueba("el mismo idCorrida mandado dos veces queda una sola vez", async () => {
  const primera = await (await ruta.POST(conClave("aizen_trab_a", { filas: [fila("r1")] }))).json();
  const segunda = await (await ruta.POST(conClave("aizen_trab_a", { filas: [fila("r1")] }))).json();
  assert.equal(primera.guardadas, 1);
  assert.equal(segunda.guardadas, 0);
  assert.equal(guardadas.size, 1);
  // Repetido dentro del mismo lote.
  const lote = await (await ruta.POST(conClave("aizen_trab_a", { filas: [fila("r2"), fila("r2")] }))).json();
  assert.equal(lote.guardadas, 1);
  assert.equal(guardadas.size, 2);
});

await prueba("el idCorrida es único por negocio: el de otro negocio no descarta la fila de este", async () => {
  const a = await (await ruta.POST(conClave("aizen_trab_a", { filas: [fila("mismo")] }))).json();
  const b = await (await ruta.POST(conClave("aizen_trab_b", { filas: [fila("mismo")] }))).json();
  assert.equal(a.guardadas, 1);
  assert.equal(b.guardadas, 1);
  assert.equal(guardadas.size, 2);
  assert.equal(guardadas.get("wsB|mismo").workspaceId, "wsB");
});

await prueba("el negocio sale de la clave, no de la fila", async () => {
  await ruta.POST(conClave("aizen_trab_a", { filas: [fila("w1", { workspaceId: "wsB" })] }));
  assert.ok(guardadas.has("wsA|w1"));
  assert.ok(!guardadas.has("wsB|w1"));
});

await prueba("un lote con filas malas guarda las buenas y cuenta las rechazadas", async () => {
  const malas = [null, "texto", [], fila("m1", { paso: "" }), fila("m2", { ok: "si" }), fila("m3", { fecha: "no es fecha" }), fila("m4", { pieza: "otra cosa" }), fila("m5", { origen: "x" }), { idCorrida: "m6" }];
  const r = await (await ruta.POST(conClave("aizen_trab_a", { filas: [fila("b1"), ...malas, fila("b2")] }))).json();
  assert.equal(r.guardadas, 2);
  assert.equal(r.rechazadas, malas.length);
  assert.deepEqual([...guardadas.keys()].sort(), ["wsA|b1", "wsA|b2"]);
});

await prueba("sin filas o con un cuerpo que no es JSON no se cae", async () => {
  const vacio = await (await ruta.POST(conClave("aizen_trab_a", {}))).json();
  assert.equal(vacio.guardadas, 0);
  const basura = await ruta.POST(new Request("https://crm.test/api/trabajador/consumo", { method: "POST", headers: { authorization: "Bearer aizen_trab_a" }, body: "no json" }));
  assert.equal(basura.status, 200);
  assert.equal((await basura.json()).guardadas, 0);
});

await prueba("una fila sin pieza ni origen se toma como del coordinador; los números raros quedan en 0", async () => {
  const { pieza, origen, ...sinEso } = fila("d1", { tokensEntrada: "abc", costoUsd: -5, modelo: null });
  await ruta.POST(conClave("aizen_trab_a", { filas: [sinEso] }));
  const g = guardadas.get("wsA|d1");
  assert.equal(g.pieza, "coordinador");
  assert.equal(g.origen, "coordinador");
  assert.equal(g.tokensEntrada, 0);
  assert.equal(g.costoUsd, 0);
  assert.equal(g.modelo, "desconocido");
});

await prueba("más de 200 filas: solo entran las primeras 200", async () => {
  const filas = Array.from({ length: 205 }, (_, i) => fila(`l${i}`));
  const r = await (await ruta.POST(conClave("aizen_trab_a", { filas }))).json();
  assert.equal(r.guardadas, 200);
  assert.equal(r.rechazadas, 5);
});

console.log(`\n${pruebas} pruebas pasaron`);
