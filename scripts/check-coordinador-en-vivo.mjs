// Pruebas del panel "Coordinador en vivo" del Tablero IA (reglas-coordinador-en-vivo.ts, coordinador-en-vivo.ts y
// la ruta POST /api/trabajador/latido): un latido con datos basura se recorta y los links raros se descartan, el
// semáforo en sus límites, "apagado" a los 2 minutos, lo de HOY (terminadas, falladas, reparadas y cuánto tomó
// cada una), la fila con lo bloqueado, que una clave de otro negocio no vea nada y que sin clave el CRM rechace.
// Usa un prisma FALSO: no necesita base ni red.
// Correr: npm run test:coordinador-en-vivo
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cargar } from "./supervisor-cargar.mjs";

/* ------------------------------------------------------------------ falsos */

const estado = { ajustes: new Map(), tarjetas: [], historial: [], intentos: [], claves: new Map(), alertas: [] };

const coincide = (valor, filtro) => {
  if (filtro && typeof filtro === "object" && !(filtro instanceof Date)) {
    if ("in" in filtro) return filtro.in.includes(valor);
    if ("not" in filtro) return valor !== filtro.not && !(filtro.not === null && valor === null);
    if ("gt" in filtro) return valor !== null && valor > filtro.gt;
    if ("lte" in filtro) return valor !== null && valor <= filtro.lte;
  }
  return valor === filtro;
};

const prismaFalso = {
  appSetting: {
    upsert: async ({ where, create, update }) => {
      estado.ajustes.set(where.key, estado.ajustes.has(where.key) ? update.value : create.value);
    },
    findUnique: async ({ where }) => (estado.ajustes.has(where.key) ? { value: estado.ajustes.get(where.key) } : null),
    findMany: async ({ where }) =>
      [...estado.ajustes.entries()].filter(([key]) => key.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })),
  },
  tarjetaTablero: {
    findMany: async ({ where }) => {
      const delNegocio = estado.tarjetas.filter((t) => t.workspaceId === where.tablero.workspaceId && t.borradoEn === null);
      if (where.estado?.in && where.trabajoVenceEn) {
        // En marcha: PLANEANDO / EN_CURSO / SUBIENDO con el candado vigente.
        return delNegocio.filter((t) => where.estado.in.includes(t.estado) && coincide(t.trabajoVenceEn, where.trabajoVenceEn));
      }
      if (where.OR) {
        // Para tomar: APROBADO / PLAN_APROBADO, o SUBIENDO sin candado.
        return delNegocio
          .filter((t) => t.repo && (t.estado === "APROBADO" || t.estado === "PLAN_APROBADO" || (t.estado === "SUBIENDO" && (!t.trabajoVenceEn || t.trabajoVenceEn <= estado.ahora))))
          .map((t) => ({
            ...t,
            entrantes: t.entrantes ?? [],
            // La última aprobación vigente (accion 'aprobar', sin deshacer, la más nueva): `aprobaciones` de la tarjeta, o ninguna.
            historial: (t.aprobaciones ?? [])
              .filter((a) => !a.deshechoEn)
              .sort((a, b) => b.creadoEn - a.creadoEn)
              .slice(0, 1)
              .map((a) => ({ despues: a.despues })),
          }));
      }
      // Esperando al dueño.
      return delNegocio.filter((t) => t.repo && where.estado.in.includes(t.estado));
    },
  },
  historialTarjeta: {
    findMany: async ({ where }) =>
      estado.historial
        .filter((f) => f.workspaceId === where.tarjeta.tablero.workspaceId && f.origen === where.origen && f.accion === where.accion)
        .filter((f) => f.creadoEn >= where.creadoEn.gte && f.creadoEn < where.creadoEn.lt)
        .sort((a, b) => a.creadoEn - b.creadoEn)
        .map((f) => ({ tarjetaId: f.tarjetaId, creadoEn: f.creadoEn, despues: f.despues, tarjeta: { titulo: f.titulo } })),
  },
  // Las alertas internas (la de la sesión de Claude vencida): lo justo que usan registrarAlerta y resolverAlertasPorClave.
  alertaInterna: {
    findFirst: async ({ where }) => [...estado.alertas].reverse().find((a) => Object.entries(where).every(([campo, valor]) => coincide(a[campo] ?? null, valor))) ?? null,
    create: async ({ data }) => {
      const fila = { id: `al${estado.alertas.length + 1}`, estado: "NUEVA", salioPorWhatsApp: false, veces: 1, resueltaEn: null, ...data };
      estado.alertas.push(fila);
      return fila;
    },
    update: async ({ where, data }) => Object.assign(estado.alertas.find((a) => a.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const cuales = estado.alertas.filter((a) => Object.entries(where).every(([campo, valor]) => coincide(a[campo] ?? null, valor)));
      for (const a of cuales) Object.assign(a, data);
      return { count: cuales.length };
    },
  },
  intentoTarjeta: {
    findMany: async ({ where }) =>
      estado.intentos
        .filter((i) => i.workspaceId === where.tarjeta.tablero.workspaceId && (where.accion ? i.accion === where.accion : true))
        .filter((i) => (where.categoria ? i.categoria === where.categoria : true))
        .filter((i) => i.creadoEn >= where.creadoEn.gte && (!where.creadoEn.lt || i.creadoEn < where.creadoEn.lt))
        .map((i) => ({ tarjetaId: i.tarjetaId, creadoEn: i.creadoEn, causa: i.causa, categoria: i.categoria, tarjeta: { titulo: i.titulo ?? null } })),
  },
};

class ErrorDelTrabajador extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const trabajadorFalso = {
  ErrorDelTrabajador,
  validarClaveTrabajador: async (clave) => estado.claves.get(clave) ?? null,
};

const respuestasFalsas = {
  NextResponse: class {
    constructor(cuerpo, init) {
      this.cuerpo = cuerpo;
      this.status = init?.status ?? 200;
    }
    static json(cuerpo, init) {
      const r = new this(cuerpo, init);
      r.json = async () => cuerpo;
      return r;
    }
  },
};

const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "@prisma/client": { Prisma: {} },
  "next/server": respuestasFalsas,
  "./trabajador": trabajadorFalso,
  "@/features/tableros-inteligentes/services/trabajador": trabajadorFalso,
  "./tableros": { linkDeLaTarjeta: (id) => `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}` },
};

const reglas = cargar("src/features/tableros-inteligentes/services/reglas-coordinador-en-vivo.ts", mocks);
const servicio = cargar("src/features/tableros-inteligentes/services/coordinador-en-vivo.ts", mocks);
const reglas_fila = cargar("src/features/tableros-inteligentes/services/aviso-de-fila.ts", mocks);
const pausaServicio = cargar("src/features/tableros-inteligentes/services/pausa-por-uso-de-claude.ts", mocks);
const rutaLatido = cargar("src/app/api/trabajador/latido/route.ts", mocks);

