/*
  REGLAS PURAS del panel "Coordinador en vivo" (Tablero IA, 24-oct-2026). Sin base ni red: las usan el
  servicio (coordinador-en-vivo.ts), la pantalla y las pruebas (scripts/check-coordinador-en-vivo.mjs).

  El Coordinador (PC aizen1) manda un LATIDO cada 15 s con lo que tiene en las manos y la carga del PC.
  El CRM guarda solo el último. Todo lo que llega es dato de afuera: se recorta y se valida aquí.
*/

/** Si el último latido tiene más de esto, el Coordinador "está apagado o sin conexión". */
export const MINUTOS_SIN_LATIDO = 2;
export const MAXIMO_DE_TAREAS = 10;
export const MAXIMO_DE_ESPERAS = 20;

/** La meta de tareas trabajando a la vez (27-nov-2026; la lógica está en meta-de-trabajo.ts): 1 a 20, 10 por defecto. */
export const META_TRABAJANDO_POR_DEFECTO = 10;
export const META_TRABAJANDO_MINIMA = 1;
export const META_TRABAJANDO_MAXIMA = 20;
/** Cuánto tiene que estar por debajo de la meta antes de avisar (el Coordinador sigue llenando cupos mientras tanto). */
export const MINUTOS_BAJO_META_PARA_AVISAR = 15;
/** Los mismos límites que usa el Coordinador para no abrir otra tarea (config.limites). */
export const LIMITE_ROJO = 85;
export const LIMITE_AMARILLO = 70;
/** Disco libre (GB): menos de esto es rojo; menos de AMARILLO, amarillo. */
export const DISCO_LIBRE_ROJO_GB = 10;
export const DISCO_LIBRE_AMARILLO_GB = 20;

// 29-oct-2026: "revisando" = los 4 revisores (seguridad, experiencia, diseño, código) miran el cambio antes de subir;
// "vigilando" = la vigilancia de 30 min después de subir (antes el panel la descartaba y mostraba "Subiendo").
export const ETAPAS_VISIBLES = ["planeando", "construyendo", "probando", "revisando", "subiendo", "vigilando"] as const;
export type EtapaVisible = (typeof ETAPAS_VISIBLES)[number];
export const LUGARES = ["aizen1", "nube", "github"] as const;
export type Lugar = (typeof LUGARES)[number];
export const MODELOS = ["opus", "sonnet", "haiku"] as const;
export type Modelo = (typeof MODELOS)[number];
export type Semaforo = "verde" | "amarillo" | "rojo";

export type TareaDelLatido = {
  tarjetaId: string;
  titulo: string;
  /** El agente del proyecto que la trabaja ("Agente CRM"…). null si el Coordinador es uno viejo que no lo manda. */
  agente: string | null;
  etapa: EtapaVisible;
  lugar: Lugar;
  modelo: Modelo | null;
  /** El modelo solo se pidió (nube): no se sabe si se pudo forzar. */
  modeloPedido: boolean;
  /** "claude" | "codex": quién la hace (el modelo solo aplica a Claude). */
  motor: string | null;
  inicioEn: string | null;
  intento: number | null;
  reparacion: number | null;
  reparacionDe: number | null;
  linkSesion: string | null;
  linkWorkflow: string | null;
  /** Cuándo empezó la espera de la nube (ISO); null en aizen1, en el modo orquestador o si el Coordinador es viejo. */
  desdeNube: string | null;
  /** La revisión de los 4 mientras la etapa es "revisando" (29-oct-2026); null si no revisa o el Coordinador es viejo. */
  revision: RevisionDelLatido | null;
};

/* ── La revisión de los 4 (29-oct-2026, trabajador-tablero/lib/revisores.mjs) ── */

export const REVISORES_VISIBLES = ["seguridad", "experiencia", "diseno", "codigo"] as const;
export type RevisorVisible = (typeof REVISORES_VISIBLES)[number];
/** revisando = gris, aprobado = verde, cambios = rojo, no_aplica = el cambio no toca pantallas (cuenta como aprobado). */
export const ESTADOS_DEL_REVISOR = ["revisando", "aprobado", "cambios", "no_aplica"] as const;
export type EstadoDelRevisor = (typeof ESTADOS_DEL_REVISOR)[number];
export type RevisionDelLatido = { vuelta: number; revisores: Record<RevisorVisible, EstadoDelRevisor> };

export const NOMBRE_DEL_REVISOR: Record<RevisorVisible, string> = {
  seguridad: "Seguridad",
  experiencia: "Experiencia del usuario",
  diseno: "Diseño",
  codigo: "Código",
};

/** La revisión que manda el Coordinador, validada: vuelta de 1 a 9 y cada revisor con un estado conocido (si no, "revisando"). */
export function revisionDeEntrada(valor: unknown): RevisionDelLatido | null {
  if (!esObjeto(valor)) return null;
  const vuelta = numeroEnRango(valor.vuelta, 1, 9);
  if (vuelta === null) return null;
  const revisores = esObjeto(valor.revisores) ? valor.revisores : {};
  return {
    vuelta,
    revisores: Object.fromEntries(REVISORES_VISIBLES.map((clave) => [clave, enLista(ESTADOS_DEL_REVISOR, revisores[clave]) ?? "revisando"])) as Record<RevisorVisible, EstadoDelRevisor>,
  };
}

/* ── La línea de pasos de una tarjeta: Plan → Construir → Revisar → Aprobar → Subido (29-oct-2026) ── */

export const PASOS_DE_LA_TARJETA = ["plan", "construir", "revisar", "aprobar", "subido"] as const;
export type PasoDeLaTarjeta = (typeof PASOS_DE_LA_TARJETA)[number];
export const NOMBRE_DEL_PASO: Record<PasoDeLaTarjeta, string> = { plan: "Plan", construir: "Construir", revisar: "Revisar", aprobar: "Aprobar", subido: "Subido" };
export type EstadoDelPaso = "hecho" | "actual" | "pendiente" | "necesita_humano";
export type PasosVista = {
  /** El paso donde va (o donde se paró). */
  actual: PasoDeLaTarjeta;
  /** true si la tarjeta está parada esperando al dueño (ERROR, espera tu sí, necesita algo): se muestra "Necesita humano". */
  necesitaHumano: boolean;
  pasos: { clave: PasoDeLaTarjeta; nombre: string; estado: EstadoDelPaso }[];
};

