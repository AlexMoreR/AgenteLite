// Candado sin latido (9-dic-2026, parte 1 de «la fila nunca se queda parada en silencio»). Corre el servicio REAL del CRM
// (trabajador.ts: tomarTarjeta, accionDelTrabajador, liberarCandadosSinLatido y avisos-al-dueno.ts: revisarSesionesMuertas) sobre un
// Postgres embebido (PGlite) con TODAS las migraciones, con un prisma FALSO que solo reenvía a esa base y un WhatsApp FALSO.
// Sin red y sin base real. Comprueba: último latido 10:00 → a las 10:09 sigue tomada; a las 10:11 el reloj del CRM (sin /tomar) la
// libera; después /tomar la entrega de nuevo; `intentos` sin cambio; queda un registro sesion_muerta que no cuenta; tras 6 muertes
// seguidas sigue tomable (nunca ERROR) y salió UN solo aviso de «sin latido 3 veces» en 2 h; un latido tarde se rechaza.
// Correr: npm run test:tablero-candado-sin-latido
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cargar, RAIZ } from "./supervisor-cargar.mjs";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";

/* ------------------------------------------------------------------ la base: PGlite con todas las migraciones */

const db = await abrirBaseDePruebas();
const CARPETA = path.join(RAIZ, "prisma", "migrations");
const migraciones = fs.readdirSync(CARPETA, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
// Una migración vieja que solo mueve datos y falla con la base vacía (p. ej. la del 6-dic) no importa acá: se deshace y se sigue. La
// nueva (ultimo_latido_tarjeta) SÍ tiene que aplicarse.
for (const nombre of migraciones) {
  try {
    await db.exec(fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8"));
  } catch (fallo) {
    if (nombre.includes("ultimo_latido_tarjeta")) throw new Error(`La migración ${nombre} falló en PGlite: ${fallo.message}`);
    await db.exec("ROLLBACK").catch(() => {});
    console.log(`(se salta ${nombre}: ${fallo.message})`);
  }
}
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;
await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES ('ws1', 'Magilus', 'magilus', now(), 'u-dueno');
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Sistemas');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES ('tarea', 'tab1', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "numero") VALUES
    ('t1', 'tab1', 'Mejorar la página de inicio', 'APROBADO', 'u-dueno', '2026-12-09 00:00:00', 'tarea', 'aizencrm', 123);
`);

/* ------------------------------------------------------------------ prisma FALSO (reenvía a PGlite) */

const columnasDe = new Map();
async function columnas(tabla) {
  if (!columnasDe.has(tabla)) {
    columnasDe.set(tabla, new Map((await filas(`SELECT column_name AS n, data_type AS t FROM information_schema.columns WHERE table_name = $1`, [tabla])).map((f) => [f.n, f.t])));
  }
  return columnasDe.get(tabla);
}
const TABLAS = { tarjetaTablero: "TarjetaTablero", intentoTarjeta: "IntentoTarjeta", historialTarjeta: "HistorialTarjeta", tableroInteligente: "TableroInteligente" };
const q = (c) => `"${c}"`;

function condicion(where, valores) {
  const partes = [];
  const meter = (v) => (valores.push(v), `$${valores.length}`);
  for (const [clave, v] of Object.entries(where ?? {})) {
    if (clave === "OR") partes.push(`(${v.map((o) => condicion(o, valores)).join(" OR ")})`);
    else if (clave === "tablero") partes.push(`"tableroId" IN (SELECT "id" FROM "TableroInteligente" WHERE "workspaceId" = ${meter(v.workspaceId)})`);
    else if (v === null) partes.push(`${q(clave)} IS NULL`);
    else if (v instanceof Date || typeof v !== "object") partes.push(`${q(clave)} = ${meter(v)}`);
    else if (v.path) partes.push(`COALESCE(NULLIF("resultado" #>> ${meter(`{${v.path.join(",")}}`)}::text[], '')::numeric, 0) >= ${meter(v.gte)}`);
    else {
      for (const [op, x] of Object.entries(v)) {
        if (op === "in") partes.push(`${q(clave)}::text = ANY(${meter(x)}::text[])`);
        else partes.push(`${q(clave)} ${{ gt: ">", gte: ">=", lt: "<", lte: "<=", not: "<>" }[op]} ${meter(x)}`);
      }
    }
  }
  return partes.length ? partes.join(" AND ") : "TRUE";
}
const orden = (o) => (o ? ` ORDER BY ${Object.entries(o).map(([c, d]) => `${q(c)} ${d === "desc" ? "DESC" : "ASC"}`).join(", ")}` : "");

async function conTablero(fila) {
  if (!fila) return fila;
  const [t] = await filas(`SELECT "nombre" FROM "TableroInteligente" WHERE "id" = $1`, [fila.tableroId]);
  return { ...fila, tablero: { nombre: t?.nombre ?? "" } };
}
const valorSql = (v) => (v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);

function delegado(tabla) {
  const buscar = async ({ where, orderBy, take }) => {
    const valores = [];
    const sql = `SELECT * FROM ${q(tabla)} WHERE ${condicion(where, valores)}${orden(orderBy)}${take ? ` LIMIT ${Number(take)}` : ""}`;
    return filas(sql, valores);
  };
  return {
    findMany: async (a = {}) => buscar(a),
    findFirst: async (a = {}) => conTablero((await buscar({ ...a, take: 1 }))[0] ?? null),
    findUniqueOrThrow: async (a) => {
      const fila = (await buscar({ ...a, take: 1 }))[0];
      if (!fila) throw new Error("no existe");
      return conTablero(fila);
    },
    updateMany: async ({ where, data }) => {
      const valores = [];
      const asignaciones = Object.entries(data).map(([c, v]) => (valores.push(valorSql(v)), `${q(c)} = $${valores.length}`));
      const sql = `UPDATE ${q(tabla)} SET ${asignaciones.join(", ")} WHERE ${condicion(where, valores)}`;
      const r = await db.query(sql, valores);
      return { count: r.affectedRows ?? 0 };
    },
    create: async ({ data }) => {
      const cols = await columnas(tabla);
      const campos = { id: `c${crypto.randomBytes(8).toString("hex")}`, ...data };
      const nombres = Object.keys(campos);
      await db.query(`INSERT INTO ${q(tabla)} (${nombres.map(q).join(", ")}) VALUES (${nombres.map((_, i) => `$${i + 1}`).join(", ")})`, nombres.map((n) => valorSql(campos[n])));
      void cols;
      return campos;
    },
  };
}
const ajustes = new Map();
const falso = {
  $transaction: async (fn) => fn(falso),
  $queryRawUnsafe: async (sql, ...valores) => (await db.query(sql, valores)).rows,
  tableroInteligente: {
    ...delegado("TableroInteligente"),
    findMany: async () => (await filas(`SELECT DISTINCT "workspaceId" FROM "TableroInteligente"`)),
  },
  tarjetaTablero: delegado("TarjetaTablero"),
  intentoTarjeta: delegado("IntentoTarjeta"),
  historialTarjeta: delegado("HistorialTarjeta"),
  appSetting: {
    findUnique: async ({ where }) => (ajustes.has(where.key) ? { value: ajustes.get(where.key) } : null),
    upsert: async ({ where, create, update }) => void ajustes.set(where.key, ajustes.has(where.key) ? update.value : create.value),
  },
  whatsAppChannel: {
    findMany: async () => [],
    findFirst: async ({ where }) =>
      where.id === "cmt06kiob00lw2hk2mgllstsb" ? { name: "Admin", evolutionInstanceName: "admin-inst" } : null,
  },
  workspaceMember: { findMany: async () => [] },
};

/* ------------------------------------------------------------------ WhatsApp y alertas FALSOS */

const enviados = [];
const alertas = [];
const mocks = {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull: null } },
  "@/lib/evolution": { sendEvolutionTextMessageWithReconnect: async (datos) => void enviados.push(datos) },
  "@/features/alertas/servicios/alertas": {
    registrarAlerta: async (a) => void alertas.push(a),
    marcarSalioPorWhatsApp: async () => {},
    resolverAlertasPorClave: async () => {},
    soloUrgentesPrendido: async () => false,
    barrerAlertasDeTarjetas: async () => {},
    leerResponsableDeSistemas: async () => null,
    limpiezaUnicaDelCoordinador: async () => {},
    cerrarAlertasDeTarjeta: async () => {},
    leerAreasDeTarjetas: async () => new Map(),
  },
};
const servicio = cargar("src/features/tableros-inteligentes/services/trabajador.ts", mocks);
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", mocks);
const avisos = cargar("src/features/tableros-inteligentes/services/avisos-al-dueno.ts", {
  ...mocks,
  "./aprobacion-automatica": { tareaAprobadaPorElDueno: async () => false },
  "./coordinador-en-vivo": { ultimoLatido: async () => null, vistaDelCoordinador: async () => ({}), leerAreaFeatures: async () => null },
  "./tableros": {
    linkDeLaTarjeta: (id) => `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}`,
    linkDeHoy: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=hoy",
    linkDelCoordinador: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=coordinador",
    pendientesDelDueno: async () => [],
    todoElNegocio: (workspaceId) => ({ workspaceId, soloDe: null }),
  },
});
ajustes.set("tablero:avisos-dueno:telefono:ws1", "3001234567");

