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
import { causaDeLaSubidaFallida, comandoDeLogsDesde, textoDelLogVacio } from "../lib/diagnostico.mjs";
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
// Un `claude` falso para el arreglo automático (10-dic-2026): deja un archivo nuevo en la carpeta y anota cada llamada con su prompt.
const CLAUDE_LOG = path.join(T, "claude.log");
const CLAUDE_FALSO = path.join(T, "claude-arranque.mjs");
fs.writeFileSync(
  CLAUDE_FALSO,
  'import fs from "node:fs";\nlet e = "";\nfor await (const p of process.stdin) e += p;\nfs.appendFileSync(process.env.CLAUDE_LOG_ARRANQUE, JSON.stringify({ cwd: process.cwd(), prompt: e }) + "\\n");\nfs.writeFileSync("arreglo-del-arranque.txt", "arreglado\\n");\nconsole.log(JSON.stringify({ type: "result", result: "Agregué un archivo." }));\n',
);
process.env.CLAUDE_LOG_ARRANQUE = CLAUDE_LOG;
const llamadasDeClaude = () => (fs.existsSync(CLAUDE_LOG) ? fs.readFileSync(CLAUDE_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const configDe = (bloque = BLOQUE) =>
  completarConfig({
    comandoClaude: [process.execPath, CLAUDE_FALSO],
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
const avisos = [];
const crmFalso = { aviso: async (texto, tipo, tarjetaId) => void avisos.push({ texto, tipo, tarjetaId }) };
const subirCon = (config, tarjeta) => subir({ config, registro: registroFalso(), alSoltarPuesto: () => {}, fase: () => {}, crm: crmFalso }, tarjeta);
const reiniciar = () => {
  avisos.length = 0;
  fs.rmSync(CLAUDE_LOG, { force: true });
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

  await prueba("falla dos veces: aviso arranque", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "muere";
    const mainAntes = g(REMOTO, "rev-parse", "main");
    const { rama, commit } = ramaNueva("muere-dos-veces");
    let error;
    try {
      await subirCon(configDe(), tarjetaDe("dddddddd5", rama, commit));
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof ErrorDeEtapa, `lanzó ErrorDeEtapa (la tarjeta queda en ERROR): ${error}`);
    assert.equal(pushes().length, 0, "no hubo push");
    assert.equal(g(REMOTO, "rev-parse", "main"), mainAntes, "main no se movió");
    // El log y la causa quedan en el error de la tarjeta.
    assert.match(error.message, /^La prueba de arranque falló\./);
    assert.match(error.message, /Missing env AUTH_SECRET_NUEVA/, "trae el log");
    assert.match(error.message, /Falta una variable: AUTH_SECRET_NUEVA/, "la causa nombra la variable");
    assert.match(error.message, /arreglo automático/);
    assert.ok(!/No quedó causa/.test(error.message));
    // UN intento de arreglo (la sesión corta de Claude) con el log y la causa en el prompt.
    const claudes = llamadasDeClaude();
    assert.equal(claudes.length, 1, "un solo intento de arreglo");
    assert.match(claudes[0].prompt, /Missing env AUTH_SECRET_NUEVA/);
    assert.match(claudes[0].prompt, /AUTH_SECRET_NUEVA/);
    // La prueba corrió dos veces (la 1.ª, y la repetida con el arreglo): dos `docker build`.
    assert.equal(comandosSsh().filter((c) => /docker build /.test(c)).length, 2, "repitió la prueba de arranque");
    // UN solo aviso «arranque» a la tarjeta, de 3 líneas o menos y sencillo.
    assert.equal(avisos.length, 1, `un solo aviso: ${JSON.stringify(avisos)}`);
    assert.equal(avisos[0].tipo, "arranque");
    assert.equal(avisos[0].tarjetaId, "dddddddd5");
    assert.ok(avisos[0].texto.split("\n").length <= 3, avisos[0].texto);
    assert.match(avisos[0].texto, /Cambio de prueba/);
    assert.match(avisos[0].texto, /AUTH_SECRET_NUEVA/);
  });

  await prueba("migración: el arreglo pide una migración nueva, aditiva y escrita a mano", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "muere";
    // El log del servidor de la prueba trae un error de migración (P3009) en vez de la variable.
    const { rama, commit } = ramaNueva("migracion-arranque");
    process.env.SSH_FALSO_ARRANQUE_LOG_MIGRACION = "1";
    try {
      await subirCon(configDe(), tarjetaDe("eeeeeeee6", rama, commit)).catch(() => null);
    } finally {
      delete process.env.SSH_FALSO_ARRANQUE_LOG_MIGRACION;
    }
    const [llamada] = llamadasDeClaude();
    assert.ok(llamada, "pidió el arreglo");
    assert.match(llamada.prompt, /migración NUEVA, aditiva, escrita a mano/);
    assert.match(llamada.prompt, /BEGIN\/COMMIT y guardas IF NOT EXISTS/);
    assert.equal(avisos.length, 1);
  });

  await prueba("log vacío: dice el comando y qué devolvió", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "log-vacio";
    const mainAntes = g(REMOTO, "rev-parse", "main");
    const { rama, commit } = ramaNueva("log-vacio");
    let error;
    try {
      await subirCon(configDe(), tarjetaDe("ffffffff7", rama, commit));
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof ErrorDeEtapa, `${error}`);
    assert.equal(pushes().length, 0);
    assert.equal(g(REMOTO, "rev-parse", "main"), mainAntes);
    assert.match(error.message, /Comando: docker logs --tail 60 prueba-arranque-[0-9a-f]+ 2>&1 \/ Devolvió: salió con código 0, sin escribir nada en stderr/);
    assert.ok(!/No quedó causa|\(el log de la prueba quedó vacío\)/.test(error.message), error.message);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0].tipo, "arranque");
  });

  await prueba("diagnóstico: falta una variable con su nombre, log --since y texto de log vacío", () => {
    for (const log of ["Error: Missing env AUTH_SECRET_NUEVA", "Environment variable not found: DATABASE_URL", "Error: la environment variable DATABASE_URL es obligatoria", "ReferenceError: SMTP_HOST is not defined"]) {
      const causa = causaDeLaSubidaFallida({ logs: log });
      assert.equal(causa.clase, "arranque", log);
      assert.match(causa.sencilla, /Faltó una configuración del servidor al arrancar\. Falta una variable: [A-Z_]+\./, log);
      assert.equal(causa.variable, log.match(/[A-Z]+_[A-Z_]+/)[0]);
    }
    assert.equal(causaDeLaSubidaFallida({ logs: "ReferenceError: x is not defined" }).clase, "codigo", "una variable de JavaScript no es una variable del servidor");
    const desde = Date.parse("2026-12-10T15:30:00.000Z");
    assert.equal(comandoDeLogsDesde("docker logs --since 3m --tail 400 crm 2>&1", desde), "docker logs --since 2026-12-10T15:30:00.000Z --tail 400 crm 2>&1");
    assert.equal(comandoDeLogsDesde("docker logs --since=10m --tail 400 g 2>&1", desde), "docker logs --since 2026-12-10T15:30:00.000Z --tail 400 g 2>&1");
    assert.equal(comandoDeLogsDesde("docker logs --tail 60 x", desde), "docker logs --since 2026-12-10T15:30:00.000Z --tail 60 x");
    assert.equal(comandoDeLogsDesde("logs-falso", desde), "logs-falso", "un comando que no es docker logs queda igual");
    assert.equal(textoDelLogVacio({ comando: "docker logs x", codigo: 1, errores: "No such container: x" }), "Comando: docker logs x / Devolvió: salió con código 1, stderr: No such container: x");
    assert.match(textoDelLogVacio({ comando: "docker logs x", codigo: 0 }), /^Comando: docker logs x \/ Devolvió: salió con código 0, sin escribir nada en stderr$/);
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
