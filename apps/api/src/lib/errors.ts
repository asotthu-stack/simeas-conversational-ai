import type { ApiError } from "@simeas/shared";

export function errorBody(code: string, message: string, extra?: { expiresAt?: string }): ApiError {
  return { error: { code, message, ...extra } };
}
