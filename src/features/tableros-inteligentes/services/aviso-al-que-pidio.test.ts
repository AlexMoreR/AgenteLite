// Pruebas del aviso de listo o de problema a quien pidió el arreglo (aviso-al-que-pidio.ts). Sin base ni red:
// el revisor recibe dependencias falsas (una "base" en memoria y una línea Admin que anota lo que manda).
// Correr: npm run test:tablero-aviso-al-que-pidio
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  calcularAcciones,
  debeAvisar,
  destinoDelAviso,
  revisarAvisoAlQuePidioDelNegocio,
  textoDelAvisoAlQuePidio,
  type DependenciasDelAviso,
  type DestinosDelNegocio,
  type FilaDeAviso,
  type TarjetaParaAvisarAlQuePidio,
} from "./aviso-al-que-pidio";

// 10 a. m. de Bogotá (15:00 UTC) y 11 p. m. de Bogotá (04:00 UTC del día siguiente).
const DIA = new Date("2026-12-10T15:00:00Z");
const NOCHE = new Date("2026-12-11T04:00:00Z");
const SIETE_AM = new Date("2026-12-11T12:00:00Z");

const subida = (extra: Record<string, unknown> = {}) => ({
  subida: {
    commit: "abc1234",
    version: "v1.2.3",
    resumenTres: { hizo: "Se arregló el botón de guardar en la cotización", ahora: "Abre una cotización y pulsa Guardar", revisar: "Mira que quede en la lista" },
    ...extra,
  },
});

const tarjeta = (cambios: Partial<TarjetaParaAvisarAlQuePidio> = {}): TarjetaParaAvisarAlQuePidio => ({
  id: "t1",
  numero: 901,
  titulo: "Arreglar el botón de guardar",
  estado: "HECHO",
  pedidaPor: "u_ana",
  pedidaPorNombre: "Ana Gómez",
  resultado: subida(),
  actualizadaEn: new Date("2026-12-10T14:00:00Z"),
  ...cambios,
});

const destinos: DestinosDelNegocio = {
  personas: [
    { userId: "u_ana", nombre: "Ana Gómez", numero: "3001112222" },
    { userId: "u_sin", nombre: "Sin Número", numero: null },
  ],
  numeroDeAlexander: "573009998888",
};

/* ------------------------------------------------------------------ las reglas */

test("HECHO con la versión sirviendo da 'listo'", () => {
  assert.equal(debeAvisar(tarjeta(), DIA), "listo");
  // Con vigilancia terminada bien también.
  assert.equal(debeAvisar(tarjeta({ resultado: subida({ vigilancia: { zona: "CHATS", minutos: 30, ok: true } }) }), DIA), "listo");
});

test("HECHO sin versión, o con la vigilancia mal, no da nada", () => {
  assert.equal(debeAvisar(tarjeta({ resultado: { subida: { commit: "abc" } } }), DIA), null);
  assert.equal(debeAvisar(tarjeta({ resultado: null }), DIA), null);
  assert.equal(debeAvisar(tarjeta({ resultado: subida({ vigilancia: { zona: "CHATS", minutos: 12, ok: false } }) }), DIA), null);
});

test("ERROR y FALLIDO dan 'problema'; los demás estados y sin pedidaPor, nada", () => {
  assert.equal(debeAvisar(tarjeta({ estado: "ERROR", resultado: null }), DIA), "problema");
  assert.equal(debeAvisar(tarjeta({ estado: "FALLIDO", resultado: null }), DIA), "problema");
  for (const estado of ["EN_CURSO", "SUBIENDO", "APROBADO", "POR_REVISAR"]) assert.equal(debeAvisar(tarjeta({ estado }), DIA), null);
  assert.equal(debeAvisar(tarjeta({ pedidaPor: null }), DIA), null);
});

