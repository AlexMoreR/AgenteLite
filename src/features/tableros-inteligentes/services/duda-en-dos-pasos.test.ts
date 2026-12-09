// Duda en dos pasos, parte 1: datos, reglas de tiempo y textos (todavía no cambia ningún envío).
// Correr: npm run test:tablero-duda-en-dos-pasos
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const reglas: any = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");
const aviso: any = cargar("src/features/tableros-inteligentes/services/aviso-de-fila.ts");

/** Hora de Colombia (UTC-5) → Date. */
const co = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-05:00`);
const duda = (extra: Record<string, unknown> = {}) => ({ pregunta: "¿A o B?", sigueCon: "A", cuando: "2026-12-09T10:00:00.000Z", respondida: false, ...extra });

test("saludo exacto para Alexander, Ingrid y sin nombre", () => {
  assert.equal(aviso.textoDelSaludoDeLaDuda("Alexander"), "👩‍💻 *COORDINADOR*\nHola Alex, ¿me ayudas con una duda?");
  assert.ok(aviso.textoDelSaludoDeLaDuda("Alexander Moreno").endsWith("Hola Alex, ¿me ayudas con una duda?"));
  assert.ok(aviso.textoDelSaludoDeLaDuda("Ingrid").endsWith("Hola Ingrid, ¿me ayudas con una duda?"));
  assert.ok(aviso.textoDelSaludoDeLaDuda(null).endsWith("Hola, ¿me ayudas con una duda?"));
  // el nombre de la empresa nunca sale como nombre de persona
  for (const empresa of ["Magilus", "magilus", "Magilus SAS"]) {
    const texto = aviso.textoDelSaludoDeLaDuda(empresa);
    assert.ok(!/magilus/i.test(texto));
    assert.ok(texto.endsWith("Hola, ¿me ayudas con una duda?"));
  }
  assert.equal(aviso.textoDelSaludoDeLaDuda("Ingrid").split("\n").length, 2);
});

test("la pregunta tiene 3 líneas (firma, pregunta, «Mientras tanto») y no trae link, T-n, categoría ni «dile a Claude»", () => {
  const larga = "¿Uso la opción A que cambia la pantalla de las asesoras o la opción B que deja todo como está hoy en día?";
  const texto = aviso.textoDeLaPreguntaDeLaDuda(larga, "la opción B.");
  const lineas = texto.split("\n");
  assert.equal(lineas.length, 3);
  assert.equal(lineas[0], "👩‍💻 *COORDINADOR*");
  assert.ok(lineas[1].replace(/…$/, "").split(" ").length <= 15);
  assert.equal(lineas[2], "Mientras tanto sigo con la opción B.");
  for (const prohibido of ["http", "T-", "categoría", "dile a Claude"]) assert.ok(!texto.includes(prohibido), prohibido);
  assert.equal(aviso.cortarA15Palabras("uno dos tres").split(" ").length, 3);
});

test("resultadoConDudaQueSigue guarda `de` solo si viene (sin él la duda sale como COORDINADOR)", () => {
  const ahora = new Date("2026-12-09T15:00:00Z");
  const base = { pregunta: "¿A o B?", categoria: "caso_raro" as const, sigueCon: "A" };
  const con = reglas.dudasQueSiguen(reglas.resultadoConDudaQueSigue({}, { ...base, de: "TECNICO" }, ahora))[0];
  assert.equal(con.de, "TECNICO");
  assert.ok(aviso.textoDelSaludoDeLaDuda("Ingrid", con.de).startsWith("👩‍💻 *TECNICO*\n"));
  const sin = reglas.dudasQueSiguen(reglas.resultadoConDudaQueSigue({}, base, ahora))[0];
  assert.equal("de" in sin, false);
  assert.ok(aviso.textoDelSaludoDeLaDuda("Ingrid", sin.de).startsWith("👩‍💻 *COORDINADOR*\n"));
});

test("conFirma: firma por omisión, la de otro agente, sin duplicar y sin acentos ni basura", () => {
  assert.equal(aviso.conFirma("Hola"), "👩‍💻 *COORDINADOR*\nHola");
  assert.ok(aviso.conFirma("Hola", "TECNICO").startsWith("👩‍💻 *TECNICO*\n"));
  assert.equal(aviso.conFirma("Hola", "Técnico"), "👩‍💻 *TECNICO*\nHola");
  assert.equal(aviso.conFirma("Hola", "*x*\nmal"), "👩‍💻 *X_MAL*\nHola");
  const ya = "👩‍💻 *COORDINADOR*\nHola";
  assert.equal(aviso.conFirma(ya), ya);
  assert.equal(aviso.conFirma(ya, "TECNICO"), ya);
  assert.equal(aviso.textoDelSaludoDeLaDuda("Ingrid", "TECNICO"), "👩‍💻 *TECNICO*\nHola Ingrid, ¿me ayudas con una duda?");
  assert.ok(aviso.textoDeLaPreguntaDeLaDuda("¿A o B?", "A", "TECNICO").startsWith("👩‍💻 *TECNICO*\n"));
});

test("insistencia: 10:00 → 12:00, 20:00 → 7:00 siguiente, 23:00 → 7:00 siguiente (hora de Colombia)", () => {
  assert.equal(reglas.cuandoInsistir(co("2026-12-09", "10:00")).toISOString(), co("2026-12-09", "12:00").toISOString());
  assert.equal(reglas.cuandoInsistir(co("2026-12-09", "20:00")).toISOString(), co("2026-12-10", "07:00").toISOString());
  assert.equal(reglas.cuandoInsistir(co("2026-12-09", "23:00")).toISOString(), co("2026-12-10", "07:00").toISOString());
  assert.equal(reglas.cuandoInsistir(co("2026-12-09", "03:00")).toISOString(), co("2026-12-09", "07:00").toISOString());
  assert.equal(reglas.cuandoInsistir(co("2026-12-09", "18:59")).toISOString(), co("2026-12-09", "20:59").toISOString());
});

test("tocaInsistir: solo una vez y solo si nadie contestó ni cerró", () => {
  const saludoEn = co("2026-12-09", "10:00").toISOString();
  const d = duda({ saludoEn });
  assert.equal(reglas.tocaInsistir(d, co("2026-12-09", "11:59")), false);
  assert.equal(reglas.tocaInsistir(d, co("2026-12-09", "12:00")), true);
  assert.equal(reglas.tocaInsistir({ ...d, insistidoEn: co("2026-12-09", "12:00").toISOString() }, co("2026-12-09", "15:00")), false);
  assert.equal(reglas.tocaInsistir({ ...d, contestoEn: saludoEn }, co("2026-12-09", "15:00")), false);
  assert.equal(reglas.tocaInsistir({ ...d, cerradaEn: saludoEn }, co("2026-12-09", "15:00")), false);
  assert.equal(reglas.tocaInsistir(duda({ avisadaEn: saludoEn }), co("2026-12-12", "15:00")), false);
});

test("resultadoConDudaQueSigue guarda `para` y dudasQueSiguen conserva los campos nuevos", () => {
  const r = reglas.resultadoConDudaQueSigue({}, { pregunta: "¿A o B?", categoria: "alcance", sigueCon: "A", para: "ingrid" }, co("2026-12-09", "10:00"));
  assert.equal(r.dudasQueSiguen[0].para, "ingrid");
  const sin = reglas.resultadoConDudaQueSigue({}, { pregunta: "¿A o B?", categoria: "alcance", sigueCon: "A" }, co("2026-12-09", "10:00"));
  assert.equal("para" in sin.dudasQueSiguen[0], false);
  const completa = duda({ saludoEn: "x", insistidoEn: "x", contestoEn: "x", preguntadaEn: "x", cerradaEn: "x", preguntaCorta: "¿A?", conversacion: [{ quien: "persona", texto: "hola", cuando: "x" }] });
  assert.deepEqual(reglas.dudasQueSiguen({ dudasQueSiguen: [completa] })[0], completa);
});

test("dudaAbierta y esUnNo", () => {
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: "x" })), true);
  assert.equal(reglas.dudaAbierta(duda()), false);
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: "x", cerradaEn: "x" })), false);
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: "x", respondida: true })), false);
  for (const t of ["no", "No.", "ahora no", "No puedo", "Después", "más tarde"]) assert.equal(reglas.esUnNo(t), true, t);
  for (const t of ["sí", "no, usa la A", "la opción A"]) assert.equal(reglas.esUnNo(t), false, t);
});

test("tope de 20 mensajes y cierre a las 24 h", () => {
  let d: any = duda({ saludoEn: co("2026-12-09", "10:00").toISOString() });
  for (let i = 0; i < 25; i++) d = reglas.conMensajeDeConversacion(d, i % 2 ? "agente" : "persona", `m${i}`, co("2026-12-09", "10:30"));
  assert.equal(d.conversacion.length, reglas.TOPE_DE_MENSAJES_DE_LA_DUDA);
  assert.equal(d.conversacion[0].texto, "m5");
  assert.equal(d.conversacion[19].texto, "m24");
  assert.equal(reglas.debeCerrarse(d, co("2026-12-10", "10:30")), false);
  assert.equal(reglas.debeCerrarse(d, co("2026-12-10", "10:31")), true);
  const sinMensajes = duda({ saludoEn: co("2026-12-09", "10:00").toISOString() });
  assert.equal(reglas.debeCerrarse(sinMensajes, co("2026-12-10", "10:01")), true);
  assert.equal(reglas.debeCerrarse({ ...sinMensajes, insistidoEn: co("2026-12-10", "07:00").toISOString() }, co("2026-12-10", "10:01")), false);
  assert.equal(reglas.debeCerrarse(duda({ avisadaEn: "x" }), co("2027-01-01", "10:00")), false);
});

test("resultadoConDudaActualizada reemplaza por pregunta + cuando", () => {
  const a = duda();
  const b = duda({ pregunta: "otra", cuando: "2026-12-09T11:00:00.000Z" });
  const r = reglas.resultadoConDudaActualizada({ x: 1, dudasQueSiguen: [a, b] }, a, { saludoEn: "s" });
  assert.equal(r.x, 1);
  assert.equal(r.dudasQueSiguen[0].saludoEn, "s");
  assert.equal(r.dudasQueSiguen[1].saludoEn, undefined);
});

test("dudasParaSaludar: una sola conversación abierta por persona; las dudas con avisadaEn no reciben saludo", () => {
  const ahora = co("2026-12-09", "10:00");
  const nueva = (tarjeta: string, persona: string, extra: Record<string, unknown> = {}) => ({ tarjeta, persona, duda: duda({ pregunta: `p-${tarjeta}`, ...extra }) });
  const saludo = co("2026-12-09", "09:00").toISOString();
  // Alexander ya tiene una conversación abierta en la tarjeta A: la nueva de B espera. Ingrid sí recibe la suya.
  const lista = [nueva("A", "alexander", { saludoEn: saludo }), nueva("B", "alexander"), nueva("C", "ingrid")];
  assert.deepEqual(reglas.dudasParaSaludar(lista, ahora).map((x: any) => x.tarjeta), ["C"]);
  // Dos nuevas de la misma persona: sale solo la primera.
  assert.deepEqual(reglas.dudasParaSaludar([nueva("B", "alexander"), nueva("D", "alexander")], ahora).map((x: any) => x.tarjeta), ["B"]);
  // Cuando la conversación abierta se cierra o se responde, la siguiente ya puede salir.
  assert.deepEqual(reglas.dudasParaSaludar([nueva("A", "alexander", { saludoEn: saludo, cerradaEn: saludo }), nueva("B", "alexander")], ahora).map((x: any) => x.tarjeta), ["B"]);
  assert.deepEqual(reglas.dudasParaSaludar([nueva("A", "alexander", { saludoEn: saludo, respondida: true }), nueva("B", "alexander")], ahora).map((x: any) => x.tarjeta), ["B"]);
  // Una abierta con más de 24 h sin movimiento se cierra en esta pasada y no estorba.
  const vieja = co("2026-12-08", "08:00").toISOString();
  assert.deepEqual(reglas.dudasParaSaludar([nueva("A", "alexander", { saludoEn: vieja }), nueva("B", "alexander")], ahora).map((x: any) => x.tarjeta), ["B"]);
  // Formato T-1200 (avisadaEn), ya saludada, respondida, cerrada o ya contestada: no se saluda.
  for (const extra of [{ avisadaEn: saludo }, { saludoEn: saludo }, { respondida: true }, { cerradaEn: saludo }, { contestoEn: saludo }]) {
    assert.deepEqual(reglas.dudasParaSaludar([nueva("X", "ingrid", extra)], ahora), [], JSON.stringify(extra));
  }
});

test("tocaInsistir: una duda ya respondida (por pantalla o MCP) no recibe la insistencia", () => {
  const saludo = co("2026-12-09", "10:00").toISOString();
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: saludo }), co("2026-12-09", "12:00")), true);
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: saludo, respondida: true }), co("2026-12-09", "12:00")), false);
});