/**
 * El mapeo de estados a pasos, en UNA sola función (la usan el panel y la herramienta MCP ver_coordinador):
 *   APROBADO, PLANEANDO -> Plan.  POR_APROBAR (antes del plan) y PLAN_LISTO (el plan espera tu sí) -> Necesita humano en Plan.
 *   PLAN_APROBADO, EN_CURSO -> Construir (con la etapa "revisando" del latido -> Revisar).
 *   POR_REVISAR (está en Por revisar o necesita algo) -> Necesita humano en Aprobar.
 *   SUBIENDO -> Aprobar (la aprobación ya dada, el merge, el CI y la versión) y, con la etapa "vigilando", Subido.
 *   HECHO -> Subido (todo hecho).  ERROR / FALLIDO -> Necesita humano donde se paró (`pasoDelError`, si no Construir).
 * Con `necesitaHumano: true` (31-oct-2026) el paso donde ya está sale con "Necesita humano": una tarjeta de la fila que espera
 * que la apruebes en la pantalla (Libro V3, Meta Ads). Sin esa opción, todo sale igual.
 */
export function pasosDeLaTarjeta({
  estado,
  etapa = null,
  pasoDelError = null,
  necesitaHumano: pideHumano = false,
}: {
  estado: string;
  etapa?: string | null;
  pasoDelError?: PasoDeLaTarjeta | null;
  necesitaHumano?: boolean;
}): PasosVista {
  let actual: PasoDeLaTarjeta = "construir";
  let necesitaHumano = pideHumano;
  let todoHecho = false;
  switch (estado) {
    case "POR_APROBAR":
      actual = "plan";
      necesitaHumano = true;
      break;
    case "PLAN_LISTO":
      // El plan ya está escrito: lo que falta es tu sí para construir.
      actual = "construir";
      necesitaHumano = true;
      break;
    case "APROBADO":
    case "PLANEANDO":
      actual = "plan";
      break;
    case "PLAN_APROBADO":
    case "EN_CURSO":
      actual = etapa === "revisando" ? "revisar" : "construir";
      break;
    case "POR_REVISAR":
      actual = "aprobar";
      necesitaHumano = true;
      break;
    case "SUBIENDO":
      actual = etapa === "vigilando" ? "subido" : "aprobar";
      break;
    case "HECHO":
      actual = "subido";
      todoHecho = true;
      break;
    case "ERROR":
    case "FALLIDO":
      actual = pasoDelError ?? "construir";
      necesitaHumano = true;
      break;
    default:
      break;
  }
  const donde = PASOS_DE_LA_TARJETA.indexOf(actual);
  return {
    actual,
    necesitaHumano,
    pasos: PASOS_DE_LA_TARJETA.map((clave, i) => ({
      clave,
      nombre: NOMBRE_DEL_PASO[clave],
      estado: todoHecho || i < donde ? "hecho" : i === donde ? (necesitaHumano ? "necesita_humano" : "actual") : "pendiente",
    })),
  };
}

/**
 * Dónde se paró una tarjeta en ERROR, con lo que dejó en `resultado`: la revisión que no pasó -> Revisar; ya construida (con
 * rama o commit, o falló al subir) -> Aprobar; con plan -> Construir; sin plan -> Plan.
 */
export function pasoDelError({ resultado, plan }: { resultado: unknown; plan: string | null | undefined }): PasoDeLaTarjeta {
  const datos = esObjeto(resultado) ? resultado : {};
  const error = esObjeto(datos.error) ? datos.error : {};
  if (error.categoria === "revision_no_paso") return "revisar";
  if (datos.paso === true || typeof datos.commit === "string" || esObjeto(datos.subida)) return "aprobar";
  return plan ? "construir" : "plan";
}

export type CargaDelLatido = {
  cpu: number | null;
  memoriaPorciento: number | null;
  memoriaUsadaGb: number | null;
  memoriaTotalGb: number | null;
  discoLibreGb: number | null;
  discoTotalGb: number | null;
  esperandoPc: boolean;
  motivoEspera: string | null;
};

export type UsoDelLatido = {
  limiteAlcanzado: boolean;
  /** Cuándo se reinicia el cupo (ISO), si se sabe. */
  reiniciaEn: string | null;
  /** Qué motor llegó al límite: "claude" | "codex" | null. */
  motor: string | null;
};

/** Un periodo del plan de Claude (la sesión o la semana): su porcentaje de uso y el texto de su reinicio ("Oct 30, 7am (America/Bogota)"). */
export type PeriodoDeUso = { porcentaje: number; reinicio: string };

/**
 * La pausa por uso de Claude (26-oct-2026), como la cuenta el Coordinador en su latido: el porcentaje de la sesión y de la
 * semana, si está pausado y hasta cuándo, y desde cuándo no puede leer el uso. `activa` y `umbral` son lo que el Coordinador
 * tiene puesto ahora (el interruptor del panel se lo devuelve el CRM en la respuesta del latido).
 */
export type PausaUsoDelLatido = {
  activa: boolean;
  umbral: number;
  sesion: PeriodoDeUso | null;
  semana: PeriodoDeUso | null;
  /** Cuándo se leyó el uso por última vez (ISO), si se sabe. */
  leidoEn: string | null;
  pausado: boolean;
  /** Cuándo se reanuda (ISO), si se sabe. */
  reiniciaEn: string | null;
  /** Desde cuándo no se puede leer el uso (ISO); null si la lectura anda bien. */
  sinLeerDesde: string | null;
};

/**
 * La sesión de Claude en aizen1 (24-nov-2026), como la cuenta el Coordinador en su latido: si está vencida (hay que volver a
 * entrar con `claude auth login`), desde cuándo y cuándo la revisó por última vez. Mientras está vencida el Coordinador no toma
 * tarjetas.
 */
export type SesionClaudeDelLatido = {
  vencida: boolean;
  /** Desde cuándo está vencida (ISO); null si no lo está o no se sabe. */
  desde: string | null;
  /** Cuándo la revisó por última vez (ISO), si se sabe. */
  revisadaEn: string | null;
};

