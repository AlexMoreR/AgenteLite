// Pruebas del evento de conversión para Meta (src/features/pauta/dominio/evento-de-conversion.ts).
// Con datos de prueba, sin red ni base. Correr: npm run test:conversiones-meta
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { cargar, RAIZ } from "./supervisor-cargar.mjs";

const c = cargar("src/features/pauta/dominio/evento-de-conversion.ts");
let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const AHORA = new Date("2026-11-15T12:00:00Z");
const haceDias = (dias) => new Date(AHORA.getTime() - dias * 24 * 60 * 60 * 1000);
const base = (cambios = {}) => ({
  cuando: haceDias(1),
  tieneTelefono: true,
  ctwaClid: "ARclid123",
  monto: 1_250_000,
  modo: "ACTIVO",
  yaEnviado: null,
  ahora: AHORA,
  ...cambios,
});

prueba("el teléfono se cifra (SHA-256 con 57) y nunca va en claro", () => {
  const esperado = createHash("sha256").update("573001234567").digest("hex");
  assert.equal(c.hashTelefono("300 123 4567"), esperado);
  assert.equal(c.hashTelefono("+57 300 123 4567"), esperado);
  assert.equal(c.hashTelefono("573001234567"), esperado);
  for (const malo of [null, undefined, "", "abc", "123"]) assert.equal(c.hashTelefono(malo), null, String(malo));
});

prueba("el evento Purchase lleva el teléfono cifrado, el valor total en COP y la fecha; con anuncio, sus datos", () => {
  const cuando = new Date("2026-11-14T15:30:45.900Z");
  const anuncio = { ctwaClid: "ARclid123", anuncioId: "AD1", anuncioNombre: "Camillas", conjuntoId: "AS1", campanaId: "C1", campanaNombre: "Combo" };
  const ev = c.armarEventoPurchase({ idDeVenta: "V-77", cuando, valor: 1_250_000, telefono: "3001234567", anuncio, wabaId: "WABA9" });
  assert.deepEqual(ev, {
    event_name: "Purchase",
    event_time: Math.floor(cuando.getTime() / 1000),
    action_source: "business_messaging",
    messaging_channel: "whatsapp",
    event_id: "V-77",
    user_data: { ph: [c.hashTelefono("3001234567")], whatsapp_business_account_id: "WABA9", ctwa_clid: "ARclid123" },
    custom_data: { currency: "COP", value: 1_250_000, ad_id: "AD1", ad_name: "Camillas", adset_id: "AS1", campaign_id: "C1", campaign_name: "Combo" },
  });
  assert.equal(Number.isInteger(ev.event_time), true, "segundos, no milisegundos");
  assert.ok(!JSON.stringify(ev).includes("3001234567"), "el número en claro no viaja");
});

prueba("sin anuncio: solo teléfono cifrado y valor, como chat (sin clid ni campaña)", () => {
  const ev = c.armarEventoPurchase({ idDeVenta: "V-1", cuando: haceDias(1), valor: 100, telefono: "3001234567", anuncio: null, wabaId: "W" });
  assert.equal(ev.action_source, "chat");
  assert.ok(!("messaging_channel" in ev));
  assert.deepEqual(Object.keys(ev.user_data), ["ph"]);
  assert.deepEqual(ev.custom_data, { currency: "COP", value: 100 });
});

prueba("con teléfono o clid, monto y menos de 7 días: se manda (PRUEBA y ACTIVO)", () => {
  assert.deepEqual(c.decidirEnvio(base()), { mandar: true });
  assert.deepEqual(c.decidirEnvio(base({ modo: "PRUEBA" })), { mandar: true });
  assert.deepEqual(c.decidirEnvio(base({ ctwaClid: null })), { mandar: true }, "solo teléfono");
  assert.deepEqual(c.decidirEnvio(base({ tieneTelefono: false })), { mandar: true }, "solo clid");
  assert.deepEqual(c.decidirEnvio(base({ cuando: haceDias(6.9) })), { mandar: true });
});

