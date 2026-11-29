// RECOGER LOS ERRORES VIEJOS (26-oct-2026). La autorreparación (diagnostico.mjs) solo actúa sobre las fallas NUEVAS: siete
// tarjetas llevaban días en ERROR (23-24 oct) sin que nadie las volviera a tocar. Una vez al día —y la primera vez que arranca
// el Coordinador con este cambio— se revisan TODAS las tarjetas en ERROR y a cada una se le aplica el mismo diagnóstico:
//   - reintentar: la causa fue pasajera (build trabado, PC cargado, límite de Claude, choque con main);
//   - partir: fue por tiempo o por tamaño (las grandes van a la nube cuando se construyan, como siempre);
//   - dejar UNA línea para el dueño: necesita una decisión, una clave, o no es una falla pasajera.
// Topes para no dar vueltas: cada tarjeta se recoge máximo `maximoPorTarjeta` veces (2; el CRM lo exige y lo cuenta en
// resultado.recogida) y se recogen máximo `maximoPorDia` tarjetas por día (6). La fecha de la última recogida va en
// <carpetaTrabajo>/recoger-errores.json (no hay migración).
import fs from "node:fs";
import path from "node:path";

import { TOPE_DE_INTENTOS_REALES, diagnosticar, elPlanEstabaMal, enUnaLinea, intentosRealesDeUnaTarjetaEnError } from "./diagnostico.mjs";
import { yaEstaEnMain } from "./etapas.mjs";
import { fechaBogota } from "./motores.mjs";
import { respuestaDeLaTarjeta, respuestaSinUsar } from "./respuesta-del-dueno.mjs";
import { repoCorrecto as repoCorrectoReal } from "./repo-correcto.mjs";

export const RECOGER_POR_DEFECTO = { activo: true, maximoPorDia: 6, maximoPorTarjeta: 2 };

export const rutaDelEstadoDeRecoger = (carpetaTrabajo) => path.join(carpetaTrabajo, "recoger-errores.json");

export function leerEstadoDeRecoger(carpetaTrabajo) {
  try {
    return JSON.parse(fs.readFileSync(rutaDelEstadoDeRecoger(carpetaTrabajo), "utf8").replace(/^﻿/, ""));
  } catch {
    return null;
  }
}

function guardarEstadoDeRecoger(carpetaTrabajo, estado) {
  fs.mkdirSync(carpetaTrabajo, { recursive: true });
  const ruta = rutaDelEstadoDeRecoger(carpetaTrabajo);
  fs.writeFileSync(`${ruta}.tmp`, `${JSON.stringify(estado, null, 2)}\n`);
  fs.renameSync(`${ruta}.tmp`, ruta);
  return estado;
}

/** Lo que dice el error cuando falta algo que solo el dueño puede dar: una decisión o una clave. */
const NECESITA_AL_DUENO = /decid[aeoi]\b|decisi[oó]n|\bA o B\b|\bA\/B\b|opci[oó]n A|clave|token|credencial|contrase[ñn]a|api[ _-]?key|necesita(?:s)? (?:que|tu)|tiene(?:s)? que (?:elegir|decidir)/i;

const PASAJERAS = new Set(["limite_claude", "pc_sobrecargado", "carpeta_trabada", "coordinador_cortado", "sesion_atascada", "choca_con_main"]);
const DE_TAMANO = new Set(["tiempo_agotado", "tarea_muy_grande"]);

/**
 * Qué hacer con una tarjeta en ERROR. `tarjeta` es la de /errores del CRM: { titulo, plan, esParte, recogidas, lineaParaElDueno,
 * motivo, ultimoError, ultimosIntentos }.
 * -> { accion: "reintentar" | "partir" | "dueno" | "saltar", categoria, causa, linea?, nube?, motivo }
 */