let pruebas = 0;
async function prueba(nombre, fn) {
  estado.ajustes.clear();
  estado.tarjetas.length = 0;
  estado.historial.length = 0;
  estado.intentos.length = 0;
  estado.claves.clear();
  estado.alertas.length = 0;
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const AHORA = new Date("2026-10-24T18:00:00Z"); // 1:00 p. m. en Bogotá
const hace = (minutos) => new Date(AHORA.getTime() - minutos * 60_000);
const contexto = { claveId: "k1", workspaceId: "ws1", nombre: "aizen1" };
const tarjeta = (extra) => ({
  id: "t1",
  workspaceId: "ws1",
  titulo: "Una tarea",
  estado: "EN_CURSO",
  repo: "aizencrm",
  borradoEn: null,
  intentos: 1,
  reparaciones: 0,
  trabajoIniciadoEn: hace(10),
  trabajoVenceEn: new Date(AHORA.getTime() + 600_000),
  actualizadoEn: hace(10),
  entrantes: [],
  ...extra,
});
estado.ahora = AHORA;

/* ------------------------------------------------------------------ validar lo que llega */

await prueba("un latido con datos basura se recorta: tareas, textos, porcentajes y etapas raras", () => {
  const tareas = Array.from({ length: 25 }, (_, i) => ({ tarjetaId: `t${i}`, titulo: "x".repeat(500), etapa: "construyendo", lugar: "marte", modelo: "claude-sonnet-4-5" }));
  tareas.push({ tarjetaId: "mala", titulo: "sin etapa buena", etapa: "volando" }, "no soy un objeto", null);
  const latido = reglas.latidoDeEntrada(
    { nombre: "p".repeat(200), tareas, carga: { cpu: 250, memoriaPorciento: -5, memoriaUsadaGb: "22.46", discoLibreGb: "mucho", esperandoPc: "sí" }, uso: { limiteAlcanzado: true, reiniciaEn: "no es fecha", motor: "otro" } },
    AHORA,
  );
  assert.equal(latido.recibidoEn, AHORA.toISOString());
  assert.equal(latido.tareas.length, 10, "máximo 10 tareas");
  assert.ok(latido.tareas[0].titulo.length <= 140);
  assert.equal(latido.tareas[0].lugar, "aizen1", "un lugar raro cae en aizen1");
  assert.equal(latido.tareas[0].modelo, "sonnet");
  assert.ok(latido.nombre.length <= 40);
  assert.equal(latido.carga.cpu, 100);
  assert.equal(latido.carga.memoriaPorciento, 0);
  assert.equal(latido.carga.memoriaUsadaGb, 22.5);
  assert.equal(latido.carga.discoLibreGb, null);
  assert.equal(latido.carga.esperandoPc, false, "solo true de verdad cuenta");
  assert.deepEqual(latido.uso, { limiteAlcanzado: true, reiniciaEn: null, motor: null });
  assert.equal(reglas.latidoDeEntrada("texto", AHORA), null);
  assert.equal(reglas.latidoDeEntrada([], AHORA), null);
  assert.deepEqual(reglas.latidoDeEntrada({}, AHORA).tareas, []);
});

await prueba("los links: solo https de claude.ai, github.com o del propio CRM; el resto se descarta", () => {
  const propio = "app.aizenbot.com";
  assert.ok(reglas.linkPermitido("https://claude.ai/code/session_1", propio));
  assert.ok(reglas.linkPermitido("https://github.com/o/r/actions/runs/1", propio));
  assert.ok(reglas.linkPermitido("https://app.aizenbot.com/cliente/tablero-ia", propio));
  assert.equal(reglas.linkPermitido("http://github.com/o/r", propio), null, "http no");
  assert.equal(reglas.linkPermitido("https://github.com.malo.com/x", propio), null);
  assert.equal(reglas.linkPermitido("https://evilgithub.com/x", propio), null);
  assert.equal(reglas.linkPermitido("https://user:pass@github.com/x", propio), null);
  assert.equal(reglas.linkPermitido("javascript:alert(1)", propio), null);
  assert.equal(reglas.linkPermitido("https://otro.com/x", propio), null);
  assert.equal(reglas.linkPermitido("https://app.aizenbot.com/x", null), null, "sin host propio no hay excepción");
  const latido = reglas.latidoDeEntrada(
    { tareas: [{ tarjetaId: "t1", etapa: "subiendo", linkSesion: "https://evil.com/s", linkWorkflow: "https://github.com/o/r/actions/runs/9" }] },
    AHORA,
    propio,
  );
  assert.equal(latido.tareas[0].linkSesion, null);
  assert.equal(latido.tareas[0].linkWorkflow, "https://github.com/o/r/actions/runs/9");
});

await prueba("el agente de cada tarea se conserva, se recorta y es opcional (un latido viejo no lo trae)", async () => {
  const propio = "app.aizenbot.com";
  const latido = reglas.latidoDeEntrada(
    { tareas: [{ tarjetaId: "t1", etapa: "planeando", agente: "Agente Gestión" }, { tarjetaId: "t2", etapa: "planeando" }, { tarjetaId: "t3", etapa: "planeando", agente: "x".repeat(200) }, { tarjetaId: "t4", etapa: "planeando", agente: 7 }] },
    AHORA,
    propio,
  );
  assert.equal(latido.tareas[0].agente, "Agente Gestión");
  assert.equal(latido.tareas[1].agente, null, "sin el campo no se muestra y no pasa nada más");
  assert.equal(latido.tareas[2].agente.length, 60);
  assert.equal(latido.tareas[3].agente, null);
});

/* ------------------------------------------------------------------ semáforo y apagado */

await prueba("semáforo: verde bajo 70 %, amarillo de 70 a 85 %, rojo sobre 85 % o con poco disco", () => {
  const carga = (cpu, memoriaPorciento, extra = {}) => ({ cpu, memoriaPorciento, memoriaUsadaGb: null, memoriaTotalGb: null, discoLibreGb: 200, discoTotalGb: 500, esperandoPc: false, motivoEspera: null, ...extra });
  assert.equal(reglas.semaforoDeLaCarga(carga(69, 69)), "verde");
  assert.equal(reglas.semaforoDeLaCarga(carga(70, 10)), "amarillo");
  assert.equal(reglas.semaforoDeLaCarga(carga(10, 85)), "amarillo", "85 todavía es amarillo");
  assert.equal(reglas.semaforoDeLaCarga(carga(86, 10)), "rojo");
  assert.equal(reglas.semaforoDeLaCarga(carga(10, 99)), "rojo");
  assert.equal(reglas.semaforoDeLaCarga(carga(10, 10, { discoLibreGb: 9 })), "rojo", "poco disco");
  assert.equal(reglas.semaforoDeLaCarga(carga(10, 10, { discoLibreGb: 15 })), "amarillo");
  assert.equal(reglas.semaforoDeLaCarga(carga(10, 10, { esperandoPc: true })), "amarillo", "esperando al PC");
  assert.equal(reglas.semaforoDeLaCarga(carga(null, null, { discoLibreGb: null })), null);
  assert.equal(reglas.semaforoDeLaCarga(null), null);
});

await prueba("apagado: un latido de hace 3 minutos sí, uno de hace 1 minuto no, y sin latido sí", () => {
  assert.equal(reglas.estaApagado(hace(3).toISOString(), AHORA), true);
  assert.equal(reglas.estaApagado(hace(1).toISOString(), AHORA), false);
  assert.equal(reglas.estaApagado(hace(2).toISOString(), AHORA), false, "justo 2 minutos todavía no");
  assert.equal(reglas.estaApagado(null, AHORA), true);
  assert.equal(reglas.estaApagado("basura", AHORA), true);
});

await prueba("palabras: hace cuánto, duración, en qué va y el uso de Claude", () => {
  assert.equal(reglas.haceTexto(14 * 60_000), "hace 14 min");
  assert.equal(reglas.haceTexto(125 * 60_000), "hace 2 h 5 min");
  assert.equal(reglas.haceTexto(10_000), "hace un momento");
  assert.equal(reglas.duracionTexto(65), "1 h 5 min");
  assert.equal(reglas.duracionTexto(0.4), "menos de 1 min");
  assert.equal(reglas.duracionTexto(null), "—");
  assert.equal(reglas.enQueVa({ intento: 2, reparacion: 0, reparacionDe: 3 }), "intento 2");
  assert.equal(reglas.enQueVa({ intento: 3, reparacion: 1, reparacionDe: 3 }), "reparación 1 de 3");
  assert.equal(reglas.textoDelUso({ limiteAlcanzado: false, reiniciaEn: null, motor: null }, AHORA), "Sin límite");
  const reinicio = new Date("2026-10-24T20:00:00Z").toISOString(); // 3:00 p. m. en Bogotá
  const texto = reglas.textoDelUso({ limiteAlcanzado: true, reiniciaEn: reinicio, motor: "claude" }, AHORA);
  assert.match(texto, /Límite de Claude alcanzado, se reinicia a las 3:00/);
  assert.equal(reglas.textoDelUso({ limiteAlcanzado: true, reiniciaEn: hace(5).toISOString(), motor: "claude" }, AHORA), "Límite de Claude alcanzado", "un reinicio que ya pasó no se muestra");
});

await prueba("el día de Bogotá: desde las 5:00 UTC hasta las 5:00 UTC del día siguiente", () => {
  const { desde, hasta } = reglas.rangoDeHoyEnBogota(new Date("2026-10-24T02:00:00Z")); // 9 p. m. del 23 en Bogotá
  assert.equal(desde.toISOString(), "2026-10-23T05:00:00.000Z");
  assert.equal(hasta.toISOString(), "2026-10-24T05:00:00.000Z");
  assert.equal(reglas.rangoDeHoyEnBogota(AHORA).desde.toISOString(), "2026-10-24T05:00:00.000Z");
});

/* ------------------------------------------------------------------ guardar y leer */

await prueba("guardarLatido guarda solo el último por clave; un cuerpo que no es objeto es un 400", async () => {
  await servicio.guardarLatido(contexto, { tareas: [{ tarjetaId: "a", etapa: "planeando" }] }, hace(1));
  await servicio.guardarLatido(contexto, { tareas: [{ tarjetaId: "b", etapa: "construyendo" }] }, AHORA);
  assert.equal(estado.ajustes.size, 1, "una sola fila por clave");
  assert.ok(estado.ajustes.has("trabajador:latido:ws1:k1"));
  const guardado = JSON.parse(estado.ajustes.get("trabajador:latido:ws1:k1"));
  assert.equal(guardado.tareas[0].tarjetaId, "b");
  assert.equal(guardado.recibidoEn, AHORA.toISOString(), "la hora es la de recibido, no la del PC");
  await assert.rejects(() => servicio.guardarLatido(contexto, "hola", AHORA), (error) => error.status === 400);
  await assert.rejects(() => servicio.guardarLatido(contexto, null, AHORA), (error) => error.status === 400);
});

await prueba("máximos del día (31-oct): maximosDelDia sube solo, vuelve a cero al cambiar de día e ignora lo que no es número", async () => {
  const { maximosDelDia } = servicio;
  const primero = maximosDelDia(null, { corriendo: 2, enFila: 3, cupos: 5 }, "2026-10-31");
  assert.deepEqual(primero, { dia: "2026-10-31", corriendoMax: 2, enFilaMax: 3, cupos: 5 });
  assert.equal(maximosDelDia(primero, { corriendo: 1, enFila: 0, cupos: 5 }, "2026-10-31"), null, "nada sube: no se escribe");
  assert.deepEqual(maximosDelDia(primero, { corriendo: 4, enFila: 1, cupos: 5 }, "2026-10-31"), { dia: "2026-10-31", corriendoMax: 4, enFilaMax: 3, cupos: 5 });
  assert.deepEqual(maximosDelDia(primero, { corriendo: 1, enFila: 0, cupos: 6 }, "2026-10-31").cupos, 6, "cambian los cupos: se escribe");
  assert.deepEqual(maximosDelDia(primero, { corriendo: 1, enFila: 0, cupos: 5 }, "2026-11-01"), { dia: "2026-11-01", corriendoMax: 1, enFilaMax: 0, cupos: 5 }, "día nuevo: desde cero");
  assert.equal(maximosDelDia(primero, { corriendo: "9", enFila: -1, cupos: 101 }, "2026-10-31"), null, "lo que no es un entero de 0 a 100 no cuenta");
  assert.equal(maximosDelDia(null, {}, "2026-10-31"), null, "un Coordinador viejo sin las cuentas no escribe nada");
  // 27-nov-2026: `cupos` como objeto (Coordinador nuevo) y como número (Coordinador viejo).
  assert.equal(maximosDelDia(null, { corriendo: 3, enFila: 2, cupos: { cupos: 7, enFila: 2, corriendo: 3 } }, "2026-11-27").cupos, 7, "cupos como objeto: se lee cupos.cupos");
  assert.equal(maximosDelDia(null, { corriendo: 3, enFila: 2, cupos: 5 }, "2026-11-27").cupos, 5, "cupos como número: sigue igual");
  assert.equal(maximosDelDia(null, { corriendo: 3, enFila: 2, cupos: { cupos: "7" } }, "2026-11-27").cupos, null, "cupos.cupos que no es entero no cuenta");
});

await prueba("máximos del día: guardarLatido los guarda por día de Bogotá, ultimoLatido no los confunde y leerCuposDelDia los lee", async () => {
  await servicio.guardarLatido(contexto, { tareas: [], corriendo: 2, enFila: 4, cupos: 5 }, hace(10));
  await servicio.guardarLatido(contexto, { tareas: [], corriendo: 3, enFila: 1, cupos: 5 }, AHORA);
  assert.deepEqual(JSON.parse(estado.ajustes.get("trabajador:cupos-del-dia:ws1")), { dia: "2026-10-24", corriendoMax: 3, enFilaMax: 4, cupos: 5 });
  assert.equal((await servicio.ultimoLatido("ws1")).recibidoEn, AHORA.toISOString());
  assert.deepEqual(await servicio.leerCuposDelDia("ws1", "2026-10-24"), { dia: "2026-10-24", corriendoMax: 3, enFilaMax: 4, cupos: 5 });
  assert.equal(await servicio.leerCuposDelDia("ws1", "2026-10-25"), null, "de otro día no hay");
  // Si guardar los máximos falla, el latido sigue.
  const original = prismaFalso.appSetting.findUnique;
  prismaFalso.appSetting.findUnique = async () => {
    throw new Error("base caída");
  };
  try {
    const respuesta = await servicio.guardarLatido(contexto, { tareas: [], corriendo: 9 }, AHORA);
    assert.equal(respuesta.recibidoEn, AHORA.toISOString());
  } finally {
    prismaFalso.appSetting.findUnique = original;
  }
});

await prueba("una tarea construida en la nube trae modelo sonnet y ver_coordinador dice 'con Sonnet (pedido)' o 'con Sonnet'", async () => {
  const latido = reglas.latidoDeEntrada({ tareas: [
    { tarjetaId: "n1", titulo: "En la nube", etapa: "construyendo", lugar: "nube", modelo: "claude-sonnet-5-5", modeloPedido: true },
    { tarjetaId: "n2", titulo: "Forzada", etapa: "construyendo", lugar: "nube", modelo: "sonnet" },
  ] }, AHORA);
  assert.deepEqual(latido.tareas.map((t) => [t.modelo, t.modeloPedido]), [["sonnet", true], ["sonnet", false]]);
  estado.tarjetas.push(tarjeta({ id: "n1", titulo: "En la nube", estado: "EN_CURSO" }), tarjeta({ id: "n2", titulo: "Forzada", estado: "EN_CURSO" }));
  await servicio.guardarLatido(contexto, { tareas: [
    { tarjetaId: "n1", titulo: "En la nube", etapa: "construyendo", lugar: "nube", modelo: "sonnet", modeloPedido: true },
    { tarjetaId: "n2", titulo: "Forzada", etapa: "construyendo", lugar: "nube", modelo: "sonnet" },
  ] }, hace(0.2));
  const texto = servicio.textoDelCoordinador(await servicio.vistaDelCoordinador("ws1", AHORA));
  assert.match(texto, /«En la nube»: construyendo en Nube de Claude con Sonnet \(pedido\)/);
  assert.match(texto, /«Forzada»: construyendo en Nube de Claude con Sonnet[,\s]/);
  estado.tarjetas.length = 0;
});

await prueba("la vista junta el latido con las tarjetas en marcha: lugar, modelo, en qué va y los links", async () => {
  estado.tarjetas.push(tarjeta({ id: "t1", titulo: "Panel en vivo", estado: "EN_CURSO", intentos: 2 }));
  await servicio.guardarLatido(
    contexto,
    {
      tareas: [{ tarjetaId: "t1", titulo: "Panel en vivo", etapa: "probando", lugar: "github", modelo: "sonnet", inicioEn: hace(14).toISOString(), intento: 2, reparacion: 1, reparacionDe: 3, linkWorkflow: "https://github.com/o/r/actions/runs/7" }],
      carga: { cpu: 40, memoriaPorciento: 50, memoriaUsadaGb: 20, memoriaTotalGb: 40, discoLibreGb: 120, discoTotalGb: 500 },
    },
    hace(0.2),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.enLinea, true);
  assert.equal(vista.tareas.length, 1);
  const [tarea] = vista.tareas;
  assert.deepEqual([tarea.etapaTexto, tarea.lugarTexto, tarea.modeloTexto, tarea.enQueVa], ["Probando", "GitHub Actions", "Sonnet", "reparación 1 de 3"]);
  assert.equal(tarea.linkWorkflow, "https://github.com/o/r/actions/runs/7");
  assert.equal(tarea.agente, null, "un latido sin agente no inventa uno");
  assert.match(tarea.link, /tarjeta=t1/);
  assert.equal(vista.carga.semaforo, "verde");
  const texto = servicio.textoDelCoordinador(vista);
  assert.match(texto, /Coordinador en línea/);
  assert.match(texto, /«Panel en vivo»: probando en GitHub Actions con Sonnet/);
  assert.match(texto, /Uso de Claude: sin dato/);
  assert.match(texto, /Límite de uso: Sin límite/);
});

await prueba("orquestador (1-nov-2026): la que construye la sesión del proyecto se ve 'En la sesión de Gestión', no esperando ni bloqueada", async () => {
  const orquestada = { construccion: { lugar: "orquestador", linkSesion: "https://claude.ai/code/session_01Fija" } };
  estado.tarjetas.push(tarjeta({ id: "t1", titulo: "La lleva la sesión", estado: "EN_CURSO", repo: "gestion", resultado: orquestada }));
  estado.tarjetas.push(tarjeta({ id: "t2", titulo: "Sin agente en el latido", estado: "EN_CURSO", repo: "gestion", resultado: orquestada }));
  estado.tarjetas.push(tarjeta({ id: "t3", titulo: "En la nube de siempre", estado: "EN_CURSO", resultado: { construccion: { lugar: "nube" } } }));
  await servicio.guardarLatido(
    contexto,
    {
      tareas: [
        { tarjetaId: "t1", titulo: "La lleva la sesión", agente: "Agente Gestión", etapa: "construyendo", lugar: "nube" },
        { tarjetaId: "t3", titulo: "En la nube de siempre", agente: "Agente CRM", etapa: "construyendo", lugar: "nube" },
      ],
    },
    hace(0.2),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  const lugar = (id) => vista.tareas.find((t) => t.tarjetaId === id)?.lugarTexto;
  assert.equal(lugar("t1"), "la sesión de Gestión");
  assert.equal(lugar("t2"), "la sesión de gestion", "sin latido, el nombre del repo");
  assert.equal(lugar("t3"), "Nube de Claude", "sin el modo, como siempre");
  assert.equal(vista.esperandoAOtra.cantidad, 0);
  assert.deepEqual(vista.fila.bloqueadas, []);
  assert.match(servicio.textoDelCoordinador(vista), /«La lleva la sesión»: construyendo en la sesión de Gestión \(Agente Gestión\)/);
  assert.equal(servicio.lugarDelOrquestador({ estado: "SUBIENDO", resultado: orquestada }, "Agente Gestión"), null, "solo mientras construye");
});

await prueba("sin latido (o con uno viejo) el panel dice apagado, pero las tarjetas se siguen viendo", async () => {
  estado.tarjetas.push(tarjeta({ id: "t1", titulo: "En marcha", estado: "PLANEANDO" }));
  let vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.enLinea, false);
  assert.equal(vista.nunca, true);
  assert.equal(vista.tareas.length, 1, "la base dice qué hay en marcha");
  assert.equal(vista.tareas[0].etapa, "planeando", "sin latido, la etapa sale del estado");
  assert.match(servicio.textoDelCoordinador(vista), /apagado o sin conexión/);
  await servicio.guardarLatido(contexto, { carga: { cpu: 10 } }, hace(3));
  vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.enLinea, false);
  assert.equal(vista.nunca, false);
  assert.equal(vista.ultimoLatidoEn, hace(3).toISOString());
  assert.match(servicio.textoDelCoordinador(vista), /el último latido fue hace 3 min/);
});

