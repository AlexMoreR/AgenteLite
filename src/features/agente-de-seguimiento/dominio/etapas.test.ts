import assert from "node:assert/strict";
import { test } from "node:test";

import { CANDADOS } from "@/features/seguimientos/dominio/instrucciones-de-seguimiento";

import { armarPedidoDelAgente, separarMarcaDeFoto } from "./pedido-del-agente";
import { bloqueDeInstrucciones, erroresDeLasInstrucciones, INSTRUCCIONES_MAXIMAS } from "./instrucciones";
import {
  etapaDelChat,
  etapaPorReglas,
  hayCotizacionODatos,
  leerEtapaDeLaIA,
  pedidoDeEtapa,
  respondioDespuesDeLaBienvenida,
  type LineaDelChat,
} from "./etapas";
import { guardadoInicial, nuevaVersionDelAjuste, valorDeLaVersion } from "./ajustes-versionados";
import {
  TIEMPOS_INICIALES,
  armarTiempos,
  codigoDelToque,
  descifrarToque,
  erroresDeLosEditables,
  erroresDeLosTiempos,
  etiquetaDelTiempo,
  etiquetaDelToque,
  leerTiemposCrudos,
  mismosTiempos,
  normalizarTiempos,
  separarTiempos,
  textoDeLosTiempos,
  type TiemposEditables,
  type TiemposPorEtapa,
} from "./tiempos";

const n = (texto: string): LineaDelChat => ({ de: "negocio", texto });
const c = (texto: string): LineaDelChat => ({ de: "cliente", texto });

// Los tres casos de ejemplo de la tarjeta.
const SOLO_BIENVENIDA: LineaDelChat[] = [c("Hola, vi su anuncio"), n("¡Hola! Bienvenida, ¿en qué te ayudo?")];
const CONVERSO_Y_SE_CALLO: LineaDelChat[] = [
  c("Hola, vi su anuncio"),
  n("¡Hola! Bienvenida, ¿en qué te ayudo?"),
  c("¿Cuánto vale la camilla? ¿Envían a Pasto?"),
  n("Vale $450.000 y sí enviamos a Pasto."),
];
const COTIZACION_ENVIADA: LineaDelChat[] = [
  c("Hola, vi su anuncio"),
  n("¡Hola! Bienvenida, ¿en qué te ayudo?"),
  c("Quiero la camilla, mi nombre es Ana y mi dirección es calle 5 # 3-2"),
  n("Listo Ana, esta es tu cotización: total $450.000"),
];

test("etapa 1: la clienta no contestó la bienvenida", () => {
  assert.equal(respondioDespuesDeLaBienvenida(SOLO_BIENVENIDA), false);
  assert.equal(etapaPorReglas(SOLO_BIENVENIDA), 1);
  assert.equal(etapaPorReglas([c("Hola")]), 1);
  assert.equal(etapaPorReglas([]), 1);
});

test("etapa 2: conversó y se calló, sin cotización", () => {
  assert.equal(respondioDespuesDeLaBienvenida(CONVERSO_Y_SE_CALLO), true);
  assert.equal(hayCotizacionODatos(CONVERSO_Y_SE_CALLO), false);
  assert.equal(etapaPorReglas(CONVERSO_Y_SE_CALLO), 2);
});

test("etapa 3: dio sus datos o ya tiene la cotización", () => {
  assert.equal(hayCotizacionODatos(COTIZACION_ENVIADA), true);
  assert.equal(etapaPorReglas(COTIZACION_ENVIADA), 3);
  const soloCotizacion = [...CONVERSO_Y_SE_CALLO, n("Te dejo la cotización de la camilla")];
  assert.equal(etapaPorReglas(soloCotizacion), 3);
});

test("la IA decide entre 2 y 3, pero los hechos ganan: sin respuesta a la bienvenida siempre es la 1", () => {
  assert.equal(etapaDelChat(CONVERSO_Y_SE_CALLO, "3"), 3);
  assert.equal(etapaDelChat(COTIZACION_ENVIADA, "Etapa 2"), 2);
  assert.equal(etapaDelChat(SOLO_BIENVENIDA, "3"), 1);
  // Contestó la bienvenida: la IA no la manda de vuelta a la 1.
  assert.equal(etapaDelChat(CONVERSO_Y_SE_CALLO, "1"), 2);
  // Sin IA o con una respuesta rara: las reglas.
  assert.equal(etapaDelChat(COTIZACION_ENVIADA, null), 3);
  assert.equal(etapaDelChat(CONVERSO_Y_SE_CALLO, "no sé"), 2);
});

test("lo que lee la IA: el chat completo y pide solo 1, 2 o 3", () => {
  const pedido = pedidoDeEtapa(CONVERSO_Y_SE_CALLO);
  assert.match(pedido.sistema, /SOLO el número/);
  assert.match(pedido.contexto, /Clienta: ¿Cuánto vale la camilla\? ¿Envían a Pasto\?/);
  assert.match(pedido.contexto, /Negocio: Vale \$450\.000/);
  assert.equal(leerEtapaDeLaIA(" 2 "), 2);
  assert.equal(leerEtapaDeLaIA("x"), null);
  assert.equal(leerEtapaDeLaIA(null), null);
});

