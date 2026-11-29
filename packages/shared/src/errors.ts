import { z } from "zod";

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    /** Nur bei `session_active` (409, Auftrag E4-03 §3): Ablaufzeitpunkt der blockierenden Sitzung. */
    expiresAt: z.string().optional(),
  }),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;
