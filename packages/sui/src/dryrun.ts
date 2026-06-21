import { decodePolicyAbort } from "./errors.js";

/**
 * Classify a devInspect / dry-run result. Pure: the caller runs devInspect and
 * posts; this only reads `effects.status`. On failure, decodes the policy abort
 * from the failure status string (null abort = a non-policy failure).
 */
export function dryRunResult(
  res: { effects?: { status?: { status?: string; error?: string } } },
): { ok: boolean; abort?: { code: number; reason_code: string; message: string } } {
  const status = res.effects?.status;
  if (status?.status === "success") return { ok: true };
  const abort = decodePolicyAbort(status?.error ?? "");
  return abort ? { ok: false, abort } : { ok: false };
}