export function decidirRecogida(tarjeta, { maximoPorTarjeta = RECOGER_POR_DEFECTO.maximoPorTarjeta } = {}) {
  // Una posible repetida (27-nov-2026) la decide el dueño: nunca se reintenta ni se parte. La lista de /errores no trae la categoría,
  // así que también se reconoce por el motivo que escribe el CRM ("Posible repetida de T-…").
  if (tarjeta?.categoria === "posible_repetida" || /^posible repetida de T-\d+/i.test(String(tarjeta?.motivo ?? "").trim())) {
    return { categoria: "posible_repetida", causa: "Posible repetida de otra tarjeta.", accion: "saltar", motivo: "posible repetida: decide el dueño" };
  }
  // 29-nov-2026: una tarjeta con respuesta del dueño y un error POSTERIOR a ella ya falló siguiendo su respuesta: no se reintenta sola.
  if (respuestaDeLaTarjeta(tarjeta) && !respuestaSinUsar(tarjeta)) {
    const anterior = diagnosticar({ error: [tarjeta?.motivo, tarjeta?.ultimoError].filter(Boolean).join("\n"), etapa: tarjeta?.plan ? "construir" : "planear", tarjeta });
    return { categoria: anterior.categoria, causa: anterior.causa, accion: "saltar", motivo: "ya falló siguiendo tu respuesta: solo Reintentar del dueño" };
  }
  // 28-nov-2026: una tarjeta con 2 intentos reales ya la paró el tope: nunca se reintenta sola, solo con Reintentar del dueño.
  if (intentosRealesDeUnaTarjetaEnError(tarjeta?.ultimosIntentos) >= TOPE_DE_INTENTOS_REALES) {
    const anterior = diagnosticar({ error: [tarjeta?.motivo, tarjeta?.ultimoError].filter(Boolean).join("\n"), etapa: tarjeta?.plan ? "construir" : "planear", tarjeta });
    return { categoria: anterior.categoria, causa: anterior.causa, accion: "saltar", motivo: `llegó al tope de ${TOPE_DE_INTENTOS_REALES} intentos: solo Reintentar del dueño` };
  }
  const veces = Number(tarjeta?.recogidas) || 0;
  const textoDelError = [tarjeta?.motivo, tarjeta?.ultimoError].filter(Boolean).join("\n");
  const ultimoIntento = [...(tarjeta?.ultimosIntentos ?? [])].reverse().find((intento) => intento?.etapa);
  const etapa = ultimoIntento?.etapa ?? (tarjeta?.plan ? "construir" : "planear");
  const diagnostico = diagnosticar({ error: textoDelError, etapa, tarjeta });
  const base = { categoria: diagnostico.categoria, causa: diagnostico.causa };
  if (veces >= maximoPorTarjeta) {
    return { ...base, accion: "saltar", motivo: `ya se recogió ${veces} veces: se queda en ERROR con su línea` };
  }
  // 29-nov-2026 («máximo 2 intentos»): un "no cambió nada" se reintenta con el MISMO plan y el mismo trabajo, con el error de la tarjeta.
  // (Va antes de «necesita al dueño»: una decisión que faltaba en el plan es plan malo y se vuelve a planear, que es donde se le pregunta.)
  // Solo con plan malo (archivo inexistente, decisión que faltaba, repo equivocado) se vuelve a planear, con la causa «Plan mal: …».
  if (diagnostico.categoria === "no_cambio_nada") {
    const juicio = elPlanEstabaMal({ diagnostico: { ...diagnostico, error: textoDelError }, tarjeta });
    if (juicio.malo) {
      return { ...base, causa: enUnaLinea(`Plan mal: ${juicio.porQue}`, 200), accion: "plan_nuevo", motivo: "el plan estaba mal: se mira si ya está en main o en otro repo y, si no, se vuelve a planear" };
    }
    return { ...base, accion: "reintentar", motivo: "Claude no cambió nada y el plan está bien: se reintenta el mismo plan con el error de la tarjeta" };
  }
  if (NECESITA_AL_DUENO.test(textoDelError)) {
    return { ...base, accion: "dueno", linea: enUnaLinea(`Necesita algo tuyo: ${diagnostico.causa}`, 300), motivo: "pide una decisión o una clave del dueño" };
  }
  if (PASAJERAS.has(diagnostico.categoria)) {
    return { ...base, accion: "reintentar", motivo: `causa pasajera (${diagnostico.categoria})` };
  }
  if (DE_TAMANO.has(diagnostico.categoria)) {
    // Una parte ya no se parte más (el CRM lo rechaza): se reintenta, y al ser grande se construye en la nube.
    if (tarjeta?.esParte) return { ...base, accion: "reintentar", nube: true, motivo: "es una parte que se pasó de tiempo: se reintenta (va a la nube)" };
    return { ...base, accion: "partir", nube: true, motivo: "se pasó de tiempo o de tamaño: se parte (lo grande va a la nube)" };
  }
  if (diagnostico.categoria === "otra" && veces === 0) {
    return { ...base, accion: "reintentar", motivo: "causa desconocida: un reintento" };
  }
  return {
    ...base,
    accion: "dueno",
    linea: enUnaLinea(`No es una falla pasajera (${diagnostico.categoria}): ${diagnostico.causa} Revísala y pulsa Reintentar, o dime que la cierre.`, 300),
    motivo: "una falla que reintentar igual no arregla",
  };
}

