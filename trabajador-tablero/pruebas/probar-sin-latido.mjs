// Pruebas de las TARJETAS SIN SEÑAL (lib/sin-latido.mjs y su lugar en el planificador), sin red, sin CRM y sin WhatsApp:
//   node trabajador-tablero/pruebas/probar-sin-latido.mjs   (también corre dentro de npm run test:trabajador-tablero)
// Un crm simulado anota lo que se le pide; el reloj se adelanta a mano (en minutos).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { crearPlanificador } from "../lib/bucle.mjs";
import { completarConfig } from "../lib/config.mjs";
import { ErrorDelCrm } from "../lib/crm.mjs";
import { crearEstadoDeMotores } from "../lib/motores.mjs";
import { CATEGORIA_SESION_MUERTA, MINUTOS_ENTRE_REVISIONES, MINUTOS_SIN_SENAL, crearGuardiaSinLatido, leerSinLatido, rutaDeSinLatido } from "../lib/sin-latido.mjs";
import { crearLatido, crearLatidoDeTarjeta } from "../lib/latido.mjs";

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

await prueba("9 min sin señal: no se suelta; 11 min (no 30): se suelta como sesión muerta, sin ERROR, sin WhatsApp y sin contar intento", async () => {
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
  assert.match(motivo, /sesión muerta \(11 min sin señal\)/);
  assert.match(motivo, /sesión nueva/);
  assert.match(motivo, /no cuenta como intento/);
  assert.equal(extra.categoria, CATEGORIA_SESION_MUERTA);
  assert.equal(extra.categoria, "sesion_muerta", "la categoría que el CRM guarda como «no cuenta»");
  assert.equal(extra.etapa, "construir");
  assert.equal(leerSinLatido(config.carpetaTrabajo).tarjetas.a, undefined, "soltada: sale del archivo (no hay contador que conservar)");
  // Revisar otra vez no la vuelve a soltar (ya no está en las manos).
  reloj.pasar(20);
  await guardia.revisar();
  assert.equal(crm.acciones().filter((a) => a === "soltar").length, 1);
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
  reloj.pasar(5);
  await guardia2.revisar({ forzar: true });
  assert.equal(crm2.pedidos.length, 0);
});

await prueba("la sesión muerta se relanza cuantas veces haga falta: nunca pasa a ERROR por esta causa ni manda WhatsApp", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const guardia = guardiaDe(crm, config, reloj);
  for (let vez = 1; vez <= 5; vez += 1) {
    guardia.tomada(tarjeta("b"), "planear");
    reloj.pasar(12);
    assert.deepEqual(await guardia.revisar({ forzar: true }), { sueltas: ["b"], errores: [], preguntas: [] }, `muerte ${vez}`);
    reloj.pasar(2);
  }
  assert.deepEqual(crm.acciones().filter((a) => a !== "candidatas"), ["soltar", "soltar", "soltar", "soltar", "soltar"]);
  assert.ok(!crm.acciones().includes("error"), "nunca ERROR");
  assert.ok(!crm.acciones().includes("aviso"), "ni WhatsApp (el CRM avisa desde la 3.ª muerte seguida)");
  assert.ok(crm.pedidos.filter((p) => p.accion === "soltar").every((p) => p.datos[2].categoria === "sesion_muerta"));
  // Sin contador: ya no hay «segunda vez» ni «veces» en el archivo.
  guardia.tomada(tarjeta("b"), "planear");
  assert.equal("veces" in leerSinLatido(config.carpetaTrabajo).tarjetas.b, false);
});