prueba("no se manda: apagado, sin contacto, sin monto o más de 7 días", () => {
  assert.deepEqual(c.decidirEnvio(base({ modo: "APAGADO" })), { mandar: false, motivo: "APAGADO" });
  assert.deepEqual(c.decidirEnvio(base({ tieneTelefono: false, ctwaClid: " " })), { mandar: false, motivo: "SIN_CONTACTO" });
  for (const monto of [null, undefined, 0, -5, NaN, "1000", Infinity]) {
    assert.deepEqual(c.decidirEnvio(base({ monto })), { mandar: false, motivo: "SIN_MONTO" }, String(monto));
  }
  assert.deepEqual(c.decidirEnvio(base({ cuando: haceDias(7.01) })), { mandar: false, motivo: "MUY_VIEJA" });
  assert.deepEqual(c.decidirEnvio(base({ cuando: new Date("no-fecha") })), { mandar: false, motivo: "MUY_VIEJA" });
});

prueba("ya enviado o ERROR con 3 intentos: no se manda; ERROR con menos o SIN_MONTO: se reintenta", () => {
  assert.equal(c.MAX_INTENTOS, 3);
  assert.deepEqual(c.decidirEnvio(base({ yaEnviado: { estado: "ENVIADO", intentos: 1 } })), { mandar: false, motivo: "YA_ENVIADO" });
  assert.deepEqual(c.decidirEnvio(base({ yaEnviado: { estado: "ERROR", intentos: 3 } })), { mandar: false, motivo: "YA_ENVIADO" });
  assert.deepEqual(c.decidirEnvio(base({ yaEnviado: { estado: "ERROR", intentos: 2 } })), { mandar: true });
  assert.deepEqual(c.decidirEnvio(base({ yaEnviado: { estado: "SIN_MONTO", intentos: 0 } })), { mandar: true });
});

prueba("regla del dueño: primer abono manda el TOTAL; el segundo abono, cancelada o contraentrega sin despachar no", () => {
  const ventas = [
    { codigo: "V1", total: 2_000_000, telefono: "3001112222", cotizacion: "COT-1" },
    { codigo: "V2", total: 900_000, telefono: "3003334444" },
    { codigo: "V3", total: 500_000, telefono: "3005556666", contraentrega: true },
    { codigo: "V4", total: 700_000, telefono: "3007778888", estado: "CANCELADA" },
  ];
  const abonos = [
    { id: 1, fecha: "2026-11-14T10:00:00Z", es_primer_abono: true, venta_codigo: "V1", monto: 100_000 },
    { id: 2, fecha: "2026-11-14T11:00:00Z", es_primer_abono: false, venta_codigo: "V2" },
    { id: 3, fecha: "2026-11-14T12:00:00Z", es_primer_abono: true, venta_codigo: "V3" },
    { id: 4, fecha: "2026-11-14T12:00:00Z", es_primer_abono: true, venta_codigo: "V4" },
    { id: 5, fecha: "2026-11-14T12:00:00Z", es_primer_abono: true, venta_codigo: "V9", venta_cancelada: true },
  ];
  const r = c.comprasDeGestion(abonos, ventas, AHORA);
  assert.deepEqual(r.map((x) => [x.codigo, x.total, x.motivo, x.telefono]), [["V1", 2_000_000, "PRIMER_ABONO", "3001112222"]]);
  assert.equal(r[0].cuando.toISOString(), "2026-11-14T10:00:00.000Z");
  assert.equal(r[0].cotizacion, "COT-1");
});

prueba("contraentrega: solo al despachar (por fecha o por estado), y cancelada no", () => {
  const ventas = [
    { codigo: "C1", total: 500_000, telefono: "3001", contraentrega: true },
    { codigo: "C2", total: 600_000, telefono: "3002", forma_pago: "Contraentrega", fecha_despacho: "2026-11-13T09:00:00Z" },
    { codigo: "C3", total: 700_000, telefono: "3003", contraentrega: true, estado: "DESPACHADA", updated_at: "2026-11-14T08:00:00Z" },
    { codigo: "C5", total: 700_000, telefono: "3006", contraentrega: true, estado: "DESPACHADA" },
    { codigo: "C4", total: 800_000, telefono: "3004", contraentrega: true, fecha_despacho: "2026-11-13T09:00:00Z", estado: "CANCELADA" },
    { codigo: "N1", total: 100_000, telefono: "3005", fecha_despacho: "2026-11-13T09:00:00Z" },
  ];
  const r = c.comprasDeGestion([], ventas, AHORA);
  assert.deepEqual(r.map((x) => [x.codigo, x.total, x.motivo]), [["C2", 600_000, "DESPACHO_CONTRAENTREGA"], ["C3", 700_000, "DESPACHO_CONTRAENTREGA"]]);
  assert.equal(r[0].cuando.toISOString(), "2026-11-13T09:00:00.000Z");
  assert.equal(r[1].cuando.toISOString(), "2026-11-14T08:00:00.000Z", "sin fecha de despacho se usa la última vez que cambió");
  assert.ok(!r.some((x) => x.codigo === "C5"), "despachada sin ninguna fecha: no se avisa");
});

