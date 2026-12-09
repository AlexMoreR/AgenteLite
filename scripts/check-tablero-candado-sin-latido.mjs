// Prueba del candado sin latido (Coordinador: que la fila nunca se quede parada en silencio, parte 1, lado CRM).
// Sin red y con una base falsa: un Postgres embebido (PGlite) con TODAS las migraciones reales, y los servicios reales
// (trabajador.ts, avisos-al-dueno.ts) cargados con un prisma falso que le habla a esa base. Comprueba:
//   - último latido 10:00 -> a las 10:09 sigue tomada; a las 10:11 el reloj del CRM (sin llamar a /tomar) la libera;
//   - después /tomar la entrega de nuevo; `intentos` no cambia; queda un registro sesion_muerta que no cuenta;
//   - tras 6 muertes seguidas sigue tomable (no pasa a ERROR) y hubo UN solo aviso de «sin latido 3 veces» en 2 h;
//   - un latido tarde después de liberar se rechaza (409), igual que el de otra sesión (tomadaEn distinta);
//   - /tomar suelta solo los candados sin latido (misma regla de 10 min) y la regla pura candadoSinLatido.
// Correr: npm run test:tablero-candado-sin-latido
process.env.TZ = "UTC";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARPETA = path.join(RAIZ, "prisma", "migrations");

const db = await abrirBaseDePruebas();
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

