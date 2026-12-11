// Pruebas de los modelos por paso del Coordinador (23-oct-2026):
//   npm run test:trabajador-tablero   (o: node trabajador-tablero/pruebas/probar-modelos.mjs)
// Reglas fijas en código (lib/modelos.mjs), sin IA para decidir, y el texto que ve el dueño en la tarjeta.
import assert from "node:assert/strict";

import { cargar } from "../../scripts/supervisor-cargar.mjs";
import { esLimiteDeUso } from "../lib/diagnostico.mjs";
import { completarConfig } from "../lib/config.mjs";
import { DETALLE_LARGO, dificultadDeLaTarea, modeloDelPaso, modeloParaPlanear, nombreDelModelo } from "../lib/modelos.mjs";

const textos = cargar("src/features/tableros-inteligentes/services/modelos-del-coordinador.ts");
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const base = { urlCrm: "https://app.aizenbot.com", claveTrabajador: "aizen_trab_x", repos: { aizencrm: { ruta: ".", subirSolo: false } } };
// Las pruebas de la regla vieja (palabras, largo, módulos) corren con la regla nueva apagada: planeacion.activa = false.
const baseVieja = { ...base, planeacion: { activa: false } };
const sencilla = { titulo: "Cambiar el color del botón Guardar", detalle: "Ponerlo verde en la ficha.", intentos: 1 };
// Las reglas de antes de la regla del dueño del 27-nov-2026 (CAMBIOS_DE_MODELO_DEL_CODIGO) se prueban con esta fecha.
const ANTES_DEL_27_NOV = Date.parse("2026-11-26T12:00:00Z");

prueba("antes del 27-nov, tarea sencilla: Sonnet; el resto de pasos también Sonnet y leer con Haiku", () => {
  const config = completarConfig(baseVieja);
  assert.deepEqual(dificultadDeLaTarea(sencilla), { dificil: false, motivos: [] });
  assert.equal(modeloDelPaso(config, "planear", sencilla, ANTES_DEL_27_NOV), "sonnet");
  assert.equal(modeloDelPaso(config, "construir", sencilla, ANTES_DEL_27_NOV), "sonnet");
  assert.equal(modeloDelPaso(config, "revisar", sencilla, ANTES_DEL_27_NOV), "sonnet");
  assert.equal(modeloDelPaso(config, "subagentes", sencilla, ANTES_DEL_27_NOV), "sonnet");
  assert.equal(modeloDelPaso(config, "leer"), "haiku");
});

prueba("cada regla de tarea difícil, sola, manda el plan a Opus", () => {
  const config = completarConfig(baseVieja);
  const casos = {
    "reintento después de un fallo": { ...sencilla, intentos: 2 },
    "marca #dificil": { ...sencilla, detalle: "Ponerlo verde. #dificil" },
    "marca [Opus]": { ...sencilla, titulo: "Botón [Opus]" },
    "toca prisma": { ...sencilla, detalle: "Agregar un campo en prisma/schema.prisma" },
    "dice migración": { ...sencilla, titulo: "Nueva migración para tarjetas" },
    "tres módulos": { ...sencilla, detalle: "Tocar src/features/coach/a.ts, src/lib/mcp/b.ts y src/app/api/cron/c/route.ts" },
    "los dos repos": { ...sencilla, detalle: "Cambiar aizencrm y gestion a la vez" },
    "detalle largo": { ...sencilla, detalle: "x".repeat(DETALLE_LARGO + 1) },
    "palabra arquitectura": { ...sencilla, detalle: "Repensar la arquitectura del tablero" },
    "palabra seguridad": { ...sencilla, titulo: "Revisar la seguridad del login" },
  };
  for (const [que, tarjeta] of Object.entries(casos)) {
    const { dificil, motivos } = dificultadDeLaTarea(tarjeta);
    assert.equal(dificil, true, que);
    assert.ok(motivos.length >= 1, que);
    assert.equal(modeloDelPaso(config, "planear", tarjeta), "opus", que);
    assert.equal(modeloDelPaso(config, "construir", tarjeta), "sonnet", `${que}: construir sigue en Sonnet`);
  }
});

