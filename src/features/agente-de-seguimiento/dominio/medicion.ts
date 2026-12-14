/**
 * AGENTE DE SEGUIMIENTOS (#28): la medición. Código puro, sin base y sin Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * - "Para seguimiento": a cuántas clientas les tocaba un seguimiento (una fila de `SeguimientoDelAgente` por toque).
 * - "Recuperados": las que volvieron a contestar después de un seguimiento.
 * - Resultado de cada clienta: Recuperada, Vendida, No recuperada o En curso.
 */

export const RANGOS = [
  { clave: "hoy", etiqueta: "Hoy", dias: 1 },
  { clave: "7", etiqueta: "7 días", dias: 7 },
  { clave: "30", etiqueta: "30 días", dias: 30 },
  { clave: "90", etiqueta: "90 días", dias: 90 },
] as const;

export type ClaveDeRango = (typeof RANGOS)[number]["clave"];

/** Lo que llega en `?rango=`; cualquier cosa rara vuelve a "Hoy". */
export function rangoDe(valor: string | string[] | undefined): (typeof RANGOS)[number] {
  const clave = Array.isArray(valor) ? valor[0] : valor;
  return RANGOS.find((rango) => rango.clave === clave) ?? RANGOS[0];
}

/** Las fechas AAAA-MM-DD (Bogotá) del rango, de la más vieja a hoy. */
export function fechasDelRango(hoy: string, dias: number): string[] {
  const base = new Date(`${hoy}T00:00:00Z`);
  const fechas: string[] = [];
  for (let i = dias - 1; i >= 0; i -= 1) {
    fechas.push(new Date(base.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  }
  return fechas;
}

export type FilaDeMedicion = {
  fecha: string;
  respondioEn: Date | string | null;
};

export type PuntoDelDia = { fecha: string; paraSeguimiento: number; recuperados: number };

export type SerieDeSeguimientos = {
  puntos: PuntoDelDia[];
  paraSeguimiento: number;
  recuperados: number;
};

/** Una barra por día, con 0 en los días sin filas. */
export function armarSerie(filas: readonly FilaDeMedicion[], fechas: readonly string[]): SerieDeSeguimientos {
  const porDia = new Map<string, PuntoDelDia>(fechas.map((fecha) => [fecha, { fecha, paraSeguimiento: 0, recuperados: 0 }]));
  for (const fila of filas) {
    const punto = porDia.get(fila.fecha);
    if (!punto) continue;
    punto.paraSeguimiento += 1;
    if (fila.respondioEn) punto.recuperados += 1;
  }
  const puntos = [...porDia.values()];
  return {
    puntos,
    paraSeguimiento: puntos.reduce((suma, p) => suma + p.paraSeguimiento, 0),
    recuperados: puntos.reduce((suma, p) => suma + p.recuperados, 0),
  };
}

export const RESULTADOS = ["RECUPERADOS", "VENDIDOS", "NO_RECUPERADOS", "EN_CURSO"] as const;
export type Resultado = (typeof RESULTADOS)[number];

export const ETIQUETA_DEL_RESULTADO: Record<Resultado, string> = {
  RECUPERADOS: "Recuperados",
  VENDIDOS: "Vendidos",
  NO_RECUPERADOS: "No recuperados",
  EN_CURSO: "En curso",
};

/**
 * Vendido: compró después de un seguimiento (gana aunque también haya contestado).
 * Recuperado: volvió a contestar. No recuperado: llegó a Perdido sin contestar. El resto sigue En curso.
 */
export function resultadoDeLaClienta(input: { respondio: boolean; compro: boolean; etapa: string | null }): Resultado {
  if (input.compro) return "VENDIDOS";
  if (input.respondio) return "RECUPERADOS";
  if (input.etapa === "PERDIDO") return "NO_RECUPERADOS";
  return "EN_CURSO";
}

export type EnvioDeLaClienta = {
  conversationId: string;
  toque: number;
  etapa: string | null;
  producto: string | null;
  texto: string | null;
  creadoEn: Date;
  respondioEn: Date | null;
  compro: boolean;
  /** Etapa actual del contacto en el CRM. */
  etapaActual: string | null;
  cliente: string;
};

export type FilaDeResultado = {
  conversationId: string;
  cliente: string;
  producto: string | null;
  etapa: string | null;
  seguimientos: number;
  /** El que la recuperó; si no contestó, el último enviado. */
  mensaje: string | null;
  resultado: Resultado;
};

/** Junta los envíos por clienta (conversación) y calcula su resultado. Las más recientes primero. */
export function armarResultados(envios: readonly EnvioDeLaClienta[]): FilaDeResultado[] {
  const porChat = new Map<string, EnvioDeLaClienta[]>();
  for (const envio of envios) porChat.set(envio.conversationId, [...(porChat.get(envio.conversationId) ?? []), envio]);
  const filas: Array<FilaDeResultado & { ultimo: number }> = [];
  for (const lista of porChat.values()) {
    const orden = [...lista].sort((a, b) => a.creadoEn.getTime() - b.creadoEn.getTime());
    const ultimo = orden[orden.length - 1];
    const recuperador = orden.find((e) => e.respondioEn) ?? null;
    filas.push({
      conversationId: ultimo.conversationId,
      cliente: ultimo.cliente,
      producto: ultimo.producto,
      etapa: ultimo.etapaActual ?? ultimo.etapa,
      seguimientos: orden.length,
      mensaje: (recuperador ?? ultimo).texto,
      resultado: resultadoDeLaClienta({ respondio: recuperador !== null, compro: orden.some((e) => e.compro), etapa: ultimo.etapaActual }),
      ultimo: ultimo.creadoEn.getTime(),
    });
  }
  return filas
    .sort((a, b) => b.ultimo - a.ultimo)
    .map((fila) => ({
      conversationId: fila.conversationId,
      cliente: fila.cliente,
      producto: fila.producto,
      etapa: fila.etapa,
      seguimientos: fila.seguimientos,
      mensaje: fila.mensaje,
      resultado: fila.resultado,
    }));
}

export function contarPorResultado(filas: readonly FilaDeResultado[]): Record<Resultado, number> {
  const cuenta: Record<Resultado, number> = { RECUPERADOS: 0, VENDIDOS: 0, NO_RECUPERADOS: 0, EN_CURSO: 0 };
  for (const fila of filas) cuenta[fila.resultado] += 1;
  return cuenta;
}

/** Porcentaje entero; 0 cuando no hay base. */
export function porcentaje(parte: number, total: number): number {
  return total > 0 ? Math.round((parte / total) * 100) : 0;
}

export type TasaDeEtapa = { etapa: string; clientas: number; recuperadas: number; vendidas: number; tasaRecuperacion: number; tasaVenta: number };

/** Tasa de recuperación y de venta por etapa en la que estaba la clienta al primer seguimiento. */
export function tasasPorEtapa(envios: readonly EnvioDeLaClienta[]): TasaDeEtapa[] {
  const porChat = new Map<string, EnvioDeLaClienta[]>();
  for (const envio of envios) porChat.set(envio.conversationId, [...(porChat.get(envio.conversationId) ?? []), envio]);
  const porEtapa = new Map<string, { clientas: number; recuperadas: number; vendidas: number }>();
  for (const lista of porChat.values()) {
    const primero = [...lista].sort((a, b) => a.creadoEn.getTime() - b.creadoEn.getTime())[0];
    const etapa = primero.etapa ?? "Sin etapa";
    const acumulado = porEtapa.get(etapa) ?? { clientas: 0, recuperadas: 0, vendidas: 0 };
    acumulado.clientas += 1;
    if (lista.some((e) => e.respondioEn)) acumulado.recuperadas += 1;
    if (lista.some((e) => e.compro)) acumulado.vendidas += 1;
    porEtapa.set(etapa, acumulado);
  }
  return [...porEtapa.entries()]
    .map(([etapa, a]) => ({ etapa, ...a, tasaRecuperacion: porcentaje(a.recuperadas, a.clientas), tasaVenta: porcentaje(a.vendidas, a.clientas) }))
    .sort((a, b) => b.clientas - a.clientas);
}
