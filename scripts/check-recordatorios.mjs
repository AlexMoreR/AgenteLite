// Pruebas de los recordatorios internos del equipo (partes 1 a 4): reglas puras (hora de Bogotá, permisos, cuándo toca avisar,
// texto del WhatsApp), el servicio y la vuelta de avisos por WhatsApp, con una base simulada. Sin base ni red.
// Correr: npm run test:recordatorios
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const reglas = cargar("src/features/recordatorios/dominio/reglas.ts");

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

/* ───────────────────────────────────────────────────────── base simulada ── */
const WS = "ws1";
const ALEX = "u-alexander"; // dueño registrado (cuenta ADMIN de la plataforma, rol OWNER en el negocio)
const MARIA = "u-maria"; // María Camila
const INGRID = "u-ingrid";
const SOFIA = "u-sofia"; // administradora de la plataforma que NO es la dueña del negocio
const PEDRO = "u-pedro"; // sin número de avisos
const AFUERA = "u-afuera"; // no es miembro del negocio

const usuarios = {
  [ALEX]: { id: ALEX, name: "Alexander More", email: "alex@magilus.co", role: "ADMIN" },
  [MARIA]: { id: MARIA, name: "María Camila Ríos", email: "maria@magilus.co", role: "CLIENTE" },
  [INGRID]: { id: INGRID, name: "Ingrid Pérez", email: "ingrid@magilus.co", role: "CLIENTE" },
  [SOFIA]: { id: SOFIA, name: "Sofía Admin", email: "sofia@magilus.co", role: "ADMIN" },
  [PEDRO]: { id: PEDRO, name: "Pedro Gómez", email: "pedro@magilus.co", role: "CLIENTE" },
  [AFUERA]: { id: AFUERA, name: "Gente de Afuera", email: "afuera@otro.co", role: "CLIENTE" },
};
const miembros = [
  { userId: ALEX, role: "OWNER" },
  { userId: MARIA, role: "MEMBER" },
  { userId: INGRID, role: "MEMBER" },
  { userId: SOFIA, role: "ADMIN" },
  { userId: PEDRO, role: "MEMBER" },
];
const numerosDeAvisos = { [MARIA]: "573001110000", [INGRID]: "3001112233", [SOFIA]: "573001110001" };

let secuencia = 0;
let filas = [];

/** Un filtro de Prisma mínimo: igualdad, null, { gte, lt } y AND/OR. */
function cumple(fila, where = {}) {
  return Object.entries(where).every(([clave, cond]) => {
    if (clave === "AND") return cond.every((sub) => cumple(fila, sub));
    if (clave === "OR") return cond.some((sub) => cumple(fila, sub));
    const valor = fila[clave];
    if (cond === null) return valor === null || valor === undefined;
    if (cond instanceof Date) return valor instanceof Date && valor.getTime() === cond.getTime();
    if (cond && typeof cond === "object") {
      if ("in" in cond) return cond.in.includes(valor);
      if ("gte" in cond && !(valor >= cond.gte)) return false;
      if ("lte" in cond && !(valor <= cond.lte)) return false;
      if ("lt" in cond && !(valor < cond.lt)) return false;
      return true;
    }
    return valor === cond;
  });
}

// La línea interna, el canal y el envío, que cada prueba de avisos cambia.
let lineaDeAvisos = { canalId: "c-admin", instancia: "admin-1" };
let propositoDelCanal = "TEAM";
let equipoDeAvisos = [];
let envio = async () => ({ ok: true });
let enviados = [];

const prismaFalso = {
  whatsAppChannel: { findFirst: async ({ where }) => (where.id === lineaDeAvisos?.canalId ? { purpose: propositoDelCanal } : null) },
  user: {
    findUnique: async ({ where }) => usuarios[where.id] ?? null,
    findMany: async ({ where }) => where.id.in.map((id) => usuarios[id]).filter(Boolean),
  },
  workspaceMember: { findFirst: async ({ where }) => miembros.find((m) => m.userId === where.userId && where.workspaceId === WS && where.isActive) ?? null },
  workspace: { findUnique: async ({ where }) => (where.id === WS ? { ownerId: ALEX } : null) },
  recordatorio: {
    create: async ({ data }) => {
      const fila = {
        id: `r${(secuencia += 1)}`,
        hechoEn: null,
        hechoPorUserId: null,
        aviso: "PENDIENTE",
        avisoMotivo: null,
        intentos: 0,
        avisadoEn: null,
        borradoEn: null,
        creadoEn: new Date("2026-12-09T12:00:00Z"),
        actualizadoEn: new Date(),
        ...data,
      };
      filas.push(fila);
      return { ...fila };
    },
    findFirst: async ({ where }) => {
      const fila = filas.find((f) => cumple(f, where));
      return fila ? { ...fila } : null;
    },
    findMany: async ({ where }) =>
      filas
        .filter((f) => cumple(f, where))
        .sort((a, b) => a.fechaHora - b.fechaHora)
        .map((f) => ({ ...f })),
    updateMany: async ({ where, data }) => {
      const quedan = filas.filter((f) => cumple(f, where));
      for (const fila of quedan) {
        for (const [clave, valor] of Object.entries(data)) {
          fila[clave] = valor && typeof valor === "object" && "increment" in valor ? fila[clave] + valor.increment : valor;
        }
      }
      return { count: quedan.length };
    },
    update: async ({ where, data }) => {
      const fila = filas.find((f) => f.id === where.id);
      Object.assign(fila, data, { actualizadoEn: new Date() });
      return { ...fila };
    },
  },
};

