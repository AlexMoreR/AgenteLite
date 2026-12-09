export type CrmStage =
  | "NUEVO"
  | "CALIFICADO"
  | "PROPUESTA"
  | "NEGOCIACION"
  | "GANADO"
  | "PERDIDO";

export type CrmOrigin = "FACEBOOK" | "MARKETPLACE" | "RECOMENDADO" | "WEB" | "GENERICO";

export type CrmTag = {
  label: string;
  color: string;
};

export type CrmRecord = {
  id: string;
  number: string;
  name: string;
  avatarUrl: string | null;
  // Fecha que se MUESTRA en la ficha: ultima actividad (o la venta, si ya se gano).
  date: string;
  // Fecha en que el lead ENTRO. Es distinta de `date` y hace falta para no contar dos veces:
  // el informe filtraba por actividad, asi que un lead viejo al que alguien le tocaba la ficha
  // volvia a contar como si hubiera entrado ese dia (medido: hasta +48% en un dia).
  enteredAt: string;
  origin: CrmOrigin;
  tags: CrmTag[];
  detail: string;
  status: CrmStage;
  // Motivo de perdida (solo tiene valor cuando status === "PERDIDO"). Alimenta el top de razones
  // del informe del dueno.
  lostReason: string | null;
  // Numero de cotizacion de Gestion de la venta (solo GANADO). Ver cotizacion-de-gestion.ts.
  wonQuoteRef: string | null;
  // Conversacion mas reciente del contacto, para abrir su chat desde el CRM. Null si nunca
  // hablo por WhatsApp (contacto cargado a mano, sin conversacion).
  conversationId: string | null;
  // Clave LISTA para abrir el chat ("agent:xxx" o "official:xxx"). Existe aparte de
  // conversationId porque el cliente puede haber escrito por el canal viejo o por el de la API
  // oficial, y cada uno vive en su propia tabla: armar "agent:" + conversationId dejaba sin
  // boton "Abrir chat" a todo el que hubiera llegado por el numero nuevo.
  chatKey: string | null;
  isCollapsed: boolean;
};

export type CrmStageMeta = {
  value: CrmStage;
  label: string;
  accentClassName: string;
  borderClassName: string;
  backgroundClassName: string;
};

export type CrmOriginMeta = {
  value: CrmOrigin;
  label: string;
  accentClassName: string;
  borderClassName: string;
  backgroundClassName: string;
};

export type CrmStats = {
  total: number;
  active: number;
  won: number;
  lost: number;
};

export type CrmColumn = {
  stage: CrmStage;
  title: string;
  records: CrmRecord[];
};

/** Columna ya configurada para dibujar: etapa, nombre a mostrar y cuantas clientas tiene. */
export type CrmColumnaConfigurada = CrmColumn & {
  nombre: string;
  oculta: boolean;
  cantidad: number;
};

/** Aviso de una columna oculta: «columna oculta con X clientas». */
export type CrmAvisoColumnaOculta = {
  stage: CrmStage;
  nombre: string;
  cantidad: number;
};

export type CrmData = {
  workspaceName: string;
  records: CrmRecord[];
  columns: CrmColumn[];
  stats: CrmStats;
  generatedAt: string;
};