prueba("no se pasa de lista: dos módulos y detalle justo en el límite siguen siendo sencillos", () => {
  const dosModulos = { ...sencilla, detalle: "Tocar src/features/coach/a.ts y src/lib/mcp/b.ts" };
  assert.equal(dificultadDeLaTarea(dosModulos).dificil, false);
  assert.equal(dificultadDeLaTarea({ ...sencilla, detalle: "x".repeat(DETALLE_LARGO) }).dificil, false);
  assert.equal(dificultadDeLaTarea({}).dificil, false, "una tarjeta vacía no rompe");
});

prueba("la config manda: cambiar los nombres por paso, y una config vieja (sin planearSencillo/leer) sigue andando", () => {
  const vieja = completarConfig({ ...baseVieja, modelos: { planear: "opus", construir: "sonnet", revisar: "sonnet", subagentes: "sonnet" } });
  assert.equal(vieja.modelos.planearSencillo, "sonnet");
  assert.equal(vieja.modelos.leer, "haiku");
  const propia = completarConfig({ ...baseVieja, modelos: { planear: "claude-opus-4-1", planearSencillo: "haiku", leer: "sonnet", construir: "opus" } });
  assert.equal(modeloDelPaso(propia, "planear", sencilla, ANTES_DEL_27_NOV), "haiku");
  assert.equal(modeloDelPaso(propia, "planear", { ...sencilla, intentos: 3 }, ANTES_DEL_27_NOV), "claude-opus-4-1");
  assert.equal(modeloDelPaso(propia, "leer"), "sonnet", "leer no lo toca la regla del 27-nov");
  assert.equal(modeloDelPaso(propia, "construir", sencilla, ANTES_DEL_27_NOV), "opus");
  assert.throws(() => completarConfig({ ...base, modelos: { leer: "haiku 3" } }), /modelos\.leer/);
  assert.throws(() => completarConfig({ ...base, modelos: { planearSencillo: "" } }), /modelos\.planearSencillo/);
});

prueba("29-oct: el revisor de seguridad va en Opus (revisarSeguridad); los otros 3 revisores en revisar (Sonnet)", () => {
  const config = completarConfig(base);
  assert.equal(modeloDelPaso(config, "revisarSeguridad", sencilla, ANTES_DEL_27_NOV), "opus");
  assert.equal(modeloDelPaso(config, "revisar", sencilla, ANTES_DEL_27_NOV), "sonnet");
  assert.equal(modeloDelPaso(completarConfig({ ...base, modelos: { revisarSeguridad: "sonnet" } }), "revisarSeguridad", null, ANTES_DEL_27_NOV), "sonnet", "se cambia en la config");
});

