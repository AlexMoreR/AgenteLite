import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { avisoDatosViejos, formatearDuracion, leerEstadoGuardado, type FotoFabrica, type FotoFabricaV1 } from "./factory-status";
import {
  MAX_BYTES_CUERPO,
  firmarFoto,
  recibirFoto,
  type EntradaRecepcion,
} from "./factory-status-receptor";

// Secreto falso, creado aquí: nunca un valor real.
const SECRETO = randomBytes(24).toString("hex");
const AHORA = 1_797_020_534;

function job(estado: "active" | "stopped" | "done" = "active") {
  return {
    issue: 17,
    title: "Algo",
    branch: "factory/issue-17",
    stage: "build",
    state: estado,
    result: null,
    startedAt: "2026-12-11T20:00:00Z",
    updatedAt: "2026-12-11T20:10:00Z",
    stages: { ingest: "2026-12-11T20:00:00Z", spec: "2026-12-11T20:05:00Z", build: "2026-12-11T20:10:00Z" },
    events: [{ at: "2026-12-11T20:10:00Z", stage: "build", text: "Started build" }],
  };
}

function foto(extra: Record<string, unknown> = {}, seq = AHORA * 1000) {
  return {
    v: 1,
    seq,
    generatedAt: "2026-12-11T20:22:14Z",
    repos: [
      {
        repo: "AlexMoreR/Gestion",
        checkedAt: "2026-12-11T19:25:40Z",
        queue: [{ number: 18, title: "Cola" }],
        active: job(),
        last: null,
      },
    ],
    ...extra,
  };
}

function firmado(cuerpoObj: unknown, opciones: Partial<EntradaRecepcion> = {}): EntradaRecepcion {
  const cuerpo = typeof cuerpoObj === "string" ? cuerpoObj : JSON.stringify(cuerpoObj);
  const timestamp = String(AHORA);
  return {
    secreto: SECRETO,
    cuerpo,
    timestamp,
    firma: firmarFoto(SECRETO, timestamp, cuerpo),
    ahora: AHORA,
    ...opciones,
  };
}

// Guardado falso con la misma regla que el SQL: solo escribe si el seq es mayor.
function baseFalsa() {
  let ultimo = 0;
  let escrituras = 0;
  return {
    guardar: async (f: FotoFabrica) => {
      if (f.seq <= ultimo) return false;
      ultimo = f.seq;
      escrituras += 1;
      return true;
    },
    escrituras: () => escrituras,
  };
}

test("firma válida: 204 y guarda", async () => {
  const base = baseFalsa();
  assert.equal(await recibirFoto(firmado(foto()), base.guardar), 204);
  assert.equal(base.escrituras(), 1);
});

test("firma alterada: 401 y no guarda", async () => {
  const base = baseFalsa();
  const entrada = firmado(foto());
  const firma = entrada.firma!;
  const alterada = (firma[0] === "a" ? "b" : "a") + firma.slice(1);
  assert.equal(await recibirFoto({ ...entrada, firma: alterada }, base.guardar), 401);
  assert.equal(await recibirFoto({ ...entrada, firma: "abc" }, base.guardar), 401);
  assert.equal(await recibirFoto({ ...entrada, firma: null }, base.guardar), 401);
  assert.equal(base.escrituras(), 0);
});

test("firma con otro secreto: 401", async () => {
  const entrada = firmado(foto());
  const otra = firmarFoto(randomBytes(8).toString("hex"), entrada.timestamp!, entrada.cuerpo);
  assert.equal(await recibirFoto({ ...entrada, firma: otra }, baseFalsa().guardar), 401);
});

test("cuerpo alterado después de firmar: 401", async () => {
  const base = baseFalsa();
  const entrada = firmado(foto());
  assert.equal(await recibirFoto({ ...entrada, cuerpo: entrada.cuerpo.replace("Cola", "Colb") }, base.guardar), 401);
  assert.equal(base.escrituras(), 0);
});

test("timestamp viejo y futuro: 401; en el borde de 300 s pasa", async () => {
  const cuerpo = JSON.stringify(foto());
  for (const delta of [-301, 301]) {
    const timestamp = String(AHORA + delta);
    const entrada = { ...firmado(cuerpo), timestamp, firma: firmarFoto(SECRETO, timestamp, cuerpo) };
    assert.equal(await recibirFoto(entrada, baseFalsa().guardar), 401, `delta ${delta}`);
  }
  const timestamp = String(AHORA - 300);
  const borde = { ...firmado(cuerpo), timestamp, firma: firmarFoto(SECRETO, timestamp, cuerpo) };
  assert.equal(await recibirFoto(borde, baseFalsa().guardar), 204);
  assert.equal(await recibirFoto({ ...borde, timestamp: "no-es-numero" }, baseFalsa().guardar), 401);
});

