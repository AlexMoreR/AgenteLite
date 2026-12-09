import { prisma } from "@/lib/prisma";
import { leerConexionConGestion } from "@/lib/sincronizacion-gestion";
import { clienteDeGestion, filasDe, type ClienteDeGestion } from "@/features/mejoras-vs-ventas/servicios/leer-gestion";

import { variantesDeTelefono } from "../dominio/reporte";

import {
  DIAS_MAXIMOS,
  armarCuerpo,
  armarEventoPurchase,
  comprasDeGestion,
  cuentaComoEnviado,
  decidirEnvio,
  faltanLlaves,
  hashTelefono,
  leerModo,
  montoValido,
  type CompraParaMeta,
  type EventoPurchase,
  type ModoConversiones,
} from "../dominio/evento-de-conversion";

/**
 * AVISO A META (API de Conversiones): por cada venta que arrancó de verdad le manda a Meta un evento "Purchase" con el
 * VALOR TOTAL de la venta (COP), la fecha y el teléfono del cliente cifrado (SHA-256). Regla del dueño (8-dic-2026):
 * se avisa apenas entra el PRIMER ABONO (aunque falte saldo); en contraentrega, al DESPACHAR. No se espera a que esté
 * pagada o entregada. Si el chat llegó de un anuncio, el evento lleva su ctwa_clid y los datos de la campaña.
 *
 * - Las señales (primer abono, despacho) viven en Gestión: se leen por consulta (`listar_abonos` y `listar_ventas`, solo
 *   leer) cada vez que corre la pauta (cada hora). Si Gestión no responde, el respaldo son los GANADO del CRM, y solo
 *   se mandan si se conoce el total (VentaDePauta.monto); si no, quedan SIN_MONTO.
 * - La ÚNICA llamada a Meta es un POST a .../<META_CAPI_DATASET_ID>/events. No se lee ni se cambia nada más de Meta.
 * - Arranca APAGADO: se prende con el AppSetting `meta-conversiones:modo:<workspaceId>` = PRUEBA o ACTIVO.
 *   En PRUEBA hace falta `meta-conversiones:codigo-prueba:<workspaceId>` (los eventos salen en "Probar eventos").
 * - La llave va solo en el encabezado Authorization: nunca en la URL, en el log ni en lo que se guarda.
 * - EventoDeConversion.ventaDePautaId guarda aquí el CÓDIGO DE LA VENTA en Gestión (el nombre de la columna es de la
 *   primera versión; no tiene llave foránea), para no avisar dos veces la misma venta.
 */

const VERSION_GRAPH = "v21.0";
const ESPERA_MS = 30_000;
const EVENTO = "Purchase";
const LARGO_RESPUESTA = 200;

export const claveModoConversiones = (workspaceId: string) => `meta-conversiones:modo:${workspaceId}`;
export const claveCodigoPrueba = (workspaceId: string) => `meta-conversiones:codigo-prueba:${workspaceId}`;

export type MotivoConversiones = "APAGADO" | "FALTAN_LLAVES" | "SIN_CODIGO_PRUEBA" | "NADA_QUE_MANDAR";

export type ResultadoConversiones = {
  modo: ModoConversiones;
  mandados: number;
  errores: number;
  sinMonto: number;
  /** Ventas sin teléfono ni ctwa_clid: Meta no las puede unir a nadie. */
  sinContacto: number;
  /** De dónde salieron las ventas: Gestión o el respaldo (GANADO del CRM). */
  fuente?: "gestion" | "crm";
  motivo?: MotivoConversiones;
  /** Solo los NOMBRES de las llaves que faltan, nunca sus valores. */
  faltan?: string[];
};

type BaseDeDatos = Pick<typeof prisma, "appSetting" | "ventaDePauta" | "origenDePauta" | "eventoDeConversion" | "contact">;

export type DependenciasConversiones = {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  /** El cliente de Gestión (solo lectura). null = sin Gestión. Si no se pasa, se arma con la conexión del negocio. */
  gestion?: ClienteDeGestion | null;
  db?: BaseDeDatos;
};

