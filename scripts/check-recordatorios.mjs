// Pruebas de los recordatorios internos del equipo (parte 1): reglas puras (hora de Bogotá, permisos, cuándo toca avisar,
// texto del WhatsApp) y el servicio con una base simulada. Sin base ni red.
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
      if ("lt" in cond && !(valor < cond.lt)) return false;
      return true;
    }
    return valor === cond;
  });
}

const prismaFalso = {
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
    update: async ({ where, data }) => {
      const fila = filas.find((f) => f.id === where.id);
      Object.assign(fila, data, { actualizadoEn: new Date() });
      return { ...fila };
    },
  },
};

const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "@/features/avisos-gravedad/servicios/enrutador": { numeroDeAvisosDeLaPersona: async (_ws, userId) => numerosDeAvisos[userId] ?? null },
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

console.log(`\n${pruebas} pruebas pasaron`);