test("seq repetido o menor: 409 y no escribe", async () => {
  const base = baseFalsa();
  assert.equal(await recibirFoto(firmado(foto({}, AHORA * 1000)), base.guardar), 204);
  assert.equal(await recibirFoto(firmado(foto({}, AHORA * 1000)), base.guardar), 409);
  assert.equal(await recibirFoto(firmado(foto({}, AHORA * 1000 - 5)), base.guardar), 409);
  assert.equal(base.escrituras(), 1);
  assert.equal(await recibirFoto(firmado(foto({}, AHORA * 1000 + 1)), base.guardar), 204);
});

test("cuerpo de más de 64 KB: 413, aunque esté bien firmado", async () => {
  const base = baseFalsa();
  const grande = JSON.stringify(foto({ relleno: "x".repeat(MAX_BYTES_CUERPO) }));
  assert.ok(Buffer.byteLength(grande) > MAX_BYTES_CUERPO);
  assert.equal(await recibirFoto(firmado(grande), base.guardar), 413);
  assert.equal(base.escrituras(), 0);
});

test("campo desconocido (en cualquier nivel): 401", async () => {
  const base = baseFalsa();
  assert.equal(await recibirFoto(firmado(foto({ extra: 1 })), base.guardar), 401);
  const anidado = foto();
  (anidado.repos[0].active as Record<string, unknown>).pr = "https://example.com";
  assert.equal(await recibirFoto(firmado(anidado), base.guardar), 401);
  assert.equal(base.escrituras(), 0);
});

test("repos o events de más: 401", async () => {
  const base = baseFalsa();
  const repo = foto().repos[0];
  assert.equal(await recibirFoto(firmado(foto({ repos: Array(11).fill(repo) })), base.guardar), 401);
  assert.equal(await recibirFoto(firmado(foto({ repos: Array(10).fill(repo) })), base.guardar), 204);

  const muchosEventos = foto();
  muchosEventos.repos[0].active.events = Array(7).fill({ at: "x", stage: "build", text: "t" });
  assert.equal(await recibirFoto(firmado(muchosEventos), base.guardar), 401);

  const muchaCola = foto({}, AHORA * 1000 + 9);
  muchaCola.repos[0].queue = Array.from({ length: 101 }, (_, i) => ({ number: i, title: "t" }));
  assert.equal(await recibirFoto(firmado(muchaCola), base.guardar), 401);
});

test("secreto del servidor ausente: 404 (función apagada)", async () => {
  const base = baseFalsa();
  assert.equal(await recibirFoto(firmado(foto(), { secreto: undefined }), base.guardar), 404);
  assert.equal(await recibirFoto(firmado(foto(), { secreto: "" }), base.guardar), 404);
  assert.equal(base.escrituras(), 0);
});

test("foto sin job activo (active y last nulos, y con last)", async () => {
  const base = baseFalsa();
  const vacia = foto();
  Object.assign(vacia.repos[0], { active: null, last: null, checkedAt: null, queue: [] });
  assert.equal(await recibirFoto(firmado(vacia), base.guardar), 204);

  const conUltimo = foto({}, AHORA * 1000 + 1);
  Object.assign(conUltimo.repos[0], { active: null, last: { ...job("done"), result: "ready" } });
  assert.equal(await recibirFoto(firmado(conUltimo), base.guardar), 204);
});

test("foto con job stopped", async () => {
  const detenido = foto();
  detenido.repos[0].active = job("stopped");
  assert.equal(await recibirFoto(firmado(detenido), baseFalsa().guardar), 204);
});

test("JSON roto y strings largos", async () => {
  assert.equal(await recibirFoto(firmado("{no es json"), baseFalsa().guardar), 401);
  let recibida: FotoFabrica | null = null;
  const larga = foto();
  larga.repos[0].queue = [{ number: 1, title: `  ${"y".repeat(500)}  ` }];
  await recibirFoto(firmado(larga), async (f) => {
    recibida = f;
    return true;
  });
  assert.equal((recibida as FotoFabricaV1 | null)?.repos[0].queue[0].title.length, 300);
});

test("leerEstadoGuardado: valores vacíos o dañados dan null", () => {
  assert.equal(leerEstadoGuardado(null), null);
  assert.equal(leerEstadoGuardado("{"), null);
  assert.equal(leerEstadoGuardado(JSON.stringify({ receivedAt: "x", foto: { v: 2 } })), null);
  const ok = leerEstadoGuardado(JSON.stringify({ seq: 1, receivedAt: "2026-12-11T20:00:00Z", foto: foto() }));
  assert.equal(ok?.receivedAt, "2026-12-11T20:00:00Z");
});