await prueba("una clave de otro negocio no ve nada: ni el latido, ni las tarjetas, ni lo de hoy", async () => {
  estado.tarjetas.push(tarjeta({ id: "t1", workspaceId: "ws1" }), tarjeta({ id: "t9", workspaceId: "ws2", titulo: "Ajena" }));
  estado.historial.push({ workspaceId: "ws2", tarjetaId: "t9", titulo: "Ajena", origen: "TRABAJADOR", accion: "estado", creadoEn: hace(30), despues: { subida: { commit: "abc" }, estado: "HECHO" } });
  await servicio.guardarLatido({ claveId: "k9", workspaceId: "ws2", nombre: "otro" }, { tareas: [{ tarjetaId: "t9", etapa: "construyendo" }] }, hace(0.1));
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.nunca, true, "el latido de ws2 no es de ws1");
  assert.deepEqual(vista.tareas.map((t) => t.tarjetaId), ["t1"]);
  assert.equal(vista.hoy.terminadas, 0);
  const de2 = await servicio.vistaDelCoordinador("ws2", AHORA);
  assert.equal(de2.nunca, false);
});

await prueba("con dos claves se muestra el latido más reciente", async () => {
  await servicio.guardarLatido({ claveId: "vieja", workspaceId: "ws1", nombre: "viejo" }, { nombre: "viejo" }, hace(60));
  await servicio.guardarLatido({ claveId: "nueva", workspaceId: "ws1", nombre: "nuevo" }, { nombre: "nuevo" }, hace(0.1));
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.nombre, "nuevo");
  assert.equal(vista.enLinea, true);
});

/* ------------------------------------------------------------------ la fila */

await prueba("la fila: lo que sigue en orden y lo bloqueado con su motivo (otra tarjeta, el dueño, un choque)", async () => {
  estado.tarjetas.push(
    tarjeta({ id: "f1", titulo: "Primera", estado: "APROBADO", trabajoVenceEn: null }),
    tarjeta({ id: "f2", titulo: "Segunda", estado: "PLAN_APROBADO", trabajoVenceEn: null }),
    tarjeta({ id: "f3", titulo: "Depende", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: { id: "o-base", titulo: "La base" } }] }),
    tarjeta({ id: "f4", titulo: "Choca", estado: "APROBADO", trabajoVenceEn: null }),
    tarjeta({ id: "f5", titulo: "Espera tu sí", estado: "PLAN_LISTO", trabajoVenceEn: null }),
    tarjeta({ id: "f6", titulo: "Sin repo", estado: "APROBADO", repo: null, trabajoVenceEn: null }),
  );
  await servicio.guardarLatido(contexto, { esperas: [{ tarjetaId: "f4", motivo: "toca la misma zona que otra tarea" }] }, hace(0.1));
  const { fila } = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.deepEqual(fila.siguientes.map((i) => i.tarjetaId), ["f1", "f2"]);
  const bloqueadas = Object.fromEntries(fila.bloqueadas.map((i) => [i.tarjetaId, i.motivo]));
  assert.equal(bloqueadas.f3, "Espera a la tarjeta «La base»");
  assert.equal(bloqueadas.f4, "toca la misma zona que otra tarea");
  assert.equal(bloqueadas.f5, "Espera tu aprobación del plan");
  assert.ok(!("f6" in bloqueadas) && !fila.siguientes.some((i) => i.tarjetaId === "f6"), "sin repo no es del Coordinador");
});

