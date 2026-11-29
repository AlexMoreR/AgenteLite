// Pruebas de «si ya está en main, HECHO sin construir; y nunca reintentar igual» (29-nov-2026, parte 3 de 4). Sin red de verdad:
//   node trabajador-tablero/pruebas/probar-ya-en-main.mjs   (también corre dentro de npm run test:trabajador-tablero)
// Caso real: el plan pedía la migración 20261125000000_indices_de_actividad y main ya traía 20261125000000_indices_ultima_accion
// (commit 10347bdb) con los mismos índices. Un repo git temporal con su "origin", un CRM falso y el claude falso de siempre.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { QUE_FALLO, INCIDENTES_CONOCIDOS, reglaPara } from "../lib/bitacora.mjs";
import { manejarFalla, procesar } from "../lib/bucle.mjs";
import { archivosNuevosDelPlan, funcionesDelPlan } from "../lib/choques.mjs";
import { completarConfig } from "../lib/config.mjs";
import { leccionDelIntentoAnterior } from "../lib/diagnostico.mjs";
import { ErrorDeEtapa, commitEstaEnMain, yaEstaEnMain, yaEstaEnMainAntesDeConstruir } from "../lib/etapas.mjs";
import { buscarEnMainPorElPlan, indicesDeSql, migracionesDelPlan } from "../lib/git.mjs";
import { crearRecogedor, decidirRecogida } from "../lib/recoger-errores.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), "ya-en-main-"));
const g = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prueba", "-c", "user.email=prueba@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const REMOTO = path.join(T, "aizencrm.git");
const REPO = path.join(T, "aizencrm");
fs.mkdirSync(REPO);
execFileSync("git", ["init", "--bare", "-b", "main", REMOTO], { stdio: "ignore" });
g(REPO, "init", "-b", "main");
const escribir = (archivo, texto) => {
  fs.mkdirSync(path.dirname(path.join(REPO, archivo)), { recursive: true });
  fs.writeFileSync(path.join(REPO, archivo), texto);
};
escribir("package.json", '{ "name": "aizencrm-de-prueba", "private": true }\n');
g(REPO, "add", "-A");
g(REPO, "commit", "-m", "base");
g(REPO, "remote", "add", "origin", REMOTO);

// La migración que main YA trae (otro nombre y el SQL escrito a su manera).
const MIGRACION_DE_MAIN = "20261125000000_indices_ultima_accion";
escribir(
  `prisma/migrations/${MIGRACION_DE_MAIN}/migration.sql`,
  `BEGIN;\nCREATE INDEX IF NOT EXISTS "Message_conversationId_createdAt_idx" ON "Message" ("conversationId", "createdAt" DESC) INCLUDE ("id") WHERE "direction" = 'IN';\ncreate index if not exists idx_conv_ultima on public."Conversation"("lastActionAt");\nCOMMIT;\n`,
);
escribir("trabajador-tablero/lib/nuevo-modulo.mjs", "export function calcularAlgoNuevo() { return 1; }\n");
g(REPO, "add", "-A");
g(REPO, "commit", "-m", "tablero: índices de última acción (10347bdb)");
g(REPO, "push", "-q", "-u", "origin", "main");
const COMMIT_DE_LA_MIGRACION = g(REPO, "log", "-1", "--format=%H", "--", `prisma/migrations/${MIGRACION_DE_MAIN}`);
g(REPO, "fetch", "-q", "origin");

const LOG_CLAUDE = path.join(T, "claude.log");
process.env.CLAUDE_FALSO_LOG = LOG_CLAUDE;
const vecesQueAbrieronClaude = () => (fs.existsSync(LOG_CLAUDE) ? fs.readFileSync(LOG_CLAUDE, "utf8").split("\n").filter(Boolean).length : 0);

const baseDelRepo = { subirSolo: false, ramaBase: "main", remoto: "origin", verificar: [[process.execPath, "-e", "console.log('ok')"]], pruebas: [[process.execPath, "-e", "console.log('ok')"]] };
const configDe = (carpeta) =>
  completarConfig({
    topeDeIntentosReales: 20,
    urlCrm: "https://crm.ejemplo.com",
    claveTrabajador: "aizen_trab_x",
    carpetaTrabajo: carpeta,
    nube: { activa: false },
    limites: { esperaMaximaMinutos: 0 },
    git: { nombre: "Trabajador de prueba", correo: "trabajador@x.co" },
    comandoClaude: [process.execPath, path.join(AQUI, "claude-falso.mjs")],
    repos: { aizencrm: { ...baseDelRepo, ruta: REPO } },
  });