/**
 * Por qué una tarjeta quedó en fila (27-nov-2026): choca con otra que corre, la nube está llena, aizen1 está ocupado, espera a
 * otro agente, a otra versión o al motor. null si el Coordinador es uno viejo que no lo manda o llegó otra cosa.
 */
export const TIPOS_DE_ESPERA = ["choque", "nube", "aizen1", "agente", "version", "motor"] as const;
export type TipoDeEspera = (typeof TIPOS_DE_ESPERA)[number];

export type EsperaDelLatido = {
  tarjetaId: string;
  motivo: string;
  tipo: TipoDeEspera | null;
  /** El id de la tarjeta con la que choca; null si no choca o no se sabe. */
  contra: string | null;
};

/** Los cupos del Coordinador (27-nov-2026): cuántos tiene configurados, cuántas tarjetas hay en fila y cuántas corren. */
export type CuposDelLatido = { cupos: number; enFila: number; corriendo: number };

export type LatidoGuardado = {
  /** Cuándo lo RECIBIÓ el CRM (el reloj del PC no cuenta: puede estar desfasado). */
  recibidoEn: string;
  nombre: string;
  tareas: TareaDelLatido[];
  carga: CargaDelLatido;
  uso: UsoDelLatido;
  /** La pausa por uso de Claude; null si el Coordinador es uno viejo que no la manda. */
  pausaUso: PausaUsoDelLatido | null;
  /** La sesión de Claude en aizen1; null si el Coordinador es uno viejo que no la manda o llegó dañada. */
  sesionClaude: SesionClaudeDelLatido | null;
  /** Lo que el Coordinador dejó en fila por chocar con lo que corre (tarjeta y motivo). */
  esperas: EsperaDelLatido[];
  /** Los cupos del Coordinador; null si es uno viejo que no los manda o llegaron dañados. */
  cupos: CuposDelLatido | null;
};

/* ───────────────────────────────────────────────────────────────── validar lo que llega ── */

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
  Boolean(valor) && typeof valor === "object" && !Array.isArray(valor);

/** Un texto de una línea, recortado; "" si no es texto. */
export function textoCorto(valor: unknown, maximo: number): string {
  if (typeof valor !== "string") return "";
  const limpio = valor.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return limpio.length > maximo ? `${limpio.slice(0, maximo - 1).trimEnd()}…` : limpio;
}

/** Un número entre `minimo` y `maximo` (redondeado a `decimales`), o null si no es un número. */
export function numeroEnRango(valor: unknown, minimo: number, maximo: number, decimales = 0): number | null {
  const numero = typeof valor === "number" ? valor : typeof valor === "string" && valor.trim() ? Number(valor) : NaN;
  if (!Number.isFinite(numero)) return null;
  const acotado = Math.min(maximo, Math.max(minimo, numero));
  const factor = 10 ** decimales;
  return Math.round(acotado * factor) / factor;
}

function enteroOpcional(valor: unknown, maximo = 1000): number | null {
  const numero = numeroEnRango(valor, 0, maximo, 0);
  return numero;
}

const HOSTS_DE_LINKS = ["claude.ai", "github.com"];

/**
 * Un link https que solo puede ser de claude.ai, github.com o del propio CRM (`hostPropio`); cualquier otro se
 * descarta (el panel pone estos links como botones: no puede llevar a donde diga un dato de afuera).
 */