const vacio = (modo: ModoConversiones, motivo: MotivoConversiones, extra: Partial<ResultadoConversiones> = {}): ResultadoConversiones => ({
  modo,
  mandados: 0,
  errores: 0,
  sinMonto: 0,
  sinContacto: 0,
  motivo,
  ...extra,
});

/** Un mensaje corto de lo que respondió Meta, sin la llave aunque Meta la repitiera. */
function mensajeCorto(texto: string, llave: string): string {
  let mensaje = texto;
  try {
    const datos = JSON.parse(texto) as { error?: { message?: unknown; code?: unknown }; events_received?: unknown };
    if (datos?.error && typeof datos.error.message === "string") {
      mensaje = `${datos.error.code ?? ""} ${datos.error.message}`.trim();
    } else if (typeof datos?.events_received === "number") {
      mensaje = `events_received: ${datos.events_received}`;
    }
  } catch {
    // No era JSON: queda el texto tal cual, recortado.
  }
  return mensaje.split(llave).join("***").slice(0, LARGO_RESPUESTA);
}

/**
 * RESPALDO cuando Gestión no responde: los GANADO del CRM de la semana. El CRM no guarda el total, así que se toma de
 * la VentaDePauta con esa cotización; sin ese dato la compra queda SIN_MONTO y no se manda.
 */
async function comprasDelRespaldo(db: BaseDeDatos, workspaceId: string, desde: Date, ahora: Date): Promise<CompraParaMeta[]> {
  const ganados = await db.contact.findMany({
    where: { workspaceId, crmStage: "GANADO", wonAt: { gte: desde, lte: ahora } },
    select: { id: true, phoneNumber: true, wonAt: true, wonQuoteRef: true },
  });
  const cotizaciones = ganados.map((g) => g.wonQuoteRef).filter((c): c is string => Boolean(c));
  const ventas = cotizaciones.length
    ? await db.ventaDePauta.findMany({ where: { workspaceId, cotizacion: { in: cotizaciones } }, select: { cotizacion: true, monto: true, ventaGestionId: true } })
    : [];
  const montoDe = new Map(ventas.map((v) => [v.cotizacion, v.monto]));
  const codigoDe = new Map(ventas.map((v) => [v.cotizacion, v.ventaGestionId]));
  return ganados.flatMap((g) =>
    g.wonAt
      ? [{
          codigo: `CRM:${g.wonQuoteRef ?? g.id}`,
          total: g.wonQuoteRef ? (montoDe.get(g.wonQuoteRef) ?? null) : null,
          telefono: g.phoneNumber,
          cuando: g.wonAt,
          motivo: "GANADO_CRM" as const,
          cotizacion: g.wonQuoteRef,
          codigoGestion: g.wonQuoteRef ? (codigoDe.get(g.wonQuoteRef) ?? null) : null,
        }]
      : [],
  );
}

