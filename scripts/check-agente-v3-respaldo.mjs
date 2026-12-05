// Pruebas del respaldo del Agente V3: cuando la IA no logra redactar, el motor manda la ficha o un
// texto corto a la clienta. Correr: npm run test:agente-v3-respaldo
//
// Carga el motor REAL (ejecutar, decidir, respaldo) y el redactor REAL (responderConElRedactor)
// transpilando el TypeScript, y reemplaza solo lo que toca la base o la IA (almacén, estado,
// catálogo, clasificador, flujos y la IA que redacta, que aquí falla a propósito).
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);
const SRC = path.resolve("src");

// --- Cargador mínimo de TypeScript con alias "@/" y reemplazos -------------------------------------
const cache = new Map();
function resolver(desde, especificador) {
  let base;
  if (especificador.startsWith("@/")) base = path.join(SRC, especificador.slice(2));
  else if (especificador.startsWith(".")) base = path.resolve(path.dirname(desde), especificador);
  else return null;
  for (const candidato of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(candidato) && fs.statSync(candidato).isFile()) return candidato;
  }
  throw new Error(`No encuentro ${especificador} desde ${desde}`);
}
function cargar(archivo, reemplazos) {
  if (reemplazos.has(archivo)) return reemplazos.get(archivo);
  if (cache.has(archivo)) return cache.get(archivo).exports;
  const salida = ts.transpileModule(fs.readFileSync(archivo, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: archivo,
  });
  const mod = { exports: {} };
  cache.set(archivo, mod);
  const req = (especificador) => {
    const resuelto = resolver(archivo, especificador);
    return resuelto ? cargar(resuelto, reemplazos) : nodeRequire(especificador);
  };
  new Function("exports", "require", "module", "__filename", "__dirname", salida.outputText)(
    mod.exports,
    req,
    mod,
    archivo,
    path.dirname(archivo),
  );
  return mod.exports;
}
const ruta = (relativa) => path.join(SRC, relativa);

// --- Reemplazos de lo que toca la base o la IA ----------------------------------------------------
const flujosSimulados = { lista: [], falla: false };
const mundo = { libro: null, estado: null, guardados: [], sugerencia: null, flujo: { steps: [] } };
const reemplazos = new Map([
  [ruta("lib/agent-product-flow.ts"), { getFlowReply: async () => mundo.flujo() }],
  [ruta("features/agente-v3/servicios/almacen.ts"), { leerLibro: async () => mundo.libro }],
  [
    ruta("features/agente-v3/servicios/catalogo.ts"),
    {
      // El catálogo no responde: el motor sigue su camino hacia el redactor.
      catalogoActivo: async () => {
        throw new Error("catálogo sin respuesta");
      },
      nombreLegible: (n) => n,
      productosInactivos: async () => new Set(),
      reconocerEnElCatalogo: () => null,
      textoDeUnProducto: () => "",
      textoDeVariasOpciones: () => "",
    },
  ],
  [ruta("features/agente-v3/servicios/decisiones.ts"), { anotarDecision: async () => {} }],
  [ruta("features/agente-v3/motor/clasificar.ts"), { clasificarIntenciones: async () => [] }],
  [
    ruta("features/agente-v3/motor/estado.ts"),
    {
      leerEstado: async () => structuredClone(mundo.estado),
      guardarEstado: async (_id, estado) => {
        mundo.guardados.push(structuredClone(estado));
      },
    },
  ],
  [
    ruta("features/flows/services/getCreatedFlowItems.ts"),
    {
      getCreatedFlowItems: async () => {
        if (flujosSimulados.falla) throw new Error("consulta caída");
        return flujosSimulados.lista;
      },
    },
  ],
  [ruta("lib/sugerencia-de-respuesta.ts"), { generarSugerenciaDeRespuesta: async () => mundo.sugerencia() }],
]);

