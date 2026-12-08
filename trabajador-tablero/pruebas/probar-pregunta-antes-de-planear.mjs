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


  // ---- Parte 3 (30-nov-2026): el reintento detecta la decisión faltante, la anota y pregunta antes de volver a planear ----
  const conFalla = (titulo, extra = {}) =>
    tarjetaCon(titulo, {
      plan: "PLAN\n\nSUPUESTOS:\n- El abono mínimo es 30 %, por costumbre.\n\nPREGUNTAS ABIERTAS: ninguna",
      resultado: { error: { mensaje: "El cliente vio un abono equivocado", cuando: "2026-11-29T12:00:00Z" }, ...(extra.resultado ?? {}) },
      ...Object.fromEntries(Object.entries(extra).filter(([clave]) => clave !== "resultado")),
    });

  await prueba("falla previa + FALTABA: llama a crm.decisionFaltante y a crm.preguntar, anota la bitácora y no abre el plan", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]"), crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 0, "no se abrió la sesión del plan");
    assert.deepEqual(decisiones, [["cmyjn7ul5gr111111111111", { categoria: "plata", falto: "¿Cuánto es el abono mínimo?", asumio: "asumió un abono de 30 %" }]]);
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata" }]]);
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

  await prueba("Sonnet falla pero hay una decisión pendiente sin respuesta: aun así se pregunta", async () => {
    const { preguntas, decisiones, crm } = crmFalso();
    const intento = { numero: 2, etapa: "construir", categoria: "decision_faltante", causa: "Decisión faltante (plata): faltaba ¿Cuánto es el abono mínimo?; asumió 30 %", accion: "esperar", cuentaComoIntento: false };
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [revision-falla]", { ultimosIntentos: [intento] }), crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.plan.length, 0);
    assert.equal(decisiones.length, 0, "ya estaba anotada");
    assert.deepEqual(preguntas, [["cmyjn7ul5gr111111111111", { pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata" }]]);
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

  await prueba("con Claude en pausa (planea Codex): una decisión pendiente sin respuesta igual se pregunta, sin llamar a Claude", async () => {
    const { preguntas, crm } = crmFalso();
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono", { ultimosIntentos: [intentoPendiente] }), crm, { motorDe: () => "codex" });
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(r.previas.length, 0);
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

  await prueba("si el CRM da 404 al anotar: solo queda en la bitácora local y se pregunta igual", async () => {
    const { preguntas, crm } = crmFalso(undefined, { ok: false, status: 404 });
    const r = await correr(REPO_SIN_MANUALES, conFalla("Subir el abono [faltaba-plata]"), crm);
    assert.equal(r.salida.esperandoRespuesta, true);
    assert.equal(preguntas.length, 1);
    assert.ok(r.registro.avisos.some((a) => /404/.test(a)));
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