test("aviso de datos viejos: 5 min con job activo, 25 min inactiva", () => {
  const t = Date.UTC(2026, 11, 11, 20, 0, 0);
  assert.equal(avisoDatosViejos(t, true, t + 4 * 60_000), null);
  assert.equal(avisoDatosViejos(t, true, t + 6 * 60_000), "Sin señal desde hace 6 min");
  assert.equal(avisoDatosViejos(t, false, t + 20 * 60_000), null);
  assert.equal(avisoDatosViejos(t, false, t + 26 * 60_000), "Sin señal desde hace 26 min");
  assert.equal(formatearDuracion(125 * 60), "2 h 5 min");
  assert.equal(formatearDuracion(45), "45 s");
});

// ---- Formato v2 (tablero) ----

function jobV2(extra: Record<string, unknown> = {}) {
  return {
    id: "AlexMoreR/AgenteLite#11",
    repo: "AlexMoreR/AgenteLite",
    issue: 11,
    issueUrl: "https://github.com/AlexMoreR/AgenteLite/issues/11",
    pr: { number: 12, url: "https://github.com/AlexMoreR/AgenteLite/pull/12" },
    shortName: "pantalla admin fabrica estado",
    title: "Pantalla de admin",
    column: "construccion",
    outcome: null,
    stage: "build",
    state: "active",
    rounds: [{ n: 1, checks: { build: "pass", code: "pass", tests: "fail", security: "pending" } }],
    risk: "medium",
    costUsd: 1.69,
    startedAt: "2026-12-11T20:39:00Z",
    finishedAt: null,
    ...extra,
  };
}

function fotoV2(jobs: unknown[] = [jobV2()], extra: Record<string, unknown> = {}) {
  return {
    v: 2,
    seq: AHORA * 1000,
    generatedAt: "2026-12-11T22:30:00Z",
    repos: [{ repo: "AlexMoreR/AgenteLite", checkedAt: "2026-12-11T22:29:00Z" }],
    jobs,
    ...extra,
  };
}

async function acepta(cuerpo: unknown): Promise<number> {
  return recibirFoto(firmado(cuerpo), baseFalsa().guardar);
}

test("v2 válido: 204; v1 sigue aceptado", async () => {
  assert.equal(await acepta(fotoV2()), 204);
  assert.equal(await acepta(fotoV2([])), 204);
  assert.equal(await acepta(foto()), 204);
});

test("v2: pr nulo, risk y costo nulos, terminado con outcome", async () => {
  assert.equal(await acepta(fotoV2([jobV2({ pr: null, risk: null, costUsd: null })])), 204);
  assert.equal(
    await acepta(fotoV2([jobV2({ column: "terminado", outcome: "merged", state: "done", finishedAt: "2026-12-11T21:00:00Z" })])),
    204,
  );
  assert.equal(await acepta(fotoV2([jobV2({ column: "terminado", outcome: "rejected", state: "done" })])), 204);
});

test("v2: columna desconocida, outcome fuera de terminado y valores inválidos: 401", async () => {
  assert.equal(await acepta(fotoV2([jobV2({ column: "otra" })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ outcome: "merged" })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ column: "terminado", outcome: "otro" })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ state: "otro" })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ stage: "otra" })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ risk: "extremo" })])), 401);
});

test("v2: chequeos con nombre o valor inválido: 401", async () => {
  const ronda = (checks: Record<string, unknown>) => [{ n: 1, checks }];
  const bien = { build: "pass", code: "pass", tests: "pass", security: "pass" };
  assert.equal(await acepta(fotoV2([jobV2({ rounds: ronda(bien) })])), 204);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: ronda({ ...bien, tests: "ok" }) })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: ronda({ ...bien, lint: "pass" }) })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: ronda({ build: "pass", code: "pass", tests: "pass" }) })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: [{ n: 0, checks: bien }] })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: [{ n: 21, checks: bien }] })])), 401);
});

test("v2: más de 5 rondas o más de 60 jobs: 401 (el límite exacto pasa)", async () => {
  const checks = { build: "pass", code: "pass", tests: "pass", security: "pass" };
  const rondas = (cuantas: number) => Array.from({ length: cuantas }, (_, i) => ({ n: i + 1, checks }));
  assert.equal(await acepta(fotoV2([jobV2({ rounds: rondas(5) })])), 204);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: rondas(6) })])), 401);
  assert.equal(await acepta(fotoV2(Array(60).fill(jobV2()))), 204);
  assert.equal(await acepta(fotoV2(Array(61).fill(jobV2()))), 401);
});

