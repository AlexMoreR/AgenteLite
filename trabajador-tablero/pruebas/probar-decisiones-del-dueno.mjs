// Pruebas de la revisión previa de decisiones del dueño (29-nov-2026, parte 1): reglas puras, sin CRM, red ni Claude.
//   node trabajador-tablero/pruebas/probar-decisiones-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { completarConfig } from "../lib/config.mjs";
import { CATEGORIAS_DE_DECISION, HORAS_PARA_ASUMIR, OPCION_POR_DEFECTO, TOPE_DE_LETRAS_DE_LA_PREGUNTA, TOPE_DE_RONDAS, decidirAntesDePlanear, leerRevisionPrevia, preguntasQueSeAsumenPorTiempo, promptDeRevisionPrevia, seAsumeAlPasarElTiempo, seLePreguntaAlDueno, esPreguntaTecnica } from "../lib/decisiones-del-dueno.mjs";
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

// ---- Regla de las 12 h (10-dic-2026) ----------------------------------------------------------------------------------------------------

const AHORA = Date.parse("2026-12-10T20:00:00Z");
const hace = (horas) => new Date(AHORA - horas * 3_600_000).toISOString();
const ronda = (categoria, pregunta, horas, extra = {}) => ({ pregunta, categoria, ronda: 1, cuando: hace(horas), ...extra });
const conRondas = (...rondas) => ({ resultado: { preguntasPrevias: rondas } });

prueba("12 h: qué se asume al pasar el tiempo: caso raro, clienta sin plata y SEO; plata, política y lo que toca plata siguen esperando", () => {
  assert.equal(HORAS_PARA_ASUMIR, 12);
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "caso_raro", pregunta: "¿Qué pasa si la clienta no contesta?" }), true);
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "clienta", pregunta: "¿Qué texto ve la clienta en el botón?" }), true);
  // SEO se trata como caso_raro (regla del dueño), salvo que toque precios, envíos, garantía o promesas.
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "politica", pregunta: "¿Cambio el título SEO de la página de mesas?" }), false, "política espera aunque diga SEO");
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "caso_raro", pregunta: "¿Cambio el título SEO?" }), true);
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "clienta", pregunta: "¿Ponemos el precio en el SEO de la página?" }), false);
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "clienta", pregunta: "¿Qué ve la clienta del envío gratis?" }), false, "toca envíos: sigue esperando");
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "plata", pregunta: "¿Cuánto es el abono?" }), false);
  assert.equal(seAsumeAlPasarElTiempo({ categoria: "politica", pregunta: "¿Se aceptan devoluciones?" }), false);
});

prueba("12 h: caso_raro o clienta con más de 12 h sin respuesta se planea como asumida con la opción recomendada; menos de 12 h, no", () => {
  const caso = "¿Qué pasa si la clienta no contesta?";
  const tarjeta = { id: "t", ...conRondas(ronda("caso_raro", caso, 13, { sigueCon: "esperar un día" })) };
  const [asumida] = preguntasQueSeAsumenPorTiempo(tarjeta, AHORA);
  assert.deepEqual([asumida.categoria, asumida.pregunta, asumida.pasaron12h, asumida.opcion, asumida.horas], ["caso_raro", caso, true, "esperar un día", 13]);
  assert.deepEqual(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 11.9)) }, AHORA), [], "11 h 54 min: todavía espera");
  assert.deepEqual(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 12)) }, AHORA), [], "justo 12 h no pasa: es más de 12 h");
  assert.equal(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("clienta", "¿Qué ve la clienta al pagar?", 30)) }, AHORA).length, 1);
  // Sin la opción guardada se usa la recomendada por defecto.
  assert.equal(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 20)) }, AHORA)[0].opcion, OPCION_POR_DEFECTO);
});

prueba("12 h: plata y política siguen esperando aunque lleven días sin respuesta", () => {
  const tarjeta = { id: "t", ...conRondas(ronda("plata", "¿Cuánto es el abono mínimo?", 72), { ...ronda("politica", "¿Se devuelve el abono?", 100), ronda: 2 }) };
  assert.deepEqual(preguntasQueSeAsumenPorTiempo(tarjeta, AHORA), []);
});

prueba("12 h: no vuelve a preguntar lo ya respondido (ni lo asume)", () => {
  const caso = "¿Qué pasa si la clienta no contesta?";
  // Respondida en su propia ronda.
  assert.deepEqual(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 20, { respondidaEn: hace(2), respuesta: "esperar" })) }, AHORA), []);
  // Respondida con la respuesta del dueño de la tarjeta, aunque la ronda no esté marcada.
  const conRespuesta = { id: "t", ...conRondas(ronda("caso_raro", caso, 20)), respuestaDelDueno: { pregunta: caso, texto: "esperar dos días", cuando: hace(1) } };
  assert.deepEqual(preguntasQueSeAsumenPorTiempo(conRespuesta, AHORA), []);
  // La misma pregunta dos veces en el historial se asume una sola vez.
  assert.equal(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 30), { ...ronda("caso_raro", caso, 20), ronda: 2 }) }, AHORA).length, 1);
  // Sin fecha o sin historial: nada.
  assert.deepEqual(preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas({ pregunta: caso, categoria: "caso_raro", ronda: 1 }) }, AHORA), []);
  assert.deepEqual(preguntasQueSeAsumenPorTiempo({ id: "t" }, AHORA), []);
});

prueba("12 h: la revisión no vuelve a preguntar lo que ya se asumió por tiempo; plata sí se sigue preguntando", () => {
  const caso = "¿Qué pasa si la clienta no contesta?";
  const asumidas = preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", caso, 20)) }, AHORA);
  const revision = `FALTA: caso_raro | 3 | ${caso} | esperar un día\nFALTA: plata | 2 | ¿Cuánto es el abono mínimo? | 30 %`;
  const r = decidirAntesDePlanear({ revision: leerRevisionPrevia(revision), rondasHechas: 1, asumidasPorTiempo: asumidas });
  assert.equal(r.accion, "avisar_y_seguir");
  assert.equal(r.categoria, "plata", "la de plata sigue esperando respuesta");
  assert.ok(![r.pregunta, ...r.asumido.map((una) => una.pregunta)].includes(caso), "lo asumido por tiempo no entra otra vez");
  // Sin otra pregunta pendiente, solo se planea.
  assert.equal(decidirAntesDePlanear({ revision: leerRevisionPrevia(`FALTA: caso_raro | 3 | ${caso} | esperar un día`), asumidasPorTiempo: asumidas }).accion, "planear");
});

prueba("12 h: «Lo que asumí» lleva la pregunta vencida con su opción y dice que pasaron más de 12 horas", () => {
  const asumidas = preguntasQueSeAsumenPorTiempo({ id: "t", ...conRondas(ronda("caso_raro", "¿Qué pasa si la clienta no contesta?", 20, { sigueCon: "esperar un día" })) }, AHORA);
  const texto = bloqueDeLoQueAsumi(asumidas);
  assert.match(texto, /más de 12 horas sin respuesta/);
  assert.match(texto, /\(caso_raro\) ¿Qué pasa si la clienta no contesta\? — opción recomendada: esperar un día/);
  assert.match(texto, /Lo que asumí/);
  assert.doesNotMatch(texto, /Ya se le avisaron por WhatsApp/);
});
