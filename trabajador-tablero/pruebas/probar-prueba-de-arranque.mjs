// Pruebas de la prueba de arranque antes de subir (10-dic-2026, parte 1 de «Coordinador autónomo»). Sin red ni servidor de verdad:
//   node trabajador-tablero/pruebas/probar-prueba-de-arranque.mjs   (también corre dentro de npm run test:trabajador-tablero)
// Un repo git temporal con su "origin" (con un gancho que anota cada push a main: el «git push falso»), el ssh falso de siempre
// con el escenario `arranca` o `muere`, y subir() de verdad.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { completarConfig } from "../lib/config.mjs";
import { ErrorDeEtapa, subir } from "../lib/etapas.mjs";
import { censurar, pruebaDeArranque } from "../lib/prueba-de-arranque.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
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
const LOG_SSH = path.join(T, "ssh.log");
process.env.SSH_FALSO_LOG = LOG_SSH;

fs.mkdirSync(REPO);
execFileSync("git", ["init", "--bare", "-b", "main", REMOTO], { stdio: "ignore" });
g(REPO, "init", "-b", "main");
fs.writeFileSync(path.join(REPO, "package.json"), '{ "name": "aizencrm-de-prueba", "private": true }\n');
g(REPO, "add", "-A");
g(REPO, "commit", "-m", "base");
g(REPO, "remote", "add", "origin", REMOTO);
g(REPO, "push", "-q", "-u", "origin", "main");
const BASE = g(REPO, "rev-parse", "HEAD");

/** Una rama del Coordinador con un archivo nuevo, ya en el remoto. */
function ramaNueva(nombre) {
  const rama = `tablero/${nombre}`;
  g(REPO, "checkout", "-q", "-b", rama, BASE);
  fs.writeFileSync(path.join(REPO, `${nombre}.txt`), `${nombre}\n`);
  g(REPO, "add", "-A");
  g(REPO, "commit", "-m", `cambio ${nombre}`);
  g(REPO, "push", "-q", "origin", rama);
  const commit = g(REPO, "rev-parse", "HEAD");
  g(REPO, "checkout", "-q", "main");
  return { rama, commit };
}
// El «git push falso»: cada push que llega a main queda anotado (se instala después de preparar el repo).
const gancho = path.join(REMOTO, "hooks", "pre-receive");
fs.writeFileSync(gancho, `#!/bin/sh\nwhile read viejo nuevo ref; do [ "$ref" = "refs/heads/main" ] && echo "$nuevo" >> "${PUSHES.replace(/\\/g, "/")}"; done\nexit 0\n`, { mode: 0o755 });
const pushes = () => (fs.existsSync(PUSHES) ? fs.readFileSync(PUSHES, "utf8").split("\n").filter(Boolean) : []);
const comandosSsh = () => (fs.existsSync(LOG_SSH) ? fs.readFileSync(LOG_SSH, "utf8").split("\n").filter(Boolean).map((linea) => JSON.parse(linea).remoto) : []);

const BLOQUE = {
  activo: true,
  construir: "nice -n 19 docker build --build-arg NEXT_PUBLIC_DEPLOYMENT_ID={commit} -t {imagen} -",
  variables: "docker inspect -f '{{json .Config.Env}}' crm-app",
  correr: "docker run -d --name {nombre} --network {red} --memory 1g --env-file /dev/stdin {imagen}",
  esperar: { url: "/api/version", segundos: 1 },
  logs: "docker logs --tail 60 {nombre} 2>&1",
  limpiar: "docker rm -f {nombre} {baseDeDatos}; docker network rm {red}; docker rmi -f {imagen}; true",
};
const configDe = (bloque = BLOQUE) =>
  completarConfig({
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: path.join(T, "trabajo"),
    nube: { activa: false },
    limites: { esperaMaximaMinutos: 0 },
    git: { nombre: "Trabajador de prueba", correo: "trabajador@x.co" },
    ssh: { comando: [process.execPath, path.join(AQUI, "ssh-falso.mjs")], destino: "prueba@servidor-falso", psql: "psql -U postgres" },
    repos: { aizencrm: { subirSolo: false, ramaBase: "main", remoto: "origin", ruta: REPO, verificar: [], pruebas: [], ...(bloque === null ? {} : { pruebaDeArranque: bloque }) } },
  });
const registroFalso = () => ({ info: () => {}, aviso: () => {}, error: () => {}, carpeta: null, guardarIntento: () => null });
const tarjetaDe = (id, rama, commit) => ({ id, titulo: "Cambio de prueba", repo: "aizencrm", estado: "SUBIENDO", plan: "El plan", resultado: { paso: true, rama, commit, base: BASE, subeSolo: true } });
const subirCon = (config, tarjeta) => subir({ config, registro: registroFalso(), alSoltarPuesto: () => {}, fase: () => {} }, tarjeta);
const reiniciar = () => {
  fs.rmSync(LOG_SSH, { force: true });
  fs.rmSync(PUSHES, { force: true });
};

