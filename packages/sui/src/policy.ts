/** Canonical action ids (mirror altheia::actions on-chain). */
export const SUI_ACTIONS = {
  transfer: 0,
  deepbookSwap: 1,
  deepbookLimitOrder: 2,
  deepbookCancel: 3,
  cetusSwap: 4,
} as const;
export type SuiActionId = (typeof SUI_ACTIONS)[keyof typeof SUI_ACTIONS];

/**
 * Operator policy for an agent. The required core is the budget + scope +
 * expiry (the track shape); per-tx and per-action params are optional.
 */
export type SuiPolicyConfig = {
  /** Label, becomes vector<u8> agent_id on-chain. */
  agentId: string;
  /** Required budget: max cumulative spend per rolling 24h (quote base-units). */
  perDayCap: bigint;
  /** Optional per-tx ceiling (0 = no per-tx limit). */
  perTxCap?: bigint;
  /** Protocol scope: package/pool ids the agent may touch (e.g. [poolId]). */
  allowedPackages: string[];
  /** Capability allowlist, default-deny (e.g. [SUI_ACTIONS.deepbookSwap]). */
  allowedActions: SuiActionId[];
  /** Absolute expiry (ms). */
  expiresAtMs: bigint;
  /**
   * Operator value-guard floor for swaps: minimum output base-units per
   * input quote-unit, times 1e9. Required if deepbookSwap is allowed.
   */
  swapMinRate?: bigint;
  /** Limit-order band [minPrice, maxPrice, maxSize] if deepbookLimitOrder allowed. */
  limitParams?: [bigint, bigint, bigint];
};
