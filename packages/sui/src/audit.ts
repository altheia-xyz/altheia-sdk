import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import type { Transaction } from "@mysten/sui/transactions";
import { dryRunResult } from "./dryrun.js";

/**
 * Audit recording for the agent loop + admin tools.
 *
 * A denied action aborts on-chain and emits NO event, so the chain poller can
 * never see it. The agent records it itself: dry-run the tx first; if the policy
 * aborts, post a `denied` row (with the decoded reason) and skip submitting — no
 * gas burned. Allowed actions submit for real and the chain event indexes them.
 */

export type SuiAuditRecord = {
  agent_id: string;
  decision: "allowed" | "denied" | "info";
  event_type: string;
  action_type?: string;
  amount?: number;
  asset?: string;
  target?: string;
  reason_code?: string | null;
  reason_detail?: string | null;
  tx_digest?: string | null;
};

/** POST one audit row to the altheia backend (`POST /sui/audit`). Best-effort. */
export async function postSuiAudit(baseUrl: string, token: string, rec: SuiAuditRecord): Promise<void> {
  await fetch(`${baseUrl.replace(/\/$/, "")}/sui/audit`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(rec),
  });
}

export type GuardAudit = { baseUrl: string; token: string; agent_id: string; action_type: string; amount?: number; asset?: string };

/**
 * Dry-run a tx; if the policy aborts, record the denial and return without
 * submitting. Otherwise submit via `exec`. This is how a denial reaches the
 * Chronicle even though it never lands on-chain.
 */
export async function guardedSubmit(
  client: SuiJsonRpcClient,
  exec: (tx: Transaction) => Promise<{ digest: string }>,
  sender: string,
  tx: Transaction,
  audit: GuardAudit,
): Promise<{ ok: boolean; digest?: string; reason_code?: string }> {
  const dry = await client.devInspectTransactionBlock({ sender, transactionBlock: tx });
  const r = dryRunResult(dry as { effects?: { status?: { status?: string; error?: string } } });
  if (!r.ok) {
    // Only a POLICY abort is a denial worth logging; other dry-run failures
    // (DeepBook liquidity, gas) are not policy decisions — surface, don't record.
    if (r.abort) {
      await postSuiAudit(audit.baseUrl, audit.token, {
        agent_id: audit.agent_id, decision: "denied", event_type: "action_denied",
        action_type: audit.action_type, amount: audit.amount, asset: audit.asset,
        reason_code: r.abort.reason_code, reason_detail: r.abort.message,
      }).catch(() => { /* never block trading on an audit-post failure */ });
      return { ok: false, reason_code: r.abort.reason_code };
    }
    return { ok: false };
  }
  const res = await exec(tx);
  return { ok: true, digest: res.digest };
}