/* ------------------------------------------------------------------ las pruebas */

const contexto = { workspaceId: "ws1", claveId: "clave1", nombre: "Coordinador" };
// Las horas son de Bogotá (UTC-5): 10:00 en Bogotá = 15:00 UTC. Con 10:00 a 12:00 no hay silencio de avisos.
const a = (hhmm, seg = 0) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 11, 9, h + 5, m, seg));
};
const tarjeta = async () => (await filas(`SELECT * FROM "TarjetaTablero" WHERE "id" = 't1'`))[0];
const intentosDe = async () => filas(`SELECT "categoria", "accion", "cuentaComoIntento", "causa" FROM "IntentoTarjeta" WHERE "tarjetaId" = 't1' ORDER BY "numero"`);
const rechazo = async (promesa) => {
  try {
    await promesa;
  } catch (e) {
    return e;
  }
  return null;
};

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("reglas puras: candadoSinLatido a los 10 min, o desde la toma si nunca latió; el tope de la etapa manda", async () => {
  const { candadoSinLatido, debeAvisarSesionesMuertas } = reglas;
  const base = { estado: "PLANEANDO", trabajoIniciadoEn: a("09:58"), trabajoVenceEn: a("10:10"), ultimoLatidoEn: a("10:00") };
  assert.equal(candadoSinLatido(base, a("10:09")), false);
  assert.equal(candadoSinLatido(base, a("10:10")), true);
  assert.equal(candadoSinLatido({ ...base, ultimoLatidoEn: null, trabajoIniciadoEn: a("10:00") }, a("10:09")), false, "sin latido cuenta desde la toma");
  assert.equal(candadoSinLatido({ ...base, ultimoLatidoEn: null, trabajoIniciadoEn: a("10:00") }, a("10:11")), true);
  assert.equal(candadoSinLatido({ ...base, estado: "APROBADO" }, a("11:00")), false, "una tarjeta de la fila no tiene candado");
  assert.equal(candadoSinLatido({ ...base, trabajoVenceEn: null }, a("11:00")), false, "sin candado (SUBIENDO pendiente) no aplica");
  // Pasado el tope de la etapa (planear: 20 min) no es «sin latido»: sigue el ERROR por tiempo.
  const largo = { ...base, trabajoIniciadoEn: a("08:00"), ultimoLatidoEn: a("10:00") };
  assert.equal(candadoSinLatido(largo, a("11:00")), false);
  // El aviso: desde la 3.ª, 1 cada 2 h, nunca de noche.
  assert.equal(debeAvisarSesionesMuertas(2, null, a("10:00")), false);
  assert.equal(debeAvisarSesionesMuertas(3, null, a("10:00")), true);
  assert.equal(debeAvisarSesionesMuertas(3, a("09:00").toISOString(), a("10:30")), false);
  assert.equal(debeAvisarSesionesMuertas(3, a("08:00").toISOString(), a("10:00")), true);
  assert.equal(debeAvisarSesionesMuertas(5, null, a("21:00")), false, "de 9 p. m. a 7 a. m. no");
  assert.equal(debeAvisarSesionesMuertas(5, null, a("06:59")), false);
  assert.equal(debeAvisarSesionesMuertas(5, null, a("07:00")), true);
  assert.equal(reglas.cuentaComoIntentoReal({ accion: "esperar", categoria: "sesion_muerta" }), false);
  assert.equal(reglas.esperasSeguidas([{ cuentaComoIntento: false, categoria: "sesion_muerta" }, { cuentaComoIntento: false, categoria: "sesion_muerta" }]), 0);
  assert.equal(reglas.MINUTOS_DE_GRACIA_DEL_LATIDO, 10);
});

