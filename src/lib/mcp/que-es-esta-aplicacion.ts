import { proveedorDeIA } from "@/lib/ia-claude";
import { negociosConGestion } from "@/lib/sincronizacion-gestion";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { leerLibro } from "@/features/agente-v3/servicios/almacen";
import { estadoDelArchivado } from "@/features/tableros-inteligentes/services/archivadas";
import { agenteActivo } from "@/features/agentes-de-area/servicios/config";
import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { agenteDeSeguimientoActivo } from "@/features/agente-de-seguimiento/servicios/candidatos";
import { leerUltimosResumenes } from "@/features/agentes-de-area/servicios/resumenes";
import { coachOpusActivo, diasSaltados } from "@/features/coach/revision-opus/servicio";
import { prisma } from "@/lib/prisma";
import postgresDeProduccion from "@/lib/postgres-produccion.json";
import {
  CLAVE_ESTADO_ALERTA_CPU,
  CLAVE_ESTADO_ALERTA_CPU_BASE,
  CLAVE_CONSULTAS_LENTAS,
  leerEstadoAlertaCpu,
  leerEstadoConsultasLentas,
} from "@/lib/recibir-metrica-servidor";
import { CLAVE_ULTIMO_CHEQUEO_NETMAGI, describirUltimoChequeoNetmagi, leerUltimoChequeoNetmagi } from "@/lib/recibir-estado-proxy-netmagi";
import { aprobacionAutomaticaPrendida, aprobarPlanesSoloPrendido, aprobarTareasSoloPrendido } from "@/features/tableros-inteligentes/services/aprobacion-automatica";
import { featuresSolasPrendido } from "@/features/tableros-inteligentes/services/preparar-features";
import { REGLA_TAREAS_EN_FEATURES } from "@/features/tableros-inteligentes/services/reglas-features";
import { estadoDeTareasAFeatures } from "@/features/tableros-inteligentes/services/tareas-a-features";
import { leerAreaFeatures } from "@/features/tableros-inteligentes/services/coordinador-en-vivo";
import { leerEstadoDeMeta, leerMetaTrabajando } from "@/features/tableros-inteligentes/services/meta-de-trabajo";
import { horaDeBogotaTexto } from "@/features/tableros-inteligentes/services/reglas-coordinador-en-vivo";
import { recogidaDelResultado } from "@/features/tableros-inteligentes/services/reglas-trabajador";
import { dondeTableroVivo } from "@/features/tableros-inteligentes/services/tableros-archivados";
import { avisosDeAprobacionPrendidos, avisosPrendidos, leerAvisosDeLaFila, leerEstadoDeAvisos, sistemasPrendido, telefonoDeSistemasGuardado, telefonoGuardado } from "@/features/tableros-inteligentes/services/avisos-al-dueno";
import { leerEstadoDelVigilante } from "@/features/tableros-inteligentes/services/vigilante-de-la-fila";
import { resumenDeAvisoAlQuePidio } from "@/features/tableros-inteligentes/services/aviso-al-que-pidio";
import { resumenDeAvisosAlEquipo } from "@/features/tableros-inteligentes/services/avisos-al-equipo";
import { MOTIVO_TERMINADA, terminadasPrendidas } from "@/features/tableros-inteligentes/services/avisos-de-terminadas";
import { tieneAccesoAlDrive } from "@/features/cerebro/services/conexion";
import { CLAVE_NOTAS_EN_AIZEN1, interruptorPrendido } from "@/features/cerebro/services/notas-por-crear";
import { estadoDeEtapaPorLectura, type EstadoDeEtapaPorLectura } from "@/features/crm/services/etapa-por-lectura";
import { claveModoDelRecibo, claveTelefonoDePrueba, modoDelRecibo, prefijoReciboEnviado, resumenDeEnvios, telefonoParaWhatsApp } from "@/lib/recibo-de-caja";
import {
  claveModoDelPago,
  claveTelefonoDePrueba as claveTelefonoDePruebaDelPago,
  modoDelPago,
  prefijoPagoEnviado,
} from "@/lib/pago-a-proveedora";
import { claveDeReglas, leerReglasDeTexto } from "@/lib/reparto-por-anuncio";
import { PREFIJO_CONFIG_DEMORA, leerConfigDemoraDeTexto } from "@/features/chats/domain/demora-de-asesora";
import { cuandoSeAsigna } from "@/lib/mcp/asignacion";
import { claveConfigDeAsignacion, leerConfigDeAsignacionDeTexto } from "@/lib/reparto-cuando-lo-necesita";
import { faltanLlaves, leerModo } from "@/features/pauta/dominio/evento-de-conversion";
import { claveModoConversiones } from "@/features/pauta/servicios/conversiones-meta";

/**
 * "¿QUE ES ESTA APLICACION?" PARA UN ASESOR DE IA.
 *
 * Pedido de Alex (01-10-2026): que una IA conectada por el MCP entienda el sistema sin que el se lo
 * explique cada vez.
 *
 * Mezcla dos fuentes, y la respuesta dice de cual salio cada cosa:
 *  - EN VIVO, lo que se puede leer del sistema que esta corriendo: los modelos y relaciones del
 *    esquema de Prisma, las versiones de package.json, las pantallas que existen en el build, el
 *    arranque del contenedor, las lineas de WhatsApp, los agentes y el estado de cada automatizacion.
 *    Eso no se puede desactualizar.
 *  - El ARCHIVO `docs/que-es-esta-aplicacion.md`, versionado y editable, con lo que el codigo no sabe:
 *    el negocio, las decisiones, lo que falta y las advertencias. El Dockerfile lo copia a la imagen.
 *
 * Y las cruza: un modelo, una pantalla o una automatizacion que existe y no tiene linea en el archivo
 * sale en `falta_describir`; una linea de algo que ya no existe sale en `descrito_pero_no_existe`.
 * Asi el archivo no se pudre en silencio, que es lo que le paso a docs/crm-contexto.md.
 *
 * El codigo fuente (src/) NO viaja en la imagen de produccion: por eso las pantallas se leen de las
 * rutas del build (.next/server/app/cliente) y no de src/app.
 */

type Contexto = { workspaceId: string; userId: string };
type Argumentos = Record<string, unknown>;

const SOLO_LECTURA = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

export const HERRAMIENTAS_MCP_APLICACION = [
  {
    name: "que_es_esta_aplicacion",
    title: "Que es esta aplicacion",
    description:
      "Explica el sistema completo para entenderlo antes de trabajar: que hace el CRM y que problema resuelve, stack y despliegue, modulos, modelo de datos (cada entidad y sus relaciones), los agentes V1/V2/V3 y cual atiende cada linea, conceptos del negocio, lineas de WhatsApp, automatizaciones prendidas y apagadas, lo que NO existe hoy y advertencias de operacion. Lo que se puede leer del sistema se lee en vivo; el resto sale de docs/que-es-esta-aplicacion.md. Conviene llamarla al empezar una conversacion sobre el CRM. Regla del Tablero IA: " +
      REGLA_TAREAS_EN_FEATURES,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: SOLO_LECTURA,
  },
];

const NOMBRES = new Set(HERRAMIENTAS_MCP_APLICACION.map((herramienta) => herramienta.name));

export function esHerramientaDeLaAplicacion(nombre: string) {
  return NOMBRES.has(nombre);
}

export async function ejecutarHerramientaMcpAplicacion(
  nombre: string,
  _argumentos: Argumentos,
  contexto: Contexto,
): Promise<unknown> {
  if (nombre !== "que_es_esta_aplicacion") {
    throw new Error(`No existe la herramienta "${nombre}".`);
  }
  return queEsEstaAplicacion(contexto);
}

const ARCHIVO = path.join("docs", "que-es-esta-aplicacion.md");
const FUENTE_ARCHIVO = `archivo ${ARCHIVO.replace(/\\/g, "/")} (editable)`;
const FUENTE_VIVO = "en vivo";

/** Si una fuente falla, se dice cual y por que, y el resto de la respuesta sale igual. */
async function seguro<T>(que: string, leer: () => Promise<T>): Promise<T | { no_se_pudo_leer: string }> {
  try {
    return await leer();
  } catch (error) {
    return { no_se_pudo_leer: `${que}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// ── El archivo editable ───────────────────────────────────────────────────────────────────────

/** El cuerpo de una seccion `## Titulo`, hasta la siguiente. */
function seccion(markdown: string, titulo: string): string {
  const lineas = markdown.split(/\r?\n/);
  const inicio = lineas.findIndex((linea) => linea.trim().toLowerCase() === `## ${titulo}`.toLowerCase());
  if (inicio < 0) {
    return "";
  }
  const resto = lineas.slice(inicio + 1);
  const fin = resto.findIndex((linea) => linea.startsWith("## "));
  return (fin < 0 ? resto : resto.slice(0, fin)).join("\n").trim();
}

/** Las lineas `- \`clave\`: descripcion` de una seccion. */
function listaConClave(cuerpo: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const linea of cuerpo.split(/\r?\n/)) {
    const encontrado = /^\s*-\s*`([^`]+)`\s*:\s*(.+)$/.exec(linea);
    if (encontrado) {
      mapa.set(encontrado[1].trim(), encontrado[2].trim());
    }
  }
  return mapa;
}

/** Cruza lo que existe con lo que esta descrito. */
function cruzar(existentes: string[], descritos: Map<string, string>) {
  const existe = new Set(existentes);
  return {
    falta_describir: existentes.filter((clave) => !descritos.has(clave)),
    descrito_pero_no_existe: [...descritos.keys()].filter((clave) => !existe.has(clave)),
  };
}

// ── El esquema de Prisma ──────────────────────────────────────────────────────────────────────

type ModeloDelEsquema = {
  nombre: string;
  comentario: string | null;
  campos: Array<{ nombre: string; tipo: string; lista: boolean }>;
};

function leerModelosYEnums(esquema: string) {
  const lineas = esquema.split(/\r?\n/);
  const modelos: ModeloDelEsquema[] = [];
  const enums: Record<string, string[]> = {};

  for (let i = 0; i < lineas.length; i += 1) {
    const modelo = /^model\s+(\w+)\s*\{/.exec(lineas[i]);
    const enumeracion = /^enum\s+(\w+)\s*\{/.exec(lineas[i]);
    if (!modelo && !enumeracion) {
      continue;
    }

    // Los comentarios `///` de arriba del bloque: su primera oracion sirve de descripcion de respaldo.
    const comentarios: string[] = [];
    for (let j = i - 1; j >= 0 && lineas[j].trim().startsWith("///"); j -= 1) {
      comentarios.unshift(lineas[j].trim().replace(/^\/\/\/\s?/, ""));
    }

    const cuerpo: string[] = [];
    for (let k = i + 1; k < lineas.length && !lineas[k].startsWith("}"); k += 1) {
      const limpia = lineas[k].trim();
      if (limpia && !limpia.startsWith("//") && !limpia.startsWith("@@")) {
        cuerpo.push(limpia);
      }
    }

    if (enumeracion) {
      enums[enumeracion[1]] = cuerpo.map((linea) => linea.split(/\s+/)[0]);
      continue;
    }

    const texto = comentarios.join(" ").trim();
    modelos.push({
      nombre: modelo![1],
      comentario: texto ? texto.split(/(?<=\.)\s/)[0] : null,
      campos: cuerpo.map((linea) => {
        const [nombre, tipoCrudo = ""] = linea.split(/\s+/);
        return { nombre, tipo: tipoCrudo.replace(/[?[\]]/g, ""), lista: tipoCrudo.endsWith("[]") };
      }),
    });
  }

  return { modelos, enums };
}

