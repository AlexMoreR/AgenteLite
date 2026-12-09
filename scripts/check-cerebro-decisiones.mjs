// Prueba: cerebroParaLaTarjeta pone «Decisiones de Magilus» primero (sin repetirla) y no se rompe si no existe.
// Con una base falsa: no necesita red ni base. Correr: npm run test:cerebro-decisiones
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const nada = {};
const fila = (driveId, nombre, texto, extra = {}) => ({ driveId, nombre, ruta: `Ventas/${nombre}`, tipo: "text/markdown", texto, esCarpeta: false, enDrive: true, ...extra });

// El cargador guarda el módulo en caché: se carga una vez y cada caso cambia lo que la base falsa devuelve.
let estado = { filas: [], conexion: { carpetaId: "raiz" } };
const prisma = {
  cerebroConexion: { findUnique: async () => estado.conexion },
  cerebroDocumento: {
    findMany: async ({ where }) => {
      if (where.nombre) return estado.filas.filter((f) => f.nombre.toLowerCase().includes(where.nombre.contains.toLowerCase()));
      return estado.filas.filter((f) => /camilla|envio/i.test(`${f.ruta} ${f.texto}`));
    },
  },
};
const modulo = cargar("src/features/cerebro/services/consultas.ts", { "@/lib/prisma": { prisma }, "./conexion": nada });
function consultasCon(filas, { conexion = { carpetaId: "raiz" } } = {}) {
  estado = { filas, conexion };
  return modulo;
}

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}
const tarjeta = { titulo: "Cambiar el envío de camilla", detalle: "camilla envio" };

await prueba("con la nota, el texto devuelto la trae primero y después los trozos", async () => {
  const filas = [
    fila("d1", "Decisiones de Magilus.md", "### 2026-12-09\nEn dudas chicas decide el agente con la opción recomendada."),
    fila("p1", "envios.md", "El envío de la camilla es gratis con pago 50/50."),
  ];
  const texto = await consultasCon(filas).cerebroParaLaTarjeta("ws", tarjeta);
  assert.ok(texto.startsWith("Decisiones de Magilus (léelas antes de preguntar):\n### 2026-12-09"));
  assert.match(texto, /opción recomendada/);
  assert.ok(texto.indexOf("opción recomendada") < texto.indexOf("envios.md"), "las decisiones van antes");
});

await prueba("si la nota ya salió entre los trozos, no se repite", async () => {
  const filas = [fila("d1", "Decisiones de Magilus.md", "### 2026-12-09\nLa camilla se envía con pago 50/50.")];
  const texto = await consultasCon(filas).cerebroParaLaTarjeta("ws", tarjeta);
  assert.equal(texto.split("pago 50/50").length - 1, 1, "el texto sale una sola vez");
  assert.ok(!texto.includes("- Ventas/Decisiones de Magilus.md"));
});

await prueba("sin la nota todo sigue igual y no se rompe", async () => {
  const filas = [fila("p1", "envios.md", "El envío de la camilla es gratis.")];
  const texto = await consultasCon(filas).cerebroParaLaTarjeta("ws", tarjeta);
  assert.ok(!texto.includes("Decisiones de Magilus"));
  assert.match(texto, /envios\.md/);
  assert.equal(await consultasCon([]).cerebroParaLaTarjeta("ws", tarjeta), "");
  assert.equal(await consultasCon(filas, { conexion: null }).cerebroParaLaTarjeta("ws", tarjeta), "");
});

await prueba("una nota larga se recorta y deja lo último anotado", async () => {
  const largo = `${"viejo ".repeat(2000)}\nLO ÚLTIMO`;
  const texto = await consultasCon([fila("d1", "Decisiones de Magilus.md", largo)]).cerebroParaLaTarjeta("ws", tarjeta);
  assert.ok(texto.length < 3200);
  assert.ok(texto.includes("LO ÚLTIMO"));
});

console.log(`\n${pruebas} pruebas de decisiones en el cerebro: OK`);