await prueba("la fila (8-dic-2026): una APROBADO que espera tu respuesta sale de la fila tomable, con la pregunta COMPLETA y la categoría", async () => {
  const larga = `¿Se devuelve el abono si la clienta cancela? ${"Más detalle de la duda. ".repeat(40)}FIN`;
  estado.tarjetas.push(
    tarjeta({ id: "r1", numero: 41, titulo: "Con pregunta", estado: "APROBADO", trabajoVenceEn: null, creadoEn: hace(300), resultado: { preguntaPrevia: { pregunta: larga, categoria: "politica", ronda: 1, cuando: hace(240).toISOString() } } }),
    tarjeta({ id: "r2", titulo: "Ya respondida", estado: "APROBADO", trabajoVenceEn: null, creadoEn: hace(200), resultado: { preguntaPrevia: { pregunta: "¿x?", categoria: "plata", ronda: 1, cuando: hace(100).toISOString(), respondidaEn: hace(50).toISOString() } } }),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.deepEqual(vista.fila.siguientes.map((i) => i.tarjetaId), ["r2"], "la respondida sigue en la fila; la que espera, no");
  assert.ok(!vista.fila.bloqueadas.some((i) => i.tarjetaId === "r1"));
  assert.equal(vista.esperanTuRespuesta.cantidad, 1);
  const [espera] = vista.esperanTuRespuesta.tarjetas;
  assert.equal(espera.tarjetaId, "r1");
  assert.equal(espera.motivo, `Espera tu respuesta (política): ${larga.replace(/\s+/g, " ").trim()}`);
  assert.deepEqual([espera.pregunta.categoria, espera.pregunta.ronda, espera.numero, espera.estado], ["politica", 1, 41, "APROBADO"]);
  assert.equal(espera.enFilaDesde, hace(240).toISOString(), "desde cuándo espera: la hora de la pregunta");
  // Cada tarjeta de la fila trae desde cuándo está (sin historial: su creación) para el aviso de 1 hora.
  assert.equal(vista.fila.siguientes[0].enFilaDesde, hace(200).toISOString());
  const texto = servicio.textoDelCoordinador(vista);
  assert.ok(texto.includes(`Esperan tu respuesta (1): «Con pregunta» (espera tu respuesta (política): ${larga.replace(/\s+/g, " ").trim()}).`));
  const mcp = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/tableros-inteligentes.ts"), "utf8");
  assert.match(mcp, /esperan_tu_respuesta: \{/);
  assert.match(mcp, /pregunta: item\.pregunta\?\.texto/);
});

await prueba("la fila (9-dic-2026): cada tarjeta dice por qué no arranca; las tomables, según apagado, límite, puestos o sesión sin señal", async () => {
  estado.tarjetas.push(
    tarjeta({ id: "m1", titulo: "Tomable", estado: "APROBADO", trabajoVenceEn: null, creadoEn: hace(500) }),
    tarjeta({ id: "m2", titulo: "Tomada sin latido", estado: "APROBADO", creadoEn: hace(501), trabajoIniciadoEn: hace(20), ultimoLatidoEn: hace(7) }),
    tarjeta({ id: "m4", titulo: "Latido reciente", estado: "APROBADO", creadoEn: hace(503), trabajoIniciadoEn: hace(20), ultimoLatidoEn: hace(1) }),
    tarjeta({ id: "m5", titulo: "Con error previo", estado: "APROBADO", trabajoVenceEn: null, creadoEn: hace(504), resultado: { error: { categoria: "otra", motivo: "falló el build\ncausa X" } } }),
    tarjeta({ id: "m3", titulo: "Con pregunta", estado: "APROBADO", trabajoVenceEn: null, creadoEn: hace(502), resultado: { preguntaPrevia: { pregunta: "¿Cuánto cobramos?", categoria: "plata", ronda: 1, cuando: hace(240).toISOString() } } }),
  );
  await servicio.guardarLatido(contexto, { nombre: "aizen1", uso: { limiteAlcanzado: false } }, hace(0.1));
  let vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  const motivos = () => Object.fromEntries(vista.fila.siguientes.map((i) => [i.tarjetaId, i.motivo]));
  assert.equal(motivos().m1, "Lista, se toma en la próxima vuelta");
  assert.equal(motivos().m2, "Sesión sin señal hace 7 min (se libera a los 10)");
  assert.equal(motivos().m4, "Lista, se toma en la próxima vuelta", "con latido reciente no hay aviso de señal");
  assert.equal(motivos().m5, "Error: falló el build causa X");
  assert.ok(vista.fila.siguientes.every((i) => !("sinSenalMin" in i) && !("errorPrevio" in i)), "los datos internos no salen en la vista");
  assert.ok(!("m3" in motivos()), "la que espera respuesta no cuenta como tomable");
  const espera = vista.esperanTuRespuesta.tarjetas.find((i) => i.tarjetaId === "m3");
  assert.equal(espera.motivo, "Espera tu respuesta (plata): ¿Cuánto cobramos?");
  for (const item of [...vista.fila.siguientes, ...vista.fila.bloqueadas, ...vista.esperanTuRespuesta.tarjetas]) {
    assert.ok(typeof item.motivo === "string" && item.motivo.trim(), `${item.tarjetaId} sin motivo`);
  }
  // Límite de uso de Claude.
  await servicio.guardarLatido(contexto, { nombre: "aizen1", uso: { limiteAlcanzado: true } }, hace(0.1));
  vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.match(motivos().m1, /^Límite de uso de Claude/);
  // Pausa por uso de Claude vigente: el motivo la dice; con la reanudación ya vencida vuelve el de relleno.
  const reanudaEn = new Date(AHORA.getTime() + 2 * 3_600_000).toISOString();
  await servicio.guardarLatido(contexto, { nombre: "aizen1", uso: { limiteAlcanzado: false }, pausaUso: { activa: true, umbral: 90, pausado: true, reiniciaEn: reanudaEn, sesion: { porcentaje: 93, reinicio: "3pm" } } }, hace(0.1));
  vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.match(motivos().m1, /^Pausado por uso de Claude/);
  assert.equal(vista.usoDeClaude.reiniciaEn, reanudaEn);
  vista = await servicio.vistaDelCoordinador("ws1", new Date(AHORA.getTime() + 3 * 3_600_000));
  assert.ok(!/^Pausado por uso de Claude/.test(vista.fila.siguientes[0].motivo), "vencida la reanudación, ya no dice pausa");
  assert.equal(reglas_fila.motivoDeLaTarjetaDeLaFila({ enLinea: true, pausaDeUsoTexto: "Pausado por uso de Claude hasta las 3:00 p. m." }), "Pausado por uso de Claude hasta las 3:00 p. m.");
  // Sin puesto libre: ya trabajan tantas como la meta.
  await servicio.guardarLatido(contexto, { nombre: "aizen1", uso: { limiteAlcanzado: false } }, hace(0.1));
  const sinPuesto = reglas_fila.motivoDeLaTarjetaDeLaFila({ enLinea: true, trabajando: 5, meta: 5 });
  assert.equal(sinPuesto, "Sin puesto libre (5 de 5)");
  // El orden de la regla pura.
  const base = { enLinea: false, trabajando: 5, meta: 5, limiteDeUso: { alcanzado: true } };
  assert.equal(reglas_fila.motivoDeLaTarjetaDeLaFila({ ...base, error: "se cayó" }), "Error: se cayó");
  assert.equal(reglas_fila.motivoDeLaTarjetaDeLaFila(base), "Coordinador apagado");
  assert.equal(reglas_fila.motivoDeLaTarjetaDeLaFila({ ...base, espera: "La base", error: "x" }), "Espera a la tarjeta «La base»");
  assert.equal(reglas_fila.motivoDeLaTarjetaDeLaFila({ ...base, enLinea: true }), "Límite de uso de Claude");
  // ver_coordinador y el panel usan el mismo motivo y el mismo grupo.
  const mcp = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/tableros-inteligentes.ts"), "utf8");
  assert.match(mcp, /fila: vista\.fila\.siguientes\.map\(\(item\) => \(\{[^}]*motivo: item\.motivo/);
  assert.match(mcp, /esperan_tu_respuesta: \{/);
  const panel = fs.readFileSync(path.join(process.cwd(), "src/features/tableros-inteligentes/components/CoordinadorEnVivo.tsx"), "utf8");
  assert.match(panel, /Esperan tu respuesta/);
  // Se quitan las tarjetas de esta prueba para no tocar las siguientes.
  estado.tarjetas = estado.tarjetas.filter((t) => !["m1", "m2", "m3", "m4", "m5"].includes(t.id));
});

await prueba("la fila: las que esperan que las apruebes en la pantalla (Meta Ads) van a bloqueadas con su motivo y «Necesita humano»; Libro V3 por voz sigue en la fila", async () => {
  const resumenDePasos = (pasos) => [pasos.actual, pasos.necesitaHumano, pasos.pasos.map((paso) => paso.estado).join(",")];
  const aprobada = (via, minutos = 30, extra = {}) => ({ creadoEn: hace(minutos), despues: { momento: "tarea", via }, ...extra });
  estado.tarjetas.push(
    tarjeta({ id: "p1", titulo: "Libro por voz", estado: "PLAN_APROBADO", plan: "p", trabajoVenceEn: null, zonaProtegida: ["LIBRO_V3"], aprobaciones: [aprobada("voz")] }),
    tarjeta({ id: "p2", titulo: "Subida del libro por voz", estado: "SUBIENDO", trabajoVenceEn: null, zonaProtegida: ["LIBRO_V3"], aprobaciones: [aprobada("voz")] }),
    tarjeta({
      id: "p3",
      titulo: "Libro en pantalla",
      estado: "APROBADO",
      trabajoVenceEn: null,
      zonaProtegida: ["LIBRO_V3"],
      // La más nueva vigente manda: la de pantalla; la de voz posterior se deshizo.
      aprobaciones: [aprobada("voz", 60), aprobada("pantalla", 20), aprobada("voz", 5, { deshechoEn: hace(4) })],
    }),
    tarjeta({ id: "p4", titulo: "Anuncios por voz", estado: "APROBADO", trabajoVenceEn: null, zonaProtegida: ["META_ADS"], aprobaciones: [aprobada("voz")] }),
    tarjeta({ id: "p5", titulo: "Chats por voz", estado: "APROBADO", trabajoVenceEn: null, zonaProtegida: ["CHATS"], aprobaciones: [aprobada("voz")] }),
    tarjeta({ id: "p6", titulo: "Las dos por voz", estado: "APROBADO", trabajoVenceEn: null, zonaProtegida: ["LIBRO_V3", "META_ADS", "CHATS"], aprobaciones: [aprobada("voz")] }),
    tarjeta({ id: "p7", titulo: "Sin zona", estado: "APROBADO", trabajoVenceEn: null }),
  );
  // Desde 05d6fbe (decisión del dueño, 31-oct-2026) Libro V3 y chats arrancan con la voz; solo Meta Ads espera la pantalla.
  const sinLatido = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.ok(sinLatido.fila.siguientes.every((i) => i.motivo === "Coordinador apagado"), "sin latido reciente la tomable dice que el Coordinador está apagado");
  await servicio.guardarLatido(contexto, { nombre: "aizen1" }, hace(0.1));
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  const { fila } = vista;
  assert.deepEqual(fila.siguientes.map((i) => i.tarjetaId), ["p2", "p5", "p1", "p3", "p7"], "Libro V3 y chats por voz, la pantalla y sin zona siguen en la fila, en el orden de /tomar (SUBIENDO primero)");
  assert.deepEqual(fila.siguientes.map((i) => i.motivo), fila.siguientes.map(() => "Lista, se toma en la próxima vuelta"));
  const bloqueadas = Object.fromEntries(fila.bloqueadas.map((i) => [i.tarjetaId, i]));
  assert.equal(bloqueadas.p4.motivo, "Espera que la apruebes en la pantalla (Meta Ads)");
  assert.equal(bloqueadas.p4.pasos.necesitaHumano, true);
  assert.deepEqual(resumenDePasos(bloqueadas.p4.pasos), ["plan", true, "necesita_humano,pendiente,pendiente,pendiente,pendiente"]);
  assert.equal(bloqueadas.p6.motivo, "Espera que la apruebes en la pantalla (Meta Ads)");
  for (const id of ["p4", "p6"]) assert.ok(!fila.siguientes.some((i) => i.tarjetaId === id), `${id} no está en la fila`);
  // El orden de hoy (21-nov-2026): las dos en Media, así que desempata categoriaDeLaFila (la que toca chats antes).
  assert.deepEqual(fila.bloqueadas.map((i) => i.tarjetaId), ["p6", "p4"]);

  const texto = servicio.textoDelCoordinador(vista);
  const enLaFila = texto.split("\n").find((linea) => linea.startsWith("Sigue en la fila:"));
  const lista = "(Lista, se toma en la próxima vuelta)";
  assert.equal(enLaFila, `Sigue en la fila: 1. «Subida del libro por voz» ${lista}; 2. «Chats por voz» ${lista}; 3. «Libro por voz» ${lista}; 4. «Libro en pantalla» ${lista}; 5. «Sin zona» ${lista}.`);
  assert.match(texto, /Bloqueadas: [^\n]*«Las dos por voz» \(espera que la apruebes en la pantalla \(Meta Ads\)\)/);
  assert.match(texto, /«Anuncios por voz» \(espera que la apruebes en la pantalla \(Meta Ads\)\)/);

  // Si una tarjeta de la fila trae motivo, la línea lo muestra entre paréntesis.
  const conMotivo = { ...vista, fila: { ...fila, siguientes: [{ ...fila.siguientes[0], motivo: "Un motivo" }] } };
  assert.match(servicio.textoDelCoordinador(conMotivo), /Sigue en la fila: 1\. «Subida del libro por voz» \(Un motivo\)\./);

  // ver_coordinador: cada elemento de `fila` trae su motivo, como `bloqueadas`.
  const mcp = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/tableros-inteligentes.ts"), "utf8");
  assert.match(mcp, /fila: vista\.fila\.siguientes\.map\(\(item\) => \(\{[^}]*motivo: item\.motivo/);
});

await prueba("la fila (21-nov-2026): Urgente, Alta, Media y Baja, en el mismo orden con que /tomar escoge", async () => {
  estado.tarjetas.push(
    // Se aprobó primero una Baja (es la más vieja de la fila) y después una Urgente.
    tarjeta({ id: "q-baja", titulo: "Baja vieja", estado: "APROBADO", trabajoVenceEn: null, prioridad: "BAJA" }),
    tarjeta({ id: "q-media-chats", titulo: "Media con los chats", estado: "APROBADO", trabajoVenceEn: null, prioridad: "MEDIA" }),
    tarjeta({ id: "q-media", titulo: "Media", estado: "APROBADO", trabajoVenceEn: null }),
    tarjeta({ id: "q-alta", titulo: "Alta", estado: "APROBADO", trabajoVenceEn: null, prioridad: "ALTA" }),
    tarjeta({ id: "q-marcada", titulo: "Baja pero marcada urgente", estado: "APROBADO", trabajoVenceEn: null, prioridad: "BAJA", urgente: true }),
    tarjeta({ id: "q-urgente", titulo: "Urgente nueva", estado: "APROBADO", trabajoVenceEn: null, prioridad: "URGENTE" }),
  );
  const { fila } = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.deepEqual(
    fila.siguientes.map((i) => i.tarjetaId),
    ["q-marcada", "q-urgente", "q-alta", "q-media-chats", "q-media", "q-baja"],
    "la Urgente pasa adelante de la Baja aprobada antes; la marca urgente cuenta como Urgente; en Media desempatan los chats",
  );
  const servicioTexto = fs.readFileSync(path.join(process.cwd(), "src/features/tableros-inteligentes/services/coordinador-en-vivo.ts"), "utf8");
  assert.match(servicioTexto, /orderBy: \[\{ creadoEn: "asc" \}, \{ numero: "asc" \}\]/, "la más vieja primero, como ORDEN_PARA_TOMAR");
});

await prueba("en error y esperando a otra: los números y la lista (con la línea para el dueño y «que está en error»)", async () => {
  estado.tarjetas.push(
    tarjeta({ id: "e1", titulo: "Rota", estado: "ERROR", trabajoVenceEn: null, resultado: { recogida: { veces: 1, linea: "Falta que decidas A o B" } } }),
    tarjeta({ id: "e2", titulo: "Otra rota", estado: "ERROR", trabajoVenceEn: null }),
    tarjeta({ id: "e3", titulo: "Sin repo en error", estado: "ERROR", repo: null, trabajoVenceEn: null }),
    tarjeta({ id: "w1", titulo: "Espera al molde", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: { id: "o-molde", titulo: "El molde", estado: "ERROR" } }] }),
    tarjeta({ id: "w2", titulo: "Espera en curso", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: { id: "o-base", titulo: "La base", estado: "EN_CURSO" } }] }),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.errores.cantidad, 2);
  assert.deepEqual(vista.errores.tarjetas.map((i) => [i.tarjetaId, i.motivo]), [["e1", "Falta que decidas A o B"], ["e2", null]]);
  assert.equal(vista.esperandoAOtra.cantidad, 2);
  const motivos = Object.fromEntries(vista.esperandoAOtra.tarjetas.map((i) => [i.tarjetaId, i.motivo]));
  assert.equal(motivos.w1, "Esperando a «El molde», que está en error");
  assert.equal(motivos.w2, "Esperando a «La base»");
  const texto = servicio.textoDelCoordinador(vista);
  assert.match(texto, /En error: 2 — «Rota» \(Falta que decidas A o B\); «Otra rota»\./);
  assert.match(texto, /Esperando a otra: 2 — /);
  assert.equal(vista.esperandoAOtra.esperanTuSiFinal, 0);
  assert.doesNotMatch(texto, /en Por revisar\)/);
  assert.doesNotMatch(texto, /sí final/);
});

await prueba("esperando a otra: las que dependen de una POR_REVISAR salen «en Por revisar» (sin «sí final»), con el link a la parte 1", async () => {
  const parte1 = { id: "pr1", titulo: "La parte 1", estado: "POR_REVISAR" };
  estado.tarjetas.push(
    tarjeta({ id: "s1", titulo: "Parte 2", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: parte1 }] }),
    tarjeta({ id: "s2", titulo: "Parte 3", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: parte1 }] }),
    tarjeta({ id: "s3", titulo: "Espera en curso", estado: "APROBADO", trabajoVenceEn: null, entrantes: [{ origen: { id: "ec1", titulo: "La base", estado: "EN_CURSO" } }] }),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.esperandoAOtra.cantidad, 3);
  assert.equal(vista.esperandoAOtra.esperanTuSiFinal, 2);
  const porId = Object.fromEntries(vista.esperandoAOtra.tarjetas.map((i) => [i.tarjetaId, i]));
  for (const id of ["s1", "s2"]) {
    assert.equal(porId[id].esperaA.link, "https://app.aizenbot.com/cliente/tablero-ia?tarjeta=pr1");
    assert.equal(porId[id].esperaA.estado, "POR_REVISAR");
    assert.equal(porId[id].esperaA.tarjetaId, "pr1");
    assert.equal(porId[id].motivo, "Esperando a «La parte 1»: la parte 1 está en Por revisar");
  }
  assert.equal(porId.s3.esperaA.estado, "EN_CURSO");
  assert.equal(porId.s3.esperaA.link, "https://app.aizenbot.com/cliente/tablero-ia?tarjeta=ec1");
  const texto = servicio.textoDelCoordinador(vista);
  assert.match(texto, /Esperando a otra: 3 \(2 en Por revisar\) — /);
  assert.doesNotMatch(texto, /sí final/);
  assert.match(texto, /«Parte 2» \(Esperando a «La parte 1»: la parte 1 está en Por revisar; parte 1: https:\/\/app\.aizenbot\.com\/cliente\/tablero-ia\?tarjeta=pr1\)/);
  // Con una sola: "1 en Por revisar".
  const una = { ...vista, esperandoAOtra: { ...vista.esperandoAOtra, esperanTuSiFinal: 1 } };
  assert.match(servicio.textoDelCoordinador(una), /Esperando a otra: 3 \(1 en Por revisar\)/);

  // ver_coordinador: el número y, por tarjeta, de cuál depende.
  const mcp = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/tableros-inteligentes.ts"), "utf8");
  assert.match(mcp, /esperan_tu_si_final: vista\.esperandoAOtra\.esperanTuSiFinal/);
  assert.match(mcp, /espera_a: item\.esperaA \? \{ tarjeta_id: item\.esperaA\.tarjetaId, titulo: item\.esperaA\.titulo, estado: item\.esperaA\.estado, link: item\.esperaA\.link \}/);
});

