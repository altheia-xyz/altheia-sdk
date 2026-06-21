import { Transaction } from "@mysten/sui/transactions";
import { SuiRefs, CLOCK, deepbookWitnessType } from "./config.js";
import { SuiPolicyConfig } from "./policy.js";

const bytes = (s: string) => Array.from(new TextEncoder().encode(s));

// === Provisioning (owner-signed) ===

/** vault::provision_vault<Quote> — creates the shared Vault + sends OwnerCap to sender. */
export function buildProvisionVault(corePkg: string, quoteType: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({ target: `${corePkg}::vault::provision_vault`, typeArguments: [quoteType], arguments: [] });
  return tx;
}

/** vault::deposit<Quote> — fund the vault by splitting `amount` from gas. */
export function buildDeposit(corePkg: string, vault: string, quoteType: string, amount: bigint): Transaction {
  const tx = new Transaction();
  const [c] = tx.splitCoins(tx.gas, [tx.pure.u64(amount)]);
  tx.moveCall({ target: `${corePkg}::vault::deposit`, typeArguments: [quoteType], arguments: [tx.object(vault), c] });
  return tx;
}

/** vault::mint_policy<Quote> — budget + scope + allowlist + expiry. Returns the policy id via effects. */
export function buildMintPolicy(corePkg: string, vault: string, ownerCap: string, quoteType: string, cfg: SuiPolicyConfig): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${corePkg}::vault::mint_policy`,
    typeArguments: [quoteType],
    arguments: [
      tx.object(vault), tx.object(ownerCap),
      tx.pure.vector("u8", bytes(cfg.agentId)),
      tx.pure.u64(cfg.perTxCap ?? 0n),
      tx.pure.u64(cfg.perDayCap),
      tx.pure.vector("address", cfg.allowedPackages),
      tx.pure.vector("u8", cfg.allowedActions),
      tx.pure.u64(cfg.expiresAtMs),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

/** vault::admin_set_action_params<Quote> — per-action config (e.g. swap floor rate). */
export function buildSetActionParams(corePkg: string, vault: string, ownerCap: string, quoteType: string, policy: string, action: number, params: bigint[]): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${corePkg}::vault::admin_set_action_params`,
    typeArguments: [quoteType],
    arguments: [tx.object(vault), tx.object(ownerCap), tx.object(policy), tx.pure.u8(action), tx.pure.vector("u64", params), tx.object(CLOCK)],
  });
  return tx;
}

/** vault::mint_agent_cap<Quote> — deliver the scoped AgentCap to the agent address. */
export function buildMintAgentCap(corePkg: string, vault: string, ownerCap: string, quoteType: string, policyId: string, agentId: string, agentAddr: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${corePkg}::vault::mint_agent_cap`,
    typeArguments: [quoteType],
    arguments: [tx.object(vault), tx.object(ownerCap), tx.pure.id(policyId), tx.pure.vector("u8", bytes(agentId)), tx.pure.address(agentAddr)],
  });
  return tx;
}

/** registry::create — share an AdapterRegistry, send admin cap to sender. */
export function buildCreateRegistry(corePkg: string, ownerAddr: string): Transaction {
  const tx = new Transaction();
  const cap = tx.moveCall({ target: `${corePkg}::registry::create`, arguments: [] });
  tx.transferObjects([cap], tx.pure.address(ownerAddr));
  return tx;
}

/** registry::add_adapter<W> — approve an adapter witness type. */
export function buildApproveWitness(corePkg: string, registry: string, adminCap: string, witnessType: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({ target: `${corePkg}::registry::add_adapter`, typeArguments: [witnessType], arguments: [tx.object(registry), tx.object(adminCap)] });
  return tx;
}

// === Agent actions (agent-signed) ===

/** Gated quote->base swap — single on-chain adapter call (no composer wiring). */
export function buildSwap(refs: SuiRefs, amount: bigint): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.adapterPkg}::deepbook_adapter::execute_swap_quote_for_base`,
    typeArguments: [refs.baseType, refs.quoteType],
    arguments: [
      tx.object(refs.vault), tx.object(refs.cap), tx.object(refs.policy),
      tx.object(refs.pool), tx.object(refs.registry),
      tx.pure.u64(amount), tx.pure.address(refs.recipient), tx.object(CLOCK),
    ],
  });
  return tx;
}

/** Gated base->quote swap — sell/unwind a position; output settles INTO the vault. */
export function buildSellSwap(refs: SuiRefs, amount: bigint): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.adapterPkg}::deepbook_adapter::execute_swap_base_for_quote`,
    typeArguments: [refs.baseType, refs.quoteType],
    arguments: [
      tx.object(refs.vault), tx.object(refs.cap), tx.object(refs.policy),
      tx.object(refs.pool), tx.object(refs.registry),
      tx.pure.u64(amount), tx.pure.address(refs.recipient), tx.object(CLOCK),
    ],
  });
  return tx;
}

export type LimitParams = {
  clientOrderId: bigint; orderType: number; selfMatching: number;
  price: bigint; quantity: bigint; isBid: boolean; payWithDeep: boolean; expireTimestampMs: bigint;
};

/** Gated limit order via the TradingAccount (price-band enforced on-chain). */
export function buildPlaceLimit(refs: SuiRefs, p: LimitParams): Transaction {
  if (!refs.tradingAccount || !refs.balanceManager) throw new Error("placeLimit needs tradingAccount + balanceManager refs");
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.adapterPkg}::trading_account::place_limit_order`,
    typeArguments: [refs.baseType, refs.quoteType],
    arguments: [
      tx.object(refs.tradingAccount), tx.object(refs.cap), tx.object(refs.policy),
      tx.object(refs.pool), tx.object(refs.balanceManager),
      tx.pure.u64(p.clientOrderId), tx.pure.u8(p.orderType), tx.pure.u8(p.selfMatching),
      tx.pure.u64(p.price), tx.pure.u64(p.quantity), tx.pure.bool(p.isBid), tx.pure.bool(p.payWithDeep),
      tx.pure.u64(p.expireTimestampMs), tx.object(CLOCK),
    ],
  });
  return tx;
}