const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "@/features/avisos-gravedad/servicios/enrutador": {
    numeroDeAvisosDeLaPersona: async (_ws, userId) => numerosDeAvisos[userId] ?? null,
    leerConfigGravedad: async () => ({}),
    lineaInterna: async () => lineaDeAvisos,
  },
  "@/features/agentes-de-area/servicios/config": { leerEquipoDeAvisos: async () => equipoDeAvisos },
  "@/lib/evolution": { sendEvolutionTextMessageWithReconnect: async (pedido) => envio(pedido) },
  "@/features/tableros-inteligentes/services/avisos-al-dueno": {
    normalizarTelefono: (valor) => {
      let d = String(valor ?? "").replace(/\D/g, "");
      if (d.length === 10 && d.startsWith("3")) d = `57${d}`;
      return d.length >= 11 && d.length <= 15 ? d : null;
    },
    telefonoGuardado: async () => "573009998877", // Mi empresa → Claude
  },
  "@/features/tableros-inteligentes/services/tableros": {
    miembrosDelNegocio: async () => miembros.map((m) => ({ userId: m.userId, nombre: usuarios[m.userId].name, email: usuarios[m.userId].email })),
  },
};
const servicio = cargar("src/features/recordatorios/servicios/recordatorios.ts", mocks);
const avisos = cargar("src/features/recordatorios/servicios/avisos.ts", mocks);

const AHORA = new Date("2026-12-09T15:00:00Z"); // 10:00 en Bogotá
const ctx = (actorUserId) => ({ workspaceId: WS, actorUserId });
const falla = (promesa, texto) => assert.rejects(promesa, (e) => (texto instanceof RegExp ? texto.test(e.message) : e.message.includes(texto)));

/* ───────────────────────────────────────────────────────────── reglas puras ── */
await prueba("la hora se lee en Bogotá (UTC-5): 15:30 de allá son las 20:30 UTC", () => {
  assert.equal(reglas.fechaHoraDeBogota("2026-12-10 15:30").toISOString(), "2026-12-10T20:30:00.000Z");
  assert.equal(reglas.fechaHoraDeBogota("2026-12-10T08:05").toISOString(), "2026-12-10T13:05:00.000Z");
  assert.equal(reglas.fechaHoraDeBogota("2026-12-10 22:00").toISOString(), "2026-12-11T03:00:00.000Z");
  assert.equal(reglas.fechaHoraDeBogota("2026-12-10T15:30:00-05:00").toISOString(), "2026-12-10T20:30:00.000Z");
  assert.equal(reglas.fechaHoraDeBogota("2026-12-10T15:30:00Z").toISOString(), "2026-12-10T15:30:00.000Z");
  assert.equal(reglas.textoDeHoraDeBogota(new Date("2026-12-10T20:30:00Z")), "2026-12-10 15:30");
  assert.equal(reglas.inicioDelDiaDeBogota("2026-12-10").toISOString(), "2026-12-10T05:00:00.000Z");
});

await prueba("fechas que no se entienden o no existen dan null", () => {
  for (const malo of ["", "mañana", "2026-12-10", "2026-02-31 10:00", "2026-12-10 25:00", "2026-12-10 10:75", null, undefined, 5]) {
    assert.equal(reglas.fechaHoraDeBogota(malo), null, String(malo));
  }
});

await prueba("esHoraFutura: pasada y la hora exacta no valen; futura sí. El error es el pedido", () => {
  const ahora = new Date("2026-12-09T15:00:00Z");
  assert.equal(reglas.esHoraFutura(new Date("2026-12-09T14:59:00Z"), ahora), false);
  assert.equal(reglas.esHoraFutura(new Date("2026-12-09T15:00:00Z"), ahora), false);
  assert.equal(reglas.esHoraFutura(new Date("2026-12-09T15:01:00Z"), ahora), true);
  assert.equal(reglas.ERROR_HORA_PASADA, "esa hora ya pasó, dime una hora futura");
  assert.deepEqual(reglas.horaFuturaPedida("2026-12-09 09:00", ahora), { error: "esa hora ya pasó, dime una hora futura" });
  assert.ok("fechaHora" in reglas.horaFuturaPedida("2026-12-09 11:00", ahora));
  assert.ok("error" in reglas.horaFuturaPedida("cuando puedas", ahora));
});

const dueno = { userId: ALEX, miembroActivo: true, esDueno: true };
const quienCreo = { userId: MARIA, miembroActivo: true, esDueno: false };
const quienRecibe = { userId: INGRID, miembroActivo: true, esDueno: false };
const adminNoDueno = { userId: SOFIA, miembroActivo: true, esDueno: false };
const desconocido = { userId: AFUERA, miembroActivo: false, esDueno: false };
const rec = { paraUserId: INGRID, creadoPorUserId: MARIA };

await prueba("permisos: crear cualquier miembro activo; cambiar/borrar quien lo creó o el dueño; hecho también quien lo recibe", () => {
  assert.equal(reglas.motivoNoPuedeCrear(quienRecibe), null);
  assert.ok(reglas.motivoNoPuedeCrear(desconocido));
  assert.equal(reglas.motivoNoPuedeCambiarOBorrar(quienCreo, rec), null);
  assert.equal(reglas.motivoNoPuedeCambiarOBorrar(dueno, rec), null);
  assert.ok(reglas.motivoNoPuedeCambiarOBorrar(quienRecibe, rec));
  assert.ok(reglas.motivoNoPuedeCambiarOBorrar(adminNoDueno, rec), "un administrador que no es el dueño no tiene permisos de dueño");
  assert.ok(reglas.motivoNoPuedeCambiarOBorrar(desconocido, rec));
  for (const quien of [quienRecibe, quienCreo, dueno]) assert.equal(reglas.motivoNoPuedeMarcarHecho(quien, rec), null);
  assert.ok(reglas.motivoNoPuedeMarcarHecho(adminNoDueno, rec));
  assert.ok(reglas.motivoNoPuedeMarcarHecho(desconocido, rec));
  assert.ok(reglas.motivoNoPuedeMarcarHecho({ ...dueno, miembroActivo: false }, rec), "un dueño que ya no es miembro activo tampoco");
});