let primera = null;
await prueba("/tomar entrega la tarjeta (con tomadaEn) y el latido de las 10:00 guarda ultimoLatidoEn y renueva el candado a 10 min", async () => {
  const r = await servicio.tomarTarjeta(contexto, {}, a("09:58"));
  assert.equal(r.tarjeta?.id, "t1");
  assert.equal(r.hacer, "planear");
  primera = r.tarjeta.tomadaEn;
  assert.equal(primera, a("09:58").toISOString());
  assert.equal((await tarjeta()).intentos, 1);
  const l = await servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn: primera }, a("10:00"));
  assert.equal(l.ok, true);
  const f = await tarjeta();
  assert.equal(f.ultimoLatidoEn.toISOString(), a("10:00").toISOString());
  assert.equal(f.trabajoVenceEn.toISOString(), a("10:10").toISOString());
});

await prueba("a las 10:09 sigue tomada: el reloj no la suelta", async () => {
  const r = await servicio.liberarCandadosSinLatido(a("10:09"));
  assert.equal(r.sueltas, 0);
  const f = await tarjeta();
  assert.equal(f.estado, "PLANEANDO");
  assert.ok(f.trabajoVenceEn);
});

await prueba("a las 10:11 el reloj del CRM la libera SIN que nadie llame a /tomar: vuelve a APROBADO, sin gastar intento, con su registro que no cuenta", async () => {
  const r = await servicio.liberarCandadosSinLatido(a("10:11"));
  assert.equal(r.sueltas, 1);
  const f = await tarjeta();
  assert.equal(f.estado, "APROBADO");
  assert.equal(f.trabajoVenceEn, null);
  assert.equal(f.ultimoLatidoEn, null);
  assert.equal(f.intentos, 0, "intentos queda como antes de la toma");
  assert.equal(f.resultado.sesionesMuertas.seguidas, 1);
  const intentos = await intentosDe();
  assert.equal(intentos.length, 1);
  assert.deepEqual([intentos[0].categoria, intentos[0].accion, intentos[0].cuentaComoIntento], ["sesion_muerta", "esperar", false]);
  assert.ok(intentos[0].causa.includes("[causa externa]"), "el Coordinador de hoy tampoco la cuenta");
  const historial = await filas(`SELECT "quien", "despues" FROM "HistorialTarjeta" WHERE "tarjetaId" = 't1'`);
  assert.equal(historial.at(-1).quien, "sistema:reloj-del-crm");
  assert.match(historial.at(-1).despues.nota, /sesión muerta: sin latido hace 10 min; vuelve a la fila \(no cuenta\)/);
  assert.equal(reglas.esperasSeguidas((await intentosDe()).map((i) => ({ cuentaComoIntento: i.cuentaComoIntento, categoria: i.categoria }))), 0, "no cuenta como espera seguida");
});