/* ------------------------------------------------------------------ lo de hoy */

await prueba("hoy: cuenta terminadas, falladas y reparadas, con cuánto tomó cada una; lo de ayer no cuenta", async () => {
  const paso = (tarjetaId, titulo, minutos, despues = { estado: "EN_CURSO" }) => ({ workspaceId: "ws1", tarjetaId, titulo, origen: "TRABAJADOR", accion: "estado", creadoEn: hace(minutos), despues });
  const subida = { estado: "HECHO", subida: { commit: "abc" } };
  const error = { estado: "ERROR", motivo: "no pasó" };
  estado.historial.push(
    paso("a", "Terminada", 70, { estado: "PLANEANDO" }),
    paso("a", "Terminada", 40),
    paso("a", "Terminada", 25, subida),
    paso("b", "Fallida", 50, { estado: "PLANEANDO" }),
    paso("b", "Fallida", 20, error),
    // Falló, se reparó y al final subió: cuenta como terminada (su último resultado).
    paso("c", "Reparada", 100, { estado: "PLANEANDO" }),
    paso("c", "Reparada", 90, error),
    paso("c", "Reparada", 10, subida),
    // De ayer (antes de las 5:00 UTC de hoy): no cuenta.
    { ...paso("d", "De ayer", 0, subida), creadoEn: new Date("2026-10-23T20:00:00Z") },
  );
  estado.intentos.push(
    { workspaceId: "ws1", tarjetaId: "c", accion: "reparar", creadoEn: hace(85) },
    { workspaceId: "ws1", tarjetaId: "c", accion: "reparar", creadoEn: hace(60) },
    { workspaceId: "ws1", tarjetaId: "x", accion: "reparar", creadoEn: new Date("2026-10-23T20:00:00Z") },
    { workspaceId: "ws2", tarjetaId: "y", accion: "reparar", creadoEn: hace(5) },
  );
  const { hoy } = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(hoy.terminadas, 2);
  assert.equal(hoy.falladas, 1);
  assert.equal(hoy.reparadas, 2, "solo las reparaciones de hoy y de este negocio");
  const porId = Object.fromEntries(hoy.trabajos.map((t) => [t.tarjetaId, t]));
  assert.equal(porId.a.duracionMinutos, 45, "de 70 a 25 minutos atrás");
  assert.equal(porId.b.resultado, "fallo");
  assert.equal(porId.b.duracionMinutos, 30);
  assert.equal(porId.c.resultado, "terminada");
  assert.equal(porId.c.reparaciones, 2);
  assert.equal(porId.c.duracionMinutos, 90);
  assert.ok(!porId.d);
  assert.deepEqual(hoy.trabajos.map((t) => t.tarjetaId), ["c", "b", "a"], "lo más nuevo primero");
});

/* ------------------------------------------------------------------ pausa por uso de Claude (26-oct-2026) */

const reinicioDePausa = "2026-10-26T20:20:00.000Z"; // lun 26 oct, 3:20 p. m. en Bogotá
const pausaDelLatido = (cambios = {}) => ({
  activa: true,
  umbral: 80,
  sesion: { porcentaje: 42, reinicio: "Oct 26, 3:20pm (America/Bogota)" },
  semana: { porcentaje: 63.4, reinicio: "Oct 30, 7am (America/Bogota)" },
  leidoEn: AHORA.toISOString(),
  pausado: false,
  reiniciaEn: null,
  sinLeerDesde: null,
  ...cambios,
});

await prueba("esperas y cupos: el latido guarda tipo, contra y cupos (y siguen igual al leer lo guardado)", () => {
  const cuerpo = {
    esperas: [
      { tarjetaId: "a1", motivo: "toca el mismo archivo", tipo: "choque", contra: "b1" },
      { tarjetaId: "a2", motivo: "nube llena", tipo: "NUBE " },
      { tarjetaId: "a3", motivo: "x", tipo: "version", contra: "c".repeat(200) },
    ],
    cupos: { cupos: 7, enFila: 3, corriendo: 4 },
  };
  const latido = reglas.latidoDeEntrada(cuerpo, AHORA);
  assert.deepEqual(latido.esperas[0], { tarjetaId: "a1", motivo: "toca el mismo archivo", tipo: "choque", contra: "b1" });
  assert.equal(latido.esperas[1].tipo, "nube", "mayúsculas y espacios no importan");
  assert.equal(latido.esperas[1].contra, null);
  assert.ok(latido.esperas[2].contra.length <= 60, "contra se recorta a 60");
  assert.deepEqual(latido.cupos, { cupos: 7, enFila: 3, corriendo: 4 });
  const releido = reglas.latidoGuardado(JSON.stringify(latido));
  assert.deepEqual(releido.esperas, latido.esperas);
  assert.deepEqual(releido.cupos, latido.cupos);
});

await prueba("esperas y cupos: un tipo inventado queda vacío y los cupos raros se descartan", () => {
  const latido = reglas.latidoDeEntrada({ esperas: [{ tarjetaId: "a1", motivo: "m", tipo: "marciano", contra: 5 }, { tarjetaId: "a2", tipo: ["choque"] }] }, AHORA);
  assert.equal(latido.esperas[0].tipo, null);
  assert.equal(latido.esperas[0].contra, null, "un contra que no es texto queda vacío");
  assert.equal(latido.esperas[1].tipo, null);
  for (const malos of [{ cupos: 101, enFila: 0, corriendo: 0 }, { cupos: -1, enFila: 0, corriendo: 0 }, { cupos: 2.5, enFila: 0, corriendo: 0 }, { cupos: "7", enFila: 0, corriendo: 0 }, { cupos: 7, enFila: 0 }, "7", [7, 0, 0]]) {
    assert.equal(reglas.latidoDeEntrada({ cupos: malos }, AHORA).cupos, null, `rechaza ${JSON.stringify(malos)}`);
  }
  assert.deepEqual(reglas.latidoDeEntrada({ cupos: { cupos: 0, enFila: 100, corriendo: 0 } }, AHORA).cupos, { cupos: 0, enFila: 100, corriendo: 0 }, "0 y 100 valen");
});