await prueba("tocaAvisar: pendiente, sin borrar, sin hecho, hora llegada y de hace 12 horas o menos", () => {
  const ahora = new Date("2026-12-09T15:00:00Z");
  const base = { aviso: "PENDIENTE", borradoEn: null, hechoEn: null, fechaHora: new Date("2026-12-09T14:00:00Z") };
  assert.equal(reglas.tocaAvisar(base, ahora), true);
  assert.equal(reglas.tocaAvisar({ ...base, fechaHora: ahora }, ahora), true, "justo a la hora");
  assert.equal(reglas.tocaAvisar({ ...base, fechaHora: new Date("2026-12-09T15:00:01Z") }, ahora), false, "todavía no llega");
  assert.equal(reglas.tocaAvisar({ ...base, fechaHora: new Date("2026-12-09T03:00:00Z") }, ahora), true, "justo 12 h");
  assert.equal(reglas.tocaAvisar({ ...base, fechaHora: new Date("2026-12-09T02:59:59Z") }, ahora), false, "pasó de 12 h");
  assert.equal(reglas.yaNoSeAvisa({ ...base, fechaHora: new Date("2026-12-09T02:59:59Z") }, ahora), true);
  assert.equal(reglas.yaNoSeAvisa(base, ahora), false);
  for (const cambio of [{ aviso: "ENVIADO" }, { aviso: "ENVIANDO" }, { aviso: "FALLO" }, { borradoEn: ahora }, { hechoEn: ahora }]) {
    assert.equal(reglas.tocaAvisar({ ...base, ...cambio }, ahora), false, JSON.stringify(cambio));
  }
});

await prueba("texto del WhatsApp, estados y máximo de intentos", () => {
  assert.equal(reglas.textoDelAviso("llamar al cliente de Cali", "María Camila"), "⏰ Recordatorio: llamar al cliente de Cali. Te lo dejó: María Camila.");
  assert.deepEqual([...reglas.ESTADOS_AVISO], ["PENDIENTE", "ENVIANDO", "ENVIADO", "FALLO", "SIN_NUMERO", "NO_SE_AVISO"]);
  assert.equal(reglas.MAX_INTENTOS, 3);
  assert.equal(reglas.quedanIntentos(2), true);
  assert.equal(reglas.quedanIntentos(3), false);
});

/* ─────────────────────────────────────────────────────────────── el servicio ── */
let idDeIngrid;
await prueba("María Camila crea un recordatorio para Ingrid (por nombre); queda PENDIENTE, en UTC y con quién lo puso", async () => {
  const { recordatorio, advertencia } = await servicio.crearRecordatorio(
    ctx(MARIA),
    { para: "Ingrid", texto: "  llamar   al cliente de Cali ", fechaHora: "2026-12-09 14:00" },
    AHORA,
  );
  idDeIngrid = recordatorio.id;
  assert.equal(advertencia, null, "Ingrid tiene número");
  assert.equal(recordatorio.paraUserId, INGRID);
  assert.equal(recordatorio.creadoPorUserId, MARIA);
  assert.equal(recordatorio.creadoPorNombre, "María Camila Ríos");
  assert.equal(recordatorio.paraNombre, "Ingrid Pérez");
  assert.equal(recordatorio.texto, "llamar al cliente de Cali");
  assert.equal(recordatorio.fechaHora.toISOString(), "2026-12-09T19:00:00.000Z");
  assert.equal(recordatorio.aviso, "PENDIENTE");
  assert.equal(recordatorio.intentos, 0);
});

await prueba("crear: hora pasada, texto vacío, persona que no existe, y quien no es miembro, fallan sin guardar nada", async () => {
  const antes = filas.length;
  await falla(servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "x", fechaHora: "2026-12-09 09:00" }, AHORA), "esa hora ya pasó, dime una hora futura");
  await falla(servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "  ", fechaHora: "2026-12-09 14:00" }, AHORA), /texto/i);
  await falla(servicio.crearRecordatorio(ctx(MARIA), { para: "Nadie Existe", texto: "x", fechaHora: "2026-12-09 14:00" }, AHORA), /no es una persona activa/);
  await falla(servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "x", fechaHora: "pronto" }, AHORA), /no entendí/);
  await falla(servicio.crearRecordatorio(ctx(AFUERA), { para: "Ingrid", texto: "x", fechaHora: "2026-12-09 14:00" }, AHORA), /activas del negocio/);
  assert.equal(filas.length, antes);
});

await prueba("Ingrid no puede borrar ni cambiar la hora de lo que le dejó María Camila, y no se toca la fila", async () => {
  await falla(servicio.borrarRecordatorio(ctx(INGRID), idDeIngrid, AHORA), /quien puso el recordatorio o el dueño/);
  await falla(servicio.cambiarHoraRecordatorio(ctx(INGRID), idDeIngrid, "2026-12-09 16:00", AHORA), /quien puso el recordatorio o el dueño/);
  await falla(servicio.borrarRecordatorio(ctx(SOFIA), idDeIngrid, AHORA), /quien puso/);
  await falla(servicio.cambiarHoraRecordatorio(ctx(SOFIA), idDeIngrid, "2026-12-09 16:00", AHORA), /quien puso/);
  await falla(servicio.borrarRecordatorio(ctx(AFUERA), idDeIngrid, AHORA), /activas del negocio/);
  const fila = filas.find((f) => f.id === idDeIngrid);
  assert.equal(fila.borradoEn, null);
  assert.equal(fila.fechaHora.toISOString(), "2026-12-09T19:00:00.000Z");
});

await prueba("cambiar la hora: María Camila y el dueño sí; vuelve a PENDIENTE con intentos en 0; no acepta hora pasada", async () => {
  Object.assign(filas.find((f) => f.id === idDeIngrid), { aviso: "FALLO", avisoMotivo: "sin red", intentos: 3, avisadoEn: AHORA });
  await falla(servicio.cambiarHoraRecordatorio(ctx(MARIA), idDeIngrid, "2026-12-09 09:00", AHORA), "esa hora ya pasó, dime una hora futura");
  const cambiado = await servicio.cambiarHoraRecordatorio(ctx(MARIA), idDeIngrid, "2026-12-09 16:30", AHORA);
  assert.equal(cambiado.fechaHora.toISOString(), "2026-12-09T21:30:00.000Z");
  assert.equal(cambiado.aviso, "PENDIENTE");
  assert.equal(cambiado.intentos, 0);
  assert.equal(cambiado.avisoMotivo, null);
  assert.equal(cambiado.avisadoEn, null);
  const delDueno = await servicio.cambiarHoraRecordatorio(ctx(ALEX), idDeIngrid, "2026-12-09 17:00", AHORA);
  assert.equal(delDueno.fechaHora.toISOString(), "2026-12-09T22:00:00.000Z");
});