test("el texto de 'listo' es el formato exacto de 4 líneas, sin etiquetas ni dos puntos", () => {
  const t = tarjeta({ numero: 1174, resultado: subida({ resumenTres: { hizo: "otra cosa", ahora: "Ya puedes mandar a fabricar combos sin proveedora.", revisar: "En la orden eliges la proveedora y escribes su precio." } }) });
  const texto = textoDelAvisoAlQuePidio("listo", t, "Ana");
  assert.equal(texto, "👩‍💻 *TECNICO*\nT-1174\nYa puedes mandar a fabricar combos sin proveedora. En la orden eliges la proveedora y escribes su precio.\n✅ Exitoso");
  for (const prohibido of ["Hola", "http", "Para probarlo", "Responde", ":"]) assert.ok(!texto.includes(prohibido), prohibido);
});

test("la línea 3 cae a 'hizo' y luego al título; si es larga sale en una sola línea y recortada", () => {
  const solo = textoDelAvisoAlQuePidio("listo", tarjeta({ resultado: subida({ resumenTres: { hizo: "Se arregló X" } }) }), null);
  assert.equal(solo.split("\n")[2], "Se arregló X");
  const sinResumen = textoDelAvisoAlQuePidio("listo", tarjeta({ resultado: { subida: { version: "v1" } } }), null);
  assert.equal(sinResumen.split("\n")[2], "Arreglar el botón de guardar");
  const largo = textoDelAvisoAlQuePidio("listo", tarjeta({ resultado: subida({ resumenTres: { ahora: "x".repeat(300), revisar: "y\nz" } }) }), null);
  const lineas = largo.split("\n");
  assert.equal(lineas.length, 4);
  assert.ok(lineas[2].length <= 220 && lineas[2].endsWith("…"));
});

test("el texto de 'problema' lleva las mismas 4 líneas y termina en que ya lo están revisando", () => {
  const texto = textoDelAvisoAlQuePidio("problema", tarjeta({ estado: "ERROR" }), "Ana");
  assert.equal(texto, "👩‍💻 *TECNICO*\nT-901\nAbre una cotización y pulsa Guardar Mira que quede en la lista\n❌ Falló, ya lo estamos revisando");
});

test("un número de cliente, un usuario que no es del Equipo o sin número no recibe nada", () => {
  assert.equal(destinoDelAviso("573157778888", destinos), null);
  assert.equal(destinoDelAviso("u_desconocido", destinos), null);
  assert.equal(destinoDelAviso("u_sin", destinos), null);
  assert.equal(destinoDelAviso(null, destinos), null);
  assert.equal(destinoDelAviso("u_ana", destinos)?.numero, "573001112222");
});

test("ALEXANDER y AGENTE van al número de Alexander; sin ese número, a nadie", () => {
  assert.equal(destinoDelAviso("ALEXANDER", destinos)?.numero, "573009998888");
  assert.equal(destinoDelAviso("AGENTE", destinos)?.numero, "573009998888");
  assert.equal(destinoDelAviso("AGENTE", { ...destinos, numeroDeAlexander: null }), null);
});

test("no hay un segundo aviso para la misma tarjeta y motivo", () => {
  const fila: FilaDeAviso = { id: "f1", tarjetaId: "t1", motivo: "listo", estado: "ENVIADO", intentos: 1, enviadoEn: DIA };
  assert.deepEqual(calcularAcciones([tarjeta()], [fila], DIA), []);
  // Una fila PENDIENTE es un reintento, no un aviso nuevo.
  const pendiente = calcularAcciones([tarjeta()], [{ ...fila, estado: "PENDIENTE", enviadoEn: null }], DIA);
  assert.equal(pendiente.length, 1);
});

test("recordatorios: 24 h, 72 h y a los 7 días 'confirmada' (nada si ya se confirmó)", () => {
  const enviado = (horas: number): FilaDeAviso => ({ id: "f1", tarjetaId: "t1", motivo: "listo", estado: "ENVIADO", intentos: 1, enviadoEn: new Date(DIA.getTime() - horas * 3_600_000) });
  const t = tarjeta({ actualizadaEn: new Date(DIA.getTime() - 3_600_000) });
  const tipos = (horas: number, extra: FilaDeAviso[] = []) => calcularAcciones([t], [enviado(horas), ...extra], DIA).map((a) => (a.tipo === "avisar" ? a.motivo : a.tipo));
  assert.deepEqual(tipos(5), []);
  assert.deepEqual(tipos(25), ["recordatorio24"]);
  assert.deepEqual(tipos(73), ["recordatorio72"]);
  assert.deepEqual(tipos(24 * 7 + 1), ["confirmar_sin_respuesta"]);
  const confirmada: FilaDeAviso = { id: "f2", tarjetaId: "t1", motivo: "confirmada", estado: "ENVIADO", intentos: 0, enviadoEn: null };
  assert.deepEqual(tipos(73, [confirmada]), []);
  const yaRecordado: FilaDeAviso = { id: "f3", tarjetaId: "t1", motivo: "recordatorio24", estado: "ENVIADO", intentos: 1, enviadoEn: DIA };
  assert.deepEqual(tipos(25, [yaRecordado]), []);
});

