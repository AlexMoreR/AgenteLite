// Prueba de arranque antes de subir (10-dic-2026, parte 1 de «Coordinador autónomo»): antes de mandar a main, se arma la
// imagen de producción del commit en el servidor y se prende en un contenedor de prueba. Si no responde, no se sube.
//
// Todo va por ssh (config.ssh.comando + config.ssh.destino) con los comandos de repo.pruebaDeArranque:
//   1. red interna de docker (sin salida al exterior) y un Postgres vacío desechable;
//   2. `git archive <commit> | ssh … nice docker build -` (comando `construir`), una prueba a la vez;
//   3. las variables del contenedor de producción (`variables`, un docker inspect) entran al de prueba por stdin
//      (--env-file): nunca van en la línea de comandos ni en los logs. Solo cambian DATABASE_URL, el puerto y se agrega
//      PRUEBA_DE_ARRANQUE=1; el nombre, la memoria, la red y la ausencia de puertos al exterior los pone `correr`;
//   4. se espera hasta esperar.segundos a que esperar.url responda 200 con el commit;
//   5. se guardan las últimas 60 líneas del log y SIEMPRE se corre `limpiar` (contenedores, base, red e imagen).
// Nunca lanza: devuelve { ok, segundos, lineasLog, salto?, motivo?, ultimoComando? } (ultimoComando: el último comando del servidor,
// su código y su stderr; sirve para explicar un log vacío).
import { spawn } from "node:child_process";
import { correr } from "./procesos.mjs";

export const LINEAS_DE_LOG = 60;
export const SEGUNDOS_POR_DEFECTO = 300;
export const RUTA_POR_DEFECTO = "/api/version";
/** El puerto con que arranca la app de prueba (distinto del de producción). */
export const PUERTO_DE_PRUEBA = 3999;
const IMAGEN_POSTGRES = "postgres:16-alpine";
const MINUTO = 60_000;

/** Lo que cuenta como "no hay memoria o disco para armar la imagen": no es culpa del cambio y no frena la subida. */
const SIN_RECURSOS = /Cannot allocate memory|no space left on device|exit code:? 137|exit status 137|returned a non-zero code: 137|\bKilled\b/i;
/** Fallas de la red o del ssh: se reintenta una vez antes de contarlas como falla del cambio. */
const RED_O_SSH = /ssh: connect to host|Connection (?:refused|timed out|reset|closed)|Could not resolve hostname|kex_exchange_identification|Broken pipe|Network is unreachable|No route to host/i;

// Una prueba a la vez: la segunda espera a que termine la primera (el servidor es chico).
let fila = Promise.resolve();

const esperar = (ms) => new Promise((listo) => setTimeout(listo, ms));

/** Reemplaza {llave} por su valor en un comando de texto. */
const conValores = (texto, valores) => String(texto).replace(/\{(\w+)\}/g, (parte, llave) => (llave in valores ? String(valores[llave]) : parte));

/** Las últimas `maximo` líneas con algo escrito. */
const ultimasLineas = (texto, maximo = LINEAS_DE_LOG) =>
  String(texto ?? "")
    .split(/\r?\n/)
    .filter((linea) => linea.trim())
    .slice(-maximo)
    .map((linea) => (linea.length > 400 ? `${linea.slice(0, 400)}…` : linea));

/** Quita de un texto los valores secretos de producción (6 caracteres o más) y las claves de las URL (usuario:clave@). */
export function censurar(texto, secretos = []) {
  let limpio = String(texto ?? "").replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:@/]+):[^\s@/]+@/gi, "$1:***@");
  for (const secreto of secretos) if (secreto.length >= 6) limpio = limpio.split(secreto).join("***");
  return limpio;
}