await prueba("un latido rechazado por el CRM corta la sesión (409/404); uno aceptado va con tomadaEn y marca la señal", async () => {
  const registro = registroFalso();
  const enviados = [];
  let rechazos = 0;
  let senales = 0;
  const conCrm = (error) => ({ latido: async (id, datos) => (enviados.push([id, datos]), error ? Promise.reject(error) : { ok: true }) });
  const t = { id: "tl", tomadaEn: "2026-12-09T10:00:00.000Z" };
  const bien = crearLatidoDeTarjeta({ crm: conCrm(null), tarjeta: t, registro, alLatir: () => (senales += 1), alRechazar: () => (rechazos += 1) });
  assert.equal(await bien(), true);
  assert.deepEqual(enviados[0], ["tl", { tomadaEn: "2026-12-09T10:00:00.000Z" }], "el latido dice cuándo la tomó esta sesión");
  assert.deepEqual([senales, rechazos], [1, 0]);
  for (const status of [409, 404]) {
    const rechazado = crearLatidoDeTarjeta({ crm: conCrm(new ErrorDelCrm("Corta la sesión.", status)), tarjeta: t, registro, alLatir: () => (senales += 1), alRechazar: () => (rechazos += 1) });
    assert.equal(await rechazado(), false);
  }
  assert.deepEqual([senales, rechazos], [1, 2], "los dos rechazos cortan la sesión y no cuentan como señal");
  // Un 502 no corta nada: el CRM da 502 a ratos y la sesión sigue viva.
  const caido = crearLatidoDeTarjeta({ crm: conCrm(new ErrorDelCrm("Bad Gateway", 502)), tarjeta: t, registro, alLatir: () => (senales += 1), alRechazar: () => (rechazos += 1) });
  assert.equal(await caido(), false);
  assert.deepEqual([senales, rechazos], [1, 2]);
  // Construyendo, `tomadaEn` se suma a lugar y sesión.
  const construyendo = crearLatidoDeTarjeta({ crm: conCrm(null), tarjeta: t, datosDelLatido: () => ({ lugar: "nube", sesion: "https://claude.ai/code/session_x" }), registro });
  await construyendo();
  assert.deepEqual(enviados.at(-1)[1], { lugar: "nube", sesion: "https://claude.ai/code/session_x", tomadaEn: "2026-12-09T10:00:00.000Z" });
  // Un Coordinador sin `tomadaEn` (tarjeta vieja) manda el latido como siempre.
  const sinToma = crearLatidoDeTarjeta({ crm: conCrm(null), tarjeta: { id: "tz" }, registro });
  await sinToma();
  assert.equal(enviados.at(-1)[1], undefined);
});

await prueba("la señal «recupérate» del latido: revisa las sesiones sin señal, las suelta y vuelve a pedir tarea; sin señal no hace nada", async () => {
  const registro = registroFalso();
  const llamadas = [];
  let latidosRecibidos = 0;
  const crm = { latidoDelCoordinador: async () => (latidosRecibidos += 1, latidosRecibidos === 2 ? { ok: true, recuperate: true } : { ok: true }) };
  const planificador = { estado: () => ({ tareas: [], uso: null }), recuperar: async () => (llamadas.push("recuperar"), { sueltas: ["a"], preguntas: [] }) };
  const latido = crearLatido({ crm, config: { carpetaTrabajo: os.tmpdir() }, registro, planificador, medidor: { medir: () => null }, cadaSegundos: 3600, leer: () => null });
  await latido.latirYa(); // el primero (en crearLatido) ya salió sin señal
  await latido.latirYa(); // el 2.º trae recuperate
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.deepEqual(llamadas, ["recuperar"], "la señal dispara UNA recuperación");
  await latido.latirYa();
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.deepEqual(llamadas, ["recuperar"], "sin la señal no se vuelve a recuperar");
  // Una recuperación que falla no lanza ni frena el latido.
  const fallida = crearLatido({ crm: { latidoDelCoordinador: async () => ({ ok: true, recuperate: true }) }, config: { carpetaTrabajo: os.tmpdir() }, registro, planificador: { estado: () => ({ tareas: [] }), recuperar: async () => { throw new Error("sin disco"); } }, medidor: { medir: () => null }, cadaSegundos: 3600, leer: () => null });
  await fallida.latirYa();
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.ok(registro.lineas.some((l) => /no pude recuperar \(sin disco\)/.test(l)));
  latido.parar();
  fallida.parar();
});

