// Pruebas de la REVISIÓN DE LA NUBE (29-nov-2026): cuando la nube no da resultado, el Coordinador lee solo la rama en GitHub,
// el archivo de depuración y el workflow, y escribe la causa en una frase fija por paso. Sin red: GitHub, la depuración y `gh`
// son falsos (un script que contesta lo que diga GH_REVISION). Solo lee: nunca lanza error.
//   node trabajador-tablero/pruebas/probar-revision-de-la-nube.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { conLaCausaDeLaRevision } from "../lib/bucle.mjs";
import { causaParaComparar, diagnosticar, esLaMismaCausa } from "../lib/diagnostico.mjs";
import { archivoDeDepuracion, linksDeIntentosAnteriores } from "../lib/nube.mjs";
import { CAUSAS_DE_LA_NUBE, revisarLaNube } from "../lib/revision-de-la-nube.mjs";

const T = fs.mkdtempSync(path.join(os.tmpdir(), "revision-nube-"));
// El `gh` falso: "api …commits…" contesta lo que diga GH_REVISION ({ commits: [{sha, mensaje}] } | { api: "404" | "caido" });
// "run list" contesta GH_RUN (JSON) o falla si GH_RUN_FALLA=1. Nada habla con GitHub.
const GH = path.join(T, "gh-falso.mjs");
fs.writeFileSync(
  GH,
  [
    "const [a, b] = process.argv.slice(2);",
    "const dato = JSON.parse(process.env.GH_REVISION || '{}');",
    "if (a === 'api') {",
    "  if (dato.api === '404') { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }",
    "  if (dato.api === 'caido') { console.error('gh: error de conexión con api.github.com'); process.exit(1); }",
    "  for (const c of dato.commits ?? []) console.log(JSON.stringify(c));",
    "} else if (a === 'run' && b === 'list') {",
    "  if (process.env.GH_RUN_FALLA === '1') { console.error('gh: no hay workflows'); process.exit(1); }",
    "  console.log(process.env.GH_RUN || '[]');",
    "} else process.exit(2);",
  ].join("\n"),
);
const contexto = { config: { nube: { comandoGh: [process.execPath, GH] } }, senal: null, registro: {} };
const repo = { clave: "aizencrm", ruta: T, github: "dueno/repo" };
const RAMA = "tablero/abc12345-prueba";
const sha = (n) => String(n).repeat(40).slice(0, 40);

let pruebas = 0;
const prueba = async (nombre, fn) => {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
};
const github = (dato) => {
  process.env.GH_REVISION = JSON.stringify(dato);
};
let n = 0;
const carpeta = () => path.join(T, `lanzamiento-${(n += 1)}`);
const conDepuracion = (cwd, texto) => fs.writeFileSync(archivoDeDepuracion(cwd), texto);
const BASE = { sha: sha("a"), mensaje: "commit de main" };
const vistos = new Set([BASE.sha]);
const nombraElPaso = (r) => assert.ok(r.causa && r.causa.includes(r.paso), `la causa nombra el paso ${r.paso}: ${r.causa}`);