await prueba("esperas y cupos: un latido viejo sin esos datos sigue siendo válido (tipo, contra y cupos vacíos)", async () => {
  const viejo = { nombre: "aizen1", tareas: [{ tarjetaId: "t1", etapa: "construyendo" }], esperas: [{ tarjetaId: "f4", motivo: "toca la misma zona que otra tarea" }] };
  const latido = reglas.latidoDeEntrada(viejo, AHORA);
  assert.ok(latido);
  assert.equal(latido.tareas.length, 1);
  assert.deepEqual(latido.esperas, [{ tarjetaId: "f4", motivo: "toca la misma zona que otra tarea", tipo: null, contra: null }]);
  assert.equal(latido.cupos, null);
  // Uno guardado antes de este cambio (sin tipo, contra ni cupos) también se lee.
  const guardadoViejo = reglas.latidoGuardado(JSON.stringify({ recibidoEn: AHORA.toISOString(), ...viejo }));
  assert.equal(guardadoViejo.esperas[0].tipo, null);
  assert.equal(guardadoViejo.cupos, null);
  // Y la ruta del latido lo sigue aceptando.
  await servicio.guardarLatido(contexto, viejo, AHORA);
  assert.ok(estado.ajustes.has("trabajador:latido:ws1:k1"));
});

await prueba("pausa por uso: el latido la trae recortada y validada; uno viejo (sin pausaUso) da null", () => {
  const latido = reglas.latidoDeEntrada({ pausaUso: { ...pausaDelLatido(), umbral: 10, sesion: { porcentaje: 250, reinicio: "x".repeat(300) }, semana: "no", reiniciaEn: "no es fecha" } }, AHORA);
  assert.equal(latido.pausaUso.umbral, 80, "un umbral fuera de 50 a 95 cae en 80");
  assert.equal(latido.pausaUso.sesion.porcentaje, 100);
  assert.ok(latido.pausaUso.sesion.reinicio.length <= 80);
  assert.equal(latido.pausaUso.semana, null);
  assert.equal(latido.pausaUso.reiniciaEn, null);
  assert.equal(reglas.latidoDeEntrada({ tareas: [] }, AHORA).pausaUso, null);
});

await prueba("pausa por uso: el umbral va de 50 a 95 y el ajuste dañado vuelve a prendida al 80 %", () => {
  assert.deepEqual([49, 50, 80, 95, 96, "70", "abc", null].map(reglas.umbralDePausaValido), [null, 50, 80, 95, null, 70, null, null]);
  assert.deepEqual(reglas.ajusteDePausaUsoDeValor(undefined), { activa: true, umbral: 80 });
  assert.deepEqual(reglas.ajusteDePausaUsoDeValor("{no es json"), { activa: true, umbral: 80 });
  assert.deepEqual(reglas.ajusteDePausaUsoDeValor(JSON.stringify({ activa: false, umbral: 60 })), { activa: false, umbral: 60 });
  assert.deepEqual(reglas.ajusteDePausaUsoDeValor(JSON.stringify({ umbral: 20 })), { activa: true, umbral: 80 });
});

await prueba("pausa por uso: el texto del panel (normal, pausado, sin poder leer, apagado)", () => {
  const prendida = { activa: true, umbral: 80 };
  assert.deepEqual(reglas.textoDelUsoDeClaude(pausaDelLatido(), prendida), { estado: "normal", texto: "Uso de Claude: sesión 42 % · semana 63 %" });
  const pausado = reglas.textoDelUsoDeClaude(pausaDelLatido({ pausado: true, reiniciaEn: reinicioDePausa, sesion: { porcentaje: 82, reinicio: "x" } }), prendida);
  assert.equal(pausado.estado, "pausado");
  assert.match(pausado.texto, /^Pausado por uso de Claude hasta lun 26 (de )?oct,? 3:20 p\. m\. \(sesión 82 % · semana 63 %\)$/);
  const sinLeer = reglas.textoDelUsoDeClaude(pausaDelLatido({ sinLeerDesde: reinicioDePausa }), prendida);
  assert.equal(sinLeer.estado, "sin_lectura");
  assert.equal(sinLeer.texto, "No pude leer el uso de Claude desde las 3:20 p. m.");
  const apagado = reglas.textoDelUsoDeClaude(pausaDelLatido({ pausado: true }), { activa: false, umbral: 80 });
  assert.equal(apagado.estado, "apagado", "con el interruptor apagado ya no dice pausado");
  assert.match(apagado.texto, /la pausa está apagada/);
  assert.equal(reglas.textoDelUsoDeClaude(null, prendida).estado, "sin_dato");
});

await prueba("pausa por uso: la respuesta del latido devuelve el interruptor; la vista lo muestra y cambiarlo se guarda", async () => {
  estado.ajustes.clear();
  const sinFila = await servicio.guardarLatido(contexto, { pausaUso: pausaDelLatido() }, AHORA);
  assert.deepEqual(sinFila.pausaUso, { activa: true, umbral: 80 }, "sin fila: prendida al 80 %");
  const nuevo = await pausaServicio.guardarPausaPorUso("ws1", { umbral: 60 });
  assert.deepEqual(nuevo, { activa: true, umbral: 60 });
  await assert.rejects(() => pausaServicio.guardarPausaPorUso("ws1", { umbral: 99 }), /entre 50 y 95/);
  await assert.rejects(() => pausaServicio.guardarPausaPorUso("ws1", { umbral: 40 }), /entre 50 y 95/);
  assert.deepEqual(await pausaServicio.guardarPausaPorUso("ws1", { activa: false }), { activa: false, umbral: 60 }, "lo que no se manda queda como estaba");
  assert.deepEqual((await servicio.guardarLatido(contexto, { pausaUso: pausaDelLatido() }, AHORA)).pausaUso, { activa: false, umbral: 60 });
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.usoDeClaude.activa, false);
  assert.equal(vista.usoDeClaude.umbral, 60);
  assert.equal(vista.usoDeClaude.estado, "apagado");
  await pausaServicio.guardarPausaPorUso("ws1", { activa: true, umbral: 80 });
  await servicio.guardarLatido(contexto, { pausaUso: pausaDelLatido({ pausado: true, reiniciaEn: reinicioDePausa }) }, AHORA);
  const pausada = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(pausada.usoDeClaude.estado, "pausado");
  assert.match(pausada.usoDeClaude.texto, /^Pausado por uso de Claude hasta /);
  assert.match(servicio.textoDelCoordinador(pausada), /Pausado por uso de Claude hasta .*\(la pausa se activa al 80 %\)/, "la voz y el MCP también lo dicen");
  estado.ajustes.clear();
});

/* ------------------------------------------------------------------ sesión de Claude vencida (24-nov-2026) */

const vencidaDesde = Date.parse("2026-11-24T05:02:00.000Z"); // 12:02 a. m. en Bogotá; el Coordinador manda milisegundos

await prueba("sesión de Claude: el latido la trae validada (ms o ISO); sin ella o inválida da null y no rompe nada", () => {
  const vencida = reglas.latidoDeEntrada({ sesionClaude: { vencida: true, desde: vencidaDesde, revisadaEn: vencidaDesde + 180_000 } }, AHORA);
  assert.deepEqual(vencida.sesionClaude, { vencida: true, desde: "2026-11-24T05:02:00.000Z", revisadaEn: "2026-11-24T05:05:00.000Z" });
  // Lo guardado (con ISO) se vuelve a leer igual.
  assert.deepEqual(reglas.latidoGuardado(JSON.stringify(vencida)).sesionClaude, vencida.sesionClaude);
  assert.equal(reglas.latidoDeEntrada({ tareas: [] }, AHORA).sesionClaude, null, "un Coordinador viejo no la manda");
  for (const mala of [null, "vencida", 1, [true], true]) assert.equal(reglas.latidoDeEntrada({ sesionClaude: mala }, AHORA).sesionClaude, null);
  assert.deepEqual(reglas.sesionClaudeDeEntrada({ vencida: "true", desde: vencidaDesde }), { vencida: false, desde: null, revisadaEn: null }, "solo vencida === true cuenta");
  assert.deepEqual(reglas.sesionClaudeDeEntrada({ vencida: true, desde: 1e20, revisadaEn: "no es fecha" }), { vencida: true, desde: null, revisadaEn: null }, "fechas raras se descartan sin lanzar");
  assert.equal(reglas.textoDeSesionClaude(null), null);
  assert.equal(reglas.textoDeSesionClaude({ vencida: false, desde: null, revisadaEn: null }), null);
  assert.equal(reglas.textoDeSesionClaude(vencida.sesionClaude), "En pausa: sesión de Claude vencida desde las 12:02 a. m. Para volver: en aizen1, `claude auth login`");
  assert.equal(reglas.textoDeSesionClaude({ vencida: true, desde: null, revisadaEn: null }), "En pausa: sesión de Claude vencida. Para volver: en aizen1, `claude auth login`");
});

await prueba("sesión de Claude vencida: ver_coordinador la dice primero y manda sobre el texto del uso", async () => {
  estado.ajustes.clear();
  await servicio.guardarLatido(
    contexto,
    { pausaUso: pausaDelLatido({ pausado: true, reiniciaEn: reinicioDePausa }), sesionClaude: { vencida: true, desde: vencidaDesde, revisadaEn: vencidaDesde } },
    AHORA,
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.sesionClaude.vencida, true);
  assert.equal(vista.sesionClaude.desde, "2026-11-24T05:02:00.000Z");
  assert.match(vista.sesionClaude.texto, /^En pausa: sesión de Claude vencida desde las 12:02 a\. m\./);
  const texto = servicio.textoDelCoordinador(vista);
  const lineas = texto.split("\n");
  assert.match(lineas[0], /^En pausa: sesión de Claude vencida desde las 12:02 a\. m\. Para volver: en aizen1, `claude auth login`\.$/, "va al principio");
  assert.ok(!texto.includes("Pausado por uso de Claude"), "manda sobre el texto del uso de Claude");

  // Sin sesionClaude (Coordinador viejo) o con un valor inválido: todo sigue como antes.
  for (const cuerpo of [{ pausaUso: pausaDelLatido() }, { pausaUso: pausaDelLatido(), sesionClaude: "vencida" }, { pausaUso: pausaDelLatido(), sesionClaude: { vencida: false, desde: vencidaDesde } }]) {
    await servicio.guardarLatido(contexto, cuerpo, AHORA);
    const normal = await servicio.vistaDelCoordinador("ws1", AHORA);
    assert.deepEqual(normal.sesionClaude, { vencida: false, desde: null, texto: null });
    const textoNormal = servicio.textoDelCoordinador(normal);
    assert.ok(!textoNormal.includes("sesión de Claude vencida"));
    assert.match(textoNormal, /^Coordinador en línea\./);
    assert.match(textoNormal, /Uso de Claude: sesión 42 % · semana 63 % \(la pausa se activa al 80 %\)\./);
  }
  estado.ajustes.clear();
});

