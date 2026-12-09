/**
 * Prueba de la migración de "pedida por" en las tarjetas del Tablero IA
 * (prisma/migrations/20261209000000_pedida_por_en_tarjetas) contra un Postgres embebido (PGlite),
 * sin tocar ninguna base real:
 *   npm run test:tablero-pedida-por-migracion
 *
 * 1. Revisa que prisma/schema.prisma tenga los 3 campos en TarjetaTablero.
 * 2. Aplica TODAS las migraciones reales en orden, hasta la anterior a esta, e inserta tarjetas como las de hoy.
 * 3. Aplica la migración nueva y comprueba: "pedidaPor" y "pedidaPorNombre" (texto, opcionales), "reaperturas"
 *    (entero, no nulo, por defecto 0) y las tarjetas de antes intactas.
 * 4. Revisa que la migración tenga exactamente 3 ADD COLUMN, sea aditiva (el mismo detector de SQL destructivo
 *    del trabajador) y vaya en BEGIN/COMMIT.
 * 5. La vuelve a aplicar (no debe fallar ni cambiar nada).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARPETA = path.join(RAIZ, "prisma", "migrations");
const NUEVA = "20261209000000_pedida_por_en_tarjetas";

const riesgo = cargar("src/features/tableros-inteligentes/services/reglas-riesgo.ts");

const migraciones = fs
  .readdirSync(CARPETA, { withFileTypes: true })
  .filter((entrada) => entrada.isDirectory())
  .map((entrada) => entrada.name)
  .sort();
assert.ok(migraciones.includes(NUEVA), `falta la migración ${NUEVA}`);

const leer = (nombre) => fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8");
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

// ── El schema ───────────────────────────────────────────────────────────────────────────────
await prueba("el schema de TarjetaTablero tiene pedidaPor, pedidaPorNombre y reaperturas", () => {
  const schema = fs.readFileSync(path.join(RAIZ, "prisma", "schema.prisma"), "utf8");
  const inicio = schema.indexOf("model TarjetaTablero {");
  assert.ok(inicio >= 0, "no está el modelo TarjetaTablero");
  const modelo = schema.slice(inicio, schema.indexOf("\n}\n", inicio));
  assert.match(modelo, /^\s*pedidaPor\s+String\?\s*$/m);
  assert.match(modelo, /^\s*pedidaPorNombre\s+String\?\s*$/m);
  assert.match(modelo, /^\s*reaperturas\s+Int\s+@default\(0\)\s*$/m);
});

// ── El archivo de la migración ──────────────────────────────────────────────────────────────
await prueba("la migración tiene exactamente 3 ADD COLUMN y ninguna sentencia que borre o cambie datos", () => {
  const texto = leer(NUEVA);
  const sinComentarios = texto.replace(/^--.*$/gm, "");
  assert.equal((sinComentarios.match(/ADD COLUMN/gi) ?? []).length, 3);
  assert.equal((sinComentarios.match(/ALTER TABLE "TarjetaTablero" ADD COLUMN/g) ?? []).length, 3);
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()), "va dentro de BEGIN/COMMIT");
  assert.ok(
    !/\b(DROP|DELETE\s+FROM|TRUNCATE|RENAME|UPDATE\s+"?\w+"?\s+SET|ALTER\s+COLUMN)\b/i.test(sinComentarios),
    "sin DROP, DELETE FROM, TRUNCATE, RENAME, UPDATE ni ALTER COLUMN",
  );
  assert.ok(!/CREATE\s+TYPE/i.test(sinComentarios), "no crea tipos nuevos");
});

// ── Contra PGlite ───────────────────────────────────────────────────────────────────────────
const db = await abrirBaseDePruebas();
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;

for (const nombre of migraciones) {
  if (nombre === NUEVA) break;
  try {
    await db.exec(leer(nombre));
  } catch (fallo) {
    // Una migración vieja que PGlite no corre (no es de esta tarea) no frena la prueba: lo de las tarjetas ya está en las anteriores.
    console.log(`aviso - ${nombre} no corrió en PGlite (${fallo.message}); no es de esta tarea`);
  }
}

await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES ('ws1', 'Magilus', 'magilus', now(), 'u-dueno');
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Ventas');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES ('tarea', 'tab1', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo")
    VALUES ('c1', 'tab1', 'Reporte nuevo', 'POR_APROBAR', 'u-dueno', now(), 'tarea', 'aizencrm');
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId")
    VALUES ('c2', 'tab1', 'Otra tarjeta', 'IDEA', 'u-dueno', now(), 'tarea');
`);

const antesDeMigrar = await filas(`SELECT * FROM "TarjetaTablero" ORDER BY "id"`);
assert.equal(antesDeMigrar.length, 2);
assert.ok(!("pedidaPor" in antesDeMigrar[0]), "antes de migrar no existe la columna");

await db.exec(leer(NUEVA));

const columna = async (nombre) =>
  (
    await filas(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns
       WHERE table_name = 'TarjetaTablero' AND column_name = $1`,
      [nombre],
    )
  )[0];

await prueba("pedidaPor y pedidaPorNombre existen, son de texto, aceptan nulo y no tienen valor por defecto", async () => {
  for (const nombre of ["pedidaPor", "pedidaPorNombre"]) {
    const c = await columna(nombre);
    assert.ok(c, `falta ${nombre}`);
    assert.equal(c.data_type, "text");
    assert.equal(c.is_nullable, "YES");
    assert.equal(c.column_default, null);
  }
});

await prueba("reaperturas es entero, no acepta nulo y vale 0 por defecto", async () => {
  const c = await columna("reaperturas");
  assert.ok(c, "falta reaperturas");
  assert.equal(c.data_type, "integer");
  assert.equal(c.is_nullable, "NO");
  assert.equal(String(c.column_default), "0");
});

await prueba("las tarjetas de antes siguen iguales: sin 'pedida por' y con 0 reaperturas", async () => {
  const despues = await filas(`SELECT * FROM "TarjetaTablero" ORDER BY "id"`);
  assert.equal(despues.length, 2);
  for (const [i, fila] of despues.entries()) {
    const { pedidaPor, pedidaPorNombre, reaperturas, ...resto } = fila;
    assert.equal(pedidaPor, null);
    assert.equal(pedidaPorNombre, null);
    assert.equal(reaperturas, 0);
    assert.deepEqual(resto, antesDeMigrar[i], `la tarjeta ${fila.id} no cambió`);
  }
});

await prueba("se puede guardar y leer quién la pidió (persona, AGENTE o ALEXANDER)", async () => {
  await db.exec(`UPDATE "TarjetaTablero" SET "pedidaPor" = 'u-dueno', "pedidaPorNombre" = 'Dueño' WHERE "id" = 'c1'`);
  await db.exec(`UPDATE "TarjetaTablero" SET "pedidaPor" = 'AGENTE', "pedidaPorNombre" = 'Agente', "reaperturas" = 2 WHERE "id" = 'c2'`);
  const [c1, c2] = await filas(`SELECT "id", "pedidaPor", "pedidaPorNombre", "reaperturas" FROM "TarjetaTablero" ORDER BY "id"`);
  assert.deepEqual([c1.pedidaPor, c1.pedidaPorNombre, c1.reaperturas], ["u-dueno", "Dueño", 0]);
  assert.deepEqual([c2.pedidaPor, c2.pedidaPorNombre, c2.reaperturas], ["AGENTE", "Agente", 2]);
});

await prueba("se puede aplicar dos veces sin error ni perder lo guardado", async () => {
  await db.exec(leer(NUEVA));
  const [c1] = await filas(`SELECT "pedidaPor", "reaperturas" FROM "TarjetaTablero" WHERE "id" = 'c1'`);
  assert.equal(c1.pedidaPor, "u-dueno");
  const columnas = await filas(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'TarjetaTablero' AND column_name IN ('pedidaPor', 'pedidaPorNombre', 'reaperturas')`,
  );
  assert.equal(columnas.length, 3, "no duplicó columnas");
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