try {
  await prueba("sin señal: la rama no tiene commits nuevos y no hay depuración -> nunca_lanzo, con la causa honesta", async () => {
    github({ commits: [BASE] });
    const r = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), inicio: Date.now() - 20 * 60_000, vistos });
    assert.equal(r.paso, "nunca_lanzo");
    assert.match(r.causa, /no dejó ni un commit ni registro; no hay más que leer desde aizen1/);
    nombraElPaso(r);
    assert.match(r.detalle, /Espera de 20 min/);
  });

  await prueba("sin commit: hay depuración pero ningún commit de la sesión -> sin_senal, con las últimas líneas en el detalle", async () => {
    github({ commits: [BASE] });
    const cwd = carpeta();
    conDepuracion(cwd, `${Array.from({ length: 30 }, (_, i) => `linea ${i + 1}`).join("\n")}\n`);
    const r = await revisarLaNube(contexto, repo, RAMA, { cwd, vistos });
    assert.equal(r.paso, "sin_senal");
    nombraElPaso(r);
    assert.match(r.detalle, /linea 30/);
    assert.doesNotMatch(r.detalle, /linea 1\n/, "solo las últimas líneas");
    assert.ok(r.leido.some((x) => /depuración/.test(x)));
  });

  await prueba("29-nov: git ls-remote muestra una punta que no es de main -> sin_senal y no nunca_lanzo; con la punta de main sigue nunca_lanzo; con lo que ya leyó la espera, no vuelve a leer GitHub", async () => {
    // Un remoto de verdad (carpeta local): main con un commit y una rama con otro commit encima.
    const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=P", "-c", "user.email=p@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const remoto = path.join(T, "remoto.git");
    const trabajo = path.join(T, "trabajo-git");
    fs.mkdirSync(trabajo);
    execFileSync("git", ["init", "--bare", "-b", "main", remoto], { stdio: "ignore" });
    git(trabajo, "init", "-b", "main");
    git(trabajo, "commit", "--allow-empty", "-m", "main");
    const deMain = git(trabajo, "rev-parse", "HEAD");
    git(trabajo, "push", "--quiet", remoto, `HEAD:refs/heads/${RAMA}`);
    const repoGit = { ...repo, ruta: trabajo, remoto };
    github({ commits: [BASE] }); // la API todavía no muestra nada nuevo
    // La punta de la rama es un commit de main: de verdad no hay nada.
    const sinNada = await revisarLaNube(contexto, repoGit, RAMA, { cwd: carpeta(), vistos: new Set([BASE.sha, deMain]) });
    assert.equal(sinNada.paso, "nunca_lanzo");
    // La punta ya no es de main (la sesión sí subió algo): sin_senal.
    git(trabajo, "commit", "--allow-empty", "-m", "inicio: tablero/x");
    git(trabajo, "push", "--quiet", remoto, `HEAD:refs/heads/${RAMA}`);
    const conPunta = await revisarLaNube(contexto, repoGit, RAMA, { cwd: carpeta(), vistos: new Set([BASE.sha, deMain]) });
    assert.equal(conPunta.paso, "sin_senal");
    assert.match(conPunta.causa, /Paso sin_senal/);
    assert.doesNotMatch(conPunta.causa, /nunca_lanzo/);
    // Con la lectura que ya hizo la espera ({ commits, error }) no se vuelve a preguntarle a GitHub.
    process.env.GH_REVISION = JSON.stringify({ api: "caido" });
    const conLectura = await revisarLaNube(contexto, repoGit, RAMA, { cwd: carpeta(), vistos: new Set([BASE.sha]), lectura: { commits: [BASE, { sha: sha("c"), mensaje: "inicio: tablero/x" }], error: null } });
    assert.equal(conLectura.paso, "solo_inicio");
    assert.deepEqual(conLectura.noSePudoLeer, []);
  });

  await prueba("depuración con el repo sin conectar -> sin_repo", async () => {
    github({ commits: [BASE] });
    const cwd = carpeta();
    conDepuracion(cwd, "[teleportToRemote] Bundling (reason: github_preflight_failed)\n");
    const r = await revisarLaNube(contexto, repo, RAMA, { cwd, vistos });
    assert.equal(r.paso, "sin_repo");
    nombraElPaso(r);
    assert.match(r.detalle, /github_preflight_failed/);
  });

  await prueba("solo «inicio:» -> solo_inicio; con otros commits pero sin «resultado:» -> sin_resultado", async () => {
    github({ commits: [{ sha: sha("b"), mensaje: "inicio: tablero/abc12345-prueba" }, BASE] });
    const solo = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(solo.paso, "solo_inicio");
    nombraElPaso(solo);
    assert.match(solo.detalle, /Último commit de la sesión: bbbbbbb inicio:/);
    github({ commits: [{ sha: sha("c"), mensaje: "Cambio a medias" }, { sha: sha("b"), mensaje: "inicio: x" }, BASE] });
    const medio = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(medio.paso, "sin_resultado");
    nombraElPaso(medio);
  });

  await prueba("rama inexistente (404) y sin depuración -> nunca_lanzo, sin decir que falló la lectura", async () => {
    github({ api: "404" });
    const r = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(r.paso, "nunca_lanzo");
    nombraElPaso(r);
    assert.match(r.detalle, /no está en GitHub/);
    assert.deepEqual(r.noSePudoLeer, []);
  });

  await prueba("GitHub falla y no hay depuración: no lanza y la causa dice qué no se pudo leer", async () => {
    github({ api: "caido" });
    const r = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(r.paso, "no_se_pudo_leer");
    assert.match(r.causa, /no se pudo leer GitHub/);
    assert.ok(r.noSePudoLeer.some((x) => /^GitHub:/.test(x)), JSON.stringify(r.noSePudoLeer));
    assert.match(r.detalle, /api\.github\.com/);
    // Sin config ni repo (todo roto): tampoco lanza.
    const rota = await revisarLaNube({}, null, RAMA, { cwd: null });
    assert.ok(rota.causa);
    assert.equal(rota.paso, "no_se_pudo_leer");
  });

  await prueba("el workflow se lee con gh run list; si falla, el paso no cambia y queda en noSePudoLeer", async () => {
    github({ commits: [{ sha: sha("b"), mensaje: "inicio: x" }, BASE] });
    process.env.GH_RUN = JSON.stringify([{ workflowName: "Revisar", status: "completed", conclusion: "failure" }]);
    const con = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(con.paso, "solo_inicio");
    assert.match(con.detalle, /Workflow: Revisar: completed \(failure\)/);
    process.env.GH_RUN_FALLA = "1";
    const sin = await revisarLaNube(contexto, repo, RAMA, { cwd: carpeta(), vistos });
    assert.equal(sin.paso, "solo_inicio");
    assert.ok(sin.noSePudoLeer.some((x) => /^workflow:/.test(x)));
    delete process.env.GH_RUN;
    delete process.env.GH_RUN_FALLA;
  });

  await prueba("la causa es fija: horas, SHAs y líneas de depuración distintas dan la misma causa (y esLaMismaCausa la reconoce)", async () => {
    const llamar = async (shaDelCommit, minutos, linea) => {
      github({ commits: [{ sha: shaDelCommit, mensaje: "inicio: tablero/abc12345-prueba" }, BASE] });
      const cwd = carpeta();
      conDepuracion(cwd, `${linea}\n`);
      return revisarLaNube(contexto, repo, RAMA, { cwd, inicio: Date.now() - minutos * 60_000, vistos });
    };
    const uno = await llamar(sha("b"), 20, "2026-11-29T10:00:00Z arrancó");
    const dos = await llamar(sha("d"), 45, "2026-11-30T23:59:00Z otra cosa");
    assert.equal(uno.paso, "solo_inicio");
    assert.equal(uno.causa, dos.causa);
    assert.notEqual(uno.detalle, dos.detalle, "lo que cambia va en el detalle");
    assert.doesNotMatch(uno.causa, /\d|https?:|[0-9a-f]{7,}/, "la causa no trae números, SHAs ni links");
    assert.equal(causaParaComparar(uno.causa), causaParaComparar(dos.causa));
    assert.ok(esLaMismaCausa({ categoria: "nube_sin_resultado", causa: uno.causa }, { categoria: "nube_sin_resultado", causa: dos.causa }));
    // Cada paso tiene su frase y todas son distintas.
    assert.equal(new Set(Object.values(CAUSAS_DE_LA_NUBE).map(causaParaComparar)).size, Object.keys(CAUSAS_DE_LA_NUBE).length);
  });

  await prueba("el diagnóstico toma la causa de la revisión (solo en nube_sin_resultado) y no cambia la categoría", () => {
    const error = Object.assign(new Error('La sesión de la nube no dio señal (ni el commit "inicio:" ni ningún otro) en la rama x en 20 min: se cortó la espera.'), {
      categoria: "nube_sin_resultado",
      revision: { paso: "sin_repo", causa: CAUSAS_DE_LA_NUBE.sin_repo, detalle: "…" },
    });
    const base = diagnosticar({ error, etapa: "construir" });
    assert.equal(base.categoria, "nube_sin_resultado");
    const con = conLaCausaDeLaRevision(base, error);
    assert.equal(con.categoria, "nube_sin_resultado");
    assert.equal(con.causa, CAUSAS_DE_LA_NUBE.sin_repo, "sin link en el error, la causa es la frase fija sola");
    // Con el link de la sesión en el error, la causa lo conserva al final (linksDeIntentosAnteriores lo lee) y sigue siendo la misma causa.
    const LINK = "https://claude.ai/code/session_01ABCdef";
    const conLink = Object.assign(new Error(`${error.message} Mírala: ${LINK}`), { categoria: "nube_sin_resultado", revision: error.revision });
    const causaConLink = conLaCausaDeLaRevision(diagnosticar({ error: conLink, etapa: "construir" }), conLink).causa;
    assert.equal(causaConLink, `${CAUSAS_DE_LA_NUBE.sin_repo} — ${LINK}`);
    assert.ok(causaConLink.length <= 200);
    assert.deepEqual(linksDeIntentosAnteriores({ ultimosIntentos: [{ categoria: "nube_sin_resultado", causa: causaConLink }] }), [LINK]);
    assert.ok(esLaMismaCausa({ categoria: "nube_sin_resultado", causa: causaConLink }, { categoria: "nube_sin_resultado", causa: con.causa }));
    // Sin revisión, o en otra categoría, queda igual.
    assert.equal(conLaCausaDeLaRevision(base, new Error("x")), base);
    const otra = { categoria: "lint", causa: "El lint falló" };
    assert.equal(conLaCausaDeLaRevision(otra, error), otra);
  });

  console.log(`\n${pruebas} pruebas OK`);
} finally {
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 3 });
}
