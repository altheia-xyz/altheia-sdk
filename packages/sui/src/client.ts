import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { Transaction } from "@mysten/sui/transactions";
import { SuiRefs, CLOCK } from "./config.js";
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

/**
 * One-PTB provisioning — a SINGLE owner signature. Requires the upgraded core
 * (the version exposing vault::provision_open / mint_policy_with_guard /
 * share_vault, which return objects by value). Composes
 * provision -> deposit -> mint_policy (+swap guard) -> mint_agent_cap -> share
 * in one transaction. The quote is funded by splitting the gas coin, so this
 * path is SUI-quote only for now (a non-SUI quote needs a coin input arg).
 *
 * `corePkg` must be the UPGRADED package id (the version that introduced the
 * by-value functions), not the original type-origin id.
 */
export async function provisionAgentSingle(
  exec: Executor,
  p: { corePkg: string; quoteType: string; agentAddr: string; ownerAddr: string; fundAmount: bigint; agentGas: bigint; cfg: SuiPolicyConfig },
): Promise<ProvisionResult> {
  const tx = new Transaction();
  const agentId = Array.from(new TextEncoder().encode(p.cfg.agentId));
  // split the vault deposit AND the agent's gas top-up from the gas coin, so
  // the whole agent setup is one signature (SUI-quote only — non-SUI needs a
  // separate coin input for the deposit).
  const split = tx.splitCoins(tx.gas, [tx.pure.u64(p.fundAmount), tx.pure.u64(p.agentGas)]);
  const coin = split[0]!;
  const gasCoin = split[1]!;
  tx.transferObjects([gasCoin], tx.pure.address(p.agentAddr));
  const prov = tx.moveCall({ target: `${p.corePkg}::vault::provision_open`, typeArguments: [p.quoteType] });
  const vault = prov[0]!;
  const owner = prov[1]!;
  tx.moveCall({ target: `${p.corePkg}::vault::deposit`, typeArguments: [p.quoteType], arguments: [vault, coin] });
  const policy = tx.moveCall({
    target: `${p.corePkg}::vault::mint_policy_with_guard`,
    typeArguments: [p.quoteType],
    arguments: [
      vault,
      owner,
      tx.pure.vector("u8", agentId),
      tx.pure.u64(p.cfg.perTxCap ?? 0n),
      tx.pure.u64(p.cfg.perDayCap),
      tx.pure.vector("address", p.cfg.allowedPackages),
      tx.pure.vector("u8", p.cfg.allowedActions),
      tx.pure.u64(p.cfg.expiresAtMs),
      tx.pure.u64(p.cfg.swapMinRate ?? 0n),
      tx.object(CLOCK),
    ],
  });
  tx.moveCall({
    target: `${p.corePkg}::vault::mint_agent_cap_for`,
    typeArguments: [p.quoteType],
    arguments: [vault, owner, policy, tx.pure.vector("u8", agentId), tx.pure.address(p.agentAddr)],
  });
  tx.moveCall({ target: `${p.corePkg}::vault::share_vault`, typeArguments: [p.quoteType], arguments: [vault] });
  tx.moveCall({ target: `${p.corePkg}::policy::share`, arguments: [policy] });
  tx.transferObjects([owner], tx.pure.address(p.ownerAddr));

  const res = assertOk(await exec(tx));
  return {
    vault: createdId(res, "::vault::Vault"),
    ownerCap: createdId(res, "::vault::OwnerCap"),
    policy: createdId(res, "::policy::Policy"),
    cap: createdId(res, "::agent::AgentCap"),
  };
}