await prueba("un latido tarde (de la sesión muerta) después de liberar se rechaza con 409, con y sin tomadaEn", async () => {
  for (const cuerpo of [{}, { tomadaEn: primera }]) {
    const e = await rechazo(servicio.accionDelTrabajador(contexto, "t1", "latido", cuerpo, a("10:11", 30)));
    assert.ok(e, "tiene que rechazar");
    assert.equal(e.status, 409);
  }
  assert.equal((await tarjeta()).estado, "APROBADO", "el latido no la revive");
});

let segunda = null;
await prueba("después /tomar la entrega de nuevo (misma regla de 10 min) y el latido de la sesión vieja se rechaza: «otra sesión»", async () => {
  const r = await servicio.tomarTarjeta(contexto, {}, a("10:12"));
  assert.equal(r.tarjeta?.id, "t1");
  assert.equal((await tarjeta()).intentos, 1, "un solo intento gastado, como antes");
  segunda = r.tarjeta.tomadaEn;
  assert.notEqual(segunda, primera);
  const e = await rechazo(servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn: primera }, a("10:12", 30)));
  assert.equal(e?.status, 409);
  assert.match(e.message, /Otra sesión/);
  const ok = await servicio.accionDelTrabajador(contexto, "t1", "latido", { tomadaEn: segunda }, a("10:13"));
  assert.equal(ok.ok, true);
  assert.equal((await tarjeta()).trabajoVenceEn.toISOString(), a("10:23").toISOString(), "el candado ahora es de 10 min");
});