const registroFalso = () => ({ info: () => {}, aviso: () => {}, error: () => {}, carpeta: null, guardarIntento: () => null });

function crmFalso() {
  const llamadas = [];
  const anota = (que, respuesta = { ok: true }) => async (...args) => (llamadas.push([que, ...args]), respuesta);
  const crm = {
    latido: async () => ({ ok: true }),
    depender: anota("depender", { ok: true, soltada: false }),
    cambiarRepo: anota("cambiar-repo", { ok: true, estado: "APROBADO" }),
    plan: anota("plan", { ok: true, estado: "PLAN_LISTO" }),
    reparar: anota("reparar", { ok: true, estado: "APROBADO", reparaciones: 1 }),
    resultado: anota("resultado", { ok: true, estado: "POR_REVISAR" }),
    error: anota("error"),
    soltar: anota("soltar"),
    partir: anota("partir"),
    causaExterna: anota("causaExterna"),
    yaHecha: anota("ya-hecha", { ok: true, estado: "HECHO" }),
    limpieza: anota("limpieza"),
    aviso: anota("aviso"),
    recoger: anota("recoger"),
  };
  return { crm, llamadas, que: () => llamadas.map(([que]) => que) };
}

// El plan del caso real: otro nombre de carpeta y el mismo SQL escrito distinto (mayúsculas, espacios, sin IF NOT EXISTS, otro nombre de índice).
const PLAN_REAL = [
  "## 1. Qué se cambia",
  "Índices para la actividad de los chats.",
  "```sql",
  'CREATE INDEX "Message_actividad_idx" ON "Message" ("conversationId","createdAt" DESC) INCLUDE ("id") WHERE "direction"=\'IN\';',
  'CREATE INDEX CONCURRENTLY idx_otra ON "Conversation" ("lastActionAt");',
  "```",
  "## 5. Archivos que se tocan",
  "- prisma/migrations/20261125000000_indices_de_actividad/migration.sql (nuevo)",
  "",
  "## 6. Cómo se va a probar",
  "Con las pruebas del repo.",
].join("\n");
const tarjetaCon = (id, plan, extra = {}) => ({ id, titulo: "Índices de Message (URGENTE, parte 1)", repo: "aizencrm", estado: "EN_CURSO", plan, topeReparaciones: 3, reparaciones: 0, intentos: 1, ultimosIntentos: [], ...extra });
const contexto = (config) => ({ config, registro: registroFalso() });