prueba("test_event_code solo va en PRUEBA", () => {
  const ev = c.armarEventoPurchase({ idDeVenta: "vp1", cuando: haceDias(1), valor: 10, telefono: "3001234567", anuncio: { ctwaClid: "x" }, wabaId: "w" });
  assert.deepEqual(c.armarCuerpo([ev], "PRUEBA", "TEST123"), { data: [ev], test_event_code: "TEST123" });
  assert.deepEqual(c.armarCuerpo([ev], "ACTIVO", "TEST123"), { data: [ev] });
  assert.deepEqual(c.armarCuerpo([ev], "APAGADO", "TEST123"), { data: [ev] });
  assert.ok(!("test_event_code" in c.armarCuerpo([ev], "PRUEBA", "")));
  assert.ok(!("test_event_code" in c.armarCuerpo([ev], "PRUEBA", null)));
});

prueba("un modo desconocido da APAGADO", () => {
  assert.equal(c.leerModo("PRUEBA"), "PRUEBA");
  assert.equal(c.leerModo(" activo "), "ACTIVO");
  assert.equal(c.leerModo("APAGADO"), "APAGADO");
  for (const valor of [undefined, null, "", "PRENDIDO", "si", 1, true, {}, []]) assert.equal(c.leerModo(valor), "APAGADO", String(valor));
});

prueba("faltanLlaves dice cuáles faltan (o están vacías) y no devuelve valores", () => {
  assert.deepEqual(c.faltanLlaves({}), ["META_CAPI_ACCESS_TOKEN", "META_CAPI_DATASET_ID", "META_CAPI_WABA_ID"]);
  assert.deepEqual(c.faltanLlaves({ META_CAPI_ACCESS_TOKEN: "secreto", META_CAPI_DATASET_ID: "  ", META_CAPI_WABA_ID: "1" }), ["META_CAPI_DATASET_ID"]);
  assert.deepEqual(c.faltanLlaves({ META_CAPI_ACCESS_TOKEN: "secreto", META_CAPI_DATASET_ID: "2", META_CAPI_WABA_ID: "1" }), []);
  assert.ok(!c.faltanLlaves({ META_CAPI_ACCESS_TOKEN: "secreto" }).includes("secreto"));
});

/* ------------------------------------------------------------------------------------------------
   El servicio que manda a Meta (src/features/pauta/servicios/conversiones-meta.ts), con base y red falsas.
------------------------------------------------------------------------------------------------ */

async function pruebaAsync(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const WS = "ws1";
const LLAVES = { META_CAPI_ACCESS_TOKEN: "token-secreto-123", META_CAPI_DATASET_ID: "DS77", META_CAPI_WABA_ID: "WABA9" };

// Base falsa: AppSetting, Contact, OrigenDePauta, VentaDePauta y EventoDeConversion en memoria.
const db = { ajustes: new Map(), contactos: [], origenes: [], ventasPauta: [], eventos: [] };
const prismaFalso = {
  appSetting: { findUnique: async ({ where }) => (db.ajustes.has(where.key) ? { key: where.key, value: db.ajustes.get(where.key) } : null) },
  contact: {
    findMany: async ({ where }) =>
      where.phoneNumber
        ? db.contactos.filter((c) => where.phoneNumber.in.includes(c.phoneNumber))
        : db.contactos.filter((c) => c.crmStage === "GANADO" && c.wonAt >= where.wonAt.gte && c.wonAt <= where.wonAt.lte),
  },
  origenDePauta: { findMany: async ({ where }) => db.origenes.filter((o) => where.contactId.in.includes(o.contactId)) },
  ventaDePauta: { findMany: async ({ where }) => db.ventasPauta.filter((v) => where.cotizacion.in.includes(v.cotizacion)) },
  eventoDeConversion: {
    findMany: async ({ where }) =>
      db.eventos.filter((e) => e.workspaceId === where.workspaceId && e.evento === where.evento && e.modo === where.modo && where.ventaDePautaId.in.includes(e.ventaDePautaId)),
    upsert: async ({ where, create, update }) => {
      const k = where.workspaceId_ventaDePautaId_evento_modo;
      const fila = db.eventos.find((e) => e.workspaceId === k.workspaceId && e.ventaDePautaId === k.ventaDePautaId && e.evento === k.evento && e.modo === k.modo);
      if (fila) Object.assign(fila, update);
      else db.eventos.push({ intentos: 0, ...create });
    },
  },
};
const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "@/lib/sincronizacion-gestion": { leerConexionConGestion: async () => null },
};
const s = cargar("src/features/pauta/servicios/conversiones-meta.ts", mocks);
const g = cargar("src/features/mejoras-vs-ventas/servicios/leer-gestion.ts", mocks);

