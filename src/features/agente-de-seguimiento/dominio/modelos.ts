/**
 * AGENTE DE SEGUIMIENTOS: qué modelo de Claude usa cada tarea (decisión de Alexander del 14-dic-2026, "Decisiones de Magilus").
 *
 * - Los mensajes a las clientas siguen con Claude Haiku 5.5: el de toda la IA del CRM (`MODELO_CLAUDE` en `lib/ia-claude.ts`),
 *   que usa el redactor sin pedir otro.
 * - La revisión semanal de aprendizaje (qué mensajes recuperan clientas y cuáles no, issue 28) va con Claude Sonnet 5.5,
 *   porque compara muchos chats y escribe las lecciones que después lee el redactor. Se pide con `llamarIA({ modeloClaude })`.
 */
export const MODELO_DE_LA_REVISION_SEMANAL = "claude-sonnet-5-5";