await prueba("marcar hecho: Ingrid (quien lo recibe), María Camila y el dueño sí; la administradora que no es dueña y los de afuera no", async () => {
  await falla(servicio.marcarRecordatorioHecho(ctx(SOFIA), idDeIngrid, AHORA), /marcarlo como hecho/);
  await falla(servicio.marcarRecordatorioHecho(ctx(AFUERA), idDeIngrid, AHORA), /activas del negocio/);
  await falla(servicio.marcarRecordatorioHecho(ctx(PEDRO), idDeIngrid, AHORA), /marcarlo como hecho/);
  const hecho = await servicio.marcarRecordatorioHecho(ctx(INGRID), idDeIngrid, AHORA);
  assert.equal(hecho.hechoEn.toISOString(), AHORA.toISOString());
  assert.equal(hecho.hechoPorUserId, INGRID);
  // Otra vez (María Camila): no pisa quién lo marcó.
  const otra = await servicio.marcarRecordatorioHecho(ctx(MARIA), idDeIngrid, new Date("2026-12-09T16:00:00Z"));
  assert.equal(otra.hechoPorUserId, INGRID);
  const nuevo = (await servicio.crearRecordatorio(ctx(MARIA), { para: "ingrid@magilus.co", texto: "otro", fechaHora: "2026-12-09 18:00" }, AHORA)).recordatorio;
  assert.equal((await servicio.marcarRecordatorioHecho(ctx(MARIA), nuevo.id, AHORA)).hechoPorUserId, MARIA);
  assert.equal((await servicio.marcarRecordatorioHecho(ctx(ALEX), (await servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "tercero", fechaHora: "2026-12-09 18:30" }, AHORA)).recordatorio.id, AHORA)).hechoPorUserId, ALEX);
});

await prueba("borrar: María Camila lo borra y la fila sigue, con borradoEn; ya no sale ni se puede tocar", async () => {
  const borrable = (await servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "para borrar", fechaHora: "2026-12-09 19:00" }, AHORA)).recordatorio;
  const total = filas.length;
  await servicio.borrarRecordatorio(ctx(MARIA), borrable.id, AHORA);
  assert.equal(filas.length, total, "la fila no se saca");
  assert.equal(filas.find((f) => f.id === borrable.id).borradoEn.toISOString(), AHORA.toISOString());
  assert.ok(!(await servicio.listarRecordatorios(ctx(ALEX))).some((r) => r.id === borrable.id));
  await falla(servicio.borrarRecordatorio(ctx(MARIA), borrable.id, AHORA), /No encuentro/);
  await falla(servicio.marcarRecordatorioHecho(ctx(ALEX), borrable.id, AHORA), /No encuentro/);
  // El dueño también puede borrar lo que puso otra persona.
  const otro = (await servicio.crearRecordatorio(ctx(MARIA), { para: "Pedro", texto: "del dueño", fechaHora: "2026-12-09 19:00" }, AHORA)).recordatorio;
  await servicio.borrarRecordatorio(ctx(ALEX), otro.id, AHORA);
  assert.ok(filas.find((f) => f.id === otro.id).borradoEn);
});

await prueba("un recordatorio de otro negocio no se encuentra", async () => {
  filas.push({ ...filas[0], id: "ajeno", workspaceId: "otro-ws", borradoEn: null });
  await falla(servicio.borrarRecordatorio(ctx(ALEX), "ajeno", AHORA), /No encuentro/);
  filas = filas.filter((f) => f.id !== "ajeno");
});

await prueba("sin número: se crea igual y avisa; con número de avisos o el teléfono del dueño, sin aviso", async () => {
  const sinNumero = await servicio.crearRecordatorio(ctx(MARIA), { para: "Pedro", texto: "revisar el stock", fechaHora: "2026-12-09 17:00" }, AHORA);
  assert.ok(sinNumero.recordatorio.id);
  assert.match(sinNumero.advertencia, /no tiene número guardado: no le llegará WhatsApp/);
  assert.ok(filas.some((f) => f.id === sinNumero.recordatorio.id), "quedó guardado");
  assert.equal(await servicio.numeroParaAvisar(WS, INGRID), "573001112233");
  assert.equal(await servicio.numeroParaAvisar(WS, PEDRO), null);
  assert.equal(await servicio.numeroParaAvisar(WS, ALEX), "573009998877", "el dueño usa el teléfono de Mi empresa → Claude");
  assert.equal(await servicio.numeroParaAvisar(WS, SOFIA), "573001110001", "una administradora con número de avisos usa ese");
  const alDueno = await servicio.crearRecordatorio(ctx(MARIA), { para: "Alexander", texto: "firmar", fechaHora: "2026-12-09 17:00" }, AHORA);
  assert.equal(alDueno.advertencia, null);
});

await prueba("lista: cada persona ve lo suyo y lo que puso; el dueño ve todo y filtra por persona", async () => {
  filas = [];
  const nuevo = (para, quien, texto, hora) => servicio.crearRecordatorio(ctx(quien), { para, texto, fechaHora: hora }, AHORA);
  await nuevo("Ingrid", MARIA, "a Ingrid de María", "2026-12-10 09:00");
  await nuevo("María", INGRID, "a María de Ingrid", "2026-12-10 10:00");
  await nuevo("Pedro", SOFIA, "a Pedro de Sofía", "2026-12-11 09:00");
  await nuevo("Ingrid", INGRID, "propio de Ingrid", "2026-12-12 09:00");
  const textos = async (quien, filtro) => (await servicio.listarRecordatorios(ctx(quien), filtro)).map((r) => r.texto);
  assert.deepEqual(await textos(INGRID), ["a Ingrid de María", "a María de Ingrid", "propio de Ingrid"]);
  assert.deepEqual(await textos(MARIA), ["a Ingrid de María", "a María de Ingrid"]);
  assert.deepEqual(await textos(PEDRO), ["a Pedro de Sofía"]);
  assert.deepEqual(await textos(SOFIA), ["a Pedro de Sofía"], "una administradora que no es dueña no ve todo");
  assert.equal((await textos(ALEX)).length, 4);
  assert.deepEqual(await textos(ALEX, { persona: "Ingrid" }), ["a Ingrid de María", "propio de Ingrid"]);
  assert.deepEqual(await textos(MARIA, { persona: "Ingrid" }), ["a Ingrid de María"], "quien no es dueña filtra solo entre lo que ve");
  await falla(servicio.listarRecordatorios(ctx(AFUERA)), /activas del negocio/);
  const fila = (await servicio.listarRecordatorios(ctx(ALEX)))[0];
  assert.equal(fila.creadoPorNombre, "María Camila Ríos");
  assert.equal(fila.paraNombre, "Ingrid Pérez");
});

