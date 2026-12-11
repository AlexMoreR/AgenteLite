// Pruebas de las TARJETAS SIN SEÑAL (lib/sin-latido.mjs y su lugar en el planificador), sin red, sin CRM y sin WhatsApp:
//   node trabajador-tablero/pruebas/probar-sin-latido.mjs   (también corre dentro de npm run test:trabajador-tablero)
// Un crm simulado anota lo que se le pide; el reloj se adelanta a mano (en minutos).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { crearPlanificador, procesar } from "../lib/bucle.mjs";
import { completarConfig } from "../lib/config.mjs";
import { ErrorDelCrm } from "../lib/crm.mjs";
import { crearLatido } from "../lib/latido.mjs";
import { crearEstadoDeMotores } from "../lib/motores.mjs";
import { MARCA_SIN_LATIDO, MINUTOS_ENTRE_REVISIONES, MINUTOS_SIN_SENAL, crearGuardiaSinLatido, leerSinLatido } from "../lib/sin-latido.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), "sin-latido-"));
let numero = 0;
const MIN = 60_000;
const registroFalso = () => {
  const lineas = [];
  return { lineas, info: (m) => lineas.push(`INFO ${m}`), aviso: (m) => lineas.push(`AVISO ${m}`), error: (m) => lineas.push(`ERROR ${m}`) };
};
const nuevaConfig = (extra = {}) =>
  completarConfig({
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: path.join(T, `trabajo${numero++}`),
    repos: { aizencrm: { ruta: T, subirSolo: false, ramaBase: "main", remoto: "origin", verificar: [["true"]] } },
    ...extra,
  });

/** Un crm que solo anota. `fallar[accion]` = un ErrorDelCrm para esa acción (candidatas es la lectura del estado). */
function crmFalso({ fallar = {}, sueltasAlArrancar = [] } = {}) {
  const pedidos = [];
  const anotar = (accion, ...datos) => {
    pedidos.push({ accion, datos });
    if (fallar[accion]) throw fallar[accion];
    return { ok: true };
  };
  return {
    pedidos,
    acciones: () => pedidos.map((p) => p.accion),
    candidatas: async () => anotar("candidatas"),
    soltar: async (id, motivo, extra) => anotar("soltar", id, motivo, extra),
    error: async (id, motivo, zonas, reversion, extra) => anotar("error", id, motivo, extra),
    aviso: async (texto, tipo, tarjetaId) => anotar("aviso", texto, tipo, tarjetaId),
    arranque: async () => {
      anotar("arranque");
      return { ok: true, sueltas: sueltasAlArrancar };
    },
  };
}

/** Un reloj que se adelanta: `reloj.pasar(minutos)`. */
function crearReloj(inicio = Date.parse("2026-11-18T12:00:00Z")) {
  let ahora = inicio;
  return { ahora: () => ahora, pasar: (minutos) => (ahora += minutos * MIN) };
}

const tarjeta = (id, extra = {}) => ({ id, titulo: `Tarjeta ${id}`, repo: "aizencrm", ultimosIntentos: [], ...extra });
const guardiaDe = (crm, config, reloj, extra = {}) => crearGuardiaSinLatido({ crm, config, registro: registroFalso(), ahora: reloj.ahora, ...extra });

await prueba("los valores por defecto: revisar cada 15 min, 10 min sin señal (no 30); la configuración los cambia y lo inválido vuelve al defecto", async () => {
  assert.equal(MINUTOS_ENTRE_REVISIONES, 15);
  assert.equal(MINUTOS_SIN_SENAL, 10);
  assert.deepEqual(nuevaConfig().sinLatido, { revisarCadaMinutos: 15, minutosSinSenal: 10 });
  assert.deepEqual(nuevaConfig({ sinLatido: { revisarCadaMinutos: 5, minutosSinSenal: 45 } }).sinLatido, { revisarCadaMinutos: 5, minutosSinSenal: 45 });
  assert.deepEqual(nuevaConfig({ sinLatido: { revisarCadaMinutos: -1, minutosSinSenal: "x" } }).sinLatido, { revisarCadaMinutos: 15, minutosSinSenal: 10 });
});