test("las instrucciones del dueño entran al pedido antes de las reglas fijas", () => {
  const bloque = bloqueDeInstrucciones("  Háblale de tú, corto, con un emoji.  ");
  assert.ok(bloque);
  assert.match(bloque, /INSTRUCCIONES DEL DUEÑO/);
  assert.match(bloque, /Háblale de tú, corto, con un emoji\./);
  assert.match(bloque, /mandan sobre todo lo demás/);
  assert.equal(bloqueDeInstrucciones("   "), null);
  assert.equal(bloqueDeInstrucciones(null), null);
  assert.deepEqual(erroresDeLasInstrucciones("a".repeat(INSTRUCCIONES_MAXIMAS)), []);
  assert.equal(erroresDeLasInstrucciones("a".repeat(INSTRUCCIONES_MAXIMAS + 1)).length, 1);
});

test("con instrucciones del dueño el redactor no recibe el texto global: solo formato y el candado de no inventar", () => {
  const pedido = armarPedidoDelAgente({
    lineas: [
      { de: "cliente", texto: "¿Envían a Pasto?", en: new Date("2026-12-12T15:00:00Z") },
      { de: "negocio", texto: "Sí, enviamos.", en: new Date("2026-12-12T15:01:00Z") },
    ],
    producto: "Camilla",
    paso: 1,
    yaEnviados: [],
    datosDelLibro: null,
    soloMandoElAnuncio: false,
    etapa: 2,
    instruccionesDelAgente: "Háblale de tú y dile siempre el nombre del producto.",
    puedeMandarFoto: true,
  });
  const lugarDeLasInstrucciones = pedido.instrucciones.indexOf("dile siempre el nombre del producto");
  assert.ok(lugarDeLasInstrucciones >= 0);
  assert.ok(pedido.instrucciones.indexOf("ÚNICO CANDADO") > lugarDeLasInstrucciones, "el candado va después de las instrucciones");
  // Los candados del texto global no van (solo se parece el de "responde solo con el texto").
  assert.doesNotMatch(pedido.instrucciones, /No hables del envío|SU PROYECTO|ya lo pagó|ya pagó/);
  assert.match(pedido.instrucciones, /ETAPA 2 · Conversó y se calló/);
  assert.match(pedido.instrucciones, /\[FOTO\]/);
  assert.match(pedido.contexto, /ETAPA DEL CHAT: 2/);
  assert.match(pedido.contexto, /¿Envían a Pasto\?/);

  const sinNada = armarPedidoDelAgente({
    lineas: [],
    producto: null,
    paso: 1,
    yaEnviados: [],
    datosDelLibro: null,
    soloMandoElAnuncio: false,
    etapa: 3,
    instruccionesDelAgente: "",
    puedeMandarFoto: false,
  });
  assert.doesNotMatch(sinNada.instrucciones, /INSTRUCCIONES DEL DUEÑO/);
  assert.doesNotMatch(sinNada.instrucciones, /\[FOTO\]/);
  assert.match(sinNada.instrucciones, /ETAPA 3/);
});

test("la marca de foto se separa del texto", () => {
  assert.deepEqual(separarMarcaDeFoto("[FOTO] Mira, la camilla"), { foto: true, texto: "Mira, la camilla" });
  assert.deepEqual(separarMarcaDeFoto("[foto]"), { foto: true, texto: "" });
  assert.deepEqual(separarMarcaDeFoto("Hola, ¿pudiste ver lo del envío?"), { foto: false, texto: "Hola, ¿pudiste ver lo del envío?" });
});

test("tiempos iniciales: los del pedido y sin errores", () => {
  assert.deepEqual(erroresDeLosTiempos(TIEMPOS_INICIALES), []);
  assert.equal(
    textoDeLosTiempos(TIEMPOS_INICIALES),
    [
      "Primer seguimiento: 15 min si solo recibió la bienvenida; 15 min si venía conversando con la asesora (también con cotización)",
      "Después (igual para todas): 1 h, 3 días, 7 días",
      "Pasa a Perdido a los 8 días",
    ].join("\n"),
  );
  const escalera = [{ valor: 15, unidad: "min" }, { valor: 1, unidad: "h" }, { valor: 3, unidad: "d" }, { valor: 7, unidad: "d" }];
  assert.deepEqual(TIEMPOS_INICIALES.etapas[1], escalera);
  assert.deepEqual(TIEMPOS_INICIALES.etapas[2], escalera);
  assert.deepEqual(TIEMPOS_INICIALES.etapas[3], TIEMPOS_INICIALES.etapas[2]);
});

