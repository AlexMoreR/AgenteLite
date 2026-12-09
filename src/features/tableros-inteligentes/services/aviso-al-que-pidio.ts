import { leerConfigDeAvisos, numeroDeAvisosDe } from "@/features/agente-v3/servicios/avisos";
import { registrarAlerta } from "@/features/alertas/servicios/alertas";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { prisma } from "@/lib/prisma";

import { enSilencioDeAvisos, enviarAlDueno, lineaAdmin, normalizarTelefono, telefonoGuardado, validarTelefonoDelDueno } from "./avisos-al-dueno";
import { PEDIDA_POR_AGENTE, PEDIDA_POR_ALEXANDER } from "./reglas";
import { tresLineasDeLaSubida } from "./resumen-diario";
import { linkDeLaTarjeta } from "./tableros";

/*
  AVISO AL QUE PIDIÓ UN ARREGLO por WhatsApp (parte 2 de 3). Cuando una tarjeta que alguien pidió (pedidaPor) queda
  lista en producción, o tiene un problema, esa persona se entera por la línea Admin sin abrir el tablero.

    listo      la tarjeta está HECHO, tiene pedidaPor y el Coordinador dejó `resultado.subida.version` con la vigilancia
               terminada bien (si la subida se vigiló, `vigilancia.ok`). Formato exacto de 4 líneas (sin saludo, link ni
               dos puntos): "👩‍💻 *TECNICO*", T-n, la frase del agente (ahora + revisar; si faltan, hizo o el título) y "✅ Exitoso".
    problema   la tarjeta quedó en ERROR o FALLIDO: el mismo formato, con "❌ Falló, ya lo estamos revisando" al final.

  Reglas:
  - Interruptor `tablero:aviso-al-que-pidio:<ws>` = {"activo": true}; EMPIEZA APAGADO. Al prenderlo, todas las tarjetas que
    ya están HECHO, ERROR o FALLIDO se anotan YA_VISTO (no sale una ola de mensajes), igual que avisos-al-equipo.ts.
  - El destino SOLO puede ser una persona ACTIVA del Equipo con número en Mi empresa → Equipo, o Alexander (número de Mi
    empresa → Claude) cuando pedidaPor es 'ALEXANDER' o 'AGENTE'. Cualquier otro valor (un número de cliente, un id que no
    es del Equipo) no recibe nada.
  - Siempre por `lineaAdmin(workspaceId)`; jamás por una línea de ventas.
  - Un solo aviso por tarjeta y motivo: la fila de AvisoTarjetaEquipo (índice único tarjetaId + motivo) lo garantiza.
  - Silencio de 9 p. m. a 7 a. m. (Bogotá, el de avisos-al-dueno.ts): lo que cae de noche sale a las 7 a. m. (no se anota).
  - Si el envío falla, se reintenta hasta 3 veces en los minutos siguientes; después queda FALLIDO, se le avisa a Alexander
    ("no se pudo avisar a <nombre>") y queda una alerta en la campanita.
  - Recordatorios del "listo": a las 24 h y a las 72 h (motivos `recordatorio24` y `recordatorio72`) si no hay una fila
    `confirmada`. A los 7 días se crea `confirmada` y se anota en el historial "confirmada sin respuesta". La parte 3 es
    la que escribe `confirmada` cuando la persona responde.
  - Las filas de estos motivos NO son avisos al equipo: avisos-al-equipo.ts las ignora (MOTIVOS_DE_ESTE_AVISO).
*/

export const claveInterruptorAlQuePidio = (workspaceId: string) => `tablero:aviso-al-que-pidio:${workspaceId}`;
/** Existe mientras el interruptor está prendido y ya se anotó lo que había antes de prenderlo. */
const claveBase = (workspaceId: string) => `tablero:aviso-al-que-pidio:base:${workspaceId}`;

export const MOTIVOS_DE_ESTE_AVISO = ["listo", "problema", "recordatorio24", "recordatorio72", "confirmada"] as const;
export type MotivoAlQuePidio = (typeof MOTIVOS_DE_ESTE_AVISO)[number];