export function linkPermitido(valor: unknown, hostPropio: string | null = null): string | null {
  if (typeof valor !== "string" || valor.length > 500) return null;
  let url: URL;
  try {
    url = new URL(valor.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const propio = hostPropio ? hostPropio.toLowerCase() : null;
  const esDeLaLista = HOSTS_DE_LINKS.some((permitido) => host === permitido || host.endsWith(`.${permitido}`));
  if (!esDeLaLista && host !== propio) return null;
  return url.toString();
}

function fechaIso(valor: unknown): string | null {
  if (typeof valor !== "string" || !valor.trim()) return null;
  const milis = Date.parse(valor);
  return Number.isFinite(milis) ? new Date(milis).toISOString() : null;
}

const enLista = <T extends string>(lista: readonly T[], valor: unknown): T | null => {
  const texto = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  return (lista as readonly string[]).includes(texto) ? (texto as T) : null;
};

/** El modelo como lo manda el Coordinador ("opus", "claude-sonnet-4-5"…): solo opus, sonnet o haiku. */
export function modeloDeEntrada(valor: unknown): Modelo | null {
  const familia = typeof valor === "string" ? valor.toLowerCase().match(/opus|sonnet|haiku/)?.[0] : null;
  return (familia as Modelo | undefined) ?? null;
}

function tareaDeEntrada(valor: unknown, hostPropio: string | null): TareaDelLatido | null {
  if (!esObjeto(valor)) return null;
  const tarjetaId = textoCorto(valor.tarjetaId, 60);
  const etapa = enLista(ETAPAS_VISIBLES, valor.etapa);
  if (!tarjetaId || !etapa) return null;
  return {
    tarjetaId,
    titulo: textoCorto(valor.titulo, 140) || "(sin título)",
    agente: textoCorto(valor.agente, 60) || null,
    etapa,
    lugar: enLista(LUGARES, valor.lugar) ?? "aizen1",
    modelo: modeloDeEntrada(valor.modelo),
    modeloPedido: valor.modeloPedido === true,
    motor: textoCorto(valor.motor, 20).toLowerCase() || null,
    inicioEn: fechaIso(valor.inicioEn),
    intento: enteroOpcional(valor.intento, 99),
    reparacion: enteroOpcional(valor.reparacion, 99),
    reparacionDe: enteroOpcional(valor.reparacionDe, 99),
    linkSesion: linkPermitido(valor.linkSesion, hostPropio),
    linkWorkflow: linkPermitido(valor.linkWorkflow, hostPropio),
    desdeNube: fechaIso(valor.desdeNube),
    revision: etapa === "revisando" ? revisionDeEntrada(valor.revision) : null,
  };
}

function cargaDeEntrada(valor: unknown): CargaDelLatido {
  const carga = esObjeto(valor) ? valor : {};
  return {
    cpu: numeroEnRango(carga.cpu, 0, 100),
    memoriaPorciento: numeroEnRango(carga.memoriaPorciento, 0, 100),
    memoriaUsadaGb: numeroEnRango(carga.memoriaUsadaGb, 0, 100_000, 1),
    memoriaTotalGb: numeroEnRango(carga.memoriaTotalGb, 0, 100_000, 1),
    discoLibreGb: numeroEnRango(carga.discoLibreGb, 0, 1_000_000, 1),
    discoTotalGb: numeroEnRango(carga.discoTotalGb, 0, 1_000_000, 1),
    esperandoPc: carga.esperandoPc === true,
    motivoEspera: textoCorto(carga.motivoEspera, 160) || null,
  };
}

function usoDeEntrada(valor: unknown): UsoDelLatido {
  const uso = esObjeto(valor) ? valor : {};
  const limiteAlcanzado = uso.limiteAlcanzado === true;
  return {
    limiteAlcanzado,
    reiniciaEn: limiteAlcanzado ? fechaIso(uso.reiniciaEn) : null,
    motor: limiteAlcanzado ? enLista(["claude", "codex"] as const, uso.motor) : null,
  };
}

function periodoDeUsoDeEntrada(valor: unknown): PeriodoDeUso | null {
  if (!esObjeto(valor)) return null;
  const porcentaje = numeroEnRango(valor.porcentaje, 0, 100, 1);
  return porcentaje === null ? null : { porcentaje, reinicio: textoCorto(valor.reinicio, 80) };
}

function pausaUsoDeEntrada(valor: unknown): PausaUsoDelLatido | null {
  if (!esObjeto(valor)) return null;
  return {
    activa: valor.activa !== false,
    umbral: umbralDePausaValido(valor.umbral) ?? PAUSA_USO_POR_DEFECTO.umbral,
    sesion: periodoDeUsoDeEntrada(valor.sesion),
    semana: periodoDeUsoDeEntrada(valor.semana),
    leidoEn: fechaIso(valor.leidoEn),
    pausado: valor.pausado === true,
    reiniciaEn: fechaIso(valor.reiniciaEn),
    sinLeerDesde: fechaIso(valor.sinLeerDesde),
  };
}

/** Una fecha que llega como ISO o como milisegundos (el Coordinador manda `Date.now()`), de vuelta a ISO; null si no sirve. */
function fechaIsoOMilisegundos(valor: unknown): string | null {
  if (typeof valor === "number") {
    // Un número fuera del rango de Date (p. ej. 1e20) daría "Invalid Date" y toISOString() lanzaría: se descarta antes.
    const fecha = new Date(valor);
    return valor > 0 && Number.isFinite(fecha.getTime()) ? fecha.toISOString() : null;
  }
  return fechaIso(valor);
}

/** La sesión de Claude del latido, o null si no viene o no es un objeto. Solo `vencida === true` la da por vencida. */
export function sesionClaudeDeEntrada(valor: unknown): SesionClaudeDelLatido | null {
  if (!esObjeto(valor)) return null;
  const vencida = valor.vencida === true;
  return {
    vencida,
    desde: vencida ? fechaIsoOMilisegundos(valor.desde) : null,
    revisadaEn: fechaIsoOMilisegundos(valor.revisadaEn),
  };
}

/** Un entero de 0 a 100, o null si no es un entero o se sale de ese rango (no se acota: un dato raro no cuenta). */
function enteroDeCupo(valor: unknown): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor <= 100 ? valor : null;
}

/** Los cupos del latido, o null si no vienen o alguno de los tres no es un entero de 0 a 100. */
export function cuposDeEntrada(valor: unknown): CuposDelLatido | null {
  if (!esObjeto(valor)) return null;
  const cupos = enteroDeCupo(valor.cupos);
  const enFila = enteroDeCupo(valor.enFila);
  const corriendo = enteroDeCupo(valor.corriendo);
  return cupos === null || enFila === null || corriendo === null ? null : { cupos, enFila, corriendo };
}

/** Una espera del latido (tarjeta, motivo, tipo y contra quién choca), o null si no trae tarjeta. */
function esperaDeEntrada(valor: unknown): EsperaDelLatido | null {
  if (!esObjeto(valor)) return null;
  const tarjetaId = textoCorto(valor.tarjetaId, 60);
  if (!tarjetaId) return null;
  return {
    tarjetaId,
    motivo: textoCorto(valor.motivo, 160),
    tipo: enLista(TIPOS_DE_ESPERA, valor.tipo),
    contra: textoCorto(valor.contra, 60) || null,
  };
}

/**
 * El latido como queda guardado, o null si el cuerpo no es un objeto. Recorta y valida todo: hasta
 * MAXIMO_DE_TAREAS tareas, textos cortos, porcentajes de 0 a 100 y links solo de claude.ai, github.com o del CRM.
 */
export function latidoDeEntrada(cuerpo: unknown, ahora: Date, hostPropio: string | null = null): LatidoGuardado | null {
  if (!esObjeto(cuerpo)) return null;
  const tareas = (Array.isArray(cuerpo.tareas) ? cuerpo.tareas : [])
    .slice(0, MAXIMO_DE_TAREAS)
    .map((tarea) => tareaDeEntrada(tarea, hostPropio))
    .filter((tarea): tarea is TareaDelLatido => tarea !== null);
  const esperas = (Array.isArray(cuerpo.esperas) ? cuerpo.esperas : [])
    .slice(0, MAXIMO_DE_ESPERAS)
    .map(esperaDeEntrada)
    .filter((espera): espera is EsperaDelLatido => espera !== null);
  return {
    recibidoEn: ahora.toISOString(),
    nombre: textoCorto(cuerpo.nombre, 40) || "aizen1",
    tareas,
    carga: cargaDeEntrada(cuerpo.carga),
    uso: usoDeEntrada(cuerpo.uso),
    pausaUso: pausaUsoDeEntrada(cuerpo.pausaUso),
    sesionClaude: sesionClaudeDeEntrada(cuerpo.sesionClaude),
    esperas,
    cupos: cuposDeEntrada(cuerpo.cupos),
  };
}

/** El JSON guardado en la AppSetting, de vuelta a un latido (null si está dañado). */
export function latidoGuardado(texto: string | null | undefined, hostPropio: string | null = null): LatidoGuardado | null {
  if (!texto) return null;
  try {
    const dato: unknown = JSON.parse(texto);
    if (!esObjeto(dato)) return null;
    const recibido = fechaIso(dato.recibidoEn);
    if (!recibido) return null;
    return latidoDeEntrada(dato, new Date(recibido), hostPropio);
  } catch {
    return null;
  }
}

/* ──────────────────────────────────────────────────────────────── apagado, semáforo, palabras ── */

/** ¿El Coordinador está apagado o sin conexión? Sin latido, o con el último de hace más de 2 minutos. */
export function estaApagado(recibidoEn: string | null | undefined, ahora: Date): boolean {
  if (!recibidoEn) return true;
  const milis = Date.parse(recibidoEn);
  if (!Number.isFinite(milis)) return true;
  return ahora.getTime() - milis > MINUTOS_SIN_LATIDO * 60_000;
}

/**
 * Verde si todo está bajo 70 %; amarillo de 70 a 85 % (o si espera que el PC se desocupe, o queda poco
 * disco); rojo si pasa de 85 % o el disco libre es muy poco. Sin datos de carga, null.
 */
export function semaforoDeLaCarga(carga: CargaDelLatido | null): Semaforo | null {
  if (!carga) return null;
  const medidas = [carga.cpu, carga.memoriaPorciento].filter((valor): valor is number => valor !== null);
  if (!medidas.length && carga.discoLibreGb === null) return null;
  const peor = medidas.length ? Math.max(...medidas) : 0;
  const disco = carga.discoLibreGb;
  if (peor > LIMITE_ROJO || (disco !== null && disco < DISCO_LIBRE_ROJO_GB)) return "rojo";
  if (peor >= LIMITE_AMARILLO || carga.esperandoPc || (disco !== null && disco < DISCO_LIBRE_AMARILLO_GB)) return "amarillo";
  return "verde";
}

export const NOMBRE_DE_LA_ETAPA: Record<EtapaVisible, string> = {
  planeando: "Planeando",
  construyendo: "Construyendo",
  probando: "Probando",
  revisando: "Revisando",
  subiendo: "Subiendo",
  vigilando: "Vigilando (30 min)",
};

export const NOMBRE_DEL_LUGAR: Record<Lugar, string> = {
  aizen1: "aizen1",
  nube: "Nube de Claude",
  github: "GitHub Actions",
};

export const NOMBRE_DEL_MODELO: Record<Modelo, string> = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku" };

/** La etapa que se ve según el estado de la tarjeta, cuando el latido no dice nada de ella. */
export function etapaDelEstado(estado: string): EtapaVisible | null {
  if (estado === "PLANEANDO") return "planeando";
  if (estado === "EN_CURSO") return "construyendo";
  if (estado === "SUBIENDO") return "subiendo";
  return null;
}

/** "hace 14 min", "hace 2 h 5 min", "hace un momento". */
export function haceTexto(milisegundos: number): string {
  const minutos = Math.floor(Math.max(0, milisegundos) / 60_000);
  if (minutos < 1) return "hace un momento";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `hace ${horas} h ${resto} min` : `hace ${horas} h`;
}

/** "14 min", "1 h 5 min", "menos de 1 min": cuánto duró algo. */
export function duracionTexto(minutos: number | null): string {
  if (minutos === null) return "—";
  if (minutos < 1) return "menos de 1 min";
  const redondo = Math.round(minutos);
  if (redondo < 60) return `${redondo} min`;
  const horas = Math.floor(redondo / 60);
  const resto = redondo % 60;
  return resto ? `${horas} h ${resto} min` : `${horas} h`;
}

/** Minutos en la nube sin "resultado:" a partir de los cuales sale la alerta MEDIA (la misma espera de `esperarResultado`). */
export const MINUTOS_NUBE_LARGA = 120;

export type TareaLargaEnLaNube = { tarjetaId: string; titulo: string; minutos: number; linkSesion: string | null };

/** La clave de la alerta de una tarjeta que lleva mucho en la nube: `coordinador:nube-larga:<id>`. */
export function claveAlertaNubeLarga(tarjetaId: string): string {
  return `coordinador:nube-larga:${tarjetaId}`;
}

/**
 * Tareas en la nube con más de 120 min de espera y sin "resultado:" todavía (etapa construyendo o revisando: al llegar el
 * commit "resultado:" la etapa cambia). Sin `desdeNube` (aizen1, orquestador, Coordinador viejo) no cuenta.
 */
export function tareasLargasEnLaNube(latido: Pick<LatidoGuardado, "tareas"> | null, ahora: Date): TareaLargaEnLaNube[] {
  if (!latido) return [];
  const salida: TareaLargaEnLaNube[] = [];
  for (const tarea of latido.tareas) {
    if (tarea.lugar !== "nube" || !tarea.desdeNube) continue;
    if (tarea.etapa !== "construyendo" && tarea.etapa !== "revisando") continue;
    const desde = Date.parse(tarea.desdeNube);
    if (!Number.isFinite(desde)) continue;
    const minutos = (ahora.getTime() - desde) / 60_000;
    if (minutos > MINUTOS_NUBE_LARGA) salida.push({ tarjetaId: tarea.tarjetaId, titulo: tarea.titulo, minutos: Math.floor(minutos), linkSesion: tarea.linkSesion });
  }
  return salida;
}

/** "intento 2" o "reparación 1 de 3" (la reparación va primero: es lo más importante). */
export function enQueVa(tarea: Pick<TareaDelLatido, "intento" | "reparacion" | "reparacionDe">): string {
  if (tarea.reparacion && tarea.reparacion > 0) {
    return `reparación ${tarea.reparacion}${tarea.reparacionDe ? ` de ${tarea.reparacionDe}` : ""}`;
  }
  return `intento ${Math.max(1, tarea.intento ?? 1)}`;
}

const HORA_BOGOTA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit", hour12: true });

/** "3:00 p. m." (hora de Bogotá). */
export function horaDeBogotaTexto(iso: string | null): string | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  return HORA_BOGOTA.format(new Date(iso));
}