await prueba("9 min sin señal: no se suelta; 11 min: se suelta como sesion_muerta (no cuenta), sin ERROR ni WhatsApp", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const guardia = guardiaDe(crm, config, reloj);
  guardia.tomada(tarjeta("a"), "construir");
  reloj.pasar(9);
  assert.deepEqual(await guardia.revisar({ forzar: true }), { sueltas: [], errores: [], preguntas: [] });
  assert.equal(crm.pedidos.length, 0, "a los 9 min no se toca ni se llama al CRM");
  reloj.pasar(2);
  const hechas = await guardia.revisar({ forzar: true });
  assert.deepEqual(hechas, { sueltas: ["a"], errores: [], preguntas: [] });
  assert.deepEqual(crm.acciones(), ["candidatas", "soltar"]);
  const [id, motivo, extra] = crm.pedidos[1].datos;
  assert.equal(id, "a");
  assert.match(motivo, /lleva 11 min/);
  assert.match(motivo, /sesión nueva/);
  assert.match(motivo, /no cuenta como intento/);
  assert.equal(extra.categoria, "sesion_muerta");
  assert.equal(extra.etapa, "construir");
  assert.ok(extra.causa.includes(MARCA_SIN_LATIDO));
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.a, undefined, "ya no está en las manos: nada pendiente");
  // Revisar otra vez no la vuelve a soltar.
  reloj.pasar(20);
  await guardia.revisar();
  assert.equal(crm.acciones().filter((a) => a === "soltar").length, 1);
});

await prueba("a los 30 min ya no hace falta esperar: con 10 min sin señal se suelta (no a los 30)", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const guardia = guardiaDe(crm, config, reloj);
  guardia.tomada(tarjeta("t"), "planear");
  reloj.pasar(12);
  assert.deepEqual((await guardia.revisar({ forzar: true })).sueltas, ["t"]);
});

await prueba("sesión muerta una y otra vez: siempre vuelve a la fila (sesion_muerta), nunca ERROR, nunca WhatsApp", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const guardia = guardiaDe(crm, config, reloj);
  for (let vuelta = 0; vuelta < 5; vuelta += 1) {
    guardia.tomada(tarjeta("b", { ultimosIntentos: Array.from({ length: vuelta }, () => ({ etapa: "planear", categoria: "sesion_muerta", causa: MARCA_SIN_LATIDO })) }), "planear");
    reloj.pasar(15);
    assert.deepEqual((await guardia.revisar({ forzar: true })).sueltas, ["b"]);
  }
  assert.deepEqual(crm.acciones().filter((a) => a !== "candidatas"), Array(5).fill("soltar"));
  assert.ok(crm.pedidos.filter((p) => p.accion === "soltar").every((p) => p.datos[2].categoria === "sesion_muerta"));
  assert.ok(!crm.acciones().includes("error") && !crm.acciones().includes("aviso"));
});

await prueba("la revisión corre solo cada 15 min (sin forzar) y sin tarjetas atrasadas ni llama al CRM", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const guardia = guardiaDe(crm, config, reloj);
  guardia.tomada(tarjeta("p"), "planear");
  reloj.pasar(8);
  guardia.tomada(tarjeta("q"), "planear");
  reloj.pasar(5);
  // La primera revisión corre (p lleva 13 min, q solo 5); hasta pasar 15 min no vuelve a mirar nada.
  await guardia.revisar();
  assert.deepEqual(crm.acciones(), ["candidatas", "soltar"]);
  reloj.pasar(8); // q ya lleva 13 min, pero la última revisión fue hace 8
  await guardia.revisar();
  assert.equal(crm.acciones().length, 2, "antes de los 15 min no revisa");
  reloj.pasar(8);
  await guardia.revisar();
  assert.equal(crm.acciones().filter((a) => a === "soltar").length, 2, "pasados los 15 min vuelve a revisar y suelta q");
  // Sin atrasadas no hay ni una llamada al CRM.
  const config2 = nuevaConfig();
  const crm2 = crmFalso();
  const guardia2 = guardiaDe(crm2, config2, reloj);
  guardia2.tomada(tarjeta("r"), "planear");
  reloj.pasar(6);
  await guardia2.revisar({ forzar: true });
  assert.equal(crm2.pedidos.length, 0);
});

