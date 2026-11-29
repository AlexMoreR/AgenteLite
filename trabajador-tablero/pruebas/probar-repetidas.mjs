// Pruebas de las TARJETAS REPETIDAS del Coordinador (27-nov-2026), parte 2 de 3: comparar, decidir, revisar con un CRM falso y la
// decisión del recogedor para "posible repetida". Sin red, sin CRM y sin WhatsApp (el repo de prueba es una carpeta con su "origin"):
//   node trabajador-tablero/pruebas/probar-repetidas.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { fileURLToPath } from "node:url";

import { procesar } from "../lib/bucle.mjs";
import { REPETIDAS_POR_DEFECTO, completarConfig } from "../lib/config.mjs";
import { cargar } from "../../scripts/supervisor-cargar.mjs";
import { compararTarjetas, decidirRepetida, mismoGrupo, normalizarTitulo, revisarRepetidas } from "../lib/repetidas.mjs";
import { decidirRecogida } from "../lib/recoger-errores.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), "repetidas-"));
const g = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=Prueba", "-c", "user.email=prueba@x.co", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  // Un repo con su origin: un commit ya está en main y otro solo está en una rama que nunca subió.
  const remoto = path.join(T, "origen.git");
  const ruta = path.join(T, "repo");
  fs.mkdirSync(ruta);
  execFileSync("git", ["init", "--bare", "-b", "main", remoto], { stdio: "ignore" });
  g(ruta, "init", "-b", "main");
  fs.writeFileSync(path.join(ruta, "a.txt"), "a\n");
  g(ruta, "add", "-A");
  g(ruta, "commit", "-m", "base");
  g(ruta, "remote", "add", "origin", remoto);
  g(ruta, "push", "-q", "-u", "origin", "main");
  const enMain = g(ruta, "rev-parse", "HEAD");
  g(ruta, "checkout", "-q", "-b", "solo-local");
  fs.writeFileSync(path.join(ruta, "b.txt"), "b\n");
  g(ruta, "add", "-A");
  g(ruta, "commit", "-m", "fuera de main");
  const fueraDeMain = g(ruta, "rev-parse", "HEAD");
  g(ruta, "checkout", "-q", "main");
  const repo = { ruta, remoto: "origin", ramaBase: "main" };
  const config = completarConfig({ topeDeIntentosReales: 20, urlCrm: "https://crm.ejemplo.com", claveTrabajador: "aizen_trab_x", carpetaTrabajo: T, nube: { activa: false }, repos: { aizencrm: { ...repo, ruta, subirSolo: false, verificar: [["node", "-e", "0"]], pruebas: [["node", "-e", "0"]] } } });

  await prueba("completarConfig trae el bloque repetidas con sus valores por defecto", () => {
    assert.deepEqual(config.repetidas, REPETIDAS_POR_DEFECTO);
    assert.throws(() => completarConfig({ urlCrm: "https://crm.ejemplo.com", claveTrabajador: "aizen_trab_x", carpetaTrabajo: T, repetidas: { igualPalabras: 5 }, repos: {} }), /repetidas\.igualPalabras/);
  });

  await prueba("normalizarTitulo quita tildes, signos, 'Parte N' y T-123", () => {
    assert.equal(normalizarTitulo("T-123: Coordinador — detectar tarjetas REPETIDAS (parte 2 de 3)"), "coordinador detectar tarjetas repetidas");
    assert.equal(normalizarTitulo("Parte 1: Revisión nocturna"), "revision nocturna");
  });

  await prueba("compararTarjetas separa igual, posible y distinta", () => {
    const base = { titulo: "Coordinador: detectar tarjetas repetidas antes de planear", detalle: "", plan: "" };
    assert.equal(compararTarjetas(base, { titulo: "T-5 Coordinador: Detectar tarjetas repetidas antes de planear (parte 2 de 3)" }).nivel, "igual");
    // Sin los mismos archivos, ni 80 % del título basta para "igual": queda en "posible".
    assert.equal(compararTarjetas(base, { titulo: "Detectar tarjetas repetidas antes de planear en el Coordinador" }).nivel, "posible");
    const mismosArchivos = compararTarjetas(
      { ...base, detalle: "Tocar trabajador-tablero/lib/repetidas.mjs" },
      { titulo: "Detectar tarjetas repetidas antes de planear en el Coordinador", plan: "## 5. Archivos\n- trabajador-tablero/lib/repetidas.mjs" },
    );
    assert.equal(mismosArchivos.nivel, "igual", mismosArchivos.porque);
    const posible = compararTarjetas({ titulo: "Detectar tarjetas repetidas en el tablero" }, { titulo: "Detectar tarjetas repetidas antes de planear" });
    assert.equal(posible.nivel, "posible", posible.porque);
    assert.equal(compararTarjetas(base, { titulo: "Ajustar el color del botón de WhatsApp" }).nivel, "distinta");
    // 75 % con un archivo en común (pero no los mismos archivos): posible; con 25 % y archivo: distinta.
    const conArchivo = compararTarjetas(
      { titulo: "Mejorar lista de clientes nuevos hoy", detalle: "Tocar src/app/cliente/clientes/page.tsx" },
      { titulo: "Mejorar lista de clientes", detalle: "", plan: "## 5. Archivos\n- src/app/cliente/clientes/page.tsx" },
    );
    assert.equal(conArchivo.nivel, "posible", conArchivo.porque);
    const treinta = compararTarjetas(
      { titulo: "Pantalla de pagos pendientes semanales", detalle: "src/app/cliente/pagos/page.tsx" },
      { titulo: "Pantalla de reportes mensuales detallados", detalle: "src/app/cliente/pagos/page.tsx" },
    );
    assert.equal(treinta.nivel, "distinta");
  });

  await prueba("T-1081 contra T-1078 (los dos nombran trabajador.ts) no se marca", () => {
    const t1081 = { titulo: "Reintentar al recoger errores viejos del tablero", detalle: "Cambiar src/features/tableros-inteligentes/services/trabajador.ts" };
    const t1078 = { titulo: "Subir el aviso de límite de uso de Claude", detalle: "Tocar src/features/tableros-inteligentes/services/trabajador.ts" };
    const r = compararTarjetas(t1081, t1078);
    assert.equal(r.nivel, "distinta", r.porque);
  });

  await prueba("sin grupo, 38 % del título más un archivo en común da distinta", () => {
    const a = { titulo: "Pantalla clientes filtros fechas ordenar etiquetas exportar reporte", detalle: "src/app/cliente/clientes/page.tsx" };
    const b = { titulo: "Pantalla clientes filtros cobros pagos devoluciones envios mensajes", detalle: "src/app/cliente/clientes/page.tsx" };
    const r = compararTarjetas(a, b);
    assert.equal(r.nivel, "distinta", r.porque);
    assert.equal(r.porque, "no se parecen");
  });

  await prueba("mismoGrupo: hijas y primas del mismo grupo se ignoran", async () => {
    const h1 = { id: "h1", numero: 61, titulo: "Coordinador: detectar tarjetas repetidas — parte 1 de 2", estado: "APROBADO" };
    const h2 = { id: "h2", numero: 62, titulo: "Coordinador: detectar tarjetas repetidas — parte 2 de 2", estado: "APROBADO" };
    assert.equal(mismoGrupo(h1, h2), true);
    assert.equal(mismoGrupo("Parte 1 de 3: Revisión nocturna", "Parte 3 de 3: Revisión nocturna"), true);
    assert.equal(mismoGrupo(h1, { titulo: "Coordinador: detectar tarjetas repetidas" }), false, "sin marca de grupo no es del grupo");
    assert.equal(mismoGrupo(h1, { titulo: "Otra cosa — parte 1 de 2" }), false);
    const decision = await decidirRepetida({ tarjeta: h1, parecidas: [h2], repo, config });
    assert.equal(decision.accion, "seguir");
  });

  const mia = { id: "mia", numero: 50, titulo: "Detectar tarjetas repetidas antes de planear", detalle: "", plan: null, estado: "PLANEANDO" };
  const otra = (extra) => ({ id: "otra", numero: 40, titulo: "Detectar tarjetas repetidas antes de planear", detalle: "", plan: null, estado: "APROBADO", commit: null, ...extra });

  await prueba("decidirRepetida: ya-hecha solo si el commit está en main", async () => {
    const buena = await decidirRepetida({ tarjeta: mia, parecidas: [otra({ estado: "HECHO", commit: enMain })], repo, config });
    assert.equal(buena.accion, "ya-hecha");
    assert.equal(buena.linea, `Ya lo hizo T-40 (commit ${enMain.slice(0, 7)})`);
    const mala = await decidirRepetida({ tarjeta: mia, parecidas: [otra({ estado: "HECHO", commit: fueraDeMain })], repo, config });
    assert.equal(mala.accion, "seguir", "un commit fuera de main no cuenta");
  });

  await prueba("decidirRepetida: casi igual a una pendiente más vieja pregunta; si la otra es la nueva, seguir", async () => {
    const vieja = await decidirRepetida({ tarjeta: mia, parecidas: [otra()], repo, config });
    assert.equal(vieja.accion, "preguntar");
    assert.equal(vieja.linea, "¿T-50 repite a T-40?");
    const nueva = await decidirRepetida({ tarjeta: mia, parecidas: [otra({ numero: 60 })], repo, config });
    assert.equal(nueva.accion, "seguir");
  });

  await prueba("decidirRepetida: esperar, aviso y parejas ya revisadas", async () => {
    for (const estado of ["EN_CURSO", "SUBIENDO"]) {
      assert.equal((await decidirRepetida({ tarjeta: mia, parecidas: [otra({ estado })], repo, config })).accion, "esperar", estado);
    }
    const conFalla = await decidirRepetida({ tarjeta: mia, parecidas: [otra({ estado: "ERROR" })], repo, config });
    assert.equal(conFalla.accion, "aviso", "la otra en ERROR solo deja aviso");
    assert.match(conFalla.linea, /^Aviso: se parece a T-40 \(.+\); se siguió planeando\.$/);
    const parecida = await decidirRepetida({ tarjeta: { ...mia, titulo: "Detectar tarjetas repetidas en el tablero" }, parecidas: [otra()], repo, config });
    assert.equal(parecida.accion, "aviso");
    const revisada = await decidirRepetida({ tarjeta: { ...mia, resultado: { repetidasRevisadas: [40] } }, parecidas: [otra()], repo, config });
    assert.equal(revisada.accion, "seguir");
  });

  await prueba("decidirRepetida: yaMarcada o el aviso ya en el plan dan seguir", async () => {
    assert.equal((await decidirRepetida({ tarjeta: mia, parecidas: [otra()], repo, config, yaMarcada: true })).accion, "seguir");
    const conAviso = { ...mia, plan: "Aviso: se parece a T-40 (el título es el mismo); se siguió planeando.\n\n## 1. Qué" };
    assert.equal((await decidirRepetida({ tarjeta: conAviso, parecidas: [otra()], repo, config })).accion, "seguir");
  });

  await prueba("decidirRepetida: estado raro o sin número solo avisa; un git roto no tumba a las demás", async () => {
    assert.equal((await decidirRepetida({ tarjeta: mia, parecidas: [otra({ estado: "IDEA" })], repo, config })).accion, "aviso");
    assert.equal((await decidirRepetida({ tarjeta: mia, parecidas: [otra({ numero: undefined })], repo, config })).accion, "aviso");
    const roto = { ruta: path.join(T, "no-existe"), remoto: "origin", ramaBase: "main" };
    const varias = await decidirRepetida({ tarjeta: mia, parecidas: [otra({ id: "h", estado: "HECHO", commit: enMain }), otra({ id: "p", estado: "ERROR" })], repo: roto, config });
    assert.equal(varias.accion, "aviso", "con git roto el HECHO no cuenta, pero la otra sí se evalúa");
  });

  /** Un CRM falso: guarda las llamadas; `parecidas` es lo que contesta (o lanza si es un Error). */
  const crmFalso = (parecidas) => {
    const llamadas = [];
    return {
      llamadas,
      crm: {
        parecidas: async (id) => {
          llamadas.push(["parecidas", id]);
          if (parecidas instanceof Error) throw parecidas;
          return parecidas;
        },
        yaHecha: async (id, datos) => (llamadas.push(["yaHecha", id, datos]), { ok: true }),
        repetida: async (id, datos) => (llamadas.push(["repetida", id, datos]), { ok: true }),
        error: async (id, datos) => (llamadas.push(["error", id, datos]), { ok: true }),
        aviso: async (texto, tipo, id) => (llamadas.push(["aviso", texto, tipo, id]), { ok: true }),
      },
    };
  };
  const avisos = [];
  const registro = { info: () => {}, aviso: (m) => avisos.push(m), error: () => {} };

  await prueba("revisarRepetidas solo cierra con yaHecha; lo demás devuelve aviso o pregunta sin tocar el CRM", async () => {
    const hecha = crmFalso({ tarjetas: [otra({ estado: "HECHO", commit: enMain })], repetidasRevisadas: [] });
    assert.deepEqual(await revisarRepetidas({ crm: hecha.crm, config, registro, repo }, mia), { cerrada: true });
    assert.equal(hecha.llamadas[1][0], "yaHecha");
    assert.equal(hecha.llamadas[1][2].repetidaDe, "otra");
    assert.equal(hecha.llamadas[1][2].commit, enMain);

    const casiIgual = crmFalso({ tarjetas: [otra()], repetidasRevisadas: [] });
    assert.deepEqual(await revisarRepetidas({ crm: casiIgual.crm, config, registro, repo }, mia), { cerrada: false, preguntar: "¿T-50 repite a T-40?" });
    assert.equal(casiIgual.llamadas.length, 1, "preguntar no cambia nada en el CRM");

    const posible = crmFalso({ tarjetas: [otra({ estado: "FALLIDO" })], repetidasRevisadas: [] });
    const r = await revisarRepetidas({ crm: posible.crm, config, registro, repo }, mia);
    assert.equal(r.cerrada, false);
    assert.match(r.aviso, /^Aviso: se parece a T-40 \(/);
    assert.equal(posible.llamadas.length, 1);

    const marcada = crmFalso({ tarjetas: [otra()], repetidasRevisadas: [], yaMarcada: true });
    assert.deepEqual(await revisarRepetidas({ crm: marcada.crm, config, registro, repo }, mia), { cerrada: false });

    const espera = crmFalso({ tarjetas: [otra({ estado: "EN_CURSO" })], repetidasRevisadas: [] });
    assert.deepEqual(await revisarRepetidas({ crm: espera.crm, config, registro, repo }, mia), { cerrada: false, esperar: "otra" });
    assert.equal(espera.llamadas.length, 1, "esperar no cambia nada en el CRM");

    const nada = crmFalso({ tarjetas: [], repetidasRevisadas: [] });
    assert.deepEqual(await revisarRepetidas({ crm: nada.crm, config, registro, repo }, mia), { cerrada: false });
  });

  await prueba("revisarRepetidas: si parecidas lanza un error, cerrada:false y un aviso", async () => {
    const roto = crmFalso(new Error("404 sin la ruta"));
    assert.deepEqual(await revisarRepetidas({ crm: roto.crm, config, registro, repo }, mia), { cerrada: false });
    assert.ok(avisos.some((aviso) => aviso.includes("404 sin la ruta")));
  });

  await prueba("recoger-errores: una posible repetida se salta", () => {
    const porCategoria = decidirRecogida({ titulo: "X", categoria: "posible_repetida", recogidas: 0, motivo: "lo que sea" });
    assert.equal(porCategoria.accion, "saltar");
    assert.equal(porCategoria.motivo, "posible repetida: decide el dueño");
    const porMotivo = decidirRecogida({ titulo: "X", recogidas: 0, motivo: "Posible repetida de T-40: comparten 100 % de las palabras", ultimoError: "se pasó de tiempo" });
    assert.equal(porMotivo.accion, "saltar");
  });

  /* ── parte 3: de punta a punta con procesar(), el Claude falso, un CRM falso y las reglas reales ── */
  const CLAUDE_LOG = path.join(T, "claude-falso.log");
  process.env.CLAUDE_FALSO_LOG = CLAUDE_LOG;
  const configE2E = { ...config, comandoClaude: [process.execPath, fileURLToPath(new URL("./claude-falso.mjs", import.meta.url))] };
  const llamadasAClaude = () => (fs.existsSync(CLAUDE_LOG) ? fs.readFileSync(CLAUDE_LOG, "utf8").trim().split("\n").filter(Boolean) : []);
  const registroE2E = () => ({ info: () => {}, aviso: (m) => avisos.push(m), error: () => {}, carpeta: null, guardarIntento: () => null });
  /** Un CRM falso para planear: anota cada llamada por su nombre; `depender` contesta `respuestaDepender`. */
  const crmDePlanear = (parecidas, respuestaDepender = { ok: true }) => {
    const base = crmFalso(parecidas);
    const llamadas = base.llamadas;
    const anotar = (nombre, respuesta = { ok: true }) => async (...args) => (llamadas.push([nombre, ...args]), respuesta);
    return {
      llamadas,
      crm: { ...base.crm, depender: anotar("depender", respuestaDepender), plan: anotar("plan", { ok: true, estado: "PLAN_LISTO" }), latido: anotar("latido") },
    };
  };
  const planear = async (crm, tarjeta) => {
    fs.rmSync(CLAUDE_LOG, { force: true });
    const carpeta = fs.mkdtempSync(path.join(T, "trabajo-"));
    const salida = await procesar({ crm, config: { ...configE2E, carpetaTrabajo: carpeta }, registro: registroE2E() }, tarjeta, "planear");
    return salida;
  };
  const nombresDe = (llamadas) => llamadas.map(([que]) => que);
  const miTarjeta = { ...mia, repo: "aizencrm", topeReparaciones: 3, reparaciones: 0, intentos: 1, ultimosIntentos: [] };

  await prueba("de punta a punta: la otra HECHO con su commit en main -> una llamada yaHecha y el Claude falso no se llama", async () => {
    const { crm, llamadas } = crmDePlanear({ tarjetas: [otra({ estado: "HECHO", commit: enMain })], repetidasRevisadas: [] });
    const salida = await planear(crm, miTarjeta);
    assert.equal(salida.ok, true);
    assert.equal(salida.repetida, true);
    const hechas = llamadas.filter(([que]) => que === "yaHecha");
    assert.equal(hechas.length, 1, JSON.stringify(nombresDe(llamadas)));
    assert.equal(hechas[0][2].repetidaDe, "otra");
    assert.ok(hechas[0][2].motivo.includes("Ya lo hizo T-40"), hechas[0][2].motivo);
    assert.ok(!nombresDe(llamadas).includes("plan"));
    assert.equal(llamadasAClaude().length, 0, "no se abrió la sesión del plan");
  });

  await prueba("de punta a punta: la otra HECHO pero su commit no está en main -> se planea normal", async () => {
    const { crm, llamadas } = crmDePlanear({ tarjetas: [otra({ estado: "HECHO", commit: fueraDeMain })], repetidasRevisadas: [] });
    await planear(crm, miTarjeta);
    assert.ok(llamadasAClaude().length > 0, "el Claude falso sí se llamó");
    assert.ok(nombresDe(llamadas).includes("plan"), JSON.stringify(nombresDe(llamadas)));
    assert.ok(!nombresDe(llamadas).includes("yaHecha"));
    assert.ok(!nombresDe(llamadas).includes("repetida"));
  });

  const sinCierres = (llamadas) => {
    assert.ok(!nombresDe(llamadas).includes("error"), "ningún camino llama a crm.error");
    assert.ok(!llamadas.some(([que, , datos]) => que === "repetida" && datos?.tipo === "posible"), "ningún camino llama a crm.repetida con tipo posible");
    assert.ok(!nombresDe(llamadas).includes("repetida"), "ya no se cierra ninguna como repetida");
  };

  await prueba("de punta a punta: dos casi iguales pendientes -> el plan pide el sí con UN aviso necesita; la vieja se planea normal", async () => {
    const nueva = crmDePlanear({ tarjetas: [otra()], repetidasRevisadas: [] });
    const salida = await planear(nueva.crm, miTarjeta);
    assert.ok(!salida.repetida, "no se cierra");
    const planes = nueva.llamadas.filter(([que]) => que === "plan");
    assert.equal(planes.length, 1);
    assert.ok(planes[0][2].startsWith("APROBAR PLAN: ESPERA TU SÍ — el agente necesita decisión: ¿T-50 repite a T-40?"), planes[0][2].slice(0, 120));
    const avisosNecesita = nueva.llamadas.filter(([que, , tipo]) => que === "aviso" && tipo === "necesita");
    assert.equal(avisosNecesita.length, 1, JSON.stringify(nombresDe(nueva.llamadas)));
    assert.equal(avisosNecesita[0][3], "mia");
    assert.ok(llamadasAClaude().length > 0, "se planeó con el Claude falso");
    sinCierres(nueva.llamadas);

    // Al planear la vieja (T-40), la nueva (T-50) es la más reciente: sigue y se planea, sin pregunta ni aviso.
    const vieja = crmDePlanear({ tarjetas: [{ ...mia, id: "mia" }].map((t) => ({ ...t, estado: "APROBADO", commit: null })), repetidasRevisadas: [] });
    await planear(vieja.crm, { ...miTarjeta, id: "otra", numero: 40, estado: "PLANEANDO" });
    assert.ok(!vieja.llamadas.some(([que, , tipo]) => que === "aviso" && tipo === "necesita"));
    assert.ok(!vieja.llamadas.find(([que]) => que === "plan")[2].startsWith("APROBAR PLAN"));
    sinCierres(vieja.llamadas);
  });

  await prueba("de punta a punta: una posible -> el plan empieza con «Aviso: se parece a T-» y no sale ningún aviso", async () => {
    for (const parecida of [otra({ estado: "FALLIDO" }), otra({ estado: "ERROR" }), otra({ titulo: "Detectar tarjetas repetidas en el tablero" })]) {
      const { crm, llamadas } = crmDePlanear({ tarjetas: [parecida], repetidasRevisadas: [] });
      const salida = await planear(crm, parecida.titulo === mia.titulo ? miTarjeta : { ...miTarjeta, titulo: "Detectar tarjetas repetidas antes de planear" });
      assert.ok(!salida.repetida);
      const plan = llamadas.find(([que]) => que === "plan")[2];
      assert.ok(plan.startsWith("Aviso: se parece a T-40 ("), plan.slice(0, 120));
      assert.ok(!llamadas.some(([que]) => que === "aviso"), "sin WhatsApp");
      assert.ok(llamadasAClaude().length > 0);
      sinCierres(llamadas);
    }
  });

  await prueba("de punta a punta: con yaMarcada o el aviso ya en el plan, se planea sin avisar ni preguntar", async () => {
    const marcada = crmDePlanear({ tarjetas: [otra()], repetidasRevisadas: [], yaMarcada: true });
    await planear(marcada.crm, miTarjeta);
    const plan = marcada.llamadas.find(([que]) => que === "plan")[2];
    assert.ok(!plan.startsWith("APROBAR PLAN: ESPERA") && !plan.startsWith("Aviso: se parece"));
    assert.ok(!marcada.llamadas.some(([que]) => que === "aviso"));
    sinCierres(marcada.llamadas);
    const conAviso = crmDePlanear({ tarjetas: [otra()], repetidasRevisadas: [] });
    await planear(conAviso.crm, { ...miTarjeta, plan: "Aviso: se parece a T-40 (x); se siguió planeando.\n\nplan" });
    assert.ok(!conAviso.llamadas.some(([que]) => que === "aviso"));
    sinCierres(conAviso.llamadas);
  });

  await prueba("de punta a punta: si parecidas lanza un error, la tarjeta se planea igual", async () => {
    const { crm, llamadas } = crmDePlanear(new Error("500 caído"));
    await planear(crm, miTarjeta);
    assert.ok(llamadasAClaude().length > 0);
    assert.ok(nombresDe(llamadas).includes("plan"));
  });

  await prueba("de punta a punta: la otra EN_CURSO -> flecha de dependencia, esperando y sin sesión", async () => {
    const espera = { ok: true, soltada: true, esperando: "Esperando a «Detectar tarjetas repetidas antes de planear»", estado: "APROBADO" };
    const { crm, llamadas } = crmDePlanear({ tarjetas: [otra({ estado: "EN_CURSO" })], repetidasRevisadas: [] }, espera);
    const salida = await planear(crm, miTarjeta);
    const flechas = llamadas.filter(([que]) => que === "depender");
    assert.equal(flechas.length, 1);
    assert.deepEqual(flechas[0][2].referencias, ["otra"]);
    assert.ok(salida.esperando);
    assert.equal(salida.estado, "APROBADO");
    assert.equal(llamadasAClaude().length, 0);
  });

  await prueba("con las reglas reales: repetida desde PLANEANDO se acepta y su destino es FALLIDO o ERROR", () => {
    const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");
    assert.equal(reglas.puedeElTrabajador("repetida", "PLANEANDO"), null);
    assert.equal(reglas.puedeElTrabajador("parecidas", "PLANEANDO"), null);
    assert.notEqual(reglas.puedeElTrabajador("repetida", "EN_CURSO"), null);
    assert.equal(reglas.destinoDeRepetida("repetida"), "FALLIDO");
    assert.equal(reglas.destinoDeRepetida("posible"), "ERROR");
  });

  console.log(`\n${pruebas} pruebas ok`);
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}
