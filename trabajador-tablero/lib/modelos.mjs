// Qué modelo de Claude usa el Coordinador en cada paso (23-oct-2026, pedido de Alexander).
// REGLAS FIJAS EN CÓDIGO: ninguna IA decide el modelo. Todo sale de datos que la tarjeta ya trae.
//
//   planear   -> desde el 11-dic-2026, la regla de planeacion (más abajo, modeloParaPlanear): Haiku para las chicas (0 puntos) y las
//                "Ajustar T-n a tu respuesta"; Opus solo con riesgo ALTO y tarea que NO es chica, o si toca migración, zona protegida
//                o dinero; Sonnet el resto. (Antes: Opus si la tarea era "difícil" por palabras/largo; hoy 24 de 27 planes salían en Opus.)
//   construir -> Sonnet.      revisar -> Sonnet.      subagentes -> Sonnet.      revisarSeguridad -> Opus.
//   Cambios con fecha (29-oct-2026): modelos.desde = [{ fecha, paso, modelo }] (p. ej. construir -> Opus desde el 30-oct).
//   leer      -> Haiku (pasos que solo leen o resumen: hoy, mirar el uso del plan con `claude -p /usage`).
//   Regla del dueño (27-nov-2026, CAMBIOS_DE_MODELO_DEL_CODIGO): planear (sencilla y difícil) -> Opus; construir, revisar,
//   revisarSeguridad, subagentes y reparar -> Sonnet. Una línea de modelos.desde con fecha posterior lo puede cambiar.
//
// Los nombres de modelo se cambian en config.local.json -> modelos (ver MODELOS_POR_DEFECTO).
import { archivosDelPlan, moduloDe } from "./choques.mjs";
import { MEDIR_POR_DEFECTO, medirTarjeta } from "./medir.mjs";
import { zonasTocadas } from "./zonas.mjs";

/**
 * `planear` = el modelo para tareas DIFÍCILES (por eso sigue llamándose igual que antes: una config vieja
 * con "planear": "opus" sigue funcionando). `planearSencillo` = el de las tareas sencillas.
 */
export const MODELOS_POR_DEFECTO = {
  planear: "opus",
  planearSencillo: "sonnet",
  // 11-dic-2026: el de las tareas chicas (0 puntos al medir) y las «Ajustar T-n a tu respuesta». Id completo de Haiku 5.5 (comprobado con `claude --model`).
  planearChica: "claude-haiku-5-5",
  construir: "sonnet",
  revisar: "sonnet",
  // 29-oct-2026 (como la Software Factory): el revisor de SEGURIDAD de la revisión de los 4 va en Opus; experiencia, diseño
  // y código usan `revisar`.
  revisarSeguridad: "opus",
  subagentes: "sonnet",
  // 27-nov-2026: la 2ª reparación por la misma causa (estrategia "opus" de diagnostico.mjs) usa este modelo.
  reparar: "sonnet",
  leer: "haiku",
};

/**
 * Modelo de la revisión previa de decisiones del dueño (29-nov-2026): FIJO en código. No sale de la config ni de `modelos.desde`
 * y no está en MODELOS_POR_DEFECTO, para que nadie lo pueda subir a Opus (es un paso corto y barato).
 */
export const MODELO_DE_LA_REVISION_PREVIA = "sonnet";

/** Los pasos que acepta `modelos.desde` (los de MODELOS_POR_DEFECTO). */
export const PASOS_CON_MODELO = Object.keys(MODELOS_POR_DEFECTO);

/**
 * Cambios de modelo CON FECHA (29-oct-2026): `modelos.desde: [{ fecha: "2026-10-30T12:00:00Z", paso: "construir", modelo: "opus" }]`.
 * Así un cambio entra solo a la hora pedida (p. ej. cuando se reinicia el uso semanal), sin que nadie edite la config.
 * Valida y normaliza: -> { desde: [{ fecha (ISO), paso, modelo }], errores: [...] }.
 */