function reiniciar({ modo = "ACTIVO", codigo = null, contactos = [], origenes = [], eventos = [], ventasPauta = [] } = {}) {
  db.ajustes = new Map();
  if (modo !== null) db.ajustes.set(`meta-conversiones:modo:${WS}`, modo);
  if (codigo !== null) db.ajustes.set(`meta-conversiones:codigo-prueba:${WS}`, codigo);
  db.contactos = contactos;
  db.origenes = origenes;
  db.eventos = eventos;
  db.ventasPauta = ventasPauta;
}
/** Un Gestión falso: abonos y ventas fijos; guarda cada herramienta que se llamó. */
function gestionFalso({ abonos = [], ventas = [], falla = false } = {}) {
  const llamadas = [];
  return {
    llamadas,
    llamar: async (herramienta, args) => {
      llamadas.push([herramienta, args]);
      if (falla) throw new Error("Gestión caída");
      return herramienta === "listar_abonos" ? { abonos } : { ventas };
    },
  };
}
const abono = (venta, cambios = {}) => ({ id: `a-${venta}`, fecha: haceDias(1).toISOString(), es_primer_abono: true, venta_codigo: venta, ...cambios });
const ventaG = (codigo, telefono, cambios = {}) => ({ codigo, total: 500_000, telefono, ...cambios });
const contacto = (id, phoneNumber) => ({ id, phoneNumber, workspaceId: WS });
const origenDe = (contactId, cambios = {}) => ({
  contactId, ctwaClid: `clid-${contactId}`, anuncioId: "AD1", anuncioNombre: "Camillas", conjuntoId: "AS1", campanaId: "C1", campanaNombre: "Combo", ...cambios,
});
function fetchFalso(status = 200, texto = '{"events_received":1}') {
  const llamadas = [];
  const fn = async (url, init) => {
    llamadas.push({ url: String(url), init, cuerpo: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status, text: async () => texto };
  };
  return { fn, llamadas };
}
const TEL = "3001234567";

await pruebaAsync("(a) modo APAGADO (o sin ajuste): no hay ninguna llamada a fetch ni a Gestión y el motivo es APAGADO", async () => {
  for (const modo of ["APAGADO", null, "PRENDIDO"]) {
    reiniciar({ modo });
    const f = fetchFalso();
    const gestion = gestionFalso({ abonos: [abono("V1")], ventas: [ventaG("V1", TEL)] });
    const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
    assert.equal(f.llamadas.length, 0, String(modo));
    assert.equal(gestion.llamadas.length, 0);
    assert.equal(r.motivo, "APAGADO");
    assert.equal(db.eventos.length, 0, "tampoco se guarda nada");
  }
});

await pruebaAsync("(b) falta una de las tres llaves: no hay fetch y el motivo es FALTAN_LLAVES con su nombre (sin valores)", async () => {
  for (const llave of Object.keys(LLAVES)) {
    reiniciar();
    const f = fetchFalso();
    const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: { ...LLAVES, [llave]: "" }, gestion: gestionFalso() });
    assert.equal(f.llamadas.length, 0, llave);
    assert.equal(r.motivo, "FALTAN_LLAVES");
    assert.deepEqual(r.faltan, [llave]);
    assert.ok(!JSON.stringify(r).includes("token-secreto-123"), "la llave no sale en el resultado");
  }
});