export async function mandarConversionesDePauta(
  workspaceId: string,
  ahora = new Date(),
  deps: DependenciasConversiones = {},
): Promise<ResultadoConversiones> {
  const db = deps.db ?? prisma;
  const env = deps.env ?? process.env;

  const filaModo = await db.appSetting.findUnique({ where: { key: claveModoConversiones(workspaceId) } });
  const modo = leerModo(filaModo?.value);
  if (modo === "APAGADO") return vacio(modo, "APAGADO");

  const faltan = faltanLlaves(env);
  if (faltan.length) return vacio(modo, "FALTAN_LLAVES", { faltan });
  const llave = String(env.META_CAPI_ACCESS_TOKEN).trim();
  const datasetId = String(env.META_CAPI_DATASET_ID).trim();
  const wabaId = String(env.META_CAPI_WABA_ID).trim();

  let codigoPrueba: string | null = null;
  if (modo === "PRUEBA") {
    const filaCodigo = await db.appSetting.findUnique({ where: { key: claveCodigoPrueba(workspaceId) } });
    codigoPrueba = filaCodigo?.value?.trim() || null;
    if (!codigoPrueba) return vacio(modo, "SIN_CODIGO_PRUEBA");
  }

  const desde = new Date(ahora.getTime() - DIAS_MAXIMOS * 86_400_000);
  const dia = (fecha: Date) => new Date(fecha.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);

  // 1) Las compras: de Gestión (primer abono / despacho) o, si no responde, del respaldo.
  let fuente: "gestion" | "crm" = "gestion";
  let compras: CompraParaMeta[] | null = null;
  try {
    let cliente = deps.gestion;
    if (cliente === undefined) {
      const conexion = await leerConexionConGestion(workspaceId);
      cliente = conexion ? clienteDeGestion(conexion) : null;
    }
    if (cliente) {
      // Los abonos de la semana; las ventas de 60 días atrás (el primer abono puede ser de una venta más vieja).
      const abonos = filasDe(await cliente.llamar("listar_abonos", { desde: dia(desde), hasta: dia(ahora) }), "abonos");
      const ventas = filasDe(
        await cliente.llamar("listar_ventas", { desde: dia(new Date(ahora.getTime() - 60 * 86_400_000)), hasta: dia(ahora), estado: "todas" }),
        "ventas",
      );
      compras = comprasDeGestion(abonos, ventas, ahora);
    }
  } catch (error) {
    console.error("[conversiones-meta] no se pudo leer Gestión", { workspaceId, error: error instanceof Error ? error.message : String(error) });
  }
  if (!compras) {
    fuente = "crm";
    compras = await comprasDelRespaldo(db, workspaceId, desde, ahora);
  }

  // 2) El cliente y su anuncio, por teléfono (con y sin 57).
  const variantes = [...new Set(compras.flatMap((c) => variantesDeTelefono(c.telefono)))];
  const contactos = variantes.length
    ? await db.contact.findMany({ where: { workspaceId, phoneNumber: { in: variantes } }, select: { id: true, phoneNumber: true } })
    : [];
  const origenes = contactos.length
    ? await db.origenDePauta.findMany({
        where: { workspaceId, contactId: { in: contactos.map((c) => c.id) } },
        select: { contactId: true, ctwaClid: true, anuncioId: true, anuncioNombre: true, conjuntoId: true, campanaId: true, campanaNombre: true },
      })
    : [];
  const origenDeContacto = new Map(origenes.map((o) => [o.contactId, o]));
  const origenDeTelefono = (telefono: string | null) => {
    const ids = variantesDeTelefono(telefono).flatMap((t) => contactos.filter((c) => c.phoneNumber === t).map((c) => c.id));
    // Si el cliente quedó en dos fichas (57… y sin 57), manda la que tiene anuncio.
    const id = ids.find((i) => origenDeContacto.has(i));
    return id ? (origenDeContacto.get(id) ?? null) : null;
  };

  // También se miran los avisos que el respaldo dejó con "CRM:<cotización>": si esa venta ya se avisó por el respaldo
  // y Gestión vuelve, no se le manda a Meta por segunda vez (sumaría el valor dos veces).
  const idsDelRespaldo = (c: CompraParaMeta) => (c.cotizacion ? [`CRM:${c.cotizacion}`] : []);
  // Y al revés: si el respaldo conoce el código de Gestión de la venta y Gestión ya la avisó, tampoco se repite.
  const idsDeGestion = (c: CompraParaMeta) => (c.codigoGestion ? [c.codigoGestion] : []);
  const previos = compras.length
    ? await db.eventoDeConversion.findMany({
        where: { workspaceId, evento: EVENTO, modo, ventaDePautaId: { in: compras.flatMap((c) => [c.codigo, ...idsDelRespaldo(c), ...idsDeGestion(c)]) } },
        select: { ventaDePautaId: true, estado: true, intentos: true },
      })
    : [];
  const previoDe = new Map(previos.map((p) => [p.ventaDePautaId, p]));

  const clave = (ventaDePautaId: string) => ({
    workspaceId_ventaDePautaId_evento_modo: { workspaceId, ventaDePautaId, evento: EVENTO, modo },
  });

  const aMandar: Array<{ ventaDePautaId: string; valor: number; intentos: number; evento: EventoPurchase }> = [];
  let sinMonto = 0;
  let sinContacto = 0;
  for (const compra of compras) {
    const previo = previoDe.get(compra.codigo) ?? null;
    // Lo ya enviado no se toca (ni siquiera para marcarlo SIN_MONTO).
    if (cuentaComoEnviado(previo)) continue;
    const otrosIds = fuente === "gestion" ? idsDelRespaldo(compra) : idsDeGestion(compra);
    if (otrosIds.some((id) => cuentaComoEnviado(previoDe.get(id)))) continue;
    const anuncio = origenDeTelefono(compra.telefono);
    const decision = decidirEnvio({
      cuando: compra.cuando,
      tieneTelefono: Boolean(hashTelefono(compra.telefono)),
      ctwaClid: anuncio?.ctwaClid,
      monto: compra.total,
      modo,
      yaEnviado: previo,
      ahora,
    });
    if (decision.mandar && compra.total !== null) {
      aMandar.push({
        ventaDePautaId: compra.codigo,
        valor: compra.total,
        intentos: previo?.intentos ?? 0,
        evento: armarEventoPurchase({ idDeVenta: compra.codigo, cuando: compra.cuando, valor: compra.total, telefono: compra.telefono, anuncio, wabaId }),
      });
      continue;
    }
    if (decision.mandar) continue;
    if (decision.motivo === "SIN_CONTACTO") sinContacto += 1;
    if (decision.motivo === "SIN_MONTO") {
      sinMonto += 1;
      await db.eventoDeConversion.upsert({
        where: clave(compra.codigo),
        create: { workspaceId, ventaDePautaId: compra.codigo, evento: EVENTO, modo, estado: "SIN_MONTO" },
        update: { estado: "SIN_MONTO" },
      });
    }
  }

  if (!aMandar.length) return { modo, mandados: 0, errores: 0, sinMonto, sinContacto, fuente, motivo: "NADA_QUE_MANDAR" };

  const cuerpo = armarCuerpo(
    aMandar.map((m) => m.evento),
    modo,
    codigoPrueba,
  );
  let ok = false;
  let respuesta = "";
  try {
    const enviar = deps.fetch ?? fetch;
    const res = await enviar(`https://graph.facebook.com/${VERSION_GRAPH}/${encodeURIComponent(datasetId)}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${llave}`, "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
      cache: "no-store",
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    ok = res.ok;
    const texto = mensajeCorto(await res.text().catch(() => ""), llave);
    respuesta = (ok ? texto || `HTTP ${res.status}` : `HTTP ${res.status}: ${texto}`).slice(0, LARGO_RESPUESTA);
  } catch (error) {
    respuesta = mensajeCorto(error instanceof Error ? error.message : String(error), llave) || "No se pudo llamar a Meta.";
  }
  if (!ok) console.error("[conversiones-meta] Meta no aceptó los eventos", { workspaceId, modo, eventos: aMandar.length, respuesta });

  for (const m of aMandar) {
    const datos = ok
      ? { estado: "ENVIADO", valor: m.valor, intentos: m.intentos + 1, respuesta, enviadoEn: ahora }
      : { estado: "ERROR", valor: m.valor, intentos: m.intentos + 1, respuesta };
    await db.eventoDeConversion.upsert({
      where: clave(m.ventaDePautaId),
      create: { workspaceId, ventaDePautaId: m.ventaDePautaId, evento: EVENTO, modo, ...datos },
      update: datos,
    });
  }

  return { modo, mandados: ok ? aMandar.length : 0, errores: ok ? 0 : aMandar.length, sinMonto, sinContacto, fuente };
}
