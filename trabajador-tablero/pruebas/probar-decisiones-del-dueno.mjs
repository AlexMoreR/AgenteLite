// Pruebas de la revisión previa de decisiones del dueño (29-nov-2026, parte 1): reglas puras, sin CRM, red ni Claude.
//   node trabajador-tablero/pruebas/probar-decisiones-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { completarConfig } from "../lib/config.mjs";
import { CATEGORIAS_DE_DECISION, OPCION_POR_DEFECTO, TOPE_DE_LETRAS_DE_LA_PREGUNTA, TOPE_DE_RONDAS, HORAS_PARA_ASUMIR, decidirAntesDePlanear, preguntaVencidaParaAsumir, leerRevisionPrevia, promptDeRevisionPrevia, seLePreguntaAlDueno, esPreguntaTecnica } from "../lib/decisiones-del-dueno.mjs";
import { bloqueDeLoQueAsumi } from "../lib/etapas.mjs";
import { MODELOS_POR_DEFECTO, MODELO_DE_LA_REVISION_PREVIA } from "../lib/modelos.mjs";

function prueba(nombre, fn) {
  fn();
  console.log(`ok - ${nombre}`);
}

const decidir = (texto, extra = {}) => decidirAntesDePlanear({ revision: leerRevisionPrevia(texto), rondasHechas: 0, ...extra });

prueba("sin decisiones que falten, se planea", () => {
  const r = decidir("NADA_FALTA");
  assert.equal(r.accion, "planear");
  assert.deepEqual(r.asumido, []);
});

prueba("con una de plata que falta, se avisa y se sigue con una sola pregunta de una línea", () => {
  const larga = "¿Cuánto se abona?" + " muy largo".repeat(60);
  const r = decidir(`FALTA: plata | 3 | ${larga}\nsegunda línea suelta`);
  assert.equal(r.accion, "avisar_y_seguir");
  assert.equal(r.categoria, "plata");
  assert.equal(r.ronda, 1);
  assert.ok(!r.pregunta.includes("\n") && r.pregunta.length > 10);
  // 8-dic-2026: la pregunta ya no se corta a 200 letras (llega completa al dueño), solo a TOPE_DE_LETRAS_DE_LA_PREGUNTA.
  assert.equal(r.pregunta, larga);
  assert.equal(TOPE_DE_LETRAS_DE_LA_PREGUNTA, 2000);
  assert.equal(decidir(`FALTA: plata | 3 | ${"x".repeat(3000)}`).pregunta.length, 2000);
});

prueba("si la categoría ya está escrita en un manual, no se pregunta", () => {
  const r = decidir("FALTA: plata | 3 | ¿Cuánto es el abono?\nYA_DECIDIDO: plata | docs/asesor/precios.md");
  assert.equal(r.accion, "planear");
});

prueba("con varias que faltan, solo se pregunta la más importante", () => {
  const r = decidir("FALTA: clienta | 1 | ¿Qué ve la clienta?\nFALTA: politica | 3 | ¿Se devuelve el abono?\nFALTA: plata | 2 | ¿Qué precio?");
  assert.equal(r.accion, "avisar_y_seguir");
  assert.equal(r.categoria, "politica");
  assert.equal(r.pregunta, "¿Se devuelve el abono?");
});

prueba("a la 3.ª ronda se planea y trae lo asumido", () => {
  const r = decidir("FALTA: plata | 3 | ¿Cuánto es el abono?", { rondasHechas: TOPE_DE_RONDAS });
  assert.equal(r.accion, "planear");
  assert.equal(r.asumido.length, 1);
  assert.equal(r.asumido[0].categoria, "plata");
  assert.equal(decidir("FALTA: plata | 3 | ¿Cuánto?", { rondasHechas: 2 }).ronda, 3);
});

prueba("una categoría que no es de la lista, una importancia rara o una pregunta vacía se descartan", () => {
  const leida = leerRevisionPrevia("FALTA: color | 3 | ¿De qué color?\nFALTA: plata | 9 | ¿Cuánto?\nFALTA: plata | 2 |   \nFALTA: Caso raro | 2 | ¿Y si no paga?");
  assert.deepEqual(leida.faltan, [{ categoria: "caso_raro", importancia: 2, pregunta: "¿Y si no paga?", sigueCon: OPCION_POR_DEFECTO }]);
  assert.equal(decidir("FALTA: color | 3 | ¿De qué color?").accion, "planear");
});

