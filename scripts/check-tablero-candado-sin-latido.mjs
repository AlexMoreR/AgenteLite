/**
 * Prueba del candado sin latido del Coordinador (9-dic-2026, parte 1 de 4 de «la fila nunca se queda parada en silencio»):
 *   npm run test:tablero-candado-sin-latido
 *
 * Base falsa (PGlite, Postgres embebido) y sin red: se aplican TODAS las migraciones reales y se corren las consultas reales
 * (services/sql-trabajador.ts) y las reglas puras reales (services/reglas-trabajador.ts). No toca ninguna base de verdad.
 * Comprueba: último latido 10:00 → a las 10:09 sigue tomada; a las 10:11 el reloj del CRM (sin /tomar) la libera; /tomar la
 * entrega de nuevo; `intentos` no cambia; queda un registro sesion_muerta que no cuenta; tras 6 muertes seguidas sigue tomable
 * (nunca ERROR) y sale UN solo aviso en 2 h; un latido tarde (o de otra sesión) se rechaza.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const leerRepo = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), "utf8");
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");
const sql = cargar("src/features/tableros-inteligentes/services/sql-trabajador.ts");

const CARPETA = path.join(RAIZ, "prisma", "migrations");
const migraciones = fs.readdirSync(CARPETA, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const NUEVA = "20261208000000_ultimo_latido_tarjeta";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

// ── La migración y el esquema ──────────────────────────────────────────────────────────────
await prueba("la migración es SOLO el ALTER TABLE de ultimoLatidoEn y el esquema trae el campo", async () => {
  assert.ok(migraciones.includes(NUEVA));
  assert.equal(fs.readFileSync(path.join(CARPETA, NUEVA, "migration.sql"), "utf8").trim(), `ALTER TABLE "TarjetaTablero" ADD COLUMN "ultimoLatidoEn" TIMESTAMP(3);`);
  assert.match(leerRepo("prisma/schema.prisma"), /trabajoVenceEn\s+DateTime\?\n(?:\s*\/\/\/[^\n]*\n)?\s*ultimoLatidoEn\s+DateTime\?/);
});

const db = await abrirBaseDePruebas();
for (const nombre of migraciones) {
  try {
    await db.exec(fs.readFileSync(path.join(CARPETA, nombre, "migration.sql"), "utf8"));
  } catch (fallo) {
    // Una migración vieja que PGlite no corre (ajena al Tablero) no frena esta prueba; cualquier otra sí.
    if (nombre === "20261206000000_primer_mensaje_del_contacto") {
      console.log(`aviso - ${nombre} no corrió en PGlite (${fallo.message}); no es de esta tarea`);
      continue;
    }
    throw new Error(`La migración ${nombre} falló en PGlite: ${fallo.message}`);
  }
}
const filas = async (texto, valores = []) => (await db.query(texto, valores)).rows;

await db.exec(`
  INSERT INTO "User" ("id", "email", "password", "updatedAt") VALUES ('u-dueno', 'dueno@x.co', 'x', now());
  INSERT INTO "Workspace" ("id", "name", "slug", "updatedAt", "ownerId") VALUES
    ('ws1', 'Magilus', 'magilus', now(), 'u-dueno'), ('ws2', 'Otro', 'otro', now(), NULL);
  INSERT INTO "TableroInteligente" ("id", "workspaceId", "nombre") VALUES ('tab1', 'ws1', 'Ventas'), ('tab2', 'ws2', 'Otro negocio');
  INSERT INTO "TipoTarjeta" ("id", "tableroId", "nombre", "requiereAprobacion", "usaEstados", "orden") VALUES
    ('tarea', 'tab1', 'Tarea', true, true, 0), ('tarea2', 'tab2', 'Tarea', true, true, 0);
  INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "plan") VALUES
    ('k1', 'tab1', 'Coordinador: la fila nunca se queda parada', 'PLAN_APROBADO', 'u-dueno', '2026-12-09 09:00:00', 'tarea', 'aizencrm', 'El plan'),
    ('otro', 'tab2', 'De otro negocio', 'PLAN_APROBADO', 'u-dueno', '2026-12-09 09:00:00', 'tarea2', 'aizencrm', 'El plan');
`);

const REPOS = ["gestion", "aizencrm"];
const MIN = 60_000;
// 10:00 en Bogotá = 15:00 UTC. Las horas de abajo son de Bogotá (UTC-5).
const hora = (h, m = 0, dia = "2026-12-09") => new Date(new Date(`${dia}T00:00:00.000Z`).getTime() + ((h + 5) * 60 + m) * MIN);
const venceDeLaToma = (ahora) => new Date(ahora.getTime() + reglas.MINUTOS_DE_GRACIA_DEL_LATIDO * MIN);
const tomar = (ws, ahora, excluir = []) => filas(sql.SQL_TOMAR_UNA, [ws, ahora.toISOString(), REPOS, venceDeLaToma(ahora).toISOString(), excluir]);
const liberar = (ws, ahora) => filas(sql.SQL_LIBERAR_SIN_LATIDO, [ws, ahora.toISOString()]);
const tarjeta = async (id) =>
  (await filas(`SELECT "id", "estado", "intentos", "resultado", "trabajoIniciadoEn", "trabajoVenceEn", "ultimoLatidoEn" FROM "TarjetaTablero" WHERE "id" = $1`, [id]))[0];
const intentosDe = (id) => filas(`SELECT "numero", "etapa", "categoria", "causa", "accion", "cuentaComoIntento" FROM "IntentoTarjeta" WHERE "tarjetaId" = $1 ORDER BY "numero"`, [id]);
// Lo que hace el latido en el servicio: la regla pura decide y, si se acepta, guarda ultimoLatidoEn y corre el candado.
async function latido(id, ahora, tomadaEn) {
  const t = await tarjeta(id);
  const fila = {
    estado: t.estado,
    trabajoIniciadoEn: aUtc(t.trabajoIniciadoEn),
    trabajoVenceEn: aUtc(t.trabajoVenceEn),
    ultimoLatidoEn: aUtc(t.ultimoLatidoEn),
    resultado: t.resultado,
  };
  const rechazo = reglas.motivoDeRechazoDelLatido(fila, ahora, tomadaEn);
  if (rechazo) return { aceptado: false, rechazo };
  const venceEn = reglas.vencimientoDelCandado(reglas.ETAPA_DEL_ESTADO[t.estado], fila.trabajoIniciadoEn, ahora, null);
  await db.query(`UPDATE "TarjetaTablero" SET "trabajoVenceEn" = $2::timestamptz AT TIME ZONE 'UTC', "ultimoLatidoEn" = $3::timestamptz AT TIME ZONE 'UTC' WHERE "id" = $1`, [id, venceEn.toISOString(), ahora.toISOString()]);
  return { aceptado: true, rechazo: null };
}
// Las fechas sin zona se leen como UTC (así las guarda Prisma): se fuerza UTC en el proceso.
process.env.TZ = "UTC";
const aUtc = (fecha) => (fecha ? new Date(fecha) : null);

// ── El reloj del CRM suelta sin esperar a /tomar ───────────────────────────────────────────
await prueba("la regla pura: vence a los 10 min desde el último latido (o desde la toma si nunca latió) y no pasado el tope", async () => {
  const base = { estado: "EN_CURSO", trabajoIniciadoEn: hora(9, 50), trabajoVenceEn: hora(10, 10), ultimoLatidoEn: hora(10, 0), resultado: null };
  assert.equal(reglas.MINUTOS_SIN_LATIDO, 10);
  assert.equal(reglas.MINUTOS_DE_GRACIA_DEL_LATIDO, 10, "el candado y la regla dicen lo mismo");
  assert.equal(reglas.candadoSinLatido(base, hora(10, 9)), false);
  assert.equal(reglas.candadoSinLatido(base, hora(10, 10)), true);
  assert.equal(reglas.candadoSinLatido(base, hora(10, 11)), true);
  // Nunca latió: cuenta desde la toma.
  assert.equal(reglas.candadoSinLatido({ ...base, ultimoLatidoEn: null }, hora(9, 59)), false);
  assert.equal(reglas.candadoSinLatido({ ...base, ultimoLatidoEn: null }, hora(10, 0)), true);
  // Sin candado o fuera de las 3 etapas del Coordinador: no.
  assert.equal(reglas.candadoSinLatido({ ...base, trabajoVenceEn: null }, hora(11, 0)), false);
  assert.equal(reglas.candadoSinLatido({ ...base, estado: "APROBADO" }, hora(11, 0)), false);
  // Pasado el tope de la etapa (planear = 20 min) no es sesión muerta: sigue la regla de hoy (ERROR por tiempo agotado).
  const planeando = { estado: "PLANEANDO", trabajoIniciadoEn: hora(10, 0), trabajoVenceEn: hora(10, 20), ultimoLatidoEn: hora(10, 15), resultado: null };
  assert.equal(reglas.candadoSinLatido(planeando, hora(10, 26)), false);
  assert.equal(reglas.candadoSinLatido({ ...planeando, ultimoLatidoEn: hora(10, 5) }, hora(10, 16)), true);
});

const t0 = hora(9, 55);
await prueba("la toma deja ultimoLatidoEn vacío y suma 1 a intentos", async () => {
  const [tomada] = await tomar("ws1", t0);
  assert.equal(tomada.id, "k1");
  assert.equal(tomada.estado, "EN_CURSO");
  const t = await tarjeta("k1");
  assert.equal(t.intentos, 1);
  assert.equal(t.ultimoLatidoEn, null);
});

await prueba("último latido 10:00: a las 10:09 sigue tomada; a las 10:11 el reloj la libera sin /tomar", async () => {
  assert.equal((await latido("k1", hora(10, 0))).aceptado, true);
  assert.equal(new Date((await tarjeta("k1")).ultimoLatidoEn).toISOString(), hora(10, 0).toISOString());
  assert.deepEqual(await liberar("ws1", hora(10, 9)), [], "a las 10:09 sigue tomada");
  assert.equal((await tarjeta("k1")).estado, "EN_CURSO");
  const sueltas = await liberar("ws1", hora(10, 11));
  assert.deepEqual(sueltas.map((f) => [f.id, f.antes, f.estado, Number(f.seguidas)]), [["k1", "EN_CURSO", "PLAN_APROBADO", 1]]);
  const t = await tarjeta("k1");
  assert.equal(t.estado, "PLAN_APROBADO", "conserva el plan: vuelve a PLAN_APROBADO, no a ERROR");
  assert.equal(t.trabajoVenceEn, null);
  assert.equal(t.ultimoLatidoEn, null);
  assert.equal(t.intentos, 0, "intentos queda como antes de tomarla");
  assert.equal(t.resultado.sesionesMuertas.seguidas, 1);
});

await prueba("queda un registro sesion_muerta que no cuenta (ni como intento real ni como espera seguida)", async () => {
  const filasDeIntentos = await intentosDe("k1");
  assert.equal(filasDeIntentos.length, 1);
  const [fila] = filasDeIntentos;
  assert.deepEqual([fila.categoria, fila.accion, fila.cuentaComoIntento, fila.etapa], ["sesion_muerta", "esperar", false, "construir"]);
  assert.ok(fila.causa.includes(reglas.MARCA_DE_CAUSA_EXTERNA), "lleva la marca [causa externa]: el Coordinador de hoy tampoco la cuenta");
  assert.ok(reglas.CATEGORIAS_DE_INTENTO.includes("sesion_muerta"));
  assert.equal(reglas.cuentaComoIntentoReal(fila), false);
  assert.equal(reglas.cuentaComoIntentoReal({ categoria: "sesion_muerta", accion: "esperar", causa: "" }), false);
  assert.equal(reglas.esperasSeguidas(filasDeIntentos), 0, "no cuenta como espera seguida");
});

await prueba("un latido tarde, después de liberar, se rechaza (la sesión vieja se corta)", async () => {
  const tarde = await latido("k1", hora(10, 12));
  assert.equal(tarde.aceptado, false);
  assert.match(tarde.rechazo, /venció o se soltó/);
  assert.equal((await tarjeta("k1")).ultimoLatidoEn, null, "el latido tarde no escribe nada");
});

await prueba("después, /tomar la entrega de nuevo", async () => {
  const [otra] = await tomar("ws1", hora(10, 12));
  assert.deepEqual([otra.id, otra.estado], ["k1", "EN_CURSO"]);
  assert.equal((await tarjeta("k1")).intentos, 1);
});

await prueba("latido con `tomadaEn` de otra sesión: 409; con la toma de hoy o sin tomadaEn: se acepta", async () => {
  const t = await tarjeta("k1");
  const tomadaHoy = new Date(t.trabajoIniciadoEn).toISOString();
  const vieja = await latido("k1", hora(10, 13), hora(9, 55).toISOString());
  assert.equal(vieja.aceptado, false);
  assert.match(vieja.rechazo, /Otra sesión/);
  assert.equal((await latido("k1", hora(10, 13), tomadaHoy)).aceptado, true);
  assert.equal((await latido("k1", hora(10, 14))).aceptado, true);
});

await prueba("pasados 10 min sin latido, el latido tardío también se rechaza aunque el reloj aún no la haya soltado", async () => {
  const t = await tarjeta("k1");
  const fila = { ...t, ultimoLatidoEn: new Date(t.ultimoLatidoEn) };
  assert.ok(reglas.motivoDeRechazoDelLatido({ ...fila, trabajoVenceEn: hora(10, 40) }, hora(10, 25)));
});

await prueba("no toca lo de otro negocio ni lo que pasó el tope de su etapa (eso sigue la regla de hoy: ERROR por tiempo agotado)", async () => {
  await tomar("ws2", hora(10, 0));
  assert.deepEqual(await liberar("ws1", hora(10, 24)).then((f) => f.map((x) => x.id)), ["k1"]);
  // otro (ws2) sigue tomada hasta que se libere su propio negocio.
  assert.equal((await tarjeta("otro")).estado, "EN_CURSO");
  await liberar("ws2", hora(10, 30));
  assert.equal((await tarjeta("otro")).estado, "PLAN_APROBADO");
  // Planeando: tope de 20 min; con latido a los 15 min, +10 pasa del tope: no es sesión muerta.
  await db.exec(`INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "intentos", "trabajoIniciadoEn", "trabajoVenceEn", "ultimoLatidoEn") VALUES
    ('tope', 'tab1', 'Se pasó del tope', 'PLANEANDO', 'u-dueno', '2026-12-09 09:00:00', 'tarea', 'aizencrm', 1, '2026-12-09 20:00:00', '2026-12-09 20:20:00', '2026-12-09 20:15:00')`);
  assert.deepEqual(await liberar("ws1", new Date("2026-12-09T20:26:00.000Z")), []);
  assert.equal((await tarjeta("tope")).estado, "PLANEANDO");
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'APROBADO', "trabajoVenceEn" = NULL WHERE "id" = 'tope'`);
});

await prueba("PLANEANDO vuelve a APROBADO y SUBIENDO a SUBIENDO pendiente, sin error y sin gastar intento", async () => {
  await db.exec(`INSERT INTO "TarjetaTablero" ("id", "tableroId", "titulo", "estado", "creadoPor", "actualizadoEn", "tipoId", "repo", "intentos", "trabajoIniciadoEn", "trabajoVenceEn") VALUES
    ('plan', 'tab1', 'Planeando', 'PLANEANDO', 'u-dueno', '2026-12-09 09:00:00', 'tarea', 'aizencrm', 1, '2026-12-09 20:00:00', '2026-12-09 20:10:00'),
    ('sube', 'tab1', 'Subiendo', 'SUBIENDO', 'u-dueno', '2026-12-09 09:00:00', 'tarea', 'aizencrm', 1, '2026-12-09 20:00:00', '2026-12-09 20:10:00')`);
  const sueltas = await liberar("ws1", new Date("2026-12-09T20:11:00.000Z"));
  assert.deepEqual(sueltas.map((f) => [f.id, f.estado]).sort(), [["plan", "APROBADO"], ["sube", "SUBIENDO"]]);
  for (const id of ["plan", "sube"]) {
    const t = await tarjeta(id);
    assert.equal(t.intentos, 0);
    assert.equal(t.trabajoVenceEn, null);
  }
  await db.exec(`UPDATE "TarjetaTablero" SET "estado" = 'HECHO' WHERE "id" IN ('plan', 'sube')`);
});

// ── 6 muertes seguidas ─────────────────────────────────────────────────────────────────────
const { debeAvisarSesionesMuertas, textoDelAvisoDeSesionMuerta, sesionesMuertasSeguidas } = reglas;
await db.exec(`DELETE FROM "IntentoTarjeta" WHERE "tarjetaId" = 'k1'; UPDATE "TarjetaTablero" SET "estado" = 'PLAN_APROBADO', "intentos" = 0, "resultado" = NULL, "trabajoVenceEn" = NULL, "trabajoIniciadoEn" = NULL, "ultimoLatidoEn" = NULL WHERE "id" = 'k1'`);

await prueba("tras 6 muertes seguidas sigue tomable (nunca ERROR), sin gastar intentos, y sale UN solo aviso en 2 h", async () => {
  let ultimoAviso = null;
  const avisos = [];
  let t = hora(11, 0);
  for (let muerte = 1; muerte <= 6; muerte += 1) {
    const [tomada] = await tomar("ws1", t);
    assert.equal(tomada?.id, "k1", `la muerte ${muerte}: /tomar la entrega de nuevo`);
    // Toma → (sin latidos) → pasan 11 min → el reloj la libera.
    t = new Date(t.getTime() + 11 * MIN);
    const sueltas = await liberar("ws1", t);
    assert.equal(sueltas.length, 1);
    const fila = await tarjeta("k1");
    assert.equal(fila.estado, "PLAN_APROBADO", `muerte ${muerte}: nunca ERROR`);
    assert.equal(fila.intentos, 0);
    assert.equal(sesionesMuertasSeguidas(fila.resultado), muerte);
    // La vuelta del reloj de después: ¿hay que avisar? (la misma regla pura que usa revisarSesionesMuertas).
    if (debeAvisarSesionesMuertas(sesionesMuertasSeguidas(fila.resultado), ultimoAviso, t)) {
      avisos.push({ cuando: t, texto: textoDelAvisoDeSesionMuerta({ titulo: "La fila", seguidas: sesionesMuertasSeguidas(fila.resultado), codigo: "T-1" }) });
      ultimoAviso = t;
    }
    t = new Date(t.getTime() + 1 * MIN);
  }
  assert.ok(t.getTime() - hora(11, 0).getTime() < 2 * 60 * MIN, "las 6 muertes pasaron dentro de 2 horas");
  assert.equal(avisos.length, 1, "UN solo aviso");
  assert.match(avisos[0].texto, /se murió 3 veces/);
  assert.match(avisos[0].texto, /Motivo:/);
  assert.ok(avisos[0].texto.split("\n").length <= 3);
  const rows = await intentosDe("k1");
  assert.equal(rows.length, 6);
  assert.ok(rows.every((f) => f.categoria === "sesion_muerta" && f.cuentaComoIntento === false));
  assert.equal(reglas.esperasSeguidas(rows), 0);
  assert.equal(rows.filter((f) => reglas.cuentaComoIntentoReal(f)).length, 0);
  // Y sigue tomable.
  const [otra] = await tomar("ws1", t);
  assert.deepEqual([otra.id, otra.estado], ["k1", "EN_CURSO"]);
});

await prueba("la vieja SQL de vencidas tampoco manda a ERROR por muertes: no las cuenta como esperas", async () => {
  // La tarjeta ya lleva 6 filas sesion_muerta; su candado se venció (sin el reloj, solo /tomar la vería): vuelve a la fila.
  await db.exec(`UPDATE "TarjetaTablero" SET "trabajoIniciadoEn" = '2026-12-09 17:00:00', "trabajoVenceEn" = '2026-12-09 17:10:00', "estado" = 'EN_CURSO' WHERE "id" = 'k1'`);
  const ahora = "2026-12-09T17:11:00.000Z";
  const vencidas = await filas(sql.SQL_PASAR_VENCIDAS_A_ERROR, ["ws1", ahora, "Se pasó del tiempo", ahora, reglas.TOPE_DE_ESPERAS_SEGUIDAS]);
  assert.deepEqual(vencidas.map((f) => [f.id, f.estado]), [["k1", "PLAN_APROBADO"]]);
  assert.match(sql.SQL_PASAR_VENCIDAS_A_ERROR, /'sesion_muerta'/);
});

await prueba("los avisos: desde la 3.ª, 1 cada 2 h, nunca de 9 p. m. a 7 a. m.", async () => {
  assert.equal(debeAvisarSesionesMuertas(2, null, hora(11)), false);
  assert.equal(debeAvisarSesionesMuertas(3, null, hora(11)), true);
  assert.equal(debeAvisarSesionesMuertas(3, hora(10, 0), hora(11, 59)), false);
  assert.equal(debeAvisarSesionesMuertas(3, hora(10, 0), hora(12, 0)), true);
  assert.equal(debeAvisarSesionesMuertas(6, null, hora(21, 0)), false);
  assert.equal(debeAvisarSesionesMuertas(6, null, hora(6, 59)), false);
  assert.equal(debeAvisarSesionesMuertas(6, null, hora(7, 0)), true);
  assert.equal(reglas.sinSesionesMuertas({ a: 1, sesionesMuertas: { seguidas: 4 } }).sesionesMuertas, undefined, "al terminar una etapa bien la cuenta se borra");
  assert.equal(sesionesMuertasSeguidas(null), 0);
});

// ── El cableado (código) ───────────────────────────────────────────────────────────────────
await prueba("el cableado: reloj de cada minuto, /tomar con la misma regla, latido con ultimoLatidoEn, aviso por negocio", async () => {
  const cron = leerRepo("src/app/api/cron/follows/route.ts");
  assert.match(cron, /conCandado\("tablero-candados-sin-latido"/);
  assert.match(cron, /liberarCandadosSinLatido\(\)/);
  assert.ok(cron.indexOf("tablero-candados-sin-latido") < cron.indexOf('"tablero-avisos-al-dueno"'), "va antes de los avisos al dueño");
  const trabajador = leerRepo("src/features/tableros-inteligentes/services/trabajador.ts");
  assert.ok(trabajador.indexOf("liberarSinLatidoEnTx(tx, quienEs(contexto)") < trabajador.indexOf("      SQL_PASAR_VENCIDAS_A_ERROR,"), "/tomar suelta primero con la misma regla de 10 min");
  assert.match(trabajador, /ultimoLatidoEn: ahora/);
  assert.match(trabajador, /pg_advisory|SQL_CANDADO_DEL_NEGOCIO, workspaceId/);
  assert.match(trabajador, /tomadaEn: fila\.trabajoIniciadoEn/);
  assert.match(trabajador, /sinSesionesMuertas\(conMuertes\)/);
  const avisos = leerRepo("src/features/tableros-inteligentes/services/avisos-al-dueno.ts");
  assert.match(avisos, /tablero:avisos-dueno:sesion-muerta:\$\{workspaceId\}/);
  assert.match(avisos, /enviarAlDueno\(workspaceId, texto\)/);
  assert.match(avisos, /debeAvisarSesionesMuertas\(/);
  const paquete = JSON.parse(leerRepo("package.json"));
  assert.equal(paquete.scripts["test:tablero-candado-sin-latido"], "node scripts/check-tablero-candado-sin-latido.mjs");
});

await db.close();
console.log(`\n${pruebas} pruebas, todas bien`);
