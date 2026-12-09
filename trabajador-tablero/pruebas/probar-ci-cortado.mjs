// Pruebas del CI que se corta (9-dic-2026): un `gh run watch` que sale con código != 0 no cuenta como CI fallado si la corrida
// sigue en curso o terminó bien, y una consulta de estado que falla NUNCA cuenta como fallo. Usa un gh falso con guion.
//   node trabajador-tablero/pruebas/probar-ci-cortado.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.TRABAJADOR_CI_ESPERA_MS = "5";
const { comandoDeEstadoDeLaCorrida, esperarCi, esperarCiDeRama, esperarFinDeCorrida, ErrorDeEtapa } = await import("../lib/etapas.mjs");

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FALSO = path.join(AQUI, "gh-ci-cortado.mjs");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "ci-cortado-"));
process.env.CI_CORTADO_GUION = path.join(T, "guion.json");
process.env.CI_CORTADO_LOG = path.join(T, "log.txt");
const node = process.execPath;

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}
const guion = (datos) => {
  fs.writeFileSync(process.env.CI_CORTADO_GUION, JSON.stringify(datos));
  fs.writeFileSync(process.env.CI_CORTADO_LOG, "");
};
const llamadas = (clave) => fs.readFileSync(process.env.CI_CORTADO_LOG, "utf8").split("\n").filter((l) => l.includes(clave));
const avisos = [];
const contexto = { registro: { info() {}, aviso: (m) => avisos.push(m), error() {} }, fase() {}, senal: undefined };
const reloj = { resta: () => 60 * 60_000 };
const watch = [node, FALSO, "run", "watch", "{run}", "--repo", "AlexMoreR/Gestion", "--exit-status"];
const repoDe = (extra = {}) => ({
  ruta: T,
  remoto: "origin",
  ramaBase: "main",
  subida: { ciBuscar: [node, FALSO, "run", "list"], ciEsperar: watch, ciMinutos: 1, workflowDespliegue: null, ...extra },
  ciDeRama: { buscar: [node, FALSO, "run", "list"], esperar: watch, log: [node, FALSO, "run", "log", "{run}"], minutos: 1 },
});
const enCurso = { status: "in_progress", conclusion: "" };
const bueno = { status: "completed", conclusion: "success" };
const malo = (paso) => ({ status: "completed", conclusion: "failure", jobs: [{ name: "build", conclusion: "failure", steps: [{ name: "Checkout", conclusion: "success" }, { name: paso, conclusion: "failure" }] }] });

await prueba("el comando de estado sale del watch: mismo repo, run view con --json", () => {
  assert.deepEqual(comandoDeEstadoDeLaCorrida(["gh", "run", "watch", "{run}", "--repo", "A/B", "--exit-status"]), ["gh", "run", "view", "{run}", "--repo", "A/B", "--json", "status,conclusion,jobs"]);
  assert.equal(comandoDeEstadoDeLaCorrida([node, "x.mjs", "esperar", "{run}"]), null);
  assert.deepEqual(comandoDeEstadoDeLaCorrida([node, "x"], ["mio", "{run}"]), ["mio", "{run}"]);
});

await prueba("watch sale 1 + corrida en curso y luego success: NO lanza (sigue esperando)", async () => {
  guion({ watch: [1, 1, 0], view: [enCurso, enCurso] });
  const texto = await esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj);
  assert.match(texto, /^CI 4242: ok$/);
  assert.equal(llamadas("run watch").length, 3, "volvió a hacer watch mientras seguía en curso");
});

await prueba("watch sale 1 + corrida en curso y luego terminó success en la consulta: NO lanza", async () => {
  guion({ watch: [1], view: [enCurso, bueno] });
  const texto = await esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj);
  assert.match(texto, /: ok$/);
  assert.equal(llamadas("--repo AlexMoreR/Gestion --json").length, 2, "consultó con el mismo repo");
});

await prueba("watch sale 1 + conclusion failure: lanza 'falló el CI (paso: X)' y marca ciFallo", async () => {
  guion({ watch: [1], view: [malo("Pruebas")] });
  await assert.rejects(esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj), (error) => {
    assert.ok(error instanceof ErrorDeEtapa);
    assert.match(error.message, /falló el CI \(paso: Pruebas\)/);
    assert.deepEqual(error.ciFallo, { paso: "Pruebas", corrida: "4242" });
    return true;
  });
});

await prueba("conclusion cancelled o timed_out también lanza", async () => {
  for (const conclusion of ["cancelled", "timed_out"]) {
    guion({ watch: [1], view: [{ status: "completed", conclusion }] });
    await assert.rejects(esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj), /falló el CI/);
  }
});

await prueba("la consulta de estado falla (3 intentos): NO lanza, devuelve 'CI: no se pudo consultar'", async () => {
  for (const respuesta of ["error", "basura"]) {
    guion({ watch: [1], view: [respuesta] });
    const texto = await esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj);
    assert.match(texto, /^CI: no se pudo consultar/);
    assert.equal(llamadas("run view").length, 3, "reintentó 3 veces antes de rendirse");
  }
});

await prueba("la consulta falla una vez y a la segunda dice success: NO lanza", async () => {
  guion({ watch: [1], view: ["error", bueno] });
  assert.match(await esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj), /: ok$/);
});

await prueba("vencido (se acaba el tiempo del watch): sigue lanzando 'se pasó del tiempo'", async () => {
  const lento = [node, "-e", "setTimeout(()=>{}, 30000)"];
  const repo = repoDe({ ciEsperar: lento, ciEstado: [node, FALSO, "run", "view", "{run}"] });
  guion({ view: [bueno] });
  const corto = { resta: () => 400 };
  await assert.rejects(esperarCi(contexto, repo, "f34f78aaf6aaa", T, corto), (error) => /se pasó del tiempo/.test(error.message) && !error.ciFallo);
  assert.equal(llamadas("run view").length, 0, "vencido no consulta");
});

await prueba("watch sale 0: ok sin consultar", async () => {
  guion({ watch: [0], view: [malo("X")] });
  assert.match(await esperarCi(contexto, repoDe(), "f34f78aaf6aaa", T, reloj), /: ok$/);
  assert.equal(llamadas("run view").length, 0);
});

await prueba("comando que no es de gh y sin ciEstado: se confía en el código (como antes)", async () => {
  const r = await esperarFinDeCorrida(contexto, { esperar: [node, "-e", "process.exit(3)"], valores: {}, cwd: T, limite: Date.now() + 10_000 });
  assert.equal(r.estado, "fallo");
});

await prueba("esperarCiDeRama: en curso y luego success -> ok; consulta que falla -> sin_respuesta; failure -> lanza con el log", async () => {
  guion({ watch: [1, 0], view: [enCurso] });
  assert.equal((await esperarCiDeRama(contexto, repoDe(), "abc", T, reloj)).estado, "ok");
  guion({ watch: [1], view: ["error"] });
  const sin = await esperarCiDeRama(contexto, repoDe(), "abc", T, reloj);
  assert.equal(sin.estado, "sin_respuesta");
  assert.match(sin.motivo, /no se pudo consultar/);
  // failure real: el log sale del comando `log` (aquí un node que imprime una línea de paso fallido).
  guion({ watch: [1], view: [malo("Build")] });
  const repo = repoDe();
  repo.ciDeRama.log = [node, "-e", "console.log('build\\tBuild\\t2026-12-09T10:00:00Z Type error: algo')"];
  await assert.rejects(esperarCiDeRama(contexto, repo, "abc", T, reloj), /Build/);
});

fs.rmSync(T, { recursive: true, force: true });
console.log(`${pruebas} pruebas ok`);