prueba("si el dueño ya contestó esa pregunta, no se repite", () => {
  const texto = "FALTA: plata | 3 | ¿Cuánto es el abono?";
  assert.equal(decidir(texto, { respuestaDelDueno: { pregunta: "¿cuánto es el ABONO?", texto: "50%" } }).accion, "planear");
  assert.equal(decidir(texto, { respuestaDelDueno: [{ pregunta: "otra cosa", texto: "x" }, { pregunta: "¿Cuánto es el abono?", texto: "50%" }] }).accion, "planear");
  assert.equal(decidir(texto, { respuestaDelDueno: { pregunta: "otra cosa", texto: "x" } }).accion, "avisar_y_seguir");
});

prueba("si faltan y NADA_FALTA vienen juntas, valen las faltas", () => {
  assert.equal(decidir("NADA_FALTA\nFALTA: politica | 1 | ¿Se devuelve?").accion, "avisar_y_seguir");
});

prueba("menos preguntas: caso raro y clienta no frenan, se planean y quedan como supuesto", () => {
  const r = decidir("FALTA: caso_raro | 3 | ¿Y si la clienta no contesta?\nFALTA: clienta | 2 | ¿Qué texto ve en el botón?");
  assert.equal(r.accion, "planear");
  assert.deepEqual(r.asumido.map((una) => [una.categoria, una.sinPreguntar]), [["caso_raro", true], ["clienta", true]]);
  const bloque = bloqueDeLoQueAsumi(r.asumido);
  assert.match(bloque, /Lo que asumí/);
  assert.match(bloque, /no se le preguntan/);
  assert.match(bloque, /¿Qué texto ve en el botón\?/);
  // Las de la 3.ª ronda siguen con su texto de siempre.
  assert.match(bloqueDeLoQueAsumi([{ categoria: "plata", pregunta: "¿Cuánto?" }]), /3 rondas/);
});

prueba("menos preguntas: la de la clienta que toca precios, envíos, garantía o promesas sí se pregunta", () => {
  for (const pregunta of ["¿Qué precio ve la clienta?", "¿Le decimos cuándo llega el envío?", "¿Qué garantía le damos?", "¿Le prometemos entrega en 2 días?"]) {
    const r = decidir(`FALTA: clienta | 2 | ${pregunta}`);
    assert.equal(r.accion, "avisar_y_seguir", pregunta);
    assert.equal(r.categoria, "clienta");
  }
  assert.equal(seLePreguntaAlDueno({ categoria: "clienta", pregunta: "¿De qué color es el botón?" }), false);
  assert.equal(seLePreguntaAlDueno({ categoria: "caso_raro", pregunta: "¿Qué precio si no paga?" }), false);
  assert.equal(seLePreguntaAlDueno({ categoria: "plata", pregunta: "x" }), true);
  assert.equal(seLePreguntaAlDueno({ categoria: "politica", pregunta: "x" }), true);
});

prueba("menos preguntas: con una de caso raro más importante y una de plata, se pregunta la de plata", () => {
  const r = decidir("FALTA: caso_raro | 3 | ¿Y si no paga?\nFALTA: plata | 1 | ¿Cuánto es el abono?");
  assert.equal(r.accion, "avisar_y_seguir");
  assert.equal(r.categoria, "plata");
  assert.equal(r.pregunta, "¿Cuánto es el abono?");
});