const MS_HORA = 3_600_000;
const HORAS_RECORDATORIO_1 = 24;
const HORAS_RECORDATORIO_2 = 72;
const DIAS_PARA_CONFIRMAR = 7;
const MAXIMO_INTENTOS = 3;
/** Tope de mensajes por vuelta y negocio: si algo sale mal no es una ola; el resto sale en el minuto siguiente. */
const MAXIMO_POR_VUELTA = 10;
/** Una tarjeta que terminó hace más de esto ya no se avisa (por si el interruptor se prende mucho después). */
const DIAS_MAXIMOS_PARA_AVISAR = 14;
const MAXIMO_QUE_SE_ARREGLO = 160;
const MAXIMO_LINEA_TRES = 240;

const ESTADOS_DE_PROBLEMA = ["ERROR", "FALLIDO"];

/* ───────────────────────────────────────────────────────────────────── las reglas puras ── */

export type TarjetaParaAvisarAlQuePidio = {
  id: string;
  numero: number;
  titulo: string;
  estado: string;
  pedidaPor: string | null;
  pedidaPorNombre: string | null;
  resultado: unknown;
  /** Cuándo terminó o cambió por última vez (para no avisar de lo muy viejo). */
  actualizadaEn: Date;
};

const comoObjeto = (valor: unknown): Record<string, unknown> =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};

/** ¿El Coordinador dejó la versión en producción y la vigilancia (si hubo) terminó bien? */
function subidaVigilada(resultado: unknown): boolean {
  const subida = comoObjeto(comoObjeto(resultado).subida);
  if (typeof subida.version !== "string" || !subida.version.trim()) return false;
  if (subida.vigilancia === undefined || subida.vigilancia === null) return true;
  return comoObjeto(subida.vigilancia).ok === true;
}

/**
 * Qué se le avisa a quien pidió la tarjeta ahora mismo: 'listo', 'problema' o null (nada).
 * No mira el silencio de la noche ni si ya se avisó: eso es del revisor.
 */
export function debeAvisar(tarjeta: Pick<TarjetaParaAvisarAlQuePidio, "estado" | "pedidaPor" | "resultado" | "actualizadaEn">, ahora: Date): "listo" | "problema" | null {
  if (!tarjeta.pedidaPor?.trim()) return null;
  if (ahora.getTime() - tarjeta.actualizadaEn.getTime() > DIAS_MAXIMOS_PARA_AVISAR * 24 * MS_HORA) return null;
  if (tarjeta.estado === "HECHO") return subidaVigilada(tarjeta.resultado) ? "listo" : null;
  if (ESTADOS_DE_PROBLEMA.includes(tarjeta.estado)) return "problema";
  return null;
}

const unaLinea = (valor: string, maximo: number) => {
  const limpio = valor.replace(/\s+/g, " ").trim();
  return limpio.length > maximo ? `${limpio.slice(0, maximo - 1).trimEnd()}…` : limpio;
};

const primerNombre = (nombre: string | null | undefined) => nombre?.trim().split(/\s+/)[0] || null;

/** Qué se arregló (de las 3 líneas del agente, recortado); sin resumen, el título. Lo usan los recordatorios. */
function queSeArreglo(tarjeta: Pick<TarjetaParaAvisarAlQuePidio, "titulo" | "resultado">): string {
  const tres = tresLineasDeLaSubida(comoObjeto(tarjeta.resultado).subida);
  return unaLinea(tres?.hizo ?? tarjeta.titulo, MAXIMO_QUE_SE_ARREGLO);
}

/**
 * La línea 3 del aviso: "ahora" y "revisar" del agente juntos en una sola línea; si faltan, "hizo"; como último
 * recurso, el título. Sin dos puntos (el formato exacto no los lleva).
 */
function lineaTresDelAviso(tarjeta: Pick<TarjetaParaAvisarAlQuePidio, "titulo" | "resultado">): string {
  const tres = tresLineasDeLaSubida(comoObjeto(tarjeta.resultado).subida);
  const frase = [tres?.ahora, tres?.revisar].filter((parte): parte is string => Boolean(parte?.trim())).join(" ") || tres?.hizo || tarjeta.titulo;
  return unaLinea(frase.replace(/:/g, ""), MAXIMO_LINEA_TRES);
}

export type MotivoDelTexto = "listo" | "problema" | "recordatorio24" | "recordatorio72";

/**
 * El WhatsApp para quien pidió la tarjeta. 'listo' y 'problema' llevan el formato exacto de 4 líneas que pidió Alexander
 * (el 9-dic): sin saludo, sin link y sin pasos. `nombre` solo lo usan los recordatorios.
 */