await prueba("sesión viva: nunca se toca, ni con 5 h sin latido; el reloj corre desde el último latido", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const vivas = new Set(["d"]);
  const guardia = guardiaDe(crm, config, reloj, { vivas: () => vivas });
  guardia.tomada(tarjeta("d"), "construir");
  // "d": una sesión viva sin latido 5 h (el CRM no contesta, por ejemplo): no se toca.
  reloj.pasar(300);
  await guardia.revisar({ forzar: true });
  assert.equal(crm.pedidos.length, 0, "la viva no se toca");
  // Una construcción de 180 min en la nube que late cada minuto, y luego la subida: nunca pasa de 10 min sin latido.
  const config2 = nuevaConfig();
  const crm2 = crmFalso();
  const guardia2 = guardiaDe(crm2, config2, reloj);
  guardia2.tomada(tarjeta("f"), "construir");
  for (let minuto = 0; minuto < 210; minuto += 1) {
    reloj.pasar(1);
    guardia2.latio("f");
    if (minuto % 15 === 0) await guardia2.revisar({ forzar: true });
  }
  reloj.pasar(5);
  await guardia2.revisar({ forzar: true });
  assert.equal(crm2.pedidos.length, 0, "3,5 h desde que se tomó pero 5 min desde el último latido: no se toca");
  guardia2.termino("f", { ok: true });
  assert.equal(leerSinLatido(config2.carpetaTrabajo).tarjetas.f, undefined);
});

await prueba("pregunta abierta: ERROR con la pregunta escrita, sin contar como reintento y sin WhatsApp", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const preguntas = [];
  const guardia = guardiaDe(crm, config, reloj, {
    preguntaDeLaTarjeta: async (entrada, id) => {
      preguntas.push(id);
      return id === "n" ? "¿El descuento aplica a camillas o solo a sillas?" : null;
    },
  });
  guardia.tomada(tarjeta("n"), "construir");
  guardia.tomada(tarjeta("o"), "construir");
  reloj.pasar(35);
  const hechas = await guardia.revisar({ forzar: true });
  assert.deepEqual(hechas, { sueltas: ["o"], errores: [], preguntas: ["n"] });
  const error = crm.pedidos.find((p) => p.accion === "error");
  const [id, motivo, extra] = error.datos;
  assert.equal(id, "n");
  assert.match(motivo, /hizo una pregunta y paró: ¿El descuento aplica a camillas o solo a sillas\?/);
  assert.match(motivo, /Necesita que la contestes/);
  assert.equal(extra.categoria, "nube_pregunta");
  assert.ok(!crm.acciones().includes("aviso"), "la pregunta no manda WhatsApp");
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.n, undefined, "sale del archivo: no hay reintento pendiente");
  // Si no se pudo mirar la rama (sin red a GitHub) espera; no suelta a ciegas.
  const config2 = nuevaConfig();
  const crm2 = crmFalso();
  const guardia2 = guardiaDe(crm2, config2, reloj, {
    preguntaDeLaTarjeta: async () => {
      throw new Error("gh: sin conexión");
    },
  });
  guardia2.tomada(tarjeta("m"), "construir");
  reloj.pasar(35);
  await guardia2.revisar({ forzar: true });
  assert.deepEqual(crm2.acciones(), ["candidatas"], "sin poder mirar la rama no suelta");
  // Pasado demasiado tiempo (4 veces el umbral) se suelta igual: un fallo permanente de GitHub no la deja colgada para siempre.
  reloj.pasar(120);
  await guardia2.revisar({ forzar: true });
  assert.ok(crm2.acciones().includes("soltar"));
});