prueba("9-dic: lee el formato nuevo (4 campos) y el viejo (3 campos, la opción es «lo que dice el plan»)", () => {
  const nuevo = leerRevisionPrevia("FALTA: plata | 3 | ¿Cuánto es el abono mínimo? | 30 % del valor, el más bajo que ya se cobra");
  assert.deepEqual(nuevo.faltan, [{ categoria: "plata", importancia: 3, pregunta: "¿Cuánto es el abono mínimo?", sigueCon: "30 % del valor, el más bajo que ya se cobra" }]);
  const viejo = leerRevisionPrevia("FALTA: politica | 2 | ¿Se devuelve el abono?");
  assert.deepEqual(viejo.faltan, [{ categoria: "politica", importancia: 2, pregunta: "¿Se devuelve el abono?", sigueCon: "lo que dice el plan" }]);
  assert.equal(OPCION_POR_DEFECTO, "lo que dice el plan");
  // Un 4.º campo vacío también cae en «lo que dice el plan» (el CRM trataría un sigueCon vacío como pregunta que frena).
  assert.equal(leerRevisionPrevia("FALTA: plata | 3 | ¿Cuánto? |   ").faltan[0].sigueCon, "lo que dice el plan");
  // Resultado: ya no es «preguntar» sino «avisar y seguir», con la pregunta más importante y su opción.
  const r = decidir("FALTA: clienta | 1 | ¿Qué precio ve la clienta? | el de la lista\nFALTA: plata | 3 | ¿Cuánto es el abono? | 50 %\nFALTA: politica | 2 | ¿Se devuelve?");
  assert.equal(r.accion, "avisar_y_seguir");
  assert.deepEqual([r.categoria, r.pregunta, r.sigueCon], ["plata", "¿Cuánto es el abono?", "50 %"]);
  // Las demás dudas viajan como supuesto para quedar en «Lo que asumí».
  assert.deepEqual(r.asumido.map((una) => una.categoria), ["politica", "clienta"]);
  assert.equal(decidir("FALTA: plata | 3 | ¿Cuánto?").sigueCon, "lo que dice el plan");
  // La opción entra al bloque «Lo que asumí» del prompt del plan.
  const bloque = bloqueDeLoQueAsumi([{ categoria: "plata", pregunta: "¿Cuánto es el abono?", sigueCon: "50 %" }]);
  assert.match(bloque, /Lo que asumí/);
  assert.match(bloque, /¿Cuánto es el abono\? — sigue con: 50 %/);
  assert.match(bloque, /NO espera su respuesta/);
  // Las demás dudas de plata o política que no se avisan en esta pasada NO se presentan como «3 rondas» (eso sería falso).
  const dos = decidir("FALTA: plata | 3 | ¿Cuánto es el abono? | 50 %\nFALTA: politica | 2 | ¿Se devuelve el abono? | sí");
  assert.deepEqual(dos.asumido.map((una) => [una.categoria, una.sinAvisar]), [["politica", true]]);
  const mixto = bloqueDeLoQueAsumi([{ categoria: "plata", pregunta: "¿Cuánto es el abono?", sigueCon: "50 %" }, ...dos.asumido]);
  assert.match(mixto, /solo se le avisó la más importante/);
  assert.ok(!/3 rondas/.test(mixto));
  assert.match(mixto, /- \(politica\) ¿Se devuelve el abono\?/);
});

prueba("el prompt trae las categorías, la tarjeta, los manuales y los tres formatos", () => {
  const prompt = promptDeRevisionPrevia({ tarjeta: { titulo: "Cambiar abono", detalle: "Detalle ÚNICO 123" }, manuales: ["Manual ÚNICO 456"] });
  for (const clave of Object.keys(CATEGORIAS_DE_DECISION)) assert.ok(prompt.includes(clave), clave);
  assert.deepEqual(Object.keys(CATEGORIAS_DE_DECISION), ["plata", "politica", "caso_raro", "clienta"]);
  for (const parte of ["Detalle ÚNICO 123", "Manual ÚNICO 456", "FALTA: <categoria> | <importancia 1-3> | <pregunta en una línea, en palabras sencillas> | <qué hago mientras tanto", "YA_DECIDIDO:", "NADA_FALTA"]) assert.ok(prompt.includes(parte), parte);
});

prueba('el modelo de la revisión previa es "sonnet" y nadie lo cambia', () => {
  assert.equal(MODELO_DE_LA_REVISION_PREVIA, "sonnet");
  assert.ok(!Object.keys(MODELOS_POR_DEFECTO).some((paso) => /revisionPrevia|revision_previa|decisiones/i.test(paso)));
  const config = { modelos: { revisionPrevia: "opus", desde: [{ fecha: "2020-01-01T00:00:00Z", paso: "revisionPrevia", modelo: "opus" }] } };
  assert.equal(MODELO_DE_LA_REVISION_PREVIA, "sonnet");
  // La config real tampoco acepta ese paso en `modelos.desde`.
  assert.throws(() => completarConfig(config), /modelos\.desde\[0\]\.paso/);
});