await prueba("lista por rango de fechas en hora de Bogotá (los dos días incluidos)", async () => {
  const textos = async (filtro) => (await servicio.listarRecordatorios(ctx(ALEX), filtro)).map((r) => r.texto);
  assert.deepEqual(await textos({ desde: "2026-12-11" }), ["a Pedro de Sofía", "propio de Ingrid"]);
  assert.deepEqual(await textos({ desde: "2026-12-10", hasta: "2026-12-10" }), ["a Ingrid de María", "a María de Ingrid"]);
  assert.deepEqual(await textos({ hasta: "2026-12-10" }), ["a Ingrid de María", "a María de Ingrid"]);
  await falla(servicio.listarRecordatorios(ctx(ALEX), { desde: "ayer" }), /AAAA-MM-DD/);
  // 23:30 en Bogotá del día 10 son las 04:30 UTC del 11: sigue siendo del día 10.
  await servicio.crearRecordatorio(ctx(ALEX), { para: "Ingrid", texto: "tarde en la noche", fechaHora: "2026-12-10 23:30" }, AHORA);
  assert.ok((await textos({ desde: "2026-12-10", hasta: "2026-12-10" })).includes("tarde en la noche"));
  assert.ok(!(await textos({ desde: "2026-12-11", hasta: "2026-12-11" })).includes("tarde en la noche"));
});

/* ────────────────────────────────────────────────────── parte 2: aviso por WhatsApp ── */
const T0 = new Date("2026-12-10T15:00:00Z"); // 10:00 en Bogotá del 10 de diciembre
const minutos = (n) => new Date(T0.getTime() + n * 60 * 1000);
const horas = (n) => minutos(n * 60);

/** Deja la base sin recordatorios y el envío funcionando: cada prueba arma lo suyo. */
function reiniciar() {
  filas = [];
  lineaDeAvisos = { canalId: "c-admin", instancia: "admin-1" };
  propositoDelCanal = "TEAM";
  equipoDeAvisos = [
    { numero: "573001110000", userId: MARIA, soloDe: null },
    { numero: "573001112233", userId: INGRID, soloDe: null },
    { numero: "573001110001", userId: SOFIA, soloDe: null },
  ];
  enviados = [];
  envio = async (pedido) => {
    enviados.push(pedido);
    return { ok: true };
  };
}
const sembrar = (datos) =>
  prismaFalso.recordatorio.create({ data: { workspaceId: WS, paraUserId: INGRID, creadoPorUserId: MARIA, texto: "llamar al proveedor", fechaHora: minutos(-1), ...datos } });
const vuelta = (cuando = T0) => avisos.procesarAvisosVencidos(dependencias(), cuando);
const dependencias = () => ({
  prisma: prismaFalso,
  numeroPara: servicioNumero,
  numerosPermitidos: async () => [...equipoDeAvisos.map((p) => p.numero), "573009998877"],
  lineaDeAvisos: async () => {
    if (!lineaDeAvisos) return null;
    const canal = await prismaFalso.whatsAppChannel.findFirst({ where: { id: lineaDeAvisos.canalId } });
    return { instancia: lineaDeAvisos.instancia, esDeVentas: !canal || canal.purpose === "SALES" };
  },
  nombreDe: async (_ws, userId) => usuarios[userId]?.name ?? null,
  enviar: ({ instancia, numero, texto }) => envio({ instancia, numero, texto }),
});
const servicioNumero = servicio.numeroParaAvisar;
const estadoDe = (id) => filas.find((f) => f.id === id);

await prueba("sale un WhatsApp por la línea interna con el texto del aviso y queda ENVIADO", async () => {
  reiniciar();
  const r = await sembrar({});
  const res = await vuelta();
  assert.equal(res.enviados, 1);
  assert.deepEqual(enviados, [
    { instancia: "admin-1", numero: "573001112233", texto: "⏰ Recordatorio: llamar al proveedor. Te lo dejó: María Camila Ríos." },
  ]);
  const fila = estadoDe(r.id);
  assert.equal(fila.aviso, "ENVIADO");
  assert.equal(fila.intentos, 1);
  assert.equal(fila.avisadoEn.getTime(), T0.getTime());
});

await prueba("dos vueltas seguidas del cron mandan un solo WhatsApp", async () => {
  reiniciar();
  await sembrar({});
  await vuelta();
  await vuelta(minutos(1));
  assert.equal(enviados.length, 1);
  // Dos vueltas al mismo tiempo: la que llega segunda no encuentra el aviso PENDIENTE y se salta.
  reiniciar();
  await sembrar({});
  await Promise.all([vuelta(), vuelta()]);
  assert.equal(enviados.length, 1);
});

await prueba("el aviso sale a la hora exacta aunque sea de noche (sin horario de silencio)", async () => {
  reiniciar();
  const r = await sembrar({ fechaHora: new Date("2026-12-11T07:30:00Z") }); // 02:30 de la madrugada en Bogotá
  await vuelta(new Date("2026-12-11T07:29:00Z"));
  assert.equal(enviados.length, 0, "antes de la hora no sale");
  await vuelta(new Date("2026-12-11T07:30:00Z"));
  assert.equal(enviados.length, 1);
  assert.equal(estadoDe(r.id).aviso, "ENVIADO");
});