export function textoDelAvisoAlQuePidio(motivo: MotivoDelTexto, tarjeta: Pick<TarjetaParaAvisarAlQuePidio, "id" | "numero" | "titulo" | "resultado">, nombre: string | null): string {
  const codigo = `T-${tarjeta.numero}`;
  if (motivo === "listo" || motivo === "problema") {
    const cierre = motivo === "listo" ? "✅ Exitoso" : "❌ Falló, ya lo estamos revisando";
    return ["👩‍💻 *TECNICO*", codigo, lineaTresDelAviso(tarjeta), cierre].join("\n");
  }
  const saludo = nombre ? `Hola ${nombre}. ` : "";
  const link = linkDeLaTarjeta(tarjeta.id);
  const hace = motivo === "recordatorio24" ? "1 día" : "3 días";
  return [`${saludo}Tu pedido ${codigo} quedó listo hace ${hace} y no sabemos si funciona: ${queSeArreglo(tarjeta)}`, link, "Responde funciona o no funciona."].join("\n");
}

export type PersonaDelEquipo = { userId: string; nombre: string | null; numero: string | null };
export type DestinosDelNegocio = {
  /** Las personas ACTIVAS del Equipo, con su número de Mi empresa → Equipo. */
  personas: readonly PersonaDelEquipo[];
  /** El número de Alexander (Mi empresa → Claude), ya validado; null si no hay. */
  numeroDeAlexander: string | null;
};

/**
 * A quién va el aviso. 'ALEXANDER' y 'AGENTE' van al número de Alexander; el resto solo si es el userId de una persona
 * activa del Equipo con número. Cualquier otro valor (un número de cliente, un usuario que ya no está) da null.
 */
export function destinoDelAviso(pedidaPor: string | null, destinos: DestinosDelNegocio): { numero: string; nombre: string } | null {
  const valor = pedidaPor?.trim();
  if (!valor) return null;
  if (valor === PEDIDA_POR_ALEXANDER || valor === PEDIDA_POR_AGENTE) {
    return destinos.numeroDeAlexander ? { numero: destinos.numeroDeAlexander, nombre: "Alexander" } : null;
  }
  const persona = destinos.personas.find((una) => una.userId === valor);
  const numero = normalizarTelefono(persona?.numero);
  return persona && numero ? { numero, nombre: primerNombre(persona.nombre) ?? "" } : null;
}

export type FilaDeAviso = { id: string; tarjetaId: string; motivo: string; estado: string; intentos: number; enviadoEn: Date | null };

export type AccionDelAviso =
  | { tipo: "avisar"; tarjeta: TarjetaParaAvisarAlQuePidio; motivo: MotivoDelTexto; fila: FilaDeAviso | null }
  | { tipo: "confirmar_sin_respuesta"; tarjeta: TarjetaParaAvisarAlQuePidio };

/**
 * Lo que toca hacer en esta vuelta. Una tarjeta con su fila (tarjetaId + motivo) en cualquier estado menos PENDIENTE ya
 * no vuelve a avisarse de ese motivo: eso garantiza un solo aviso por tarjeta y motivo. Una fila PENDIENTE es un reintento.
 */
export function calcularAcciones(tarjetas: readonly TarjetaParaAvisarAlQuePidio[], filas: readonly FilaDeAviso[], ahora: Date): AccionDelAviso[] {
  const porTarjeta = new Map<string, Map<string, FilaDeAviso>>();
  for (const fila of filas) {
    if (!porTarjeta.has(fila.tarjetaId)) porTarjeta.set(fila.tarjetaId, new Map());
    porTarjeta.get(fila.tarjetaId)?.set(fila.motivo, fila);
  }
  const acciones: AccionDelAviso[] = [];
  for (const tarjeta of tarjetas) {
    const propias = porTarjeta.get(tarjeta.id) ?? new Map<string, FilaDeAviso>();
    const motivo = debeAvisar(tarjeta, ahora);
    if (motivo) {
      const fila = propias.get(motivo) ?? null;
      if (!fila || fila.estado === "PENDIENTE") acciones.push({ tipo: "avisar", tarjeta, motivo, fila });
    }
    // Recordatorios del "listo" ya enviado: mientras nadie confirme.
    const listo = propias.get("listo");
    if (!listo || listo.estado !== "ENVIADO" || !listo.enviadoEn || propias.has("confirmada")) continue;
    const horas = (ahora.getTime() - listo.enviadoEn.getTime()) / MS_HORA;
    if (horas >= DIAS_PARA_CONFIRMAR * 24) {
      acciones.push({ tipo: "confirmar_sin_respuesta", tarjeta });
    } else if (horas >= HORAS_RECORDATORIO_2) {
      const fila = propias.get("recordatorio72") ?? null;
      if (!fila || fila.estado === "PENDIENTE") acciones.push({ tipo: "avisar", tarjeta, motivo: "recordatorio72", fila });
    } else if (horas >= HORAS_RECORDATORIO_1) {
      const fila = propias.get("recordatorio24") ?? null;
      if (!fila || fila.estado === "PENDIENTE") acciones.push({ tipo: "avisar", tarjeta, motivo: "recordatorio24", fila });
    }
  }
  return acciones;
}