const { atenderConAgenteV3 } = cargar(ruta("features/agente-v3/motor/ejecutar.ts"), reemplazos);
const { responderConElRedactor } = cargar(ruta("features/agente-v3/servicios/redactor.ts"), reemplazos);
const { TEXTO_DE_RESPALDO } = cargar(ruta("features/agente-v3/motor/respaldo.ts"), reemplazos);

assert.equal(
  TEXTO_DE_RESPALDO,
  "Te leo 🙌 ¿Qué te gustaría saber del combo: *precio*, *materiales*, *garantía* o *envío*?",
);

// Fallas de la IA, como las devuelve generarSugerenciaDeRespuesta.
const fallaPorTiempo = () => ({ error: "No se pudo generar la sugerencia.", causa: "tiempo de espera" });
const fallaVacia = () => ({ error: "No se pudo generar la sugerencia.", causa: "respuesta vacía" });

const FICHA = "flujo-ficha-camilla";
const COMBO = "prod-combo-camillas";
// Una regla que nunca aplica: así el motor entra por "ninguna regla aplica".
const libro = (...reglas) => ({
  version: 1,
  actualizadoEl: "2026-11-27T00:00:00.000Z",
  comoHablamos: "",
  reglas: [
    { id: "r-nunca", nombre: "Nunca", cuando: { tipo: "frase", frases: ["zzzqqq"] }, entonces: [{ tipo: "mensaje", texto: "x" }], activa: true },
    ...reglas,
  ],
});
// Una regla que sí aplica (por frase) y cuya acción es "responder con IA".
const reglaConIa = {
  id: "r-ia",
  nombre: "Responde la IA",
  cuando: { tipo: "frase", frases: ["ayuda con ia"] },
  entonces: [{ tipo: "responder_con_ia", guia: "Contesta con calidez." }],
  activa: true,
};
const estadoDe = (extra = {}) => ({
  productoActivo: COMBO,
  pasoActual: "PRODUCTO",
  flujosEnviados: [],
  esPrimerMensaje: false,
  ...extra,
});

/**
 * Una vuelta completa. `yaSalio` son los textos que ya se habían mandado; `buscarFlujo` devuelve el id
 * de la ficha. `responderSinRegla` es el real: el redactor, con la IA simulada.
 */
async function atender({
  mensaje,
  foto = null,
  estado,
  libroDe = libro(),
  sugerencia,
  yaSalio = [],
  buscarFlujo = async () => FICHA,
  pasos = [{ kind: "image", url: "/ficha-1.jpg" }, { kind: "text", content: "Ficha de la camilla" }],
  conRespondeString = null,
  porRegla = false,
}) {
  mundo.libro = porRegla ? libro(porRegla === true ? reglaConIa : porRegla) : libroDe;
  mundo.estado = estado;
  mundo.guardados = [];
  mundo.sugerencia = sugerencia;
  mundo.flujo = async () => ({ steps: pasos });
  const registro = { enviados: [], avisos: [], pausas: 0, buscados: [], orden: [] };
  const yaLoDijimos = async (texto) => yaSalio.includes(texto) || registro.enviados.includes(texto);
  const enviarTexto = async (texto) => {
    registro.enviados.push(texto);
    registro.orden.push("enviar");
    return true;
  };
  const herramientas = {
    enviarPaso: async (paso) => {
      registro.enviados.push(paso.kind === "text" ? paso.content : `[${paso.kind}]`);
      registro.orden.push("enviar");
      return true;
    },
    avisarAsesor: async (motivo) => {
      registro.avisos.push(motivo);
      registro.orden.push("avisar");
    },
    cambiarEtapa: async () => {},
    pausarIa: async () => {
      registro.pausas += 1;
      registro.orden.push("pausar");
    },
    // Como en producción: la acción de la regla llama al redactor real y devuelve su objeto.
    responderConIa: async (guia) =>
      responderConElRedactor({
        workspaceId: "ws",
        conversationId: "cv",
        guia,
        foto: null,
        enviarTexto,
        avisarAsesor: async (motivo) => {
          registro.avisos.push(motivo);
          registro.orden.push("avisar");
        },
        yaLoDijimos,
        pausarIa: async () => {
          registro.pausas += 1;
          registro.orden.push("pausar");
        },
        // Como en producción: el motor avisa y pausa después del respaldo.
        avisoDelMotor: true,
      }),
    yaLoDijimos,
    buscarFlujo: async (titulo) => {
      registro.buscados.push(titulo);
      return buscarFlujo(titulo);
    },
    responderSinRegla: async ({ foto: f }) =>
      conRespondeString ??
      responderConElRedactor({
        workspaceId: "ws",
        conversationId: "cv",
        foto: f,
        enviarTexto,
        avisarAsesor: async (motivo) => {
          registro.avisos.push(motivo);
          registro.orden.push("avisar");
        },
        yaLoDijimos,
        pausarIa: async () => {
          registro.pausas += 1;
          registro.orden.push("pausar");
        },
        // Como en producción: el motor avisa y pausa después del respaldo.
        avisoDelMotor: true,
      }),
  };
  const resultado = await atenderConAgenteV3({
    workspaceId: "ws",
    conversationId: "cv",
    mensaje,
    foto,
    incluirApiOficial: true,
    herramientas,
  });
  return { resultado, ...registro, guardados: mundo.guardados };
}