try {
  await prueba("arranca: se sube", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "arranca";
    const { rama, commit } = ramaNueva("arranca");
    const resultado = await subirCon(configDe(), tarjetaDe("aaaaaaaa1", rama, commit));
    assert.equal(pushes().length, 1, "el push se llamó");
    assert.ok(resultado.pruebas.some((linea) => /^✔ prueba de arranque: respondió en \d+ s$/.test(linea)), resultado.pruebas.join(" | "));
    const comandos = comandosSsh();
    assert.ok(comandos.some((c) => /^nice -n 19 docker build /.test(c)), "armó la imagen con prioridad baja");
    assert.ok(comandos.some((c) => /^docker network create --internal /.test(c)), "red interna");
    assert.ok(comandos.some((c) => c.startsWith("docker run -d --name prueba-arranque-") && c.includes("--env-file")), "prendió el contenedor de prueba");
    assert.ok(!comandos.some((c) => /\s-p\s|--publish/.test(c)), "sin puertos al exterior");
    assert.ok(comandos.some((c) => c.startsWith("docker rm -f prueba-arranque-")), "corrió limpiar");
    // Las variables de producción entraron por stdin (--env-file), con DATABASE_URL de la base desechable y sin ir en la línea de comandos.
    const llamadas = fs.readFileSync(LOG_SSH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const corrida = llamadas.find((l) => l.remoto.startsWith("docker run -d --name prueba-arranque-") && l.remoto.includes("--env-file"));
    assert.match(corrida.entrada, /^AUTH_SECRET=clave-falsa$/m, "las mismas variables de producción");
    assert.match(corrida.entrada, /^DATABASE_URL=postgresql:\/\/prueba:prueba@prueba-arranque-[0-9a-f]+-db:5432\/prueba$/m, "DATABASE_URL de la base desechable");
    assert.match(corrida.entrada, /^PRUEBA_DE_ARRANQUE=1$/m);
    assert.ok(!llamadas.some((l) => l.remoto.includes("clave-falsa") || l.remoto.includes("secreto")), "ninguna variable viaja en la línea de comandos");
  });

  await prueba("no arranca: no se sube", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "muere";
    const mainAntes = g(REMOTO, "rev-parse", "main");
    const { rama, commit } = ramaNueva("muere");
    let error;
    try {
      await subirCon(configDe(), tarjetaDe("bbbbbbbb2", rama, commit));
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof ErrorDeEtapa, `lanzó ErrorDeEtapa: ${error}`);
    assert.equal(pushes().length, 0, "el git push NUNCA se llamó");
    assert.match(error.message, /^La prueba de arranque falló\./);
    assert.match(error.message, /Últimas líneas del log de la prueba de arranque:/);
    assert.match(error.message, /Missing env AUTH_SECRET_NUEVA/);
    assert.match(error.message, /Causa \(en sencillo\): Faltó una configuración del servidor al arrancar\./);
    assert.ok(!/No quedó causa/.test(error.message), "trae causa");
    assert.ok(comandosSsh().some((c) => c.startsWith("docker rm -f prueba-arranque-")), "corrió limpiar aunque falló");
    assert.equal(g(REMOTO, "rev-parse", "main"), mainAntes, "main no se movió");
  });

  await prueba("apagada o sin el bloque: no corre ni toca el servidor", async () => {
    for (const bloque of [null, { ...BLOQUE, activo: false }]) {
      reiniciar();
      process.env.SSH_FALSO_ARRANQUE = "muere";
      const config = configDe(bloque);
      const { rama, commit } = ramaNueva(`apagada-${bloque ? "off" : "sin"}`);
      const resultado = await subirCon(config, tarjetaDe(`cccccccc${bloque ? 3 : 4}`, rama, commit));
      assert.equal(pushes().length, 1, "sube como siempre");
      assert.ok(!resultado.pruebas.some((linea) => /prueba de arranque/.test(linea)));
      assert.ok(!comandosSsh().some((c) => /docker build|docker run/.test(c)), "no armó ni prendió nada");
      // El push anterior movió main: la rama siguiente parte de la base de siempre y el rebase la acomoda.
    }
  });

  await prueba("sin memoria o disco al armar la imagen: se salta, sigue la subida y limpia", async () => {
    const falso = (salida, codigo) => async (comando) => {
      const remoto = comando.at(-1);
      if (/docker build/.test(remoto)) return { codigo, salida: "", errores: salida };
      return { codigo: 0, salida: "", errores: "" };
    };
    let n = 0;
    for (const [texto, codigo] of [["fatal error: Cannot allocate memory", 1], ["write /x: no space left on device", 1], ["", 137]]) {
      const vistos = [];
      const ejecutar = async (comando, opciones) => (vistos.push(comando.at(-1)), falso(texto, codigo)(comando, opciones));
      const { commit } = ramaNueva(`memoria-${(n += 1)}`);
      const r = await pruebaDeArranque({ repo: { pruebaDeArranque: configDe().repos.aizencrm.pruebaDeArranque }, commit, carpeta: REPO, ejecutar, ssh: { comando: ["ssh"], destino: "x" } });
      assert.equal(r.ok, true);
      assert.equal(r.salto, true);
      assert.match(r.motivo, /memoria|disco/);
      assert.ok(vistos.some((c) => c.startsWith("docker rm -f ")), "limpió");
    }
  });

  await prueba("falla del ssh: reintenta una vez antes de contarla", async () => {
    let intentos = 0;
    const ejecutar = async (comando) => {
      const remoto = comando.at(-1);
      if (remoto.startsWith("docker network create")) {
        intentos += 1;
        return intentos === 1 ? { codigo: 255, salida: "", errores: "ssh: connect to host x port 22: Connection refused" } : { codigo: 0, salida: "", errores: "" };
      }
      return { codigo: 1, salida: "", errores: "falla del cambio" };
    };
    const { commit } = ramaNueva("reintento");
    const r = await pruebaDeArranque({ repo: { pruebaDeArranque: BLOQUE }, commit, carpeta: REPO, ejecutar, ssh: { comando: ["ssh"], destino: "x" } });
    assert.equal(intentos, 2, "volvió a intentar la red");
    assert.equal(r.ok, false);
  });

  await prueba("seguridad: el log no filtra valores de producción y la limpieza corre sin la señal de la tarjeta", async () => {
    const llamadas = [];
    const ejecutar = async (comando, opciones) => {
      const remoto = comando.at(-1);
      llamadas.push({ remoto, sinSenal: opciones.sinSenal === true });
      if (remoto.startsWith("docker inspect -f '{{json")) return { codigo: 0, salida: JSON.stringify(["AUTH_SECRET=super-secreto-123", "NODE_ENV=production"]), errores: "" };
      if (remoto.startsWith("curl ")) return { codigo: 7, salida: "\n000", errores: "" };
      if (remoto.startsWith("docker logs")) return { codigo: 0, salida: "Error: AUTH_SECRET=super-secreto-123 no sirve\npostgresql://usuario:clave-larga@db:5432/x", errores: "" };
      return { codigo: 0, salida: "", errores: "" };
    };
    const { commit } = ramaNueva("secretos");
    const r = await pruebaDeArranque({ repo: { pruebaDeArranque: BLOQUE }, commit, carpeta: REPO, ejecutar, ssh: { comando: ["ssh"], destino: "x" } });
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes("super-secreto-123") && !JSON.stringify(r).includes("clave-larga"), JSON.stringify(r));
    assert.ok(r.lineasLog.some((l) => /AUTH_SECRET=\*\*\*/.test(l)));
    assert.equal(censurar("https://u:p@h/x"), "https://u:***@h/x");
    assert.equal(llamadas.find((l) => l.remoto.startsWith("docker rm -f")).sinSenal, true, "limpiar no hereda la señal de la tarjeta");
  });

  await prueba("config: el bloque se valida y una config sin él sigue cargando", () => {
    assert.equal(configDe(null).repos.aizencrm.pruebaDeArranque, null);
    assert.equal(configDe({ activo: false }).repos.aizencrm.pruebaDeArranque.activo, false);
    const completo = configDe().repos.aizencrm.pruebaDeArranque;
    assert.equal(completo.esperar.segundos, 1);
    assert.equal(configDe({ ...BLOQUE, esperar: undefined }).repos.aizencrm.pruebaDeArranque.esperar.segundos, 300);
    assert.equal(configDe({ ...BLOQUE, esperar: undefined }).repos.aizencrm.pruebaDeArranque.esperar.url, "/api/version");
    assert.throws(() => configDe({ ...BLOQUE, activo: "si" }), /pruebaDeArranque\.activo/);
    assert.throws(() => configDe({ ...BLOQUE, limpiar: "" }), /pruebaDeArranque\.limpiar/);
    assert.throws(() => configDe({ ...BLOQUE, esperar: { segundos: -1 } }), /esperar\.segundos/);
  });

  console.log(`\n${pruebas} pruebas de la prueba de arranque OK`);
} finally {
  delete process.env.SSH_FALSO_ARRANQUE;
  fs.rmSync(T, { recursive: true, force: true });
}