async function modeloDeDatos(entidadesDescritas: Map<string, string>) {
  const esquema = await readFile(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
  const { modelos, enums } = leerModelosYEnums(esquema);
  const nombres = new Set(modelos.map((modelo) => modelo.nombre));

  return {
    fuente: `${FUENTE_VIVO} (prisma/schema.prisma) + descripciones del ${FUENTE_ARCHIVO}`,
    total_de_entidades: modelos.length,
    entidades: modelos.map((modelo) => {
      const relaciones = modelo.campos
        .filter((campo) => nombres.has(campo.tipo))
        .map((campo) => `${campo.nombre} -> ${campo.tipo} (${campo.lista ? "varios" : "uno"})`);
      return {
        nombre: modelo.nombre,
        que_es:
          entidadesDescritas.get(modelo.nombre) ??
          (modelo.comentario ? `${modelo.comentario} (del comentario del esquema)` : "(sin descripcion)"),
        // Workspace cuelga de casi todo: sin tope, una sola entidad ocuparia media respuesta.
        se_relaciona_con: relaciones.length > 12 ? [...relaciones.slice(0, 12), `y ${relaciones.length - 12} mas`] : relaciones,
      };
    }),
    enums,
    ...cruzar(
      modelos.map((modelo) => modelo.nombre),
      entidadesDescritas,
    ),
  };
}

// ── Lo que corre ──────────────────────────────────────────────────────────────────────────────

async function versiones() {
  const paquete = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const todas = { ...paquete.devDependencies, ...paquete.dependencies };
  const de = (nombre: string) => todas[nombre] ?? null;
  return {
    next: de("next"),
    react: de("react"),
    typescript: de("typescript"),
    tailwindcss: de("tailwindcss"),
    prisma: de("prisma"),
    prisma_client: de("@prisma/client"),
    next_auth: de("next-auth"),
    base_ui: de("@base-ui/react"),
    node_del_servidor: process.version,
  };
}

/**
 * La version de Postgres que corre (SHOW server_version, solo lectura) contra la que esperan las pruebas
 * (src/lib/postgres-produccion.json, que usa scripts/check-sql-version-postgres.mjs). Si las mayores no
 * coinciden, avisa: las pruebas estarian dejando pasar (o frenando) SQL de otra version.
 */
async function versionDePostgres() {
  const filas = await prisma.$queryRawUnsafe<{ server_version: string }[]>("SHOW server_version");
  const enVivo = filas[0]?.server_version;
  if (!enVivo) throw new Error("SHOW server_version no devolvio nada");
  const mayorEnVivo = Number.parseInt(enVivo, 10);
  const esperada = postgresDeProduccion.mayor;
  return {
    produccion_en_vivo: enVivo,
    pruebas_esperan: esperada,
    ...(postgresDeProduccion.provisional ? { provisional: "la version de src/lib/postgres-produccion.json es provisional: no se leyo de produccion" } : {}),
    ...(mayorEnVivo !== esperada
      ? {
          aviso: `DIFERENCIA: produccion corre Postgres ${Number.isNaN(mayorEnVivo) ? enVivo : mayorEnVivo} y las pruebas esperan ${esperada}; actualizar src/lib/postgres-produccion.json`,
        }
      : {}),
  };
}

/** Las pantallas que existen: las rutas del build en produccion, src/app en desarrollo. */
async function pantallas(): Promise<string[]> {
  const candidatas = [
    path.join(process.cwd(), ".next", "server", "app", "cliente"),
    path.join(process.cwd(), "src", "app", "cliente"),
  ];
  for (const carpeta of candidatas) {
    try {
      const entradas = await readdir(carpeta, { withFileTypes: true });
      const dirs = entradas
        .filter((entrada) => entrada.isDirectory() && !entrada.name.startsWith("_") && !entrada.name.startsWith("("))
        .map((entrada) => entrada.name);
      // Una carpeta sin ninguna pagina adentro no es una pantalla (paso con una vacia).
      const conPagina: string[] = [];
      for (const dir of dirs) {
        const adentro = await readdir(path.join(carpeta, dir), { recursive: true }).catch(() => [] as string[]);
        if (adentro.some((archivo) => /(^|[\\/])page\.(js|tsx|ts)$/.test(String(archivo)))) {
          conPagina.push(dir);
        }
      }
      if (conPagina.length > 0) {
        return conPagina.sort();
      }
    } catch {
      // Se prueba la siguiente.
    }
  }
  throw new Error("no se encontraron las rutas del build ni src/app");
}

/** Lo que el arranque del contenedor hace de verdad, leido del script. */
async function arranqueDelContenedor() {
  const script = await readFile(path.join(process.cwd(), "docker", "entrypoint.sh"), "utf8");
  const conSetEu = /^\s*set\s+-[a-z]*e[a-z]*u|^\s*set\s+-[a-z]*u[a-z]*e/m.test(script);
  const posMigracion = script.indexOf("prisma migrate deploy");
  const posArranque = script.search(/npm (run )?start/);
  const migraAntes = posMigracion >= 0 && posArranque >= 0 && posMigracion < posArranque;
  return {
    archivo: "docker/entrypoint.sh",
    corre_migraciones_al_arrancar: posMigracion >= 0,
    migra_antes_de_arrancar_el_servidor: migraAntes,
    corta_ante_cualquier_error_set_eu: conSetEu,
    conclusion:
      conSetEu && migraAntes
        ? "Una migracion que falla impide que el servidor arranque: la app queda caida hasta corregirla."
        : "El arranque no coincide con lo esperado: revisar docker/entrypoint.sh.",
  };
}

type MetadataDeLinea = {
  gateway?: { kind?: unknown };
  agenteV3?: unknown;
  collaboratorIds?: unknown;
  monitorIds?: unknown;
  pausedAssignmentIds?: unknown;
};

function cuantos(valor: unknown) {
  return Array.isArray(valor) ? valor.length : 0;
}

async function lineasYAgentes(workspaceId: string) {
  const [canales, agentes, libro] = await Promise.all([
    prisma.whatsAppChannel.findMany({
      where: { workspaceId },
      orderBy: { name: "asc" },
      select: {
        name: true,
        purpose: true,
        provider: true,
        status: true,
        metadata: true,
        agent: { select: { name: true, agentType: true, status: true, isActive: true } },
      },
    }),
    prisma.agent.findMany({
      where: { workspaceId },
      orderBy: { name: "asc" },
      select: { name: true, agentType: true, status: true, isActive: true, graph: true },
    }),
    leerLibro(workspaceId),
  ]);

  const lineas = canales.map((canal) => {
    const metadata = (canal.metadata && typeof canal.metadata === "object" ? canal.metadata : {}) as MetadataDeLinea;
    const gateway = typeof metadata.gateway?.kind === "string" ? metadata.gateway.kind : canal.provider;
    const atiende =
      metadata.agenteV3 === true
        ? "Agente V3 (libro de reglas)"
        : canal.agent
          ? `${canal.agent.name} (${canal.agent.agentType}, ${canal.agent.status}${canal.agent.isActive ? "" : ", inactivo"})`
          : "sin agente: la atienden solo personas";
    return {
      linea: canal.name,
      tipo: canal.purpose === "ADMIN" ? "administrativa (no alimenta el CRM)" : "de ventas",
      gateway,
      estado_de_conexion: canal.status,
      atiende,
      colaboradoras: cuantos(metadata.collaboratorIds) || "abierta a todo el equipo",
      fuera_del_reparto: cuantos(metadata.pausedAssignmentIds),
      monitoras: cuantos(metadata.monitorIds),
    };
  });

  const reglas = libro.reglas ?? [];
  const porDisparador: Record<string, number> = {};
  for (const regla of reglas.filter((regla) => regla.activa)) {
    porDisparador[regla.cuando.tipo] = (porDisparador[regla.cuando.tipo] ?? 0) + 1;
  }

  return {
    lineas,
    agentes_v1_v2: agentes.map((agente) => ({
      nombre: agente.name,
      tipo: agente.agentType,
      estado: agente.status,
      activo: agente.isActive,
      tiene_diagrama: agente.graph !== null,
    })),
    libro_v3: {
      version: libro.version ?? null,
      reglas: reglas.length,
      activas: reglas.filter((regla) => regla.activa).length,
      activas_por_disparador: porDisparador,
    },
    reglas_sin_respuesta_activas: reglas.filter((regla) => regla.activa && regla.cuando.tipo === "sin_respuesta").length,
    hay_lineas_con_v3: lineas.some((linea) => linea.atiende.startsWith("Agente V3")),
  };
}

async function bandera(clave: string) {
  const fila = await prisma.appSetting.findUnique({ where: { key: clave }, select: { value: true } });
  return fila?.value ?? null;
}

/** El rescate de una sola vez del 22-11-2026: si ya corrió y qué hizo (la marca en AppSetting). */
async function estadoDelRescateNuevoSinAsesora(): Promise<string> {
  try {
    const marca = await bandera("rescate:nuevo-sin-asesora:2026-11-22");
    if (!marca) return "pendiente: corre una sola vez en la próxima vuelta del reloj de cada minuto";
    const valor = JSON.parse(marca) as { termino?: string; asignados?: number; porAsesora?: Record<string, number> };
    if (!valor.termino) return "empezó y no terminó (ver los registros del servidor)";
    const reparto = Object.entries(valor.porAsesora ?? {}).map(([quien, cuantos]) => `${quien} ${cuantos}`).join(", ");
    return `ya corrió (${valor.termino}): ${valor.asignados ?? 0} chats asignados${reparto ? ` (${reparto})` : ""}; no vuelve a correr`;
  } catch {
    return "no se pudo leer";
  }
}

/** La demora de la asesora (aviso a los 5 min y reasignación a los 10). Sin fila o JSON roto = apagada. */
async function estadoDeLaDemoraDeAsesora(workspaceId: string) {
  const config = leerConfigDemoraDeTexto(await bandera(`${PREFIJO_CONFIG_DEMORA}${workspaceId}`));
  return config.activo
    ? `activa: push a la asesora si su chat de ventas lleva ${config.minutosAviso} min sin respuesta humana y, a los ${config.minutosReasignar} min, el chat pasa a una asesora activa (una vez por espera; sin activa, aviso al dueño) (de 7:00 a 23:00); no le escribe al cliente`
    : `apagada (${PREFIJO_CONFIG_DEMORA}<negocio> sin "activo": true)`;
}

/**
 * La red de mensajes indescifrables de WAHA: el modo, cuántos LID de prueba hay, el último latido del
 * vigilante y lo que pasó en las últimas 24 h (cuántos llegaron, se perdieron o quedaron en sombra).
 */
async function estadoDeMensajesIndescifrables(workspaceId: string) {
  const [modoCrudo, lidsDePrueba, latido, ultimas24h] = await Promise.all([
    bandera(`mensajes-indescifrables:modo:${workspaceId}`),
    bandera(`mensajes-indescifrables:lids-prueba:${workspaceId}`),
    bandera("mensajes-indescifrables:latido"),
    prisma.mensajeIndescifrable.groupBy({
      by: ["estado"],
      where: { workspaceId, creadoEn: { gte: new Date(Date.now() - 86_400_000) } },
      _count: { _all: true },
    }),
  ]);
  const modo = (modoCrudo ?? "").trim().toUpperCase();
  const prueba = (lidsDePrueba ?? "").split(/[\s,;]+/).filter(Boolean).length;
  const conteo = ultimas24h.map((fila) => `${fila.estado} ${fila._count._all}`).join(", ") || "ninguno";
  const estado = ["SOMBRA", "PRUEBA", "ACTIVO"].includes(modo)
    ? `${modo === "SOMBRA" ? "en sombra: revisa a los 2 min pero no toca chats ni avisa" : modo === "PRUEBA" ? `en prueba: actúa solo con ${prueba} LID de prueba` : "ACTIVA: chat con nota, reparto, alerta y WhatsApp agrupado a Alexander"}`
    : "apagada (mensajes-indescifrables:modo:<negocio> sin SOMBRA, PRUEBA ni ACTIVO)";
  return `${estado}; último latido del vigilante: ${latido ?? "nunca"}; últimas 24 h: ${conteo}`;
}

/**
 * El recibo de caja por WhatsApp (Gestión → línea Admin): el modo, si hay teléfono de prueba (sin
 * mostrarlo), cuántos salieron hoy (día de Bogotá) y el último, leído de `recibo-caja:enviado:<negocio>:*`.
 */
async function estadoDelReciboDeCaja(workspaceId: string) {
  const [modo, telefono, marcas] = await Promise.all([
    bandera(claveModoDelRecibo(workspaceId)),
    bandera(claveTelefonoDePrueba(workspaceId)),
    prisma.appSetting.findMany({ where: { key: { startsWith: prefijoReciboEnviado(workspaceId) } }, select: { value: true } }),
  ]);
  const actual = modoDelRecibo(modo);
  const resumen = resumenDeEnvios(marcas.map((marca) => marca.value), new Date());
  const envios = `; ${resumen.enviadosHoy} enviados hoy${resumen.ultimo ? `; último: ${resumen.ultimo.fecha} (${resumen.ultimo.modo})` : "; ninguno enviado todavía"}`;
  if (actual === "APAGADO") {
    return `APAGADO (recibo-caja:modo:<negocio> sin guardar o distinto de PRUEBA/ACTIVO): Gestión recibe 'apagado' y no sale nada${envios}`;
  }
  if (actual === "PRUEBA") {
    return telefonoParaWhatsApp(telefono)
      ? `PRUEBA: cada recibo le llega solo al teléfono de prueba por la línea Admin, nunca al cliente, y no se marca a nadie${envios}`
      : `PRUEBA sin teléfono de prueba guardado (recibo-caja:telefono-prueba:<negocio>): no sale nada y Gestión recibe 'fallo'${envios}`;
  }
  return `ACTIVO: cada abono de Gestión le manda al cliente su recibo de caja en PDF por la línea Admin y lo deja con la etiqueta Cliente y en GANADO${envios}`;
}

/**
 * El aviso de pago a proveedora por WhatsApp (Gestión → línea Admin): el modo, si hay teléfono de prueba
 * (sin mostrarlo), cuántos salieron hoy (día de Bogotá) y el último, leído de `pago-proveedora:enviado:<negocio>:*`.
 */
async function estadoDelPagoAProveedora(workspaceId: string) {
  const [modo, telefono, marcas] = await Promise.all([
    bandera(claveModoDelPago(workspaceId)),
    bandera(claveTelefonoDePruebaDelPago(workspaceId)),
    prisma.appSetting.findMany({ where: { key: { startsWith: prefijoPagoEnviado(workspaceId) } }, select: { value: true } }),
  ]);
  const actual = modoDelPago(modo);
  const resumen = resumenDeEnvios(marcas.map((marca) => marca.value), new Date());
  const envios = `; ${resumen.enviadosHoy} avisos enviados hoy${resumen.ultimo ? `; último: ${resumen.ultimo.fecha} (${resumen.ultimo.modo})` : "; ninguno enviado todavía"}`;
  if (actual === "APAGADO") {
    return `APAGADO (pago-proveedora:modo:<negocio> sin guardar o distinto de PRUEBA/ACTIVO): Gestión recibe 'apagado' y no sale nada${envios}`;
  }
  if (actual === "PRUEBA") {
    return telefonoParaWhatsApp(telefono)
      ? `PRUEBA: cada aviso le llega solo al teléfono de prueba por la línea Admin, nunca a la proveedora${envios}`
      : `PRUEBA sin teléfono de prueba guardado (pago-proveedora:telefono-prueba:<negocio>): no sale nada y Gestión recibe 'fallo'${envios}`;
  }
  return `ACTIVO: cada pago a proveedora con comprobante le manda a la proveedora el aviso con el comprobante por la línea Admin${envios}`;
}

/** El coach de ventas: si corre solo cada noche y de cuando es el ultimo informe. */
async function estadoDelCoach(workspaceId: string) {
  const [bandera, ultimo] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: `coach:activo:${workspaceId}` }, select: { value: true } }),
    prisma.coachInforme.findFirst({
      where: { workspaceId, estado: "LISTO" },
      orderBy: { fecha: "desc" },
      select: { fecha: true },
    }),
  ]);
  const cuando = ultimo ? `; ultimo informe del ${ultimo.fecha.toISOString().slice(0, 10)}` : "; sin informes";
  return `${bandera?.value === "1" ? "activa: cada noche a las 11:30 p. m." : "apagada (solo con Generar ahora)"}${cuando}`;
}