const FICHA_TXT = /se le mandó la Ficha Camilla Divan de respaldo/;
const TEXTO_TXT = /se le mandó un mensaje de respaldo/;
/** Un solo aviso, que empieza con "El agente no pudo", dice la causa y qué salió de respaldo (o nada). */
function unAviso(r, causa, salio) {
  assert.equal(r.avisos.length, 1, `un solo aviso: ${JSON.stringify(r.avisos)}`);
  assert.ok(r.avisos[0].startsWith("El agente no pudo redactar una respuesta"), r.avisos[0]);
  assert.ok(r.avisos[0].includes(`(${causa})`), r.avisos[0]);
  if (salio === "ficha") assert.match(r.avisos[0], FICHA_TXT);
  else if (salio === "texto") assert.match(r.avisos[0], TEXTO_TXT);
  else assert.doesNotMatch(r.avisos[0], /respaldo/);
  assert.match(r.avisos[0], /que conteste una persona$/);
  // El aviso va después de todo lo que se mandó.
  assert.equal(r.orden.lastIndexOf("enviar") < r.orden.indexOf("avisar") || !r.orden.includes("enviar"), true, r.orden.join(","));
}

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

// --- (a) PRESENTACION + camillas + la IA se pasa del tiempo: sale la ficha --------------------------
await prueba("(a) PRESENTACION, la IA se pasa del tiempo: salen los pasos de la ficha, queda en PRODUCTO y se avisa", async () => {
  const r = await atender({
    mensaje: "Soy lashita camilla etc",
    estado: estadoDe({ productoActivo: null, pasoActual: "PRESENTACION" }),
    sugerencia: fallaPorTiempo,
  });
  assert.deepEqual(r.buscados, ["Ficha Camilla Divan"]);
  assert.deepEqual(r.enviados, ["[image]", "Ficha de la camilla"]);
  const ultimo = r.guardados.at(-1);
  assert.equal(ultimo.pasoActual, "PRODUCTO");
  assert.deepEqual(ultimo.flujosEnviados, [FICHA]);
  assert.equal(r.guardados.length, 2, "se guarda el estado de hoy y otra vez el del respaldo");
  unAviso(r, "tiempo de espera", "ficha");
  assert.equal(r.pausas, 0, "con tiempo de espera no se pausa");
  assert.equal(r.resultado.atendido, true);
  assert.equal(r.resultado.regla, "Redactor");
  assert.match(r.resultado.porque, /Ficha Camilla Divan/);
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "ficha", causa: "tiempo de espera" });
  assert.equal(r.resultado.traza.despues.pasoActual, "PRODUCTO");
  assert.equal(r.resultado.traza.mensajesEnviados, 2);
});

