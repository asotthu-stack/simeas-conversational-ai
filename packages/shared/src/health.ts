import { z } from "zod";

export const SimeasEnvSchema = z.enum(["prod", "test", "dev"]);
export type SimeasEnv = z.infer<typeof SimeasEnvSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  env: SimeasEnvSchema,
  version: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
