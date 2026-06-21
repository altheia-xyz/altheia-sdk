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
  /** Buy: spend quote (budget-capped), receive base — settles INTO the vault. */
  async swap(amount: bigint | number): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildSwap(this.refs, BigInt(amount)))).digest };
  }
  /** Sell/unwind: spend base (a position asset), receive quote — settles INTO the vault. */
  async sellSwap(amount: bigint | number): Promise<ActionResult> {
    return { digest: assertOk(await this.exec(b.buildSellSwap(this.refs, BigInt(amount)))).digest };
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
  /** Revoke + drain every vault asset (quote + acquired base + deep) to the owner. */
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
 * One-PTB provisioning for the MULTI-ASSET core — a SINGLE owner signature.
 * Composes: provision_open -> deposit -> mint_policy_open -> add_asset_cap (the
 * funded budget asset) -> set swap value-guard -> mint_agent_cap -> share, plus
 * an agent gas top-up. The vault holds many coin types; this funds + caps the
 * one budget asset (`quoteType`). Assets the agent later acquires via swaps are
 * uncapped positions it can sell back. SUI-quote only for now (the deposit is
 * split from gas; a non-SUI budget needs a coin input).
 *
 * `corePkg` must be the multi-asset core package id.
 */
export async function provisionAgentMulti(
  exec: Executor,
  p: { corePkg: string; quoteType: string; agentAddr: string; ownerAddr: string; fundAmount: bigint; agentGas: bigint; cfg: SuiPolicyConfig; extraCaps?: { coinType: string; perTxCap?: bigint; perDayCap: bigint }[] },
): Promise<ProvisionResult> {
  const tx = new Transaction();
  const agentId = Array.from(new TextEncoder().encode(p.cfg.agentId));
  const split = tx.splitCoins(tx.gas, [tx.pure.u64(p.fundAmount), tx.pure.u64(p.agentGas)]);
  const coin = split[0]!;
  const gasCoin = split[1]!;
  tx.transferObjects([gasCoin], tx.pure.address(p.agentAddr));

  const prov = tx.moveCall({ target: `${p.corePkg}::vault::provision_open` });
  const vault = prov[0]!;
  const owner = prov[1]!;

  tx.moveCall({ target: `${p.corePkg}::vault::deposit`, typeArguments: [p.quoteType], arguments: [vault, coin] });

  const policy = tx.moveCall({
    target: `${p.corePkg}::vault::mint_policy_open`,
    arguments: [
      vault,
      owner,
      tx.pure.vector("u8", agentId),
      tx.pure.vector("address", p.cfg.allowedPackages),
      tx.pure.vector("u8", p.cfg.allowedActions),
      tx.pure.u64(p.cfg.expiresAtMs),
    ],
  });

  // cap the funded budget asset
  tx.moveCall({
    target: `${p.corePkg}::vault::add_asset_cap`,
    typeArguments: [p.quoteType],
    arguments: [vault, owner, policy, tx.pure.u64(p.cfg.perTxCap ?? 0n), tx.pure.u64(p.cfg.perDayCap), tx.object(CLOCK)],
  });

  // cap additional (unfunded) assets — the agent may hold/trade them up to these
  // limits; they're funded later by deposits or acquired via swaps.
  for (const ec of p.extraCaps ?? []) {
    tx.moveCall({
      target: `${p.corePkg}::vault::add_asset_cap`,
      typeArguments: [ec.coinType],
      arguments: [vault, owner, policy, tx.pure.u64(ec.perTxCap ?? 0n), tx.pure.u64(ec.perDayCap), tx.object(CLOCK)],
    });
  }

  // swap value-guard (action_params[deepbook_swap] = [min_rate])
  if (p.cfg.swapMinRate != null) {
    tx.moveCall({
      target: `${p.corePkg}::vault::admin_set_action_params`,
      arguments: [vault, owner, policy, tx.pure.u8(SUI_ACTIONS.deepbookSwap), tx.pure.vector("u64", [p.cfg.swapMinRate]), tx.object(CLOCK)],
    });
  }

  tx.moveCall({
    target: `${p.corePkg}::vault::mint_agent_cap_for`,
    arguments: [vault, owner, policy, tx.pure.vector("u8", agentId), tx.pure.address(p.agentAddr)],
  });
  tx.moveCall({ target: `${p.corePkg}::vault::share_vault`, arguments: [vault] });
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