/** El Coach con Opus (aizen1): si el interruptor está prendido, la última revisión y el último día saltado. */
async function estadoDelCoachOpus(workspaceId: string) {
  const [activo, ultima, saltados] = await Promise.all([
    coachOpusActivo(workspaceId),
    prisma.coachRevision.findFirst({ where: { workspaceId }, orderBy: { fecha: "desc" }, select: { fecha: true } }),
    diasSaltados(workspaceId),
  ]);
  const revision = ultima ? `; última revisión del ${ultima.fecha}` : "; sin revisiones";
  const saltado = saltados[0] ? `; último día saltado: ${saltados[0].fecha} (${saltados[0].motivo})` : "";
  return `${activo ? "activa: Opus revisa los chats cada noche desde aizen1" : "apagada (coach-opus:<negocio> distinto de 1)"}${revision}${saltado}`;
}

/** La cola de las reuniones: si tiene clave de OpenAI y cuántas esperan o fallaron en este negocio. */
async function estadoDeLasReuniones(workspaceId: string) {
  const [enCola, conError] = await Promise.all([
    prisma.reunion.count({ where: { workspaceId, estado: { in: ["EN_COLA", "TRANSCRIBIENDO", "HACIENDO_ACTA"] } } }),
    prisma.reunion.count({ where: { workspaceId, estado: "ERROR" } }),
  ]);
  const cola = `${enCola} en cola${conError ? `, ${conError} en Error` : ""}`;
  return process.env.OPENAI_API_KEY?.trim() ? `activa: ${cola}` : `en pausa: falta la clave de OpenAI (${cola})`;
}