await prueba("el CRM da 502: no se suelta nada; los 10 min cuentan desde que se pudo leer", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso({ fallar: { candidatas: new ErrorDelCrm("Bad Gateway", 502) } });
  const registro = registroFalso();
  const guardia = crearGuardiaSinLatido({ crm, config, registro, ahora: reloj.ahora });
  guardia.tomada(tarjeta("x"), "construir");
  reloj.pasar(90);
  const hechas = await guardia.revisar({ forzar: true });
  assert.deepEqual(hechas, { sueltas: [], errores: [], preguntas: [] });
  assert.deepEqual(crm.acciones(), ["candidatas"], "solo intentó leer el estado");
  assert.ok(registro.lineas.some((l) => /el CRM no contesta/.test(l)));
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.x.enLasManos, true);
  // El CRM vuelve: el reloj de 10 min va desde la última falla del CRM, no desde el último latido (que fue hace 90 min).
  crm.pedidos.length = 0;
  crm.candidatas = async () => ({ ok: true });
  reloj.pasar(9);
  await guardia.revisar({ forzar: true });
  assert.equal(crm.pedidos.length, 0, "hace 9 min de la última falla del CRM: todavía no suelta");
  reloj.pasar(2);
  assert.deepEqual((await guardia.revisar({ forzar: true })).sueltas, ["x"]);
  // Un 502 al soltar (la lectura sí funcionó) tampoco la pierde: lo intenta en la próxima revisión.
  const config2 = nuevaConfig();
  const crm2 = crmFalso({ fallar: { soltar: new ErrorDelCrm("Bad Gateway", 502) } });
  const guardia2 = guardiaDe(crm2, config2, reloj);
  guardia2.tomada(tarjeta("y"), "planear");
  reloj.pasar(40);
  await guardia2.revisar({ forzar: true });
  await guardia2.revisar({ forzar: true });
  assert.equal(crm2.acciones().filter((a) => a === "soltar").length, 2);
  assert.equal(leerSinLatido(config2.carpetaTrabajo).tarjetas.y.enLasManos, true);
});

await prueba("reinicio del Coordinador: lo que quedó en el archivo lo revisa la guardia nueva; sin archivo no pasa nada", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  guardiaDe(crm, config, reloj).tomada(tarjeta("g"), "construir");
  reloj.pasar(40);
  // El Coordinador se reinicia: otra guardia, la misma carpeta, y suelta como sesion_muerta.
  const segunda = guardiaDe(crm, config, reloj);
  assert.deepEqual((await segunda.revisar()).sueltas, ["g"]);
  assert.equal(crm.pedidos.find((p) => p.accion === "soltar").datos[2].categoria, "sesion_muerta");
  // Sin archivo (se borró la carpeta de trabajo) no hay nada que revisar y no se llama al CRM.
  const config2 = nuevaConfig();
  const crm2 = crmFalso();
  assert.deepEqual(await guardiaDe(crm2, config2, reloj).revisar({ forzar: true }), { sueltas: [], errores: [], preguntas: [] });
  assert.equal(crm2.pedidos.length, 0);
});

await prueba("el CRM ya la movió (409) se olvida; sin red (0) se reintenta en la próxima revisión", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso({ fallar: { soltar: new ErrorDelCrm("Esa acción no se puede desde APROBADO.", 409) } });
  const guardia = guardiaDe(crm, config, reloj);
  guardia.tomada(tarjeta("j"), "planear");
  reloj.pasar(40);
  await guardia.revisar({ forzar: true });
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.j, undefined);

  const config2 = nuevaConfig();
  const sinRed = crmFalso({ fallar: { soltar: new ErrorDelCrm("No se pudo hablar con el CRM.", 0) } });
  const guardia2 = guardiaDe(sinRed, config2, reloj);
  guardia2.tomada(tarjeta("k"), "planear");
  reloj.pasar(40);
  await guardia2.revisar({ forzar: true });
  await guardia2.revisar({ forzar: true });
  assert.equal(sinRed.acciones().filter((a) => a === "soltar").length, 2, "lo intenta otra vez");
  assert.equal(leerSinLatido(config2.carpetaTrabajo).tarjetas.k.enLasManos, true);
});

const planificadorDe = (crm, config, reloj, extra = {}) =>
  crearPlanificador({
    crm,
    config,
    registro: registroFalso(),
    medidor: { medir: () => ({ cpu: 10, memoria: 20 }), parar: () => undefined },
    motores: crearEstadoDeMotores(config),
    vigilante: null,
    ahora: reloj.ahora,
    ...extra,
  });

