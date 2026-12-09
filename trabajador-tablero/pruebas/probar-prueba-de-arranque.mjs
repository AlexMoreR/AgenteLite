// Prueba de arranque antes de subir (parte 1 de 4, 5-dic-2026). Sin servidor de verdad:
//   node trabajador-tablero/pruebas/probar-prueba-de-arranque.mjs   (también corre dentro de npm run test:trabajador-tablero)
// Un repo git temporal con su "origin"; el `git push` falso es un hook pre-receive que anota cada empujón y lo rechaza (así
// subir() no sigue esperando el despliegue), y el servidor es ssh-falso.mjs con el escenario `arranca` o `muere`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { completarConfig } from "../lib/config.mjs";
import { ErrorDeEtapa, subir } from "../lib/etapas.mjs";
import { pruebaDeArranque } from "../lib/prueba-de-arranque.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const node = process.execPath;
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), "prueba-de-arranque-"));
const g = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prueba", "-c", "user.email=prueba@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const REMOTO = path.join(T, "aizencrm.git");
const REPO = path.join(T, "aizencrm");
const PUSHES = path.join(T, "pushes.log");
const SSH_LOG = path.join(T, "ssh.log");
fs.mkdirSync(REPO);
execFileSync("git", ["init", "--bare", "-b", "main", REMOTO], { stdio: "ignore" });
// El «git push falso»: anota que llegó un empujón a main y lo rechaza.
const gancho = path.join(REMOTO, "hooks", "pre-receive");
const archivoDePushes = PUSHES.replace(/\\/g, "/");
fs.writeFileSync(gancho, `#!/bin/sh\nrc=0\nwhile read viejo nuevo ref; do\n  if [ "$ref" = "refs/heads/main" ]; then echo "$ref" >> "${archivoDePushes}"; rc=1; fi\ndone\nexit $rc\n`, { mode: 0o755 });
g(REPO, "init", "-b", "main");
fs.writeFileSync(path.join(REPO, "package.json"), '{ "name": "aizencrm-de-prueba", "private": true }\n');
g(REPO, "add", "-A");
g(REPO, "commit", "-m", "base");
g(REPO, "remote", "add", "origin", REMOTO);
// La base entra a main saltándose el gancho (solo para armar el repo).
fs.renameSync(gancho, `${gancho}.off`);
g(REPO, "push", "-q", "-u", "origin", "main");
fs.renameSync(`${gancho}.off`, gancho);
const BASE = g(REPO, "rev-parse", "HEAD");
g(REPO, "checkout", "-q", "-b", "tablero/abc12345-cambio");
fs.writeFileSync(path.join(REPO, "cambio.txt"), "cambio\n");
g(REPO, "add", "-A");
g(REPO, "commit", "-q", "-m", "cambio de la tarea");
g(REPO, "push", "-q", "origin", "tablero/abc12345-cambio");
const COMMIT = g(REPO, "rev-parse", "HEAD");
g(REPO, "checkout", "-q", "main");

const REPO_CONFIG = {
  ruta: REPO,
  subirSolo: false,
  ramaBase: "main",
  remoto: "origin",
  verificar: [[node, "-e", "console.log('ok')"]],
  pruebas: [[node, "-e", "console.log('ok')"]],
  pruebaDeArranque: {
    activo: true,
    contenedor: "crm-app",
    construir: "nice -n 19 docker build -q -t {imagen} --build-arg DEPLOYMENT_ID={commit} -",
    correr: "docker run -d --name {nombre} --network {red} --memory 1g --env-file /dev/stdin {imagen}",
    esperar: { url: "http://{ip}:{puerto}/api/version", segundos: 3, cadaSegundos: 0.05 },
    logs: "docker logs --tail 60 {nombre} 2>&1",
    limpiar: "docker rm -f {nombre} {nombre}-db; docker network rm {red}; docker rmi {imagen}",
  },
};
const configDe = (delRepo = {}) =>
  completarConfig({
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: path.join(T, "trabajo"),
    nube: { activa: false },
    limites: { esperaMaximaMinutos: 0 },
    tiempos: { subirMinutos: 2, comandoMinutos: 1 },
    git: { nombre: "Trabajador de prueba", correo: "trabajador@x.co" },
    ssh: { comando: [node, path.join(AQUI, "ssh-falso.mjs")], destino: "prueba@servidor-falso", psql: "psql", logs: "logs-falso", estado: "estado-falso" },
    repos: { aizencrm: { ...REPO_CONFIG, ...delRepo } },
  });