/** "Sin límite" o "Límite alcanzado, se reinicia a las 3:00 p. m.". */
export function textoDelUso(uso: UsoDelLatido | null, ahora: Date): string {
  if (!uso || !uso.limiteAlcanzado) return "Sin límite";
  const quien = uso.motor === "codex" ? "Codex" : "Claude";
  const reinicio = uso.reiniciaEn && Date.parse(uso.reiniciaEn) > ahora.getTime() ? horaDeBogotaTexto(uso.reiniciaEn) : null;
  return reinicio ? `Límite de ${quien} alcanzado, se reinicia a las ${reinicio}` : `Límite de ${quien} alcanzado`;
}

/* ───────────────────────────────────────────────────────────────── pausa por uso de Claude ── */

/** El interruptor y el umbral de la pausa por uso (AppSetting `tablero:pausa-uso-claude:<negocio>`). Sin fila: prendida al 80 %. */
export type AjusteDePausaUso = { activa: boolean; umbral: number };

export const PAUSA_USO_POR_DEFECTO: AjusteDePausaUso = { activa: true, umbral: 80 };
export const UMBRAL_DE_PAUSA_MINIMO = 50;
export const UMBRAL_DE_PAUSA_MAXIMO = 95;

/** El umbral (50 a 95), o null si no es un número razonable. */
export function umbralDePausaValido(valor: unknown): number | null {
  const numero = typeof valor === "number" ? valor : typeof valor === "string" && valor.trim() ? Number(valor) : NaN;
  if (!Number.isFinite(numero)) return null;
  const entero = Math.round(numero);
  return entero >= UMBRAL_DE_PAUSA_MINIMO && entero <= UMBRAL_DE_PAUSA_MAXIMO ? entero : null;
}