await prueba("una línea de ventas no se usa nunca", async () => {
  reiniciar();
  propositoDelCanal = "SALES";
  const r = await sembrar({});
  await vuelta();
  assert.equal(enviados.length, 0);
  assert.equal(estadoDe(r.id).aviso, "FALLO");
  assert.match(estadoDe(r.id).avisoMotivo, /ventas/);
  // Sin línea interna tampoco se manda.
  reiniciar();
  lineaDeAvisos = null;
  const s = await sembrar({});
  await vuelta();
  assert.equal(enviados.length, 0);
  assert.equal(estadoDe(s.id).aviso, "FALLO");
});

await prueba("un número que no es del equipo se bloquea", async () => {
  reiniciar();
  equipoDeAvisos = [{ numero: "573001110000", userId: MARIA, soloDe: null }]; // Ingrid ya no está en la lista
  const r = await sembrar({});
  await vuelta();
  assert.equal(enviados.length, 0);
  assert.equal(estadoDe(r.id).aviso, "FALLO");
  assert.equal(estadoDe(r.id).avisoMotivo, "no es del equipo");
});

await prueba("el teléfono del dueño (Mi empresa → Claude) sí recibe", async () => {
  reiniciar();
  const r = await sembrar({ paraUserId: ALEX });
  await vuelta();
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].numero, "573009998877");
  assert.equal(estadoDe(r.id).aviso, "ENVIADO");
});

await prueba("después de 3 intentos fallidos queda FALLO (antes vuelve a PENDIENTE)", async () => {
  reiniciar();
  envio = async () => {
    throw new Error("Evolution caída");
  };
  const r = await sembrar({});
  await vuelta();
  assert.equal(estadoDe(r.id).aviso, "PENDIENTE");
  assert.equal(estadoDe(r.id).intentos, 1);
  await vuelta(minutos(1));
  assert.equal(estadoDe(r.id).aviso, "PENDIENTE");
  assert.equal(estadoDe(r.id).intentos, 2);
  await vuelta(minutos(2));
  assert.equal(estadoDe(r.id).aviso, "FALLO");
  assert.equal(estadoDe(r.id).intentos, 3);
  assert.match(estadoDe(r.id).avisoMotivo, /Evolution caída/);
  await vuelta(minutos(3));
  assert.equal(estadoDe(r.id).intentos, 3, "un FALLO no se vuelve a intentar");
});

await prueba("un fallo y luego éxito deja ENVIADO", async () => {
  reiniciar();
  let llamadas = 0;
  envio = async (pedido) => {
    llamadas += 1;
    if (llamadas === 1) throw new Error("se cayó un momento");
    enviados.push(pedido);
  };
  const r = await sembrar({});
  await vuelta();
  await vuelta(minutos(1));
  assert.equal(estadoDe(r.id).aviso, "ENVIADO");
  assert.equal(estadoDe(r.id).avisoMotivo, null);
  assert.equal(enviados.length, 1);
});

await prueba("una persona sin número queda SIN_NUMERO y sale si se guarda su número antes de las 12 h", async () => {
  reiniciar();
  const r = await sembrar({ paraUserId: PEDRO });
  await vuelta();
  assert.equal(estadoDe(r.id).aviso, "SIN_NUMERO");
  assert.equal(estadoDe(r.id).intentos, 0, "sin número no gasta intentos");
  await vuelta(horas(5)); // sigue sin número: lo vuelve a probar sin mandar nada
  assert.equal(estadoDe(r.id).aviso, "SIN_NUMERO");
  assert.equal(enviados.length, 0);
  // Guardan su número de avisos (Mi empresa → Equipo) y entra a la lista del equipo.
  numerosDeAvisos[PEDRO] = "573001115555";
  equipoDeAvisos.push({ numero: "573001115555", userId: PEDRO, soloDe: null });
  await vuelta(horas(6));
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].numero, "573001115555");
  assert.equal(estadoDe(r.id).aviso, "ENVIADO");
  delete numerosDeAvisos[PEDRO];
});

await prueba("los borrados y los hechos no se avisan", async () => {
  reiniciar();
  const borrado = await sembrar({ borradoEn: minutos(-5) });
  const hecho = await sembrar({ hechoEn: minutos(-5), hechoPorUserId: INGRID });
  await vuelta();
  assert.equal(enviados.length, 0);
  assert.equal(estadoDe(borrado.id).aviso, "PENDIENTE");
  assert.equal(estadoDe(hecho.id).aviso, "PENDIENTE");
});

await prueba("los de más de 12 h quedan NO_SE_AVISO y los que aún no llegan a su hora esperan", async () => {
  reiniciar();
  const viejo = await sembrar({ fechaHora: horas(-13) });
  const sinNumeroViejo = await sembrar({ paraUserId: PEDRO, fechaHora: horas(-13), aviso: "SIN_NUMERO" });
  const justo = await sembrar({ fechaHora: horas(-11) });
  const futuro = await sembrar({ fechaHora: minutos(10) });
  const res = await vuelta();
  assert.equal(res.noSeAvisaron, 2);
  assert.equal(estadoDe(viejo.id).aviso, "NO_SE_AVISO");
  assert.equal(estadoDe(sinNumeroViejo.id).aviso, "NO_SE_AVISO");
  assert.equal(estadoDe(justo.id).aviso, "ENVIADO");
  assert.equal(estadoDe(futuro.id).aviso, "PENDIENTE");
  assert.equal(enviados.length, 1);
});

await prueba("si falla algo después de apartarlo y antes de mandar, no queda en ENVIANDO: pasa a FALLO", async () => {
  reiniciar();
  const r = await sembrar({});
  const dep = { ...dependencias(), numerosPermitidos: async () => { throw new Error("la base se cayó"); } };
  const silencio = console.error;
  console.error = () => {};
  try {
    await avisos.procesarAvisosVencidos(dep, T0);
  } finally {
    console.error = silencio;
  }
  assert.equal(enviados.length, 0);
  assert.equal(estadoDe(r.id).aviso, "FALLO");
});

