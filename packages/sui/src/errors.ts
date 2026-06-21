/** policy::check_and_consume / assert_active abort codes -> stable reason + message. */
const POLICY_ABORTS: Record<number, { reason_code: string; message: string }> = {
  1: { reason_code: "policy_revoked", message: "policy revoked" },
  2: { reason_code: "policy_expired", message: "policy expired" },
  3: { reason_code: "agent_paused", message: "agent paused" },
  4: { reason_code: "over_per_tx_cap", message: "over per-tx cap" },
  5: { reason_code: "over_per_day_cap", message: "over per-day cap" },
  6: { reason_code: "package_not_allowed", message: "package not allowed" },
  7: { reason_code: "wrong_policy", message: "wrong policy" },
  8: { reason_code: "action_not_allowed", message: "action not allowed" },
  9: { reason_code: "action_config_missing", message: "action config missing" },
  10: { reason_code: "asset_not_allowed", message: "asset not allowed" },
};

/**
 * Extract a policy MoveAbort from a thrown error OR a devInspect failure status.
 * Two formats occur:
 *   - submitted tx / RPC:  "...MoveAbort... abort code: 4, in '0x786...::policy...'"
 *   - devInspect dry-run:  "MoveAbort(MoveLocation { ... name: Identifier(\"policy\") ... }, 4) in command 0"
 * Only aborts raised by the `policy` module are decoded; returns null otherwise.
 */
export function decodePolicyAbort(err: unknown): { code: number; reason_code: string; message: string } | null {
  const s = err instanceof Error ? err.message : String(err);
  if (!/::policy::/.test(s) && !/Identifier\("policy"\)/.test(s)) return null;
  const m =
    /abort code:?\s*(\d+)/i.exec(s) ?? // submitted-tx / RPC format
    /Identifier\("policy"\)[\s\S]*?\},\s*(\d+)\)/.exec(s); // devInspect MoveAbort format
  if (!m) return null;
  const code = Number(m[1]);
  const hit = POLICY_ABORTS[code];
  if (!hit) return null;
  return { code, ...hit };
}