/** Lo guardado en la AppSetting (JSON { activa, umbral }) de vuelta a un ajuste; lo dañado o ausente vuelve al valor por defecto. */
export function ajusteDePausaUsoDeValor(texto: string | null | undefined): AjusteDePausaUso {
  if (!texto) return { ...PAUSA_USO_POR_DEFECTO };
  try {
    const dato: unknown = JSON.parse(texto);
    if (!esObjeto(dato)) return { ...PAUSA_USO_POR_DEFECTO };
    return { activa: dato.activa !== false, umbral: umbralDePausaValido(dato.umbral) ?? PAUSA_USO_POR_DEFECTO.umbral };
  } catch {
    return { ...PAUSA_USO_POR_DEFECTO };
  }
}

const DIA_BOGOTA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", weekday: "short", day: "numeric", month: "short" });

/** "lun 27 oct, 3:20 p. m." (hora de Bogotá). */
export function fechaYHoraDeBogotaTexto(iso: string | null): string | null {
  const hora = horaDeBogotaTexto(iso);
  if (!hora || !iso) return null;
  const dia = DIA_BOGOTA.format(new Date(iso)).replace(/[,.]/g, "");
  return `${dia}, ${hora}`.replace(/[\u00a0\u202f]/g, " ");
}

const DIA_DE_LA_SEMANA_BOGOTA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", weekday: "long" });

/** El día de la semana y la hora de Bogotá de una fecha ISO: { dia: "lunes", hora: "3:00 p. m." }; null si no sirve. */
export function diaYHoraDeBogotaTexto(iso: string | null): { dia: string; hora: string } | null {
  const hora = horaDeBogotaTexto(iso);
  if (!hora || !iso) return null;
  return { dia: DIA_DE_LA_SEMANA_BOGOTA.format(new Date(iso)), hora: hora.replace(/[\u00a0\u202f]/g, " ") };
}

export type EstadoDelUsoDeClaude = "pausado" | "sin_lectura" | "normal" | "sin_dato" | "apagado";

/** "sesión 42 % · semana 63 %" (lo que haya); "" si no hay ninguno. */
export function porcentajesTexto(pausa: Pick<PausaUsoDelLatido, "sesion" | "semana"> | null): string {
  const partes: string[] = [];
  if (pausa?.sesion) partes.push(`sesión ${Math.round(pausa.sesion.porcentaje)} %`);
  if (pausa?.semana) partes.push(`semana ${Math.round(pausa.semana.porcentaje)} %`);
  return partes.join(" · ");
}

/**
 * Lo que dice el panel del uso de Claude. `ajuste` es lo que el CRM tiene guardado (el interruptor manda sobre lo que dijo el
 * último latido). Pausado: "Pausado por uso de Claude hasta lun 27 oct, 3:20 p. m. (sesión 82 % · semana 63 %)".
 * Sin poder leer: "No pude leer el uso de Claude desde las 3:20 p. m.". Normal: "Uso de Claude: sesión 42 % · semana 63 %".
 */
export function textoDelUsoDeClaude(pausa: PausaUsoDelLatido | null, ajuste: AjusteDePausaUso): { estado: EstadoDelUsoDeClaude; texto: string } {
  if (!pausa) return { estado: "sin_dato", texto: "Uso de Claude: sin dato (el Coordinador todavía no lo manda)" };
  const porcentajes = porcentajesTexto(pausa);
  if (pausa.pausado && ajuste.activa) {
    const hasta = fechaYHoraDeBogotaTexto(pausa.reiniciaEn);
    return { estado: "pausado", texto: `Pausado por uso de Claude${hasta ? ` hasta ${hasta}` : ""}${porcentajes ? ` (${porcentajes})` : ""}` };
  }
  if (pausa.sinLeerDesde) {
    const desde = horaDeBogotaTexto(pausa.sinLeerDesde)?.replace(/[\u00a0\u202f]/g, " ");
    return { estado: "sin_lectura", texto: `No pude leer el uso de Claude${desde ? ` desde las ${desde}` : ""}` };
  }
  if (!porcentajes) return { estado: "sin_dato", texto: "Uso de Claude: sin lectura todavía" };
  return { estado: ajuste.activa ? "normal" : "apagado", texto: `Uso de Claude: ${porcentajes}${ajuste.activa ? "" : " (la pausa está apagada)"}` };
}

/* ───────────────────────────────────────────────────────────────── sesión de Claude vencida ── */