await prueba("arranque tras un apagón: retoma solas las que quedaron a medias, sin esperar y sin contar como intento", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  // El proceso anterior dejó dos tomadas: "vieja" (9 días, SUBIENDO que /arranque no suelta) y "corta" (10 min, con candado: la suelta /arranque).
  const antes = guardiaDe(crmFalso(), config, reloj);
  antes.tomada(tarjeta("vieja"), "subir");
  reloj.pasar(9 * 24 * 60 - 12);
  antes.tomada(tarjeta("corta"), "planear");
  reloj.pasar(10);
  const crm = crmFalso({ sueltasAlArrancar: ["corta"] });
  const planificador = planificadorDe(crm, config, reloj);
  await planificador.iniciar();
  assert.deepEqual(crm.pedidos.map((p) => `${p.accion}${p.accion === "soltar" ? ` ${p.datos[0]}` : ""}`), ["arranque", "soltar vieja"]);
  assert.match(crm.pedidos[1].datos[1], /no cuenta como intento/);
  assert.equal(crm.pedidos[1].datos[2].categoria, "sesion_muerta", "retomar tras un apagón también es una sesión muerta que no cuenta");
  const guardado = leerSinLatido(config.carpetaTrabajo).tarjetas;
  assert.equal(guardado.vieja, undefined, "retomada: no cuenta como intento");
  assert.equal(guardado.corta, undefined, "la soltó /arranque: no cuenta como intento");
  planificador.parar();

  // Si la tarjeta SUBIENDO ya no está en su etapa (409), se olvida; con el CRM caído (502) queda para la revisión de cada 15 min.
  const config2 = nuevaConfig();
  const antes2 = guardiaDe(crmFalso(), config2, reloj);
  antes2.tomada(tarjeta("s1"), "subir");
  antes2.tomada(tarjeta("s2"), "subir");
  let n = 0;
  const crm2 = crmFalso();
  crm2.soltar = async (id, motivo, extra) => {
    crm2.pedidos.push({ accion: "soltar", datos: [id, motivo, extra] });
    if (n++ === 0) throw new ErrorDelCrm("Esa acción no se puede desde HECHO.", 409);
    throw new ErrorDelCrm("Bad Gateway", 502);
  };
  const planificador2 = planificadorDe(crm2, config2, reloj);
  await planificador2.iniciar();
  const guardado2 = leerSinLatido(config2.carpetaTrabajo).tarjetas;
  assert.equal(guardado2.s1, undefined);
  assert.equal(guardado2.s2.enLasManos, true, "con 502 sigue tomada: la revisión periódica la suelta");
  planificador2.parar();
});

await prueba("el planificador: la revisión corre cada 15 min", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const planificador = planificadorDe(crm, config, reloj);
  const guardia = guardiaDe(crmFalso(), config, reloj);
  guardia.tomada(tarjeta("z"), "planear");
  reloj.pasar(45);
  await planificador.revisarSinLatido();
  assert.deepEqual(crm.acciones(), ["candidatas", "soltar"], "huérfana de 45 min: la suelta");
  await planificador.revisarSinLatido();
  assert.equal(crm.acciones().filter((a) => a === "soltar").length, 1, "la segunda llamada inmediata no vuelve a mirar");
  planificador.parar();
});

// ---- Un latido rechazado corta la sesión; el latido lleva `tomadaEn` --------------------------------------------------------------------

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const g = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prueba", "-c", "user.email=prueba@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function repoDePrueba() {
  const remoto = path.join(T, "remoto.git");
  const ruta = path.join(T, "repo-latido");
  fs.mkdirSync(ruta);
  execFileSync("git", ["init", "--bare", "-b", "main", remoto], { stdio: "ignore" });
  g(ruta, "init", "-b", "main");
  fs.writeFileSync(path.join(ruta, "package.json"), "{}\n");
  g(ruta, "add", "-A");
  g(ruta, "commit", "-m", "base");
  g(ruta, "remote", "add", "origin", remoto);
  g(ruta, "push", "-q", "-u", "origin", "main");
  return ruta;
}
const configConClaudeFalso = () => {
  const ruta = repoDePrueba();
  return completarConfig({
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: fs.mkdtempSync(path.join(T, "t-")),
    nube: { activa: false },
    limites: { esperaMaximaMinutos: 0 },
    tiempos: { latidoSegundos: 1 },
    git: { nombre: "Trabajador de prueba", correo: "trabajador@x.co" },
    comandoClaude: [process.execPath, path.join(AQUI, "claude-falso.mjs")],
    repos: { aizencrm: { ruta, subirSolo: false, ramaBase: "main", remoto: "origin", verificar: [[process.execPath, "-e", "0"]], pruebas: [[process.execPath, "-e", "0"]] } },
  });
};

