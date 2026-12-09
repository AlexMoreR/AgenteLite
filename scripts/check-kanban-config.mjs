// Pruebas de src/lib/kanban-config.ts (configuracion del Kanban y equipo fuera del Kanban).
// Correr: npm run test:kanban-config
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";

const requireBase = createRequire(import.meta.url);

// Base falsa en memoria: solo AppSetting.
const guardado = new Map();
const prisma = {
  appSetting: {
    findUnique: async ({ where }) => (guardado.has(where.key) ? { key: where.key, value: guardado.get(where.key) } : null),
    upsert: async ({ where, create, update }) => {
      guardado.set(where.key, guardado.has(where.key) ? update.value : create.value);
      return {};
    },
  },
};

function cargar(relativo) {
  const sourcePath = path.resolve(relativo);
  const transpiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  });
  const mod = { exports: {} };
  const requerir = (id) => {
    if (id === "@/lib/prisma") return { prisma };
    if (id.startsWith("@/")) {
      const base = path.resolve("src", id.slice(2));
      const archivo = [".ts", ".tsx", "/index.ts"].map((e) => base + e).find((f) => fs.existsSync(f));
      return cargar(path.relative(process.cwd(), archivo ?? base));
    }
    return requireBase(id);
  };
  new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText)(
    mod.exports,
    requerir,
    mod,
    sourcePath,
    path.dirname(sourcePath),
  );
  return mod.exports;
}

const {
  configPorDefecto,
  normalizarConfig,
  elegirTablero,
  normalizarTelefono,
  idsExcluidos,
  leerKanbanConfig,
  guardarKanbanConfig,
  decidirGuardado,
  claveDeKanbanConfig,
} = cargar("src/lib/kanban-config.ts");

const ETAPAS = ["NUEVO", "CALIFICADO", "PROPUESTA", "NEGOCIACION", "GANADO", "PERDIDO"];

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("normalizarTelefono: +57, espacios y guiones dan las mismas variantes", () => {
  const esperado = ["3001234567", "573001234567"];
  assert.deepEqual(normalizarTelefono("+57 300-123-4567"), esperado);
  assert.deepEqual(normalizarTelefono("3001234567"), esperado);
  assert.deepEqual(normalizarTelefono("573001234567"), esperado);
  assert.deepEqual(normalizarTelefono("abc"), []);
  assert.deepEqual(normalizarTelefono(null), []);
});

const contactos = [
  { id: "maria", phoneNumber: "573001112222" },
  { id: "magilus", phoneNumber: "3009998888" },
  { id: "cliente", phoneNumber: "3105556666" },
];
const internos = { equipoIds: ["maria"] };

await prueba("exclusion por etiqueta EQUIPO (prendida por defecto) y apagada", () => {
  const config = configPorDefecto();
  assert.equal(config.excluirEtiquetaEquipo, true);
  assert.deepEqual([...idsExcluidos({ internos, config, contactos })], ["maria"]);
  const apagada = { ...config, excluirEtiquetaEquipo: false };
  assert.equal(idsExcluidos({ internos, config: apagada, contactos }).size, 0);
});

await prueba("exclusion por numero (con y sin 57) y al quitarlo el contacto vuelve", () => {
  const config = { ...configPorDefecto(), numerosExcluidos: ["+57 300-999-8888"] };
  const fuera = idsExcluidos({ internos, config, contactos });
  assert.deepEqual([...fuera].sort(), ["magilus", "maria"]);
  const sin = { ...config, numerosExcluidos: [] };
  assert.equal(idsExcluidos({ internos, config: sin, contactos }).has("magilus"), false);
});

await prueba("si 'internos' fallo (null) se sigue sin esa parte", () => {
  const fuera = idsExcluidos({ internos: null, config: configPorDefecto(), contactos });
  assert.equal(fuera.size, 0);
});