test("tiempos guardados antes (una sola lista): el 1.º es de bienvenida y el 2.º, si es de menos de un día, de conversando", () => {
  const lista = [
    { valor: 15, unidad: "min" as const },
    { valor: 1, unidad: "h" as const },
    { valor: 1, unidad: "d" as const },
    { valor: 3, unidad: "d" as const },
    { valor: 5, unidad: "d" as const },
  ];
  const viejo = leerTiemposCrudos({ etapas: { 1: lista, 2: lista, 3: lista }, perdidoDias: 7 }) as TiemposPorEtapa;
  assert.deepEqual(separarTiempos(viejo), {
    primeroBienvenida: { valor: 15, unidad: "min" },
    primeroConversando: { valor: 1, unidad: "h" },
    despues: lista.slice(2),
    perdidoDias: 7,
  });
  assert.deepEqual(normalizarTiempos(viejo).etapas[1].map(etiquetaDelTiempo), ["15 min", "1 día", "3 días", "5 días"]);
  assert.deepEqual(normalizarTiempos(viejo).etapas[2].map(etiquetaDelTiempo), ["1 h", "1 día", "3 días", "5 días"]);
  // Si el 2.º ya es de días, los dos grupos empiezan con el 1.º.
  const sinCorto = [lista[0], lista[2]];
  const otro = separarTiempos({ etapas: { 1: sinCorto, 2: sinCorto, 3: sinCorto }, perdidoDias: 7 });
  assert.deepEqual([otro?.primeroBienvenida, otro?.primeroConversando, otro?.despues], [lista[0], lista[0], [lista[2]]]);
});

test("tiempos: validación, orden y lectura de lo guardado", () => {
  const sinTiempos: TiemposPorEtapa = { ...TIEMPOS_INICIALES, etapas: { ...TIEMPOS_INICIALES.etapas, 1: [] } };
  assert.equal(erroresDeLosTiempos(sinTiempos).length, 1);
  assert.equal(erroresDeLosTiempos({ ...TIEMPOS_INICIALES, perdidoDias: 0 }).length > 0, true);
  const base = separarTiempos(TIEMPOS_INICIALES) as TiemposEditables;
  // 10 días no cabe antes de Perdido a los 7.
  assert.equal(erroresDeLosEditables({ ...base, despues: [{ valor: 10, unidad: "d" }] }).length, 1);
  assert.equal(erroresDeLosEditables({ ...base, primeroConversando: { valor: 1.5, unidad: "h" } }).length, 1);
  // Lo de después tiene que ir después de los dos primeros.
  assert.equal(erroresDeLosEditables({ ...base, despues: [{ valor: 10, unidad: "min" }, { valor: 1, unidad: "d" }] }).length, 1);
  assert.equal(erroresDeLosEditables({ ...base, despues: [] }).length, 0);

  const armado = armarTiempos({ ...base, despues: [{ valor: 3, unidad: "d" }, { valor: 1, unidad: "d" }, { valor: 24, unidad: "h" }] });
  assert.deepEqual(armado.etapas[1], [{ valor: 15, unidad: "min" }, { valor: 1, unidad: "d" }, { valor: 3, unidad: "d" }]);
  assert.deepEqual(separarTiempos(armado), { ...base, despues: [{ valor: 1, unidad: "d" }, { valor: 3, unidad: "d" }] });
  assert.equal(mismosTiempos(TIEMPOS_INICIALES, JSON.parse(JSON.stringify(TIEMPOS_INICIALES))), true);
  assert.deepEqual(leerTiemposCrudos(JSON.parse(JSON.stringify(TIEMPOS_INICIALES))), TIEMPOS_INICIALES);
  assert.equal(leerTiemposCrudos({ etapas: { 1: [] }, perdidoDias: 7 }), null);
  assert.equal(leerTiemposCrudos("basura"), null);
});

test("código del toque: etapa * 10 + posición, y los viejos se siguen leyendo", () => {
  assert.equal(codigoDelToque(2, 3), 23);
  assert.deepEqual(descifrarToque(23), { etapa: 2, posicion: 3 });
  assert.equal(descifrarToque(7), null);
  assert.equal(etiquetaDelToque(12), "Etapa 1 · toque 2");
  assert.equal(etiquetaDelToque(0), "1 hora");
  assert.equal(etiquetaDelToque(7), "Día 7");
});

test("versión, historial y deshacer de los ajustes", () => {
  const ahora = new Date("2026-12-13T12:00:00.000Z");
  const v0 = guardadoInicial("");
  const uno = nuevaVersionDelAjuste({ actual: v0, valorNuevo: "A", historial: [], quien: "Alexander", resumen: "primero", ahora });
  const dos = nuevaVersionDelAjuste({ actual: uno.guardado, valorNuevo: "B", historial: uno.historial, quien: "Alexander", resumen: "segundo", ahora });
  assert.equal(dos.guardado.version, 2);
  assert.equal(dos.historial[0].anterior, 1);
  const base = { actual: dos.guardado, historial: dos.historial, inicial: "" };
  assert.equal(valorDeLaVersion({ ...base, version: 2 }), "B");
  assert.equal(valorDeLaVersion({ ...base, version: 1 }), "A");
  assert.equal(valorDeLaVersion({ ...base, version: 0 }), "");
  assert.equal(valorDeLaVersion({ ...base, version: 9 }), null);
});