// Se aplican TODAS las migraciones reales en orden. Una que no toca el Tablero IA y no corre en PGlite (por ejemplo, la que
// necesita tablas de chats que vienen de antes de las migraciones) se salta: no le importa a esta prueba. Las del Tablero IA no.
const migraciones = fs.readdirSync(CARPETA, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
for (const nombre of migraciones) {
  const texto = fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8");
  try {
    await db.exec(texto);
  } catch (fallo) {
    if (/tablero|tarjeta|latido|intento/i.test(nombre)) throw new Error(`La migración ${nombre} falló en PGlite: ${String(fallo.message).slice(0, 300)}`);
    console.log(`(se salta ${nombre}: ${String(fallo.message).slice(0, 80)})`);
  }
}
assert.equal(
  fs.readFileSync(path.join(CARPETA, "20261208000000_ultimo_latido_tarjeta", "migration.sql"), "utf8").trim(),
  'ALTER TABLE "TarjetaTablero" ADD COLUMN "ultimoLatidoEn" TIMESTAMP(3);',
  "la migración nueva trae SOLO la columna",
);
await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES ('ws1', 'Magilus', 'magilus', now(), 'u-dueno');
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Sistemas');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES ('tarea', 'tab1', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "plan", "intentos", "numero") VALUES
    ('t1', 'tab1', 'Una tarea del Coordinador', 'PLAN_APROBADO', 'u-dueno', '2026-12-09 09:00:00', 'tarea', 'aizencrm', 'RIESGO: BAJO — algo chico.', 1, 123);
`);

/* ───────────────────────────── la base falsa: un prisma que le habla a PGlite ───────────────────────────── */

const historial = [];
const ajustes = new Map();
const enviados = [];
const alertas = [];

const DbNull = Symbol("DbNull");
const filaDe = async (id) => (await db.query(`SELECT * FROM "TarjetaTablero" WHERE "id" = $1`, [id])).rows[0] ?? null;
const conTablero = (fila) => (fila ? { ...fila, tablero: { nombre: "Sistemas" } } : null);

// Evalúa el `where` de Prisma que usa el servicio: igualdad, { gt }, { not } y OR.
function cumple(fila, donde) {
  return Object.entries(donde).every(([campo, esperado]) => {
    if (campo === "OR") return esperado.some((sub) => cumple(fila, sub));
    const real = fila[campo];
    if (esperado instanceof Date) return real instanceof Date && real.getTime() === esperado.getTime();
    if (esperado && typeof esperado === "object" && "gt" in esperado) return real instanceof Date && real.getTime() > esperado.gt.getTime();
    return real === esperado;
  });
}

const falso = {
  tarjetaTablero: {
    findFirst: async ({ where }) => conTablero(await filaDe(where.id)),
    findUniqueOrThrow: async ({ where }) => conTablero(await filaDe(where.id)),
    findMany: async () => [],
    updateMany: async ({ where, data }) => {
      const fila = await filaDe(where.id);
      if (!fila || !cumple(fila, where)) return { count: 0 };
      const columnas = Object.keys(data);
      const valores = columnas.map((c) => (data[c] === DbNull ? null : data[c] !== null && typeof data[c] === "object" && !(data[c] instanceof Date) ? JSON.stringify(data[c]) : data[c]));
      const sets = columnas.map((c, i) => `"${c}" = $${i + 2}${data[c] !== null && typeof data[c] === "object" && !(data[c] instanceof Date) ? "::jsonb" : ""}`);
      await db.query(`UPDATE "TarjetaTablero" SET ${sets.join(", ")} WHERE "id" = $1`, [where.id, ...valores]);
      return { count: 1 };
    },
  },
  historialTarjeta: { create: async ({ data }) => void historial.push(data), findFirst: async () => null, findMany: async () => [] },
  intentoTarjeta: {
    findMany: async ({ where, take }) =>
      (await db.query(`SELECT "numero","etapa","categoria","causa","error","accion","cuentaComoIntento" FROM "IntentoTarjeta" WHERE "tarjetaId" = $1 ORDER BY "numero" DESC LIMIT $2`, [where.tarjetaId, take ?? 50])).rows,
    count: async () => 0,
    create: async () => undefined,
  },
  conexionTarjeta: { findMany: async () => [], create: async () => undefined },
  tableroInteligente: {
    findMany: async () => (await db.query(`SELECT DISTINCT "workspaceId" FROM "TableroInteligente"`)).rows,
    updateMany: async () => ({ count: 1 }),
    update: async () => undefined,
  },
  aprobacionTarjeta: { create: async () => undefined },
  appSetting: {
    findUnique: async ({ where }) => (ajustes.has(where.key) ? { value: ajustes.get(where.key) } : null),
    upsert: async ({ where, create, update }) => void ajustes.set(where.key, ajustes.has(where.key) ? update.value : create.value),
  },
  whatsAppChannel: {
    findFirst: async () => ({ name: "Admin", evolutionInstanceName: "admin-1" }),
    findMany: async () => [],
  },
  workspaceMember: { findMany: async () => [] },
  $queryRawUnsafe: async (texto, ...valores) => (await db.query(texto, valores)).rows,
  $transaction: async (fn) => fn(falso),
};

const ruidoso = (propios) => new Proxy(propios, { get: (objetivo, clave) => (clave in objetivo ? objetivo[clave] : async () => undefined) });
const mocks = {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull } },
  "@/lib/evolution": { sendEvolutionTextMessageWithReconnect: async (pedido) => void enviados.push(pedido) },
  "@/features/alertas/servicios/alertas": ruidoso({
    registrarAlerta: async (pedido) => void alertas.push(pedido),
    soloUrgentesPrendido: async () => false,
    cerrarAlertasDeTarjeta: async () => undefined,
    leerAreasDeTarjetas: async () => new Map(),
  }),
  "./tableros": ruidoso({
    QUIEN_TRABAJADOR: "trabajador:",
    linkDeLaTarjeta: (id) => `https://crm.test/tablero/${id}`,
    personaQueAprueba: async () => null,
    textosDelCoordinador: () => "",
  }),
};

const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", mocks);
const servicio = cargar("src/features/tableros-inteligentes/services/trabajador.ts", mocks);
const avisos = cargar("src/features/tableros-inteligentes/services/avisos-al-dueno.ts", mocks);

ajustes.set(avisos.claveTelefonoDelDueno("ws1"), "573001234567");

const contexto = { claveId: "k1", workspaceId: "ws1", nombre: "Coordinador" };
// Bogotá es UTC-5: las 15:00Z son las 10:00 a. m. del dueño (de día, fuera del silencio de 9 p. m. a 7 a. m.).
const a = (hora, min = 0, dia = 9) => new Date(Date.UTC(2026, 11, dia, hora, min, 0));
const tarjeta = async () => filaDe("t1");
const intentosDe = async () => (await db.query(`SELECT * FROM "IntentoTarjeta" WHERE "tarjetaId" = 't1' ORDER BY "numero"`)).rows;
const avisosDeMuerte = () => enviados.filter((m) => /sin latido \d+ veces seguidas/.test(m.text));
const falla409 = async (promesa) => {
  try {
    await promesa;
  } catch (error) {
    assert.equal(error.status ?? error.estado, 409, `se esperaba 409 y fue: ${error.message}`);
    return error.message;
  }
  assert.fail("se esperaba un 409 y no falló");
};