/** Gated cancel-all via the TradingAccount. */
export function buildCancelAll(refs: SuiRefs): Transaction {
  if (!refs.tradingAccount || !refs.balanceManager) throw new Error("cancelAll needs tradingAccount + balanceManager refs");
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.adapterPkg}::trading_account::cancel_all`,
    typeArguments: [refs.baseType, refs.quoteType],
    arguments: [tx.object(refs.tradingAccount), tx.object(refs.cap), tx.object(refs.policy), tx.object(refs.pool), tx.object(refs.balanceManager), tx.object(CLOCK)],
  });
  return tx;
}

// === Owner lifecycle (owner-signed) ===

/** vault::admin_revoke_policy — instant kill (vault is multi-asset, no type arg). */
export function buildRevoke(refs: SuiRefs): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_revoke_policy`,
    arguments: [tx.object(refs.vault), tx.object(mustOwnerCap(refs)), tx.object(refs.policy), tx.object(CLOCK)],
  });
  return tx;
}

/** vault::admin_pause_policy — freeze the agent without revoking. */
export function buildPause(refs: SuiRefs): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_pause_policy`,
    arguments: [tx.object(refs.vault), tx.object(mustOwnerCap(refs)), tx.object(refs.policy), tx.object(CLOCK)],
  });
  return tx;
}

/** vault::admin_unpause_policy — resume a paused agent. */
export function buildUnpause(refs: SuiRefs): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_unpause_policy`,
    arguments: [tx.object(refs.vault), tx.object(mustOwnerCap(refs)), tx.object(refs.policy), tx.object(CLOCK)],
  });
  return tx;
}

/** vault::admin_set_actions — replace the allowed-action set (vector<u8>). */
export function buildSetActions(refs: SuiRefs, actionIds: number[]): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_set_actions`,
    arguments: [tx.object(refs.vault), tx.object(mustOwnerCap(refs)), tx.object(refs.policy), tx.pure.vector("u8", actionIds), tx.object(CLOCK)],
  });
  return tx;
}

/** vault::admin_set_value_guard — global swap price-band (max slippage bps + base scalar). */
export function buildSetValueGuard(refs: SuiRefs, maxSlippageBps: number, baseScalar: number): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_set_value_guard`,
    arguments: [tx.object(refs.vault), tx.object(mustOwnerCap(refs)), tx.object(refs.policy), tx.pure.u64(maxSlippageBps), tx.pure.u64(baseScalar), tx.object(CLOCK)],
  });
  return tx;
}

/** One owner-signed kill+drain: revoke + (cancel + BM withdraw if order-trading)
 * + drain EVERY asset the multi-asset vault holds (budget quote + acquired base
 * + deep fee) to the owner. */
/**
 * Revoke + sweep the vault to the owner. `coinTypes` should be the types the
 * vault ACTUALLY holds (from vaultBalances) — draining a type with no balance
 * field aborts (vault::take_balance EInsufficientBalance). Falls back to the
 * known quote/base/deep set if not given (for vaults known to hold all three).
 */
export function buildKillDrain(refs: SuiRefs, ownerAddr: string, coinTypes?: string[]): Transaction {
  const tx = new Transaction();
  const ownerCap = mustOwnerCap(refs);
  tx.moveCall({ target: `${refs.corePkg}::vault::admin_revoke_policy`, arguments: [tx.object(refs.vault), tx.object(ownerCap), tx.object(refs.policy), tx.object(CLOCK)] });
  if (refs.balanceManager) {
    const proof = tx.moveCall({ target: `${refs.dbPkg}::balance_manager::generate_proof_as_owner`, arguments: [tx.object(refs.balanceManager)] });
    tx.moveCall({ target: `${refs.dbPkg}::pool::cancel_all_orders`, typeArguments: [refs.baseType, refs.quoteType], arguments: [tx.object(refs.pool), tx.object(refs.balanceManager), proof, tx.object(CLOCK)] });
    for (const t of [refs.baseType, refs.quoteType, refs.deepType]) {
      const coin = tx.moveCall({ target: `${refs.dbPkg}::balance_manager::withdraw_all`, typeArguments: [t], arguments: [tx.object(refs.balanceManager)] });
      tx.transferObjects([coin], tx.pure.address(ownerAddr));
    }
  }
  // Drain only the held types (Move can't iterate dynamic-field types).
  const types = coinTypes && coinTypes.length ? coinTypes : [refs.quoteType, refs.baseType, refs.deepType];
  for (const t of types) {
    const coin = tx.moveCall({ target: `${refs.corePkg}::vault::admin_withdraw_all`, typeArguments: [t], arguments: [tx.object(refs.vault), tx.object(ownerCap)] });
    tx.transferObjects([coin], tx.pure.address(ownerAddr));
  }
  return tx;
}

function mustOwnerCap(refs: SuiRefs): string {
  if (!refs.ownerCap) throw new Error("owner op needs refs.ownerCap");
  return refs.ownerCap;
}