await prueba("sesión de Claude vencida (parte 4): cinco latidos vencidos dejan UNA alerta en /cliente/alertas sin WhatsApp; al volver queda Resuelta", async () => {
  const vencidaLatido = { tareas: [], sesionClaude: { vencida: true, desde: vencidaDesde, revisadaEn: vencidaDesde } };
  await servicio.guardarLatido(contexto, { tareas: [], sesionClaude: { vencida: false } }, hace(2));
  assert.equal(estado.alertas.length, 0, "con la sesión bien no hay alerta");
  for (let i = 0; i < 5; i += 1) await servicio.guardarLatido(contexto, vencidaLatido, new Date(AHORA.getTime() + i * 15_000));
  assert.equal(estado.alertas.length, 1, "una sola alerta, no una por latido");
  const [alerta] = estado.alertas;
  assert.equal(alerta.clave, "coordinador:sesion-claude");
  assert.equal(alerta.workspaceId, "ws1");
  assert.equal(alerta.estado, "NUEVA");
  assert.equal(alerta.prioridad, "ALTA");
  assert.equal(alerta.origen, "Coordinador");
  assert.equal(alerta.destinatarioId, null, "es del negocio, sin destinatario");
  assert.equal(alerta.salioPorWhatsApp, false, "nunca sale por WhatsApp");
  assert.equal(alerta.titulo, "La sesión de Claude en aizen1 se venció");
  assert.equal(alerta.detalle, "La sesión de Claude en aizen1 se venció. Abre una terminal en aizen1 y ejecuta: claude auth login");
  assert.equal(alerta.veces, 1, "los latidos siguientes no la tocan");

  const volvio = new Date(AHORA.getTime() + 5 * 60_000);
  await servicio.guardarLatido(contexto, { tareas: [], sesionClaude: { vencida: false } }, volvio);
  assert.equal(estado.alertas.length, 1);
  assert.equal(alerta.estado, "RESUELTA", "al volver la sesión, la alerta se cierra sola");
  assert.equal(alerta.resueltaEn.toISOString(), volvio.toISOString());

  // Se vuelve a vencer: alerta nueva (la anterior ya está resuelta). Un primer latido ya vencido también la crea.
  await servicio.guardarLatido(contexto, vencidaLatido, new Date(volvio.getTime() + 60_000));
  assert.equal(estado.alertas.filter((a) => a.estado === "NUEVA").length, 1);
  estado.ajustes.clear();
  estado.alertas.length = 0;
  await servicio.guardarLatido(contexto, vencidaLatido, AHORA);
  assert.equal(estado.alertas.length, 1, "el primer latido de la clave ya vencido deja la alerta");
  // Con la alerta abierta y otra clave del Coordinador que también la ve vencida: no se crea otra.
  await servicio.guardarLatido({ ...contexto, claveId: "k2" }, vencidaLatido, AHORA);
  assert.equal(estado.alertas.length, 1, "si ya hay una abierta con esa clave, no se crea otra");

  // Si las alertas fallan, el latido sigue.
  const original = prismaFalso.alertaInterna.findFirst;
  prismaFalso.alertaInterna.findFirst = async () => {
    throw new Error("base caída");
  };
  try {
    estado.ajustes.clear();
    const respuesta = await servicio.guardarLatido(contexto, vencidaLatido, AHORA);
    assert.equal(respuesta.recibidoEn, AHORA.toISOString());
  } finally {
    prismaFalso.alertaInterna.findFirst = original;
  }
  estado.ajustes.clear();
});

/* ------------------------------------------------------------------ la ruta */

await prueba("POST /api/trabajador/latido: sin clave o con clave mala, 401; con clave buena guarda; GET no existe", async () => {
  estado.claves.set("aizen_trab_buena", contexto);
  const pedido = (cabeceras, cuerpo) =>
    new Request("https://crm.test/api/trabajador/latido", { method: "POST", headers: { "content-type": "application/json", ...cabeceras }, body: JSON.stringify(cuerpo) });
  const sin = await rutaLatido.POST(pedido({}, { tareas: [] }));
  assert.equal(sin.status, 401);
  const mala = await rutaLatido.POST(pedido({ authorization: "Bearer aizen_trab_mala" }, { tareas: [] }));
  assert.equal(mala.status, 401);
  assert.equal(estado.ajustes.size, 0, "no se guardó nada");
  const buena = await rutaLatido.POST(pedido({ authorization: "Bearer aizen_trab_buena" }, { tareas: [{ tarjetaId: "t1", etapa: "planeando" }] }));
  assert.equal(buena.status, 200);
  assert.equal(estado.ajustes.size, 1);
  const noObjeto = await rutaLatido.POST(pedido({ authorization: "Bearer aizen_trab_buena" }, "hola"));
  assert.equal(noObjeto.status, 400);
  assert.equal(rutaLatido.GET().status, 405);
});

/* ------------------------------------------------------------------ 29-oct-2026: pasos y revisores */

const resumenDePasos = (pasos) => [pasos.actual, pasos.necesitaHumano, pasos.pasos.map((paso) => paso.estado).join(",")];