export function cambiosDeModeloConFecha(valor) {
  const errores = [];
  if (valor === undefined || valor === null) return { desde: [], errores };
  if (!Array.isArray(valor)) return { desde: [], errores: ['modelos.desde: una lista de { "fecha", "paso", "modelo" }.'] };
  const desde = [];
  valor.forEach((entrada, i) => {
    const fecha = typeof entrada?.fecha === "string" && /^\d{4}-\d{2}-\d{2}T/.test(entrada.fecha) ? Date.parse(entrada.fecha) : NaN;
    const fechaBien = Number.isFinite(fecha);
    const pasoBien = PASOS_CON_MODELO.includes(entrada?.paso);
    const modeloBien = typeof entrada?.modelo === "string" && /^[\w.:-]+$/.test(entrada.modelo.trim());
    if (!fechaBien) errores.push(`modelos.desde[${i}].fecha: una fecha ISO con hora (p. ej. "2026-10-30T12:00:00Z").`);
    if (!pasoBien) errores.push(`modelos.desde[${i}].paso: uno de ${PASOS_CON_MODELO.join(", ")}.`);
    if (!modeloBien) errores.push(`modelos.desde[${i}].modelo: un nombre de modelo ("opus", "sonnet" o el id completo).`);
    if (fechaBien && pasoBien && modeloBien) desde.push({ fecha: new Date(fecha).toISOString(), paso: entrada.paso, modelo: entrada.modelo.trim() });
  });
  return { desde, errores };
}

/**
 * Los cambios con fecha que trae el CÓDIGO (como `modelos.desde`, pero fijos). Van antes que los de la config: con la misma
 * fecha gana la config, y una línea de `modelos.desde` con fecha posterior cambia el paso que nombre.
 * 27-nov-2026 (regla del dueño): construir, revisar, revisarSeguridad, subagentes y reparar con Sonnet.
 * `leer` (Haiku) no se toca.
 */
export const CAMBIOS_DE_MODELO_DEL_CODIGO = Object.freeze(
  [
    // 11-dic-2026: planear y planearSencillo YA NO se fuerzan a Opus desde el código (la regla nueva, modeloParaPlanear, escoge entre
    // planearChica / planearSencillo / planear). Si config.local.json trae "planearSencillo": "opus", hay que quitarlo.
    ["construir", "sonnet"],
    ["revisar", "sonnet"],
    ["revisarSeguridad", "sonnet"],
    ["subagentes", "sonnet"],
    ["reparar", "sonnet"],
  ].map(([paso, modelo]) => Object.freeze({ fecha: "2026-11-27T00:00:00Z", paso, modelo })),
);

/**
 * Los modelos que valen AHORA: los de la config con, por paso, el cambio con fecha más reciente cuya fecha ya pasó (los del
 * código, CAMBIOS_DE_MODELO_DEL_CODIGO, y los de `modelos.desde`).
 */
export function modelosVigentes(config, ahora = Date.now()) {
  const modelos = { ...MODELOS_POR_DEFECTO, ...(config?.modelos ?? {}) };
  delete modelos.desde;
  const momento = ahora instanceof Date ? ahora.getTime() : Number(ahora);
  const vigentes = {};
  const desdeDeLaConfig = Array.isArray(config?.modelos?.desde) ? config.modelos.desde : [];
  for (const entrada of [...CAMBIOS_DE_MODELO_DEL_CODIGO, ...desdeDeLaConfig]) {
    const fecha = Date.parse(entrada?.fecha);
    if (!Number.isFinite(fecha) || fecha > momento || !entrada.paso || !entrada.modelo) continue;
    if (!vigentes[entrada.paso] || fecha >= vigentes[entrada.paso].fecha) vigentes[entrada.paso] = { fecha, modelo: entrada.modelo };
  }
  for (const [paso, { modelo }] of Object.entries(vigentes)) modelos[paso] = modelo;
  return modelos;
}

/** Cuántos caracteres de detalle hacen una tarea "larga". */
export const DETALLE_LARGO = 1200;
/** Cuántos módulos distintos (carpetas del código) nombrados hacen una tarea "de varios módulos". */
export const MODULOS_PARA_DIFICIL = 3;

/** Una marca puesta en el título o el detalle de la tarjeta: "#dificil", "[dificil]" o "[opus]". */
const MARCA_DIFICIL = /#dif[ií]cil\b|\[\s*dif[ií]cil\s*\]|\[\s*opus\s*\]/i;
/** Palabras que casi siempre son trabajo grande o delicado. */
const PALABRAS_DIFICILES =
  /\b(arquitectura|refactor\w*|rediseñ\w*|reescrib\w*|seguridad|autenticaci[oó]n|concurrencia)\b/i;