/** Tablero IA: si la aprobación automática de tareas de bajo riesgo está prendida y cuántas esperan por riesgo. */
async function estadoDeLaAprobacionAutomatica(workspaceId: string) {
  const [prendida, bajoPorAprobar] = await Promise.all([
    aprobacionAutomaticaPrendida(workspaceId),
    prisma.tarjetaTablero.count({
      where: { estado: "POR_APROBAR", riesgo: "BAJO", repo: { not: null }, borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) },
    }),
  ]);
  return prendida
    ? `PRENDIDA: las tareas de riesgo BAJO se aprueban solas (tarea y plan)${bajoPorAprobar ? `; ${bajoPorAprobar} BAJO esperando que el reloj las apruebe` : ""}`
    : "APAGADA: todo vuelve a pedir la aprobación del dueño";
}

/** Tablero IA: si "Aprobar tareas solo" (regla del dueño 25-oct) está prendido y cuántas tareas con repo esperan su sí. */
async function estadoDeAprobarTareasSolo(workspaceId: string) {
  const [prendido, esperando] = await Promise.all([
    aprobarTareasSoloPrendido(workspaceId),
    prisma.tarjetaTablero.count({ where: { estado: "POR_APROBAR", repo: { not: null }, borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) } }),
  ]);
  return prendido
    ? `PRENDIDA: toda tarea con repo arranca sola; solo espera el sí del dueño la que toca dinero de Gestión o gasto en Meta Ads (${esperando} en POR_APROBAR ahora)`
    : `APAGADA: solo las de riesgo BAJO se aprueban solas, lo demás espera el sí del dueño (${esperando} en POR_APROBAR ahora)`;
}

/** Tablero IA: si "Features solas" (24-nov-2026) está prendido y si el CRM ya sabe cuál es el Área Features. */
async function estadoDeFeaturesSolas(workspaceId: string) {
  const [prendido, area] = await Promise.all([featuresSolasPrendido(workspaceId), leerAreaFeatures(workspaceId)]);
  if (!prendido) return "APAGADA: interruptor tablero:features-solas:<negocio> en false; las tarjetas de Features esperan que alguien les ponga tipo Tarea y repo";
  return area
    ? "PRENDIDA: cada minuto pasa a Tarea las Ideas de Features, les pone el repo por el texto (o las parte en dos, o pregunta en Alertas) y las manda a la aprobación de siempre"
    : "PRENDIDA, pero sin el id del Área Features: el Coordinador todavía no lo mandó en su latido, así que no hace nada";
}

/** Tablero IA: si "Aprobar planes solo" (regla del dueño 24-oct) está prendido y cuántos planes esperan su sí. */
async function estadoDeAprobarPlanesSolo(workspaceId: string) {
  const [prendido, esperando] = await Promise.all([
    aprobarPlanesSoloPrendido(workspaceId),
    prisma.tarjetaTablero.count({ where: { estado: "PLAN_LISTO", repo: { not: null }, borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) } }),
  ]);
  return prendido
    ? `PRENDIDA: aprobada la tarea, el plan pasa solo a construir; solo espera el sí del dueño el plan que toca dinero de Gestión o gasto en Meta Ads (${esperando} en PLAN_LISTO ahora)`
    : `APAGADA: todos los planes piden el sí del dueño (${esperando} en PLAN_LISTO ahora)`;
}

/** Tablero IA: el resumen del día (resumen-diario.ts): por WhatsApp una vez al día desde el 30-oct-2026, con link desde el 6-nov. */
async function estadoDelResumenDiario() {
  return "sale por WhatsApp al dueño una vez al día, entre las 6 y las 9 p. m. de Bogotá, por la línea Admin (interruptor tablero:resumen-diario:activo:<negocio>), con hasta 7 líneas: qué se arregló, qué falló, qué está pendiente, los cupos y, desde el 6-nov-2026, al final el link a la pestaña \"Trabajos terminados\" filtrada por ese día (es lo único que le llega de lo terminado: ya no hay WhatsApp por cada tarea). La caja \"Resumen de hoy\" del tablero muestra el mismo texto, sin el link. Un día sin movimiento no manda nada";
}

/** Tablero IA: los avisos de WhatsApp al dueño (solo Sistemas detenido o que lo necesita): interruptor, número y último aviso. */
async function estadoDeAvisosAlDueno(workspaceId: string) {
  const [prendido, telefono, estado, aprobaciones] = await Promise.all([
    avisosPrendidos(workspaceId),
    telefonoGuardado(workspaceId),
    leerEstadoDeAvisos(workspaceId),
    avisosDeAprobacionPrendidos(workspaceId),
  ]);
  const ultimo = estado.historial[0];
  // Avisos de aprobación (23-nov-2026): sin la fila en "true" no salen por WhatsApp.
  const deAprobacion = aprobaciones
    ? "; avisos de aprobación (lo que espera el sí del dueño) PRENDIDOS: también salen por WhatsApp"
    : '; avisos de aprobación (lo que espera el sí del dueño) APAGADOS: quedan solo en Alertas y en el tablero, sin WhatsApp (se prenden con la fila tablero:avisos-dueno:aprobaciones:<negocio> = "true")';
  const cola = `${deAprobacion}${ultimo ? `; último: ${ultimo.tipo} del ${ultimo.cuando.slice(0, 16).replace("T", " ")} UTC, ${ultimo.salio ? "salió" : (ultimo.motivo ?? "no salió")}` : "; todavía no ha salido ninguno"}`;
  if (!prendido) return `APAGADA: interruptor apagado en Mi empresa → Claude, no sale nada${cola}`;
  if (!telefono) return `PRENDIDA pero SIN NÚMERO: falta guardar el número del dueño en Mi empresa → Claude, así que nada sale${cola}`;
  return `PRENDIDA: el reloj revisa cada minuto y avisa por la línea Admin solo si el Coordinador se cae, se queda sin trabajo, una tarjeta se traba o algo necesita al dueño (o Claude se agota)${cola}`;
}

/** Tablero IA (9-dic-2026): el vigilante de la fila: interruptor general de avisos, número, desde cuándo cuenta, si dejó la señal y el último aviso. */
async function estadoDelVigilanteDeLaFila(workspaceId: string) {
  const [prendido, telefono, estado] = await Promise.all([avisosPrendidos(workspaceId), telefonoGuardado(workspaceId), leerEstadoDelVigilante(workspaceId)]);
  const cola = estado.sinArrancarDesde
    ? `; ahora cuenta desde ${estado.sinArrancarDesde.slice(0, 16).replace("T", " ")} UTC (hay tomables, puesto libre y nada arranca)${estado.recuperadoEn ? `, ya dejó la señal «recupérate» a las ${estado.recuperadoEn.slice(11, 16)} UTC` : ""}`
    : "; ahora no se da la situación (nada que vigilar)";
  const ultimo = estado.avisadoEn ? `; último WhatsApp ${estado.avisadoEn.slice(0, 16).replace("T", " ")} UTC` : "; todavía no ha mandado ningún WhatsApp";
  const regla = "activa (corre siempre cada minuto): con tareas tomables (sin contar las que esperan respuesta), un puesto libre y sin límite de uso, si a los 15 min nada arrancó suelta los candados sin latido y deja la señal «recupérate» para el Coordinador; si a los 30 min sigue igual, WhatsApp al dueño con el motivo exacto (máx. 1 cada 2 h; de 9 p. m. a 7 a. m. espera hasta las 7). No reinicia el PC: solo avisa";
  if (!prendido) return `${regla}; el WhatsApp NO sale: interruptor general de avisos apagado${cola}${ultimo}`;
  if (!telefono) return `${regla}; el WhatsApp NO sale: falta el número del dueño${cola}${ultimo}`;
  return `${regla}${cola}${ultimo}`;
}

/** Tablero IA (8-dic-2026): la pregunta antes de planear y su recordatorio: interruptor, número, cuántas lleva y el último envío. */
async function estadoDeAvisosDeLaFila(workspaceId: string) {
  const [prendido, telefono, guardado] = await Promise.all([avisosPrendidos(workspaceId), telefonoGuardado(workspaceId), leerAvisosDeLaFila(workspaceId)]);
  const ultimo = guardado.ultimo;
  const cola = `; ${Object.keys(guardado.tarjetas).length} tarjeta(s) avisada(s) que siguen esperando${ultimo ? `; último: ${ultimo.cuando.slice(0, 16).replace("T", " ")} UTC, ${ultimo.salio ? "salió" : `no salió (${ultimo.motivo ?? "?"})`}` : "; todavía no ha salido ninguno"}`;
  if (!prendido) return `APAGADA: interruptor general de avisos apagado en Mi empresa → Claude, no sale nada${cola}`;
  if (!telefono) return `PRENDIDA pero SIN NÚMERO: falta el número del dueño en Mi empresa → Claude, así que nada sale${cola}`;
  return `PRENDIDA: al llegar una pregunta antes de planear le manda al dueño por la línea Admin el T-n, el título, la pregunta completa y cómo responder (también de noche); la recuerda cada 2 h mientras no responda (de 9 p. m. a 7 a. m. solo la pregunta nueva). Una de caso raro o de la clienta con más de 12 h sin respuesta deja de esperar; las de plata y política siguen esperando sin límite. Desde el 9-dic-2026 la fila quieta ya no avisa a la hora: la vigila el vigilante de la fila${cola}`;
}