/* ───────────────────────────────────────────────────────────────────── el envío (con dependencias) ── */

/** Lo que el revisor necesita del mundo de afuera: en producción sale de la base y de la línea Admin; las pruebas ponen falsos. */
export type DependenciasDelAviso = {
  prendido(workspaceId: string): Promise<boolean>;
  leerBase(workspaceId: string): Promise<string | null>;
  guardarBase(workspaceId: string, valor: string | null): Promise<void>;
  marcarComoAvisadas(workspaceId: string): Promise<number>;
  tarjetas(workspaceId: string): Promise<TarjetaParaAvisarAlQuePidio[]>;
  filas(workspaceId: string, tarjetaIds: string[]): Promise<FilaDeAviso[]>;
  /** Crea la fila; null si ya existía (índice único): otra vuelta la tomó. */
  crearFila(datos: { workspaceId: string; tarjetaId: string; motivo: string; numero: string | null; estado: string; intentos: number; detalle?: string | null }): Promise<{ id: string } | null>;
  /** Sube los intentos de una fila PENDIENTE solo si nadie más la tomó; false si ya la tomó otra vuelta. */
  tomarFila(fila: FilaDeAviso): Promise<boolean>;
  actualizarFila(id: string, datos: { estado: string; detalle: string | null; enviadoEn?: Date }): Promise<void>;
  destinos(workspaceId: string): Promise<DestinosDelNegocio>;
  /** Siempre por la línea Admin. Nunca lanza. */
  enviar(workspaceId: string, numero: string, texto: string): Promise<{ salio: boolean; motivo: string | null }>;
  avisarAAlexander(workspaceId: string, texto: string): Promise<void>;
  dejarAlerta(workspaceId: string, tarjeta: TarjetaParaAvisarAlQuePidio, texto: string): Promise<void>;
  anotarEnHistorial(tarjetaId: string, nota: string): Promise<void>;
};

const esChoqueDeUnico = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