/**
 * ¿La tarea es difícil? Devuelve { dificil, motivos } con los motivos en palabras sencillas.
 * Reglas (basta UNA):
 *  1. Es un reintento (la tarjeta ya falló antes: intentos > 1).
 *  2. Tiene la marca #dificil, [dificil] o [opus] en el título o el detalle.
 *  3. Toca la base: nombra prisma/ o migraciones, o dice "migración", "prisma" o "esquema".
 *  4. Toca 3 módulos distintos o más (según las rutas que nombra), o los dos repos (gestion y aizencrm).
 *  5. El detalle es largo (más de 1200 caracteres).
 *  6. Trae una palabra de trabajo grande: arquitectura, refactor, rediseño, reescribir, seguridad,
 *     autenticación, concurrencia.
 */
export function dificultadDeLaTarea(tarjeta) {
  const titulo = String(tarjeta?.titulo ?? "");
  const detalle = String(tarjeta?.detalle ?? "");
  const texto = `${titulo}\n${detalle}`;
  const motivos = [];

  if (Number(tarjeta?.intentos) > 1) motivos.push(`es el intento ${tarjeta.intentos} (ya falló antes)`);
  if (MARCA_DIFICIL.test(texto)) motivos.push("trae la marca de difícil");

  const rutas = archivosDelPlan(texto);
  if (rutas.some((ruta) => /^(src\/)?prisma\b/.test(ruta) || /migrations?\b/.test(ruta)) || /\b(migraci[oó]n(?:es)?|prisma|esquema)\b/i.test(texto)) {
    motivos.push("toca la base de datos (prisma / migraciones)");
  }
  const modulos = new Set(rutas.map(moduloDe).filter(Boolean));
  if (modulos.size >= MODULOS_PARA_DIFICIL) motivos.push(`toca ${modulos.size} módulos distintos`);
  else if (/\baizencrm\b/i.test(texto) && /\bgestion\b/i.test(texto)) motivos.push("toca más de un repositorio");

  if (detalle.length > DETALLE_LARGO) motivos.push(`el detalle es largo (${detalle.length} caracteres)`);
  const palabra = texto.match(PALABRAS_DIFICILES)?.[1];
  if (palabra) motivos.push(`dice "${palabra.toLowerCase()}"`);

  return { dificil: motivos.length > 0, motivos };
}

/**
 * REGLA DE LA PLANEACIÓN (11-dic-2026, config `planeacion`; ver config.example.json). Sonnet por defecto:
 *  - HAIKU (modelos.planearChica): la tarea es chica de verdad (medir.mjs: "chica", 0 puntos, no viene de una reparación ni es el
 *    intento 2+) o es una tarjeta «Ajustar T-n a tu respuesta» (ajustes a lo que el dueño contestó);
 *  - OPUS (modelos.planear): toca migración o base de datos, una zona protegida o dinero (plata, pagos, comisiones, Meta Ads…),
 *    o riesgo ALTO (una tarjeta sin riesgo cuenta como ALTO) y la tarea NO es chica, o trae la marca [opus] / #dificil;
 *  - SONNET (modelos.planearSencillo): todo lo demás.
 * Lo de Opus manda sobre Haiku. Con `planeacion.activa: false` vuelve la regla vieja (dificultadDeLaTarea: palabras, largo, módulos).
 * -> { modelo, nivel: "haiku" | "sonnet" | "opus", motivos: [...] }
 */
export const PLANEACION_POR_DEFECTO = Object.freeze({
  activa: true,
  haikuSiEsChica: true,
  haikuSiEsAjustar: true,
  opusSiRiesgoAltoYNoEsChica: true,
  opusSiMigracionZonaODinero: true,
  opusSiMarca: true,
});

const ES_AJUSTAR = /^\s*ajustar\s+T-\d+\s+a\s+tu\s+respuesta/i;
/** Dinero: plata de la empresa o de clientes y gasto en Meta Ads. (No incluye "precio": las páginas SEO lo nombran siempre.) */
const TOCA_DINERO = /\b(plata|dinero|abonos?|saldos?|comisi[oó]n(?:es)?|pagos?|cobros?|reembolsos?|n[oó]mina|presupuesto|meta\s+ads|gastos?|facturas?|caja)\b/i;

