/**
 * Prueba de la migración del consumo de Claude (prisma/migrations/20261129010000_consumo_de_claude) contra un
 * Postgres embebido (PGlite), sin tocar ninguna base real:
 *   npm run test:consumo-claude-migracion
 * Aplica las migraciones anteriores, luego la nueva DOS veces, y comprueba las tablas y las claves únicas.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARPETA = path.join(RAIZ, "prisma", "migrations");
const NUEVA = "20261129010000_consumo_de_claude";

const riesgo = cargar("src/features/tableros-inteligentes/services/reglas-riesgo.ts");
const migraciones = fs.readdirSync(CARPETA, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
assert.ok(migraciones.includes(NUEVA), `falta la migración ${NUEVA}`);

const leer = (nombre) => fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8");
const db = await abrirBaseDePruebas();
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}
const filas = async (texto) => (await db.query(texto)).rows;

for (const nombre of migraciones) {
  if (nombre >= NUEVA) continue;
  try {
    await db.exec(leer(nombre));
  } catch (fallo) {
    throw new Error(`La migración ${nombre} falló en PGlite: ${fallo.message}`);
  }
}
const tablasAntes = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);

await db.exec(leer(NUEVA));

const consumo = (id, idCorrida) =>
  `INSERT INTO "ConsumoClaude" ("id", "workspaceId", "fecha", "pieza", "paso", "ok", "idCorrida") VALUES ('${id}', 'ws1', now(), 'coordinador', 'plan', true, '${idCorrida}')`;
const uso = (id, ws, hora) => `INSERT INTO "UsoClaudeHora" ("id", "workspaceId", "hora", "sesionPct") VALUES ('${id}', '${ws}', '${hora}', 12.5)`;

await prueba("las dos tablas existen y los valores por defecto funcionan", async () => {
  await db.exec(consumo("c1", "corrida-1"));
  const [f] = await filas(`SELECT "intento", "modelo", "origen", "tokensEntrada", "costoUsd", "segundos", "tarjetaId" FROM "ConsumoClaude"`);
  assert.deepEqual([f.intento, f.modelo, f.origen, f.tokensEntrada, f.costoUsd, f.segundos, f.tarjetaId], [1, "", "coordinador", 0, 0, 0, null]);
  await db.exec(uso("u1", "ws1", "2026-11-29T10"));
  const [u] = await filas(`SELECT "semanaPct" FROM "UsoClaudeHora"`);
  assert.equal(u.semanaPct, null);
});

await prueba("el mismo idCorrida, o el mismo (workspaceId, hora), falla por clave única", async () => {
  await assert.rejects(db.exec(consumo("c2", "corrida-1")), /duplicate key|unique/i);
  await db.exec(consumo("c3", "corrida-3"));
  await assert.rejects(db.exec(uso("u2", "ws1", "2026-11-29T10")), /duplicate key|unique/i);
  await db.exec(uso("u3", "ws2", "2026-11-29T10"));
  await db.exec(uso("u4", "ws1", "2026-11-29T11"));
});

await prueba("existe el índice (workspaceId, fecha)", async () => {
  const idx = await filas(`SELECT indexname FROM pg_indexes WHERE tablename = 'ConsumoClaude'`);
  assert.ok(idx.some((i) => i.indexname === "ConsumoClaude_workspaceId_fecha_idx"));
});

await prueba("se puede aplicar dos veces sin error ni perder filas", async () => {
  await db.exec(leer(NUEVA));
  assert.equal((await filas(`SELECT 1 FROM "ConsumoClaude"`)).length, 2);
  assert.equal((await filas(`SELECT 1 FROM "UsoClaudeHora"`)).length, 3);
});

await prueba("solo agrega dos tablas y es aditiva dentro de BEGIN/COMMIT", async () => {
  const despues = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);
  assert.deepEqual(despues.filter((t) => !tablasAntes.includes(t)).sort(), ["ConsumoClaude", "UsoClaudeHora"]);
  const texto = leer(NUEVA);
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()));
  assert.ok(!/\b(DROP|DELETE|UPDATE|RENAME|TRUNCATE|ALTER)\b/i.test(texto.replace(/^--.*$/gm, "")));
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