/** La revisión de un negocio. Devuelve lo que mandó. */
export async function revisarAvisoAlQuePidioDelNegocio(
  workspaceId: string,
  ahora: Date,
  deps: DependenciasDelAviso = dependenciasReales,
): Promise<{ enviados: number }> {
  if (!(await deps.prendido(workspaceId))) {
    // Apagado: al volver a prenderlo se anota de nuevo lo que haya, sin avisar.
    await deps.guardarBase(workspaceId, null);
    return { enviados: 0 };
  }
  if ((await deps.leerBase(workspaceId)) === null) {
    // Primera vuelta con el interruptor prendido (por ejemplo, prendido a mano en la base): nada de lo anterior sale.
    await deps.marcarComoAvisadas(workspaceId);
    await deps.guardarBase(workspaceId, ahora.toISOString());
    return { enviados: 0 };
  }
  const tarjetas = await deps.tarjetas(workspaceId);
  if (!tarjetas.length) return { enviados: 0 };
  const filas = await deps.filas(workspaceId, tarjetas.map((tarjeta) => tarjeta.id));
  const acciones = calcularAcciones(tarjetas, filas, ahora);
  if (!acciones.length) return { enviados: 0 };

  let enviados = 0;
  const noche = enSilencioDeAvisos(ahora);
  let destinos: DestinosDelNegocio | null = null;

  for (const accion of acciones) {
    if (accion.tipo === "confirmar_sin_respuesta") {
      // A los 7 días sin respuesta se da por confirmada (sin mandar nada): no hay recordatorios eternos.
      const creada = await deps.crearFila({ workspaceId, tarjetaId: accion.tarjeta.id, motivo: "confirmada", numero: null, estado: "YA_VISTO", intentos: 0, detalle: "confirmada sin respuesta" }).catch((error) => {
        if (esChoqueDeUnico(error)) return null;
        throw error;
      });
      if (creada) await deps.anotarEnHistorial(accion.tarjeta.id, "confirmada sin respuesta");
      continue;
    }
    // De noche espera: no se anota nada y sale a las 7 a. m. si todavía aplica.
    if (noche) continue;
    if (enviados >= MAXIMO_POR_VUELTA) break;

    destinos ??= await deps.destinos(workspaceId);
    const destino = destinoDelAviso(accion.tarjeta.pedidaPor, destinos);
    if (!destino) {
      // Sin destino válido no se manda nada (un número de cliente, alguien inactivo o sin número): queda anotado y no se repite.
      const detalle = "no salió: quien la pidió no es una persona activa del Equipo con número (ni Alexander)";
      if (accion.fila) await deps.actualizarFila(accion.fila.id, { estado: "FALLIDO", detalle });
      else await deps.crearFila({ workspaceId, tarjetaId: accion.tarjeta.id, motivo: accion.motivo, numero: null, estado: "FALLIDO", intentos: 0, detalle }).catch((error) => {
        if (!esChoqueDeUnico(error)) throw error;
        return null;
      });
      continue;
    }

    // Se reserva el aviso ANTES de mandarlo: crear la fila (o subir sus intentos) solo le sale bien a una vuelta.
    let id: string;
    let intentos: number;
    if (accion.fila) {
      if (accion.fila.intentos >= MAXIMO_INTENTOS) {
        await deps.actualizarFila(accion.fila.id, { estado: "FALLIDO", detalle: "se acabaron los intentos" });
        continue;
      }
      if (!(await deps.tomarFila(accion.fila))) continue;
      id = accion.fila.id;
      intentos = accion.fila.intentos + 1;
    } else {
      let creada: { id: string } | null;
      try {
        creada = await deps.crearFila({ workspaceId, tarjetaId: accion.tarjeta.id, motivo: accion.motivo, numero: `…${destino.numero.slice(-4)}`, estado: "PENDIENTE", intentos: 1 });
      } catch (error) {
        if (esChoqueDeUnico(error)) continue;
        throw error;
      }
      if (!creada) continue;
      id = creada.id;
      intentos = 1;
    }

    const texto = textoDelAvisoAlQuePidio(accion.motivo, accion.tarjeta, destino.nombre || null);
    const envio = await deps.enviar(workspaceId, destino.numero, texto);
    if (envio.salio) {
      enviados += 1;
      await deps.actualizarFila(id, { estado: "ENVIADO", detalle: null, enviadoEn: ahora });
      continue;
    }
    const sinIntentos = intentos >= MAXIMO_INTENTOS;
    await deps.actualizarFila(id, { estado: sinIntentos ? "FALLIDO" : "PENDIENTE", detalle: `no salió (intento ${intentos}): ${envio.motivo}` });
    if (sinIntentos) {
      const aviso = `no se pudo avisar a ${destino.nombre || "quien pidió"} que su pedido T-${accion.tarjeta.numero} ${accion.motivo === "problema" ? "tuvo un problema" : "quedó listo"}`;
      await deps.avisarAAlexander(workspaceId, aviso).catch(() => undefined);
      await deps.dejarAlerta(workspaceId, accion.tarjeta, aviso).catch(() => undefined);
    }
  }
  return { enviados };
}