prueba("29-oct: cambios de modelo con fecha (modelos.desde): antes de la fecha Sonnet, después Opus; sin desde, igual que siempre", () => {
  const desde = [{ fecha: "2026-10-30T12:00:00Z", paso: "construir", modelo: "opus" }];
  const config = completarConfig({ ...base, modelos: { desde } });
  assert.deepEqual(config.modelos.desde, [{ fecha: "2026-10-30T12:00:00.000Z", paso: "construir", modelo: "opus" }], "normalizada");
  const antes = Date.parse("2026-10-30T11:59:59Z");
  const despues = Date.parse("2026-10-30T12:00:00Z");
  assert.equal(modeloDelPaso(config, "construir", sencilla, antes), "sonnet", "antes de las 7:00 a. m. de Bogotá");
  assert.equal(modeloDelPaso(config, "construir", sencilla, despues), "opus", "desde las 7:00 a. m. de Bogotá");
  assert.equal(modeloDelPaso(config, "revisar", sencilla, despues), "sonnet", "solo cambia el paso de la entrada");
  // La entrada más reciente que ya pasó manda (el orden en la lista no importa).
  const dos = completarConfig({ ...base, modelos: { desde: [{ fecha: "2026-11-05T12:00:00Z", paso: "construir", modelo: "sonnet" }, ...desde] } });
  assert.equal(modeloDelPaso(dos, "construir", sencilla, Date.parse("2026-11-01T00:00:00Z")), "opus");
  assert.equal(modeloDelPaso(dos, "construir", sencilla, Date.parse("2026-11-06T00:00:00Z")), "sonnet");
  // Sin desde: igual que siempre (y la config de hoy no cambia nada).
  const sin = completarConfig(base);
  assert.deepEqual(sin.modelos.desde, []);
  assert.equal(modeloDelPaso(sin, "construir", sencilla, despues), "sonnet");
  // Planear difícil también se puede cambiar con fecha (el paso "planear").
  const plan = completarConfig({ ...baseVieja, modelos: { desde: [{ fecha: "2026-10-01T00:00:00Z", paso: "planearSencillo", modelo: "haiku" }] } });
  assert.equal(modeloDelPaso(plan, "planear", sencilla, despues), "haiku");
  // Validación: fecha ISO, paso conocido y modelo no vacío.
  assert.throws(() => completarConfig({ ...base, modelos: { desde: [{ fecha: "30/10/2026", paso: "construir", modelo: "opus" }] } }), /modelos\.desde\[0\]\.fecha/);
  assert.throws(() => completarConfig({ ...base, modelos: { desde: [{ fecha: "2026-10-30T12:00:00Z", paso: "volar", modelo: "opus" }] } }), /modelos\.desde\[0\]\.paso/);
  assert.throws(() => completarConfig({ ...base, modelos: { desde: [{ fecha: "2026-10-30T12:00:00Z", paso: "construir", modelo: " " }] } }), /modelos\.desde\[0\]\.modelo/);
  assert.throws(() => completarConfig({ ...base, modelos: { desde: { paso: "construir" } } }), /modelos\.desde: una lista/);
});

// 27-nov-2026: la regla del dueño (planear con Opus; construir, revisar, revisarSeguridad, subagentes y reparar con Sonnet).
// La config de aizen1 de hoy: planearSencillo en Opus y construir en Opus desde el 30-oct.
const configDeAizen1 = { ...baseVieja, modelos: { planearSencillo: "opus", desde: [{ fecha: "2026-10-30T12:00:00Z", paso: "construir", modelo: "opus" }] } };
const EL_28_NOV = Date.parse("2026-11-28T12:00:00Z");

prueba("27-nov: con la config de aizen1, planear (sencilla y difícil) en Opus; construir, revisar, seguridad, subagentes y reparar en Sonnet", () => {
  const config = completarConfig(configDeAizen1);
  const dificil = { ...sencilla, detalle: "Cambiar la arquitectura del tablero" };
  for (const paso of ["construir", "revisar", "revisarSeguridad", "subagentes", "reparar"]) {
    assert.equal(modeloDelPaso(config, paso, sencilla, EL_28_NOV), "sonnet", paso);
  }
  assert.equal(modeloDelPaso(config, "planear", sencilla, EL_28_NOV), "opus", "planear sencilla");
  assert.equal(modeloDelPaso(config, "planear", dificil, EL_28_NOV), "opus", "planear difícil");
  assert.equal(modeloDelPaso(config, "leer", null, EL_28_NOV), "haiku", "leer no se toca");
  // El día antes seguía construyendo con Opus (la línea del 30-oct de la config).
  assert.equal(modeloDelPaso(config, "construir", sencilla, ANTES_DEL_27_NOV), "opus");
  // reparar es un paso conocido: por defecto Sonnet y se valida como los otros.
  assert.equal(completarConfig(base).modelos.reparar, "sonnet");
  assert.throws(() => completarConfig({ ...base, modelos: { reparar: "son net" } }), /modelos\.reparar/);
});

prueba("27-nov: una línea de modelos.desde con fecha posterior todavía cambia el paso", () => {
  const config = completarConfig({ ...configDeAizen1, modelos: { ...configDeAizen1.modelos, desde: [...configDeAizen1.modelos.desde, { fecha: "2026-12-01T00:00:00Z", paso: "construir", modelo: "opus" }] } });
  assert.equal(modeloDelPaso(config, "construir", sencilla, EL_28_NOV), "sonnet", "antes del 1-dic");
  assert.equal(modeloDelPaso(config, "construir", sencilla, Date.parse("2026-12-02T00:00:00Z")), "opus", "desde el 1-dic");
  assert.equal(modeloDelPaso(config, "revisar", sencilla, Date.parse("2026-12-02T00:00:00Z")), "sonnet", "solo el paso de la línea");
  const reparar = completarConfig({ ...base, modelos: { desde: [{ fecha: "2026-12-01T00:00:00Z", paso: "reparar", modelo: "opus" }] } });
  assert.equal(modeloDelPaso(reparar, "reparar", null, Date.parse("2026-12-02T00:00:00Z")), "opus", "reparar también se cambia con fecha");
});

