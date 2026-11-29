import { z } from "zod";

export const ScenarioIdSchema = z.enum(["support", "hotel", "techsupport", "shop", "emotive"]);

export type ScenarioId = z.infer<typeof ScenarioIdSchema>;