/** Avisos por WhatsApp al equipo por las tarjetas del Tablero IA: interruptor general, último aviso enviado y último que no salió. */
async function estadoDeAvisosAlEquipo(workspaceId: string) {
  const { activo, ultimo, ultimoFallido } = await resumenDeAvisosAlEquipo(workspaceId);
  const cola = ultimo?.enviadoEn
    ? `; último aviso enviado: ${ultimo.motivo.split(":")[0]} del ${ultimo.enviadoEn.toISOString().slice(0, 16).replace("T", " ")} UTC`
    : "; todavía no ha salido ninguno";
  const fallo = ultimoFallido ? `; último que no salió (${ultimoFallido.motivo.split(":")[0]}): ${ultimoFallido.detalle ?? "sin detalle"}` : "";
  return activo
    ? `PRENDIDA: el reloj revisa cada minuto y avisa por la línea Admin solo a personas activas del equipo con número en Mi empresa → Equipo (tarea asignada, urgente, el Coordinador necesita algo, recordatorio a las 24 h)${cola}${fallo}`
    : `APAGADA: interruptor tablero:avisos-equipo:<negocio> apagado (empieza apagado), no sale nada${cola}${fallo}`;
}

/** Aviso de listo o de problema a quien pidió el arreglo (parte 2): interruptor, avisos pendientes y el último enviado. */
async function estadoDeAvisoAlQuePidio(workspaceId: string) {
  const { activo, pendientes, ultimo } = await resumenDeAvisoAlQuePidio(workspaceId);
  const cola = `; ${pendientes} aviso(s) pendiente(s)${ultimo?.enviadoEn ? `; último enviado: ${ultimo.motivo} del ${ultimo.enviadoEn.toISOString().slice(0, 16).replace("T", " ")} UTC` : "; todavía no ha salido ninguno"}`;
  return activo
    ? `PRENDIDA: el reloj revisa cada minuto y, cuando una tarjeta pedida por alguien queda lista en producción (o tiene un problema), se lo avisa por la línea Admin a esa persona (solo a personas activas del Equipo con número; AGENTE y ALEXANDER van al número de Alexander), con recordatorios a las 24 h y 72 h y silencio de 9 p. m. a 7 a. m.${cola}`
    : `APAGADA: interruptor tablero:aviso-al-que-pidio:<negocio> apagado (empieza apagado), no sale nada${cola}`;
}

/** Aviso de cada tarea terminada (sin WhatsApp desde el 6-nov-2026): interruptores, último WhatsApp que salió y FALLIDO viejos. */
/** La alarma de cupos sin usar (31-oct-2026): la manda el Coordinador y el CRM la pasa solo al WhatsApp de Emanuel. */
async function estadoDeLaAlarmaDeCupos(workspaceId: string) {
  const [general, sistemas, telefono] = await Promise.all([avisosPrendidos(workspaceId), sistemasPrendido(workspaceId), telefonoDeSistemasGuardado(workspaceId)]);
  const que = "el Coordinador avisa una vez cuando lleva 10 min con tarjetas en fila y puestos libres sin usar (no cuenta la pausa por uso ni el PC en rojo)";
  if (!general) return `APAGADA: el interruptor general de avisos (Mi empresa → Claude) está apagado; ${que}, pero no sale nada`;
  if (!sistemas || !telefono) return `PRENDIDA, queda solo en alertas: ${que}; Emanuel no la recibe porque ${!sistemas ? "su interruptor está apagado" : "no tiene el WhatsApp de Sistemas guardado"} (nunca va al dueño)`;
  return `PRENDIDA: ${que}; sale al WhatsApp de Emanuel (…${telefono.slice(-4)}) por la línea Admin, uno cada 3 horas como mucho y con el silencio de 9 p. m. a 7 a. m.`;
}

async function estadoDelAvisoDeMeta(workspaceId: string) {
  const [meta, estado, general] = await Promise.all([leerMetaTrabajando(workspaceId), leerEstadoDeMeta(workspaceId), avisosPrendidos(workspaceId)]);
  const desde = estado.bajoMetaDesde ? horaDeBogotaTexto(estado.bajoMetaDesde) : null;
  const como = desde ? `por debajo desde las ${desde}` : "cumplida";
  const que = "a los 15 min por debajo deja una alerta y, sin \"solo urgentes\", un WhatsApp al dueño (el mismo motivo una vez por hora; nunca de 9 p. m. a 7 a. m.)";
  return `${general ? "PRENDIDA" : "APAGADA (interruptor general de avisos apagado)"}: meta ${meta} trabajando a la vez, ${como}; ${que}`;
}

async function estadoDeAvisosDeTerminadas(workspaceId: string) {
  const donde = { workspaceId, motivo: MOTIVO_TERMINADA };
  const [general, propio, ultimo, fallidos] = await Promise.all([
    avisosPrendidos(workspaceId),
    terminadasPrendidas(workspaceId),
    prisma.avisoTarjetaEquipo.findFirst({ where: { ...donde, estado: "ENVIADO" }, orderBy: { enviadoEn: "desc" }, select: { enviadoEn: true, detalle: true } }),
    prisma.avisoTarjetaEquipo.count({ where: { ...donde, estado: "FALLIDO" } }),
  ]);
  const cola = ultimo?.enviadoEn
    ? `; último WhatsApp que salió (antes del 6-nov-2026): ${ultimo.enviadoEn.toISOString().slice(0, 16).replace("T", " ")} UTC`
    : "";
  const fallo = fallidos ? `; ${fallidos} quedaron FALLIDO antes del 6-nov-2026` : "";
  const sinWhatsApp = "ya NO manda WhatsApp (decisión del dueño, 6-nov-2026): lo terminado le llega solo en el resumen de las 6 p. m., con el link a la lista de ese día";
  if (!general) return `APAGADA: el interruptor general de avisos al dueño está apagado (Mi empresa → Claude), no deja alertas; ${sinWhatsApp}${cola}${fallo}`;
  if (!propio) return `APAGADA: interruptor tablero:avisos-dueno:terminadas:<negocio> en false, no deja alertas; ${sinWhatsApp}${cola}${fallo}`;
  return `PRENDIDA, solo en la campanita: el reloj revisa cada minuto y deja una alerta BAJA en /cliente/alertas cuando el Coordinador deja una tarjeta en HECHO; ${sinWhatsApp}${cola}${fallo}`;
}

/** Agente de Ventas: el interruptor y cuándo se guardó el último resumen (corre en aizen1). */
async function estadoDelAgenteDeVentas(workspaceId: string) {
  const [activo, ultimos] = await Promise.all([agenteActivo("ventas", workspaceId), leerUltimosResumenes(workspaceId, "ventas", 1)]);
  const ultimo = ultimos[0];
  const resumen = ultimo ? `último resumen del ${ultimo.fecha}${ultimo.esPrueba ? " (prueba)" : ""}` : "todavía no ha guardado ningún resumen";
  return activo
    ? `ACTIVA: interruptor prendido, manda WhatsApp internos desde la línea Admin; ${resumen}`
    : `apagada: interruptor apagado, solo genera el resumen y no manda nada; ${resumen}`;
}

/** Agente de Marketing: el interruptor (si su línea va en el mensaje de las 7:30) y cuándo se guardó el último resumen. */
async function estadoDelAgenteDeMarketing(workspaceId: string) {
  const [activo, ultimos] = await Promise.all([agenteActivo("marketing", workspaceId), leerUltimosResumenes(workspaceId, "marketing", 1)]);
  const ultimo = ultimos[0];
  const resumen = ultimo ? `último resumen del ${ultimo.fecha}${ultimo.esPrueba ? " (prueba)" : ""}` : "todavía no ha guardado ningún resumen";
  return activo
    ? `ACTIVA: interruptor prendido, su línea va en el mensaje de las 7:30 a Alexander; solo lee Meta Ads; ${resumen}`
    : `apagada: interruptor apagado, solo genera el resumen y su línea NO va en el mensaje de las 7:30; ${resumen}`;
}

/** Agente de Seguimiento: el interruptor y cuántos seguimientos salieron hoy (parte 2: aún no manda nada). */
async function estadoDelAgenteDeSeguimiento(workspaceId: string) {
  const [activo, salieronHoy] = await Promise.all([
    agenteDeSeguimientoActivo(workspaceId),
    prisma.seguimientoDelAgente.count({ where: { workspaceId, fecha: hoyEnBogota(), estado: "ENVIADO" } }),
  ]);
  return activo
    ? `PRENDIDO: interruptor prendido; hoy salieron ${salieronHoy} seguimientos (los envíos llegan en una parte posterior: hoy el agente solo lee)`
    : `apagado: interruptor apagado; hoy salieron ${salieronHoy} seguimientos`;
}

/** Agente de Sistemas: el interruptor (si su línea va en el mensaje de las 7:30 y si crea tarjetas de arreglo) y cuándo se guardó el último resumen. */
async function estadoDelAgenteDeSistemas(workspaceId: string) {
  const [activo, ultimos] = await Promise.all([agenteActivo("sistemas", workspaceId), leerUltimosResumenes(workspaceId, "sistemas", 1)]);
  const ultimo = ultimos[0];
  const resumen = ultimo ? `último resumen del ${ultimo.fecha}${ultimo.esPrueba ? " (prueba)" : ""}` : "todavía no ha guardado ningún resumen";
  return activo
    ? `ACTIVA: interruptor prendido, su línea va en el mensaje de las 7:30 a Alexander y crea tarjetas de arreglo POR_APROBAR; solo lee producción; ${resumen}`
    : `apagada: interruptor apagado, solo genera el resumen; su línea NO va en el mensaje de las 7:30 y no crea tarjetas; ${resumen}`;
}

/** Tablero IA: la recogida diaria de errores viejos (26-oct-2026): cuántas tarjetas hay en ERROR y cuántas dejaron una línea para el dueño. */
async function estadoDeRecogerErrores(workspaceId: string) {
  const enError = await prisma.tarjetaTablero.findMany({
    where: { estado: "ERROR", repo: { not: null }, borradoEn: null, tablero: await dondeTableroVivo({ workspaceId }) },
    select: { resultado: true },
  });
  const conLinea = enError.filter((tarjeta) => recogidaDelResultado(tarjeta.resultado).linea).length;
  return `activa: el Coordinador la corre una vez al día (y al arrancar con este cambio); ahora hay ${enError.length} tarjeta(s) en ERROR, ${conLinea} con una línea para el dueño`;
}