/* ───────────────────────────────────────────── reglas puras ── */

await prueba("regla pura candadoSinLatido: 10 min desde el último latido (o desde la toma), antes del tope; 3 estados", () => {
  const base = { estado: "EN_CURSO", trabajoIniciadoEn: a(14, 55), trabajoVenceEn: a(15, 10), ultimoLatidoEn: a(15, 0), resultado: null };
  assert.equal(reglas.MINUTOS_SIN_LATIDO, 10);
  assert.equal(reglas.MINUTOS_DE_GRACIA_DEL_LATIDO, 10, "el candado y la regla dicen lo mismo");
  assert.equal(reglas.candadoSinLatido(base, a(15, 9)), false);
  assert.equal(reglas.candadoSinLatido(base, a(15, 10)), true);
  assert.equal(reglas.candadoSinLatido(base, a(15, 11)), true);
  // Nunca latió: cuenta desde la hora en que se tomó.
  const sinLatir = { ...base, ultimoLatidoEn: null };
  assert.equal(reglas.candadoSinLatido(sinLatir, a(15, 4)), false);
  assert.equal(reglas.candadoSinLatido(sinLatir, a(15, 5)), true);
  for (const estado of ["PLANEANDO", "SUBIENDO"]) assert.equal(reglas.candadoSinLatido({ ...base, estado }, a(15, 11)), true, estado);
  for (const estado of ["APROBADO", "PLAN_APROBADO", "ERROR", "HECHO", "POR_REVISAR"]) assert.equal(reglas.candadoSinLatido({ ...base, estado }, a(15, 30)), false, estado);
  assert.equal(reglas.candadoSinLatido({ ...base, trabajoVenceEn: null }, a(15, 30)), false, "sin candado no hay nada que soltar");
  // Pasado del tope de la etapa (planear = 20 min): sigue la regla de hoy (ERROR tiempo_agotado), no esta.
  const planeando = { estado: "PLANEANDO", trabajoIniciadoEn: a(14, 0), trabajoVenceEn: a(14, 20), ultimoLatidoEn: a(14, 15), resultado: null };
  assert.equal(reglas.candadoSinLatido(planeando, a(14, 40)), false);
});

await prueba("sesion_muerta no cuenta como intento ni como espera seguida; avisos: desde la 3.ª, 1 cada 2 h, nunca de noche", () => {
  const fila = { categoria: "sesion_muerta", accion: "esperar", cuentaComoIntento: false, causa: "Sesión muerta [causa externa]" };
  assert.equal(reglas.cuentaComoIntentoReal(fila), false);
  assert.equal(reglas.cuentaComoIntentoReal({ ...fila, causa: "sin marca" }), false, "ni siquiera sin la marca");
  assert.equal(reglas.esperasSeguidas([fila, fila, fila]), 0);
  assert.equal(reglas.esperasSeguidas([{ categoria: "coordinador_cortado", cuentaComoIntento: false }, fila]), 1);
  assert.ok(reglas.CATEGORIAS_DE_INTENTO.includes("sesion_muerta"));
  assert.equal(reglas.muertesSeguidasDe({ sesionesMuertas: { seguidas: 4 } }), 4);
  assert.equal(reglas.muertesSeguidasDe(null), 0);
  const dia = a(15, 0);
  assert.equal(reglas.debeAvisarSesionesMuertas(2, null, dia), false, "con 2 no se avisa");
  assert.equal(reglas.debeAvisarSesionesMuertas(3, null, dia), true);
  assert.equal(reglas.debeAvisarSesionesMuertas(3, a(13, 1).toISOString(), dia), false, "hace menos de 2 h");
  assert.equal(reglas.debeAvisarSesionesMuertas(3, a(12, 59).toISOString(), dia), true, "pasaron 2 h");
  assert.equal(reglas.debeAvisarSesionesMuertas(9, null, a(2, 0, 10)), false, "9 p. m. de Bogotá: silencio");
  assert.equal(reglas.debeAvisarSesionesMuertas(9, null, a(11, 59)), false, "6:59 a. m. de Bogotá todavía es silencio");
  assert.equal(reglas.debeAvisarSesionesMuertas(9, null, a(12, 0)), true, "7:00 a. m. de Bogotá ya se puede");
});