await prueba("planificador.recuperar(): suelta las muertas sin esperar los 15 min, anota la bitácora y despierta la vuelta", async () => {
  const crm2 = crmFalso();
  const config2 = nuevaConfig();
  const reloj2 = crearReloj();
  const registro2 = registroFalso();
  const planificador2 = crearPlanificador({ crm: crm2, config: config2, registro: registro2, medidor: { medir: () => ({ cpu: 10, memoria: 20 }), parar: () => undefined }, motores: crearEstadoDeMotores(config2), vigilante: null, ahora: reloj2.ahora });
  const g2 = guardiaDe(crmFalso(), config2, reloj2);
  g2.tomada(tarjeta("c1"), "planear");
  reloj2.pasar(3);
  await planificador2.revisarSinLatido(); // primera revisión: nada atrasada todavía
  g2.tomada(tarjeta("c2"), "planear");
  reloj2.pasar(9); // c1 lleva 12 min sin señal; la última revisión fue hace 9 min (< 15): sola no revisaría
  await planificador2.revisarSinLatido();
  assert.equal(crm2.acciones().filter((a) => a === "soltar").length, 0, "la revisión normal todavía espera");
  const hechas = await planificador2.recuperar();
  assert.deepEqual(hechas.sueltas, ["c1"], "la recuperación no espera los 15 min; c2 (9 min) todavía no es muerta");
  assert.ok(registro2.lineas.some((l) => /señal «recupérate» del CRM: revisé las sesiones sin señal: solté 1 sesión/.test(l)), registro2.lineas.join("\n"));
  planificador2.parar();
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
  // Una construcción de 180 min en la nube que late cada minuto, y luego 9 min de subida: nunca pasa de 10 min sin latido.
  const config2 = nuevaConfig();
  const crm2 = crmFalso();
  const guardia2 = guardiaDe(crm2, config2, reloj);
  guardia2.tomada(tarjeta("f"), "construir");
  for (let minuto = 0; minuto < 210; minuto += 1) {
    reloj.pasar(1);
    guardia2.latio("f");
    if (minuto % 15 === 0) await guardia2.revisar({ forzar: true });
  }
  reloj.pasar(9);
  await guardia2.revisar({ forzar: true });
  assert.equal(crm2.pedidos.length, 0, "3,5 h desde que se tomó pero 9 min desde el último latido: no se toca");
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

await prueba("reinicio del Coordinador: la sesión muerta sigue sin contar (el archivo no lleva contador de intentos)", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const primera = guardiaDe(crm, config, reloj);
  primera.tomada(tarjeta("g"), "construir");
  reloj.pasar(40);
  await primera.revisar({ forzar: true });
  // El Coordinador se reinicia: otra guardia, la misma carpeta; la tarjeta se toma otra vez y vuelve a morir.
  const segunda = guardiaDe(crm, config, reloj);
  segunda.tomada(tarjeta("g"), "construir");
  reloj.pasar(40);
  const tercera = guardiaDe(crm, config, reloj);
  assert.deepEqual(await tercera.revisar(), { sueltas: ["g"], errores: [], preguntas: [] });
  assert.deepEqual(crm.acciones().filter((a) => a !== "candidatas"), ["soltar", "soltar"], "dos muertes, ningún ERROR ni aviso");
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
  // El proceso anterior dejó tres tomadas: "vieja" (9 días, SUBIENDO que /arranque no suelta), "corta" (10 min, con candado: la suelta
  // /arranque) y "reintento" (ya había una vez sin señal, 5 h).
  const antes = guardiaDe(crmFalso(), config, reloj);
  antes.tomada(tarjeta("reintento", { ultimosIntentos: [{ etapa: "construir", categoria: "sesion_muerta" }] }), "construir");
  antes.termino("reintento", { ok: false });
  antes.tomada(tarjeta("vieja"), "subir");
  reloj.pasar(9 * 24 * 60 - 12);
  antes.tomada(tarjeta("corta"), "planear");
  reloj.pasar(10);
  const crm = crmFalso({ sueltasAlArrancar: ["corta"] });
  const planificador = planificadorDe(crm, config, reloj);
  await planificador.iniciar();
  assert.deepEqual(crm.pedidos.map((p) => `${p.accion}${p.accion === "soltar" ? ` ${p.datos[0]}` : ""}`), ["arranque", "soltar vieja"]);
  assert.match(crm.pedidos[1].datos[1], /no cuenta como intento/);
  const guardado = leerSinLatido(config.carpetaTrabajo).tarjetas;
  assert.equal(guardado.vieja, undefined, "retomada: no cuenta como intento");
  assert.equal(guardado.corta, undefined, "la soltó /arranque: no cuenta como intento");
  assert.equal(guardado.reintento, undefined, "sin contador de intentos: una tarjeta que ya murió una vez se retoma igual");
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

await prueba("el planificador: la revisión corre cada 15 min y una sesión suya viva nunca se suelta", async () => {
  const config = nuevaConfig();
  const reloj = crearReloj();
  const crm = crmFalso();
  const planificador = planificadorDe(crm, config, reloj);
  const guardia = guardiaDe(crmFalso(), config, reloj);
  guardia.tomada(tarjeta("z"), "planear");
  reloj.pasar(45);
  await planificador.revisarSinLatido();
  assert.deepEqual(crm.acciones(), ["candidatas", "soltar"], "orfana de 45 min: la suelta");
  await planificador.revisarSinLatido();
  assert.equal(crm.acciones().filter((a) => a === "soltar").length, 1, "la segunda llamada inmediata no vuelve a mirar");
  planificador.parar();
});

fs.rmSync(T, { recursive: true, force: true });
console.log(`\n${pruebas} pruebas de las tarjetas sin señal: todas bien`);