/**
 * "En pausa: sesión de Claude vencida desde las 12:02 a. m. Para volver: en aizen1, `claude auth login`", o null si la sesión
 * no está vencida. Cuando sale, manda sobre el texto del uso de Claude (el Coordinador está parado por esto, no por el uso).
 */
export function textoDeSesionClaude(sesion: SesionClaudeDelLatido | null): string | null {
  if (!sesion?.vencida) return null;
  const desde = horaDeBogotaTexto(sesion.desde)?.replace(/[\u00a0\u202f]/g, " ");
  const primera = `En pausa: sesión de Claude vencida${desde ? ` desde las ${desde}` : ""}`;
  // "12:02 a. m." ya termina en punto: no se repite.
  return `${primera.endsWith(".") ? primera : `${primera}.`} Para volver: en aizen1, \`claude auth login\``;
}

/* ───────────────────────────────────────────────────────────────────────────── lo de HOY ── */

export type FilaDeHistorial = { tarjetaId: string; titulo: string; creadoEn: Date; despues: unknown };
export type FilaDeReparacion = { tarjetaId: string; creadoEn: Date };

export type TrabajoDeHoy = {
  tarjetaId: string;
  titulo: string;
  resultado: "terminada" | "fallo";
  /** Desde que la tomó el Coordinador hasta que terminó o falló (minutos), o null si no se sabe. */
  duracionMinutos: number | null;
  /** Cuántas veces se reparó en el día. */
  reparaciones: number;
  cuando: string;
};

export type HoyVista = {
  terminadas: number;
  falladas: number;
  reparadas: number;
  trabajos: TrabajoDeHoy[];
};

const comoObjeto = (valor: unknown): Record<string, unknown> => (esObjeto(valor) ? valor : {});

/**
 * Lo de hoy con el historial de las tarjetas (filas del Coordinador, desde unas horas antes de hoy para saber
 * cuándo empezó cada una) y las reparaciones de hoy. Cada tarjeta cuenta su ÚLTIMO resultado del día
 * (terminada o falló); `reparadas` son las veces que el Coordinador reparó algo hoy.
 */
export function armarHoy(desde: Date, hasta: Date, filas: readonly FilaDeHistorial[], reparaciones: readonly FilaDeReparacion[]): HoyVista {
  const ordenadas = [...filas].sort((a, b) => a.creadoEn.getTime() - b.creadoEn.getTime());
  const primera = new Map<string, number>();
  const ultimo = new Map<string, { resultado: "terminada" | "fallo"; fila: FilaDeHistorial }>();
  for (const fila of ordenadas) {
    const tiempo = fila.creadoEn.getTime();
    const despues = comoObjeto(fila.despues);
    const esSubida = Object.keys(comoObjeto(despues.subida)).length > 0;
    const esError = despues.estado === "ERROR";
    if (!esSubida && !esError) {
      // Un paso más del trabajo: sirve para saber cuándo empezó.
      if (!primera.has(fila.tarjetaId)) primera.set(fila.tarjetaId, tiempo);
      continue;
    }
    if (tiempo < desde.getTime() || tiempo >= hasta.getTime()) continue;
    if (!primera.has(fila.tarjetaId)) primera.set(fila.tarjetaId, tiempo);
    ultimo.set(fila.tarjetaId, { resultado: esSubida ? "terminada" : "fallo", fila });
  }
  const reparadasPorTarjeta = new Map<string, number>();
  let reparadas = 0;
  for (const reparacion of reparaciones) {
    const tiempo = reparacion.creadoEn.getTime();
    if (tiempo < desde.getTime() || tiempo >= hasta.getTime()) continue;
    reparadas += 1;
    reparadasPorTarjeta.set(reparacion.tarjetaId, (reparadasPorTarjeta.get(reparacion.tarjetaId) ?? 0) + 1);
  }
  const trabajos: TrabajoDeHoy[] = [...ultimo.entries()]
    .map(([tarjetaId, { resultado, fila }]) => {
      const inicio = primera.get(tarjetaId);
      const minutos = inicio === undefined ? null : Math.max(0, (fila.creadoEn.getTime() - inicio) / 60_000);
      return {
        tarjetaId,
        titulo: fila.titulo,
        resultado,
        duracionMinutos: minutos === null ? null : Math.round(minutos * 10) / 10,
        reparaciones: reparadasPorTarjeta.get(tarjetaId) ?? 0,
        cuando: fila.creadoEn.toISOString(),
      };
    })
    .sort((a, b) => Date.parse(b.cuando) - Date.parse(a.cuando));
  return {
    terminadas: trabajos.filter((trabajo) => trabajo.resultado === "terminada").length,
    falladas: trabajos.filter((trabajo) => trabajo.resultado === "fallo").length,
    reparadas,
    trabajos,
  };
}

/** Desde (incluido) y hasta (sin incluir) del día de hoy en Bogotá (UTC-5, sin horario de verano), en UTC. */
export function rangoDeHoyEnBogota(ahora: Date): { desde: Date; hasta: Date } {
  const CINCO_HORAS = 5 * 3_600_000;
  const DIA = 24 * 3_600_000;
  const local = ahora.getTime() - CINCO_HORAS;
  const desde = new Date(local - (((local % DIA) + DIA) % DIA) + CINCO_HORAS);
  return { desde, hasta: new Date(desde.getTime() + DIA) };
}

/** Cuántos días mira la medición de preguntas previas (29-nov-2026). */
export const DIAS_DE_MEDICION_DE_PREGUNTAS = 7;

export type MedicionDePreguntas = {
  dias: number;
  /** Tarjetas distintas que preguntaron antes de planear en esos días. */
  tarjetasPreguntadas: number;
  /** Preguntas hechas (una tarjeta puede hacer hasta 3 rondas). */
  preguntas: number;
  respuestasLlegadas: number;
  esperando: number;
  /** Minutos de cada espera: de `cuando` a `respondidaEn`, o a ahora si sigue sin respuesta. */
  minutosEsperando: { mediana: number | null; maximo: number | null };
};