/* ───────────────────────────────────────────── el flujo completo ── */

let tomadaEn;

await prueba("/tomar entrega la tarjeta con candado de 10 min y `tomadaEn`; el latido de las 10:00 guarda ultimoLatidoEn", async () => {
  // Se toma a las 9:55 (hora de Bogotá), el candado vence a las 10:05; el latido de las 10:00 lo corre hasta las 10:10.
  const toma = await servicio.tomarTarjeta(contexto, {}, a(14, 55));
  assert.equal(toma.tarjeta.id, "t1");
  assert.equal(toma.hacer, "construir");
  assert.equal(toma.tarjeta.intentos, 2);
  tomadaEn = toma.tarjeta.tomadaEn;
  assert.equal(tomadaEn, a(14, 55).toISOString());
  assert.equal((await tarjeta()).trabajoVenceEn.getTime(), a(15, 5).getTime());
  const latido = await servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn }, a(15, 0));
  assert.equal(latido.ok, true);
  const fila = await tarjeta();
  assert.equal(fila.ultimoLatidoEn.getTime(), a(15, 0).getTime());
  assert.equal(fila.trabajoVenceEn.getTime(), a(15, 10).getTime());
});

await prueba("un latido con `tomadaEn` de otra sesión se rechaza (409: otra sesión tiene la tarjeta)", async () => {
  const mensaje = await falla409(servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn: a(14, 0).toISOString() }, a(15, 1)));
  assert.match(mensaje, /Otra sesión/);
  assert.equal((await tarjeta()).ultimoLatidoEn.getTime(), a(15, 0).getTime(), "el latido rechazado no se guardó");
});

await prueba("a las 10:09 sigue tomada (el reloj no la toca); /tomar tampoco: dice ocupado", async () => {
  assert.deepEqual(await servicio.liberarCandadosSinLatido(a(15, 9)), []);
  assert.equal((await tarjeta()).estado, "EN_CURSO");
  const tomar = await servicio.tomarTarjeta(contexto, {}, a(15, 9));
  assert.equal(tomar.motivo, "ocupado");
  assert.equal((await tarjeta()).estado, "EN_CURSO");
});

await prueba("a las 10:11 el reloj del CRM la libera sin llamar a /tomar: vuelve a PLAN_APROBADO, sin ERROR, intentos sin cambio", async () => {
  const soltadas = await servicio.liberarCandadosSinLatido(a(15, 11));
  assert.deepEqual(soltadas.map((s) => [s.id, s.antes, s.estado, s.seguidas]), [["t1", "EN_CURSO", "PLAN_APROBADO", 1]]);
  const fila = await tarjeta();
  assert.equal(fila.estado, "PLAN_APROBADO", "conserva el plan: no vuelve a planear");
  assert.equal(fila.intentos, 1, "queda como antes de la toma (no sube)");
  assert.equal(fila.trabajoVenceEn, null);
  assert.equal(fila.ultimoLatidoEn, null);
  assert.equal(fila.resultado.sesionesMuertas.seguidas, 1);
  assert.ok(fila.plan);
});

await prueba("queda un registro sesion_muerta marcado «no cuenta» y la línea «reloj del CRM» en el historial", async () => {
  const filas = await intentosDe();
  assert.equal(filas.length, 1);
  assert.equal(filas[0].categoria, "sesion_muerta");
  assert.equal(filas[0].accion, "esperar");
  assert.equal(filas[0].cuentaComoIntento, false);
  assert.ok(filas[0].causa.includes("[causa externa]"), "con la marca el Coordinador de hoy tampoco la cuenta");
  assert.equal(reglas.cuentaComoIntentoReal(filas[0]), false);
  assert.equal(reglas.esperasSeguidas(filas), 0);
  const nota = historial.at(-1);
  assert.match(historial.at(-1).quien, /reloj-del-crm/);
  assert.match(nota.despues.nota, /sesión muerta: sin latido hace 10 min; vuelve a la fila \(no cuenta\)/);
  assert.equal(nota.despues.estado, "PLAN_APROBADO");
});

