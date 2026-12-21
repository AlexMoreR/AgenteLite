/**
 * Prueba del atributo Color de los productos (issue #61):
 *   npm run test:producto-colores
 *
 * Aplica la migración nueva (prisma/migrations/20261220120000_producto_colores) sobre una tabla Product mínima,
 * comprueba la tabla, el nombre único por producto, el borrado en cascada, que sea solo aditiva, y
 * las funciones puras de src/lib/colores-de-producto.ts (buscar el color elegido, limpiar repetidos).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CARPETA = path.join(RAIZ, "prisma", "migrations");
const NUEVA = "20261220120000_producto_colores";

const riesgo = cargar("src/features/tableros-inteligentes/services/reglas-riesgo.ts");
const colores = cargar("src/lib/colores-de-producto.ts", { "@/lib/prisma": { prisma: {} } });

const migraciones = fs
  .readdirSync(CARPETA, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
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
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;

// Solo hace falta la tabla Product a la que apunta la llave: se crea mínima, sin aplicar todo el historial.
await db.exec(`CREATE TABLE "Product" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL)`);
const tablasAntes = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);
await db.exec(leer(NUEVA));

await prueba("la tabla existe y solo el nombre y el producto son obligatorios (la foto es opcional)", async () => {
  const columnas = await filas(`SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'ProductColor'`);
  const porNombre = Object.fromEntries(columnas.map((c) => [c.column_name, c.is_nullable]));
  for (const c of ["id", "productId", "name", "sortOrder", "createdAt", "updatedAt"]) assert.equal(porNombre[c], "NO", c);
  assert.equal(porNombre.imageUrl, "YES");
});

await prueba("el nombre es único por producto y se borra con el producto", async () => {
  await db.exec(`INSERT INTO "Product" ("id","name") VALUES ('p1','Combo')`);
  const color = (id, nombre, foto) =>
    `INSERT INTO "ProductColor" ("id","productId","name","imageUrl","updatedAt") VALUES ('${id}','p1','${nombre}',${foto ? `'${foto}'` : "NULL"},now())`;
  await db.exec(color("c1", "Negro", "/uploads/negro.jpg"));
  await db.exec(color("c2", "Lila", null));
  await assert.rejects(() => db.exec(color("c3", "Negro", null)), /duplicate|unique/i);
  assert.equal((await filas(`SELECT 1 FROM "ProductColor"`)).length, 2);
  await db.exec(`DELETE FROM "Product" WHERE "id" = 'p1'`);
  assert.equal((await filas(`SELECT 1 FROM "ProductColor"`)).length, 0);
});

await prueba("se puede aplicar dos veces y solo agrega la tabla nueva", async () => {
  await db.exec(leer(NUEVA));
  const despues = (await filas(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((t) => t.table_name);
  assert.deepEqual(despues.filter((t) => !tablasAntes.includes(t)), ["ProductColor"]);
});

await prueba("la migración es solo aditiva", async () => {
  const texto = leer(NUEVA);
  assert.deepEqual(riesgo.destructivoDelSql(texto), []);
  assert.ok(/^\s*BEGIN;/m.test(texto) && /COMMIT;\s*$/.test(texto.trim()));
});

await prueba("el color elegido se encuentra dentro de lo que escribe la clienta", () => {
  const lista = [
    { nombre: "Negro", foto: "/n.jpg" },
    { nombre: "Lila", foto: null },
    { nombre: "Palo de rosa", foto: "/r.jpg" },
    { nombre: "Rosa", foto: "/x.jpg" },
  ];
  assert.equal(colores.buscarColorEnTexto(lista, "La quiero en PALO DE ROSA porfa").nombre, "Palo de rosa");
  assert.equal(colores.buscarColorEnTexto(lista, "me gusta el negro!").nombre, "Negro");
  assert.equal(colores.buscarColorEnTexto(lista, "en rosa").nombre, "Rosa");
  assert.equal(colores.buscarColorEnTexto(lista, "azul"), null);
  assert.equal(colores.buscarColorEnTexto(lista, ""), null);
});

await prueba("limpiar quita vacíos y repetidos sin importar mayúsculas ni tildes", () => {
  const limpios = colores.limpiarColores([
    { nombre: "  Negro ", foto: "" },
    { nombre: "negro", foto: "/otra.jpg" },
    { nombre: "", foto: null },
    { nombre: "Crème", foto: "/c.jpg" },
    { nombre: "creme", foto: null },
  ]);
  assert.deepEqual(limpios.map((c) => c.nombre), ["Negro", "Crème"]);
  assert.equal(limpios[0].foto, null);
});

await prueba("el combo de camillas lleva los cuatro colores pedidos", () => {
  assert.equal(colores.CODIGO_COMBO_CAMILLAS, "CMB005");
  assert.deepEqual([...colores.COLORES_DEL_COMBO_CAMILLAS], ["Negro", "Lila", "Palo de rosa", "Crema"]);
});

console.log(`\n${pruebas} pruebas pasaron`);
await db.close();
