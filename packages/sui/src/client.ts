import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { SuiRefs } from "./config.js";
import { SuiPolicyConfig, SUI_ACTIONS } from "./policy.js";
import * as b from "./builders.js";
import { Executor, assertOk, createdId } from "./executor.js";
import { readPolicy, readAuditLog, type PolicySnapshot, type AuditEvent } from "./read.js";

export type ActionResult = { digest: string };

/**
 * Agent/owner SDK. Construct with a client, the deployment+agent refs, and a
 * signer (keypairExecutor for Node, dapp-kit for the browser). Every method
 * builds, signs, and submits internally — the caller never touches a PTB.
 */
export class AltheiaSui {
  constructor(
    private readonly client: SuiJsonRpcClient,
    private readonly refs: SuiRefs,
    private readonly exec: Executor,
  ) {}

  // --- agent actions (sign with the agent key) ---
  async swap(amount: bigint | number): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildSwap(this.refs, BigInt(amount)))).digest };
  }
  async placeLimit(p: b.LimitParams): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildPlaceLimit(this.refs, p))).digest };
  }
  async cancelAll(): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildCancelAll(this.refs))).digest };
  }

  // --- owner lifecycle (sign with the owner key) ---
  async revoke(): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildRevoke(this.refs))).digest };
  }
  async killAndDrain(ownerAddr: string): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildKillDrain(this.refs, ownerAddr))).digest };
  }

  // --- reads ---
  policy(): Promise<PolicySnapshot> {
    return readPolicy(this.client, this.refs.policy);
  }
  auditLog(limit?: number): Promise<AuditEvent[]> {
    return readAuditLog(this.client, this.refs.corePkg, limit);
  }
}

/** The provisioned agent's object ids. */
export type ProvisionResult = { vault: string; ownerCap: string; policy: string; cap: string };

/**
 * One-call agent registration (owner-signed). Provisions the vault, funds it,
 * mints the policy (budget + scope + allowlist + expiry), sets per-action
 * params, and mints the AgentCap. Registry must already be deployed + the
 * adapter witness approved (a one-time altheia step, not per agent).
 */
export async function provisionAgent(
  ownerExec: Executor,
  p: { corePkg: string; quoteType: string; agentAddr: string; fundAmount: bigint; cfg: SuiPolicyConfig },
): Promise<ProvisionResult> {
  const pv = assertOk(await ownerExec(b.buildProvisionVault(p.corePkg, p.quoteType)));
  const vault = createdId(pv, "::vault::Vault");
  const ownerCap = createdId(pv, "::vault::OwnerCap");

  assertOk(await ownerExec(b.buildDeposit(p.corePkg, vault, p.quoteType, p.fundAmount)));

  const mp = assertOk(await ownerExec(b.buildMintPolicy(p.corePkg, vault, ownerCap, p.quoteType, p.cfg)));
  const policy = createdId(mp, "::policy::Policy");

  if (p.cfg.swapMinRate != null) {
    assertOk(await ownerExec(b.buildSetActionParams(p.corePkg, vault, ownerCap, p.quoteType, policy, SUI_ACTIONS.deepbookSwap, [p.cfg.swapMinRate])));
  }
  if (p.cfg.limitParams) {
    assertOk(await ownerExec(b.buildSetActionParams(p.corePkg, vault, ownerCap, p.quoteType, policy, SUI_ACTIONS.deepbookLimitOrder, p.cfg.limitParams)));
  }

  const ac = assertOk(await ownerExec(b.buildMintAgentCap(p.corePkg, vault, ownerCap, p.quoteType, policy, p.cfg.agentId, p.agentAddr)));
  const cap = createdId(ac, "::agent::AgentCap");

  return { vault, ownerCap, policy, cap };
}