await prueba("normalizarConfig deja siempre el tablero Ventas con las 6 etapas", () => {
  for (const basura of [null, undefined, 5, "x", [], {}, { tableros: "no" }, { tableros: [null, 3, {}] }, { tableros: [{ id: "otro", nombre: "Otro" }] }]) {
    const c = normalizarConfig(basura);
    assert.equal(c.tableros[0].id, "ventas");
    assert.equal(c.tableros[0].nombre, "Ventas");
    assert.deepEqual(c.tableros[0].columnas.map((x) => x.stage), ETAPAS);
    assert.equal(c.excluirEtiquetaEquipo, true);
  }
  // Intentar quitar Ventas, o dejarle etapas incompletas, se corrige.
  const c = normalizarConfig({
    tableros: [{ id: "ventas", nombre: "Ventas", columnas: [{ stage: "GANADO", nombre: "Cerrados", oculta: true }, { stage: "XX" }] }],
  });
  assert.deepEqual(c.tableros[0].columnas.map((x) => x.stage), ETAPAS);
  assert.equal(c.tableros[0].columnas[4].nombre, "Cerrados");
  assert.equal(c.tableros[0].columnas[4].oculta, true);
  assert.equal(c.tableros[0].columnas[0].nombre, "Nuevo");
});

await prueba("normalizarConfig limpia numeros basura y no pierde los buenos", () => {
  const c = normalizarConfig({ numerosExcluidos: ["+57 300-123-4567", "hola", 12, "3001234567", null], excluirEtiquetaEquipo: false });
  assert.deepEqual(c.numerosExcluidos, ["3001234567"]);
  assert.equal(c.excluirEtiquetaEquipo, false);
});

await prueba("JSON danado o ausente = configuracion por defecto; guardar y leer es ida y vuelta", async () => {
  assert.deepEqual(await leerKanbanConfig("ws1"), configPorDefecto());
  guardado.set(claveDeKanbanConfig("ws1"), "{esto no es json");
  assert.deepEqual(await leerKanbanConfig("ws1"), configPorDefecto());
  assert.equal(claveDeKanbanConfig("ws1"), "crm:kanban:config:ws1");
  await guardarKanbanConfig("ws1", { numerosExcluidos: ["3001234567"], excluirEtiquetaEquipo: false });
  const leida = await leerKanbanConfig("ws1");
  assert.deepEqual(leida.numerosExcluidos, ["3001234567"]);
  assert.equal(leida.excluirEtiquetaEquipo, false);
  assert.equal(leida.tableros[0].id, "ventas");
});

await prueba("decidirGuardado: 403 si no es administrador; 200 con config limpia si lo es", () => {
  assert.deepEqual(decidirGuardado({ esAdmin: false, cuerpo: { excluirEtiquetaEquipo: false } }), { status: 403 });
  const ok = decidirGuardado({ esAdmin: true, cuerpo: { excluirEtiquetaEquipo: false } });
  assert.equal(ok.status, 200);
  assert.equal(ok.config.excluirEtiquetaEquipo, false);
  assert.equal(ok.config.tableros[0].id, "ventas");
});

// ---- aplicarColumnas ----
const { aplicarColumnas, CRM_STAGE_ORDER, groupCrmRecordsByStage } = cargar("src/features/crm/domain/crm-config.ts");
const registros = [
  ...["a", "b", "c"].map((id) => ({ id, status: "CALIFICADO" })),
  ...["d", "e"].map((id) => ({ id, status: "PROPUESTA" })),
  { id: "f", status: "NUEVO" },
];
const agrupadas = groupCrmRecordsByStage(registros);
const colsConfig = (cambios = {}, orden = ETAPAS) =>
  orden.map((stage) => ({ stage, nombre: cambios[stage]?.nombre ?? stage, oculta: cambios[stage]?.oculta ?? false }));
const contar = (r) => [...r.visibles.map((c) => c.records.length), ...r.ocultas.map((o) => o.cantidad)].reduce((a, b) => a + b, 0);

await prueba("aplicarColumnas: orden y nombres configurados", () => {
  const orden = ["PROPUESTA", "NUEVO", "CALIFICADO", "NEGOCIACION", "GANADO", "PERDIDO"];
  const r = aplicarColumnas(agrupadas, { columnas: colsConfig({ PROPUESTA: { nombre: "Tibias" } }, orden) });
  assert.deepEqual(r.visibles.map((c) => c.stage), orden);
  assert.equal(r.visibles[0].nombre, "Tibias");
  assert.equal(r.visibles[0].title, "Tibias");
  assert.equal(r.ocultas.length, 0);
});

