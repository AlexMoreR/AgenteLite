/**
 * Prueba de la migración de "quién pidió la tarjeta" del Tablero IA
 * (prisma/migrations/20261209000000_pedida_por_en_tarjetas) contra un Postgres embebido (PGlite),
 * sin tocar ninguna base real:
 *   npm run test:tablero-pedida-por-migracion
 *
 * 1. Revisa que prisma/schema.prisma tenga los 3 campos nuevos en TarjetaTablero.
 * 2. Arma una tabla de tarjetas mínima con tarjetas como las de hoy.
 * 3. Aplica la migración nueva y comprueba las 3 columnas, las tarjetas de antes intactas y la migración repetible.
 * 4. Revisa que sea aditiva: exactamente 3 ADD COLUMN, dentro de BEGIN/COMMIT y sin sentencias que borren o cambien datos.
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

await prueba("el schema de Prisma tiene los 3 campos en TarjetaTablero", async () => {
  const schema = fs.readFileSync(path.join(RAIZ, "prisma", "schema.prisma"), "utf8");
  const modelo = schema.match(/model TarjetaTablero \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(modelo, "no se encontró el modelo TarjetaTablero");
  assert.match(modelo, /^\s*pedidaPor\s+String\?\s*$/m);
  assert.match(modelo, /^\s*pedidaPorNombre\s+String\?\s*$/m);
  assert.match(modelo, /^\s*reaperturas\s+Int\s+@default\(0\)\s*$/m);
});

await prueba("la migración es solo aditiva: exactamente 3 ADD COLUMN y nada que borre o cambie datos", async () => {
  const texto = leer(NUEVA);
  const sinComentarios = texto.replace(/^--.*$/gm, "");
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()), "va dentro de BEGIN/COMMIT");
  assert.equal((sinComentarios.match(/ADD COLUMN/g) ?? []).length, 3);
  assert.equal((sinComentarios.match(/ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS/g) ?? []).length, 3);
  assert.ok(!/\b(DROP|DELETE\s+FROM|TRUNCATE|RENAME|ALTER\s+COLUMN|UPDATE\s+"?\w+"?\s+SET)\b/i.test(sinComentarios), "sin DROP, DELETE, TRUNCATE, RENAME, ALTER COLUMN ni UPDATE");
  assert.ok(!/CREATE TYPE/i.test(sinComentarios), "no crea tipos nuevos");
});

const db = await abrirBaseDePruebas();
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;

// Las migraciones de los últimos días no corren enteras en PGlite (una de ellas usa una tabla que PGlite no arma), así que
// esta prueba crea la tabla de tarjetas mínima, como la dejaron las migraciones de antes, y aplica solo la nueva.
await db.exec(`
  CREATE TABLE "TarjetaTablero" (
    "id" TEXT PRIMARY KEY,
    "titulo" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "creadoPor" TEXT NOT NULL,
    "responsableId" TEXT
  );
  INSERT INTO "TarjetaTablero" ("id", "titulo", "estado", "creadoPor") VALUES ('c1', 'Reporte nuevo', 'POR_APROBAR', 'u-dueno');
  INSERT INTO "TarjetaTablero" ("id", "titulo", "estado", "creadoPor", "responsableId") VALUES ('c2', 'Otra tarjeta', 'IDEA', 'u-dueno', 'u-x');
`);
const antesDeMigrar = await filas(`SELECT * FROM "TarjetaTablero" ORDER BY "id"`);
assert.equal(antesDeMigrar.length, 2);
assert.ok(!("pedidaPor" in antesDeMigrar[0]), "antes de migrar no existe la columna");

await db.exec(leer(NUEVA));

await prueba("pedidaPor y pedidaPorNombre son texto que acepta vacío; reaperturas es entero obligatorio con 0", async () => {
  const columnas = await filas(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
     WHERE table_name = 'TarjetaTablero' AND column_name IN ('pedidaPor', 'pedidaPorNombre', 'reaperturas')`,
  );
  const por = Object.fromEntries(columnas.map((c) => [c.column_name, c]));
  assert.equal(columnas.length, 3);
  for (const nombre of ["pedidaPor", "pedidaPorNombre"]) {
    assert.equal(por[nombre].data_type, "text");
    assert.equal(por[nombre].is_nullable, "YES");
    assert.equal(por[nombre].column_default, null);
  }
  assert.equal(por.reaperturas.data_type, "integer");
  assert.equal(por.reaperturas.is_nullable, "NO");
  assert.equal(String(por.reaperturas.column_default), "0");
});

await prueba("las tarjetas de antes siguen iguales: sin pedida por y con 0 reaperturas", async () => {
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

await prueba("se puede guardar y leer quién la pidió", async () => {
  await db.exec(`UPDATE "TarjetaTablero" SET "pedidaPor" = 'ALEXANDER', "pedidaPorNombre" = 'Alexander', "reaperturas" = 1 WHERE "id" = 'c1'`);
  const [tarjeta] = await filas(`SELECT "pedidaPor", "pedidaPorNombre", "reaperturas" FROM "TarjetaTablero" WHERE "id" = 'c1'`);
  assert.deepEqual(tarjeta, { pedidaPor: "ALEXANDER", pedidaPorNombre: "Alexander", reaperturas: 1 });
});

await prueba("se puede aplicar dos veces sin error ni perder lo guardado", async () => {
  await db.exec(leer(NUEVA));
  const [tarjeta] = await filas(`SELECT "pedidaPor", "reaperturas" FROM "TarjetaTablero" WHERE "id" = 'c1'`);
  assert.equal(tarjeta.pedidaPor, "ALEXANDER");
  assert.equal(tarjeta.reaperturas, 1);
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