/** La vuelta del reloj (cada minuto): revisa cada negocio con tableros. Nunca lanza por un negocio. */
export async function revisarAvisoAlQuePidio(ahora = new Date()): Promise<{ enviados: number }> {
  const negocios = await prisma.tableroInteligente.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
  let enviados = 0;
  for (const { workspaceId } of negocios) {
    try {
      enviados += (await revisarAvisoAlQuePidioDelNegocio(workspaceId, ahora)).enviados;
    } catch (error) {
      console.error("[aviso-al-que-pidio] no se pudo revisar el negocio", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { enviados };
}

/* ───────────────────────────────────────────────────────────────────── lo real: base y línea Admin ── */

async function leerAjuste(key: string): Promise<string | null> {
  const fila = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  return fila?.value ?? null;
}

/** El interruptor. Empieza APAGADO: solo es verdad con {"activo": true}. */
export async function avisoAlQuePidioPrendido(workspaceId: string): Promise<boolean> {
  try {
    return (JSON.parse((await leerAjuste(claveInterruptorAlQuePidio(workspaceId))) ?? "{}") as { activo?: unknown }).activo === true;
  } catch {
    return false;
  }
}

/**
 * Anota como YA_VISTO a todas las tarjetas que ya están HECHO, ERROR o FALLIDO (con su motivo `listo` o `problema`)
 * para que al prender el interruptor no salga una ola de mensajes. Devuelve cuántas filas nuevas creó.
 */
async function marcarComoAvisadasEnLaBase(workspaceId: string): Promise<number> {
  const tarjetas = await prisma.tarjetaTablero.findMany({
    where: { estado: { in: ["HECHO", "ERROR", "FALLIDO"] }, tablero: { workspaceId } },
    select: { id: true, estado: true },
  });
  if (!tarjetas.length) return 0;
  const creadas = await prisma.avisoTarjetaEquipo.createMany({
    data: tarjetas.map((tarjeta) => ({
      workspaceId,
      tarjetaId: tarjeta.id,
      motivo: tarjeta.estado === "HECHO" ? "listo" : "problema",
      estado: "YA_VISTO",
      detalle: "ya estaba así antes de prender los avisos",
    })),
    skipDuplicates: true,
  });
  return creadas.count;
}

/** Prende o apaga el interruptor (solo quien lo decide con permiso; el permiso lo mira quien llama). Al prenderlo no sale una ola. */
export async function ponerAvisoAlQuePidio(workspaceId: string, activo: boolean) {
  if (activo) {
    await prisma.appSetting.deleteMany({ where: { key: claveBase(workspaceId) } });
    await marcarComoAvisadasEnLaBase(workspaceId);
    await prisma.appSetting.upsert({ where: { key: claveBase(workspaceId) }, create: { key: claveBase(workspaceId), value: new Date().toISOString() }, update: { value: new Date().toISOString() } });
  } else {
    await prisma.appSetting.deleteMany({ where: { key: claveBase(workspaceId) } });
  }
  const valor = JSON.stringify({ activo });
  await prisma.appSetting.upsert({ where: { key: claveInterruptorAlQuePidio(workspaceId) }, create: { key: claveInterruptorAlQuePidio(workspaceId), value: valor }, update: { value: valor } });
}

async function destinosReales(workspaceId: string): Promise<DestinosDelNegocio> {
  const [miembros, config, guardado] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { workspaceId, isActive: true }, select: { userId: true, user: { select: { name: true } } } }),
    leerConfigDeAvisos(workspaceId).catch(() => null),
    telefonoGuardado(workspaceId).catch(() => null),
  ]);
  const alexander = guardado ? await validarTelefonoDelDueno(workspaceId, guardado) : null;
  return {
    personas: miembros.map((miembro) => ({ userId: miembro.userId, nombre: miembro.user?.name ?? null, numero: numeroDeAvisosDe(config, miembro.userId) || null })),
    numeroDeAlexander: alexander?.ok ? alexander.numero : null,
  };
}

/** Manda por la línea Admin. Nunca lanza y nunca usa otra línea. */
async function enviarPorLaLineaAdmin(workspaceId: string, numero: string, texto: string): Promise<{ salio: boolean; motivo: string | null }> {
  const linea = await lineaAdmin(workspaceId);
  if (!linea) return { salio: false, motivo: "no hay línea Admin conectada" };
  try {
    await sendEvolutionTextMessageWithReconnect({ instanceName: linea.instancia, phoneNumber: numero, text: texto });
    return { salio: true, motivo: null };
  } catch (error) {
    console.warn("[aviso-al-que-pidio] no salió el WhatsApp", { numero: `…${numero.slice(-4)}`, error: error instanceof Error ? error.message : String(error) });
    return { salio: false, motivo: "la línea Admin no pudo enviar el mensaje" };
  }
}