export function modeloParaPlanear(config, tarjeta, ahora = Date.now()) {
  const modelos = modelosVigentes(config, ahora);
  const reglas = { ...PLANEACION_POR_DEFECTO, ...(config?.planeacion ?? {}) };
  const titulo = String(tarjeta?.titulo ?? "");
  const texto = `${titulo}\n${String(tarjeta?.detalle ?? "")}`;
  // Lo que dice "No tocar ..." no cuenta (igual que en medir.mjs).
  const sinNoTocar = texto
    .split(/\r?\n/)
    .filter((linea) => !/^[\s\-*•]*no\s+toc(?:ar|ar[aá]s?|ues?)\b/i.test(linea))
    .join("\n");

  const medida = medirTarjeta(tarjeta ?? {}, config?.medir ?? MEDIR_POR_DEFECTO);
  const esChica = medida.tamano === "chica";
  const sinHistoria = !(Number(tarjeta?.intentos) > 1) && !(Number(tarjeta?.reparaciones) > 0) && !tarjeta?.reparacion;
  const chicaDeVerdad = esChica && medida.puntos === 0 && sinHistoria && medida.razon !== "viene de una reparación";
  const esAjustar = ES_AJUSTAR.test(titulo);

  const motivosOpus = [];
  if (reglas.opusSiMigracionZonaODinero) {
    const rutas = archivosDelPlan(texto);
    if (rutas.some((ruta) => /^(src\/)?prisma\b/.test(ruta) || /migrations?\b/.test(ruta)) || /\b(migraci[oó]n(?:es)?|prisma|esquema)\b/i.test(sinNoTocar)) motivosOpus.push("toca la base de datos (migración / prisma)");
    const zonas = config?.repos?.[tarjeta?.repo]?.zonasProtegidas ?? {};
    const zonasDelTexto = Object.keys(zonasTocadas(rutas, zonas));
    const zonasDeLaTarjeta = Array.isArray(tarjeta?.zonasAprobadas) ? tarjeta.zonasAprobadas : [];
    const todas = [...new Set([...zonasDelTexto, ...zonasDeLaTarjeta])];
    if (todas.length) motivosOpus.push(`toca una zona protegida (${todas.join(", ")})`);
    const dinero = sinNoTocar.match(TOCA_DINERO)?.[1];
    if (dinero) motivosOpus.push(`toca dinero ("${dinero.toLowerCase()}")`);
  }
  if (reglas.opusSiMarca && MARCA_DIFICIL.test(texto)) motivosOpus.push("trae la marca de difícil");
  // Sin riesgo cuenta como ALTO (así lo trata el CRM): por eso la tarea chica es la que salva el ahorro.
  if (reglas.opusSiRiesgoAltoYNoEsChica && tarjeta?.riesgo !== "BAJO" && !esChica) motivosOpus.push(`riesgo ${tarjeta?.riesgo ?? "sin marcar (cuenta como ALTO)"} y la tarea no es chica`);
  if (motivosOpus.length) return { modelo: modelos.planear, nivel: "opus", motivos: motivosOpus };

  if (reglas.haikuSiEsAjustar && esAjustar) return { modelo: modelos.planearChica, nivel: "haiku", motivos: ["es un ajuste a lo que respondió el dueño"] };
  if (reglas.haikuSiEsChica && chicaDeVerdad) return { modelo: modelos.planearChica, nivel: "haiku", motivos: ["tarea chica (0 puntos)"] };
  return { modelo: modelos.planearSencillo, nivel: "sonnet", motivos: [] };
}

/** El modelo de cada paso para esta tarjeta. `paso`: planear | construir | revisar | revisarSeguridad | subagentes | reparar | leer. */
// Con `ahora`: respeta los cambios con fecha (`modelos.desde`) que ya entraron (construir -> Opus desde el 30-oct, p. ej.).
export function modeloDelPaso(config, paso, tarjeta = null, ahora = Date.now()) {
  const modelos = modelosVigentes(config, ahora);
  if (paso === "planear") {
    // Regla vieja solo con planeacion.activa: false (11-dic-2026: la nueva es modeloParaPlanear).
    if (config?.planeacion?.activa === false) return dificultadDeLaTarea(tarjeta).dificil ? modelos.planear : modelos.planearSencillo;
    return modeloParaPlanear(config, tarjeta ?? {}, ahora).modelo;
  }
  return modelos[paso];
}

/** "opus" / "claude-sonnet-4-5" -> "Opus" / "Sonnet"; un nombre raro se deja como viene. */
export function nombreDelModelo(modelo) {
  const texto = String(modelo ?? "");
  const familia = texto.match(/opus|sonnet|haiku/i)?.[0]?.toLowerCase();
  return familia ? familia[0].toUpperCase() + familia.slice(1) : texto;
}
