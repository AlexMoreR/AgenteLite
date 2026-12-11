// Pruebas de «preguntar antes de planear» (29-nov-2026, parte 4): planear() lee los manuales, corre UNA revisión corta con Sonnet y,
// si al dueño le falta una decisión, llama crm.preguntar con `sigueCon` (9-dic-2026: la duda no frena la tarjeta) y SIGUE planeando. Repo git temporal, CRM falso y claude falso.
//   node trabajador-tablero/pruebas/probar-pregunta-antes-de-planear.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { completarConfig } from "../lib/config.mjs";
import { procesar } from "../lib/bucle.mjs";
import { planear } from "../lib/etapas.mjs";
import { crearCrm } from "../lib/crm.mjs";
import { dificultadDeLaTarea, modeloDelPaso, modelosVigentes } from "../lib/modelos.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const T = fs.mkdtempSync(path.join(os.tmpdir(), "pregunta-previa-"));
const g = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prueba", "-c", "user.email=prueba@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function repoDePrueba(nombre, archivos) {
  const remoto = path.join(T, `${nombre}.git`);
  const ruta = path.join(T, nombre);
  fs.mkdirSync(ruta);
  execFileSync("git", ["init", "--bare", "-b", "main", remoto], { stdio: "ignore" });
  g(ruta, "init", "-b", "main");
  for (const [archivo, contenido] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(ruta, archivo)), { recursive: true });
    fs.writeFileSync(path.join(ruta, archivo), contenido);
  }
  g(ruta, "add", "-A");
  g(ruta, "commit", "-m", "base");
  g(ruta, "remote", "add", "origin", remoto);
  g(ruta, "push", "-q", "-u", "origin", "main");
  return ruta;
}

const REPO_SIN_MANUALES = repoDePrueba("sin-manuales", { "package.json": "{}\n", "src/a.ts": "export {};\n" });
const REPO_CON_MANUAL = repoDePrueba("con-manual", { "package.json": "{}\n", "docs/asesor/precios.md": "El abono mínimo es DECISION-ESCRITA: 30 %.\n", "CLAUDE.md": "# Reglas\n" });

const baseDelRepo = { subirSolo: false, ramaBase: "main", remoto: "origin", verificar: [[process.execPath, "-e", "0"]], pruebas: [[process.execPath, "-e", "0"]] };
const LOG = path.join(T, "claude.log");
function configDe(ruta) {
  return completarConfig({
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: fs.mkdtempSync(path.join(T, "t-")),
    nube: { activa: false },
    limites: { esperaMaximaMinutos: 0 },
    git: { nombre: "Trabajador de prueba", correo: "trabajador@x.co" },
    comandoClaude: [process.execPath, path.join(AQUI, "claude-falso.mjs")],
    repos: { aizencrm: { ...baseDelRepo, ruta } },
  });
}
const registroFalso = () => {
  const avisos = [];
  return { avisos, info: () => {}, aviso: (texto) => avisos.push(texto), error: () => {}, carpeta: null, guardarIntento: () => null };
};
const tarjetaCon = (titulo, extra = {}) => ({ id: "cmyjn7ul5gr111111111111", titulo, detalle: "Cambiar el abono mínimo de la reserva.", repo: "aizencrm", tablero: "Magilus", estado: "PLANEANDO", intentos: 1, ultimosIntentos: [], ...extra });
const llamadas = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** Corre planear() con el CRM falso y devuelve { salida, preguntas, previas, plan }: `previas` = llamadas a la revisión; `plan` = llamadas al plan. */
async function correr(ruta, tarjeta, crm, extraContexto = {}) {
  fs.rmSync(LOG, { force: true });
  process.env.CLAUDE_FALSO_LOG = LOG;
  const contexto = { config: configDe(ruta), registro: registroFalso(), crm, senal: new AbortController().signal, ...extraContexto };
  const salida = await planear(contexto, tarjeta);
  const todas = llamadas();
  return {
    salida,
    registro: contexto.registro,
    previas: todas.filter((c) => c.prompt.startsWith("Eres el revisor previo del Coordinador")),
    plan: todas.filter((c) => !c.prompt.startsWith("Eres el revisor previo del Coordinador") && c.modo === "plan"),
  };
}
const crmFalso = (respuesta = { ok: true, estado: "APROBADO" }, faltantes = { ok: true }) => {
  const preguntas = [];
  const decisiones = [];
  return { preguntas, decisiones, crm: { cambiarRepoAlPlanear: async () => ({ ok: false }), decisionFaltante: async (id, datos) => (decisiones.push([id, datos]), faltantes), preguntar: async (id, datos) => (preguntas.push([id, datos]), typeof respuesta === "function" ? respuesta() : respuesta) } };
};

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