await prueba("un latido que el CRM rechaza (409: ya la soltó o la tiene otra sesión) corta la sesión: no llama /error ni reintenta; el latido lleva tomadaEn", async () => {
  const config = configConClaudeFalso();
  const latidos = [];
  const llamadas = [];
  const crm = {
    latido: async (id, datos) => {
      latidos.push(datos);
      throw new ErrorDelCrm("El candado de esta tarjeta ya se soltó: la tiene otra sesión", 409);
    },
    error: async (...args) => (llamadas.push(["error", ...args]), { ok: true }),
    reparar: async (...args) => (llamadas.push(["reparar", ...args]), { ok: true }),
    soltar: async (...args) => (llamadas.push(["soltar", ...args]), { ok: true }),
    aviso: async (...args) => (llamadas.push(["aviso", ...args]), { ok: true }),
  };
  const tomadaEn = "2026-12-10T15:00:00.000Z";
  const tarj = { id: "cmyjn7ul5gr111111111111", titulo: "Plan largo [medio]", detalle: "x", repo: "aizencrm", tablero: "Magilus", estado: "PLANEANDO", intentos: 1, ultimosIntentos: [], reparaciones: 0, topeReparaciones: 3, tomadaEn };
  const inicio = Date.now();
  const salida = await procesar({ crm, config, registro: { info: () => {}, aviso: () => {}, error: () => {}, carpeta: null, guardarIntento: () => null } }, tarj, "planear");
  assert.equal(salida.vencida, true, "la sesión se cortó");
  assert.ok(Date.now() - inicio < 6000, "cortó a Claude antes de que terminara por su cuenta");
  assert.ok(latidos.length >= 1);
  assert.ok(latidos.every((datos) => datos?.tomadaEn === tomadaEn), "cada latido lleva la hora de toma que dio /tomar");
  assert.deepEqual(llamadas, [], "no se llamó /error, /reparar ni /soltar: el CRM ya la tiene");
});

await prueba("la señal de recuperación del latido (recuperate: true): revisa las sesiones sin señal, recalcula la fila y la deja en el registro; sin la señal no hace nada", async () => {
  const lineas = [];
  const registro = { info: (m) => lineas.push(m), aviso: (m) => lineas.push(m), error: (m) => lineas.push(m) };
  let recuperaciones = 0;
  let respuesta = { ok: true };
  const crm = { latidoDelCoordinador: async () => respuesta };
  const planificador = {
    estado: () => ({ tareas: [], esperandoPc: false, motivoEspera: null, esperas: [], uso: { limiteAlcanzado: false, motor: null, reiniciaEn: null } }),
    recuperarDeLaSenal: async () => {
      recuperaciones += 1;
      return { sueltas: ["a", "b"], errores: [], preguntas: [] };
    },
  };
  const latido = crearLatido({ crm, config: { carpetaTrabajo: T }, registro, planificador, medidor: { medir: () => ({ cpu: 1, memoria: 1 }) }, cadaSegundos: 3600 });
  await latido.latirYa();
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.equal(recuperaciones, 0, "sin la señal no se revisa nada");
  respuesta = { ok: true, recuperate: true };
  await latido.latirYa();
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.equal(recuperaciones, 1, "con la señal se atiende una vez");
  assert.ok(lineas.some((l) => /Señal de recuperación del CRM: revisé las sesiones sin señal, solté 2 sesión\(es\)/.test(l)), lineas.join("\n"));
  // Un fallo al recuperar no hace fallar el latido.
  planificador.recuperarDeLaSenal = async () => {
    throw new Error("boom");
  };
  assert.equal(await latido.latirYa(), true);
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.ok(lineas.some((l) => /no pude atender la señal \(boom\)/.test(l)));
  latido.parar();
});

await prueba("el planificador atiende la señal: suelta las sin señal de más de 10 min (sesion_muerta) y no toca las recientes", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const planificador = planificadorDe(crm, config, reloj);
  const guardia = guardiaDe(crmFalso(), config, reloj);
  guardia.tomada(tarjeta("vieja"), "planear");
  reloj.pasar(11);
  guardia.tomada(tarjeta("reciente"), "planear");
  const hechas = await planificador.recuperarDeLaSenal();
  assert.deepEqual(hechas.sueltas, ["vieja"]);
  assert.equal(crm.pedidos.find((p) => p.accion === "soltar").datos[2].categoria, "sesion_muerta");
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.reciente.enLasManos, true, "la reciente sigue en sus manos");
  planificador.parar();
});

fs.rmSync(T, { recursive: true, force: true });
console.log(`\n${pruebas} pruebas de las tarjetas sin señal: todas bien`);