prueba("nombres para mostrar", () => {
  assert.equal(nombreDelModelo("opus"), "Opus");
  assert.equal(nombreDelModelo("claude-sonnet-4-5"), "Sonnet");
  assert.equal(nombreDelModelo("haiku"), "Haiku");
  assert.equal(nombreDelModelo("otro-modelo"), "otro-modelo");
  assert.equal(textos.nombreDelModelo("claude-opus-4-1"), "Opus");
});

prueba("la tarjeta muestra qué modelo usó cada paso", () => {
  assert.equal(textos.textoDeModelos(null, { plan: "Opus", construir: "sonnet" }), "Planeado con Opus · Construido con Sonnet");
  assert.equal(textos.textoDeModelos(null, { plan: "Opus", construir: "sonnet", revisar: "sonnet", subagentes: "sonnet" }), "Planeado con Opus · Construido con Sonnet · Revisado con Sonnet");
  // Con el plan listo todavía no hay resultado: el modelo sale de la firma del plan.
  assert.equal(textos.textoDeModelos("1. Qué se cambia\n\nPlan escrito con: Claude Code (Sonnet)", null), "Planeado con Sonnet");
  assert.equal(textos.textoDeModelos("Plan escrito con: Codex", null), "", "Codex: no hay modelo que mostrar");
  assert.equal(textos.textoDeModelos(null, null), "");
});

prueba("un modelo no disponible se trata como límite (espera y reintenta); construir nunca sube a Opus", () => {
  for (const aviso of ["API Error: model claude-sonnet is not available", "There's an issue with the selected model (sonnet)", "El modelo pedido no está disponible"]) {
    assert.ok(esLimiteDeUso(aviso), aviso);
  }
  for (const normal of ["Error: build falló en src/model.ts", "Model User not found", "ENOENT: src/models/user.ts does not exist", "Invalid model name en el formulario"]) {
    assert.ok(!esLimiteDeUso(normal), `no es un límite: ${normal}`);
  }
  // Un reintento (intentos 3, por ejemplo tras esperar el límite) sube el PLAN a Opus, pero construir sigue en Sonnet.
  const config = completarConfig(base);
  assert.equal(modeloDelPaso(config, "construir", { intentos: 3, titulo: "x", detalle: "" }), "sonnet");
});

prueba("el CRM guarda el modelo del resultado, limpio", () => {
  const resultado = reglas.resultadoDeEntrada({ resumen: "listo", modelo: { plan: "Opus", construir: "sonnet", revisar: "x<script>", otro: "no", subagentes: "sonnet" } });
  assert.deepEqual(resultado.modelo, { plan: "Opus", construir: "sonnet", subagentes: "sonnet" });
  assert.equal("modelo" in reglas.resultadoDeEntrada({ resumen: "listo" }), false, "sin modelo, el resultado queda como antes");
  assert.equal("modelo" in reglas.resultadoDeEntrada({ resumen: "listo", modelo: "opus" }), false);
});

// 11-dic-2026: la regla nueva de la planeación (modeloParaPlanear). Haiku para chicas y «Ajustar», Opus solo con riesgo ALTO y no chica
// o migración / zona / dinero, Sonnet el resto. Una tarjeta sin riesgo cuenta como ALTO.
const HAIKU = "claude-haiku-5-5";
const chicaSinRiesgo = { titulo: "SEO: título de /esmalteros", detalle: "Cambiar el título de la página.", intentos: 1 };
// Una tarea "dudosa" (2 puntos: texto de más de 3500 letras) y no chica.
const mediana = { titulo: "Filtro de fechas en el tablero", detalle: `${"Detalle de lo que se pide. ".repeat(150)}`, intentos: 1 };

