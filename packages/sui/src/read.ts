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

/** A live, chain-read view of the multi-asset Policy object. */
export type PolicyCap = { coinType: string; perTxCap: string; perDayCap: string; spentToday: string };
export type PolicyObject = {
  caps: PolicyCap[];
  actions: number[];
  allowedPackages: string[];
  expiresAtMs: string;
  revoked: boolean;
  paused: boolean;
};

/**
 * Read the live multi-asset Policy object straight from chain — the
 * authoritative caps + allowed actions + state, no backend dependency.
 * caps is a VecMap<TypeName, AssetCap>; allowed_actions a VecSet<u8> (or a plain
 * vector). Both surface as `{ fields: { contents: [...] } }` in object content.
 */
export async function readPolicyObject(client: SuiJsonRpcClient, policyId: string): Promise<PolicyObject> {
  const o = await client.getObject({ id: policyId, options: { showContent: true } });
  const f = ((o.data?.content as { fields?: Record<string, unknown> } | undefined)?.fields) ?? {};
  const inner = (v: unknown): Record<string, unknown> => ((v as { fields?: Record<string, unknown> })?.fields ?? (v as Record<string, unknown>) ?? {});
  const contentsOf = (v: unknown): unknown[] => {
    const c = (inner(v).contents ?? (v as { contents?: unknown[] })?.contents ?? (Array.isArray(v) ? v : []));
    return Array.isArray(c) ? c : [];
  };
  const caps: PolicyCap[] = contentsOf(f.caps).map((e) => {
    const ef = inner(e);
    const keyName = String(inner(ef.key).name ?? (ef.key as { name?: string })?.name ?? ef.key ?? "");
    const v = inner(ef.value);
    return {
      coinType: keyName.startsWith("0x") || keyName === "" ? keyName : `0x${keyName}`,
      perTxCap: String(v.per_tx_cap ?? 0),
      perDayCap: String(v.per_day_cap ?? 0),
      spentToday: String(v.spent_today ?? 0),
    };
  });
  const aa = f.allowed_actions;
  const actions = (Array.isArray(aa) ? aa : contentsOf(aa)).map((n) => Number(n)).filter((n) => !Number.isNaN(n));
  return {
    caps,
    actions,
    allowedPackages: (f.allowed_packages as string[]) ?? [],
    expiresAtMs: String(f.expires_at_ms ?? 0),
    revoked: Boolean(f.revoked),
    paused: Boolean(f.paused),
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
