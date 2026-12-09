// Candado sin latido (9-dic-2026, parte 1 de "la fila nunca se queda parada en silencio"). Comprueba, con un prisma FALSO
// (las consultas reales de sql-trabajador.ts corren en PGlite, un Postgres embebido en memoria), un WhatsApp falso y sin red:
//  - la regla pura (10 min desde el último latido o desde la toma, antes del tope de la etapa);
//  - último latido 10:00 -> a las 10:09 sigue tomada; a las 10:11 el reloj del CRM (sin llamar a /tomar) la libera;
//  - después /tomar la entrega de nuevo; `intentos` sin cambio; la fila `sesion_muerta` no cuenta;
//  - tras 6 muertes seguidas sigue tomable (nunca ERROR) y salió UN solo aviso de "3 veces" en 2 h; de noche no sale;
//  - un latido tarde (tarjeta soltada) o de otra sesión (tomadaEn distinto) se rechaza con 409.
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
const MIGRACION_NUEVA = "20261208000000_ultimo_latido_tarjeta";

/* ------------------------------------------------------------------ la base (PGlite) y el prisma falso */

const db = await abrirBaseDePruebas();
for (const nombre of fs.readdirSync(CARPETA, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
  try {
    await db.exec(fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8"));
  } catch (fallo) {
    // Algunas migraciones viejas de datos de contactos no corren en PGlite (no tienen que ver con el Tablero): se saltan.
    // La de esta tarea sí tiene que correr.
    if (nombre === MIGRACION_NUEVA) throw new Error(`La migración ${nombre} falló en PGlite: ${fallo.message}`);
    console.log(`(se salta ${nombre}: ${String(fallo.message).slice(0, 80)})`);
  }
}
{
  const [columna] = (await db.query(`SELECT data_type FROM information_schema.columns WHERE table_name = 'TarjetaTablero' AND column_name = 'ultimoLatidoEn'`)).rows;
  assert.equal(columna?.data_type, "timestamp without time zone", "la migración agrega TarjetaTablero.ultimoLatidoEn");
  const texto = fs.readFileSync(path.join(CARPETA, MIGRACION_NUEVA, "migration.sql"), "utf8");
  const sentencias = texto.split("\n").filter((l) => l.trim() && !l.trim().startsWith("--") && !/^(BEGIN|COMMIT);$/.test(l.trim()));
  assert.equal(sentencias.length, 1, "la migración solo trae el ALTER TABLE");
  assert.match(sentencias[0], /^ALTER TABLE "TarjetaTablero" ADD COLUMN (IF NOT EXISTS )?"ultimoLatidoEn" TIMESTAMP\(3\);$/);
  await db.exec(texto); // idempotente: aplicarla otra vez no falla
}
await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES ('ws1', 'Magilus', 'magilus', now(), 'u-dueno');
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Sistemas');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES ('tarea', 'tab1', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "plan") VALUES
    ('k1', 'tab1', 'Mejorar la página de cierre', 'PLAN_APROBADO', 'u-dueno', '2026-12-08 09:00:00', 'tarea', 'aizencrm', 'El plan');
`);

const ajustes = new Map();
const historial = [];
const enviados = [];
const alertas = [];
const COLUMNAS_DE_FECHA = ["trabajoIniciadoEn", "trabajoVenceEn", "ultimoLatidoEn", "actualizadoEn"];

async function leerTarjeta(id) {
  const [fila] = (await db.query(`SELECT c.*, t."nombre" AS "tableroNombre" FROM "TarjetaTablero" c JOIN "TableroInteligente" t ON t."id" = c."tableroId" WHERE c."id" = $1`, [id])).rows;
  if (!fila) return null;
  return { ...fila, tablero: { nombre: fila.tableroNombre, workspaceId: "ws1" } };
}
const cumple = (fila, donde) =>
  Object.entries(donde).every(([clave, valor]) => {
    if (clave === "OR") return valor.some((otro) => cumple(fila, otro));
    const actual = fila[clave];
    if (valor === null) return actual == null;
    if (valor instanceof Date) return actual instanceof Date && actual.getTime() === valor.getTime();
    if (valor && typeof valor === "object" && "gt" in valor) return actual != null && actual > valor.gt;
    return actual === valor;
  });
const SIN_VALOR = Symbol("DbNull");

const falso = {
  $queryRawUnsafe: async (texto, ...valores) => (await db.query(texto, valores)).rows,
  $transaction: async (fn) => fn(falso),
  tableroInteligente: {
    findMany: async () => (await db.query(`SELECT DISTINCT "workspaceId" FROM "TableroInteligente"`)).rows,
    updateMany: async () => ({ count: 1 }),
  },
  historialTarjeta: {
    create: async ({ data }) => historial.push(data),
    findMany: async () => [],
  },
  intentoTarjeta: {
    findMany: async ({ where }) => (await db.query(`SELECT "numero","etapa","categoria","causa","error","accion","cuentaComoIntento" FROM "IntentoTarjeta" WHERE "tarjetaId" = $1 ORDER BY "numero" DESC`, [where.tarjetaId])).rows,
    count: async ({ where }) => Number((await db.query(`SELECT count(*)::int AS n FROM "IntentoTarjeta" WHERE "tarjetaId" = $1`, [where.tarjetaId])).rows[0].n),
    create: async () => ({}),
  },
  tarjetaTablero: {
    findFirst: async ({ where }) => leerTarjeta(where.id),
    findUniqueOrThrow: async ({ where }) => leerTarjeta(where.id),
    updateMany: async ({ where, data }) => {
      const fila = await leerTarjeta(where.id);
      if (!fila || !cumple(fila, where)) return { count: 0 };
      const campos = Object.entries(data);
      const sets = campos.map(([clave], i) => `"${clave}" = $${i + 2}`).join(", ");
      const valores = campos.map(([, v]) => (v === SIN_VALOR ? null : v instanceof Date ? v.toISOString() : v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v));
      await db.query(`UPDATE "TarjetaTablero" SET ${sets} WHERE "id" = $1`, [where.id, ...valores]);
      return { count: 1 };
    },
    findMany: async () =>
      (await db.query(`SELECT "id", "numero", "titulo", "resultado" FROM "TarjetaTablero" WHERE (("resultado"->'sesionesMuertas'->>'seguidas')::int) >= 3 AND "borradoEn" IS NULL AND "estado"::text IN ('APROBADO', 'PLAN_APROBADO', 'PLANEANDO', 'EN_CURSO', 'SUBIENDO')`)).rows,
  },
  appSetting: {
    findUnique: async ({ where }) => (ajustes.has(where.key) ? { value: ajustes.get(where.key) } : null),
    upsert: async ({ where, create, update }) => void ajustes.set(where.key, ajustes.has(where.key) ? update.value : create.value),
  },
  whatsAppChannel: {
    findMany: async () => [{ name: "Admin", phoneNumber: "573009990000" }],
    findFirst: async () => ({ name: "Admin", evolutionInstanceName: "admin-inst" }),
  },
  workspaceMember: { findMany: async () => [] },
};

const mocks = {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull: SIN_VALOR } },
  "@/lib/evolution": { sendEvolutionTextMessageWithReconnect: async (datos) => void enviados.push(datos) },
  "./archivadas": { archivarAlTerminar: async () => {} },
  "@/features/alertas/servicios/alertas": {
    registrarAlerta: async (datos) => void alertas.push(datos),
    marcarSalioPorWhatsApp: async () => {},
    soloUrgentesPrendido: async () => true,
    resolverAlertasPorClave: async () => {},
    barrerAlertasDeTarjetas: async () => {},
    limpiezaUnicaDelCoordinador: async () => {},
    leerResponsableDeSistemas: async () => null,
    cerrarAlertasDeTarjeta: async () => {},
    leerAreasDeTarjetas: async () => new Map(),
  },
};
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", mocks);
const sql = cargar("src/features/tableros-inteligentes/services/sql-trabajador.ts", mocks);
const trabajador = cargar("src/features/tableros-inteligentes/services/trabajador.ts", mocks);
const avisos = cargar("src/features/tableros-inteligentes/services/avisos-al-dueno.ts", mocks);

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}
const min = (texto) => new Date(`2026-12-08T${texto}:00.000Z`);
// Las horas de abajo son UTC; Bogotá = UTC-5 (15:00Z = 10:00 a. m.). Aviso: 9 p. m. a 7 a. m. de Bogotá es silencio.
const contexto = { claveId: "clave1", workspaceId: "ws1", nombre: "Coordinador" };
const tarjeta = async (id = "k1") => leerTarjeta(id);
const intentosDe = async (id = "k1") => (await db.query(`SELECT "categoria","accion","cuentaComoIntento","causa" FROM "IntentoTarjeta" WHERE "tarjetaId" = $1 ORDER BY "numero"`, [id])).rows;
const rechazo = async (promesa) => {
  try {
    await promesa;
  } catch (fallo) {
    return fallo;
  }
  assert.fail("tenía que rechazarse");
};

/* ------------------------------------------------------------------ la regla pura */

await prueba("candadoSinLatido: 10 min desde el último latido (o desde la toma si nunca latió), antes del tope de la etapa", () => {
  const base = { estado: "EN_CURSO", trabajoIniciadoEn: min("14:55"), trabajoVenceEn: min("15:10"), ultimoLatidoEn: min("15:00") };
  assert.equal(reglas.MINUTOS_SIN_LATIDO, 10);
  assert.equal(reglas.MINUTOS_DE_GRACIA_DEL_LATIDO, 10, "el candado y la regla dicen lo mismo");
  assert.equal(reglas.candadoSinLatido(base, min("15:09")), false);
  assert.equal(reglas.candadoSinLatido(base, min("15:10")), true);
  assert.equal(reglas.candadoSinLatido(base, min("15:11")), true);
  // Nunca latió: cuenta desde la toma.
  const sinLatir = { ...base, ultimoLatidoEn: null };
  assert.equal(reglas.candadoSinLatido(sinLatir, min("15:04")), false);
  assert.equal(reglas.candadoSinLatido(sinLatir, min("15:05")), true);
  // Un latido de una toma anterior (más viejo que la toma de ahora) no cuenta.
  assert.equal(reglas.candadoSinLatido({ ...base, ultimoLatidoEn: min("13:00") }, min("15:04")), false);
  // Sin candado o en otra etapa: no.
  assert.equal(reglas.candadoSinLatido({ ...base, trabajoVenceEn: null }, min("16:00")), false);
  assert.equal(reglas.candadoSinLatido({ ...base, estado: "APROBADO" }, min("16:00")), false);
  // Pasado el tope de la etapa (construir = 90 min desde la toma) sigue la regla de siempre, no esta.
  const tarde = { ...base, trabajoIniciadoEn: min("12:00"), ultimoLatidoEn: min("13:25") };
  assert.equal(reglas.candadoSinLatido(tarde, min("13:35")), false, "13:35 ya es el tope: va a ERROR por tiempo_agotado");
  assert.equal(reglas.candadoSinLatido({ ...tarde, ultimoLatidoEn: min("13:15") }, min("13:25")), true);
  // En la nube el tope es de 180 min.
  assert.equal(reglas.candadoSinLatido({ ...tarde, resultado: { construccion: { lugar: "nube" } } }, min("13:35")), true);
});

await prueba("sesion_muerta no cuenta como intento real ni como espera seguida", () => {
  assert.ok(reglas.CATEGORIAS_DE_INTENTO.includes("sesion_muerta"));
  const fila = { categoria: "sesion_muerta", accion: "esperar", cuentaComoIntento: false, causa: "[causa externa] x" };
  assert.equal(reglas.cuentaComoIntentoReal(fila), false);
  assert.equal(reglas.cuentaComoIntentoReal({ categoria: "sesion_muerta", accion: "esperar" }), false, "ni siquiera sin la marca");
  assert.equal(reglas.intentosReales([fila, fila, fila]), 0);
  assert.equal(reglas.esperasSeguidas([fila, fila, fila]), 0);
  assert.equal(reglas.esperasSeguidas([{ categoria: "coordinador_cortado", cuentaComoIntento: false }, fila]), 1);
});

await prueba("debeAvisarSesionesMuertas: desde 3, 1 cada 2 h y nunca de 9 p. m. a 7 a. m.", () => {
  const dia = min("15:00");
  assert.equal(avisos.debeAvisarSesionesMuertas(2, null, dia), false);
  assert.equal(avisos.debeAvisarSesionesMuertas(3, null, dia), true);
  assert.equal(avisos.debeAvisarSesionesMuertas(3, new Date(dia.getTime() - 119 * 60_000), dia), false);
  assert.equal(avisos.debeAvisarSesionesMuertas(3, new Date(dia.getTime() - 120 * 60_000), dia), true);
  assert.equal(avisos.debeAvisarSesionesMuertas(9, null, min("02:00")), false, "9 p. m. en Bogotá");
  assert.equal(avisos.debeAvisarSesionesMuertas(9, null, min("11:59")), false, "6:59 a. m. en Bogotá");
  assert.equal(avisos.debeAvisarSesionesMuertas(9, null, min("12:00")), true, "7:00 a. m. en Bogotá");
  const texto = avisos.textoDelAvisoDeSesionMuerta({ id: "k1", numero: 123, titulo: "Mejorar la página de cierre", seguidas: 3 });
  assert.match(texto, /T-123/);
  assert.match(texto, /sin latido 3 veces seguidas/);
  assert.ok(texto.split("\n").length <= 3);
});

/* ------------------------------------------------------------------ el reloj, punta a punta */

let primera;
await prueba("/tomar entrega la tarjeta con la hora de la toma (tomadaEn)", async () => {
  const r = await trabajador.tomarTarjeta(contexto, {}, min("14:55"));
  assert.equal(r.tarjeta?.id, "k1");
  assert.equal(r.tarjeta.estado, "EN_CURSO");
  assert.equal(r.tarjeta.tomadaEn, min("14:55").toISOString());
  assert.equal(r.tarjeta.intentos, 1);
  primera = r.tarjeta.tomadaEn;
});

await prueba("el latido guarda ultimoLatidoEn y renueva el candado 10 min", async () => {
  const r = await trabajador.accionDelTrabajador(contexto, "k1", "latido", { tomadaEn: primera }, min("15:00"));
  assert.equal(r.ok, true);
  const t = await tarjeta();
  assert.equal(t.ultimoLatidoEn.getTime(), min("15:00").getTime());
  assert.equal(t.trabajoVenceEn.getTime(), min("15:10").getTime());
});

await prueba("último latido 10:00: a las 10:09 sigue tomada; a las 10:11 el reloj la libera sin llamar a /tomar", async () => {
  assert.deepEqual(await trabajador.liberarCandadosSinLatido(min("15:09")), []);
  assert.equal((await tarjeta()).estado, "EN_CURSO");
  const liberadas = await trabajador.liberarCandadosSinLatido(min("15:11"));
  assert.deepEqual(liberadas.map((f) => [f.id, f.antes, f.estado, f.seguidas]), [["k1", "EN_CURSO", "PLAN_APROBADO", 1]]);
  const t = await tarjeta();
  assert.equal(t.estado, "PLAN_APROBADO", "conserva el plan: vuelve a construir, no a planear");
  assert.equal(t.plan, "El plan");
  assert.equal(t.trabajoVenceEn, null);
  assert.equal(t.ultimoLatidoEn, null);
  assert.equal(t.intentos, 0, "intentos sin cambio (como antes de la toma)");
  assert.equal(t.resultado?.error, undefined, "nunca ERROR");
  assert.equal(t.resultado.sesionesMuertas.seguidas, 1);
});

await prueba("queda un registro sesion_muerta que no cuenta, con la marca de causa externa, y la línea del historial", async () => {
  const filas = await intentosDe();
  assert.equal(filas.length, 1);
  assert.deepEqual([filas[0].categoria, filas[0].accion, filas[0].cuentaComoIntento], ["sesion_muerta", "esperar", false]);
  assert.ok(filas[0].causa.includes(reglas.MARCA_DE_CAUSA_EXTERNA));
  assert.equal(reglas.intentosReales(filas), 0);
  const nota = historial.find((h) => h.despues?.nota?.startsWith("sesión muerta"));
  assert.ok(nota, "la línea «sesión muerta: …» está en el historial");
  assert.equal(nota.despues.nota, "sesión muerta: sin latido hace 10 min; vuelve a la fila (no cuenta)");
  assert.equal(nota.quien, "trabajador:reloj-del-crm");
});

await prueba("un latido tarde (tarjeta ya soltada) se rechaza con 409", async () => {
  const fallo = await rechazo(trabajador.accionDelTrabajador(contexto, "k1", "latido", { tomadaEn: primera }, min("15:12")));
  assert.equal(fallo.status, 409);
});

await prueba("después /tomar la entrega de nuevo, y el latido de la sesión vieja (otro tomadaEn) se corta con 409", async () => {
  const r = await trabajador.tomarTarjeta(contexto, {}, min("15:12"));
  assert.equal(r.tarjeta?.id, "k1");
  assert.equal(r.tarjeta.intentos, 1);
  assert.equal(r.tarjeta.tomadaEn, min("15:12").toISOString());
  assert.deepEqual(r.sueltas, [], "el reloj ya la había soltado: /tomar no suelta nada");
  const fallo = await rechazo(trabajador.accionDelTrabajador(contexto, "k1", "latido", { tomadaEn: primera }, min("15:13")));
  assert.equal(fallo.status, 409);
  assert.match(fallo.message, /Otra sesión/);
  const bien = await trabajador.accionDelTrabajador(contexto, "k1", "latido", { tomadaEn: r.tarjeta.tomadaEn }, min("15:14"));
  assert.equal(bien.ok, true);
});

await prueba("/tomar usa la misma regla de 10 min: suelta la que lleva 10 min sin latido y la entrega otra vez", async () => {
  // Latido 15:14 -> sin señal desde las 15:24. A las 15:25 /tomar (sin reloj) la suelta con la regla nueva y la vuelve a tomar.
  const r = await trabajador.tomarTarjeta(contexto, {}, min("15:25"));
  assert.deepEqual(r.sueltas, ["k1"]);
  assert.equal(r.tarjeta?.id, "k1");
  assert.equal(r.tarjeta.intentos, 1);
  assert.equal((await tarjeta()).resultado.sesionesMuertas.seguidas, 2);
  assert.deepEqual(r.vencidas, [], "no pasó a ERROR");
});

await prueba("sin latir nunca: se libera a los 10 min de la toma (15:25 -> 15:35), no antes", async () => {
  assert.deepEqual(await trabajador.liberarCandadosSinLatido(min("15:34")), []);
  const liberadas = await trabajador.liberarCandadosSinLatido(min("15:35"));
  assert.deepEqual(liberadas.map((f) => f.seguidas), [3]);
});

await prueba("tras 6 muertes seguidas sigue tomable (no ERROR), sin intentos gastados y con UN solo aviso de «3 veces» en 2 h", async () => {
  ajustes.set("tablero:avisos-dueno:telefono:ws1", "573001112233");
  // Hasta aquí van 3 muertes: el reloj ya corrió, así que el aviso se revisa en la misma vuelta del cron.
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("15:35")), 1, "3.ª muerte seguida: sale el WhatsApp");
  let ahora = min("15:36");
  for (let muertes = 4; muertes <= 6; muertes += 1) {
    const r = await trabajador.tomarTarjeta(contexto, {}, ahora);
    assert.equal(r.tarjeta?.id, "k1", `la toma número ${muertes} la entrega`);
    ahora = new Date(ahora.getTime() + 10 * 60_000);
    const liberadas = await trabajador.liberarCandadosSinLatido(ahora);
    assert.equal(liberadas[0].seguidas, muertes);
    await avisos.revisarSesionesMuertas("ws1", ahora);
    ahora = new Date(ahora.getTime() + 60_000);
  }
  const t = await tarjeta();
  assert.equal(t.estado, "PLAN_APROBADO", "sigue tomable, no pasó a ERROR");
  assert.equal(t.intentos, 0);
  assert.equal(t.resultado.sesionesMuertas.seguidas, 6);
  const filas = await intentosDe();
  assert.equal(filas.length, 6);
  assert.ok(filas.every((f) => f.categoria === "sesion_muerta" && f.cuentaComoIntento === false));
  assert.equal(reglas.intentosReales(filas), 0);
  assert.equal(reglas.esperasSeguidas(filas.map((f) => ({ cuentaComoIntento: f.cuentaComoIntento, categoria: f.categoria }))), 0);
  const avisosDeMuertes = enviados.filter((m) => /sin latido 3 veces seguidas/.test(m.text));
  assert.equal(avisosDeMuertes.length, 1, "UN solo aviso en 2 h");
  assert.ok(enviados.every((m) => m.phoneNumber === "573001112233"), "siempre al dueño");
  assert.equal(alertas.filter((a) => a.clave === avisos.CLAVE_ALERTA_SESION_MUERTA).length, 1, "y una sola alerta en la página");
  const otra = await trabajador.tomarTarjeta(contexto, {}, ahora);
  assert.equal(otra.tarjeta?.id, "k1", "y /tomar la sigue entregando");
});

await prueba("pasadas 2 h vuelve a avisar (dos veces seguidas el mismo minuto, una sola salida); de noche nunca", async () => {
  const antes = enviados.length;
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("16:30")), 0, "a la 1 h 05 todavía no");
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("17:36")), 1, "a las 2 h sí");
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("17:36")), 0, "ese mismo minuto no se repite");
  ajustes.set("tablero:avisos-dueno:sesion-muerta:ws1", min("01:00").toISOString());
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("03:00")), 0, "10 p. m. en Bogotá: silencio");
  assert.equal(enviados.length, antes + 1);
  ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  ajustes.delete("tablero:avisos-dueno:sesion-muerta:ws1");
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("17:40")), 0, "con los avisos apagados no sale");
  ajustes.delete("tablero:avisos-dueno:activo:ws1");
});

await prueba("una tarjeta que ya pasó a ERROR con 3+ muertes viejas no repite el aviso", async () => {
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'ERROR' WHERE "id" = 'k1'`);
  ajustes.delete("tablero:avisos-dueno:sesion-muerta:ws1");
  assert.equal(await avisos.revisarSesionesMuertas("ws1", min("17:50")), 0);
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'PLAN_APROBADO' WHERE "id" = 'k1'`);
});

await prueba("terminar una etapa bien (subida) deja las muertes seguidas en 0 y conserva el total", async () => {
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'SUBIENDO', "trabajoIniciadoEn" = '2026-12-08 18:00:00', "trabajoVenceEn" = '2026-12-08 18:10:00', "ultimoLatidoEn" = '2026-12-08 18:00:00' WHERE "id" = 'k1'`);
  const r = await trabajador.accionDelTrabajador(contexto, "k1", "subida", { commit: "abc1234", version: "v1", linkCommit: null }, min("18:05"));
  assert.equal(r.ok, true);
  const t = await tarjeta();
  assert.equal(t.estado, "HECHO");
  assert.equal(t.resultado.sesionesMuertas.seguidas, 0);
  assert.equal(t.resultado.sesionesMuertas.total, 6);
});

