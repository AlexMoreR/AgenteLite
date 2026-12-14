// `npm test` no se queda colgado: una prueba que pasa del tope se corta con todo su árbol de procesos, cuenta como
// fallada y el resto sigue hasta el final (con el resumen «N de M pruebas pasaron»).
// Correr: npm run test:tope-de-pruebas
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Una carpeta de prueba DENTRO del repo (para que `pg` se resuelva desde su node_modules); se borra al final.
const carpeta = fs.mkdtempSync(path.join(raiz, ".tope-de-pruebas-"));
let pruebas = 0;

function viva(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

try {
  fs.mkdirSync(path.join(carpeta, "scripts"));
  for (const archivo of ["correr-pruebas-ci.mjs", "levantar-postgres-de-pruebas.mjs"]) {
    fs.copyFileSync(path.join(raiz, "scripts", archivo), path.join(carpeta, "scripts", archivo));
  }
  // `cuelga` lanza un nieto que se queda vivo para siempre y anota su pid: hay que cortar TODO el árbol.
  fs.writeFileSync(path.join(carpeta, "nieto.mjs"), "setInterval(() => {}, 1000);\n");
  fs.writeFileSync(
    path.join(carpeta, "cuelga.mjs"),
    [
      'import { spawn } from "node:child_process";',
      'import fs from "node:fs";',
      'const nieto = spawn(process.execPath, ["nieto.mjs"], { stdio: "ignore" });',
      'fs.writeFileSync("nieto.pid", String(nieto.pid));',
      "setInterval(() => {}, 1000);",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(path.join(carpeta, "bien.mjs"), 'console.log("bien");\n');
  fs.writeFileSync(
    path.join(carpeta, "package.json"),
    JSON.stringify({ scripts: { "test:cuelga": "node cuelga.mjs", "test:bien": "node bien.mjs", "test:e2e": "node nunca.mjs" } }),
  );

  const inicio = Date.now();
  const resultado = spawnSync(process.execPath, ["scripts/correr-pruebas-ci.mjs"], {
    cwd: carpeta,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, PRUEBAS_TOPE_MINUTOS: "0.05", PRUEBAS_POSTGRES_URL: "postgres://sin-base-en-esta-prueba" },
  });
  const salida = `${resultado.stdout}\n${resultado.stderr}`;

  assert.equal(resultado.status, 1, `termina con error cuando una prueba pasa del tope:\n${salida}`);
  assert.ok(Date.now() - inicio < 100_000, "termina por el tope y no por el timeout de esta prueba");
  assert.match(salida, /TOPE: npm run test:cuelga pasó de 0\.05 min/);
  pruebas += 1;
  console.log("ok - la prueba colgada se corta por el tope y el comando termina con error");

  assert.match(salida, /1 de 2 pruebas pasaron/);
  assert.match(salida, /Fallaron 1:\s+- test:cuelga/);
  assert.ok(!/test:bien\s*$/m.test(salida.split("Fallaron 1:")[1] ?? ""), "la que pasó no está en la lista de fallas");
  pruebas += 1;
  console.log("ok - la otra prueba corre hasta el final y el resumen cuenta la colgada como fallada");

  const pidDelNieto = Number(fs.readFileSync(path.join(carpeta, "nieto.pid"), "utf8"));
  await new Promise((resolver) => setTimeout(resolver, 1500));
  assert.equal(viva(pidDelNieto), false, "el proceso nieto de la prueba colgada también se cortó");
  pruebas += 1;
  console.log("ok - se corta todo el árbol de procesos, no solo el primero");

  console.log(`\n${pruebas} pruebas ok`);
} finally {
  fs.rmSync(carpeta, { recursive: true, force: true });
}