/** `git archive <commit>` como Buffer (el contexto de `docker build -`). */
function archivarCommit(carpeta, commit) {
  return new Promise((resolver, rechazar) => {
    const hijo = spawn("git", ["archive", "--format=tar", commit], { cwd: carpeta, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const trozos = [];
    let errores = "";
    hijo.stdout.on("data", (dato) => trozos.push(dato));
    hijo.stderr.on("data", (dato) => (errores += dato.toString("utf8")));
    hijo.on("error", rechazar);
    hijo.on("close", (codigo) => (codigo === 0 ? resolver(Buffer.concat(trozos)) : rechazar(new Error(`git archive falló (${codigo}): ${errores.trim()}`))));
  });
}

/** Las variables de `docker inspect -f '{{json .Config.Env}}'` (o una por línea) -> { NOMBRE: valor }. */
export function variablesDeLaSalida(salida) {
  const texto = String(salida ?? "").trim();
  let lista = null;
  try {
    const leido = JSON.parse(texto);
    if (Array.isArray(leido)) lista = leido.map(String);
  } catch {
    // No era JSON: una variable por línea.
  }
  lista ??= texto.split(/\r?\n/);
  const variables = {};
  for (const linea of lista) {
    const calce = String(linea).match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s);
    // Un valor con salto de línea no cabe en un --env-file: se salta.
    if (calce && !/[\r\n]/.test(calce[2])) variables[calce[1]] = calce[2];
  }
  return variables;
}

/** El contenido del --env-file de la prueba: las de producción con lo que cambia para no tocar nada real. */
export function envDeLaPrueba(produccion, { nombre, puerto }) {
  const env = { ...produccion };
  env.DATABASE_URL = `postgresql://prueba:prueba@${nombre}-db:5432/prueba`;
  if ("DIRECT_URL" in env) env.DIRECT_URL = env.DATABASE_URL;
  env.PORT = String(puerto);
  env.PRUEBA_DE_ARRANQUE = "1";
  return `${Object.entries(env).map(([llave, valor]) => `${llave}=${valor}`).join("\n")}\n`;
}

/**
 * Prueba que la imagen del commit arranca. `ejecutar(comando, { cwd, entrada, timeoutMs, env })` es `correr` de procesos.mjs
 * (las pruebas le ponen otro). `repo` trae pruebaDeArranque y la config del ssh va en `repo.ssh` o `ssh`.
 * -> { ok, segundos, lineasLog, salto?, motivo? }
 */
export function pruebaDeArranque({ repo, commit, carpeta, ejecutar = correr, ssh = null, ahora = Date.now, dormir = esperar } = {}) {
  const turno = fila.then(() => pruebaEnTurno({ repo, commit, carpeta, ejecutar, ssh, ahora, dormir }));
  fila = turno.catch(() => undefined);
  return turno;
}

async function pruebaEnTurno({ repo, commit, carpeta, ejecutar, ssh, ahora, dormir }) {
  const inicio = ahora();
  const segundos = () => Math.max(0, Math.round((ahora() - inicio) / 1000));
  const bloque = repo?.pruebaDeArranque;
  const conexion = ssh ?? repo?.ssh;
  const lineasLog = [];
  const secretos = [];
  /** Las líneas del log sin ningún valor de producción: lo que sale de acá llega a la tarjeta y al registro. */
  const guardarLog = (texto) => lineasLog.push(...ultimasLineas(censurar(texto, secretos)));
  let limpieza = null;
  /** El último comando que se corrió en el servidor y qué devolvió: si el log queda sin líneas, la tarjeta lo dice (10-dic-2026, parte 2). */
  let ultimoComando = null;
  const nada = (extra) => ({ ok: false, segundos: segundos(), lineasLog, ...extra, ...(extra?.motivo ? { motivo: censurar(extra.motivo, secretos) } : {}), ...(ultimoComando ? { ultimoComando: { ...ultimoComando, errores: censurar(ultimoComando.errores, secretos) } } : {}) });
  try {
    if (!bloque?.activo) return { ok: true, segundos: 0, lineasLog, salto: true, motivo: "la prueba de arranque está apagada" };
    if (!conexion?.destino) return nada({ motivo: "falta ssh.destino en la configuración del Coordinador: no se puede probar el arranque" });
    if (!/^[0-9a-f]{7,40}$/i.test(String(commit ?? ""))) return nada({ motivo: `el commit "${commit}" no es válido` });
    const corto = String(commit).slice(0, 10).toLowerCase();
    const nombre = `prueba-arranque-${corto}`;
    const valores = { commit: String(commit).toLowerCase(), corto, nombre, imagen: nombre, red: `${nombre}-red`, puerto: PUERTO_DE_PRUEBA, baseDeDatos: `${nombre}-db` };
    const segundosDeEspera = Number(bloque.esperar?.segundos) > 0 ? Number(bloque.esperar.segundos) : SEGUNDOS_POR_DEFECTO;
    const ruta = bloque.esperar?.url || RUTA_POR_DEFECTO;

    /** Un comando en el servidor. Si falla la red o el ssh, una vez más. */
    const remoto = async (texto, opciones = {}) => {
      let resultado;
      for (let intento = 1; intento <= 2; intento += 1) {
        resultado = await ejecutar([...(conexion.comando ?? ["ssh"]), conexion.destino, conValores(texto, valores)], { cwd: carpeta, timeoutMs: opciones.timeoutMs ?? 120_000, entrada: opciones.entrada, env: conexion.env });
        const texto2 = `${resultado.salida ?? ""}\n${resultado.errores ?? ""}`;
        const falloDeRed = resultado.codigo !== 0 && (resultado.codigo === 255 || RED_O_SSH.test(texto2)) && !resultado.cancelado;
        if (!falloDeRed) break;
      }
      ultimoComando = { comando: conValores(texto, valores), codigo: resultado.codigo ?? null, errores: String(resultado.errores || (resultado.codigo === 0 ? "" : resultado.salida) || "") };
      return resultado;
    };
    const salida = (r) => `${r?.salida ?? ""}\n${r?.errores ?? ""}`.trim();
    const sinRecursos = (r) => r?.codigo === 137 || SIN_RECURSOS.test(salida(r));

    limpieza = async () => {
      // Siempre, haya salido bien o mal (también si la tarjeta se canceló: `sinSenal`): contenedores, base, red e imagen. Nunca lanza.
      try {
        await ejecutar([...(conexion.comando ?? ["ssh"]), conexion.destino, conValores(bloque.limpiar, valores)], { cwd: carpeta, timeoutMs: 120_000, env: conexion.env, sinSenal: true });
      } catch {
        // Si no se pudo limpiar, no cambia el resultado.
      }
    };

    // 1) Red interna (sin salida al exterior) y base vacía desechable.
    const red = await remoto("docker network create --internal {red}");
    if (red.codigo !== 0) return nada({ motivo: `No se pudo crear la red de la prueba: ${ultimasLineas(salida(red), 3).join(" | ")}` });
    const base = await remoto(`docker run -d --name {baseDeDatos} --network {red} --memory 512m -e POSTGRES_USER=prueba -e POSTGRES_PASSWORD=prueba -e POSTGRES_DB=prueba ${IMAGEN_POSTGRES}`, { timeoutMs: 5 * MINUTO });
    if (base.codigo !== 0) {
      if (sinRecursos(base)) return { ok: true, segundos: segundos(), lineasLog, salto: true, motivo: `la prueba de arranque se saltó: el servidor no tiene memoria o disco (${ultimasLineas(salida(base), 1)[0] ?? "sin detalle"})` };
      return nada({ motivo: `No se pudo prender la base desechable: ${ultimasLineas(salida(base), 3).join(" | ")}` });
    }

    // 2) Armar la imagen del commit con prioridad baja (git archive | ssh … nice docker build -).
    let contexto;
    try {
      contexto = await archivarCommit(carpeta, valores.commit);
    } catch (error) {
      return nada({ motivo: `No se pudo empaquetar el commit: ${String(error?.message ?? error).split("\n")[0]}` });
    }
    const armado = await remoto(bloque.construir, { entrada: contexto, timeoutMs: 25 * MINUTO });
    if (armado.codigo !== 0) {
      if (sinRecursos(armado)) return { ok: true, segundos: segundos(), lineasLog, salto: true, motivo: `la prueba de arranque se saltó: no hubo memoria o disco para armar la imagen (${ultimasLineas(salida(armado), 1)[0] ?? "código 137"})` };
      guardarLog(salida(armado));
      return nada({ motivo: "La imagen no se pudo armar." });
    }

    // 3) Las variables de producción por stdin (nunca por la línea de comandos), con lo que cambia.
    const leidas = await remoto(bloque.variables);
    if (leidas.codigo !== 0) return nada({ motivo: `No se pudieron leer las variables del contenedor de producción: ${ultimasLineas(leidas.errores || leidas.salida, 2).join(" | ")}` });
    const produccion = variablesDeLaSalida(leidas.salida);
    secretos.push(...Object.values(produccion));
    if (!Object.keys(produccion).length) return nada({ motivo: "El contenedor de producción no trajo variables: no se puede imitar su arranque." });
    const prendido = await remoto(bloque.correr, { entrada: envDeLaPrueba(produccion, valores) });
    if (prendido.codigo !== 0) {
      guardarLog(salida(prendido));
      return nada({ motivo: "El contenedor de prueba no se pudo prender." });
    }

    // 4) Esperar a que /api/version responda 200 con el commit.
    const url = `http://{ip}:${PUERTO_DE_PRUEBA}${ruta.startsWith("/") ? ruta : `/${ruta}`}`;
    const preguntar = `curl -s -m 5 -w '\\n%{http_code}' "${url.replace("{ip}", "$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' {nombre})")}"`;
    const limite = ahora() + segundosDeEspera * 1000;
    let respondio = false;
    let ultimaRespuesta = "";
    for (;;) {
      const respuesta = await remoto(preguntar, { timeoutMs: 30_000 });
      const texto = String(respuesta.salida ?? "").trimEnd();
      const partes = texto.split(/\r?\n/);
      const estado = partes.pop()?.trim();
      const cuerpo = partes.join("\n");
      ultimaRespuesta = `HTTP ${estado || "?"} ${cuerpo.slice(0, 120)}`.trim();
      if (estado === "200" && cuerpo.includes(valores.commit.slice(0, 7))) {
        respondio = true;
        break;
      }
      if (ahora() >= limite) break;
      await dormir(Math.min(5000, Math.max(0, limite - ahora())));
    }

    // 5) El log, siempre (las últimas 60 líneas).
    const log = await remoto(bloque.logs, { timeoutMs: 60_000 });
    guardarLog(salida(log));
    if (respondio) return { ok: true, segundos: segundos(), lineasLog };
    return nada({ motivo: `La app de prueba no respondió 200 con el commit en ${segundosDeEspera} s (última respuesta: ${ultimaRespuesta || "ninguna"}).` });
  } catch (error) {
    return nada({ motivo: `La prueba de arranque se rompió: ${String(error?.message ?? error).split("\n")[0]}` });
  } finally {
    if (limpieza) await limpieza();
  }
}
