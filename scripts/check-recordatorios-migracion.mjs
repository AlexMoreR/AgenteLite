/**
 * Prueba de la migración prisma/migrations/20261209000000_recordatorios_del_equipo contra PGlite:
 *   node scripts/check-recordatorios-migracion.mjs
 * Aplica las migraciones anteriores, luego la nueva DOS veces seguidas sin error, y comprueba que el SQL solo tenga
 * CREATE TABLE / CREATE INDEX con IF NOT EXISTS y que schema.prisma tenga `model Recordatorio` con las mismas columnas.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARPETA = path.join(RAIZ, "prisma", "migrations");
const NUEVA = "20261209000000_recordatorios_del_equipo";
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

// La migración nueva no depende de ninguna anterior. Las anteriores se aplican para comprobar que no choca con
// nada; si alguna no corre en PGlite (p. ej. 20261206 usa una tabla que PGlite no tiene) se avisa y se sigue.
for (const nombre of migraciones) {
  if (nombre >= NUEVA) continue;
  try {
    await db.exec(leer(nombre));
  } catch (fallo) {
    console.log(`aviso - ${nombre} no corrió en PGlite (${fallo.message}); no es de esta tarea`);
  }
}
const tablasAntes = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);

await prueba("se aplica sin error, y dos veces seguidas también", async () => {
  await db.exec(leer(NUEVA));
  await db.exec(leer(NUEVA));
});

await prueba("solo hay una tabla nueva: Recordatorio", async () => {
  const despues = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);
  assert.deepEqual(despues.filter((t) => !tablasAntes.includes(t)), ["Recordatorio"]);
});

const COLUMNAS = {
  id: "text", workspaceId: "text", paraUserId: "text", creadoPorUserId: "text", texto: "text",
  fechaHora: "timestamp without time zone", hechoEn: "timestamp without time zone", hechoPorUserId: "text",
  aviso: "text", avisoMotivo: "text", intentos: "integer", avisadoEn: "timestamp without time zone",
  borradoEn: "timestamp without time zone", creadoEn: "timestamp without time zone", actualizadoEn: "timestamp without time zone",
};

await prueba("las columnas son las pedidas, con sus tipos", async () => {
  const reales = await filas(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'Recordatorio'`);
  assert.deepEqual(Object.fromEntries(reales.map((c) => [c.column_name, c.data_type])), COLUMNAS);
});

await prueba("los valores por omisión: aviso PENDIENTE, intentos 0, creadoEn ahora; lo opcional queda nulo", async () => {
  await db.exec(`INSERT INTO "Recordatorio" ("id", "workspaceId", "paraUserId", "creadoPorUserId", "texto", "fechaHora", "actualizadoEn")
                 VALUES ('r1', 'ws1', 'u1', 'u2', 'llamar', '2026-12-10 20:30:00', now())`);
  const fila = (await filas(`SELECT * FROM "Recordatorio" WHERE "id" = 'r1'`))[0];
  assert.equal(fila.aviso, "PENDIENTE");
  assert.equal(fila.intentos, 0);
  assert.ok(fila.creadoEn);
  for (const nulo of ["hechoEn", "hechoPorUserId", "avisoMotivo", "avisadoEn", "borradoEn"]) assert.equal(fila[nulo], null, nulo);
  await assert.rejects(() => db.exec(`INSERT INTO "Recordatorio" ("id") VALUES ('r2')`), /null value|not-null/i);
});

await prueba("existen los dos índices y la llave primaria", async () => {
  const indices = (await filas(`SELECT indexname FROM pg_indexes WHERE tablename = 'Recordatorio'`)).map((i) => i.indexname);
  assert.ok(indices.includes("Recordatorio_workspaceId_paraUserId_fechaHora_idx"));
  assert.ok(indices.includes("Recordatorio_aviso_fechaHora_idx"));
  assert.ok(indices.includes("Recordatorio_pkey"));
  await assert.rejects(() => db.exec(`INSERT INTO "Recordatorio" ("id", "workspaceId", "paraUserId", "creadoPorUserId", "texto", "fechaHora", "actualizadoEn")
                 VALUES ('r1', 'ws1', 'u1', 'u2', 'repetido', now(), now())`), /duplicate|unique/i);
});

await prueba("aplicarla otra vez no pierde filas", async () => {
  await db.exec(leer(NUEVA));
  assert.equal((await filas(`SELECT 1 FROM "Recordatorio"`)).length, 1);
});

await prueba("el SQL solo tiene CREATE TABLE / CREATE INDEX con IF NOT EXISTS, va en BEGIN/COMMIT y sin llaves foráneas", async () => {
  const texto = leer(NUEVA);
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()));
  const sinComentarios = texto.replace(/^--.*$/gm, "");
  assert.ok(!/\b(DROP|DELETE\s+FROM|TRUNCATE|RENAME|ALTER|UPDATE|INSERT)\b/i.test(sinComentarios));
  assert.ok(!/FOREIGN KEY|REFERENCES/i.test(sinComentarios));
  const sentencias = sinComentarios.split(";").map((s) => s.trim()).filter(Boolean).filter((s) => !/^(BEGIN|COMMIT)$/i.test(s));
  assert.equal(sentencias.length, 3);
  for (const sentencia of sentencias) {
    assert.match(sentencia, /^CREATE (TABLE|INDEX) IF NOT EXISTS/i, `no es un CREATE con guarda: ${sentencia.slice(0, 60)}`);
  }
});

await prueba("schema.prisma tiene model Recordatorio con las mismas columnas y los dos índices", async () => {
  const esquema = fs.readFileSync(path.join(RAIZ, "prisma", "schema.prisma"), "utf8");
  const bloque = /^model Recordatorio \{([\s\S]*?)^\}/m.exec(esquema);
  assert.ok(bloque, "falta model Recordatorio en schema.prisma");
  const lineas = bloque[1].split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("///"));
  const campos = lineas.filter((l) => !l.startsWith("@@")).map((l) => l.split(/\s+/)[0]);
  assert.deepEqual([...campos].sort(), Object.keys(COLUMNAS).sort());
  const opcional = (campo) => lineas.find((l) => l.startsWith(`${campo} `)).split(/\s+/)[1].endsWith("?");
  for (const [campo, tipo] of Object.entries(COLUMNAS)) {
    const tipoPrisma = lineas.find((l) => l.startsWith(`${campo} `)).split(/\s+/)[1].replace("?", "");
    assert.equal(tipoPrisma, tipo === "integer" ? "Int" : tipo === "text" ? "String" : "DateTime", campo);
  }
  assert.deepEqual(
    ["hechoEn", "hechoPorUserId", "avisoMotivo", "avisadoEn", "borradoEn"].every(opcional) && !["id", "texto", "aviso", "fechaHora"].some(opcional),
    true,
  );
  assert.ok(lineas.includes("@@index([workspaceId, paraUserId, fechaHora])"));
  assert.ok(lineas.includes("@@index([aviso, fechaHora])"));
  assert.ok(!/@relation/.test(bloque[1]), "no lleva relaciones");
  assert.ok(lineas.some((l) => /^aviso\s+String\s+@default\("PENDIENTE"\)/.test(l)));
  assert.ok(lineas.some((l) => /^intentos\s+Int\s+@default\(0\)/.test(l)));
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
