// Pruebas de «preguntar antes de planear» (29-nov-2026, parte 4): planear() lee los manuales, corre UNA revisión corta con Sonnet y,
// si al dueño le falta una decisión, llama crm.preguntar y NO abre la sesión del plan. Repo git temporal, CRM falso y claude falso.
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
async function correr(ruta, tarjeta, crm) {
  fs.rmSync(LOG, { force: true });
  process.env.CLAUDE_FALSO_LOG = LOG;
  const contexto = { config: configDe(ruta), registro: registroFalso(), crm, senal: new AbortController().signal };
  const salida = await planear(contexto, tarjeta);
  const todas = llamadas();
  return {
    salida,
    registro: contexto.registro,
    carpetaDeTrabajo: contexto.config.carpetaTrabajo,
    previas: todas.filter((c) => c.prompt.startsWith("Eres el revisor previo del Coordinador")),
    plan: todas.filter((c) => !c.prompt.startsWith("Eres el revisor previo del Coordinador") && c.modo === "plan"),
  };
}
const crmFalso = (respuesta = { ok: true, estado: "APROBADO" }, { decisionFaltante = true } = {}) => {
  const preguntas = [];
  const faltantes = [];
  return { preguntas, faltantes, crm: { cambiarRepoAlPlanear: async () => ({ ok: false }), ...(decisionFaltante ? { decisionFaltante: async (id, datos) => (faltantes.push([id, datos]), typeof decisionFaltante === "function" ? decisionFaltante() : { ok: true }) } : {}), preguntar: async (id, datos) => (preguntas.push([id, datos]), typeof respuesta === "function" ? respuesta() : respuesta) } };
};

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