try {
  await prueba("indicesDeSql: sin importar el nombre del índice, IF NOT EXISTS, CONCURRENTLY, mayúsculas ni espacios", () => {
    const a = indicesDeSql('CREATE INDEX IF NOT EXISTS "uno" ON "Message" ("conversationId", "createdAt" DESC) INCLUDE ("id") WHERE "direction" = \'IN\';');
    const b = indicesDeSql("create index concurrently otro on public.\"Message\"(\"conversationId\",\"createdAt\" desc)  include(\"id\")  where \"direction\"='IN';");
    assert.equal(a.size, 1);
    assert.deepEqual([...a], [...b]);
    assert.notDeepEqual([...a], [...indicesDeSql('CREATE INDEX x ON "Message" ("conversationId")')], "otras columnas son otro índice");
    assert.notDeepEqual([...a], [...indicesDeSql('CREATE INDEX x ON "Message" ("conversationId", "createdAt" DESC) INCLUDE ("id")')], "sin WHERE es otro índice");
    assert.equal(indicesDeSql("ALTER TABLE x ADD COLUMN y int;").size, 0);
  });

  await prueba("el plan: migracionesDelPlan, archivosNuevosDelPlan y funcionesDelPlan", () => {
    assert.deepEqual(migracionesDelPlan(PLAN_REAL), ["20261125000000_indices_de_actividad"]);
    const plan = "## 5. Archivos\n- trabajador-tablero/lib/nuevo-modulo.mjs (nuevo)\n- src/viejo.ts\nexport async function calcularAlgoNuevo(x)";
    assert.deepEqual(archivosNuevosDelPlan(plan), ["trabajador-tablero/lib/nuevo-modulo.mjs"]);
    assert.deepEqual(funcionesDelPlan(plan), ["calcularAlgoNuevo"]);
  });

  await prueba("(a) migración repetida: otro nombre y los mismos índices -> commit de la migración de main, comprobado con commitEstaEnMain", async () => {
    const repo = { ruta: REPO, remoto: "origin", ramaBase: "main" };
    const encontrado = await buscarEnMainPorElPlan(repo, PLAN_REAL);
    assert.ok(encontrado, "debe encontrarla");
    assert.equal(encontrado.commit, COMMIT_DE_LA_MIGRACION);
    assert.match(encontrado.motivo, /indices_ultima_accion/);
    assert.equal(await commitEstaEnMain(repo, encontrado.commit), true);
  });

  await prueba("(a) el mismo nombre de carpeta también coincide; índices distintos o código extra NO", async () => {
    const repo = { ruta: REPO, remoto: "origin", ramaBase: "main" };
    const mismoNombre = "## 5. Archivos\n- prisma/migrations/20261125000000_indices_ultima_accion/migration.sql (nuevo)";
    assert.equal((await buscarEnMainPorElPlan(repo, mismoNombre))?.commit, COMMIT_DE_LA_MIGRACION);
    const otrosIndices = PLAN_REAL.replace('("lastActionAt")', '("otraColumna")');
    assert.equal(await buscarEnMainPorElPlan(repo, otrosIndices), null, "falta un índice del plan en main");
    const conCodigo = PLAN_REAL.replace("(nuevo)\n", "(nuevo)\n- src/lib/chats/usar-los-indices.ts\n");
    assert.equal(await buscarEnMainPorElPlan(repo, conCodigo), null, "el plan pide además código: no se cierra solo con la migración");
    assert.equal(await buscarEnMainPorElPlan(repo, "## 5. Archivos\n- src/a.ts\nNada de migraciones."), null);
  });

  await prueba("(a) no cierra si la migración solo se cita como referencia, si el plan trae otro SQL o si una migración posterior borró índices", async () => {
    const repo = { ruta: REPO, remoto: "origin", ramaBase: "main" };
    const soloCita = PLAN_REAL.replace("(nuevo)", "(no se toca, solo de referencia)");
    assert.equal(await buscarEnMainPorElPlan(repo, soloCita), null);
    const conAlter = PLAN_REAL.replace("```\n## 5.", 'ALTER TABLE "Message" ADD COLUMN "x" int;\n```\n## 5.');
    assert.notEqual(conAlter, PLAN_REAL);
    assert.equal(await buscarEnMainPorElPlan(repo, conAlter), null);
  });

  await prueba("(b) archivos nuevos que ya existen en main y funciones export que ya están -> commit del archivo", async () => {
    const repo = { ruta: REPO, remoto: "origin", ramaBase: "main" };
    const plan = "## 5. Archivos\n- trabajador-tablero/lib/nuevo-modulo.mjs (nuevo)\n\nexport function calcularAlgoNuevo()";
    const encontrado = await buscarEnMainPorElPlan(repo, plan);
    assert.equal(encontrado?.commit, g(REPO, "log", "-1", "--format=%H", "--", "trabajador-tablero/lib/nuevo-modulo.mjs"));
    assert.equal(await buscarEnMainPorElPlan(repo, plan.replace("calcularAlgoNuevo", "funcionQueNoExiste")), null, "una función falta");
    assert.equal(await buscarEnMainPorElPlan(repo, plan.replace("nuevo-modulo.mjs", "otro-modulo.mjs")), null, "un archivo nuevo falta");
    assert.equal(await buscarEnMainPorElPlan(repo, plan.replace("export function calcularAlgoNuevo()", "")), null, "sin funciones no basta");
  });

  await prueba("yaEstaEnMain y yaEstaEnMainAntesDeConstruir dan { commit, motivo }", async () => {
    const config = configDe(fs.mkdtempSync(path.join(T, "t-")));
    const tarjeta = tarjetaCon("cmyjn7ul5gd000000000001", PLAN_REAL, { titulo: "Algo sin relación con el commit" });
    const antes = await yaEstaEnMainAntesDeConstruir(contexto(config), tarjeta);
    assert.equal(antes?.commit, COMMIT_DE_LA_MIGRACION);
    assert.match(antes.motivo, /antes de construir/);
    const despues = await yaEstaEnMain(contexto(config), tarjeta);
    assert.equal(despues?.commit, COMMIT_DE_LA_MIGRACION);
    assert.equal(await yaEstaEnMainAntesDeConstruir(contexto(config), tarjetaCon("x", "## 5. Archivos\n- src/a.ts")), null);
  });

  await prueba("construir: el plan pide una migración con otro nombre y los mismos índices -> HECHO con ese commit, sin llamar a construir", async () => {
    const carpeta = fs.mkdtempSync(path.join(T, "trabajo-c-"));
    const config = configDe(carpeta);
    const tarjeta = tarjetaCon("cmyjn7ul5gd111111111111", PLAN_REAL);
    const { crm, llamadas, que } = crmFalso();
    const abiertas = vecesQueAbrieronClaude();
    const salida = await procesar({ crm, config, registro: registroFalso() }, tarjeta, "construir");
    assert.equal(salida.ok, true, JSON.stringify(salida));
    assert.equal(salida.estado, "HECHO");
    assert.equal(salida.yaHecha, true);
    assert.deepEqual(que().filter((cual) => cual !== "depender"), ["ya-hecha"], "ni resultado, ni reparar, ni ERROR");
    const [, id, datos] = llamadas.find(([cual]) => cual === "ya-hecha");
    assert.equal(id, tarjeta.id);
    assert.equal(datos.commit, COMMIT_DE_LA_MIGRACION);
    assert.match(datos.motivo, /indices_ultima_accion/);
    assert.equal(vecesQueAbrieronClaude(), abiertas, "no se abrió ninguna sesión de Claude");
    const texto = fs.readFileSync(path.join(carpeta, "incidentes", "aizencrm.md"), "utf8");
    assert.ok(texto.includes(`- Qué falló: ${QUE_FALLO.ya_en_main}`), texto);
    assert.ok(texto.includes(`(commit ${COMMIT_DE_LA_MIGRACION})`), texto);
    assert.ok(texto.includes(reglaPara("", "ya_en_main")));
  });

  await prueba("construir: si el CRM no deja cerrarla como ya hecha, la tarjeta se suelta y no se construye", async () => {
    const config = configDe(fs.mkdtempSync(path.join(T, "trabajo-d-")));
    const tarjeta = tarjetaCon("cmyjn7ul5gd222222222222", PLAN_REAL);
    const { crm, que } = crmFalso();
    crm.yaHecha = async () => {
      throw new Error("el CRM contestó 409");
    };
    const salida = await procesar({ crm, config, registro: registroFalso() }, tarjeta, "construir");
    assert.equal(salida.yaHecha, false);
    assert.ok(!que().includes("ya-hecha") && !que().includes("resultado") && !que().includes("reparar"), que().join());
    assert.ok(que().includes("soltar"));
  });

  await prueba("la bitácora trae la clase ya_en_main y el caso «Índices de Message (URGENTE, parte 1)»", () => {
    assert.ok(QUE_FALLO.ya_en_main);
    assert.match(reglaPara("lo que sea", "ya_en_main"), /main ya trae la migración \(aunque tenga otro nombre\)/);
    const caso = INCIDENTES_CONOCIDOS.find((i) => i.tarjeta.titulo === "Índices de Message (URGENTE, parte 1)");
    assert.equal(caso.repo, "aizencrm");
    assert.equal(caso.commit, "10347bdb");
    assert.equal(caso.clase, "ya_en_main");
  });

  await prueba("regla 4 en vivo: «no cambió nada» sin nada en main ni en otro repo -> plan_nuevo con la lección del intento anterior (nunca el mismo reintento)", async () => {
    const config = configDe(fs.mkdtempSync(path.join(T, "trabajo-e-")));
    const registro = registroFalso();
    const previo = { etapa: "construir", categoria: "no_cambio_nada", causa: "Claude terminó sin cambiar ningún archivo: no había nada que cambiar", accion: "reparar" };
    const tarjeta = tarjetaCon("cmyjn7ul5gd333333333333", "## 5. Archivos\n- src/lo-que-pide.ts", { titulo: "Cosa distinta sin parecido", ultimosIntentos: [previo] });
    const { crm, llamadas, que } = crmFalso();
    // 29-nov-2026: plan_nuevo solo con plan malo (aquí Claude dice que faltaba una decisión del dueño).
    const error = new ErrorDeEtapa("Claude no cambió ningún archivo (NO_CAMBIE: falta una decisión del dueño sobre el filtro).", { categoria: "no_cambio_nada" });
    await manejarFalla({ crm, config, registro, contexto: { config, registro }, bitacora: [] }, tarjeta, "construir", error);
    assert.deepEqual(que(), ["reparar"]);
    const [, , datos] = llamadas[0];
    assert.equal(datos.estrategia, "plan_nuevo");
    assert.match(datos.causa, /Plan mal:/);
    assert.match(datos.causa, /^Plan mal: /);
    assert.match(datos.causa, /\[estrategia: plan_nuevo\]$/);
    assert.equal(leccionDelIntentoAnterior([]), "");
  });

  await prueba("regla 4 en vivo: «no cambió nada» con el plan ya en main -> HECHO, no reparar", async () => {
    const config = configDe(fs.mkdtempSync(path.join(T, "trabajo-f-")));
    const registro = registroFalso();
    const tarjeta = tarjetaCon("cmyjn7ul5gd444444444444", PLAN_REAL);
    const { crm, que } = crmFalso();
    const error = new ErrorDeEtapa("Claude no cambió ningún archivo.", { categoria: "no_cambio_nada" });
    const salida = await manejarFalla({ crm, config, registro, contexto: { config, registro }, bitacora: [] }, tarjeta, "construir", error);
    assert.equal(salida.accion, "ya_en_main");
    assert.deepEqual(que(), ["ya-hecha"]);
  });

  /* ─────────────────────────── el recogedor diario ── */
  const recogerUna = async ({ yaEnMain, repoCorrecto, tarjeta }) => {
    const carpeta = fs.mkdtempSync(path.join(T, "recoger-"));
    const { crm, llamadas } = crmFalso();
    crm.errores = async () => ({ tarjetas: [tarjeta] });
    const recogedor = crearRecogedor({
      crm,
      config: { carpetaTrabajo: carpeta, recogerErrores: { activo: true, maximoPorDia: 6, maximoPorTarjeta: 2 } },
      registro: registroFalso(),
      partir: async () => [],
      yaEnMain,
      repoCorrecto,
    });
    const resultado = await recogedor.revisar();
    return { resultado, llamadas: llamadas.filter(([cual]) => cual === "recoger") };
  };
  const enError = { id: "cmyjn7ul5gd555555555555", titulo: "Algo", repo: "aizencrm", plan: "## 5. Archivos\n- src/a.ts", recogidas: 0, motivo: "Claude no cambió ningún archivo.", ultimoError: null, ultimosIntentos: [] };

  await prueba("decidirRecogida: un «no cambió nada» sin plan malo es «reintentar» (mismo plan)", () => {
    const decision = decidirRecogida(enError);
    assert.equal(decision.categoria, "no_cambio_nada");
    assert.equal(decision.accion, "reintentar");
  });

  await prueba("recoger: «no cambió nada» ya en main -> decisión ya_hecha con el commit", async () => {
    const { llamadas } = await recogerUna({ tarjeta: enError, yaEnMain: async () => ({ commit: COMMIT_DE_LA_MIGRACION, motivo: "ya estaba" }), repoCorrecto: async () => null });
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0][2].decision, "ya_hecha");
    assert.equal(llamadas[0][2].commit, COMMIT_DE_LA_MIGRACION);
  });

  await prueba("recoger: «no cambió nada» en el repo equivocado -> plan_nuevo con el repo (no reintentar)", async () => {
    const { llamadas } = await recogerUna({ tarjeta: enError, yaEnMain: async () => null, repoCorrecto: async () => ({ repo: "gestion", motivo: "los archivos están en gestion" }) });
    assert.equal(llamadas[0][2].decision, "plan_nuevo");
    assert.equal(llamadas[0][2].repo, "gestion");
  });

  await prueba("recoger: «no cambió nada» sin nada en main ni en otro repo y sin plan malo -> reintentar el mismo plan", async () => {
    const { llamadas } = await recogerUna({ tarjeta: enError, yaEnMain: async () => null, repoCorrecto: async () => null });
    assert.equal(llamadas[0][2].decision, "reintentar");
    assert.equal(llamadas[0][2].repo, undefined);
  });

  await prueba("recoger: «no cambió nada» con plan malo -> plan_nuevo sin repo y causa «Plan mal: …»", async () => {
    const malo = { ...enError, motivo: "Claude no cambió ningún archivo (NO_CAMBIE: falta una decisión del dueño sobre los índices)." };
    const { llamadas } = await recogerUna({ tarjeta: malo, yaEnMain: async () => null, repoCorrecto: async () => null });
    assert.equal(llamadas[0][2].decision, "plan_nuevo");
    assert.equal(llamadas[0][2].repo, undefined);
    assert.match(llamadas[0][2].causa, /^Plan mal: /);
  });
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}
console.log(`\n${pruebas} pruebas ok`);
