import { ApiError } from "~src/services/api"

/** An error answer as the server words it (TASK-155): its sentence, code, and optional wait and follow-up. */
export function serverError(
  status: number,
  message: string,
  code?: string,
  opts: { retryAfter?: number; action?: string } = {}
): ApiError {
  return new ApiError(status, message, code, opts.retryAfter, opts.action, true)
}