prueba("11-dic: el medidor — la mediana de la prueba NO es chica y la chica sí (0 puntos)", () => {
  const medidas = completarConfig(base);
  assert.equal(modeloParaPlanear(medidas, chicaSinRiesgo).nivel, "haiku");
  assert.notEqual(modeloParaPlanear(medidas, mediana).nivel, "haiku");
});

prueba("11-dic: chica (0 puntos) -> Haiku 5.5, con o sin riesgo ALTO (sin riesgo cuenta como ALTO)", () => {
  const config = completarConfig(base);
  assert.equal(config.modelos.planearChica, HAIKU);
  for (const riesgo of [undefined, null, "ALTO", "BAJO"]) {
    const plan = modeloParaPlanear(config, { ...chicaSinRiesgo, riesgo });
    assert.deepEqual([plan.nivel, plan.modelo], ["haiku", HAIKU], `riesgo ${riesgo}`);
  }
  assert.equal(modeloDelPaso(config, "planear", chicaSinRiesgo), HAIKU, "modeloDelPaso usa la regla nueva");
});

prueba("11-dic: «Ajustar T-n a tu respuesta» -> Haiku aunque el texto traiga palabras difíciles ('rediseñar') y sea largo", () => {
  const config = completarConfig(base);
  const ajustar = { titulo: "Ajustar T-1259 a tu respuesta", detalle: `Rediseñar el inicio. ${"Texto largo. ".repeat(200)}`, riesgo: null, intentos: 1 };
  assert.equal(modeloParaPlanear(config, ajustar).nivel, "haiku");
  assert.equal(modeloParaPlanear(config, { ...ajustar, titulo: "ajustar t-12 a tu respuesta" }).nivel, "haiku");
  assert.notEqual(modeloParaPlanear(config, { ...ajustar, titulo: "Ajustar el botón" }).nivel, "haiku", "solo el título de ajuste a la respuesta");
});

prueba("11-dic: riesgo ALTO (o sin riesgo) y NO chica -> Opus; riesgo BAJO y no chica -> Sonnet", () => {
  const config = completarConfig(base);
  for (const riesgo of [undefined, null, "ALTO"]) {
    const plan = modeloParaPlanear(config, { ...mediana, riesgo });
    assert.deepEqual([plan.nivel, plan.modelo], ["opus", "opus"], `riesgo ${riesgo}`);
    assert.match(plan.motivos.join(), /riesgo/);
  }
  const bajo = modeloParaPlanear(config, { ...mediana, riesgo: "BAJO" });
  assert.deepEqual([bajo.nivel, bajo.modelo], ["sonnet", "sonnet"]);
});

prueba("11-dic: migración, zona protegida o dinero -> Opus aunque la tarea sea chica o BAJO", () => {
  const config = completarConfig({ ...base, repos: { aizencrm: { ruta: ".", subirSolo: false, zonasProtegidas: { CHATS: ["src/features/chats/**"] } } } });
  const casos = {
    migración: { ...chicaSinRiesgo, detalle: "Agregar un campo en prisma/schema.prisma", riesgo: "BAJO" },
    "dice migración": { ...chicaSinRiesgo, titulo: "Nueva migración", riesgo: "BAJO" },
    "zona protegida (ruta)": { ...chicaSinRiesgo, repo: "aizencrm", detalle: "Tocar src/features/chats/a.ts", riesgo: "BAJO" },
    "zona protegida (aprobada)": { ...chicaSinRiesgo, zonasAprobadas: ["CHATS"], riesgo: "BAJO" },
    dinero: { ...chicaSinRiesgo, detalle: "Corregir el cálculo de la comisión de las asesoras", riesgo: "BAJO" },
    "Meta Ads": { ...chicaSinRiesgo, detalle: "Subir el presupuesto de Meta Ads", riesgo: "BAJO" },
    "marca [opus]": { ...chicaSinRiesgo, titulo: "Cambio delicado [opus]", riesgo: "BAJO" },
    "ajustar con migración": { titulo: "Ajustar T-9 a tu respuesta", detalle: "Agrega una migración", intentos: 1 },
  };
  for (const [que, tarjeta] of Object.entries(casos)) {
    const plan = modeloParaPlanear(config, tarjeta);
    assert.deepEqual([plan.nivel, plan.modelo], ["opus", "opus"], que);
    assert.ok(plan.motivos.length >= 1, que);
  }
  // Lo que dice "No tocar plata" no cuenta como tocar plata.
  assert.equal(modeloParaPlanear(config, { ...chicaSinRiesgo, detalle: "Cambiar el título.\nNo tocar pagos ni comisiones.", riesgo: "BAJO" }).nivel, "haiku");
});