// --- (b) respuesta vacía en PRODUCTO: sale el texto -------------------------------------------------
await prueba("(b) 'Las 3' en PRODUCTO con respuesta vacía: sale exactamente el texto de respaldo", async () => {
  const r = await atender({ mensaje: "Las 3", estado: estadoDe(), sugerencia: fallaVacia });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  assert.deepEqual(r.buscados, [], "fuera de PRESENTACION no se busca la ficha");
  unAviso(r, "respuesta vacía", "texto");
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "texto", causa: "respuesta vacía" });
  assert.equal(r.resultado.acciones, 1);
});

// --- (c) todo ya había salido: no se manda nada, solo el aviso --------------------------------------
await prueba("(c) el texto ya había salido: no se repite y solo queda el aviso", async () => {
  const r = await atender({ mensaje: "Las 3", estado: estadoDe(), sugerencia: fallaVacia, yaSalio: [TEXTO_DE_RESPALDO] });
  assert.deepEqual(r.enviados, []);
  unAviso(r, "respuesta vacía", "nada");
  assert.equal(r.resultado.atendido, true);
  assert.equal(r.resultado.acciones, 0);
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "nada", causa: "respuesta vacía" });
});

await prueba("(c) la ficha ya había salido y el texto también: no sale nada", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ pasoActual: "PRESENTACION", flujosEnviados: [FICHA] }),
    sugerencia: fallaVacia,
    yaSalio: [TEXTO_DE_RESPALDO],
  });
  assert.deepEqual(r.enviados, []);
  unAviso(r, "respuesta vacía", "nada");
});

// --- (d) PRESENTACION con la ficha ya enviada: texto, sin repetir la ficha --------------------------
await prueba("(d) PRESENTACION con la ficha ya enviada: sale el texto y la ficha no se repite", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ pasoActual: "PRESENTACION", flujosEnviados: [FICHA] }),
    sugerencia: fallaPorTiempo,
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  assert.equal(r.guardados.length, 1, "el estado no cambió: no se guarda otra vez");
  assert.equal(r.guardados[0].pasoActual, "PRESENTACION");
  unAviso(r, "tiempo de espera", "texto");
});

// --- (e) con un texto (como hoy en producción) todo sigue igual -------------------------------------
await prueba("(e) responderSinRegla devuelve un texto: nada de respaldo, igual que hoy", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ pasoActual: "PRESENTACION" }),
    sugerencia: fallaPorTiempo,
    conRespondeString: "El redactor no pudo responder: se avisó a una asesora.",
  });
  assert.deepEqual(r.enviados, []);
  assert.deepEqual(r.buscados, []);
  assert.equal(r.guardados.length, 1);
  assert.equal(r.resultado.porque, "El redactor no pudo responder: se avisó a una asesora.");
  assert.equal(r.resultado.acciones, 1);
  assert.equal(r.resultado.traza.respaldo, undefined);
});

await prueba("(e) el redactor responde bien (respondio: true): no hay respaldo", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ pasoActual: "PRESENTACION" }),
    sugerencia: () => ({ texto: "Claro, ¿en qué ciudad estás?", productoId: null, flujo: null, faltaDato: false, problemas: [] }),
  });
  assert.deepEqual(r.enviados, ["Claro, ¿en qué ciudad estás?"]);
  assert.equal(r.avisos.length, 0);
  assert.equal(r.guardados.length, 1);
  assert.equal(r.resultado.traza.respaldo, undefined);
});

