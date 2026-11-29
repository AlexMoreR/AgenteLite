/**
 * Prueba de la migración prisma/migrations/20261129010000_consumo_de_claude (T-587, parte 2) contra PGlite:
 *   node scripts/check-consumo-claude-migracion.mjs
 * Aplica las migraciones anteriores, luego la nueva DOS veces sin error, y comprueba las tablas y las claves únicas
 * (idCorrida único por negocio; una sola fila por negocio y hora).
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

const migraciones = fs
  .readdirSync(CARPETA, { withFileTypes: true })
  .filter((entrada) => entrada.isDirectory())
  .map((entrada) => entrada.name)
  .sort();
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

await prueba("se aplica sin error, y dos veces seguidas también", async () => {
  await db.exec(leer(NUEVA));
  await db.exec(leer(NUEVA));
});

await prueba("existen las dos tablas y solo esas son nuevas", async () => {
  const despues = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);
  assert.deepEqual(despues.filter((t) => !tablasAntes.includes(t)).sort(), ["ConsumoClaude", "UsoClaudeHora"]);
});

const consumo = (id, ws, idCorrida) =>
  `INSERT INTO "ConsumoClaude" ("id", "workspaceId", "fecha", "pieza", "paso", "modelo", "ok", "origen", "idCorrida")
   VALUES ('${id}', '${ws}', now(), 'coordinador', 'plan', 'sonnet', true, 'coordinador', '${idCorrida}')`;

await prueba("idCorrida es único por negocio: repetido en el mismo falla, en otro negocio entra", async () => {
  await db.exec(consumo("c1", "ws1", "corrida-1"));
  await assert.rejects(() => db.exec(consumo("c2", "ws1", "corrida-1")), /duplicate|unique/i);
  await db.exec(consumo("c3", "ws2", "corrida-1"));
  const fila = (await filas(`SELECT "intento", "tokensEntrada", "costoUsd", "creadoEn" FROM "ConsumoClaude" WHERE "id" = 'c1'`))[0];
  assert.equal(fila.intento, 1);
  assert.equal(fila.tokensEntrada, 0);
  assert.equal(fila.costoUsd, 0);
  assert.ok(fila.creadoEn);
});

await prueba("el índice (workspaceId, fecha) existe", async () => {
  const indices = (await filas(`SELECT indexname FROM pg_indexes WHERE tablename = 'ConsumoClaude'`)).map((i) => i.indexname);
  assert.ok(indices.includes("ConsumoClaude_workspaceId_fecha_idx"));
});

const uso = (id, ws, hora) => `INSERT INTO "UsoClaudeHora" ("id", "workspaceId", "hora", "sesionPct") VALUES ('${id}', '${ws}', '${hora}', 12.5)`;
await prueba("UsoClaudeHora: una fila por negocio y hora; semanaPct puede faltar", async () => {
  await db.exec(uso("u1", "ws1", "2026-11-29T10"));
  await assert.rejects(() => db.exec(uso("u2", "ws1", "2026-11-29T10")), /duplicate|unique/i);
  await db.exec(uso("u3", "ws1", "2026-11-29T11"));
  await db.exec(uso("u4", "ws2", "2026-11-29T10"));
  assert.equal((await filas(`SELECT "semanaPct" FROM "UsoClaudeHora" WHERE "id" = 'u1'`))[0].semanaPct, null);
});

await prueba("aplicarla otra vez no pierde filas", async () => {
  await db.exec(leer(NUEVA));
  assert.equal((await filas(`SELECT 1 FROM "ConsumoClaude"`)).length, 2);
  assert.equal((await filas(`SELECT 1 FROM "UsoClaudeHora"`)).length, 3);
});

await prueba("la migración es solo aditiva, va dentro de BEGIN/COMMIT y no tiene llaves foráneas", async () => {
  const texto = leer(NUEVA);
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()));
  const sinComentarios = texto.replace(/^--.*$/gm, "");
  assert.ok(!/\b(DROP|DELETE\s+FROM|TRUNCATE|RENAME|ALTER|UPDATE)\b/i.test(sinComentarios));
  assert.ok(!/FOREIGN KEY|REFERENCES/i.test(sinComentarios));
  for (const sentencia of sinComentarios.split(";").map((s) => s.trim()).filter((s) => /^CREATE/i.test(s))) {
    assert.match(sentencia, /IF NOT EXISTS/i, `sin guarda: ${sentencia.slice(0, 60)}`);
  }
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