await prueba("pasos: el mapeo de estados a Plan → Construir → Revisar → Aprobar → Subido, con «Necesita humano» donde se para", () => {
  const p = (estado, extra = {}) => resumenDePasos(reglas.pasosDeLaTarjeta({ estado, ...extra }));
  assert.deepEqual(p("APROBADO"), ["plan", false, "actual,pendiente,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("PLANEANDO"), ["plan", false, "actual,pendiente,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("POR_APROBAR"), ["plan", true, "necesita_humano,pendiente,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("PLAN_LISTO"), ["construir", true, "hecho,necesita_humano,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("PLAN_APROBADO"), ["construir", false, "hecho,actual,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("EN_CURSO", { etapa: "construyendo" }), ["construir", false, "hecho,actual,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("EN_CURSO", { etapa: "probando" }), ["construir", false, "hecho,actual,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("EN_CURSO", { etapa: "revisando" }), ["revisar", false, "hecho,hecho,actual,pendiente,pendiente"]);
  assert.deepEqual(p("POR_REVISAR"), ["aprobar", true, "hecho,hecho,hecho,necesita_humano,pendiente"]);
  assert.deepEqual(p("SUBIENDO", { etapa: "subiendo" }), ["aprobar", false, "hecho,hecho,hecho,actual,pendiente"]);
  assert.deepEqual(p("SUBIENDO", { etapa: "vigilando" }), ["subido", false, "hecho,hecho,hecho,hecho,actual"]);
  assert.deepEqual(p("HECHO"), ["subido", false, "hecho,hecho,hecho,hecho,hecho"]);
  assert.deepEqual(p("ERROR"), ["construir", true, "hecho,necesita_humano,pendiente,pendiente,pendiente"]);
  assert.deepEqual(p("ERROR", { pasoDelError: "revisar" }), ["revisar", true, "hecho,hecho,necesita_humano,pendiente,pendiente"]);
  // Dónde se paró una en ERROR.
  assert.equal(reglas.pasoDelError({ resultado: { error: { categoria: "revision_no_paso" } }, plan: "p" }), "revisar");
  assert.equal(reglas.pasoDelError({ resultado: { paso: true, commit: "abc" }, plan: "p" }), "aprobar");
  assert.equal(reglas.pasoDelError({ resultado: null, plan: "p" }), "construir");
  assert.equal(reglas.pasoDelError({ resultado: null, plan: null }), "plan");
  assert.deepEqual(reglas.pasosDeLaTarjeta({ estado: "EN_CURSO" }).pasos.map((paso) => paso.nombre), ["Plan", "Construir", "Revisar", "Aprobar", "Subido"]);
});

await prueba("revisores: el latido trae la vuelta y el estado de cada uno (validado); solo en la etapa «revisando»; uno viejo no los trae", () => {
  const latido = reglas.latidoDeEntrada(
    {
      tareas: [
        { tarjetaId: "t1", etapa: "revisando", revision: { vuelta: 2, revisores: { seguridad: "aprobado", experiencia: "no_aplica", diseno: "inventado", codigo: "cambios" } } },
        { tarjetaId: "t2", etapa: "construyendo", revision: { vuelta: 1, revisores: {} } },
        { tarjetaId: "t3", etapa: "revisando", revision: "basura" },
        { tarjetaId: "t4", etapa: "vigilando" },
      ],
    },
    AHORA,
  );
  assert.deepEqual(latido.tareas[0].revision, { vuelta: 2, revisores: { seguridad: "aprobado", experiencia: "no_aplica", diseno: "revisando", codigo: "cambios" } });
  assert.equal(latido.tareas[1].revision, null, "fuera de Revisar no hay cuadritos");
  assert.equal(latido.tareas[2].revision, null);
  assert.equal(latido.tareas[3].etapa, "vigilando", "la vigilancia de 30 min ya no se descarta");
  assert.equal(reglas.latidoDeEntrada({ tareas: [{ tarjetaId: "t", etapa: "construyendo" }] }, AHORA).tareas[0].revision, null, "un Coordinador viejo no manda revisión");
});

await prueba("la vista y ver_coordinador: pasos y revisores en «Ahora mismo»; «Necesita humano» en las de error y las que esperan tu sí", async () => {
  estado.tarjetas.push(
    tarjeta({ id: "t1", titulo: "Con revisores", estado: "EN_CURSO" }),
    tarjeta({ id: "t2", titulo: "Construyendo", estado: "EN_CURSO" }),
    tarjeta({
      id: "e1",
      titulo: "No pasó la revisión",
      estado: "ERROR",
      trabajoVenceEn: null,
      plan: "p",
      resultado: { error: { categoria: "revision_no_paso", motivo: "Se paró porque el revisor de seguridad no aprobó: pide validar quién llama.\n¿Lo subo así, lo corrijo con tu indicación o lo cierro?" } },
    }),
    tarjeta({ id: "r1", titulo: "Espera tu sí", estado: "POR_REVISAR", trabajoVenceEn: null }),
  );
  await servicio.guardarLatido(
    contexto,
    {
      tareas: [
        { tarjetaId: "t1", titulo: "Con revisores", etapa: "revisando", lugar: "nube", revision: { vuelta: 1, revisores: { seguridad: "revisando", experiencia: "no_aplica", diseno: "no_aplica", codigo: "cambios" } } },
        { tarjetaId: "t2", titulo: "Construyendo", etapa: "construyendo", lugar: "nube" },
      ],
    },
    hace(0.2),
  );
  const vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  const [revisando, construyendo] = vista.tareas;
  assert.deepEqual(resumenDePasos(revisando.pasos), ["revisar", false, "hecho,hecho,actual,pendiente,pendiente"]);
  assert.equal(revisando.etapaTexto, "Revisando");
  assert.deepEqual(revisando.revision, {
    vuelta: 1,
    revisores: [
      { clave: "seguridad", nombre: "Seguridad", estado: "revisando" },
      { clave: "experiencia", nombre: "Experiencia del usuario", estado: "no_aplica" },
      { clave: "diseno", nombre: "Diseño", estado: "no_aplica" },
      { clave: "codigo", nombre: "Código", estado: "cambios" },
    ],
  });
  assert.equal(construyendo.revision, null);
  assert.equal(construyendo.pasos.actual, "construir");
  assert.deepEqual(resumenDePasos(vista.errores.tarjetas[0].pasos), ["revisar", true, "hecho,hecho,necesita_humano,pendiente,pendiente"]);
  // La línea para el dueño (linea_para_el_dueno de ver_coordinador): las 2 líneas de la revisión que no pasó.
  assert.deepEqual(vista.errores.tarjetas[0].motivo.split("\n"), [
    "Se paró porque el revisor de seguridad no aprobó: pide validar quién llama.",
    "¿Lo subo así, lo corrijo con tu indicación o lo cierro?",
  ]);
  const espera = vista.fila.bloqueadas.find((item) => item.tarjetaId === "r1");
  assert.deepEqual(resumenDePasos(espera.pasos), ["aprobar", true, "hecho,hecho,hecho,necesita_humano,pendiente"]);
  const texto = servicio.textoDelCoordinador(vista);
  assert.match(texto, /«Con revisores»: revisando en Nube de Claude[^\n]*Paso: Revisar\./);
  assert.match(texto, /Revisión R1: Seguridad revisando, Experiencia del usuario no aplica, Diseño no aplica, Código pidió cambios\./);
});

await prueba("render: la línea de pasos resalta el actual, marca los hechos y corta en «Necesita humano»; los 4 cuadritos con R1/R2", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const React = await import("react");
  const componentes = cargar("src/features/tableros-inteligentes/components/PasosDelCoordinador.tsx", mocks);
  const html = (elemento, props) => renderToStaticMarkup(React.createElement(elemento, props));
  const enRevision = html(componentes.LineaDePasos, { pasos: reglas.pasosDeLaTarjeta({ estado: "EN_CURSO", etapa: "revisando" }) });
  assert.equal((enRevision.match(/data-paso="hecho"/g) ?? []).length, 2);
  assert.match(enRevision, /aria-current="step" data-paso="actual">Revisar</);
  assert.equal((enRevision.match(/data-paso="pendiente"/g) ?? []).length, 2, "Aprobar y Subido pendientes");
  assert.ok(!enRevision.includes("Necesita humano"));
  const parada = html(componentes.LineaDePasos, { pasos: reglas.pasosDeLaTarjeta({ estado: "POR_REVISAR" }) });
  assert.match(parada, /Necesita humano/);
  assert.ok(!/>Aprobar<|>Subido</.test(parada), "en lugar del paso siguiente sale «Necesita humano»");
  const revision = {
    vuelta: 2,
    revisores: [
      { clave: "seguridad", nombre: "Seguridad", estado: "aprobado" },
      { clave: "experiencia", nombre: "Experiencia del usuario", estado: "revisando" },
      { clave: "diseno", nombre: "Diseño", estado: "no_aplica" },
      { clave: "codigo", nombre: "Código", estado: "cambios" },
    ],
  };
  const cuadritos = html(componentes.CuadritosDeRevision, { revision });
  assert.match(cuadritos, />R2</);
  assert.match(cuadritos, /data-revisor="seguridad" data-estado="aprobado"[^>]*>.*Seguridad.*aprobó/);
  assert.match(cuadritos, /class="[^"]*bg-muted[^"]*" data-revisor="experiencia"/, "revisando = gris");
  assert.match(cuadritos, /class="[^"]*bg-emerald-500\/15[^"]*" data-revisor="seguridad"/, "aprobó = verde");
  assert.match(cuadritos, /class="[^"]*bg-red-500\/15[^"]*" data-revisor="codigo"/, "pidió cambios = rojo");
  assert.match(cuadritos, /grid-cols-2 gap-1\.5 sm:grid-cols-4/, "2 por fila en el celular");
});

await prueba("meta trabajando (27-nov): la vista cuenta las que trabajan, arma el motivo en vivo y lee el estado sin escribirlo", async () => {
  estado.tarjetas.push(tarjeta({ id: "t1", titulo: "Panel en vivo", estado: "EN_CURSO" }));
  estado.tarjetas.push(tarjeta({ id: "t2", titulo: "Un plan", estado: "PLANEANDO" }));
  estado.tarjetas.push(tarjeta({ id: "f1", titulo: "Arreglar chats", estado: "APROBADO", trabajoVenceEn: null }));
  await servicio.guardarLatido(
    contexto,
    {
      tareas: [
        { tarjetaId: "t1", etapa: "construyendo" },
        { tarjetaId: "t2", etapa: "planeando" },
      ],
      cupos: { cupos: 7, enFila: 1, corriendo: 2 },
      esperas: [{ tarjetaId: "f1", motivo: "tocan el mismo archivo", tipo: "choque", contra: "t1" }],
    },
    hace(0.2),
  );
  estado.ajustes.set("tablero:meta-trabajando:estado:ws1", JSON.stringify({ bajoMetaDesde: hace(20).toISOString(), minutosConMetaHoy: 90, dia: "2026-10-24" }));
  const antes = estado.ajustes.get("tablero:meta-trabajando:estado:ws1");
  let vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.trabajando, 1, "planear no cuenta");
  assert.equal(vista.meta, 10);
  assert.equal(vista.motivoBajoMeta, "los cupos configurados dan 7, la meta es 10 — 1 de 10 trabajando");
  assert.equal(vista.bajoMetaDesde, hace(20).toISOString());
  assert.equal(vista.horasConMetaHoy, 1.5);
  assert.equal(estado.ajustes.get("tablero:meta-trabajando:estado:ws1"), antes, "leer la vista no escribe el estado");
  assert.match(servicio.textoDelCoordinador(vista), /Trabajando 1 de 10 — los cupos configurados dan 7, la meta es 10\. Hoy: 1\.5 h con la meta cumplida\./);
  // Con cupos de sobra, el choque nombra las dos tarjetas por su título.
  await servicio.guardarLatido(
    contexto,
    { tareas: [{ tarjetaId: "t1", etapa: "construyendo" }], cupos: { cupos: 10, enFila: 1, corriendo: 1 }, esperas: [{ tarjetaId: "f1", motivo: "tocan el mismo archivo", tipo: "choque", contra: "t1" }] },
    hace(0.1),
  );
  vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.ok(vista.motivoBajoMeta.startsWith("«Arreglar chats» choca con «Panel en vivo» (tocan el mismo archivo)"), vista.motivoBajoMeta);
  // Con la meta en 1 se cumple: sin motivo ni "desde".
  estado.ajustes.set("tablero:meta-trabajando:ws1", "1");
  vista = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vista.motivoBajoMeta, null);
  assert.equal(vista.bajoMetaDesde, null);
  assert.match(servicio.textoDelCoordinador(vista), /Trabajando 1 de 1 \(meta cumplida\)/);
});

await prueba("nube larga (parte 4): 2 h 01 min sale; 1 h 59 min, con resultado, sin desdeNube o en aizen1 no; latidoDeEntrada valida desdeNube", async () => {
  const tarea = (extra = {}) => ({ tarjetaId: "t1", titulo: "Arreglar chats", etapa: "construyendo", lugar: "nube", desdeNube: hace(121).toISOString(), linkSesion: "https://claude.ai/code/session_abc", ...extra });
  const largas = (extra, ahora = AHORA) => reglas.tareasLargasEnLaNube(reglas.latidoDeEntrada({ tareas: [tarea(extra)] }, ahora), ahora);
  assert.deepEqual(largas({}), [{ tarjetaId: "t1", titulo: "Arreglar chats", minutos: 121, linkSesion: "https://claude.ai/code/session_abc" }], "2 h 01 min sale");
  assert.equal(largas({ desdeNube: hace(119).toISOString() }).length, 0, "1 h 59 min no sale");
  assert.equal(largas({ desdeNube: hace(120).toISOString() }).length, 0, "justo 120 min no sale");
  assert.equal(largas({ etapa: "revisando" }).length, 1, "revisando todavía no tiene resultado");
  assert.equal(largas({ etapa: "probando" }).length, 0, "después del resultado no sale");
  assert.equal(largas({ etapa: "subiendo" }).length, 0);
  assert.equal(largas({ lugar: "aizen1" }).length, 0, "en aizen1 no sale");
  assert.equal(largas({ desdeNube: null }).length, 0, "sin desdeNube no sale");
  assert.equal(reglas.tareasLargasEnLaNube(null, AHORA).length, 0);
  assert.equal(reglas.claveAlertaNubeLarga("t1"), "coordinador:nube-larga:t1");
  const entrada = reglas.latidoDeEntrada({ tareas: [tarea({ tarjetaId: "a" }), tarea({ tarjetaId: "b", desdeNube: "no es fecha" })] }, AHORA);
  assert.equal(entrada.tareas[0].desdeNube, hace(121).toISOString(), "conserva el válido");
  assert.equal(entrada.tareas[1].desdeNube, null, "el inválido queda null");
});

await prueba("nube larga (parte 4): una alerta MEDIA sin WhatsApp por tarjeta, y se resuelve cuando deja la nube o desaparece", async () => {
  const larga = (id, extra = {}) => ({ tarjetaId: id, titulo: `Tarjeta ${id}`, etapa: "construyendo", lugar: "nube", desdeNube: hace(130).toISOString(), linkSesion: "https://claude.ai/code/session_abc", ...extra });
  await servicio.guardarLatido(contexto, { tareas: [larga("t1"), larga("t2"), larga("t3", { desdeNube: hace(60).toISOString() })] }, hace(1));
  for (let i = 0; i < 3; i += 1) await servicio.guardarLatido(contexto, { tareas: [larga("t1"), larga("t2"), larga("t3", { desdeNube: hace(60).toISOString() })] }, AHORA);
  assert.equal(estado.alertas.length, 2, "una por tarjeta larga, sin repetir por latido");
  const alerta = estado.alertas.find((a) => a.clave === "coordinador:nube-larga:t1");
  assert.equal(alerta.prioridad, "MEDIA");
  assert.equal(alerta.salioPorWhatsApp, false);
  assert.match(alerta.titulo, /2 h \d+ min sin resultado: Tarjeta t1/);
  assert.match(alerta.detalle, /session_abc/);
  // t1 sale de la nube (probando) y t2 desaparece del latido: las dos se resuelven.
  await servicio.guardarLatido(contexto, { tareas: [larga("t1", { etapa: "probando" })] }, AHORA);
  assert.equal(estado.alertas.find((a) => a.clave === "coordinador:nube-larga:t1").estado, "RESUELTA");
  assert.equal(estado.alertas.find((a) => a.clave === "coordinador:nube-larga:t2").estado, "RESUELTA");
});

await prueba("decisiones faltantes: una de hace 8 días no cuenta, separa por categoría, máximo 5 líneas y en vacío da 0", async () => {
  const dias = (n) => new Date(AHORA.getTime() - n * 86_400_000);
  const fila = (categoria, creadoEn, id, ws = "ws1", tipo = "decision_faltante") => ({
    workspaceId: ws, tarjetaId: id, accion: "esperar", categoria: tipo, creadoEn, titulo: `Tarjeta ${id}`,
    causa: `Decisión faltante (${categoria}): faltaba el precio ${id}; asumió 50`,
  });
  const vacio = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(vacio.decisionesFaltantes.total, 0, "en vacío da 0");
  assert.deepEqual(vacio.decisionesFaltantes.ultimas, []);
  estado.intentos.push(
    fila("plata", dias(8), "viejo"),
    fila("plata", dias(1), "a"),
    fila("politica", dias(2), "b"),
    fila("caso_raro", dias(3), "c"),
    fila("clienta", dias(4), "d"),
    fila("clienta", dias(5), "e"),
    fila("plata", dias(6), "f"),
    fila("plata", dias(1), "otra", "ws1", "no_compila"),
    fila("plata", dias(1), "ajena", "ws2"),
  );
  const { decisionesFaltantes: d } = await servicio.vistaDelCoordinador("ws1", AHORA);
  assert.equal(d.total, 6, "la de 8 días, otra categoría y otro negocio no cuentan");
  assert.deepEqual(d.porCategoria, { plata: 2, politica: 1, caso_raro: 1, clienta: 2 });
  assert.equal(d.ultimas.length, 5, "máximo 5 líneas");
  assert.equal(d.ultimas[0].tarjetaId, "a", "la más nueva primero");
  assert.equal(d.ultimas[0].titulo, "Tarjeta a");
  assert.equal(d.ultimas[0].linea, "faltaba el precio a; asumió 50");
  assert.equal(d.ultimas[0].cuando, dias(1).toISOString());
  assert.equal(reglas.medicionDeDecisionesFaltantes([], AHORA).total, 0);
  assert.equal(reglas.medicionDeDecisionesFaltantes([{ categoria: "decision_faltante", causa: "x", creadoEn: "basura" }], AHORA).total, 0);
});

console.log(`\n${pruebas} pruebas, todas bien`);