// --- el filtro frena el texto o la IA iba a repetir: también cuentan como falla ---------------------
await prueba("(e) filtro con un precio inventado en CIERRE: sale el texto de respaldo, se avisa y se pausa la IA", async () => {
  const r = await atender({
    mensaje: "cuánto vale",
    estado: estadoDe({ pasoActual: "CIERRE" }),
    sugerencia: () => ({ texto: "Vale $10.000", productoId: null, flujo: null, faltaDato: false, problemas: ["inventa un precio"] }),
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  assert.equal(r.avisos.length, 1);
  unAviso(r, "el texto rompía una regla: inventa un precio", "texto");
  assert.equal(r.pausas, 1, "la IA queda pausada, una vez");
  assert.deepEqual(r.orden, ["enviar", "avisar", "pausar"], "la pausa va después del envío del respaldo y del aviso");
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "texto", causa: "el texto rompía una regla: inventa un precio" });
});

await prueba("(e) la IA iba a repetir, en PRODUCTO: sale el texto de respaldo si no había salido", async () => {
  const r = await atender({
    mensaje: "Las 3",
    estado: estadoDe(),
    sugerencia: () => ({ texto: "Ya te lo dije", productoId: null, flujo: null, faltaDato: false, problemas: [] }),
    yaSalio: ["Ya te lo dije"],
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  unAviso(r, "iba a repetir un mensaje ya enviado", "texto");
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "texto", causa: "iba a repetir un mensaje ya enviado" });
});

// --- extras: la ficha falla o no aplica -------------------------------------------------------------
await prueba("(f) si buscarFlujo lanza un error o no encuentra la ficha, sale el texto", async () => {
  for (const buscarFlujo of [async () => { throw new Error("base caída"); }, async () => null]) {
    const r = await atender({
      mensaje: "hola",
      estado: estadoDe({ pasoActual: "PRESENTACION", productoActivo: null }),
      sugerencia: fallaVacia,
      buscarFlujo,
    });
    assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
    assert.equal(r.guardados.length, 1);
  }
});

await prueba("(f) si la ficha no tiene pasos, sale el texto y el estado no cambia", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ pasoActual: "PRESENTACION" }),
    sugerencia: fallaVacia,
    pasos: [],
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  assert.equal(r.guardados.at(-1).pasoActual, "PRESENTACION");
});

await prueba("(f) producto que no es de camillas: en PRESENTACION sale el texto, no la ficha", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ productoActivo: "prod-sillas", pasoActual: "PRESENTACION" }),
    sugerencia: fallaVacia,
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
});

await prueba("(f) el producto se llama 'Camilla' en la acción activar_producto del libro: sale la ficha", async () => {
  const r = await atender({
    mensaje: "hola",
    estado: estadoDe({ productoActivo: "prod-123", pasoActual: "PRESENTACION" }),
    libroDe: libro({
      id: "r-activa",
      nombre: "Activa",
      cuando: { tipo: "frase", frases: ["zzzqqq2"] },
      entonces: [{ tipo: "activar_producto", productoId: "prod-123", nombre: "Camilla Divan Eléctrica" }],
      activa: true,
    }),
    sugerencia: fallaVacia,
  });
  assert.deepEqual(r.enviados, ["[image]", "Ficha de la camilla"]);
});

await prueba("(g) foto sin texto + falla de la IA: respaldo con el estado ya avanzado", async () => {
  const r = await atender({
    mensaje: "",
    foto: "una camilla rosada",
    estado: estadoDe({ productoActivo: null, pasoActual: "PRESENTACION" }),
    sugerencia: fallaPorTiempo,
  });
  assert.equal(r.resultado.regla, "Redactor (foto)");
  assert.deepEqual(r.enviados, ["[image]", "Ficha de la camilla"]);
  assert.equal(r.guardados.length, 2);
  assert.equal(r.guardados.at(-1).pasoActual, "PRODUCTO");
  unAviso(r, "tiempo de espera", "ficha");
});