await pruebaAsync("(c) en PRUEBA el cuerpo lleva test_event_code; sin código no se manda (SIN_CODIGO_PRUEBA)", async () => {
  const gestion = () => gestionFalso({ abonos: [abono("V1")], ventas: [ventaG("V1", TEL)] });
  reiniciar({ modo: "PRUEBA" });
  let f = fetchFalso();
  let r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion: gestion() });
  assert.equal(f.llamadas.length, 0);
  assert.equal(r.motivo, "SIN_CODIGO_PRUEBA");

  reiniciar({ modo: "PRUEBA", codigo: "TEST42", contactos: [contacto("k1", `57${TEL}`)], origenes: [origenDe("k1")] });
  f = fetchFalso();
  r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion: gestion() });
  assert.equal(f.llamadas.length, 1);
  const { url, init, cuerpo } = f.llamadas[0];
  assert.equal(cuerpo.test_event_code, "TEST42");
  assert.equal(cuerpo.data.length, 1);
  const ev = cuerpo.data[0];
  assert.deepEqual(ev.user_data.ph, [createHash("sha256").update(`57${TEL}`).digest("hex")], "teléfono cifrado");
  assert.equal(ev.user_data.ctwa_clid, "clid-k1", "el chat de anuncio lleva su clid");
  assert.equal(ev.custom_data.campaign_id, "C1");
  assert.equal(ev.custom_data.ad_id, "AD1");
  assert.equal(ev.custom_data.value, 500_000);
  assert.equal(ev.custom_data.currency, "COP");
  assert.equal(init.method, "POST");
  assert.match(url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/DS77\/events$/);
  assert.equal(init.headers.Authorization, "Bearer token-secreto-123");
  assert.ok(!url.includes("token-secreto-123"), "la llave no va en la URL");
  assert.ok(!init.body.includes("token-secreto-123"), "ni en el cuerpo");
  assert.ok(!init.body.includes(TEL), "el teléfono no viaja en claro");
  assert.equal(r.modo, "PRUEBA");
  assert.equal(r.mandados, 1);
  assert.equal(r.fuente, "gestion");
  const guardado = db.eventos.find((e) => e.ventaDePautaId === "V1");
  assert.equal(guardado.estado, "ENVIADO");
  assert.equal(guardado.modo, "PRUEBA");
  assert.equal(guardado.valor, 500_000);
  assert.ok(guardado.enviadoEn instanceof Date);
});

await pruebaAsync("(d) solo primer abono y contraentrega despachada; lo ya ENVIADO no se manda otra vez; todo en un solo POST", async () => {
  reiniciar({
    eventos: [{ workspaceId: WS, ventaDePautaId: "V1", evento: "Purchase", modo: "ACTIVO", estado: "ENVIADO", intentos: 1 }],
  });
  const gestion = gestionFalso({
    abonos: [abono("V1"), abono("V2"), abono("V3", { es_primer_abono: false }), abono("V4")],
    ventas: [
      ventaG("V1", TEL), ventaG("V2", "3002223333"), ventaG("V3", "3003334444"),
      ventaG("V4", "3004445555", { contraentrega: true }),
      ventaG("V5", "3005556666", { contraentrega: true, estado: "DESPACHADA", fecha_despacho: haceDias(1).toISOString() }),
      ventaG("V6", "3006667777", { contraentrega: true }),
    ],
  });
  const f = fetchFalso();
  const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
  assert.equal(f.llamadas.length, 1, "un solo POST");
  assert.deepEqual(f.llamadas[0].cuerpo.data.map((e) => e.event_id).sort(), ["V2", "V5"]);
  assert.ok(!("test_event_code" in f.llamadas[0].cuerpo), "en ACTIVO no va el código de prueba");
  assert.equal(r.mandados, 2);
  assert.deepEqual(gestion.llamadas.map((l) => l[0]), ["listar_abonos", "listar_ventas"], "solo se lee");
  const f2 = fetchFalso();
  const r2 = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f2.fn, env: LLAVES, gestion });
  assert.equal(f2.llamadas.length, 0);
  assert.equal(r2.mandados, 0);
});