test("v2: URLs de otro dominio, javascript:, con @ o con parámetros: 401", async () => {
  const malas = [
    "https://example.com/AlexMoreR/AgenteLite/issues/11",
    "javascript:alert(1)",
    "http://github.com/AlexMoreR/AgenteLite/issues/11",
    "https://github.com@evil.com/AlexMoreR/AgenteLite/issues/11",
    "https://evil.com@github.com/AlexMoreR/AgenteLite/issues/11",
    "https://github.com/AlexMoreR/AgenteLite/issues/11?x=1",
    "https://github.com/AlexMoreR/AgenteLite/issues/11#a",
    "https://github.com/AlexMoreR/AgenteLite/issues/abc",
    "https://github.com/AlexMoreR/AgenteLite/pull/12",
    "https://github.com/AlexMoreR/issues/11",
    "https://github.com/AlexMoreR/AgenteLite/issues/11/extra",
    "https://githubXcom/AlexMoreR/AgenteLite/issues/11",
  ];
  for (const url of malas) {
    assert.equal(await acepta(fotoV2([jobV2({ issueUrl: url })])), 401, url);
  }
  const prMalas = [
    "https://github.com/AlexMoreR/AgenteLite/issues/12",
    "https://github.com/AlexMoreR/AgenteLite/pull/12?x=1",
    "javascript:alert(1)",
    "https://github.com@evil.com/AlexMoreR/AgenteLite/pull/12",
  ];
  for (const url of prMalas) {
    assert.equal(await acepta(fotoV2([jobV2({ pr: { number: 12, url } })])), 401, url);
  }
});

test("v2: costUsd negativo, NaN o Infinity: 401", async () => {
  assert.equal(await acepta(fotoV2([jobV2({ costUsd: -0.01 })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ costUsd: 0 })])), 204);
  // JSON.stringify convierte NaN e Infinity en null; se prueba también el texto crudo.
  for (const crudo of ["NaN", "Infinity", "-Infinity"]) {
    const cuerpo = JSON.stringify(fotoV2([jobV2({ costUsd: 1 })])).replace('"costUsd":1', `"costUsd":${crudo}`);
    assert.ok(cuerpo.includes(crudo));
    assert.equal(await acepta(cuerpo), 401, crudo);
  }
  assert.equal(await acepta(fotoV2([jobV2({ costUsd: "1.5" })])), 401);
});

test("v2: campo desconocido en la foto, en una tarjeta, en una ronda o en pr: 401", async () => {
  assert.equal(await acepta(fotoV2([jobV2()], { extra: 1 })), 401);
  assert.equal(await acepta(fotoV2([jobV2({ extra: 1 })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ rounds: [{ n: 1, extra: 1, checks: { build: "pass", code: "pass", tests: "pass", security: "pass" } }] })])), 401);
  assert.equal(await acepta(fotoV2([jobV2({ pr: { number: 12, url: "https://github.com/a/b/pull/12", extra: 1 } })])), 401);
  assert.equal(await acepta(fotoV2([], { repos: [{ repo: "a/b", checkedAt: null, extra: 1 }] })), 401);
});

test("v2: la firma y el seq siguen mandando", async () => {
  const base = baseFalsa();
  const entrada = firmado(fotoV2());
  assert.equal(await recibirFoto({ ...entrada, firma: "0".repeat(64) }, base.guardar), 401);
  assert.equal(await recibirFoto(entrada, base.guardar), 204);
  assert.equal(await recibirFoto(entrada, base.guardar), 409);
});

test("v2: title y shortName se recortan", async () => {
  let recibida: FotoFabrica | null = null;
  await recibirFoto(firmado(fotoV2([jobV2({ title: `  ${"t".repeat(500)}  `, shortName: "s".repeat(200) })])), async (f) => {
    recibida = f;
    return true;
  });
  const guardada = recibida as FotoFabrica | null;
  assert.equal(guardada?.v, 2);
  if (guardada?.v === 2) {
    assert.equal(guardada.jobs[0].title.length, 300);
    assert.equal(guardada.jobs[0].shortName.length, 80);
  }
});

test("leerEstadoGuardado: lee v2 y v1", () => {
  const v2 = leerEstadoGuardado(JSON.stringify({ receivedAt: "2026-12-11T22:30:00Z", foto: fotoV2() }));
  assert.equal(v2?.foto.v, 2);
  const v1 = leerEstadoGuardado(JSON.stringify({ receivedAt: "2026-12-11T22:30:00Z", foto: foto() }));
  assert.equal(v1?.foto.v, 1);
  assert.equal(leerEstadoGuardado(JSON.stringify({ receivedAt: "x", foto: fotoV2([jobV2({ column: "otra" })]) })), null);
});
