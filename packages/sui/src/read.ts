import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";

/** On-chain policy snapshot (budget + scope + state). */
export type PolicySnapshot = {
  agentId: string;
  perTxCap: string;
  perDayCap: string;
  spentToday: string;
  allowedPackages: string[];
  expiresAtMs: string;
  revoked: boolean;
  paused: boolean;
  version: string;
};

/** Read the Policy shared object and surface the budget/scope/state fields. */
export async function readPolicy(client: SuiJsonRpcClient, policyId: string): Promise<PolicySnapshot> {
  const o = await client.getObject({ id: policyId, options: { showContent: true } });
  const f = (o.data?.content as any)?.fields ?? {};
  const decode = (v: any): string => (Array.isArray(v) ? new TextDecoder().decode(Uint8Array.from(v)) : String(v));
  return {
    agentId: decode(f.agent_id),
    perTxCap: String(f.per_tx_cap),
    perDayCap: String(f.per_day_cap),
    spentToday: String(f.spent_today),
    allowedPackages: f.allowed_packages ?? [],
    expiresAtMs: String(f.expires_at_ms),
    revoked: Boolean(f.revoked),
    paused: Boolean(f.paused),
    version: String(f.version),
  };
}

export type AuditEvent = { type: string; txDigest: string; timestampMs: string | null; data: unknown };

/**
 * The on-chain activity log: altheia audit events emitted by `corePkg`
 * (AllowedAction / WithdrawalAttested / PolicyRevoked / PolicyUpdated).
 */
export async function readAuditLog(client: SuiJsonRpcClient, corePkg: string, limit = 50): Promise<AuditEvent[]> {
  const res = await client.queryEvents({
    query: { MoveEventModule: { package: corePkg, module: "audit" } },
    limit,
    order: "descending",
  });
  return res.data.map((e) => ({
    type: e.type.split("::").pop() ?? e.type,
    txDigest: e.id.txDigest,
    timestampMs: e.timestampMs ?? null,
    data: e.parsedJson,
  }));
}