/** Cerebro: si hay Google conectado y carpeta elegida, y cómo fue la última sincronización (cada hora, minuto 41). */
async function estadoDelCerebro(workspaceId: string) {
  const conexion = await prisma.cerebroConexion.findUnique({
    where: { workspaceId },
    select: { tokenCifrado: true, carpetaNombre: true, carpetaId: true, ultimaSincronizacion: true, ultimoError: true },
  });
  if (!tieneAccesoAlDrive(conexion)) return "apagada: Google Drive no está conectado (Mi empresa → Cerebro)";
  if (!conexion?.carpetaId) return "conectada a Google pero sin carpeta elegida: no sincroniza nada todavía";
  const cuando = conexion.ultimaSincronizacion ? `última sincronización buena: ${conexion.ultimaSincronizacion.toISOString().slice(0, 16).replace("T", " ")} UTC` : "todavía sin sincronizar";
  return `activa: el reloj trae el Drive (carpeta ${conexion.carpetaNombre ?? "sin nombre"}) cada hora, gana el Drive; ${cuando}${conexion.ultimoError ? `; ÚLTIMO ERROR: ${conexion.ultimoError}` : ""}`;
}

/** Origen de pauta: cuántos chats y ventas ya tienen origen guardado, y si hay llave de Meta Ads (solo lectura). */
async function estadoDeLaPauta(workspaceId: string) {
  const [origenes, ventas] = await Promise.all([
    prisma.origenDePauta.count({ where: { workspaceId } }),
    prisma.ventaDePauta.count({ where: { workspaceId } }),
  ]);
  const meta = process.env.META_ADS_ACCESS_TOKEN?.trim() && process.env.META_ADS_ACCOUNT_ID?.trim();
  return `activa: cada hora guarda el origen de ${origenes} chat(s) de anuncio y de ${ventas} venta(s); ${meta ? "Meta Ads conectado en solo lectura" : "SIN llave de Meta Ads (META_ADS_ACCESS_TOKEN y META_ADS_ACCOUNT_ID): el gasto sale no disponible y no hay nombre de campaña"}`;
}

/**
 * Avisos a Meta por la API de Conversiones (corre en la corrida diaria de pauta): el modo guardado en
 * `meta-conversiones:modo:<negocio>`, si están las tres llaves (solo los NOMBRES de las que faltan, nunca
 * sus valores) y cuántos `EventoDeConversion` hay en cada estado.
 */
async function estadoDeConversionesMeta(workspaceId: string) {
  const [modoGuardado, enviados, conError, sinMonto, ultimoEnviado, ultimoError] = await Promise.all([
    bandera(claveModoConversiones(workspaceId)),
    prisma.eventoDeConversion.count({ where: { workspaceId, estado: "ENVIADO" } }),
    prisma.eventoDeConversion.count({ where: { workspaceId, estado: "ERROR" } }),
    prisma.eventoDeConversion.count({ where: { workspaceId, estado: "SIN_MONTO" } }),
    prisma.eventoDeConversion.findFirst({
      where: { workspaceId, enviadoEn: { not: null } },
      orderBy: { enviadoEn: "desc" },
      select: { enviadoEn: true },
    }),
    prisma.eventoDeConversion.findFirst({
      where: { workspaceId, estado: "ERROR" },
      orderBy: { actualizadoEn: "desc" },
      select: { respuesta: true },
    }),
  ]);
  const faltan = faltanLlaves(process.env);
  const respuesta = ultimoError?.respuesta?.trim();
  return {
    modo: leerModo(modoGuardado),
    llaves_completas: faltan.length === 0,
    ...(faltan.length > 0 ? { llaves_que_faltan: faltan } : {}),
    enviados,
    con_error: conError,
    sin_monto: sinMonto,
    ultimo_envio: ultimoEnviado?.enviadoEn ? ultimoEnviado.enviadoEn.toISOString() : null,
    ultimo_error: respuesta ? (respuesta.length > 200 ? `${respuesta.slice(0, 200)}…` : respuesta) : null,
  };
}

/** El barrido de etapas (cada 10 minutos): prendido o no, el interruptor del Ganado y lo que hizo hoy. */
function estadoDelBarrido(etapaAuto: string | null, lectura: EstadoDeEtapaPorLectura | null): string {
  if (etapaAuto === "off") return "apagada (crm:etapa-automatica:<negocio> = off)";
  const barrido = lectura?.barrido;
  const ganado =
    barrido?.ganado_automatico_prendido === false
      ? " (APAGADO: crm:etapa-automatica:ganado:<negocio> = off)"
      : barrido?.ganado_automatico_prendido == null
        ? " (no se pudo leer su interruptor)"
        : "";
  const ia =
    barrido?.ia_prendida === false
      ? " (APAGADA: crm:etapa-automatica:barrido-ia:<negocio> = off)"
      : barrido?.ia_prendida == null
        ? " (no se pudo leer su interruptor)"
        : "";
  const numero = (n: number | null | undefined) => (n == null ? "?" : String(n));
  return (
    `activa: cada 30 minutos pone Ganado desde las ventas de Gestión${ganado} y la IA lee hasta 20 chats sin etapa por vuelta (300 al día)${ia}. ` +
    `Hoy: ${numero(barrido?.chats_leidos_por_ia_hoy)} chats leídos por la IA y ${numero(barrido?.ganados_de_gestion_hoy)} Ganado de Gestión`
  );
}

/**
 * El reparto por anuncio (Equipo → Reparto por anuncio): cuántas reglas hay y cuántas están prendidas,
 * leído de `reparto-por-anuncio:reglas:<negocio>`.
 */
async function estadoDelRepartoPorAnuncio(workspaceId: string) {
  const reglas = leerReglasDeTexto(await bandera(claveDeReglas(workspaceId)));
  const prendidas = reglas.filter((regla) => regla.activa);
  if (prendidas.length === 0) {
    return reglas.length === 0
      ? "sin reglas: todos los chats de anuncio siguen el reparto normal"
      : `apagada: ${reglas.length} reglas guardadas, ninguna prendida`;
  }
  const sinBienvenida = prendidas.filter((regla) => regla.sinBienvenida).length;
  return `activa: ${prendidas.length} reglas prendidas (${prendidas.filter((regla) => regla.tipo === "anuncio").length} por anuncio, ${prendidas.filter((regla) => regla.tipo === "campana").length} por campaña; ${sinBienvenida} sin bienvenida del bot)`;
}

/**
 * La alerta de CPU del servidor (monitoreo, parte 2): la fecha de la última foto que mandó el script del VPS y el
 * estado guardado en `servidor:alerta-cpu` (o, para el aviso "Base de datos saturada", en `servidor:alerta-cpu-base`).
 * No es de ningún negocio: se ve igual desde cualquiera.
 */
async function estadoDeLaAlertaCpu(clave: string = CLAVE_ESTADO_ALERTA_CPU) {
  const [ultima, guardado] = await Promise.all([
    prisma.metricaServidor.findFirst({ orderBy: { tomadaEn: "desc" }, select: { tomadaEn: true } }),
    bandera(clave),
  ]);
  if (!ultima) return "sin fotos: el script del servidor no ha mandado nada a /api/cron/metricas-servidor";
  const fecha = (d: Date) => (Number.isNaN(d.getTime()) ? "(fecha rota)" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC");
  const estado = leerEstadoAlertaCpu(guardado);
  const envio = estado.ultimoEnvio ? `último aviso ${fecha(new Date(estado.ultimoEnvio))}` : "nunca ha avisado";
  return `activa: última foto ${fecha(ultima.tomadaEn)}; ${estado.activa ? "alerta sonando" : "sin alerta"}, ${envio}`;
}

/**
 * El aviso "Base de datos con consultas lentas": la última lectura de pg_stat_activity, cuántas consultas de más de
 * 10 s había y el último aviso (AppSetting `servidor:consultas-lentas`). No es de ningún negocio.
 */
async function estadoDeLasConsultasLentas() {
  const estado = leerEstadoConsultasLentas(await bandera(CLAVE_CONSULTAS_LENTAS));
  if (!estado.leidaEn) return "sin lecturas: el script del servidor no ha mandado ninguna foto desde que existe esta alerta";
  const fecha = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "(fecha rota)" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  };
  const aviso = estado.ultimoAvisoEn ? `último aviso ${fecha(estado.ultimoAvisoEn)}` : "nunca ha avisado";
  return `activa: última lectura ${fecha(estado.leidaEn)}; ${estado.consultas.length} consultas de más de 10 s (${estado.rachaDeFotos} fotos seguidas); ${aviso}`;
}

/*
  Los interruptores, leídos de la fila (lo mismo que hace leerConfigDeAsignacion, sin su memoria de un
  minuto): leerConfigDeAsignacion devuelve los valores por defecto si la base falla, y aquí eso tiene que
  salir como no_se_pudo_leer, no como un estado inventado.
*/
async function estadoDelRepartoPorTurno(workspaceId: string): Promise<string | { no_se_pudo_leer: string }> {
  return seguro("reparto_por_turno", async () => {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveConfigDeAsignacion(workspaceId) }, select: { value: true } });
    const cuando = cuandoSeAsigna(leerConfigDeAsignacionDeTexto(fila?.value));
    return `activa (corre siempre); asigna ${cuando}${fila ? "" : " (valores por defecto: nunca se guardó)"}`;
  });
}