/* ------------------------------------------------------------------ el revisor con una base falsa */

const mundo = {
  prendido: true,
  base: null as string | null,
  tarjetas: [] as TarjetaParaAvisarAlQuePidio[],
  filas: [] as (FilaDeAviso & { workspaceId: string; detalle?: string | null })[],
  enviados: [] as { numero: string; texto: string }[],
  alAlexander: [] as string[],
  alertas: [] as string[],
  historial: [] as string[],
  marcadas: 0,
  falla: false,
};

const falsas: DependenciasDelAviso = {
  prendido: async () => mundo.prendido,
  leerBase: async () => mundo.base,
  guardarBase: async (_ws, valor) => {
    mundo.base = valor;
  },
  marcarComoAvisadas: async () => {
    mundo.marcadas += 1;
    return 0;
  },
  tarjetas: async () => mundo.tarjetas,
  filas: async () => mundo.filas.map((fila) => ({ ...fila })),
  crearFila: async (datos) => {
    if (mundo.filas.some((fila) => fila.tarjetaId === datos.tarjetaId && fila.motivo === datos.motivo)) return null;
    const fila = { id: `f${mundo.filas.length + 1}`, workspaceId: datos.workspaceId, tarjetaId: datos.tarjetaId, motivo: datos.motivo, estado: datos.estado, intentos: datos.intentos, enviadoEn: null };
    mundo.filas.push(fila);
    return { id: fila.id };
  },
  tomarFila: async (fila) => {
    const real = mundo.filas.find((una) => una.id === fila.id);
    if (!real || real.estado !== "PENDIENTE" || real.intentos !== fila.intentos) return false;
    real.intentos += 1;
    return true;
  },
  actualizarFila: async (id, datos) => {
    const fila = mundo.filas.find((una) => una.id === id);
    if (fila) Object.assign(fila, { estado: datos.estado, detalle: datos.detalle, ...(datos.enviadoEn ? { enviadoEn: datos.enviadoEn } : {}) });
  },
  destinos: async () => destinos,
  enviar: async (_ws, numero, texto) => {
    if (mundo.falla) return { salio: false, motivo: "la línea Admin no pudo enviar el mensaje" };
    mundo.enviados.push({ numero, texto });
    return { salio: true, motivo: null };
  },
  avisarAAlexander: async (_ws, texto) => {
    mundo.alAlexander.push(texto);
  },
  dejarAlerta: async (_ws, _tarjeta, texto) => {
    mundo.alertas.push(texto);
  },
  anotarEnHistorial: async (_id, nota) => {
    mundo.historial.push(nota);
  },
};

beforeEach(() => {
  Object.assign(mundo, { prendido: true, base: "listo", tarjetas: [tarjeta()], filas: [], enviados: [], alAlexander: [], alertas: [], historial: [], marcadas: 0, falla: false });
});

test("con el interruptor apagado no sale ningún envío", async () => {
  mundo.prendido = false;
  const resultado = await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(resultado.enviados, 0);
  assert.equal(mundo.enviados.length, 0);
  assert.equal(mundo.filas.length, 0);
  assert.equal(mundo.base, null);
});

test("la primera vuelta con el interruptor prendido solo marca lo anterior: no sale una ola", async () => {
  mundo.base = null;
  const resultado = await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(resultado.enviados, 0);
  assert.equal(mundo.enviados.length, 0);
  assert.equal(mundo.marcadas, 1);
  assert.ok(mundo.base);
});

