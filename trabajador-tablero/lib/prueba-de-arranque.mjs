// Prueba de arranque antes de subir (parte 1 de 4 de «Coordinador autónomo»): se arma la imagen de producción del commit
// por ssh, se prende en un contenedor de prueba (con las variables de producción, una base desechable y una red interna
// sin salida) y se espera a que /api/version conteste con el commit. Si no responde, la subida no llega a main.
// Todo lo remoto va por `ejecutar(comandoRemoto, { entrada, entradaDe, timeoutMs })`; en las pruebas es un ssh falso.
import { spawn } from "node:child_process";

const SEGUNDOS_POR_DEFECTO = 300;
const CADA_SEGUNDOS_POR_DEFECTO = 5;
const LINEAS_DE_LOG = 60;
const MINUTO = 60_000;
const TIMEOUT_CONSTRUIR = 25 * MINUTO;
const TIMEOUT_CORTO = MINUTO;
const IMAGEN_DE_POSTGRES = "postgres:16-alpine";
const TOPE_DE_MEMORIA = "1g";

// El servidor no tiene memoria o disco para armar la imagen: no es culpa del cambio, la subida sigue como hoy.
const SIN_RECURSOS = /Cannot allocate memory|no space left on device|out of memory|exit(?:ed)? (?:with )?code:? 137|exit status 137/i;
// Falló la red o el ssh (no el cambio): se reintenta una vez.
const FALLA_DE_RED = /Connection (?:refused|timed out|reset|closed)|Could not resolve hostname|Network is unreachable|No route to host|kex_exchange_identification|Broken pipe|ssh: connect to host/i;

const dormirPorDefecto = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

const ultimas = (texto, n = LINEAS_DE_LOG) =>
  String(texto ?? "")
    .split(/\r?\n/)
    .filter((linea) => linea.trim())
    .slice(-n);

/** Rellena {nombre}, {red}, {imagen}, {commit}, {puerto}, {ip} y {contenedor} en un comando de texto. */
export const conMarcas = (texto, valores) => String(texto).replace(/\{(\w+)\}/g, (marca, clave) => (clave in valores ? String(valores[clave]) : marca));

/**
 * El `ejecutar` de verdad: corre un comando en el servidor por ssh. `entrada` es el texto que entra por stdin y `entradaDe`
 * un comando local ["git", "archive", ...] cuya salida entra por stdin (así viaja la carpeta sin guardarla en disco).
 * -> { codigo, salida, errores, vencido }. Nunca lanza.
 */