prueba("11-dic: un reintento nunca baja a Haiku (intentos 2+ o viene de reparación): Sonnet (con riesgo BAJO)", () => {
  const config = completarConfig(base);
  assert.equal(modeloParaPlanear(config, { ...chicaSinRiesgo, intentos: 2, riesgo: "BAJO" }).nivel, "sonnet");
  assert.equal(modeloParaPlanear(config, { ...chicaSinRiesgo, reparaciones: 1, riesgo: "BAJO" }).nivel, "sonnet");
});

prueba("11-dic: cada pieza se apaga en config.planeacion y activa:false vuelve a la regla vieja; los valores se validan", () => {
  const apagada = completarConfig({ ...base, planeacion: { haikuSiEsChica: false, haikuSiEsAjustar: false, opusSiRiesgoAltoYNoEsChica: false, opusSiMigracionZonaODinero: false } });
  assert.equal(modeloParaPlanear(apagada, chicaSinRiesgo).nivel, "sonnet");
  assert.equal(modeloParaPlanear(apagada, { ...mediana, riesgo: "ALTO" }).nivel, "sonnet");
  assert.equal(modeloParaPlanear(apagada, { ...chicaSinRiesgo, detalle: "prisma/schema.prisma" }).nivel, "sonnet");
  const vieja = completarConfig(baseVieja);
  assert.equal(modeloDelPaso(vieja, "planear", chicaSinRiesgo), "sonnet", "regla vieja: tarea sencilla -> Sonnet");
  assert.throws(() => completarConfig({ ...base, planeacion: { haikuSiEsChica: "si" } }), /planeacion\.haikuSiEsChica/);
  assert.throws(() => completarConfig({ ...base, modelos: { planearChica: "haiku 5" } }), /modelos\.planearChica/);
  // Ya no hay un cambio con fecha del código que fuerce planear a Opus: la config manda.
  const unaConfig = completarConfig({ ...base, modelos: { planearSencillo: "sonnet" } });
  assert.equal(modeloDelPaso(unaConfig, "planear", { ...mediana, riesgo: "BAJO" }, Date.parse("2026-12-12T00:00:00Z")), "sonnet");
});

prueba("11-dic: replay de los 27 planes de hoy (log del 11-dic): de 24 en Opus a 3", () => {
  const config = completarConfig(base);
  const ajustar = { titulo: "Ajustar T-1259 a tu respuesta", detalle: "Rediseñar el inicio de magilus.com (más limpio y vendedor) sin dañar el SEO", riesgo: null, intentos: 1 };
  const niveles = {};
  const contar = (tarjeta, veces) => {
    const nivel = modeloParaPlanear(config, tarjeta).nivel;
    niveles[nivel] = (niveles[nivel] ?? 0) + veces;
  };
  contar(ajustar, 19); // el bucle de «Ajustar T-1259»
  contar({ ...mediana, titulo: "Rediseñar el inicio de magilus.com", riesgo: "ALTO" }, 2); // dudosa, ALTO: Opus
  contar({ titulo: "Agente de Seguimiento: datos, interruptor", detalle: "Una migración de prisma con tablas nuevas", riesgo: "ALTO", esParte: true }, 1); // migración: Opus
  for (const titulo of ["SEO: título de /esmalteros", "SEO: texto de /butacos", "SEO: guía de silla hidráulica"]) contar({ titulo, detalle: "Cambiar el texto de la página.", riesgo: "BAJO", intentos: 1 }, 1);
  assert.equal(niveles.opus, 3, JSON.stringify(niveles));
  assert.equal(niveles.haiku, 22, JSON.stringify(niveles));
});

console.log(`\n${pruebas} pruebas, todas bien`);