prueba("9-dic (T-1243): lo técnico nunca se le pregunta al dueño, ni marcado como plata o política", () => {
  for (const pregunta of [
    "¿Firmamos la confirmación interna o dejamos la ruta vieja?",
    "¿Qué nombre le pongo al campo nuevo de la columna?",
    "¿Hago el refactor de la función antes de los tests?",
    "¿La migración va en el mismo archivo?",
  ]) {
    for (const categoria of ["plata", "politica", "clienta", "caso_raro"]) assert.equal(seLePreguntaAlDueno({ categoria, pregunta }), false, `${categoria}: ${pregunta}`);
  }
  assert.equal(esPreguntaTecnica("¿Qué endpoint uso?"), true);
  assert.equal(esPreguntaTecnica("¿Cuánto cuesta el envío?"), false);
  // Lo que toca plata o promesas sigue preguntándose aunque mencione algo técnico.
  assert.equal(seLePreguntaAlDueno({ categoria: "plata", pregunta: "¿Cuánto cobramos por el campo de abono?" }), true);
  assert.equal(seLePreguntaAlDueno({ categoria: "politica", pregunta: "¿Se devuelve el abono?" }), true);
  const r = decidir("FALTA: politica | 3 | ¿Firmamos la confirmación interna? | sí\nFALTA: plata | 1 | ¿Cuánto es el abono? | 50 %");
  assert.equal(r.accion, "avisar_y_seguir");
  assert.equal(r.categoria, "plata");
  assert.ok(promptDeRevisionPrevia({ tarjeta: { titulo: "x", detalle: "y" }, manuales: [] }).includes("NUNCA pongas como FALTA algo técnico"));
});

// ---- Las 12 horas (9-dic-2026, parte 4): lo mismo que hace el CRM, del lado del Coordinador -------------------------------------------
const AHORA = Date.parse("2026-12-09T20:00:00Z");
const haceHoras = (horas) => new Date(AHORA - horas * 3_600_000).toISOString();
const conPrevia = (previa, extra = {}) => ({ id: "t1", titulo: "T", resultado: { preguntaPrevia: { pregunta: "¿Qué hago si la clienta no contesta?", cuando: haceHoras(13), ...previa }, ...extra } });

prueba("12 h: caso raro o clienta (sin plata) sin respuesta en MÁS de 12 h se asume con la opción recomendada; antes no", () => {
  assert.equal(HORAS_PARA_ASUMIR, 12);
  const vencida = preguntaVencidaParaAsumir(conPrevia({ categoria: "caso_raro", sigueCon: "escribirle de nuevo mañana" }), AHORA);
  assert.deepEqual(vencida, { categoria: "caso_raro", importancia: 3, pregunta: "¿Qué hago si la clienta no contesta?", sigueCon: "escribirle de nuevo mañana", horas: 13 });
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "clienta" }), AHORA).sigueCon, OPCION_POR_DEFECTO, "sin opción propia, la del plan");
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "caso_raro", cuando: haceHoras(11) }), AHORA), null, "11 h: todavía espera");
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "caso_raro", cuando: haceHoras(12) }), AHORA), null, "justo 12 h: todavía espera (es «más de 12 h»)");
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "caso_raro", cuando: "no es fecha" }), AHORA), null, "sin fecha válida sigue esperando");
});

prueba("12 h: SEO se trata como caso raro; plata y política siguen esperando sin límite", () => {
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "seo" }), AHORA)?.categoria, "caso_raro");
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "SEO" }), AHORA)?.categoria, "caso_raro");
  for (const categoria of ["plata", "politica"]) {
    assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria, cuando: haceHoras(500) }), AHORA), null, `${categoria}: espera aunque lleve 500 h`);
  }
});

prueba("12 h: no se asume lo que ya se respondió ni lo que no es una pregunta previa", () => {
  assert.equal(preguntaVencidaParaAsumir(conPrevia({ categoria: "caso_raro", respondidaEn: haceHoras(2) }), AHORA), null, "ya respondida");
  assert.equal(preguntaVencidaParaAsumir({ id: "t2", resultado: {} }, AHORA), null);
  assert.equal(preguntaVencidaParaAsumir({ id: "t3" }, AHORA), null);
  const respondida = conPrevia({ categoria: "caso_raro" }, { respuestaDelDueno: { pregunta: "¿Qué hago si la clienta no contesta?", texto: "Llámala", cuando: haceHoras(1) } });
  assert.equal(preguntaVencidaParaAsumir(respondida, AHORA), null, "si el dueño ya contestó esa pregunta, se usa su respuesta y no se asume");
});