export function ejecutarPorSsh(ssh, { senal } = {}) {
  return (remoto, { entrada, entradaDe, cwd, timeoutMs = TIMEOUT_CORTO } = {}) =>
    new Promise((resolver) => {
      let salida = "";
      let errores = "";
      let vencido = false;
      let terminado = false;
      const hijos = [];
      const terminar = (codigo, extra = "") => {
        if (terminado) return;
        terminado = true;
        clearTimeout(reloj);
        senal?.removeEventListener?.("abort", cortar);
        resolver({ codigo, salida, errores: errores + extra, vencido });
      };
      const cortar = () => {
        for (const hijo of hijos) {
          try {
            hijo.kill("SIGKILL");
          } catch {
            // Ya terminó.
          }
        }
      };
      const reloj = setTimeout(() => {
        vencido = true;
        cortar();
      }, Math.max(1, timeoutMs));
      if (senal) {
        if (senal.aborted) cortar();
        else senal.addEventListener("abort", cortar, { once: true });
      }
      try {
        const remotoHijo = spawn(ssh.comando[0], [...ssh.comando.slice(1), ssh.destino, remoto], { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        hijos.push(remotoHijo);
        remotoHijo.stdout.on("data", (dato) => (salida = (salida + dato.toString("utf8")).slice(-2_000_000)));
        remotoHijo.stderr.on("data", (dato) => (errores = (errores + dato.toString("utf8")).slice(-2_000_000)));
        remotoHijo.stdin.on("error", () => undefined);
        remotoHijo.on("error", (error) => terminar(-1, `\n${error.message}`));
        remotoHijo.on("close", (codigo) => terminar(codigo ?? -1));
        if (entradaDe) {
          const local = spawn(entradaDe[0], entradaDe.slice(1), { cwd, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
          hijos.push(local);
          local.stderr.on("data", (dato) => (errores += dato.toString("utf8")));
          local.stdout.on("error", () => undefined);
          local.stdout.pipe(remotoHijo.stdin);
          local.on("error", (error) => terminar(-1, `\n${error.message}`));
        } else {
          remotoHijo.stdin.end(entrada ?? "");
        }
      } catch (error) {
        terminar(-1, String(error?.message ?? error));
      }
    });
}

const esFallaDeRed = (r) => r.codigo === 255 || (r.codigo !== 0 && FALLA_DE_RED.test(`${r.errores}\n${r.salida}`));
const textoDe = (r) => `${r.salida ?? ""}\n${r.errores ?? ""}`.trim();

/**
 * Prueba de arranque. `repo.pruebaDeArranque`: { construir, correr, esperar: { url, segundos, cadaSegundos? }, logs, limpiar,
 * contenedor, postgres? }. Nunca lanza.
 * -> { ok, segundos, lineasLog, salto?, motivo? }. `salto: true` = no se pudo armar la imagen por falta de memoria o disco: la
 * subida sigue como hoy y el resultado lleva el aviso.
 */
export async function pruebaDeArranque({ repo, commit, carpeta, ejecutar, dormir = dormirPorDefecto, ahora = Date.now } = {}) {
  const inicio = ahora();
  const segundos = () => Math.round((ahora() - inicio) / 1000);
  const config = repo?.pruebaDeArranque;
  let lineasLog = [];
  let limpiar = null;
  try {
    if (!config?.construir || !config.correr || !config.logs || !config.limpiar || !config.contenedor || typeof ejecutar !== "function" || !/^[0-9a-f]{7,40}$/i.test(String(commit ?? ""))) {
      return { ok: false, segundos: 0, lineasLog, motivo: "La prueba de arranque está mal configurada (faltan construir, correr, logs, limpiar o contenedor) o no hay commit." };
    }
    const id = `prueba-${String(commit).slice(0, 8)}-${inicio.toString(36)}`.toLowerCase();
    const puerto = 3100 + (inicio % 800);
    const valores = { nombre: id, red: `${id}-red`, imagen: `${id}:prueba`, commit, puerto, ip: "", contenedor: config.contenedor };
    const base = `${id}-db`;
    limpiar = conMarcas(config.limpiar, valores);
    const topeEspera = (Number(config.esperar?.segundos) > 0 ? Number(config.esperar.segundos) : SEGUNDOS_POR_DEFECTO) * 1000;
    const cada = (Number(config.esperar?.cadaSegundos) > 0 ? Number(config.esperar.cadaSegundos) : CADA_SEGUNDOS_POR_DEFECTO) * 1000;
    const urlDeEspera = config.esperar?.url || "http://{ip}:{puerto}/api/version";

    // Una vez más si falló la red o el ssh (no el cambio).
    const remoto = async (comando, opciones) => {
      let r = await ejecutar(comando, opciones);
      if (esFallaDeRed(r)) {
        await dormir(2000);
        r = await ejecutar(comando, opciones);
      }
      return r;
    };
    const falla = (motivo, texto = "") => ({ ok: false, segundos: segundos(), lineasLog: ultimas(texto).length ? ultimas(texto) : lineasLog, motivo });

    // 1. Las variables del contenedor de producción.
    const leidas = await remoto(`docker inspect -f '{{json .Config.Env}}' ${config.contenedor}`, { timeoutMs: TIMEOUT_CORTO });
    let entorno;
    try {
      entorno = JSON.parse(leidas.salida.trim().split(/\r?\n/).filter(Boolean).pop() ?? "");
      if (!Array.isArray(entorno)) throw new Error("no es una lista");
    } catch {
      // Sin la salida: son las variables de producción (con claves) y no deben llegar al error ni al registro.
      return falla("No se pudieron leer las variables del contenedor de producción para la prueba de arranque.");
    }

    // 2. La imagen del commit (prioridad baja, una prueba a la vez: la cola pesada de subir.)
    const archivo = ["git", "archive", "--format=tar", commit];
    const construido = await remoto(conMarcas(config.construir, valores), { entradaDe: archivo, cwd: carpeta, timeoutMs: TIMEOUT_CONSTRUIR });
    if (construido.codigo !== 0) {
      const texto = textoDe(construido);
      if (SIN_RECURSOS.test(texto) || construido.codigo === 137) {
        const motivo = `⚠ prueba de arranque saltada: el servidor no tuvo memoria o disco para armar la imagen (${ultimas(texto, 1)[0] ?? `código ${construido.codigo}`}). La subida sigue sin esa prueba.`;
        return { ok: true, salto: true, segundos: segundos(), lineasLog: ultimas(texto, 10), motivo };
      }
      lineasLog = ultimas(texto);
      return falla("No se pudo armar la imagen de la prueba de arranque.", texto);
    }

    // 3. Red interna (sin salida) y Postgres vacío desechable.
    const preparado = await remoto(`docker network create --internal ${valores.red}`, { timeoutMs: TIMEOUT_CORTO });
    if (preparado.codigo !== 0) return falla("No se pudo crear la red interna de la prueba de arranque.", textoDe(preparado));
    const pg = await remoto(`docker run -d --name ${base} --network ${valores.red} --memory 512m -e POSTGRES_USER=prueba -e POSTGRES_PASSWORD=prueba -e POSTGRES_DB=prueba ${config.postgres || IMAGEN_DE_POSTGRES}`, { timeoutMs: 5 * MINUTO });
    if (pg.codigo !== 0) return falla("No se pudo prender la base desechable de la prueba de arranque.", textoDe(pg));
    let baseLista = false;
    for (let i = 0; i < 30 && !baseLista; i += 1) {
      baseLista = (await ejecutar(`docker exec ${base} pg_isready -U prueba`, { timeoutMs: TIMEOUT_CORTO })).codigo === 0;
      if (!baseLista) await dormir(1000);
    }
    if (!baseLista) return falla("La base desechable de la prueba de arranque no quedó lista.");

    // 4. El contenedor de prueba: las mismas variables, menos la base y el puerto. Entran por stdin (no quedan en la línea de comandos).
    const url = `postgresql://prueba:prueba@${base}:5432/prueba`;
    const cambiadas = new Set(["DATABASE_URL", "DIRECT_URL", "PORT", "PRUEBA_DE_ARRANQUE"]);
    const lineasEnv = [
      ...entorno.filter((linea) => typeof linea === "string" && !linea.includes("\n") && !cambiadas.has(linea.split("=")[0])),
      `DATABASE_URL=${url}`,
      ...(entorno.some((linea) => String(linea).startsWith("DIRECT_URL=")) ? [`DIRECT_URL=${url}`] : []),
      `PORT=${puerto}`,
      "PRUEBA_DE_ARRANQUE=1",
    ];
    const corrido = await remoto(conMarcas(config.correr, valores), { entrada: `${lineasEnv.join("\n")}\n`, timeoutMs: 2 * MINUTO });
    if (corrido.codigo !== 0) return falla("No se pudo prender el contenedor de la prueba de arranque.", textoDe(corrido));

    // 5. Esperar a que conteste 200 con el commit.
    const limite = ahora() + topeEspera;
    let respondio = false;
    let ultimo = "";
    while (!respondio) {
      const corre = await ejecutar(`docker inspect -f '{{.State.Running}}' ${id}`, { timeoutMs: TIMEOUT_CORTO });
      if (corre.codigo === 0 && /false/.test(corre.salida)) {
        ultimo = "el contenedor de prueba se cayó al arrancar";
        break;
      }
      const donde = await ejecutar(`docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' ${id}`, { timeoutMs: TIMEOUT_CORTO });
      const ip = donde.salida.trim().split(/\s+/)[0] ?? "";
      if (ip) {
        const pedido = await ejecutar(`curl -s -m 5 -w '\\n%{http_code}' ${conMarcas(urlDeEspera, { ...valores, ip })}`, { timeoutMs: TIMEOUT_CORTO });
        const partes = pedido.salida.trimEnd().split(/\r?\n/);
        const codigo = partes.pop();
        if (codigo === "200" && partes.join("\n").includes(String(commit).slice(0, 7))) respondio = true;
        else ultimo = codigo === "200" ? "contestó 200 pero con otra versión" : `contestó ${codigo || "nada"}`;
      }
      if (respondio || ahora() >= limite) break;
      await dormir(cada);
    }

    // 6. Las últimas 60 líneas del log, haya respondido o no.
    const logs = await ejecutar(conMarcas(config.logs, valores), { timeoutMs: TIMEOUT_CORTO });
    lineasLog = ultimas(textoDe(logs));
    if (!respondio) {
      return { ok: false, segundos: segundos(), lineasLog, motivo: `La imagen no respondió en la prueba de arranque (${ultimo || `pasaron ${Math.round(topeEspera / 1000)} s`}).` };
    }
    return { ok: true, segundos: segundos(), lineasLog };
  } catch (error) {
    return { ok: false, segundos: segundos(), lineasLog, motivo: `La prueba de arranque se rompió: ${String(error?.message ?? error).split("\n")[0]}` };
  } finally {
    // Siempre: borra los contenedores, la base desechable, la red y la imagen.
    if (limpiar && typeof ejecutar === "function") {
      try {
        await ejecutar(limpiar, { timeoutMs: 2 * MINUTO });
      } catch {
        // Limpiar no puede tumbar la subida.
      }
    }
  }
}