// --- Por una regla con la acción "responder con IA" ----------------------------------------------
await prueba("(a') regla responder_con_ia, PRESENTACION sin producto, se pasa del tiempo: sale la ficha y queda en PRODUCTO", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: true,
    estado: estadoDe({ productoActivo: null, pasoActual: "PRESENTACION" }),
    sugerencia: fallaPorTiempo,
  });
  assert.equal(r.resultado.regla, "Responde la IA");
  assert.deepEqual(r.buscados, ["Ficha Camilla Divan"]);
  assert.deepEqual(r.enviados, ["[image]", "Ficha de la camilla"]);
  assert.equal(r.guardados.length, 1, "el estado se guarda una sola vez");
  assert.equal(r.guardados[0].pasoActual, "PRODUCTO");
  assert.deepEqual(r.guardados[0].flujosEnviados, [FICHA]);
  unAviso(r, "tiempo de espera", "ficha");
  assert.match(r.resultado.porque, /Ficha Camilla Divan/);
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "ficha", causa: "tiempo de espera" });
  assert.equal(r.resultado.traza.despues.pasoActual, "PRODUCTO");
});

await prueba("(b') regla responder_con_ia, PRODUCTO, respuesta vacía: sale exactamente el texto de respaldo", async () => {
  const r = await atender({ mensaje: "ayuda con ia", porRegla: true, estado: estadoDe(), sugerencia: fallaVacia });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  assert.deepEqual(r.buscados, []);
  unAviso(r, "respuesta vacía", "texto");
  assert.equal(r.guardados.length, 1);
  assert.equal(r.guardados[0].pasoActual, "PRODUCTO");
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "texto", causa: "respuesta vacía" });
});

await prueba("(c') regla responder_con_ia: el texto ya había salido, no se manda nada y queda el aviso", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: true,
    estado: estadoDe(),
    sugerencia: fallaVacia,
    yaSalio: [TEXTO_DE_RESPALDO],
  });
  assert.deepEqual(r.enviados, []);
  unAviso(r, "respuesta vacía", "nada");
  assert.deepEqual(r.resultado.traza.respaldo, { tipo: "nada", causa: "respuesta vacía" });
});

await prueba("(c'') regla con IA y filtro en CIERRE: respaldo, un aviso con la causa y la pausa DESPUÉS del envío", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: true,
    estado: estadoDe({ pasoActual: "CIERRE" }),
    sugerencia: () => ({ texto: "Cuesta $1", productoId: null, flujo: null, faltaDato: false, problemas: ["inventa un precio"] }),
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  unAviso(r, "el texto rompía una regla: inventa un precio", "texto");
  assert.deepEqual(r.orden, ["enviar", "avisar", "pausar"]);
});

await prueba("(c'') regla con DOS acciones de IA que fallan: un solo aviso y un solo respaldo", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: { ...reglaConIa, entonces: [...reglaConIa.entonces, ...reglaConIa.entonces] },
    estado: estadoDe(),
    sugerencia: fallaVacia,
  });
  assert.deepEqual(r.enviados, [TEXTO_DE_RESPALDO]);
  unAviso(r, "respuesta vacía", "texto");
});

await prueba("(g') regla [ir_al_paso + responder_con_ia] que falla: sale la ficha pero se respeta el paso de la regla", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: { ...reglaConIa, entonces: [{ tipo: "ir_al_paso", paso: "OBJECIONES" }, ...reglaConIa.entonces] },
    estado: estadoDe({ productoActivo: null, pasoActual: "PRESENTACION" }),
    sugerencia: fallaPorTiempo,
  });
  assert.deepEqual(r.enviados, ["[image]", "Ficha de la camilla"]);
  assert.equal(r.guardados.length, 1);
  assert.equal(r.guardados[0].pasoActual, "OBJECIONES");
  assert.deepEqual(r.guardados[0].flujosEnviados, [FICHA]);
  unAviso(r, "tiempo de espera", "ficha");
});

