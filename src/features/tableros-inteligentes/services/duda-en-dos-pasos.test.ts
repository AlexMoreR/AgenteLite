// Duda en dos pasos, parte 1: datos, reglas de tiempo y textos (todavía sin envíos). Hora fija, todo en hora de Colombia (UTC-5).
// Correr: npm run test:tablero-duda-en-dos-pasos
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const reglas: any = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");
const aviso: any = cargar("src/features/tableros-inteligentes/services/aviso-de-fila.ts");

/** Una hora de Colombia de un día fijo (10 de diciembre de 2026) como Date. */
const col = (dia: number, hora: number, min = 0) => new Date(Date.UTC(2026, 11, dia, hora + 5, min));
const iso = (d: Date) => d.toISOString();
const duda = (extra: any = {}) => ({ pregunta: "¿Cuál precio?", sigueCon: "el resto", cuando: iso(col(10, 9)), respondida: false, ...extra });

test("el saludo es exacto", () => {
  assert.equal(aviso.textoDelSaludoDeLaDuda("Alexander"), "👩‍💻 *COORDINADOR*\nHola Alexander, ¿me ayudas con una duda?");
  assert.ok(aviso.textoDelSaludoDeLaDuda("Ingrid").endsWith("Hola Ingrid, ¿me ayudas con una duda?"));
  assert.ok(aviso.textoDelSaludoDeLaDuda(null).endsWith("Hola Alexander, ¿me ayudas con una duda?"));
  assert.equal(aviso.textoDelSaludoDeLaDuda("Ingrid").split("\n").length, 2);
});

test("la pregunta son 2 líneas, corta y sin link ni T-n", () => {
  const larga = "¿Quieres que el precio del plan básico incluya el envío a todo el país o solo a las ciudades principales de Colombia?";
  const texto = aviso.textoDeLaPreguntaDeLaDuda(larga, "la tarjeta de precios");
  const lineas = texto.split("\n");
  assert.equal(lineas.length, 2);
  assert.ok(lineas[0].split(/\s+/).length <= 15);
  assert.ok(lineas[1].startsWith("Mientras tanto"));
  for (const prohibido of ["http", "T-", "categoría", "dile a Claude"]) assert.ok(!texto.includes(prohibido), prohibido);
});

test("se insiste una sola vez, a las 2 h", () => {
  const saludo = col(10, 10);
  assert.equal(iso(cuando(saludo)), iso(col(10, 12)));
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: iso(saludo) }), col(10, 11, 59)), false);
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: iso(saludo) }), col(10, 12)), true);
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: iso(saludo), insistidoEn: iso(col(10, 12)) }), col(10, 15)), false);
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: iso(saludo), contestoEn: iso(col(10, 11)) }), col(10, 15)), false);
  assert.equal(reglas.tocaInsistir(duda({ saludoEn: iso(saludo), cerradaEn: iso(col(10, 11)) }), col(10, 15)), false);
  assert.equal(reglas.tocaInsistir(duda({ avisadaEn: iso(col(10, 9)) }), col(11, 15)), false);
});

function cuando(d: Date): Date {
  return reglas.cuandoInsistir(d);
}

test("si cae de noche se insiste a las 7 a. m.", () => {
  assert.equal(iso(cuando(col(10, 20))), iso(col(11, 7)));
  assert.equal(iso(cuando(col(10, 23))), iso(col(11, 7)));
  assert.equal(iso(cuando(col(10, 19))), iso(col(11, 7)));
  assert.equal(iso(cuando(col(11, 3))), iso(col(11, 7)));
  assert.equal(iso(cuando(col(11, 5))), iso(col(11, 7)));
});

test("resultadoConDudaQueSigue guarda para", () => {
  const entrada = { pregunta: "¿Cuál?", categoria: "otra", sigueCon: "algo" };
  const con = reglas.resultadoConDudaQueSigue({}, { ...entrada, para: "ingrid" }, col(10, 9));
  assert.equal(reglas.dudasQueSiguen(con)[0].para, "ingrid");
  assert.equal("para" in reglas.dudasQueSiguen(reglas.resultadoConDudaQueSigue({}, entrada, col(10, 9)))[0], false);
});

test("tope de 20 mensajes y cierre a las 24 h", () => {
  let d: any = duda({ saludoEn: iso(col(10, 10)) });
  for (let i = 0; i < 25; i++) d = reglas.conMensajeDeConversacion(d, i % 2 ? "agente" : "persona", `m${i}`, col(10, 10, i));
  assert.equal(d.conversacion.length, reglas.TOPE_DE_MENSAJES_DE_LA_DUDA);
  assert.equal(d.conversacion[0].texto, "m5");
  assert.equal(d.conversacion[19].texto, "m24");
  const ultimo = col(10, 10, 24);
  assert.equal(reglas.debeCerrarse(d, new Date(ultimo.getTime() + 24 * 3600_000)), false);
  assert.equal(reglas.debeCerrarse(d, new Date(ultimo.getTime() + 24 * 3600_000 + 1)), true);
  assert.equal(reglas.debeCerrarse(duda({ saludoEn: iso(col(10, 10)) }), col(11, 10, 1)), true);
  assert.equal(reglas.debeCerrarse(duda({ saludoEn: iso(col(10, 10)), insistidoEn: iso(col(10, 12)) }), col(11, 10, 1)), false);
  assert.equal(reglas.debeCerrarse(duda(), col(20, 10)), false);
});

test("dudaAbierta, esUnNo y resultadoConDudaActualizada", () => {
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: iso(col(10, 10)) })), true);
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: iso(col(10, 10)), cerradaEn: iso(col(11, 10)) })), false);
  assert.equal(reglas.dudaAbierta(duda({ saludoEn: iso(col(10, 10)), respondida: true })), false);
  assert.equal(reglas.dudaAbierta(duda()), false);
  for (const t of ["no", "No.", "ahora no", "No puedo", "Después", "más tarde"]) assert.equal(reglas.esUnNo(t), true, t);
  for (const t of ["sí", "no sé cuál precio poner", "ok"]) assert.equal(reglas.esUnNo(t), false, t);
  const base = { dudasQueSiguen: [duda(), duda({ pregunta: "otra" })], otro: 1 };
  const nuevo = reglas.resultadoConDudaActualizada(base, { pregunta: "¿Cuál precio?", cuando: iso(col(10, 9)) }, { saludoEn: "x" });
  assert.equal(nuevo.dudasQueSiguen[0].saludoEn, "x");
  assert.equal(nuevo.dudasQueSiguen[1].saludoEn, undefined);
  assert.equal(nuevo.otro, 1);
});