await pruebaAsync("Meta responde error: ERROR con intentos+1 y mensaje corto sin la llave; con 3 intentos ya no se reintenta", async () => {
  reiniciar();
  const gestion = gestionFalso({ abonos: [abono("V1")], ventas: [ventaG("V1", TEL)] });
  const error = JSON.stringify({ error: { message: "Invalid parameter token-secreto-123", code: 100 } });
  for (let vuelta = 1; vuelta <= 3; vuelta += 1) {
    const f = fetchFalso(400, error);
    const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
    assert.equal(f.llamadas.length, 1, `vuelta ${vuelta}`);
    assert.equal(r.errores, 1);
    const ev = db.eventos.find((e) => e.ventaDePautaId === "V1");
    assert.equal(ev.estado, "ERROR");
    assert.equal(ev.intentos, vuelta);
    assert.ok(ev.respuesta.includes("Invalid parameter"));
    assert.ok(!ev.respuesta.includes("token-secreto-123"), "la llave no se guarda");
    assert.ok(ev.respuesta.length <= 200);
  }
  const f = fetchFalso();
  await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
  assert.equal(f.llamadas.length, 0, "con 3 intentos ya no se manda");
});

await pruebaAsync("sin total en Gestión: SIN_MONTO y no se manda; sin teléfono ni clid o de más de 7 días: ni se guarda", async () => {
  reiniciar();
  const gestion = gestionFalso({
    abonos: [abono("V1"), abono("V2"), abono("V3"), abono("V4", { fecha: haceDias(8).toISOString() })],
    ventas: [ventaG("V1", TEL, { total: 0 }), ventaG("V2", null), ventaG("V3", TEL, { total: "1250000" }), ventaG("V4", TEL)],
  });
  const f = fetchFalso();
  const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
  assert.deepEqual(f.llamadas[0].cuerpo.data.map((e) => [e.event_id, e.custom_data.value]), [["V3", 1_250_000]]);
  assert.equal(r.sinMonto, 1);
  assert.equal(r.sinContacto, 1);
  assert.deepEqual(db.eventos.filter((e) => e.estado === "SIN_MONTO").map((e) => e.ventaDePautaId), ["V1"]);
  assert.equal(db.eventos.some((e) => e.ventaDePautaId === "V4"), false, "la de 8 días no se guarda");
});

await pruebaAsync("si el respaldo ya avisó una venta (CRM:<cotización>) y Gestión vuelve, no se avisa dos veces", async () => {
  reiniciar({ eventos: [{ workspaceId: WS, ventaDePautaId: "CRM:COT-1", evento: "Purchase", modo: "ACTIVO", estado: "ENVIADO", intentos: 1 }] });
  const gestion = gestionFalso({ abonos: [abono("V1"), abono("V2")], ventas: [ventaG("V1", TEL, { cotizacion: "COT-1" }), ventaG("V2", "3002223333")] });
  const f = fetchFalso();
  await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion });
  assert.deepEqual(f.llamadas[0].cuerpo.data.map((e) => e.event_id), ["V2"]);
});

await pruebaAsync("al revés: Gestión ya avisó la venta V1 y luego cae; el respaldo no la repite", async () => {
  reiniciar({
    eventos: [{ workspaceId: WS, ventaDePautaId: "V1", evento: "Purchase", modo: "ACTIVO", estado: "ENVIADO", intentos: 1 }],
    contactos: [{ id: "k1", phoneNumber: `57${TEL}`, crmStage: "GANADO", wonAt: haceDias(1), wonQuoteRef: "COT-1" }],
    ventasPauta: [{ cotizacion: "COT-1", monto: 800_000, ventaGestionId: "V1" }],
  });
  const f = fetchFalso();
  const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion: gestionFalso({ falla: true }) });
  assert.equal(f.llamadas.length, 0);
  assert.equal(r.mandados, 0);
});

await pruebaAsync("Gestión caída: respaldo con los GANADO del CRM; manda solo los que tienen total conocido", async () => {
  reiniciar({
    contactos: [
      { id: "k1", phoneNumber: `57${TEL}`, crmStage: "GANADO", wonAt: haceDias(1), wonQuoteRef: "COT-1" },
      { id: "k2", phoneNumber: "573009998888", crmStage: "GANADO", wonAt: haceDias(1), wonQuoteRef: "COT-2" },
    ],
    ventasPauta: [{ cotizacion: "COT-1", monto: 800_000, ventaGestionId: "V1" }],
  });
  const f = fetchFalso();
  const r = await s.mandarConversionesDePauta(WS, AHORA, { fetch: f.fn, env: LLAVES, gestion: gestionFalso({ falla: true }) });
  assert.equal(r.fuente, "crm");
  assert.deepEqual(f.llamadas[0].cuerpo.data.map((e) => [e.event_id, e.custom_data.value]), [["CRM:COT-1", 800_000]]);
  assert.equal(r.sinMonto, 1);
});

