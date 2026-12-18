import { test } from "node:test";
import assert from "node:assert/strict";

import {
  evaluarFabrica,
  leerEstadoAviso,
  revisarFabricaParada,
  tituloDeLaParada,
  type PiezasDeFabrica,
} from "./fabrica-parada";
import { leerEstadoGuardado } from "./factory-status";

const MIN = 60_000;
const T0 = Date.parse("2026-12-18T10:00:00Z");
const en = (minutos: number) => new Date(T0 + minutos * MIN);
const iso = (minutos: number) => en(minutos).toISOString();

function jobV1(updatedMin: number) {
  return {
    issue: 7,
    title: "Algo",
    branch: "factory/issue-7",
    stage: "build",
    state: "active",
    result: null,
    startedAt: iso(-100),
    updatedAt: iso(updatedMin),
    stages: { ingest: iso(-100) },
    events: [{ at: iso(updatedMin), stage: "build", text: "x" }],
  };
}

/** Foto v1 como la guarda el CRM: { receivedAt, foto }. */
function guardada(opciones: { llegoMin: number; cola?: number; activoMin?: number | null }) {
  const cola = Array.from({ length: opciones.cola ?? 0 }, (_, i) => ({ number: 100 + i, title: `Issue ${100 + i}` }));
  const foto = {
    v: 1,
    seq: 1,
    generatedAt: iso(opciones.llegoMin),
    repos: [
      {
        repo: "AlexMoreR/AgenteLite",
        checkedAt: iso(opciones.llegoMin),
        queue: cola,
        active: opciones.activoMin == null ? null : jobV1(opciones.activoMin),
        last: null,
      },
    ],
  };
  const estado = leerEstadoGuardado(JSON.stringify({ receivedAt: iso(opciones.llegoMin), foto }));
  assert.ok(estado, "la foto de prueba debe ser válida");
  return estado;
}

test("sin señal: hay cola y la última foto llegó hace más de 30 min", () => {
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -31, cola: 2 }), guardado: null, ahora: en(0) });
  assert.equal(r.parada?.motivo, "sin_senal");
  assert.equal(r.mandar, true);
  assert.match(tituloDeLaParada(r.parada!), /no da señal hace 31 min \(2 issues en cola\)/);
});

test("con señal reciente y nada en cola ni activo no hay parada aunque pase el tiempo", () => {
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -90 }), guardado: null, ahora: en(0) });
  assert.equal(r.parada, null);
  assert.equal(r.mandar, false);
});

test("sin avance: fotos recientes, cola sin trabajo activo y nada cambia hace más de 30 min", () => {
  const primera = evaluarFabrica({ estado: guardada({ llegoMin: -1, cola: 1 }), guardado: null, ahora: en(-40) });
  assert.equal(primera.parada, null);
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -1, cola: 1 }), guardado: primera.estado, ahora: en(0) });
  assert.equal(r.parada?.motivo, "sin_avance");
  assert.equal(r.mandar, true);
});

test("trabajando normal: el trabajo activo avanzó hace 20 min, no avisa", () => {
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -1, cola: 1, activoMin: -20 }), guardado: null, ahora: en(0) });
  assert.equal(r.parada, null);
  assert.equal(r.mandar, false);
});

test("un trabajo activo tiene 60 min: a los 45 sin eventos no avisa, a los 61 sí", () => {
  assert.equal(evaluarFabrica({ estado: guardada({ llegoMin: -1, cola: 1, activoMin: -45 }), guardado: null, ahora: en(0) }).parada, null);
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -1, cola: 1, activoMin: -61 }), guardado: null, ahora: en(0) });
  assert.equal(r.parada?.motivo, "sin_avance");
  assert.equal(r.parada?.hayActivo, true);
});

test("sin cola ni trabajo activo: nunca avisa, aunque no haya avance", () => {
  const r = evaluarFabrica({ estado: guardada({ llegoMin: -1 }), guardado: { huella: "x", cambioEn: iso(-500), aviso: null }, ahora: en(0) });
  assert.equal(r.parada, null);
  assert.equal(r.mandar, false);
});

test("sin ninguna foto guardada no avisa", () => {
  assert.equal(evaluarFabrica({ estado: null, guardado: null, ahora: en(0) }).mandar, false);
});