await prueba("PLANEANDO vuelve a APROBADO y SUBIENDO a SUBIENDO pendiente; la que pasó su tope no se toca (va a ERROR por tiempo)", async () => {
  await db.exec(`
    INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "intentos", "trabajoIniciadoEn", "trabajoVenceEn", "ultimoLatidoEn") VALUES
      ('p1', 'tab1', 'Planeando', 'PLANEANDO', 'u-dueno', now(), 'tarea', 'aizencrm', 1, '2026-12-09 10:00:00', '2026-12-09 10:10:00', '2026-12-09 10:00:00'),
      ('s1', 'tab1', 'Subiendo', 'SUBIENDO', 'u-dueno', now(), 'tarea', 'aizencrm', 1, '2026-12-09 10:00:00', '2026-12-09 10:10:00', '2026-12-09 10:00:00'),
      ('t1', 'tab1', 'Pasó el tope', 'EN_CURSO', 'u-dueno', now(), 'tarea', 'aizencrm', 1, '2026-12-09 08:00:00', '2026-12-09 09:35:00', '2026-12-09 09:25:00')`);
  const liberadas = await trabajador.liberarCandadosSinLatido(new Date("2026-12-09T10:11:00.000Z"));
  assert.deepEqual(liberadas.map((f) => [f.id, f.estado]).sort(), [["p1", "APROBADO"], ["s1", "SUBIENDO"]]);
  const [s1] = (await db.query(`SELECT "estado", "trabajoVenceEn", "intentos" FROM "TarjetaTablero" WHERE "id" = 's1'`)).rows;
  assert.deepEqual([s1.estado, s1.trabajoVenceEn, s1.intentos], ["SUBIENDO", null, 0]);
  // La de t1 (construir tiene 90 min y ya van 3 h) no la suelta este reloj: la regla de siempre la manda a ERROR.
  assert.equal((await tarjeta("t1")).estado, "EN_CURSO");
  // Con la consulta de vencidas de siempre (que /tomar corre después), la que pasó su tope va a ERROR por tiempo agotado,
  // y las filas sesion_muerta de otras tarjetas no cuentan como «esperas seguidas».
  const iso = "2026-12-09T10:11:00.000Z";
  const vencidas = (await db.query(sql.SQL_PASAR_VENCIDAS_A_ERROR, ["ws1", iso, "Se pasó del tiempo", iso, 5])).rows;
  assert.deepEqual(vencidas.map((f) => [f.id, f.estado]), [["t1", "ERROR"]]);
  const [fila] = (await db.query(`SELECT "categoria", "accion", "cuentaComoIntento" FROM "IntentoTarjeta" WHERE "tarjetaId" = 't1'`)).rows;
  assert.deepEqual(fila, { categoria: "tiempo_agotado", accion: "escalar", cuentaComoIntento: true });
  // Y una tarjeta borrada no se toca.
  await db.exec(`UPDATE "TarjetaTablero" SET "borradoEn" = now() WHERE "id" = 'p1'`);
});

console.log(`\n${pruebas} pruebas ok`);
await db.close();