await prueba("un latido tarde después de liberar se rechaza (409) para que esa sesión se corte", async () => {
  const mensaje = await falla409(servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn }, a(15, 12)));
  assert.ok(mensaje.length > 0);
  assert.equal((await tarjeta()).ultimoLatidoEn, null, "el latido tarde no guardó nada");
  assert.equal((await tarjeta()).estado, "PLAN_APROBADO");
});

await prueba("después /tomar la entrega de nuevo, sin intentos gastados ni espera seguida", async () => {
  const toma = await servicio.tomarTarjeta(contexto, {}, a(15, 12));
  assert.equal(toma.tarjeta.id, "t1");
  assert.equal(toma.tarjeta.intentos, 2);
  assert.equal(toma.tarjeta.esperasSeguidas, 0, "la sesión muerta no cuenta como espera seguida");
  assert.equal(toma.tarjeta.tomadaEn, a(15, 12).toISOString());
});

await prueba("/tomar suelta por su cuenta el candado sin latido (misma regla de 10 min) y entrega la tarjeta otra vez", async () => {
  // Tomada a las 10:12 y sin un solo latido: a las 10:23 el /tomar de otro Coordinador la suelta y la vuelve a tomar.
  const toma = await servicio.tomarTarjeta(contexto, {}, a(15, 23));
  assert.equal(toma.tarjeta.id, "t1");
  assert.deepEqual(toma.sueltas, ["t1"]);
  assert.equal(toma.tarjeta.intentos, 2, "el +1 de la toma muerta se devolvió");
  assert.equal((await tarjeta()).resultado.sesionesMuertas.seguidas, 2);
});

await prueba("3.ª muerte seguida: Alexander recibe UN WhatsApp con el motivo; las 4.ª, 5.ª y 6.ª no repiten en 2 h", async () => {
  assert.equal(avisosDeMuerte().length, 0, "con 2 muertes no se avisa");
  // La 3.ª: tomada a las 10:23, sin latido, muere a las 10:34.
  assert.equal((await servicio.liberarCandadosSinLatido(a(15, 34))).length, 1);
  assert.equal((await tarjeta()).resultado.sesionesMuertas.seguidas, 3);
  assert.equal(await avisos.revisarSesionesMuertasDeTodos(a(15, 34)).then((r) => r.enviados), 1);
  assert.equal(avisosDeMuerte().length, 1);
  assert.match(avisosDeMuerte()[0].text, /T-123/);
  assert.match(avisosDeMuerte()[0].text, /sin latido 3 veces seguidas/);
  assert.match(avisosDeMuerte()[0].text, /la sesión se muere y la tarjeta vuelve a la fila/);
  assert.equal(avisosDeMuerte()[0].phoneNumber, "573001234567");
  assert.ok(alertas.some((x) => x.clave === "coordinador:sesion-muerta:t1"), "también queda en la página de alertas");
  // 4.ª, 5.ª y 6.ª muertes, cada una tomada y sin latir.
  let minuto = 35;
  for (let muerte = 4; muerte <= 6; muerte += 1) {
    const toma = await servicio.tomarTarjeta(contexto, {}, a(15, minuto));
    assert.equal(toma.tarjeta.id, "t1", `la muerte ${muerte - 1} no la dejó en ERROR: se vuelve a tomar`);
    minuto += 11;
    assert.equal((await servicio.liberarCandadosSinLatido(a(15, minuto))).length, 1);
    assert.equal((await tarjeta()).resultado.sesionesMuertas.seguidas, muerte);
    await avisos.revisarSesionesMuertasDeTodos(a(15, minuto));
    minuto += 1;
  }
  assert.equal(avisosDeMuerte().length, 1, "UN solo aviso de «sin latido 3 veces» en 2 h");
});