export const MEDICION_DE_PREGUNTAS_VACIA: MedicionDePreguntas = {
  dias: DIAS_DE_MEDICION_DE_PREGUNTAS,
  tarjetasPreguntadas: 0,
  preguntas: 0,
  respuestasLlegadas: 0,
  esperando: 0,
  minutosEsperando: { mediana: null, maximo: null },
};

/**
 * La medición de las preguntas previas (resultado.preguntasPrevias[]) de los últimos 7 días. Pura: recibe los resultados de las
 * tarjetas y la hora de ahora. Una pregunta cuenta si se hizo en los últimos 7 días.
 */
export function medicionDePreguntasPrevias(resultados: readonly unknown[], ahora: Date): MedicionDePreguntas {
  const desde = ahora.getTime() - DIAS_DE_MEDICION_DE_PREGUNTAS * 86_400_000;
  const esperas: number[] = [];
  let tarjetas = 0;
  let respuestas = 0;
  let esperando = 0;
  for (const resultado of resultados) {
    const dato = resultado && typeof resultado === "object" && !Array.isArray(resultado) ? (resultado as Record<string, unknown>) : {};
    const historial = Array.isArray(dato.preguntasPrevias) ? dato.preguntasPrevias : dato.preguntaPrevia ? [dato.preguntaPrevia] : [];
    let cuenta = false;
    for (const fila of historial) {
      if (!fila || typeof fila !== "object") continue;
      const { cuando, respondidaEn } = fila as Record<string, unknown>;
      const inicio = typeof cuando === "string" ? Date.parse(cuando) : NaN;
      if (Number.isNaN(inicio) || inicio < desde || inicio > ahora.getTime()) continue;
      cuenta = true;
      const fin = typeof respondidaEn === "string" ? Date.parse(respondidaEn) : NaN;
      if (Number.isNaN(fin)) esperando += 1;
      else respuestas += 1;
      const hasta = Number.isNaN(fin) ? ahora.getTime() : fin;
      esperas.push(Math.max(0, Math.round((hasta - inicio) / 60_000)));
    }
    if (cuenta) tarjetas += 1;
  }
  const orden = [...esperas].sort((a, b) => a - b);
  const mitad = Math.floor(orden.length / 2);
  const mediana = orden.length ? (orden.length % 2 ? orden[mitad] : Math.round((orden[mitad - 1] + orden[mitad]) / 2)) : null;
  return {
    dias: DIAS_DE_MEDICION_DE_PREGUNTAS,
    tarjetasPreguntadas: tarjetas,
    preguntas: esperas.length,
    respuestasLlegadas: respuestas,
    esperando,
    minutosEsperando: { mediana, maximo: orden.length ? orden[orden.length - 1] : null },
  };
}

/** Cuántos días mira el contador de decisiones faltantes y cuántas líneas muestra (29-nov-2026). */
export const DIAS_DE_DECISIONES_FALTANTES = 7;
export const LINEAS_DE_DECISIONES_FALTANTES = 5;
const CATEGORIAS_DE_DECISION_FALTANTE = ["plata", "politica", "caso_raro", "clienta"] as const;

export type MedicionDeDecisionesFaltantes = {
  dias: number;
  total: number;
  porCategoria: Record<(typeof CATEGORIAS_DE_DECISION_FALTANTE)[number], number>;
  /** Las últimas 5, la más nueva primero: «faltaba X; asumió Y» con su tarjeta y su fecha. */
  ultimas: { linea: string; tarjetaId: string | null; titulo: string | null; cuando: string }[];
};

export const MEDICION_DE_DECISIONES_VACIA: MedicionDeDecisionesFaltantes = {
  dias: DIAS_DE_DECISIONES_FALTANTES,
  total: 0,
  porCategoria: { plata: 0, politica: 0, caso_raro: 0, clienta: 0 },
  ultimas: [],
};

/**
 * El contador de decisiones faltantes de los últimos 7 días. Pura: recibe las filas de IntentoTarjeta y cuenta SOLO las de
 * categoria 'decision_faltante'. La causa tiene la forma «Decisión faltante (<categoría>): faltaba X; asumió Y».
 */
export function medicionDeDecisionesFaltantes(
  intentos: readonly { categoria?: unknown; causa?: unknown; creadoEn?: unknown; tarjetaId?: unknown; titulo?: unknown }[],
  ahora: Date,
): MedicionDeDecisionesFaltantes {
  const desde = ahora.getTime() - DIAS_DE_DECISIONES_FALTANTES * 86_400_000;
  const medicion: MedicionDeDecisionesFaltantes = { ...MEDICION_DE_DECISIONES_VACIA, porCategoria: { ...MEDICION_DE_DECISIONES_VACIA.porCategoria }, ultimas: [] };
  const validas: { cuando: number; fila: (typeof intentos)[number]; categoria: string; linea: string }[] = [];
  for (const fila of intentos ?? []) {
    if (!fila || fila.categoria !== "decision_faltante") continue;
    const cuando = fila.creadoEn instanceof Date ? fila.creadoEn.getTime() : typeof fila.creadoEn === "string" ? Date.parse(fila.creadoEn) : NaN;
    if (Number.isNaN(cuando) || cuando < desde || cuando > ahora.getTime()) continue;
    const causa = typeof fila.causa === "string" ? fila.causa : "";
    const partes = /^Decisión faltante \(([a-z_]+)\):\s*([\s\S]*)$/.exec(causa);
    validas.push({ cuando, fila, categoria: partes?.[1] ?? "", linea: (partes?.[2] ?? causa).trim() });
  }
  for (const { categoria } of validas) {
    medicion.total += 1;
    if ((CATEGORIAS_DE_DECISION_FALTANTE as readonly string[]).includes(categoria)) medicion.porCategoria[categoria as keyof MedicionDeDecisionesFaltantes["porCategoria"]] += 1;
  }
  medicion.ultimas = validas
    .sort((a, b) => b.cuando - a.cuando)
    .slice(0, LINEAS_DE_DECISIONES_FALTANTES)
    .map(({ cuando, fila, linea }) => ({
      linea,
      tarjetaId: typeof fila.tarjetaId === "string" ? fila.tarjetaId : null,
      titulo: typeof fila.titulo === "string" ? fila.titulo : null,
      cuando: new Date(cuando).toISOString(),
    }));
  return medicion;
}