await prueba("aplicarColumnas: ocultar no cambia los totales ni mueve clientas", () => {
  const r = aplicarColumnas(agrupadas, { columnas: colsConfig({ CALIFICADO: { oculta: true } }) });
  assert.equal(contar(r), registros.length);
  assert.equal(r.visibles.length, 5);
  assert.equal(r.visibles.some((c) => c.stage === "CALIFICADO"), false);
  // Cada visible conserva exactamente sus clientas.
  for (const c of r.visibles) {
    assert.deepEqual(c.records, agrupadas.find((g) => g.stage === c.stage).records);
  }
  assert.ok(registros.every((x) => ["CALIFICADO", "PROPUESTA", "NUEVO"].includes(x.status)));
});

await prueba("aplicarColumnas: el aviso cuenta las clientas correctas", () => {
  const r = aplicarColumnas(agrupadas, { columnas: colsConfig({ CALIFICADO: { oculta: true, nombre: "Frias" }, PROPUESTA: { oculta: true } }) });
  assert.deepEqual(r.ocultas, [
    { stage: "CALIFICADO", nombre: "Frias", cantidad: 3 },
    { stage: "PROPUESTA", nombre: "PROPUESTA", cantidad: 2 },
  ]);
});

await prueba("aplicarColumnas: sin configuracion o danada sale el orden de siempre", () => {
  for (const cfg of [undefined, null, {}, { columnas: "no" }, { columnas: [null, { stage: 3 }] }]) {
    const r = aplicarColumnas(agrupadas, cfg);
    assert.deepEqual(r.visibles.map((c) => c.stage), CRM_STAGE_ORDER);
    assert.equal(r.visibles[1].nombre, agrupadas[1].title);
    assert.equal(r.ocultas.length, 0);
  }
  // Etapa que falta en la configuracion: va al final en el orden de siempre.
  const parcial = aplicarColumnas(agrupadas, { columnas: [{ stage: "GANADO", nombre: "G", oculta: false }] });
  assert.deepEqual(parcial.visibles.map((c) => c.stage), ["GANADO", "NUEVO", "CALIFICADO", "PROPUESTA", "NEGOCIACION", "PERDIDO"]);
});

await prueba("tableros: crear uno nuevo conserva etiquetaId y copia las columnas", () => {
  const c = normalizarConfig({
    tableros: [{ id: "ventas" }, { id: "post", nombre: "Postventa", etiquetaId: "tag1", columnas: [{ stage: "GANADO", nombre: "Hechos" }] }],
  });
  assert.equal(c.tableros.length, 2);
  assert.equal(c.tableros[1].id, "post");
  assert.equal(c.tableros[1].nombre, "Postventa");
  assert.equal(c.tableros[1].etiquetaId, "tag1");
  assert.equal(c.tableros[1].columnas.length, 6);
  assert.equal(c.tableros[1].columnas[4].nombre, "Hechos");
  // Sin etiqueta = todas las clientas; Ventas nunca lleva etiqueta.
  const sin = normalizarConfig({ tableros: [{ id: "ventas", etiquetaId: "x" }, { id: "b", nombre: "B" }] });
  assert.equal(sin.tableros[0].etiquetaId, null);
  assert.equal(sin.tableros[1].etiquetaId, null);
});

await prueba("tableros: Ventas no se puede quitar", () => {
  const c = normalizarConfig({ tableros: [{ id: "post", nombre: "Postventa", etiquetaId: "tag1" }] });
  assert.equal(c.tableros[0].id, "ventas");
  assert.deepEqual(c.tableros.map((t) => t.id), ["ventas", "post"]);
  assert.equal(normalizarConfig({ tableros: [] }).tableros[0].id, "ventas");
});

await prueba("tableros: un id desconocido cae en Ventas (igual que la pagina)", () => {
  const c = normalizarConfig({ tableros: [{ id: "post", nombre: "Postventa", etiquetaId: "tag1" }] });
  const elegir = (id) => elegirTablero(c, id);
  assert.equal(elegir("post").etiquetaId, "tag1");
  assert.equal(elegir("no-existe").id, "ventas");
  assert.equal(elegir("").etiquetaId, null);
});

await prueba("tableros: tope de 20 y Ventas siempre dentro", () => {
  const muchos = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, nombre: `T${i}` }));
  const c = normalizarConfig({ tableros: muchos });
  assert.equal(c.tableros.length, 20);
  assert.equal(c.tableros[0].id, "ventas");
});

console.log(`\n${pruebas} pruebas ok`);