await prueba("tras 6 muertes seguidas sigue tomable (PLAN_APROBADO, no ERROR), con los intentos intactos y ninguno cuenta", async () => {
  const fila = await tarjeta();
  assert.equal(fila.estado, "PLAN_APROBADO");
  assert.equal(fila.intentos, 1, "intentos sin cambio tras 6 muertes");
  const filas = await intentosDe();
  assert.equal(filas.length, 6);
  assert.ok(filas.every((f) => f.categoria === "sesion_muerta" && f.cuentaComoIntento === false && f.accion === "esperar"));
  assert.equal(reglas.esperasSeguidas(filas), 0);
  assert.equal(reglas.intentosReales(filas), 0);
  const toma = await servicio.tomarTarjeta(contexto, {}, a(16, 30));
  assert.equal(toma.tarjeta.id, "t1");
  assert.equal(toma.tarjeta.esperasSeguidas, 0);
  await servicio.liberarCandadosSinLatido(a(16, 45));
  assert.equal((await tarjeta()).estado, "PLAN_APROBADO");
});

await prueba("pasadas más de 2 h sale otro aviso; de noche (9 p. m. a 7 a. m. de Bogotá) y con los avisos apagados, no", async () => {
  const antes = avisosDeMuerte().length;
  // 10:34 + 2 h = 12:34 (Bogotá) = 17:34Z; justo antes no; pasadas las 2 h sí.
  assert.equal((await avisos.revisarSesionesMuertasDeTodos(a(17, 33))).enviados, 0);
  const enSilencio = a(3, 0, 10); // 10:00 p. m. de Bogotá del 9 de diciembre
  assert.equal((await avisos.revisarSesionesMuertasDeTodos(enSilencio)).enviados, 0, "en el silencio de la noche no avisa");
  ajustes.set(avisos.claveInterruptorDeAvisos("ws1"), "false");
  assert.equal((await avisos.revisarSesionesMuertasDeTodos(a(17, 40))).enviados, 0, "con los avisos apagados no avisa");
  ajustes.delete(avisos.claveInterruptorDeAvisos("ws1"));
  assert.equal((await avisos.revisarSesionesMuertasDeTodos(a(17, 40))).enviados, 1);
  assert.equal(avisosDeMuerte().length, antes + 1);
  assert.match(avisosDeMuerte().at(-1).text, /sin latido 7 veces seguidas|sin latido 6 veces seguidas/);
});

await prueba("terminar una etapa bien (subida) vuelve a 0 las muertes seguidas", async () => {
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'SUBIENDO', "trabajoIniciadoEn" = '2026-12-09 17:50:00', "trabajoVenceEn" = '2026-12-09 18:00:00' WHERE "id" = 't1'`);
  assert.ok(reglas.muertesSeguidasDe((await tarjeta()).resultado) >= 6);
  try {
    await servicio.accionDelTrabajador(contexto, "t1", "subida", { commit: "abc1234", version: "v1" }, a(17, 55));
  } catch (error) {
    // El cierre de la madre y el archivado tocan tablas que esta base falsa no imita; lo que importa es lo que quedó guardado.
    if (!/archiv|madre|findMany|undefined/i.test(String(error?.message))) throw error;
  }
  const fila = await tarjeta();
  assert.equal(fila.estado, "HECHO");
  assert.equal(reglas.muertesSeguidasDe(fila.resultado), 0);
});

await prueba("un candado que ya pasó el tope de su etapa no lo suelta el reloj (sigue la regla de hoy: tiempo_agotado)", async () => {
  await db.exec(`
    INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "trabajoIniciadoEn", "trabajoVenceEn", "ultimoLatidoEn", "intentos") VALUES
      ('t2', 'tab1', 'Planeando hace rato', 'PLANEANDO', 'u-dueno', now(), 'tarea', 'aizencrm', '2026-12-09 20:00:00', '2026-12-09 20:20:00', '2026-12-09 20:15:00', 1);
  `);
  // Su última señal fue a las 20:15; a las 20:26 pasaron 10 min, pero el tope de planear (20 min) se cumplió a las 20:20.
  assert.deepEqual(await servicio.liberarCandadosSinLatido(a(20, 26)), []);
  assert.equal((await filaDe("t2")).estado, "PLANEANDO");
});

console.log(`${pruebas} pruebas ok`);
await db.close();