test("un aviso por parada: no se repite, sí a las 6 h; si no salió se reintenta a los 30 min", () => {
  const estado = guardada({ llegoMin: -31, cola: 1 });
  const primero = evaluarFabrica({ estado, guardado: null, ahora: en(0) });
  const conAviso = { ...primero.estado!, aviso: { en: iso(0), salio: true } };
  assert.equal(evaluarFabrica({ estado, guardado: conAviso, ahora: en(5) }).mandar, false);
  assert.equal(evaluarFabrica({ estado, guardado: conAviso, ahora: en(5 * 60) }).mandar, false);
  assert.equal(evaluarFabrica({ estado, guardado: conAviso, ahora: en(6 * 60 + 1) }).mandar, true);
  const fallido = { ...primero.estado!, aviso: { en: iso(0), salio: false } };
  assert.equal(evaluarFabrica({ estado, guardado: fallido, ahora: en(10) }).mandar, false);
  assert.equal(evaluarFabrica({ estado, guardado: fallido, ahora: en(31) }).mandar, true);
});

test("estado guardado dañado se ignora", () => {
  assert.equal(leerEstadoAviso("no es json"), null);
  assert.equal(leerEstadoAviso(JSON.stringify({ huella: 1 })), null);
});

function piezas(foto: ReturnType<typeof guardada> | null, ahora: Date, memoria: { estado: string | null; avisos: string[] }, salio = true): PiezasDeFabrica {
  return {
    ahora: () => ahora,
    leerFoto: async () => (foto ? JSON.stringify({ receivedAt: foto.receivedAt, foto: foto.foto }) : null),
    leerEstado: async () => memoria.estado,
    guardarEstado: async (valor) => {
      memoria.estado = valor;
    },
    avisar: async ({ titulo }) => {
      memoria.avisos.push(titulo);
      return salio;
    },
    registrar: () => {},
  };
}

test("revisión completa: avisa una sola vez, y otra si volvió a trabajar y se paró de nuevo", async () => {
  const memoria = { estado: null as string | null, avisos: [] as string[] };
  // Parada: cola y sin señal. Varias revisiones seguidas, un solo aviso.
  for (const minuto of [0, 1, 2, 3]) await revisarFabricaParada(piezas(guardada({ llegoMin: -40, cola: 1 }), en(minuto), memoria));
  assert.equal(memoria.avisos.length, 1);
  // Vuelve a trabajar: llega una foto nueva con avance reciente.
  await revisarFabricaParada(piezas(guardada({ llegoMin: 10, cola: 1, activoMin: 10 }), en(10), memoria));
  assert.equal(JSON.parse(memoria.estado!).aviso, null);
  // Se para otra vez (sin señal): avisa de nuevo.
  await revisarFabricaParada(piezas(guardada({ llegoMin: 10, cola: 1, activoMin: 10 }), en(50), memoria));
  assert.equal(memoria.avisos.length, 2);
});

test("revisión: si avisar falla no lanza y queda anotado para reintentar", async () => {
  const memoria = { estado: null as string | null, avisos: [] as string[] };
  const p = piezas(guardada({ llegoMin: -40, cola: 1 }), en(0), memoria);
  p.avisar = async () => {
    throw new Error("sin línea");
  };
  const r = await revisarFabricaParada(p);
  assert.equal(r.avisada, false);
  assert.equal(JSON.parse(memoria.estado!).aviso.salio, false);
});

test("foto v2: cola en la columna entrada cuenta como trabajo", () => {
  const foto = {
    v: 2,
    seq: 2,
    generatedAt: iso(-40),
    repos: [{ repo: "AlexMoreR/AgenteLite", checkedAt: iso(-40) }],
    jobs: [
      {
        id: "AlexMoreR/AgenteLite#9",
        repo: "AlexMoreR/AgenteLite",
        issue: 9,
        issueUrl: "https://github.com/AlexMoreR/AgenteLite/issues/9",
        pr: null,
        shortName: "algo",
        title: "Algo",
        column: "entrada",
        outcome: null,
        stage: null,
        state: "queued",
        rounds: [],
        risk: null,
        costUsd: null,
        startedAt: iso(-45),
        finishedAt: null,
      },
    ],
  };
  const estado = leerEstadoGuardado(JSON.stringify({ receivedAt: iso(-40), foto }));
  assert.ok(estado);
  const r = evaluarFabrica({ estado, guardado: null, ahora: en(0) });
  assert.equal(r.parada?.motivo, "sin_senal");
  assert.equal(r.parada?.enCola, 1);
});
