// Pruebas de src/features/crm/domain/crm-date-range.ts (filtro de fechas del Registro y el Kanban del CRM).
// Correr: npm run test:crm-rango-de-fechas
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);

function cargar(relativo) {
  const sourcePath = path.resolve(relativo);
  const transpiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", "__filename", "__dirname", transpiled.outputText)(
    mod.exports,
    require,
    mod,
    sourcePath,
    path.dirname(sourcePath),
  );
  return mod.exports;
}

const {
  isInCrmDateRange,
  getCrmDateRangeLabel,
  CRM_DATE_RANGE_DEFAULT,
  CRM_KANBAN_DATE_RANGE_DEFAULT,
  CRM_DATE_RANGE_OPTIONS,
} = cargar("src/features/crm/domain/crm-date-range.ts");

let pasaron = 0;
function prueba(nombre, fn) {
  fn();
  pasaron += 1;
  console.log(`ok - ${nombre}`);
}

// 20-dic-2026, 9:47 p. m. en Bogota.
const AHORA = "2026-12-21T02:47:00Z";

prueba("hoy: las 00:30 de hoy en Bogota entran", () => {
  assert.equal(isInCrmDateRange("2026-12-20T05:30:00Z", "hoy", AHORA), true);
});

prueba("hoy: las 11:59 p. m. de ayer en Bogota no entran", () => {
  assert.equal(isInCrmDateRange("2026-12-20T04:59:00Z", "hoy", AHORA), false);
});

prueba("hoy: las 00:00 justas de hoy en Bogota entran", () => {
  assert.equal(isInCrmDateRange("2026-12-20T05:00:00Z", "hoy", AHORA), true);
});

prueba("hoy: a las 11:30 p. m. de Bogota (ya es otro dia en UTC) sigue contando el dia de Bogota", () => {
  const ahora = "2026-12-21T04:30:00Z"; // 20-dic 11:30 p. m. en Bogota
  assert.equal(isInCrmDateRange("2026-12-20T05:10:00Z", "hoy", ahora), true);
  assert.equal(isInCrmDateRange("2026-12-20T04:50:00Z", "hoy", ahora), false);
});

prueba("1 Dia sigue siendo las ultimas 24 horas (no 'hoy')", () => {
  // 11:59 p. m. del 19 en Bogota: fuera de "hoy" pero dentro de las ultimas 24 horas.
  assert.equal(isInCrmDateRange("2026-12-20T04:59:00Z", "1", AHORA), true);
  assert.equal(isInCrmDateRange("2026-12-20T02:46:00Z", "1", AHORA), false);
});

prueba("semana: desde el lunes 00:00 de Bogota", () => {
  // El 20-dic-2026 es domingo: la semana arranca el lunes 14-dic a las 00:00 de Bogota (05:00 UTC).
  assert.equal(isInCrmDateRange("2026-12-14T05:00:00Z", "semana", AHORA), true);
  assert.equal(isInCrmDateRange("2026-12-14T04:59:00Z", "semana", AHORA), false);
});

prueba("Todos deja pasar todo", () => {
  assert.equal(isInCrmDateRange("2020-01-01T00:00:00Z", "__all__", AHORA), true);
});

prueba("por defecto: el Kanban arranca en Hoy y el Registro en Esta semana", () => {
  assert.equal(CRM_KANBAN_DATE_RANGE_DEFAULT, "hoy");
  assert.equal(CRM_DATE_RANGE_DEFAULT, "semana");
});

prueba("Hoy es la primera opcion y tiene su etiqueta", () => {
  assert.equal(CRM_DATE_RANGE_OPTIONS[0].value, "hoy");
  assert.equal(getCrmDateRangeLabel("hoy"), "Hoy");
  assert.equal(getCrmDateRangeLabel("1"), "1 Dia");
});

console.log(`\n${pasaron} pruebas OK`);