await prueba("(f') regla responder_con_ia, la IA responde bien: sin respaldo", async () => {
  const r = await atender({
    mensaje: "ayuda con ia",
    porRegla: true,
    estado: estadoDe({ pasoActual: "PRESENTACION" }),
    sugerencia: () => ({ texto: "Claro, ¿en qué ciudad estás?", productoId: null, flujo: null, faltaDato: false, problemas: [] }),
  });
  assert.deepEqual(r.enviados, ["Claro, ¿en qué ciudad estás?"]);
  assert.equal(r.avisos.length, 0);
  assert.equal(r.resultado.traza.respaldo, undefined);
  assert.deepEqual(r.buscados, []);
});

// --- flujos-de-la-linea: buscarFlujoDeLaLinea y resultadoParaElMotor ------------------------------
const { buscarFlujoDeLaLinea, resultadoParaElMotor } = cargar(
  ruta("features/agente-v3/servicios/flujos-de-la-linea.ts"),
  reemplazos,
);
const flujoDe = (id, title) => ({ id, title });

await prueba("(h) buscarFlujoDeLaLinea: encuentra el flujo de título exacto de su línea", async () => {
  flujosSimulados.falla = false;
  flujosSimulados.lista = [flujoDe("evolution:linea-1:a", "Otro"), flujoDe("evolution:linea-1:b", "Ficha Camilla Divan")];
  assert.equal(await buscarFlujoDeLaLinea({ workspaceId: "w", channelId: "linea-1", titulo: "Ficha Camilla Divan" }), "evolution:linea-1:b");
});

await prueba("(i) buscarFlujoDeLaLinea: no toma uno de otra línea, de official-api ni de título parecido", async () => {
  flujosSimulados.falla = false;
  flujosSimulados.lista = [
    flujoDe("evolution:linea-2:b", "Ficha Camilla Divan"),
    flujoDe("official-api:linea-1:b", "Ficha Camilla Divan"),
    flujoDe("evolution:linea-1:c", "Ficha Camilla Divan 2"),
    flujoDe("evolution:linea-1:d", "ficha camilla divan"),
  ];
  assert.equal(await buscarFlujoDeLaLinea({ workspaceId: "w", channelId: "linea-1", titulo: "Ficha Camilla Divan" }), null);
});

await prueba("(j) buscarFlujoDeLaLinea: null si no existe o si la consulta lanza un error", async () => {
  flujosSimulados.falla = false;
  flujosSimulados.lista = [];
  assert.equal(await buscarFlujoDeLaLinea({ workspaceId: "w", channelId: "linea-1", titulo: "Ficha Camilla Divan" }), null);
  flujosSimulados.falla = true;
  const avisos = [];
  const original = console.warn;
  console.warn = (...args) => avisos.push(args);
  try {
    assert.equal(await buscarFlujoDeLaLinea({ workspaceId: "w", channelId: "linea-1", titulo: "Ficha Camilla Divan" }), null);
  } finally {
    console.warn = original;
    flujosSimulados.falla = false;
  }
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0][0], "[agente-v3] buscarFlujo");
});

await prueba("(k) resultadoParaElMotor: con causa devuelve el objeto completo; sin causa, lo de siempre", () => {
  const conCausa = { porque: "la IA no respondió", respondio: false, causa: "tiempo de espera" };
  assert.equal(resultadoParaElMotor(conCausa, "conIa"), conCausa);
  assert.equal(resultadoParaElMotor(conCausa, "sinRegla"), conCausa);
  const envioFallido = { porque: "falló el envío", respondio: false, causa: null };
  assert.equal(resultadoParaElMotor(envioFallido, "sinRegla"), "falló el envío");
  assert.equal(resultadoParaElMotor(envioFallido, "conIa"), undefined);
  const respondio = { porque: "respondió", respondio: true, causa: null };
  assert.equal(resultadoParaElMotor(respondio, "sinRegla"), "respondió");
  assert.equal(resultadoParaElMotor(respondio, "conIa"), undefined);
});

console.log(`\n${pruebas} pruebas ok`);
