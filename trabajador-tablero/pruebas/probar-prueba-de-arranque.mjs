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
import { SIN_REPARACION_AUTOMATICA, conLogDesde, nombreDeLaVariable, causaDeLaSubidaFallida, textoSinLineasDeLog } from "../lib/diagnostico.mjs";
import { ErrorDeEtapa, subir, textoDelAvisoDeArranque } from "../lib/etapas.mjs";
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
const LOG_CLAUDE = path.join(T, "claude.log");
process.env.CLAUDE_FALSO_LOG = LOG_CLAUDE;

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
    comandoClaude: [process.execPath, path.join(AQUI, "claude-falso.mjs")],
    repos: { aizencrm: { subirSolo: false, ramaBase: "main", remoto: "origin", ruta: REPO, verificar: [], pruebas: [], ...(bloque === null ? {} : { pruebaDeArranque: bloque }) } },
  });
const registroFalso = () => ({ info: () => {}, aviso: () => {}, error: () => {}, carpeta: null, guardarIntento: () => null });
const tarjetaDe = (id, rama, commit, titulo = "Cambio de prueba") => ({ id, titulo, repo: "aizencrm", estado: "SUBIENDO", plan: "El plan", resultado: { paso: true, rama, commit, base: BASE, subeSolo: true } });
/** El crm falso: anota cada crm.aviso(texto, tipo, tarjetaId). */
const avisos = [];
const crmFalso = { aviso: async (texto, tipo, tarjetaId) => void avisos.push({ texto, tipo, tarjetaId }) };
const subirCon = (config, tarjeta) => subir({ config, crm: crmFalso, registro: registroFalso(), alSoltarPuesto: () => {}, fase: () => {} }, tarjeta);
const leerJson = (archivo) => (fs.existsSync(archivo) ? fs.readFileSync(archivo, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const reiniciar = () => {
  fs.rmSync(LOG_SSH, { force: true });
  fs.rmSync(PUSHES, { force: true });
  fs.rmSync(`${LOG_CLAUDE}.arreglo`, { force: true });
  avisos.length = 0;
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
      await subirCon(configDe(), tarjetaDe("dddddddd5", rama, commit, "Variable nueva"));
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof ErrorDeEtapa, `lanzó ErrorDeEtapa: ${error}`);
    // UN solo aviso «arranque», de 3 líneas o menos, con la tarjeta.
    assert.equal(avisos.length, 1, `crm.aviso se llamó una sola vez: ${JSON.stringify(avisos)}`);
    assert.equal(avisos[0].tipo, "arranque");
    assert.equal(avisos[0].tarjetaId, "dddddddd5");
    assert.ok(avisos[0].texto.split("\n").length <= 3, avisos[0].texto);
    assert.match(avisos[0].texto, /Variable nueva/);
    assert.match(avisos[0].texto, /Causa: .*AUTH_SECRET_NUEVA/, "la causa nombra la variable que falta");
    // No hubo push, ni se tocó main.
    assert.equal(pushes().length, 0, "el git push NUNCA se llamó");
    assert.equal(g(REMOTO, "rev-parse", "main"), mainAntes, "main no se movió");
    // La tarjeta queda en ERROR con el log, sin reparación automática del Coordinador (ni «Arreglo de subida»: no hubo reversión).
    assert.equal(error.categoria, "prueba_de_arranque");
    assert.ok(SIN_REPARACION_AUTOMATICA.includes(error.categoria), "no se repara más");
    assert.equal(error.reversion, null, "no se subió nada: no hay reversión ni arreglo de subida");
    assert.match(error.message, /^La prueba de arranque falló\. Falló dos veces/);
    assert.match(error.message, /Missing env AUTH_SECRET_NUEVA/, "el log va en el error");
    // UNA sola reparación, con el log y la causa; y el ensayo + la prueba se repitieron (dos builds).
    const arreglos = leerJson(`${LOG_CLAUDE}.arreglo`);
    assert.equal(arreglos.length, 1, "una sola reparación");
    const prohibidas = arreglos[0].argumentos.slice(arreglos[0].argumentos.indexOf("--disallowedTools") + 1);
    assert.ok(["Bash", "Read(**/.env*)", "Edit(**/.env*)", "Write(**/.env*)"].every((h) => prohibidas.includes(h)), `herramientas prohibidas: ${prohibidas.join(" ")}`);
    assert.match(arreglos[0].prompt, /Missing env AUTH_SECRET_NUEVA/);
    assert.match(arreglos[0].prompt, /CAUSA: Faltó una configuración del servidor/);
    assert.ok(!/migraci[oó]n nueva/i.test(arreglos[0].prompt) && !/MIGRACIÓN/.test(arreglos[0].prompt), "no es de migración");
    assert.equal(comandosSsh().filter((c) => /docker build/.test(c)).length, 2, "la prueba de arranque se repitió");
  });

  await prueba("falla y la reparación lo arregla: se sube", async () => {
    reiniciar();
    // Muere la 1.ª vez y arranca la 2.ª: el escenario (en un archivo, porque el ssh ya lleva su entorno) cambia al armar la 2.ª imagen.
    const escenario = path.join(T, "escenario.txt");
    process.env.SSH_FALSO_ARRANQUE_ARCHIVO = escenario;
    fs.writeFileSync(escenario, "muere");
    const cambiar = setInterval(() => {
      if (comandosSsh().filter((c) => /docker build/.test(c)).length >= 2) fs.writeFileSync(escenario, "arranca");
    }, 2);
    const { rama, commit } = ramaNueva("se-arregla");
    try {
      const resultado = await subirCon(configDe(), tarjetaDe("eeeeeeee6", rama, commit));
      assert.equal(pushes().length, 1, "sube después de arreglarlo");
      assert.equal(avisos.length, 0, "sin aviso: se arregló solo");
      assert.ok(resultado.pruebas.some((linea) => /la reparación automática lo arregló/.test(linea)), resultado.pruebas.join(" | "));
      assert.equal(leerJson(`${LOG_CLAUDE}.arreglo`).length, 1);
    } finally {
      clearInterval(cambiar);
      delete process.env.SSH_FALSO_ARRANQUE_ARCHIVO;
    }
  });

  await prueba("log vacío: dice el comando y qué devolvió", async () => {
    reiniciar();
    process.env.SSH_FALSO_ARRANQUE = "muere-sin-log";
    const { rama, commit } = ramaNueva("sin-log");
    let error;
    try {
      // [arreglo-nada]: la reparación no cambia nada, así que se avisa sin repetir la prueba.
      await subirCon(configDe(), tarjetaDe("ffffffff7", rama, commit, "Sin log [arreglo-nada]"));
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof ErrorDeEtapa, `lanzó ErrorDeEtapa: ${error}`);
    assert.match(error.message, /Comando: docker logs --tail 60 prueba-arranque-[0-9a-f]+ 2>&1 \/ Devolvió: código 0; stderr: vacío/, error.message);
    assert.ok(!/No quedó causa|\(el log de la prueba quedó vacío\)/.test(error.message), "nunca un error vacío");
    assert.equal(pushes().length, 0);
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0].tipo, "arranque");
  });

  await prueba("diagnóstico: variable que falta con su nombre, --since y texto sin líneas", () => {
    for (const [log, nombre] of [
      ["Error: Missing env AUTH_SECRET", "AUTH_SECRET"],
      ["Error: Environment variable not found: DATABASE_URL.", "DATABASE_URL"],
      ["throw new Error('Invalid environment variable \"STRIPE_KEY\"')", "STRIPE_KEY"],
      ["ReferenceError: AUTH_URL is not defined", "AUTH_URL"],
    ]) {
      assert.equal(nombreDeLaVariable(log), nombre, log);
      const causa = causaDeLaSubidaFallida({ motivo: "", logs: log });
      assert.equal(causa.clase, "arranque", log);
      assert.match(causa.sencilla, new RegExp(`Falta una variable: ${nombre}\\.`), causa.sencilla);
    }
    // «x is not defined» en minúsculas es un error del programa, no una variable.
    assert.equal(causaDeLaSubidaFallida({ motivo: "", logs: "ReferenceError: saludo is not defined" }).clase, "codigo");
    const desde = Date.UTC(2026, 11, 10, 15, 30, 5, 123);
    assert.equal(conLogDesde("docker logs --since 3m --tail 400 crm 2>&1", desde), "docker logs --since 2026-12-10T15:30:05Z --tail 400 crm 2>&1");
    assert.equal(conLogDesde("docker logs --since=10m crm", desde), "docker logs --since 2026-12-10T15:30:05Z crm");
    assert.equal(conLogDesde("docker logs --tail 60 crm", desde), "docker logs --since 2026-12-10T15:30:05Z --tail 60 crm");
    assert.equal(conLogDesde("logs-falso-arranque", desde), "logs-falso-arranque", "un guion propio queda como está");
    assert.equal(textoSinLineasDeLog("docker logs x", { codigo: 1, salida: "", errores: "No such container: x" }), "Comando: docker logs x / Devolvió: código 1; stderr: No such container: x; stdout: vacío");
    assert.match(textoSinLineasDeLog(["ssh", "h", "docker logs x"], { vencido: true }), /^Comando: ssh h docker logs x \/ Devolvió: se agotó el tiempo; stderr: vacío/);
  });

  await prueba("el aviso «arranque»: 3 líneas o menos, en sencillo", () => {
    const falla = { causa: causaDeLaSubidaFallida({ motivo: "", logs: "Error: Missing env AUTH_SECRET" }), lineas: "x", motivo: "" };
    const texto = textoDelAvisoDeArranque("Una tarjeta con un título muy largo ".repeat(10), { falla, porQue: "falló otra vez después de la reparación" });
    assert.ok(texto.split("\n").length <= 3, texto);
    assert.ok(texto.length <= 500, `${texto.length}`);
    assert.match(texto, /^No se subió "/);
    assert.match(texto, /Causa: .*AUTH_SECRET/);
    // Nunca una línea cruda del log por WhatsApp (una URL con clave, un valor de variable).
    const conClave = { ...falla, causa: causaDeLaSubidaFallida({ motivo: "", logs: "Error: Missing env AUTH_SECRET en postgresql://usuario:clave-larga@db:5432/x" }) };
    assert.ok(!/clave-larga|postgresql:/.test(textoDelAvisoDeArranque("X", { falla: conClave, porQue: "falló" })));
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