/** Recordatorios del equipo: corre siempre; cuántos hay pendientes para hoy y cuántos fallaron o quedaron sin número en 24 h. */
async function estadoDeLosRecordatoriosDelEquipo(workspaceId: string): Promise<string | { no_se_pudo_leer: string }> {
  return seguro("recordatorios_del_equipo", async () => {
    const ahora = new Date();
    // El día de Bogotá (UTC-5): desde las 00:00 de hoy hasta las 00:00 de mañana.
    const inicioDeHoy = new Date(Math.floor((ahora.getTime() - 5 * 3600000) / 86400000) * 86400000 + 5 * 3600000);
    const [pendientesHoy, conProblema] = await Promise.all([
      prisma.recordatorio.count({
        where: {
          workspaceId,
          aviso: "PENDIENTE",
          borradoEn: null,
          hechoEn: null,
          fechaHora: { gte: inicioDeHoy, lt: new Date(inicioDeHoy.getTime() + 86400000) },
        },
      }),
      prisma.recordatorio.count({
        where: {
          workspaceId,
          aviso: { in: ["FALLO", "SIN_NUMERO"] },
          borradoEn: null,
          fechaHora: { gte: new Date(ahora.getTime() - 24 * 3600000), lte: ahora },
        },
      }),
    ]);
    return `activa (corre siempre): ${pendientesHoy} pendientes para hoy; ${conProblema} fallaron o quedaron sin número en las últimas 24 h`;
  });
}

async function automatizaciones(
  workspaceId: string,
  descritas: Map<string, string>,
  v3: { reglasSinRespuesta: number; hayLineasConV3: boolean },
) {
  const [
    reglasProgramadas,
    campanasEnCurso,
    ultimoInforme,
    descarte,
    descarteTras,
    transcripcionApagada,
    etapaAuto,
    seguimientosQueEscuchanApagado,
  ] = await Promise.all([
    prisma.followRule.count({ where: { workspaceId, isActive: true } }),
    prisma.campaign.count({ where: { workspaceId, status: "RUNNING" } }),
    prisma.dailyReport.findFirst({
      where: { workspaceId },
      orderBy: { reportDate: "desc" },
      select: { reportDate: true },
    }),
    bandera(`crm:descarte-automatico:${workspaceId}`),
    bandera(`crm:descarte-tras-seguimientos:${workspaceId}`),
    bandera("transcripcion-de-audios:apagada"),
    bandera(`crm:etapa-automatica:${workspaceId}`),
    bandera("seguimientos-que-escuchan:apagado"),
  ]);

  const lectura = await estadoDeEtapaPorLectura(workspaceId).catch(() => null);
  const sinInterruptor = "activa (no tiene interruptor: corre siempre)";
  const estados: Record<
    string,
    string | EstadoDeEtapaPorLectura | Awaited<ReturnType<typeof estadoDeConversionesMeta>> | { no_se_pudo_leer: string }
  > = {
    seguimientos_programados: reglasProgramadas > 0 ? `activa: ${reglasProgramadas} reglas prendidas` : "sin reglas prendidas",
    seguimientos_v3:
      v3.hayLineasConV3 && v3.reglasSinRespuesta > 0
        ? `activa: ${v3.reglasSinRespuesta} reglas "sin respuesta" prendidas`
        : v3.hayLineasConV3
          ? "apagada: no hay reglas \"sin respuesta\" prendidas en el libro"
          : "no aplica: ninguna linea usa el Agente V3",
    aviso_cliente_esperando: v3.hayLineasConV3 ? sinInterruptor : "no aplica: ninguna linea usa el Agente V3",
    // Sin interruptor desde el 11-10-2026: la bandera agente-v3:rescate se ignora aunque diga off.
    rescate_de_mensajes_v3: v3.hayLineasConV3 ? sinInterruptor : "no aplica: ninguna linea usa el Agente V3",
    // Cron cada minuto: aviso "Listo para pagar" sin respuesta humana en 5 min (en horario) → líder de ventas.
    listo_para_pagar: v3.hayLineasConV3 ? sinInterruptor : "no aplica: ninguna linea usa el Agente V3",
    rescate_de_chats_huerfanos: sinInterruptor,
    // Una sola vez (22-11-2026): los chats en Nuevo sin asesora que escribieron, entre Ingrid y María.
    rescate_nuevo_sin_asesora: await estadoDelRescateNuevoSinAsesora(),
    // Cron cada minuto: retoma los flujos mandados desde el chat que quedaron a medias (proceso caído).
    retomar_envios_de_flujo: sinInterruptor,
    // Cron cada minuto: push a la asesora si su chat de ventas lleva 5 min sin respuesta humana (7:00 a 23:00).
    demora_de_asesora: await estadoDeLaDemoraDeAsesora(workspaceId).catch(() => "no se pudo leer"),
    // Cron cada minuto: WhatsApp interno (línea Admin) a quien le toca un recordatorio del equipo, a la hora exacta.
    recordatorios_del_equipo: await estadoDeLosRecordatoriosDelEquipo(workspaceId).catch(() => "no se pudo leer"),
    // Corre en cada mensaje de la clienta (webhook) y en el rescate de cada minuto. Cuándo asigna lo
    // dicen los interruptores (Equipo > Asignación o cambiar_asignacion); quién, la pausa de reparto.
    reparto_por_turno: await estadoDelRepartoPorTurno(workspaceId),
    // Corre en el mismo paso del reparto por turno (webhook de Evolution): "Te paso con una asesora…".
    aviso_paso_a_asesora: sinInterruptor,
    // Corre en el webhook, en el primer mensaje de un chat que llega de un anuncio de Meta.
    reparto_por_anuncio: await estadoDelRepartoPorAnuncio(workspaceId).catch(() => "no se pudo leer"),
    sincronizacion_gestion:
      (await negociosConGestion().catch(() => [])).length > 0
        ? "activa: una vez al día (3 a. m.) y con el botón de Productos; no corre hasta aprobar el emparejamiento"
        : "sin negocios conectados a Gestión",
    enfriamiento_por_llamadas: sinInterruptor,
    temperatura: sinInterruptor,
    descarte_automatico: descarte === "on" ? "ACTIVA: mueve leads a Descartado" : "apagada",
    descarte_tras_seguimientos:
      descarteTras === "off"
        ? "apagada (crm:descarte-tras-seguimientos = off)"
        : "activa: descarta a quien no contesta 24 h despues del seguimiento de 7 dias (redes) (o lo pasa a LLAMAR si mostro ganas de comprar); no hace nada mientras no exista ese seguimiento",
    etapa_automatica:
      etapaAuto === "off"
        ? "apagada (crm:etapa-automatica:<negocio> = off)"
        : "activa: pasa a Frio al asignar un chat en NUEVO y a Caliente al cotizar o enviar el total; nunca pone Ganado ni Perdido ni baja a un lead",
    // Trae la línea de estado y los números del dueño: calientes_hoy, calientes_por_dia y
    // porcentaje_sin_etapa_semana (meta: menos de 10 %), más el estado del barrido.
    etapa_por_lectura: lectura ?? "no se pudo leer",
    barrido_de_etapas: estadoDelBarrido(etapaAuto, lectura),
    campanas: campanasEnCurso > 0 ? `activa: ${campanasEnCurso} en curso` : "sin campañas en curso",
    transcripcion_de_audios: !process.env.OPENAI_API_KEY?.trim()
      ? "apagada: falta la clave de OpenAI"
      : transcripcionApagada === "si"
        ? "apagada (transcripcion-de-audios:apagada = si)"
        : "activa",
    seguimientos_que_escuchan: !(await proveedorDeIA(workspaceId))
      ? "apagada: falta la clave de IA, Claude (Negocio → Claude) u OpenAI (los seguimientos salen con su texto fijo)"
      : seguimientosQueEscuchanApagado?.trim().toLowerCase() === "si"
        ? "apagada (seguimientos-que-escuchan:apagado = si): los seguimientos salen con su texto fijo"
        : "activa: la IA (Claude Haiku; OpenAI de respaldo) escribe el texto de los seguimientos automáticos leyendo el chat y los audios",
    purga_de_webhooks: sinInterruptor,
    informe_diario: ultimoInforme
      ? `activa: ultimo informe del ${ultimoInforme.reportDate.toISOString().slice(0, 10)}`
      : "sin informes generados",
    coach_de_ventas: await estadoDelCoach(workspaceId).catch(() => "no se pudo leer"),
    coach_opus: await estadoDelCoachOpus(workspaceId).catch(() => "no se pudo leer"),
    reuniones_transcripcion: await estadoDeLasReuniones(workspaceId).catch(() => "no se pudo leer"),
    aprobacion_automatica_tablero: await estadoDeLaAprobacionAutomatica(workspaceId).catch(() => "no se pudo leer"),
    aprobar_tareas_solas_tablero: await estadoDeAprobarTareasSolo(workspaceId).catch(() => "no se pudo leer"),
    aprobar_planes_solo_tablero: await estadoDeAprobarPlanesSolo(workspaceId).catch(() => "no se pudo leer"),
    features_solas_tablero: await estadoDeFeaturesSolas(workspaceId).catch(() => "no se pudo leer"),
    resumen_diario_tablero: await estadoDelResumenDiario(),
    // Revisión previa del Coordinador (29-nov-2026): una lectura corta con Sonnet antes de cada plan; no tiene interruptor.
    // 8-dic-2026: solo frenan plata y política (y lo de la clienta con precios, envíos, garantía o promesas); lo demás se asume en el plan.
    revision_previa_del_coordinador: "activa: antes de planear, el Coordinador lee los manuales con Sonnet y, si al dueño le falta una decisión de plata o política (o de lo que ve la clienta cuando toca precios, envíos, garantía o promesas), no planea y le pregunta por WhatsApp (máximo 3 rondas por tarjeta). Las de caso raro y las demás de la clienta no se preguntan: se planea con la opción recomendada y queda escrito en «Lo que asumí» del plan. No tiene interruptor: corre siempre",
    avisos_al_dueno_tablero: await estadoDeAvisosAlDueno(workspaceId).catch(() => "no se pudo leer"),
    // 8-dic-2026: la pregunta antes de planear por WhatsApp, su recordatorio cada 2 h y las tarjetas con más de 1 h en la fila.
    avisos_de_la_fila_tablero: await estadoDeAvisosDeLaFila(workspaceId).catch(() => "no se pudo leer"),
    // 9-dic-2026: el vigilante de la fila (reemplaza el aviso de 1 hora): a los 15 min libera candados y deja «recupérate»; a los 30 avisa.
    vigilante_de_la_fila_tablero: await estadoDelVigilanteDeLaFila(workspaceId).catch(() => "no se pudo leer"),
    avisos_al_equipo_tablero: await estadoDeAvisosAlEquipo(workspaceId).catch(() => "no se pudo leer"),
    aviso_al_que_pidio: await estadoDeAvisoAlQuePidio(workspaceId).catch(() => "no se pudo leer"),
    avisos_de_terminadas_tablero: await estadoDeAvisosDeTerminadas(workspaceId).catch(() => "no se pudo leer"),
    alarma_cupos_sin_usar_tablero: await estadoDeLaAlarmaDeCupos(workspaceId).catch(() => "no se pudo leer"),
    // 27-nov-2026: la meta de tareas trabajando a la vez y, si está por debajo, desde qué hora (lo guarda la revisión de cada minuto).
    aviso_meta_trabajando: await estadoDelAvisoDeMeta(workspaceId).catch(() => "no se pudo leer"),
    archivar_terminadas_tablero: await estadoDelArchivado().catch(() => "no se pudo leer"),
    // Una vez al día en el reloj: las Tareas aprobadas con repo que quedaron fuera de Features pasan a Features (T-736).
    tareas_a_features_tablero: await seguro("tareas_a_features_tablero", () => estadoDeTareasAFeatures(workspaceId)),
    cerebro_sincronizacion: await estadoDelCerebro(workspaceId).catch(() => "no se pudo leer"),
    // Interruptor cerebro:notas-en-aizen1 (sin fila = apagada): con él apagado el CRM crea las notas directo y aizen1 no escribe.
    cerebro_notas_en_aizen1: await bandera(CLAVE_NOTAS_EN_AIZEN1)
      .then((valor) =>
        interruptorPrendido(valor)
          ? "prendida (respaldo): sin el permiso OAuth las notas nuevas quedan PENDIENTES para que las cree aizen1"
          : "apagada: el CRM crea las notas directo en el Drive y aizen1 no escribe nada",
      )
      .catch(() => "no se pudo leer"),
    origen_de_pauta: await estadoDeLaPauta(workspaceId).catch(() => "no se pudo leer"),
    // Corre en la corrida de pauta (cada hora): un Purchase a Meta por cada venta con primer abono (o despachada en contraentrega).
    conversiones_meta: await seguro("conversiones_meta", () => estadoDeConversionesMeta(workspaceId)),
    agente_de_ventas: await estadoDelAgenteDeVentas(workspaceId).catch(() => "no se pudo leer"),
    agente_de_marketing: await estadoDelAgenteDeMarketing(workspaceId).catch(() => "no se pudo leer"),
    agente_de_sistemas: await estadoDelAgenteDeSistemas(workspaceId).catch(() => "no se pudo leer"),
    "agente-de-seguimiento": await estadoDelAgenteDeSeguimiento(workspaceId).catch(() => "no se pudo leer"),
    // La llama el script del VPS cada minuto (no el reloj del CRM): CPU > 85 % en 5 fotos seguidas → WhatsApp al dueño.
    alerta_cpu_servidor: await estadoDeLaAlertaCpu().catch(() => "no se pudo leer"),
    // Misma ruta del VPS: el contenedor de la base (grupo "Base") pasa de 200 % de CPU en 3 fotos seguidas → aviso MEDIA.
    alerta_cpu_base_datos: await estadoDeLaAlertaCpu(CLAVE_ESTADO_ALERTA_CPU_BASE).catch(() => "no se pudo leer"),
    // Misma ruta del VPS: consultas de más de 10 s en pg_stat_activity en 2 fotos seguidas → aviso MEDIA.
    alerta_consultas_lentas: await estadoDeLasConsultasLentas().catch(() => "no se pudo leer"),
    // La llama el chequeo de aizen1 (y la extensión NETMAGI): túnel SOCKS y cuentas mfN → alertas en /cliente/alertas, sin WhatsApp.
    vigilancia_proxy_netmagi: await bandera(CLAVE_ULTIMO_CHEQUEO_NETMAGI)
      .then((valor) => describirUltimoChequeoNetmagi(leerUltimoChequeoNetmagi(valor), new Date()))
      .catch(() => "no se pudo leer"),
    recoger_errores_tablero: await estadoDeRecogerErrores(workspaceId).catch(() => "no se pudo leer"),
    recibo_de_caja: await estadoDelReciboDeCaja(workspaceId).catch(() => "no se pudo leer"),
    pago_a_proveedora: await estadoDelPagoAProveedora(workspaceId).catch(() => "no se pudo leer"),
    // Cron cada minuto: lo que WAHA no pudo descifrar y no llegó en 2 min queda en la bandeja con nota.
    mensajes_indescifrables: await estadoDeMensajesIndescifrables(workspaceId).catch(() => "no se pudo leer"),
    // Vive en el Coordinador (aizen1), no en la base: el CRM solo recibe las 3 líneas del resumen con la subida.
    mejora_continua_tablero: "activa: corre dentro del Coordinador (aizen1); las lecciones viven en su carpeta de trabajo y el CRM no las puede leer, solo guarda las 3 líneas del resumen de cada subida",
  };

  return {
    fuente: `${FUENTE_VIVO} (banderas y tablas) + que hace cada una del ${FUENTE_ARCHIVO}`,
    corren_en: "el reloj del servidor (/api/cron/follows, cada minuto), salvo el informe diario, que tiene su propio reloj",
    lista: Object.entries(estados).map(([clave, estado]) => ({
      clave,
      estado,
      que_hace: descritas.get(clave) ?? "(sin descripcion en el archivo)",
    })),
    ...cruzar(Object.keys(estados), descritas),
  };
}

