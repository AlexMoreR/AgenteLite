// LAS CAPTURAS DE PANTALLA OBLIGATORIAS (parte 2 de 3 de «Revisores de Experiencia y Diseño obligatorios en toda tarjeta con
// pantallas»). Cuando un cambio toca pantallas (tocaPantallas de revisores.mjs), quien construyó tiene que dejar dos fotos en
// la rama — una en celular (375 px) y otra en computador — y avisarlo en el commit "resultado:" con líneas así:
//
//   CAPTURA: celular docs/capturas/ab12cd34/pantalla-celular.png
//   CAPTURA: computador docs/capturas/ab12cd34/pantalla-computador.png
//
// Este archivo lee esas líneas, dice qué falta y arma los enlaces fijos de GitHub para el dueño. Es puro: no corre procesos,
// no lee git ni el disco (quien lo llama pasa `existeEnLaRama`). Todavía no se conecta a etapas.mjs: eso es la parte 3.

import { tocaPantallas } from "./revisores.mjs";
import { webDeGithub } from "./git.mjs";

/** La carpeta donde tienen que estar las fotos. */
const CARPETA_DE_CAPTURAS = "docs/capturas/";

/** Quita tildes y pasa a minúsculas, para comparar sin fijarse en cómo lo escribió quien contestó. */
function sinTildes(texto) {
  return String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/** ¿Es una ruta aceptable? Relativa, bajo docs/capturas/, termina en .png, sin `..`, sin `\` ni espacios. */
function rutaValida(ruta) {
  if (typeof ruta !== "string" || !ruta.startsWith(CARPETA_DE_CAPTURAS) || !/\.png$/i.test(ruta)) return false;
  if (/[\\\s]/.test(ruta)) return false;
  return !ruta.split("/").some((parte) => parte === ".." || parte === "." || parte === "");
}

/**
 * Las líneas `CAPTURA: celular|computador <ruta>` del mensaje o cuerpo del commit "resultado:".
 * Acepta mayúsculas o minúsculas y espacios de más. Devuelve `[{ tipo, ruta }]`, sin repetidas; las rutas malas se descartan.
 */
export function capturasDelCommit(texto) {
  const resultado = [];
  const vistas = new Set();
  for (const linea of String(texto ?? "").split(/\r?\n/)) {
    const coincide = linea.match(/^\s*(?:[-*]\s*)?captura\s*:\s*(celular|computador)\s+(\S+)\s*$/i);
    if (!coincide) continue;
    const tipo = coincide[1].toLowerCase();
    const ruta = coincide[2];
    if (!rutaValida(ruta)) continue;
    const clave = `${tipo} ${ruta}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    resultado.push({ tipo, ruta });
  }
  return resultado;
}

/** ¿El cuerpo trae una línea "experiencia: no aplica" o "diseno/diseño: no aplica"? (con o sin tilde ni mayúsculas) */
export function dicenNoAplica(texto) {
  return String(texto ?? "")
    .split(/\r?\n/)
    .some((linea) => /^\s*(?:[-*]\s*)?(?:experiencia|diseno)\s*:\s*no\s+aplica\b/.test(sinTildes(linea)));
}

/**
 * Lo que falta, en español y concreto. `existeEnLaRama(ruta)` devuelve un booleano.
 * Basta UNA captura de celular y UNA de computador en total (no una por pantalla).
 */
export function faltantesDeCapturas({ capturas, existeEnLaRama }) {
  const lista = capturas ?? [];
  const falta = [];
  if (!lista.some((captura) => captura.tipo === "celular")) falta.push("falta la captura en celular (375 px)");
  if (!lista.some((captura) => captura.tipo === "computador")) falta.push("falta la captura en computador");
  for (const captura of lista) {
    if (!existeEnLaRama?.(captura.ruta)) falta.push(`la captura ${captura.ruta} no está en la rama`);
  }
  return falta;
}

/** `git@github.com:dueno/repo.git` o `https://github.com/dueno/repo(.git)` → `https://github.com/dueno/repo`. Si no es de GitHub, null. */
export function urlDeGitHub(remoto) {
  return webDeGithub(remoto);
}

/** Las líneas `celular: https://github.com/<dueno>/<repo>/blob/<sha>/docs/capturas/...`, fijas al commit. */
export function enlacesDeCapturas({ base, sha, capturas }) {
  const web = urlDeGitHub(base);
  const commit = String(sha ?? "").trim();
  if (!web || !/^[0-9a-f]{7,40}$/i.test(commit)) return [];
  return (capturas ?? []).filter((captura) => rutaValida(captura.ruta)).map((captura) => `${captura.tipo}: ${web}/blob/${commit}/${captura.ruta}`);
}

/**
 * Junta todo. Sin pantallas: `{ aplica: false, falta: [] }`. Con pantallas: `{ aplica: true, capturas, falta }`, y si el texto
 * dice "experiencia/diseño: no aplica" se suma ese aviso (con pantallas no se puede decir que no aplica).
 */
export function revisarCapturas({ archivos, texto, existeEnLaRama }) {
  if (!tocaPantallas(archivos)) return { aplica: false, falta: [] };
  const capturas = capturasDelCommit(texto);
  const falta = faltantesDeCapturas({ capturas, existeEnLaRama });
  if (dicenNoAplica(texto)) falta.push("experiencia/diseño dijo no aplica");
  return { aplica: true, capturas, falta };
}