test("HECHO con versión: sale 'listo' por la línea Admin a la persona y no se repite", async () => {
  const primera = await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(primera.enviados, 1);
  assert.equal(mundo.enviados[0].numero, "573001112222");
  assert.match(mundo.enviados[0].texto, /T-901/);
  assert.equal(mundo.filas[0].motivo, "listo");
  assert.equal(mundo.filas[0].estado, "ENVIADO");
  const segunda = await revisarAvisoAlQuePidioDelNegocio("ws1", new Date(DIA.getTime() + 60_000), falsas);
  assert.equal(segunda.enviados, 0);
  assert.equal(mundo.enviados.length, 1);
});

test("de noche espera sin anotar nada y a las 7 a. m. sale", async () => {
  const noche = await revisarAvisoAlQuePidioDelNegocio("ws1", NOCHE, falsas);
  assert.equal(noche.enviados, 0);
  assert.equal(mundo.filas.length, 0);
  const manana = await revisarAvisoAlQuePidioDelNegocio("ws1", SIETE_AM, falsas);
  assert.equal(manana.enviados, 1);
});

test("ERROR y FALLIDO mandan 'problema'", async () => {
  mundo.tarjetas = [tarjeta({ id: "t2", numero: 902, estado: "ERROR", resultado: null }), tarjeta({ id: "t3", numero: 903, estado: "FALLIDO", resultado: null })];
  const resultado = await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(resultado.enviados, 2);
  assert.ok(mundo.enviados.every((envio) => /❌ Falló, ya lo estamos revisando$/.test(envio.texto)));
  assert.deepEqual(mundo.filas.map((fila) => fila.motivo), ["problema", "problema"]);
});

test("un número de cliente no recibe nada: no se envía y no se reintenta", async () => {
  mundo.tarjetas = [tarjeta({ pedidaPor: "573157778888" })];
  await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  await revisarAvisoAlQuePidioDelNegocio("ws1", new Date(DIA.getTime() + 60_000), falsas);
  assert.equal(mundo.enviados.length, 0);
  assert.equal(mundo.filas[0].estado, "FALLIDO");
});

test("AGENTE sale al número de Alexander", async () => {
  mundo.tarjetas = [tarjeta({ pedidaPor: "AGENTE", pedidaPorNombre: "Agente" })];
  await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(mundo.enviados[0].numero, "573009998888");
});

test("si falla 3 veces: FALLIDO, aviso a Alexander y alerta en la campanita", async () => {
  mundo.falla = true;
  for (let i = 0; i < 3; i += 1) await revisarAvisoAlQuePidioDelNegocio("ws1", new Date(DIA.getTime() + i * 60_000), falsas);
  assert.equal(mundo.filas[0].estado, "FALLIDO");
  assert.equal(mundo.filas[0].intentos, 3);
  assert.equal(mundo.alAlexander.length, 1);
  assert.match(mundo.alAlexander[0], /no se pudo avisar a Ana/);
  assert.equal(mundo.alertas.length, 1);
  // Una cuarta vuelta no vuelve a intentar.
  await revisarAvisoAlQuePidioDelNegocio("ws1", new Date(DIA.getTime() + 4 * 60_000), falsas);
  assert.equal(mundo.alAlexander.length, 1);
});

test("a los 7 días sin respuesta se crea 'confirmada' y queda en el historial, sin mandar nada", async () => {
  mundo.filas = [{ id: "f1", workspaceId: "ws1", tarjetaId: "t1", motivo: "listo", estado: "ENVIADO", intentos: 1, enviadoEn: new Date(DIA.getTime() - 8 * 24 * 3_600_000) }];
  mundo.tarjetas = [tarjeta({ actualizadaEn: new Date(DIA.getTime() - 3_600_000) })];
  const resultado = await revisarAvisoAlQuePidioDelNegocio("ws1", DIA, falsas);
  assert.equal(resultado.enviados, 0);
  assert.ok(mundo.filas.some((fila) => fila.motivo === "confirmada"));
  assert.deepEqual(mundo.historial, ["confirmada sin respuesta"]);
});