try {
  await prueba("con `FALTA: plata | 3 | ¿…? | X`: llama a preguntar con sigueCon «X», manda el plan y pone «X» bajo «Lo que asumí»", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]"), crm);
    assert.notEqual(r.salida.esperandoRespuesta, true, "ya no devuelve «Esperando respuesta»");
    assert.match(r.salida.plan, /PLAN para "Subir el abono/, "manda el plan");
    assert.equal(r.plan.length, 1, "se abrió la sesión del plan");
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata", sigueCon: "30 % del valor" }]]);
    const prompt = r.plan[0].prompt;
    assert.ok(prompt.includes("Lo que asumí"));
    assert.ok(prompt.includes("¿Cuánto es el abono mínimo? — sigue con: 30 % del valor"), "la opción entra al prompt del plan");
  });

  await prueba("con la línea vieja (sin 4.º campo): sigueCon es «lo que dice el plan» y no se frena", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata-vieja]"), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.deepEqual(preguntas.map(([, datos]) => datos.sigueCon), ["lo que dice el plan"]);
  });

  await prueba("la revisión usa Sonnet, en modo plan y sin herramientas de edición", async () => {
    const { crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]"), crm);
    assert.equal(r.previas.length, 1, "una sola lectura");
    const argumentos = r.previas[0].argumentos;
    assert.equal(argumentos[argumentos.indexOf("--model") + 1], "sonnet");
    assert.ok(!argumentos.some((a) => /opus/i.test(a)));
    assert.equal(r.previas[0].modo, "plan");
    assert.ok(argumentos.includes("--disallowedTools") && argumentos.includes("Edit") && argumentos.includes("Write"));
  });

  await prueba("sin nada que falte: se planea igual que hoy (una revisión y un plan, sin preguntar)", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Mejorar un texto"), crm);
    assert.equal(r.salida.esperandoRespuesta, undefined);
    assert.match(r.salida.plan, /PLAN para "Mejorar un texto"/);
    assert.equal(r.previas.length, 1);
    assert.equal(r.plan.length, 1);
    assert.equal(preguntas.length, 0);
    assert.ok(!r.plan[0].prompt.includes("Lo que asumí"));
  });

  await prueba("si la decisión ya está escrita en un manual, no se pregunta (y el manual viaja en la revisión)", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_CON_MANUAL, tarjetaCon("Subir el abono [falta-plata]"), crm);
    assert.ok(r.previas[0].prompt.includes("DECISION-ESCRITA"), "se leyó docs/asesor/precios.md");
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
  });

  await prueba("ya contestó esa misma pregunta en una ronda vieja: no se repite", async () => {
    const { preguntas, crm } = crmFalso();
    const viejas = [{ pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata", ronda: 1, cuando: "2026-11-29T10:00:00Z", respondidaEn: "2026-11-29T11:00:00Z" }];
    const tarjeta = tarjetaCon("Subir el abono [falta-plata]", { resultado: { preguntasPrevias: viejas } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
  });

  await prueba("en la 3.ª ronda ya hecha: planea y el prompt del plan pide «Lo que asumí»", async () => {
    const { preguntas, crm } = crmFalso();
    const rondas = [1, 2, 3].map((ronda) => ({ pregunta: `otra pregunta ${ronda}`, categoria: "politica", ronda, cuando: "2026-11-29T10:00:00Z", respondidaEn: "2026-11-29T11:00:00Z" }));
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]", { resultado: { preguntasPrevias: rondas } }), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
    assert.equal(r.plan.length, 1);
    assert.ok(r.plan[0].prompt.includes("Lo que asumí"));
    assert.ok(r.plan[0].prompt.includes("¿Cuánto es el abono mínimo?"));
    assert.ok(!r.plan[0].prompt.includes("Ya se le avisaron por WhatsApp"), "con 3 rondas no se avisa");
  });

  /* ── Regla de las 12 h (10-dic-2026) ── */
  const AHORA = Date.parse("2026-12-10T20:00:00Z");
  const hace = (horas) => new Date(AHORA - horas * 3_600_000).toISOString();

  await prueba("12 h: un caso raro sin respuesta en más de 12 h se planea como asumida (con su opción) y no se vuelve a preguntar", async () => {
    const { preguntas, crm } = crmFalso();
    const previas = [{ pregunta: "¿Qué pasa si la clienta no contesta?", categoria: "caso_raro", ronda: 1, cuando: hace(13), sigueCon: "esperar un día" }];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Mejorar un texto", { resultado: { preguntasPrevias: previas } }), crm, { ahora: () => AHORA });
    assert.match(r.salida.plan, /PLAN para/, "se planea, no se frena");
    assert.equal(preguntas.length, 0, "no se vuelve a preguntar");
    assert.equal(r.plan.length, 1);
    const prompt = r.plan[0].prompt;
    assert.ok(prompt.includes("Lo que asumí"));
    assert.ok(prompt.includes("más de 12 horas sin respuesta"));
    assert.ok(prompt.includes("¿Qué pasa si la clienta no contesta? — opción recomendada: esperar un día"));
  });

  await prueba("12 h: con menos de 12 h todavía no se asume; una pregunta de plata, aunque lleve días, sigue esperando (no se asume)", async () => {
    const { preguntas, crm } = crmFalso();
    const previas = [
      { pregunta: "¿Qué pasa si la clienta no contesta?", categoria: "caso_raro", ronda: 1, cuando: hace(11) },
      { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata", ronda: 2, cuando: hace(72) },
    ];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Mejorar un texto", { resultado: { preguntasPrevias: previas } }), crm, { ahora: () => AHORA });
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
    assert.ok(!r.plan[0].prompt.includes("más de 12 horas"), "ninguna se asumió por tiempo");
    assert.ok(!r.plan[0].prompt.includes("¿Cuánto es el abono mínimo?"), "la de plata no se escribe como asumida");
  });

  await prueba("12 h: la de plata se sigue avisando con su opción aunque haya un caso raro asumido por tiempo", async () => {
    const { preguntas, crm } = crmFalso();
    const previas = [{ pregunta: "¿Qué pasa si la clienta no contesta?", categoria: "caso_raro", ronda: 1, cuando: hace(20) }];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]", { resultado: { preguntasPrevias: previas } }), crm, { ahora: () => AHORA });
    assert.match(r.salida.plan, /PLAN para/);
    assert.deepEqual(preguntas.map(([, datos]) => datos.categoria), ["plata"], "plata sigue yendo al dueño");
    assert.ok(r.plan[0].prompt.includes("más de 12 horas sin respuesta") && r.plan[0].prompt.includes("¿Cuánto es el abono mínimo? — sigue con: 30 % del valor"));
  });

  await prueba("12 h: lo ya respondido no se asume ni se vuelve a preguntar", async () => {
    const { preguntas, crm } = crmFalso();
    const previas = [{ pregunta: "¿Qué pasa si la clienta no contesta?", categoria: "caso_raro", ronda: 1, cuando: hace(20), respondidaEn: hace(15), respuesta: "esperar dos días" }];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Mejorar un texto", { resultado: { preguntasPrevias: previas } }), crm, { ahora: () => AHORA });
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
    assert.ok(!r.plan[0].prompt.includes("más de 12 horas"));
  });

  await prueba("con una ronda vieja ya contestada: igual se avisa la duda nueva y se sigue", async () => {
    const { preguntas, crm } = crmFalso();
    const viejas = [{ pregunta: "otra pregunta", categoria: "politica", ronda: 1, cuando: "2026-11-29T10:00:00Z", respondidaEn: "2026-11-29T11:00:00Z" }];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]", { resultado: { preguntasPrevias: viejas } }), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 1);
  });

  await prueba("si la revisión falla o no se entiende: se planea como hoy y queda una línea en el registro", async () => {
    for (const marca of ["[revision-falla]", "[revision-basura]"]) {
      const { preguntas, crm } = crmFalso();
      const r = await correr(REPO_SIN_MANUALES, tarjetaCon(`Mejorar ${marca}`), crm);
      assert.match(r.salida.plan, /PLAN para/, marca);
      assert.equal(preguntas.length, 0);
      if (marca === "[revision-falla]") assert.ok(r.registro.avisos.some((a) => /antes de planear/.test(a)), "avisó en el registro");
    }
  });

  await prueba("si el CRM contesta 409 o 404 al avisar la duda, se planea como hoy", async () => {
    for (const status of [409, 404]) {
      const { crm } = crmFalso(() => {
        throw Object.assign(new Error(`El CRM contestó ${status}.`), { status });
      });
      const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]"), crm);
      assert.match(r.salida.plan, /PLAN para/, String(status));
      assert.ok(r.registro.avisos.some((a) => a.includes(String(status))));
    }
  });

  await prueba("un CRM sin `preguntar` (viejo): no se hace ni la revisión", async () => {
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]"), { cambiarRepoAlPlanear: async () => ({ ok: false }) });
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(r.previas.length, 0);
  });


  // ---- Parte 3 (30-nov-2026): el reintento detecta la decisión faltante, la anota y pregunta antes de volver a planear ----
  const conFalla = (titulo, extra = {}) =>
    tarjetaCon(titulo, {
      plan: "PLAN\n\nSUPUESTOS:\n- El abono mínimo es 30 %, por costumbre.\n\nPREGUNTAS ABIERTAS: ninguna",
      resultado: { error: { mensaje: "El cliente vio un abono equivocado", cuando: "2026-11-29T12:00:00Z" }, ...(extra.resultado ?? {}) },
      ...Object.fromEntries(Object.entries(extra).filter(([clave]) => clave !== "resultado")),
    });

  await prueba("falla previa + FALTABA: llama a crm.decisionFaltante y a crm.preguntar (sigueCon), anota la bitácora y sigue planeando", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]"), crm);
    assert.notEqual(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 1, "se planea con la opción más prudente");
    assert.deepEqual(decisiones, [["cmyjn7ul5gr111111111111", { categoria: "plata", falto: "¿Cuánto es el abono mínimo?", asumio: "asumió un abono de 30 %" }]]);
    assert.equal(preguntas.length, 1);
    assert.deepEqual([preguntas[0][1].pregunta, preguntas[0][1].categoria], ["¿Cuánto es el abono mínimo?", "plata"]);
    assert.match(preguntas[0][1].sigueCon, /la opción más prudente.*asumió un abono de 30 %/);
    assert.ok(r.plan[0].prompt.includes("no lo vuelvas a asumir"));
    // El prompt de la revisión lleva la causa de la falla y los supuestos del plan anterior.
    assert.ok(r.previas[0].prompt.includes("El cliente vio un abono equivocado"));
    assert.ok(r.previas[0].prompt.includes("El abono mínimo es 30 %"));
    assert.equal(r.previas.length, 1, "la misma lectura corta: sin otra llamada a un modelo");
  });

  await prueba("una categoría que no es de las 4 en FALTABA se descarta: se planea", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, conFalla("Mejorar algo [faltaba-otra]"), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(decisiones.length, 0);
    assert.equal(preguntas.length, 0);
  });

  await prueba("Sonnet falla pero hay una decisión pendiente sin respuesta: aun así se avisa y se sigue", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const intento = { numero: 2, etapa: "construir", categoria: "decision_faltante", causa: "Decisión faltante (plata): faltaba ¿Cuánto es el abono mínimo?; asumió 30 %", accion: "esperar", cuentaComoIntento: false };
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [revision-falla]", { ultimosIntentos: [intento] }), crm);
    assert.notEqual(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 1);
    assert.equal(decisiones.length, 0, "ya estaba anotada");
    assert.equal(preguntas.length, 1);
    assert.equal(preguntas[0][1].pregunta, "¿Cuánto es el abono mínimo?");
    assert.ok(preguntas[0][1].sigueCon);
  });

  await prueba("menos preguntas (8-dic-2026): una decisión pendiente de caso raro no se pregunta; se planea y queda en «Lo que asumí»", async () => {
    const { preguntas, crm } = crmFalso();
    const intento = { numero: 2, etapa: "construir", categoria: "decision_faltante", causa: "Decisión faltante (caso_raro): faltaba ¿Qué pasa si la clienta no contesta?; asumió esperar un día", accion: "esperar", cuentaComoIntento: false };
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [revision-falla]", { ultimosIntentos: [intento] }), crm);
    assert.notEqual(r.salida.esperandoRespuesta, true);
    assert.equal(preguntas.length, 0);
    assert.equal(r.plan.length, 1);
    assert.ok(r.plan[0].prompt.includes("Lo que asumí"));
    assert.ok(r.plan[0].prompt.includes("¿Qué pasa si la clienta no contesta?"));
  });

  await prueba("con 3 rondas hechas: planea y el prompt dice «no lo vuelvas a asumir» con la suposición anterior", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const rondas = [1, 2, 3].map((ronda) => ({ pregunta: `otra pregunta ${ronda}`, categoria: "politica", ronda, cuando: "2026-11-29T10:00:00Z", respondidaEn: "2026-11-29T11:00:00Z" }));
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]", { resultado: { preguntasPrevias: rondas } }), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
    assert.equal(decisiones.length, 1, "igual se anota");
    assert.ok(r.plan[0].prompt.includes("no lo vuelvas a asumir"));
    assert.ok(r.plan[0].prompt.includes("asumió un abono de 30 %"));
  });

  await prueba("respuesta del dueño posterior a la falla: anota y planea con la respuesta, sin preguntar (tarjeta sencilla: modelo de planearSencillo)", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const respuesta = { texto: "El abono mínimo es 50 %.", pregunta: "¿Cuánto es el abono mínimo?", cuando: "2026-11-29T13:00:00Z" };
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]", { respuestaDelDueno: respuesta }), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(preguntas.length, 0);
    assert.equal(decisiones.length, 1);
    assert.equal(r.plan.length, 1);
    assert.ok(r.plan[0].prompt.includes("El abono mínimo es 50 %."));
    const argumentos = r.plan[0].argumentos;
    // Tarjeta sencilla: el modelo es el de planearSencillo vigente (la regla de Opus del código, modelos.mjs, no se toca) y la
    // respuesta del dueño no lo sube a «difícil».
    assert.equal(dificultadDeLaTarea(conFalla("Subir el abono [faltaba-plata]", { respuestaDelDueno: respuesta })).dificil, false);
    assert.equal(argumentos[argumentos.indexOf("--model") + 1], modelosVigentes(configDe(REPO_SIN_MANUALES)).planearSencillo, "planearSencillo");
    assert.equal(argumentos[argumentos.indexOf("--model") + 1], modeloDelPaso(configDe(REPO_SIN_MANUALES), "planear", conFalla("Subir el abono [faltaba-plata]")));
  });

  const intentoPendiente = { numero: 2, etapa: "construir", categoria: "decision_faltante", causa: "Decisión faltante (plata): faltaba ¿Cuánto es el abono mínimo?; asumió 30 %", accion: "esperar", cuentaComoIntento: false };

  await prueba("con Claude en pausa (planea Codex): una decisión pendiente sin respuesta igual se avisa, sin llamar a Claude para la revisión", async () => {
    const { preguntas, crm } = crmFalso();
    // Ya no se frena: después de avisar sigue el plan con Codex (que en la prueba no está instalado: falla ahí, no antes).
    await assert.rejects(correr(REPO_SIN_MANUALES, conFalla("Subir el abono", { ultimosIntentos: [intentoPendiente] }), crm, { motorDe: () => "codex" }), /codex/i);
    assert.equal(llamadas().filter((c) => c.prompt.startsWith("Eres el revisor previo del Coordinador")).length, 0, "no se llamó a Claude para la revisión");
    assert.equal(preguntas.length, 1);
  });

  await prueba("si crm.preguntar da 409 con una decisión pendiente: planea y deja «no lo vuelvas a asumir»", async () => {
    const { crm } = crmFalso(() => {
      throw Object.assign(new Error("El CRM contestó 409."), { status: 409 });
    });
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [revision-falla]", { ultimosIntentos: [intentoPendiente] }), crm);
    assert.match(r.salida.plan, /PLAN para/);
    assert.ok(r.plan[0].prompt.includes("no lo vuelvas a asumir") && r.plan[0].prompt.includes("30 %"));
  });

  await prueba("si el CRM da 404 al anotar: solo queda en la bitácora local y se avisa igual", async () => {
    const { preguntas, crm } = crmFalso(undefined, { ok: false, status: 404 });
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]"), crm);
    assert.notEqual(r.salida.esperandoRespuesta, true);
    assert.equal(preguntas.length, 1);
    assert.ok(r.registro.avisos.some((a) => /404/.test(a)));
  });

  await prueba("en el bucle: la duda se avisa con sigueCon y la tarjeta NO queda en «Esperando respuesta»: se guarda el plan, sin /error", async () => {
    const llamadasAlCrm = [];
    const crm = new Proxy(
      {},
      {
        get: (_, nombre) => async (...args) => {
          llamadasAlCrm.push(String(nombre));
          if (nombre === "preguntar") return { ok: true, estado: "APROBADO" };
          if (nombre === "cambiarRepoAlPlanear") return { ok: false };
          if (nombre === "depender") return { ok: true, soltada: false };
          if (nombre === "parecidas") return { ok: true, tarjetas: [] };
          return { ok: true, args };
        },
      },
    );
    fs.rmSync(LOG, { force: true });
    process.env.CLAUDE_FALSO_LOG = LOG;
    const salida = await procesar({ crm, config: configDe(REPO_SIN_MANUALES), registro: registroFalso() }, tarjetaCon("Subir el abono [falta-plata]"), "planear");
    assert.notEqual(salida.esperando, "Esperando respuesta");
    assert.equal(llamadasAlCrm.filter((nombre) => nombre === "preguntar").length, 1, "una sola llamada a /preguntar");
    assert.ok(llamadasAlCrm.includes("plan"), "el plan se manda");
    assert.ok(!llamadasAlCrm.includes("error") && !llamadasAlCrm.includes("reparar"), llamadasAlCrm.join(","));
  });

  await prueba("crm.preguntar manda sigueCon (y descarta uno vacío, que el CRM tomaría como pregunta que frena)", async () => {
    const pedidos = [];
    const crm = crearCrm(
      { urlCrm: "https://crm.ejemplo.com", claveTrabajador: "aizen_trab_x" },
      { fetch: async (url, opciones) => (pedidos.push(JSON.parse(opciones.body)), { ok: true, status: 200, json: async () => ({ ok: true }) }) },
    );
    await crm.preguntar("abc", { pregunta: "¿Cuánto?", categoria: "plata", sigueCon: "  30 %\n del valor " });
    await crm.preguntar("abc", { pregunta: "¿Cuánto?", categoria: "plata", sigueCon: "   " });
    assert.deepEqual(pedidos, [{ pregunta: "¿Cuánto?", categoria: "plata", sigueCon: "30 % del valor" }, { pregunta: "¿Cuánto?", categoria: "plata" }]);
  });

  await prueba("crm.preguntar llama a POST /api/trabajador/tablero/<id>/preguntar con la pregunta y la categoría", async () => {
    const pedidos = [];
    const crm = crearCrm(
      { urlCrm: "https://crm.ejemplo.com", claveTrabajador: "aizen_trab_x" },
      { fetch: async (url, opciones) => (pedidos.push([url, JSON.parse(opciones.body)]), { ok: true, status: 200, json: async () => ({ ok: true }) }) },
    );
    await crm.preguntar("abc", { pregunta: "¿Cuánto?", categoria: "plata" });
    assert.deepEqual(pedidos, [["https://crm.ejemplo.com/api/trabajador/tablero/abc/preguntar", { pregunta: "¿Cuánto?", categoria: "plata" }]]);
  });
} finally {
  delete process.env.CLAUDE_FALSO_LOG;
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 3 });
}
console.log(`ok - ${pruebas} pruebas de preguntar antes de planear`);
