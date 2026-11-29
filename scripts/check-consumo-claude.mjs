// Pruebas de la ruta POST /api/trabajador/consumo y del servicio guardarCorridas (T-587, parte 2), con una base simulada:
// sin clave 401; el mismo idCorrida dos veces queda una sola vez; una fila mala no tumba el lote; el idCorrida es único
// POR NEGOCIO (el de otro negocio no descarta la fila de este). Sin base ni red.
// Correr: npm run test:consumo-claude
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

/** Las filas guardadas; la clave única es (workspaceId, idCorrida), como en la migración. */
const guardadas = new Map();
const horas = new Map();
const prismaFalso = {
  appSetting: {
    findUnique: async () => null,
    upsert: async () => ({}),
    findMany: async () => [],
  },
  usoClaudeHora: {
    upsert: async ({ where, create, update }) => {
      const { workspaceId, hora } = where.workspaceId_hora;
      const clave = `${workspaceId}|${hora}`;
      horas.set(clave, horas.has(clave) ? { ...horas.get(clave), ...update } : { ...create });
      return horas.get(clave);
    },
    findMany: async ({ where }) =>
      [...horas.values()].filter((h) => h.workspaceId === where.workspaceId && h.hora >= where.hora.gte && h.hora <= where.hora.lte).sort((a, b) => a.hora.localeCompare(b.hora)),
  },
  consumoClaude: {
    findMany: async ({ where }) =>
      [...guardadas.values()].filter((f) => f.workspaceId === where.workspaceId && f.fecha >= where.fecha.gte && f.fecha < where.fecha.lt),
    create: async ({ data }) => {
      const clave = `${data.workspaceId}|${data.idCorrida}`;
      if (guardadas.has(clave)) throw new Error("Unique constraint failed");
      guardadas.set(clave, data);
      return data;
    },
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
  horas.clear();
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

// ───────────── parte 3: reglas, historial por hora y consumo de la semana ─────────────
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-consumo-claude.ts", mocks);
const servicio = cargar("src/features/tableros-inteligentes/services/consumo-claude.ts", mocks);
const latidos = cargar("src/features/tableros-inteligentes/services/coordinador-en-vivo.ts", mocks);
const filaR = (pieza, paso, modelo, costoUsd, extra = {}) => ({ pieza, paso, modelo, intento: 1, ok: true, costoUsd, origen: "coordinador", ...extra });

await prueba("semanaBogota y horaBogota: lunes a domingo y hora de Bogotá", async () => {
  // Domingo 29-nov-2026 23:30 en Bogotá = lunes 30-nov 04:30 UTC: todavía es la semana del 23 al 29.
  const s = reglas.semanaBogota(new Date("2026-11-30T04:30:00Z"));
  assert.equal(s.lunes, "2026-11-23");
  assert.equal(s.domingo, "2026-11-29");
  // Un minuto después ya es lunes 30 en Bogotá.
  assert.equal(reglas.semanaBogota(new Date("2026-11-30T05:00:00Z")).lunes, "2026-11-30");
  assert.equal(reglas.horaBogota(new Date("2026-11-30T04:30:00Z")), "2026-11-29T23");
  assert.equal(reglas.horaBogota(new Date("2026-11-29T15:05:00Z")), "2026-11-29T10");
  assert.equal(reglas.semanaDeLunes("2026-11-24"), null);
  assert.equal(reglas.semanaDeLunes("2026-11-23").domingo, "2026-11-29");
});

await prueba("resumenSemanal: suma por pieza, Coordinador por paso y modelo, % que suma 100 y 0 sin datos", async () => {
  const r = reglas.resumenSemanal([
    filaR("coordinador", "construir", "claude-sonnet-5-5", 3),
    filaR("coordinador", "construir", "claude-sonnet-5-5", 2),
    filaR("coordinador", "plan", "claude-opus-5-5", 1),
    filaR("rutina:Informe", "rutina", "x", 1),
    filaR("coach", "manual", "desconocido", 1, { origen: "manual" }),
    filaR("agente:ventas", "x", "x", 1),
    filaR("conversaciones-alexander", "x", "x", 1),
  ]);
  const por = Object.fromEntries(r.piezas.map((p) => [p.pieza, p]));
  assert.equal(por["Coordinador · construir · sonnet"].costoUsd, 5);
  assert.equal(por["Coordinador · construir · sonnet"].corridas, 2);
  assert.ok(por["Coordinador · plan · opus"] && por["Rutina · Informe"] && por["Coach"] && por["Agente · ventas"] && por["Conversaciones de Alexander"]);
  assert.equal(r.totalUsd, 10);
  assert.equal(r.piezas.reduce((a, p) => a + p.porcentaje, 0), 100);
  assert.equal(por["Coordinador · construir · sonnet"].porcentaje, 50);
  assert.equal(por["Coach"].aMano, true);
  assert.equal(por["Rutina · Informe"].aMano, false);
  const tres = reglas.resumenSemanal([filaR("coach", "a", "x", 1), filaR("rutina:a", "a", "x", 1), filaR("rutina:b", "a", "x", 1)]);
  assert.equal(tres.piezas.reduce((a, p) => a + p.porcentaje, 0), 100);
  const vacio = reglas.resumenSemanal([]);
  assert.deepEqual(vacio.piezas, []);
  assert.equal(reglas.resumenSemanal([filaR("coach", "a", "x", 0)]).piezas[0].porcentaje, 0);
});

await prueba("resumenSemanal: los reintentos cuentan intento >= 2 y ok = falso", async () => {
  const r = reglas.resumenSemanal([
    filaR("coordinador", "construir", "sonnet", 1),
    filaR("coordinador", "construir", "sonnet", 2, { intento: 2 }),
    filaR("coordinador", "construir", "sonnet", 4, { ok: false }),
  ]);
  const p = r.piezas[0];
  assert.equal(p.reintentos, 2);
  assert.equal(p.reintentosUsd, 6);
  assert.equal(p.corridas, 3);
});

await prueba("dos latidos en la misma hora de Bogotá dejan una sola fila (la última); otra hora, otra fila; sin % de sesión no guarda", async () => {
  const pausa = (s, w) => ({ pausaUso: { sesion: { porcentaje: s, reinicio: "" }, semana: w == null ? null : { porcentaje: w, reinicio: "" } } });
  await latidos.guardarLatido(contextoA, { tareas: [], ...pausa(10, 20) }, new Date("2026-11-29T15:05:00Z"));
  await latidos.guardarLatido(contextoA, { tareas: [], ...pausa(12, 21) }, new Date("2026-11-29T15:50:00Z"));
  assert.equal(horas.size, 1);
  assert.equal(horas.get("wsA|2026-11-29T10").sesionPct, 12);
  assert.equal(horas.get("wsA|2026-11-29T10").semanaPct, 21);
  await latidos.guardarLatido(contextoA, { tareas: [], ...pausa(15, 22) }, new Date("2026-11-29T16:00:00Z"));
  assert.equal(horas.size, 2);
  await latidos.guardarLatido(contextoA, { tareas: [] }, new Date("2026-11-29T17:00:00Z"));
  assert.equal(horas.size, 2);
});

await prueba("si el paso del historial falla, el latido sigue", async () => {
  const original = prismaFalso.usoClaudeHora.upsert;
  prismaFalso.usoClaudeHora.upsert = async () => {
    throw new Error("la tabla no responde");
  };
  try {
    const r = await latidos.guardarLatido(contextoA, { tareas: [], pausaUso: { sesion: { porcentaje: 5, reinicio: "" } } }, new Date("2026-11-29T15:05:00Z"));
    assert.ok(r.recibidoEn);
  } finally {
    prismaFalso.usoClaudeHora.upsert = original;
  }
});

await prueba("leerConsumoSemana y anotarConsumoAMano: las filas «a mano» entran a la suma y cada negocio ve lo suyo", async () => {
  await ruta.POST(conClave("aizen_trab_a", { filas: [fila("s1", { fecha: "2026-11-25T10:00:00Z", costoUsd: 3 }), fila("s2", { fecha: "2026-11-02T10:00:00Z", costoUsd: 9 })] }));
  await latidos.guardarLatido(contextoA, { tareas: [], pausaUso: { sesion: { porcentaje: 10, reinicio: "" }, semana: { porcentaje: 30, reinicio: "" } } }, new Date("2026-11-26T15:00:00Z"));
  const r = await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "rutina:Informe", semana: "2026-11-23", costoUsd: 7 });
  assert.equal(r.ok, true);
  const guardada = [...guardadas.values()].find((f) => f.origen === "manual");
  assert.equal(guardada.paso, "manual");
  assert.ok(guardada.idCorrida.startsWith("manual:"));
  const c = await servicio.leerConsumoSemana({ workspaceId: "wsA" }, "2026-11-23");
  assert.equal(c.totalUsd, 10);
  assert.equal(c.piezas.find((p) => p.pieza === "Rutina · Informe").aMano, true);
  assert.equal(c.piezas.reduce((a, p) => a + p.porcentaje, 0), 100);
  assert.equal(c.historial.length, 1);
  assert.equal((await servicio.leerConsumoSemana({ workspaceId: "wsB" }, "2026-11-23")).piezas.length, 0);
  // Un % se pasa a dólares: 3 US$ medidos / 30 % semanal = 0,1 US$ por 1 %.
  const p = await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "coach", semana: "2026-11-23", porcentaje: 10 });
  assert.equal(p.ok, true);
  assert.equal(p.costoUsd, 1);
  // Entradas malas.
  assert.equal((await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "otra cosa", semana: "2026-11-23", costoUsd: 1 })).ok, false);
  assert.equal((await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "coach", semana: "2026-11-23", costoUsd: 99999 })).ok, false);
  assert.equal((await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "coach", semana: "mañana", costoUsd: 1 })).ok, false);
  assert.equal((await servicio.anotarConsumoAMano({ workspaceId: "wsA" }, { pieza: "coach", semana: "2026-11-23" })).ok, false);
});