try {
  await prueba("con una decisión de plata que falta: no se planea y se llama a preguntar", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]"), crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.salida.ronda, 1);
    assert.equal(r.salida.plan, undefined);
    assert.equal(r.plan.length, 0, "no se abrió la sesión del plan");
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata" }]]);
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
  });

  await prueba("ronda 2: se pregunta con ronda 2 cuando ya hubo una", async () => {
    const { crm } = crmFalso();
    const viejas = [{ pregunta: "otra pregunta", categoria: "politica", ronda: 1, cuando: "2026-11-29T10:00:00Z", respondidaEn: "2026-11-29T11:00:00Z" }];
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [falta-plata]", { resultado: { preguntasPrevias: viejas } }), crm);
    assert.equal(r.salida.ronda, 2);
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

  await prueba("si el CRM contesta 409 o 404 al preguntar, se planea como hoy", async () => {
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

  // ---- Parte 3 (29-nov-2026): en el reintento, la decisión faltante se anota y se pregunta antes de volver a planear ----
  const FALLA = { motivo: "El abono salió mal", cuando: "2026-11-29T10:00:00Z" };
  const NOTA = { numero: 2, etapa: "planear", categoria: "decision_faltante", causa: "Decisión faltante (plata): faltaba ¿Cuánto es el abono mínimo?; asumió un abono de 50 %", accion: "esperar", cuentaComoIntento: false };

  await prueba("falla previa + FALTABA: anota la decisión, pregunta al dueño y no abre la sesión del plan", async () => {
    const { preguntas, faltantes, crm } = crmFalso();
    const tarjeta = tarjetaCon("Subir el abono [faltaba-plata]", { intentos: 2, plan: "SUPUESTOS:\n- abono 50 %\n", resultado: { error: FALLA } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 0, "no se abrió la sesión del plan");
    assert.deepEqual(faltantes, [["cmyjn7ul5gr111111111111", { categoria: "plata", falto: "¿Cuánto es el abono mínimo?", asumio: "asumió un abono de 50 %" }]]);
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata" }]]);
    assert.ok(r.previas[0].prompt.includes("abono 50 %"), "la revisión recibió los supuestos del plan anterior");
    const bitacora = fs.readFileSync(path.join(r.carpetaDeTrabajo, "incidentes", "aizencrm.md"), "utf8");
    assert.match(bitacora, /decisión faltante/);
  });

  await prueba("si la decisión ya estaba anotada no se anota otra vez, pero se pregunta", async () => {
    const { preguntas, faltantes, crm } = crmFalso();
    const tarjeta = tarjetaCon("Subir el abono [faltaba-plata]", { intentos: 2, ultimosIntentos: [NOTA], resultado: { error: FALLA } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.equal(faltantes.length, 0);
    assert.equal(preguntas.length, 1);
    assert.equal(r.plan.length, 0);
  });

  await prueba("una categoría que no es de las 4 en FALTABA se descarta: se planea como hoy", async () => {
    const { preguntas, faltantes, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir [faltaba-rara]", { intentos: 2, resultado: { error: FALLA } }), crm);
    assert.equal(faltantes.length + preguntas.length, 0);
    assert.match(r.salida.plan, /PLAN para/);
  });

  await prueba("Sonnet falla pero hay una decisión pendiente sin respuesta: aun así pregunta", async () => {
    const { preguntas, faltantes, crm } = crmFalso();
    const tarjeta = tarjetaCon("Subir el abono [revision-falla]", { intentos: 2, ultimosIntentos: [NOTA], resultado: { error: FALLA } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 0);
    assert.equal(faltantes.length, 0);
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata" }]]);
  });

  await prueba("Sonnet dice que no falta nada pero hay una decisión pendiente: pregunta igual", async () => {
    const { preguntas, crm } = crmFalso();
    const tarjeta = tarjetaCon("Subir el abono", { intentos: 2, ultimosIntentos: [NOTA], resultado: { error: FALLA } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(preguntas.length, 1);
  });

  await prueba("con 3 rondas hechas: planea y el prompt dice «no lo vuelvas a asumir» con la suposición anterior", async () => {
    const { preguntas, crm } = crmFalso();
    const rondas = [1, 2, 3].map((ronda) => ({ pregunta: `otra pregunta ${ronda}`, categoria: "politica", ronda, cuando: "2026-11-29T09:00:00Z", respondidaEn: "2026-11-29T09:30:00Z" }));
    const tarjeta = tarjetaCon("Subir el abono", { intentos: 2, ultimosIntentos: [NOTA], resultado: { error: FALLA, preguntasPrevias: rondas } });
    const r = await correr(REPO_SIN_MANUALES, tarjeta, crm);
    assert.equal(preguntas.length, 0);
    assert.match(r.salida.plan, /PLAN para/);
    assert.equal(r.plan.length, 1);
    assert.ok(r.plan[0].prompt.includes("no lo vuelvas a asumir"));
    assert.ok(r.plan[0].prompt.includes("asumió un abono de 50 %"));
  });

  await prueba("con respuesta del dueño posterior a la falla: anota y planea con la respuesta, sin preguntar (y Sonnet planea una tarjeta sencilla)", async () => {
    const { preguntas, faltantes, crm } = crmFalso();
    const resultado = { error: FALLA, respuestaDelDueno: { texto: "El abono es del 30 %", pregunta: "¿Cuánto es el abono mínimo?", cuando: "2026-11-29T11:00:00Z" } };
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [faltaba-plata]", { intentos: 1, resultado }), crm);
    assert.equal(preguntas.length, 0);
    assert.equal(faltantes.length, 1);
    assert.equal(r.plan.length, 1);
    assert.match(r.salida.plan, /PLAN para/);
    assert.ok(r.plan[0].prompt.includes("El abono es del 30 %"));
    const argumentos = r.plan[0].argumentos;
    // La respuesta del dueño no vuelve difícil a la tarjeta: el modelo es el de planearSencillo (el de la config vigente, hoy Opus por la regla del 27-nov).
    assert.equal(dificultadDeLaTarea(tarjetaCon("Subir el abono", { resultado })).dificil, false);
    assert.equal(argumentos[argumentos.indexOf("--model") + 1], modelosVigentes(configDe(REPO_SIN_MANUALES)).planearSencillo, "el modelo de planearSencillo");
    assert.equal(modeloDelPaso(configDe(REPO_SIN_MANUALES), "planear", tarjetaCon("Subir el abono", { resultado }), Date.parse("2026-11-01T00:00:00Z")), "sonnet", "antes del cambio del 27-nov, planearSencillo es Sonnet");
  });

  await prueba("si el CRM da 404 en decisionFaltante: solo queda la bitácora local y se sigue preguntando", async () => {
    const { preguntas, faltantes, crm } = crmFalso(undefined, { decisionFaltante: () => ({ ok: false, status: 404 }) });
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [faltaba-plata]", { intentos: 2, resultado: { error: FALLA } }), crm);
    assert.equal(faltantes.length, 1);
    assert.equal(preguntas.length, 1);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.ok(r.registro.avisos.some((a) => /404/.test(a)));
    assert.ok(fs.existsSync(path.join(r.carpetaDeTrabajo, "incidentes", "aizencrm.md")));
  });

  await prueba("si crm.decisionFaltante lanza un error: no frena la tarjeta", async () => {
    const { crm } = crmFalso(undefined, { decisionFaltante: () => { throw new Error("red caída"); } });
    const r = await correr(REPO_SIN_MANUALES, tarjetaCon("Subir el abono [faltaba-plata]", { intentos: 2, resultado: { error: FALLA } }), crm);
    assert.equal(r.salida.esperandoRespuesta, true);
  });

  await prueba("en el bucle: devuelve «Esperando respuesta», sin plan, sin /error y sin contar intento", async () => {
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
    assert.deepEqual({ ok: salida.ok, estado: salida.estado, esperando: salida.esperando }, { ok: true, estado: "APROBADO", esperando: "Esperando respuesta" });
    assert.ok(llamadasAlCrm.includes("preguntar"));
    assert.ok(!llamadasAlCrm.includes("plan") && !llamadasAlCrm.includes("error") && !llamadasAlCrm.includes("reparar"), llamadasAlCrm.join(","));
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
