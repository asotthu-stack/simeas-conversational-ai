import { z } from "zod";

/**
 * Vertrag der deterministischen Wissenssuche (Auftrag E8-01 §5, Briefing §4.2): geteilte Form
 * für `apps/api/src/lib/knowledge.ts` und die szenariospezifischen Suchwerkzeuge ab E8-03/05/07
 * (`service_search_knowledge`, `tech_search_knowledge`, `hotel_search_knowledge`) - hier nur die
 * Form, keine Route in diesem Auftrag.
 */
export const KnowledgeSearchResultSchema = z.object({
  documentId: z.string(),
  version: z.string(),
  title: z.string(),
  /** Kurzer, freigegebener Auszug (kein vollständiges Dokument). */
  excerpt: z.string(),
});
export type KnowledgeSearchResult = z.infer<typeof KnowledgeSearchResultSchema>;