// ── La respuesta ──────────────────────────────────────────────────────────────────────────────

async function queEsEstaAplicacion(contexto: Contexto) {
  const archivo = await readFile(path.join(process.cwd(), ARCHIVO), "utf8").catch(() => "");
  const sin = (texto: string) => texto || `(no esta en el ${FUENTE_ARCHIVO})`;

  const modulosDescritos = listaConClave(seccion(archivo, "Módulos"));
  const entidadesDescritas = listaConClave(seccion(archivo, "Entidades"));
  const automatizacionesDescritas = listaConClave(seccion(archivo, "Automatizaciones"));

  const enVivo = await seguro("lineas y agentes", () => lineasYAgentes(contexto.workspaceId));
  const datosV3 =
    "lineas" in enVivo
      ? { reglasSinRespuesta: enVivo.reglas_sin_respuesta_activas, hayLineasConV3: enVivo.hay_lineas_con_v3 }
      : { reglasSinRespuesta: 0, hayLineasConV3: false };

  const [stack, postgres, modulos, datos, autos, arranque] = await Promise.all([
    seguro("versiones de package.json", versiones),
    seguro("version de Postgres (SHOW server_version)", versionDePostgres),
    seguro("pantallas del build", async () => {
      const existentes = await pantallas();
      return {
        fuente: `${FUENTE_VIVO} (rutas /cliente del build) + descripciones del ${FUENTE_ARCHIVO}`,
        lista: existentes.map((clave) => ({
          clave,
          ruta: `/cliente/${clave}`,
          que_hace: modulosDescritos.get(clave) ?? "(sin descripcion en el archivo)",
        })),
        ...cruzar(existentes, modulosDescritos),
      };
    }),
    seguro("esquema de Prisma", () => modeloDeDatos(entidadesDescritas)),
    seguro("automatizaciones", () => automatizaciones(contexto.workspaceId, automatizacionesDescritas, datosV3)),
    seguro("arranque del contenedor", arranqueDelContenedor),
  ]);

  return {
    como_leer_esto: `Cada seccion dice su fuente: "${FUENTE_VIVO}" es el sistema que esta corriendo y no puede estar desactualizado; el ${FUENTE_ARCHIVO} lo escribe y corrige Alex. Si hay contradiccion, manda lo que esta en vivo.`,
    ...(archivo ? {} : { aviso: `No se pudo leer el ${FUENTE_ARCHIVO}: solo sale la parte en vivo.` }),
    // La regla del Tablero IA (27-nov-2026): toda Tarea va en Features (T-736), donde la toma el Coordinador.
    regla_del_tablero_ia: REGLA_TAREAS_EN_FEATURES,
    que_es_y_que_resuelve: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Qué es y qué resuelve")) },
    stack_y_despliegue: {
      versiones: { fuente: `${FUENTE_VIVO} (package.json)`, ...stack },
      postgres: { fuente: `${FUENTE_VIVO} (SHOW server_version) contra src/lib/postgres-produccion.json`, ...postgres },
      descripcion: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Stack y despliegue")) },
    },
    modulos,
    modelo_de_datos: datos,
    agentes: {
      explicacion: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Agentes")) },
      en_este_negocio:
        "lineas" in enVivo
          ? {
              fuente: FUENTE_VIVO,
              quien_atiende_cada_linea: enVivo.lineas.map((linea) => ({ linea: linea.linea, atiende: linea.atiende })),
              agentes_v1_v2: enVivo.agentes_v1_v2,
              libro_v3: enVivo.libro_v3,
            }
          : enVivo,
    },
    conceptos_del_negocio: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Conceptos del negocio")) },
    lineas_de_whatsapp: "lineas" in enVivo ? { fuente: FUENTE_VIVO, lista: enVivo.lineas } : enVivo,
    automatizaciones: autos,
    que_no_existe_hoy: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Qué no existe hoy")) },
    advertencias_de_operacion: {
      arranque_del_contenedor: { fuente: `${FUENTE_VIVO} (docker/entrypoint.sh)`, ...arranque },
      del_archivo: { fuente: FUENTE_ARCHIVO, texto: sin(seccion(archivo, "Advertencias de operación")) },
    },
  };
}
