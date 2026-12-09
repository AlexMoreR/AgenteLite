/**
 * Prueba de la migración de "quién pidió" la tarjeta del Tablero IA
 * (prisma/migrations/20261209000000_pedida_por_en_tarjetas) contra un Postgres embebido (PGlite),
 * sin tocar ninguna base real:
 *   npm run test:tablero-pedida-por-migracion
 *
 * 1. El schema tiene los 3 campos nuevos en TarjetaTablero.
 * 2. Aplica TODAS las migraciones reales hasta la anterior, con tarjetas como las de hoy.
 * 3. Aplica la nueva: 3 columnas (pedidaPor y pedidaPorNombre de texto y opcionales; reaperturas entera, NOT NULL, 0).
 * 4. Revisa que sea aditiva (exactamente 3 ADD COLUMN, sin DROP/UPDATE/DELETE/ALTER COLUMN) y vaya en BEGIN/COMMIT.
 * 5. La vuelve a aplicar (no debe fallar).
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
const sinComentarios = (texto) => texto.replace(/^--.*$/gm, "");
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("el schema tiene los 3 campos nuevos en TarjetaTablero", async () => {
  const schema = fs.readFileSync(path.join(RAIZ, "prisma", "schema.prisma"), "utf8");
  const inicio = schema.indexOf("model TarjetaTablero {");
  assert.ok(inicio >= 0, "falta el modelo TarjetaTablero");
  const modelo = schema.slice(inicio, schema.indexOf("\n}", inicio));
  assert.match(modelo, /^\s*pedidaPor\s+String\?\s*$/m);
  assert.match(modelo, /^\s*pedidaPorNombre\s+String\?\s*$/m);
  assert.match(modelo, /^\s*reaperturas\s+Int\s+@default\(0\)\s*$/m);
});

await prueba("la migración es solo aditiva: exactamente 3 ADD COLUMN, sin borrar ni cambiar datos", async () => {
  const texto = leer(NUEVA);
  const codigo = sinComentarios(texto);
  assert.equal((codigo.match(/ADD COLUMN/gi) ?? []).length, 3, "exactamente 3 ADD COLUMN");
  assert.equal((codigo.match(/ALTER TABLE "TarjetaTablero"/g) ?? []).length, 3, "3 ALTER TABLE sobre TarjetaTablero");
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(!/\b(DROP|DELETE\s+FROM|TRUNCATE|RENAME|ALTER\s+COLUMN|UPDATE\s+"?\w+"?\s+SET)\b/i.test(codigo), "sin DROP, DELETE, TRUNCATE, RENAME, ALTER COLUMN ni UPDATE");
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()), "va dentro de BEGIN/COMMIT");
});

const db = await abrirBaseDePruebas();
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;

for (const nombre of migraciones) {
  if (nombre === NUEVA) break;
  const sql = leer(nombre);
  try {
    await db.exec(sql);
  } catch (fallo) {
    // Algunas migraciones de datos de otras partes (p. ej. contactos) no corren en PGlite y no tienen que ver con
    // las tarjetas: se avisan y se siguen. Si la que falla toca TarjetaTablero, sí se para.
    if (/TarjetaTablero/.test(sql)) throw new Error(`La migración ${nombre} falló en PGlite: ${fallo.message}`);
    console.warn(`aviso - ${nombre} no corre en PGlite (${fallo.message}); no toca TarjetaTablero, se sigue`);
  }
}

await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES ('ws1', 'Magilus', 'magilus', now(), 'u-dueno');
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Ventas');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES ('tarea', 'tab1', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId")
    VALUES ('c1', 'tab1', 'Reporte nuevo', 'POR_APROBAR', 'u-dueno', now(), 'tarea');
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId")
    VALUES ('c2', 'tab1', 'Otra tarjeta', 'IDEA', 'u-dueno', now(), 'tarea');
`);
const antesDeMigrar = await filas(`SELECT * FROM "TarjetaTablero" ORDER BY "id"`);
assert.equal(antesDeMigrar.length, 2);
assert.ok(!("pedidaPor" in antesDeMigrar[0]), "antes de migrar no existe la columna");

await db.exec(leer(NUEVA));

await prueba("las columnas existen con su tipo, si aceptan vacío y su valor por defecto", async () => {
  const columnas = await filas(
    `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
     WHERE table_name = 'TarjetaTablero' AND column_name IN ('pedidaPor', 'pedidaPorNombre', 'reaperturas') ORDER BY column_name`,
  );
  assert.deepEqual(columnas.map((c) => c.column_name), ["pedidaPor", "pedidaPorNombre", "reaperturas"]);
  const [pedidaPor, pedidaPorNombre, reaperturas] = columnas;
  assert.equal(pedidaPor.data_type, "text");
  assert.equal(pedidaPor.is_nullable, "YES");
  assert.equal(pedidaPorNombre.data_type, "text");
  assert.equal(pedidaPorNombre.is_nullable, "YES");
  assert.equal(reaperturas.data_type, "integer");
  assert.equal(reaperturas.is_nullable, "NO");
  assert.equal(String(reaperturas.column_default), "0");
});

await prueba("las tarjetas de antes siguen iguales, sin pedida por y con 0 reaperturas", async () => {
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
  await db.exec(`UPDATE "TarjetaTablero" SET "pedidaPor" = 'AGENTE', "pedidaPorNombre" = 'Agente' WHERE "id" = 'c1'`);
  const [tarjeta] = await filas(`SELECT "pedidaPor", "pedidaPorNombre" FROM "TarjetaTablero" WHERE "id" = 'c1'`);
  assert.equal(tarjeta.pedidaPor, "AGENTE");
  assert.equal(tarjeta.pedidaPorNombre, "Agente");
});

await prueba("se puede aplicar dos veces sin error ni perder lo guardado", async () => {
  await db.exec(leer(NUEVA));
  const [tarjeta] = await filas(`SELECT "pedidaPor" FROM "TarjetaTablero" WHERE "id" = 'c1'`);
  assert.equal(tarjeta.pedidaPor, "AGENTE");
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