await prueba("un latido de la misma hora sin % de semana no borra el que ya estaba", async () => {
  const con = { tareas: [], pausaUso: { sesion: { porcentaje: 10, reinicio: "" }, semana: { porcentaje: 40, reinicio: "" } } };
  await latidos.guardarLatido(contextoA, con, new Date("2026-11-29T15:05:00Z"));
  await latidos.guardarLatido(contextoA, { tareas: [], pausaUso: { sesion: { porcentaje: 11, reinicio: "" } } }, new Date("2026-11-29T15:20:00Z"));
  assert.equal(horas.get("wsA|2026-11-29T10").sesionPct, 11);
  assert.equal(horas.get("wsA|2026-11-29T10").semanaPct, 40);
});

await prueba("las acciones de servidor: una asesora no lee ni anota (y no toca la base); el dueño y el ADMIN sí; el negocio sale de la sesión", async () => {
  let acceso = { isOwner: false, role: "MEMBER", workspaceId: "wsA", userId: "u1" };
  const acciones = cargar("src/app/actions/consumo-claude-actions.ts", {
    ...mocks,
    "@/lib/client-workspace-access": { requireClientWorkspaceAccess: async () => acceso },
  });
  const llamadas = [];
  const original = prismaFalso.consumoClaude.findMany;
  prismaFalso.consumoClaude.findMany = async (...a) => (llamadas.push(a), original(...a));
  try {
    assert.equal((await acciones.leerConsumoSemanaAction("2026-11-23")).ok, false);
    assert.equal((await acciones.anotarConsumoAManoAction({ pieza: "coach", semana: "2026-11-23", costoUsd: 1 })).ok, false);
    assert.equal(llamadas.length, 0);
    assert.equal(guardadas.size, 0);
    acceso = { isOwner: true, role: "MEMBER", workspaceId: "wsA", userId: "u1" };
    assert.equal((await acciones.anotarConsumoAManoAction({ pieza: "coach", semana: "2026-11-23", costoUsd: 1, workspaceId: "wsB" })).ok, true);
    assert.ok([...guardadas.keys()].every((k) => k.startsWith("wsA|")));
    acceso = { isOwner: false, role: "ADMIN", workspaceId: "wsA", userId: "u2" };
    assert.equal((await acciones.leerConsumoSemanaAction("2026-11-23")).ok, true);
  } finally {
    prismaFalso.consumoClaude.findMany = original;
  }
});

console.log(`\n${pruebas} pruebas pasaron`);
