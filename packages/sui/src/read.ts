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

/**
 * Every coin balance the multi-asset vault holds. Balances live in dynamic
 * fields (TypeName -> Balance<T>); enumerate them and read each amount. Returns
 * [] if the vault has no assets or the fields are unreadable.
 */
export async function vaultBalances(client: SuiJsonRpcClient, vaultId: string): Promise<{ coinType: string; amount: string }[]> {
  const dfs = await client.getDynamicFields({ parentId: vaultId });
  const out: { coinType: string; amount: string }[] = [];
  for (const d of dfs.data) {
    // Only balance fields: the key is a TypeName, the value a Balance<T>.
    const nameType = String((d.name as { type?: string })?.type ?? "");
    if (!nameType.includes("type_name::TypeName")) continue;
    // name.value is either the type string or { name: "<type>" }.
    const nv = (d.name as { value?: unknown })?.value;
    let coinType = typeof nv === "string" ? nv : ((nv as { name?: string })?.name ?? "");
    if (!coinType) continue;
    if (!coinType.startsWith("0x")) coinType = `0x${coinType}`;
    const obj = await client.getObject({ id: d.objectId, options: { showContent: true } });
    // The df value is Balance<T>; its amount is value (or value.value when wrapped).
    let raw: unknown = (obj.data?.content as { fields?: Record<string, unknown> } | undefined)?.fields?.value;
    if (raw && typeof raw === "object") raw = (raw as { value?: unknown }).value;
    if (raw == null) continue;
    out.push({ coinType, amount: String(raw) });
  }
  return out;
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