await prueba("un recordatorio con error no frena a los demás y la vuelta respeta el límite", async () => {
  reiniciar();
  const primero = await sembrar({ texto: "uno", fechaHora: minutos(-3) });
  await sembrar({ texto: "dos", fechaHora: minutos(-2) });
  const original = prismaFalso.recordatorio.updateMany;
  let primeraVez = true;
  prismaFalso.recordatorio.updateMany = async (args) => {
    if (primeraVez && args.where.id === primero.id) {
      primeraVez = false;
      throw new Error("la base se cayó un momento");
    }
    return original(args);
  };
  const silencio = console.error;
  console.error = () => {};
  try {
    await vuelta();
  } finally {
    console.error = silencio;
    prismaFalso.recordatorio.updateMany = original;
  }
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].texto, /dos/);
  assert.equal(avisos.LIMITE_POR_VUELTA, 50);
});

/* ─────────────────────────────────────────────────── herramientas del MCP (parte 3) ── */
const mcp = cargar("src/lib/mcp/recordatorios.ts", {
  "@/features/recordatorios/servicios/recordatorios": servicio,
});
const llamar = (nombre, args, userId) => mcp.ejecutarHerramientaMcpRecordatorios(nombre, args, { workspaceId: WS, userId }, AHORA);

await prueba("el MCP tiene exactamente las 5 herramientas y herramientas.ts las incluye", async () => {
  assert.deepEqual(
    mcp.HERRAMIENTAS_MCP_RECORDATORIOS.map((h) => h.name),
    ["crear_recordatorio", "listar_recordatorios", "marcar_recordatorio_hecho", "cambiar_hora_recordatorio", "borrar_recordatorio"],
  );
  const { readFileSync } = await import("node:fs");
  const lista = readFileSync("src/lib/mcp/herramientas.ts", "utf8");
  assert.ok(lista.includes("...HERRAMIENTAS_MCP_RECORDATORIOS"));
  assert.ok(lista.includes("esHerramientaDeRecordatorios(nombre)"));
  for (const h of mcp.HERRAMIENTAS_MCP_RECORDATORIOS) {
    assert.match(h.description, /nunca se manda a clientes/i, h.name);
    assert.ok(mcp.esHerramientaDeRecordatorios(h.name));
  }
  assert.match(mcp.HERRAMIENTAS_MCP_RECORDATORIOS[0].description, /para quien habla/);
});

await prueba("MCP: crear con hora pasada da error y no crea nada", async () => {
  reiniciar();
  await falla(llamar("crear_recordatorio", { persona: "María", texto: "llamar", fecha_hora: "2026-12-09 09:00" }, ALEX), "esa hora ya pasó, dime una hora futura");
  assert.equal(filas.length, 0);
});

await prueba("MCP: crear usa la hora de Colombia y devuelve quién lo puso y el estado del aviso", async () => {
  reiniciar();
  const res = await llamar("crear_recordatorio", { persona: "maria@magilus.co", texto: "probar recordatorios", fecha_hora: "2026-12-09 10:03" }, ALEX);
  assert.equal(filas.length, 1);
  assert.equal(res.advertencia, undefined);
  assert.equal(res.recordatorio.para, "María Camila Ríos");
  assert.equal(res.recordatorio.puesto_por, "Alexander More");
  assert.equal(res.recordatorio.fecha_hora, "2026-12-09 10:03");
  assert.equal(res.recordatorio.estado_del_aviso, "PENDIENTE");
  assert.equal(filas[0].fechaHora.toISOString(), "2026-12-09T15:03:00.000Z");
});

await prueba("MCP: crear para una persona sin número trae la advertencia", async () => {
  reiniciar();
  const res = await llamar("crear_recordatorio", { persona: "Pedro", texto: "revisar", fecha_hora: "2026-12-09 11:00" }, ALEX);
  assert.equal(filas.length, 1);
  assert.match(res.advertencia, /no le llegará WhatsApp/);
  assert.match(res.advertencia, /Pedro/);
});

await prueba("MCP: borrar y cambiar la hora por un tercero dan error de permiso; no cambia nada", async () => {
  reiniciar();
  const { recordatorio } = await llamar("crear_recordatorio", { persona: "María", texto: "x", fecha_hora: "2026-12-09 11:00" }, INGRID);
  const antes = filas[0].fechaHora.getTime();
  await falla(llamar("borrar_recordatorio", { id: recordatorio.id }, MARIA), reglas.SOLO_QUIEN_LO_PUSO);
  await falla(llamar("cambiar_hora_recordatorio", { id: recordatorio.id, fecha_hora: "2026-12-09 12:00" }, MARIA), reglas.SOLO_QUIEN_LO_PUSO);
  assert.equal(filas[0].borradoEn, null);
  assert.equal(filas[0].fechaHora.getTime(), antes);
  // quien lo puso sí puede cambiarlo, y el dueño borrarlo (borrado suave)
  const cambiado = await llamar("cambiar_hora_recordatorio", { id: recordatorio.id, fecha_hora: "2026-12-09 12:00" }, INGRID);
  assert.equal(cambiado.recordatorio.fecha_hora, "2026-12-09 12:00");
  assert.deepEqual(await llamar("borrar_recordatorio", { id: recordatorio.id }, ALEX), { id: recordatorio.id, borrado: true });
  assert.equal(filas.length, 1);
  assert.ok(filas[0].borradoEn);
});

await prueba("MCP: quien recibe el recordatorio puede marcarlo hecho; un ajeno no", async () => {
  reiniciar();
  const { recordatorio } = await llamar("crear_recordatorio", { persona: "María", texto: "x", fecha_hora: "2026-12-09 11:00" }, INGRID);
  await falla(llamar("marcar_recordatorio_hecho", { id: recordatorio.id }, PEDRO), reglas.SOLO_LOS_SUYOS);
  const res = await llamar("marcar_recordatorio_hecho", { id: recordatorio.id }, MARIA);
  assert.equal(res.recordatorio.hecho, true);
  assert.equal(filas[0].hechoPorUserId, MARIA);
});