/**
 * El recogedor. `partir(tarjeta, causa, error)` devuelve las partes (2 a 4) de una sesión de solo lectura; se inyecta para
 * probar sin Claude. `ahora()` también. Una vez al día: si hoy ya se hizo, no hace nada.
 *   revisar() -> { hizo, motivo?, recogidas: [{ id, titulo, accion, motivo }] }
 */
export function crearRecogedor({
  crm,
  config,
  registro,
  partir,
  ahora = () => new Date(),
  // Se inyectan para probar sin git (por defecto, los reales). yaEnMain(tarjeta) -> { commit, motivo } | null; repoCorrecto(tarjeta) -> { repo, motivo } | null.
  yaEnMain = (tarjeta) => yaEstaEnMain({ config, registro }, tarjeta),
  repoCorrecto = (tarjeta) => repoCorrectoReal({ config, registro }, tarjeta),
}) {
  const ajustes = () => ({ ...RECOGER_POR_DEFECTO, ...(config.recogerErrores ?? {}) });

  return {
    async revisar() {
      const { activo, maximoPorDia, maximoPorTarjeta } = ajustes();
      if (!activo) return { hizo: false, motivo: "apagado", recogidas: [] };
      const ahoraMs = ahora();
      const hoy = fechaBogota(ahoraMs);
      const previo = leerEstadoDeRecoger(config.carpetaTrabajo);
      if (previo?.fecha === hoy) return { hizo: false, motivo: "ya se hizo hoy", recogidas: [] };
      if (previo?.pausadoHasta && Date.parse(previo.pausadoHasta) > ahoraMs.getTime()) return { hizo: false, motivo: "en pausa por el límite de uso de Claude", recogidas: [] };

      const { tarjetas } = await crm.errores();
      registro.info(`recoger errores viejos: ${tarjetas.length} tarjeta(s) en ERROR (máximo ${maximoPorDia} hoy, ${maximoPorTarjeta} veces cada una)`);
      const recogidas = [];
      let pausadoHasta = null;
      for (const tarjeta of tarjetas) {
        if (recogidas.length >= maximoPorDia) break;
        const decision = decidirRecogida(tarjeta, { maximoPorTarjeta });
        if (decision.accion === "saltar") {
          registro.info(`"${tarjeta.titulo}": ${decision.motivo}`);
          continue;
        }
        // La misma línea para el dueño de ayer no se vuelve a escribir ni gasta un cupo del día.
        if (decision.accion === "dueno" && tarjeta.lineaParaElDueno === decision.linea) continue;
        try {
          if (decision.accion === "plan_nuevo" || (decision.accion === "reintentar" && decision.categoria === "no_cambio_nada")) {
            // (a) ¿ya está en main? Cierra como hecha. (b) ¿repo equivocado? Cambia el repo. (c) si no, planear otra vez con el main de hoy.
            const causa = /^Plan mal:/.test(decision.causa) ? enUnaLinea(decision.causa, 200) : enUnaLinea(`Recogida: ${decision.causa}`);
            const enMain = await yaEnMain(tarjeta).catch(() => null);
            const otroRepo = enMain ? null : await repoCorrecto(tarjeta).catch(() => null);
            if (enMain?.commit) {
              await crm.recoger(tarjeta.id, { decision: "ya_hecha", commit: enMain.commit, motivo: enUnaLinea(enMain.motivo, 300), categoria: decision.categoria, causa });
              decision.motivo = `ya estaba en main (commit ${String(enMain.commit).slice(0, 10)}): HECHO sin construir`;
              decision.accion = "ya_hecha";
            } else if (otroRepo?.repo && otroRepo.repo !== tarjeta.repo) {
              await crm.recoger(tarjeta.id, { decision: "plan_nuevo", repo: otroRepo.repo, categoria: decision.categoria, causa: enUnaLinea(`Recogida: ${otroRepo.motivo}`), error: tarjeta.ultimoError ?? undefined });
              decision.motivo = `repo equivocado: pasa a ${otroRepo.repo} y se vuelve a planear`;
            } else if (decision.accion === "reintentar") {
              // Sin plan malo: mismo plan, mismo trabajo, con el error de la tarjeta.
              await crm.recoger(tarjeta.id, { decision: "reintentar", categoria: decision.categoria, causa, error: tarjeta.ultimoError ?? undefined });
              decision.motivo = "no está en main ni en otro repo y el plan está bien: se reintenta el mismo plan con el error de la tarjeta";
            } else {
              await crm.recoger(tarjeta.id, { decision: "plan_nuevo", categoria: decision.categoria, causa, error: tarjeta.ultimoError ?? undefined });
              decision.motivo = "no está en main ni en otro repo: se vuelve a planear con el main de hoy";
            }
          } else if (decision.accion === "reintentar") {
            await crm.recoger(tarjeta.id, { decision: "reintentar", categoria: decision.categoria, causa: enUnaLinea(`Recogida: ${decision.causa}`), error: tarjeta.ultimoError ?? undefined });
          } else if (decision.accion === "partir") {
            const partes = await partir(tarjeta, enUnaLinea(`Recogida: ${decision.causa}`), tarjeta.ultimoError ?? "");
            await crm.recoger(tarjeta.id, { decision: "partir", categoria: decision.categoria === "tiempo_agotado" ? "tiempo_agotado" : "tarea_muy_grande", causa: enUnaLinea(`Recogida: ${decision.causa}`), error: tarjeta.ultimoError ?? undefined, partes, etapa: tarjeta.plan ? "construir" : "planear" });
          } else {
            await crm.recoger(tarjeta.id, { decision: "dueno", linea: decision.linea });
          }
          registro.info(`recogí "${tarjeta.titulo}": ${decision.accion} (${decision.motivo})`);
          recogidas.push({ id: tarjeta.id, titulo: tarjeta.titulo, accion: decision.accion, motivo: decision.motivo });
        } catch (error) {
          if (error?.limiteDeUso) {
            pausadoHasta = new Date(ahoraMs.getTime() + 30 * 60_000).toISOString();
            registro.aviso("recoger errores: Claude llegó a su límite de uso; sigo en 30 min con lo que falta");
            break;
          }
          registro.aviso(`no se pudo recoger "${tarjeta.titulo}" (${decision.accion}): ${String(error?.message ?? error).split("\n")[0]}`);
        }
      }
      guardarEstadoDeRecoger(config.carpetaTrabajo, pausadoHasta ? { ...(previo ?? {}), pausadoHasta } : { fecha: hoy, cuando: ahoraMs.toISOString(), recogidas });
      return { hizo: true, recogidas };
    },
  };
}