const dependenciasReales: DependenciasDelAviso = {
  prendido: avisoAlQuePidioPrendido,
  leerBase: (workspaceId) => leerAjuste(claveBase(workspaceId)),
  async guardarBase(workspaceId, valor) {
    if (valor === null) await prisma.appSetting.deleteMany({ where: { key: claveBase(workspaceId) } });
    else await prisma.appSetting.upsert({ where: { key: claveBase(workspaceId) }, create: { key: claveBase(workspaceId), value: valor }, update: { value: valor } });
  },
  marcarComoAvisadas: marcarComoAvisadasEnLaBase,
  async tarjetas(workspaceId) {
    const desde = new Date(Date.now() - (DIAS_MAXIMOS_PARA_AVISAR + 1) * 24 * MS_HORA);
    const filas = await prisma.tarjetaTablero.findMany({
      where: { borradoEn: null, pedidaPor: { not: null }, estado: { in: ["HECHO", "ERROR", "FALLIDO"] }, actualizadoEn: { gte: desde }, tablero: { workspaceId } },
      select: { id: true, numero: true, titulo: true, estado: true, pedidaPor: true, pedidaPorNombre: true, resultado: true, actualizadoEn: true, terminadaEn: true },
    });
    return filas.map((fila) => ({
      id: fila.id,
      numero: fila.numero,
      titulo: fila.titulo,
      estado: fila.estado,
      pedidaPor: fila.pedidaPor,
      pedidaPorNombre: fila.pedidaPorNombre,
      resultado: fila.resultado,
      actualizadaEn: fila.terminadaEn ?? fila.actualizadoEn,
    }));
  },
  async filas(workspaceId, tarjetaIds) {
    return prisma.avisoTarjetaEquipo.findMany({
      where: { workspaceId, tarjetaId: { in: tarjetaIds }, motivo: { in: [...MOTIVOS_DE_ESTE_AVISO] } },
      select: { id: true, tarjetaId: true, motivo: true, estado: true, intentos: true, enviadoEn: true },
    });
  },
  async crearFila(datos) {
    try {
      return await prisma.avisoTarjetaEquipo.create({ data: datos, select: { id: true } });
    } catch (error) {
      if (esChoqueDeUnico(error)) return null;
      throw error;
    }
  },
  async tomarFila(fila) {
    const tomada = await prisma.avisoTarjetaEquipo.updateMany({ where: { id: fila.id, estado: "PENDIENTE", intentos: fila.intentos }, data: { intentos: fila.intentos + 1 } });
    return tomada.count > 0;
  },
  async actualizarFila(id, datos) {
    await prisma.avisoTarjetaEquipo.updateMany({ where: { id }, data: datos });
  },
  destinos: destinosReales,
  enviar: enviarPorLaLineaAdmin,
  async avisarAAlexander(workspaceId, texto) {
    await enviarAlDueno(workspaceId, texto);
  },
  async dejarAlerta(workspaceId, tarjeta, texto) {
    await registrarAlerta({
      workspaceId,
      clave: `auto:aviso-al-que-pidio:${tarjeta.id}`,
      prioridad: "ALTA",
      titulo: texto,
      detalle: `Tarjeta: ${linkDeLaTarjeta(tarjeta.id)}`,
      origen: "Espacio",
      refrescar: false,
    });
  },
  async anotarEnHistorial(tarjetaId, nota) {
    await prisma.historialTarjeta.create({ data: { tarjetaId, quien: "sistema:aviso-al-que-pidio", origen: "TRABAJADOR", accion: "editar", despues: { nota } } });
  },
};

/** El estado de la automatización (lo muestra que_es_esta_aplicacion): prendida o apagada y cuántos avisos están pendientes. */
export async function resumenDeAvisoAlQuePidio(workspaceId: string) {
  const [activo, pendientes, ultimo] = await Promise.all([
    avisoAlQuePidioPrendido(workspaceId),
    prisma.avisoTarjetaEquipo.count({ where: { workspaceId, estado: "PENDIENTE", motivo: { in: [...MOTIVOS_DE_ESTE_AVISO] } } }),
    prisma.avisoTarjetaEquipo.findFirst({ where: { workspaceId, estado: "ENVIADO", motivo: { in: [...MOTIVOS_DE_ESTE_AVISO] } }, orderBy: { enviadoEn: "desc" }, select: { motivo: true, enviadoEn: true } }),
  ]);
  return { activo, pendientes, ultimo };
}
