/** On-chain coordinates for an altheia-on-Sui deployment + an agent's objects. */
export type SuiRefs = {
  /** altheia core package id (vault/policy/receipt/registry/actions). */
  corePkg: string;
  /** altheia deepbook adapter package id. */
  adapterPkg: string;
  /** DeepBook v3 package id. */
  dbPkg: string;
  /** Shared AdapterRegistry id. */
  registry: string;
  /** Shared Vault<Quote> id (holds the spend asset). */
  vault: string;
  /** Shared Policy id. */
  policy: string;
  /** AgentCap id owned by the agent address. */
  cap: string;
  /** OwnerCap id (owner wallet) — required for kill+drain. */
  ownerCap?: string;
  /** DeepBook pool id. */
  pool: string;
  /** Shared TradingAccount id (limit/cancel only). */
  tradingAccount?: string;
  /** BalanceManager id (limit/cancel/drain only). */
  balanceManager?: string;
  /** Base asset type (e.g. DEEP). */
  baseType: string;
  /** Quote asset type = the vault asset (e.g. 0x2::sui::SUI). */
  quoteType: string;
  /** DeepBook DEEP token type (fee coin; zero on whitelisted pools). */
  deepType: string;
  /** Where swap outputs + leftovers are swept (usually the owner wallet). */
  recipient: string;
  /** altheia cetus adapter package id (CLMM venue). */
  cetusAdapterPkg?: string;
  /** Cetus GlobalConfig shared object. */
  cetusGlobalConfig?: string;
  /** Cetus CLMM Pool<A,B> shared object. */
  cetusPool?: string;
  /** Cetus pool type arg A. */
  cetusTypeA?: string;
  /** Cetus pool type arg B. */
  cetusTypeB?: string;
};

export const CLOCK = "0x6";

/** DeepBook order_type 0 = NO_RESTRICTION, self_matching 0 = SELF_MATCHING_ALLOWED. */
export const ORDER_TYPE_NO_RESTRICTION = 0;
export const SELF_MATCHING_ALLOWED = 0;

/** Witness type-tag for the deepbook adapter (registry key). */
export const deepbookWitnessType = (adapterPkg: string) =>
  `${adapterPkg}::deepbook_adapter::DeepBookWitness`;
