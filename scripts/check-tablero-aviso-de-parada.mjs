// Aviso de parada, parte 1: reglas puras (cuándo, qué pregunta y el texto de 3 líneas). No manda nada.
// Correr: npm run test:tablero-aviso-de-parada
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const mod = cargar("src/features/tableros-inteligentes/services/aviso-de-parada.ts", { "@/lib/prisma": { prisma: {} } });
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", { "@/lib/prisma": { prisma: {} } });
const { estaParada, preguntaDeLaParada, textoDelAvisoDeParada, marcaDeLaParada } = mod;
void reglas;

function prueba(nombre, fn) {
  fn();
  console.log(`ok - ${nombre}`);
}

const FIJA = "¿La reintento, la parto o la cierro?";
const LINK = "https://app.aizenbot.com/cliente/tablero-ia?tarjeta=abc";
const error = { id: "abc", numero: 123, titulo: "Mejorar la página", estado: "ERROR", resultado: {} };

prueba("ERROR agotado con número 123: texto fijo de 3 líneas, sin «Ver:» y con link", () => {
  const texto = textoDelAvisoDeParada(error);
  assert.equal(texto, `👩‍💻 *COORDINADOR*\n*T-123:* ${FIJA}\n${LINK}`);
  const lineas = texto.split("\n");
  assert.equal(lineas.length, 3);
  assert.ok(!texto.includes("Ver:"));
  assert.ok(lineas[2].startsWith("https://"));
  assert.equal(estaParada(error), true);
});

prueba("PLAN_LISTO con «el agente necesita…» está parada y lleva la pregunta en la línea 2", () => {
  const t = { id: "abc", numero: 5, estado: "PLAN_LISTO", plan: "APROBAR PLAN: ESPERA TU SÍ — el agente necesita decisión qué índices crear\n\nRIESGO: BAJO" };
  assert.equal(estaParada(t), true);
  assert.ok(textoDelAvisoDeParada(t).split("\n")[1].includes("decisión qué índices crear"));
});

prueba("resultado.error.pregunta gana sobre resultado.pregunta, error.motivo y la pregunta fija", () => {
  const resultado = { pregunta: "Segunda", error: { pregunta: "Primera", motivo: "Tercera" } };
  assert.equal(preguntaDeLaParada({ ...error, resultado }), "Primera");
  assert.equal(preguntaDeLaParada({ ...error, resultado: { pregunta: "Segunda", error: { motivo: "Tercera" } } }), "Segunda");
  assert.equal(preguntaDeLaParada({ ...error, resultado: { error: { pregunta: "   ", motivo: "Tercera" } } }), "Tercera");
  assert.equal(preguntaDeLaParada(error), FIJA);
});

prueba("pregunta larga con saltos de línea: una sola línea de 200 letras o menos", () => {
  const larga = `${"a".repeat(100)}\n\n${"b ".repeat(200)}`;
  const t = { ...error, resultado: { error: { pregunta: larga } } };
  const p = preguntaDeLaParada(t);
  assert.ok(p.length <= 200 && p.length > 100);
  assert.ok(!/\n/.test(p));
  assert.equal(textoDelAvisoDeParada(t).split("\n").length, 3);
});

prueba("POR_APROBAR y FALLIDO no están paradas; POR_REVISAR con pregunta sí", () => {
  assert.equal(estaParada({ id: "a", estado: "POR_APROBAR" }), false);
  assert.equal(estaParada({ id: "a", estado: "FALLIDO" }), false);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "El agente necesita una clave: ¿cuál?" } }), true);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "La sesión de x hizo una pregunta y paró" } }), true);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "Listo" } }), false);
});

prueba("sin número, la línea 2 usa el título corto y nunca queda «*:*»", () => {
  const titulo = "Mejorar la página de inicio";
  const linea = textoDelAvisoDeParada({ ...error, numero: null, titulo }).split("\n")[1];
  const corto = cargar("src/features/tableros-inteligentes/services/resumen-corto.ts").tituloCorto(titulo);
  assert.ok(linea.startsWith(`*${corto}:*`));
  assert.ok(!linea.includes("*:*"));
  assert.ok(!textoDelAvisoDeParada({ ...error, numero: null, titulo: null }).includes("*:*"));
});

prueba("la marca cambia con el estado o la pregunta y es estable", () => {
  const base = marcaDeLaParada(error);
  assert.equal(base, marcaDeLaParada({ ...error }));
  assert.notEqual(base, marcaDeLaParada({ ...error, resultado: { error: { pregunta: "Otra" } } }));
  assert.notEqual(base, marcaDeLaParada({ ...error, estado: "PLAN_LISTO", plan: "APROBAR PLAN: ESPERA TU SÍ — el agente necesita algo" }));
});