const registroFalso = () => ({ info: () => {}, aviso: () => {}, error: () => {} });
const lee = (archivo) => (fs.existsSync(archivo) ? fs.readFileSync(archivo, "utf8").split("\n").filter(Boolean) : []);
const comandos = () => lee(SSH_LOG).map((linea) => JSON.parse(linea));

/** Sube la tarjeta con subir(): -> { error, pushes, comandos }. El empujón falso rechaza, así que subir() siempre termina lanzando. */
async function subirCon(escenario, config = configDe()) {
  fs.rmSync(PUSHES, { force: true });
  fs.rmSync(SSH_LOG, { force: true });
  fs.rmSync(`${SSH_LOG}.commit`, { force: true });
  process.env.SSH_FALSO_LOG = SSH_LOG;
  process.env.SSH_FALSO_PRUEBA = escenario;
  const tarjeta = { id: "tarjeta-abc12345", titulo: "Cambio de prueba", repo: "aizencrm", resultado: { paso: true, rama: "tablero/abc12345-cambio", commit: COMMIT, base: BASE, subeSolo: true } };
  try {
    await subir({ config, registro: registroFalso() }, tarjeta);
    assert.fail("subir() debía terminar en error (el empujón falso rechaza)");
  } catch (error) {
    if (error?.name === "AssertionError") throw error;
    return { error, pushes: lee(PUSHES).length, comandos: comandos() };
  } finally {
    delete process.env.SSH_FALSO_PRUEBA;
    delete process.env.SSH_FALSO_LOG;
  }
}
const huboLimpiar = (cmds) => cmds.some((c) => /^docker rm -f prueba-[\w-]+ prueba-[\w-]+-db; docker network rm .+; docker rmi /.test(c.remoto));