prueba("montoDeVentaPorCotizacion: total, valorTotal o valor_total; nunca inventa", () => {
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1", total: 100 }], "COT-1"), 100);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1", valorTotal: "200" }], " cot-1 "), 200);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion_numero: "COT-1", valor_total: 300 }], "COT-1"), 300);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: { numero: "COT-1" }, total: 400 }], "COT-1"), 400);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-2", total: 100 }], "COT-1"), null);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1", total: 0 }], "COT-1"), null);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1", total: "abc" }], "COT-1"), null);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1" }], "COT-1"), null);
  assert.equal(g.montoDeVentaPorCotizacion([{ cotizacion: "COT-1", total: 100 }], null), null);
  assert.deepEqual([...g.HERRAMIENTAS_DE_LECTURA], ["listar_cotizaciones", "listar_abonos", "listar_ventas"], "no cambia");
});

prueba("(e) el código solo hace un POST a .../events: nada de campañas, conjuntos, anuncios ni presupuesto", () => {
  const texto = fs.readFileSync(`${RAIZ}/src/features/pauta/servicios/conversiones-meta.ts`, "utf8");
  const urls = texto.match(/https:\/\/graph\.facebook\.com[^\s"'`]*/g) ?? [];
  assert.equal(urls.length, 1, "una sola URL de graph.facebook.com");
  assert.ok(urls[0].endsWith("/events"), urls[0]);
  const metodos = texto.match(/method:\s*["'][A-Z]+["']/g) ?? [];
  assert.deepEqual(metodos, ['method: "POST"']);
  for (const prohibido of ["campaigns", "adsets", "/ads", "budget", "daily_budget"]) {
    assert.ok(!texto.toLowerCase().includes(prohibido), `no aparece ${prohibido}`);
  }
  assert.ok(!/console\.[a-z]+\([^)]*llave/.test(texto), "la llave no va al log");
});

prueba("el MCP (que_es_esta_aplicacion) muestra la automatización conversiones_meta", () => {
  const texto = fs.readFileSync(`${RAIZ}/src/lib/mcp/que-es-esta-aplicacion.ts`, "utf8");
  assert.ok(/\bconversiones_meta:/.test(texto), "aparece la clave conversiones_meta en automatizaciones()");
  for (const campo of ["modo:", "llaves_completas:", "enviados", "con_error:", "sin_monto:", "ultimo_envio:", "ultimo_error:"]) {
    assert.ok(texto.includes(campo), `muestra ${campo}`);
  }
  assert.ok(texto.includes("faltanLlaves(process.env)"), "las llaves se miran con faltanLlaves, sin sus valores");
  assert.ok(texto.includes('seguro("conversiones_meta"'), "si la base no responde sale no_se_pudo_leer");
});

prueba("la nota del manual tiene conversiones_meta y EventoDeConversion bajo títulos que existen", () => {
  const manual = fs.readFileSync(`${RAIZ}/docs/que-es-esta-aplicacion.md`, "utf8");
  // Una vez al día el manual nocturno junta la nota en el manual y la borra: entonces se miran las
  // mismas líneas en el manual mismo.
  const rutaNota = `${RAIZ}/docs/cambios-pendientes/26bf4l8g.md`;
  const nota = fs.existsSync(rutaNota) ? fs.readFileSync(rutaNota, "utf8") : manual;
  const titulosDelManual = new Set(manual.split(/\r?\n/).filter((l) => l.startsWith("## ")).map((l) => l.trim()));
  let titulo = null;
  const claves = new Map();
  for (const linea of nota.split(/\r?\n/)) {
    if (linea.startsWith("## ")) {
      titulo = linea.trim();
      assert.ok(titulosDelManual.has(titulo), `el título "${titulo}" existe en el manual`);
      continue;
    }
    const m = linea.match(/^- `([^`]+)`: \S/);
    if (m) {
      assert.ok(titulo, `la línea ${m[1]} va bajo un título`);
      // La primera vez que sale cada clave (en el manual una clave puede repetirse más abajo).
      if (!claves.has(m[1])) claves.set(m[1], titulo);
    }
  }
  assert.equal(claves.get("conversiones_meta"), "## Automatizaciones");
  assert.equal(claves.get("EventoDeConversion"), "## Entidades");
});

console.log(`\n${pruebas} pruebas pasaron`);