await prueba("MCP: listar respeta la visibilidad (solo el dueño ve todos) y no trae borrados", async () => {
  reiniciar();
  await llamar("crear_recordatorio", { persona: "María", texto: "uno", fecha_hora: "2026-12-09 11:00" }, INGRID);
  await llamar("crear_recordatorio", { persona: "Ingrid", texto: "dos", fecha_hora: "2026-12-09 12:00" }, ALEX);
  const borrado = await llamar("crear_recordatorio", { persona: "Ingrid", texto: "tres", fecha_hora: "2026-12-09 13:00" }, ALEX);
  await llamar("borrar_recordatorio", { id: borrado.recordatorio.id }, ALEX);
  assert.equal((await llamar("listar_recordatorios", {}, ALEX)).total, 2);
  const deIngrid = await llamar("listar_recordatorios", {}, INGRID);
  assert.equal(deIngrid.total, 2); // el que puso y el que le pusieron
  assert.equal((await llamar("listar_recordatorios", {}, PEDRO)).total, 0);
  const deMaria = await llamar("listar_recordatorios", { persona: "María" }, ALEX);
  assert.equal(deMaria.total, 1);
  assert.equal(deMaria.recordatorios[0].puesto_por, "Ingrid Pérez");
});

await prueba("Mi día: la asesora ve los suyos y los que puso, el dueño ve todos con quién los puso, y los permisos coinciden con reglas.ts", async () => {
  reiniciar();
  await servicio.crearRecordatorio(ctx(INGRID), { para: "Ingrid", texto: "para ella misma", fechaHora: "2026-12-09 11:00" }, AHORA);
  await servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "de María para Ingrid", fechaHora: "2026-12-09 12:00" }, AHORA);
  await servicio.crearRecordatorio(ctx(INGRID), { para: "Pedro", texto: "de Ingrid para Pedro", fechaHora: "2026-12-09 13:00" }, AHORA);
  await servicio.crearRecordatorio(ctx(MARIA), { para: "Pedro", texto: "de María para Pedro", fechaHora: "2026-12-09 14:00" }, AHORA);
  const borrado = await servicio.crearRecordatorio(ctx(MARIA), { para: "Ingrid", texto: "borrado", fechaHora: "2026-12-09 15:00" }, AHORA);
  await servicio.borrarRecordatorio(ctx(MARIA), borrado.recordatorio.id, AHORA);
  // uno de ayer: no es de hoy ni próximo
  filas.push({ ...filas[0], id: "viejo", texto: "de ayer", fechaHora: new Date("2026-12-08T15:00:00Z") });

  const deIngrid = await servicio.recordatoriosDeMiDia(ctx(INGRID), AHORA);
  assert.deepEqual(deIngrid.recordatorios.map((r) => r.texto), ["para ella misma", "de María para Ingrid", "de Ingrid para Pedro"]);
  assert.equal(deIngrid.esDueno, false);
  assert.equal(deIngrid.miUserId, INGRID);
  assert.deepEqual(deIngrid.personas.map((p) => p.userId), miembros.map((m) => m.userId));

  const delDueno = await servicio.recordatoriosDeMiDia(ctx(ALEX), AHORA);
  assert.deepEqual(delDueno.recordatorios.map((r) => r.texto), ["para ella misma", "de María para Ingrid", "de Ingrid para Pedro", "de María para Pedro"]);
  assert.deepEqual(delDueno.recordatorios.map((r) => r.creadoPorNombre), ["Ingrid Pérez", "María Camila Ríos", "Ingrid Pérez", "María Camila Ríos"]);
  assert.equal(delDueno.esDueno, true);

  // los permisos que se mandan al bloque salen de reglas.ts
  const actores = { [ALEX]: dueno, [INGRID]: quienRecibe, [MARIA]: quienCreo };
  for (const [quien, bloque] of [[ALEX, delDueno], [INGRID, deIngrid]]) {
    for (const r of bloque.recordatorios) {
      assert.deepEqual(
        { hecho: r.puedeMarcarHecho, hora: r.puedeCambiarHora, borrar: r.puedeBorrar },
        {
          hecho: reglas.motivoNoPuedeMarcarHecho(actores[quien], r) === null,
          hora: reglas.motivoNoPuedeCambiarOBorrar(actores[quien], r) === null,
          borrar: reglas.motivoNoPuedeCambiarOBorrar(actores[quien], r) === null,
        },
        `${quien} / ${r.texto}`,
      );
    }
  }
  const porTexto = (bloque, texto) => bloque.recordatorios.find((r) => r.texto === texto);
  // Ingrid recibe el de María: puede marcarlo hecho, pero no cambiarle la hora ni borrarlo
  assert.deepEqual(
    [porTexto(deIngrid, "de María para Ingrid").puedeMarcarHecho, porTexto(deIngrid, "de María para Ingrid").puedeCambiarHora, porTexto(deIngrid, "de María para Ingrid").puedeBorrar],
    [true, false, false],
  );
  assert.equal(porTexto(deIngrid, "de Ingrid para Pedro").puedeBorrar, true);
  // la hora sale en Bogotá
  assert.equal(porTexto(delDueno, "para ella misma").fechaHora, "2026-12-09 11:00");
  // quien no es del negocio no ve nada
  await falla(servicio.recordatoriosDeMiDia(ctx(AFUERA), AHORA), reglas.NO_ES_DEL_NEGOCIO);
  // sin recordatorios, el bloque viene vacío (la pantalla muestra el vacío)
  assert.deepEqual((await servicio.recordatoriosDeMiDia(ctx(PEDRO), AHORA)).recordatorios.map((r) => r.texto), ["de Ingrid para Pedro", "de María para Pedro"]);
});

await prueba("MCP: una herramienta que no es de recordatorios no se ejecuta", async () => {
  await falla(llamar("otra_cosa", {}, ALEX), /desconocida/);
  assert.equal(mcp.esHerramientaDeRecordatorios("crear_tarjeta"), false);
});

console.log(`\n${pruebas} pruebas pasaron`);