try {
  await prueba("arranca: se sube", async () => {
    const { error, pushes, comandos: cmds } = await subirCon("arranca");
    assert.ok(pushes >= 1, `el git push falso debía llamarse (error: ${error?.message})`);
    // El error que queda es el del empujón falso, no el de la prueba de arranque.
    assert.doesNotMatch(error.message, /La prueba de arranque falló/);
    assert.match(error.message, /No se pudo subir a main/);
    const remotos = cmds.map((c) => c.remoto);
    assert.ok(remotos.some((r) => /^docker inspect -f '\{\{json \.Config\.Env\}\}' crm-app$/.test(r)), "lee las variables de producción");
    assert.ok(remotos.some((r) => /^nice -n 19 docker build /.test(r) && r.includes(`DEPLOYMENT_ID=${COMMIT}`)), "arma la imagen con prioridad baja");
    assert.ok(remotos.some((r) => /^docker network create --internal /.test(r)), "red interna");
    assert.ok(remotos.some((r) => /^docker run -d --name prueba-[\w-]+-db /.test(r)), "base desechable");
    const correr = cmds.find((c) => /^docker run -d --name prueba-[\w-]+(?<!-db) --network .*--env-file/.test(c.remoto));
    assert.ok(correr, "prende el contenedor de prueba");
    assert.doesNotMatch(correr.remoto, /secreto|-p \d+:/, "sin secretos en la línea de comandos ni puertos al exterior");
    const env = correr.entrada.split("\n");
    assert.ok(env.includes("AUTH_SECRET=falso-de-produccion"), "las mismas variables de producción");
    assert.ok(env.includes("PRUEBA_DE_ARRANQUE=1"));
    assert.ok(env.some((l) => /^DATABASE_URL=postgresql:\/\/prueba:prueba@prueba-[\w-]+-db:5432\/prueba$/.test(l)), "DATABASE_URL apunta a la base desechable");
    assert.ok(env.some((l) => /^DIRECT_URL=postgresql:\/\/prueba:prueba@prueba-/.test(l)));
    assert.ok(!env.some((l) => /db-de-produccion/.test(l)), "nada apunta a la base de producción");
    assert.ok(env.some((l) => /^PORT=3\d\d\d$/.test(l) && l !== "PORT=3000"), "otro puerto");
    assert.ok(remotos.some((r) => r.startsWith("curl ")), "llama a /api/version");
    assert.ok(huboLimpiar(cmds), "siempre corre limpiar");
  });

  await prueba("no arranca: no se sube", async () => {
    const { error, pushes, comandos: cmds } = await subirCon("muere");
    assert.equal(pushes, 0, "el git push falso NUNCA se llamó");
    assert.ok(error instanceof ErrorDeEtapa, error?.stack);
    assert.match(error.message, /^La prueba de arranque falló\./);
    assert.match(error.message, /Últimas líneas del log de la prueba de arranque:/);
    assert.match(error.message, /Missing env AUTH_SECRET/);
    assert.match(error.message, /Causa \(en sencillo\): Faltó una configuración del servidor al arrancar\./);
    assert.doesNotMatch(error.message, /No quedó causa/);
    assert.ok(huboLimpiar(cmds), "siempre corre limpiar, también cuando falla");
  });

  await prueba("apagada (activo: false) o sin el bloque: la prueba no corre y la subida sigue", async () => {
    for (const delRepo of [{ pruebaDeArranque: { ...REPO_CONFIG.pruebaDeArranque, activo: false } }, { pruebaDeArranque: undefined }]) {
      const { pushes, comandos: cmds } = await subirCon("muere", configDe(delRepo));
      assert.ok(pushes >= 1);
      assert.equal(cmds.length, 0, "ningún comando al servidor");
    }
  });

  await prueba("sin memoria ni disco al armar la imagen: se salta (ok, salto) y la subida sigue", async () => {
    const ejecutar = async (remoto) => (remoto.includes("docker build") ? { codigo: 1, salida: "", errores: "failed to build: Cannot allocate memory" } : { codigo: 0, salida: remoto.includes("json") ? '["A=1"]' : "", errores: "" });
    const resultado = await pruebaDeArranque({ repo: configDe().repos.aizencrm, commit: COMMIT, carpeta: REPO, ejecutar });
    assert.equal(resultado.ok, true);
    assert.equal(resultado.salto, true);
    assert.match(resultado.motivo, /Cannot allocate memory/);
  });

  await prueba("falla el ssh: reintenta una vez antes de contarlo como falla del cambio", async () => {
    let intentos = 0;
    const ejecutar = async (remoto) => {
      if (remoto.startsWith("docker inspect") && remoto.includes("Config.Env")) {
        intentos += 1;
        return intentos === 1 ? { codigo: 255, salida: "", errores: "ssh: connect to host x port 22: Connection refused" } : { codigo: 1, salida: "", errores: "No such container" };
      }
      return { codigo: 0, salida: "", errores: "" };
    };
    const resultado = await pruebaDeArranque({ repo: configDe().repos.aizencrm, commit: COMMIT, carpeta: REPO, ejecutar, dormir: async () => {} });
    assert.equal(intentos, 2, "un reintento y no más");
    assert.equal(resultado.ok, false);
  });

  await prueba("config: el bloque es opcional y se valida", () => {
    assert.equal(configDe({ pruebaDeArranque: undefined }).repos.aizencrm.pruebaDeArranque, null);
    assert.equal(configDe().repos.aizencrm.pruebaDeArranque.esperar.segundos, 3);
    assert.throws(() => configDe({ pruebaDeArranque: { activo: true, contenedor: "crm-app" } }), /pruebaDeArranque\.construir/);
    assert.throws(() => configDe({ pruebaDeArranque: { ...REPO_CONFIG.pruebaDeArranque, correr: "docker run -d --name {nombre} --network host {imagen}" } }), /--network {red}/);
    assert.throws(() => configDe({ pruebaDeArranque: { ...REPO_CONFIG.pruebaDeArranque, contenedor: "<contenedor>" } }), /contenedor/);
  });
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}
console.log(`${pruebas} pruebas ok`);