await prueba("/tomar también suelta por la regla de 10 min (con candado vencido sin latido) antes de contar vencidas: no cae en «coordinador_cortado»", async () => {
  // Latido a las 10:13; a las 10:24 nadie ha latido: /tomar la libera como sesión muerta y la entrega de nuevo.
  const r = await servicio.tomarTarjeta(contexto, {}, a("10:24"));
  assert.equal(r.tarjeta?.id, "t1");
  assert.deepEqual(r.sueltas, ["t1"]);
  const categorias = (await intentosDe()).map((i) => i.categoria);
  assert.deepEqual(categorias, ["sesion_muerta", "sesion_muerta"]);
  assert.equal((await tarjeta()).intentos, 1);
});

await prueba("tras 6 muertes seguidas sigue tomable (nunca ERROR), sin gastar intentos, y salió UN solo aviso de «sin latido 3 veces» en 2 h", async () => {
  // Hasta ahora 2 muertes (10:11 y 10:24; la tarjeta está tomada desde las 10:24). Cuatro más, 11 min cada una.
  let reloj = a("10:24");
  for (let n = 3; n <= 6; n += 1) {
    reloj = new Date(reloj.getTime() + 11 * 60_000);
    const r = await servicio.liberarCandadosSinLatido(reloj);
    assert.equal(r.sueltas, 1, `muerte ${n}`);
    await avisos.revisarSesionesMuertasDeTodos(reloj);
    const f = await tarjeta();
    assert.equal(f.estado, "APROBADO");
    assert.equal(f.intentos, 0);
    assert.equal(f.resultado.sesionesMuertas.seguidas, n);
    if (n < 6) {
      reloj = new Date(reloj.getTime() + 60_000);
      const t = await servicio.tomarTarjeta(contexto, {}, reloj);
      assert.equal(t.tarjeta?.id, "t1", `se vuelve a tomar tras la muerte ${n}`);
    }
  }
  const f = await tarjeta();
  assert.notEqual(f.estado, "ERROR");
  assert.equal((await intentosDe()).filter((i) => i.categoria === "sesion_muerta" && !i.cuentaComoIntento).length, 6);
  const dichos = enviados.filter((m) => /sin latido 3 veces/.test(m.text));
  assert.equal(dichos.length, 1, "UN solo aviso de la 3.ª muerte");
  assert.equal(enviados.length, 1, "y ningún otro en las muertes 4, 5 y 6 (tope de 1 cada 2 h)");
  assert.match(dichos[0].text, /T-123/);
  assert.equal(alertas.length, 1, "y una alerta en la página");
  assert.ok(reloj.getTime() - a("10:00").getTime() < 2 * 3_600_000, "todo pasó dentro de las 2 h");
  // Dos horas después de ese aviso (y de día) vuelve a poder avisar; de noche no.
  assert.equal(await avisos.revisarSesionesMuertas("ws1", new Date(a("10:36").getTime() + 3_600_000)), 0, "a 1 h del aviso no");
});

await prueba("cuando la tarjeta termina una etapa bien (plan), las muertes seguidas vuelven a cero", async () => {
  const t = await servicio.tomarTarjeta(contexto, {}, a("12:30"));
  assert.equal(t.tarjeta?.id, "t1");
  await servicio.accionDelTrabajador(contexto, "t1", "plan", { plan: "Plan de prueba.\n\nRIESGO: ALTO — prueba" }, a("12:31"));
  const f = await tarjeta();
  assert.notEqual(f.estado, "ERROR");
  assert.equal(f.resultado?.sesionesMuertas ?? null, null);
});

await db.close();
console.log(`${pruebas} pruebas ok`);
