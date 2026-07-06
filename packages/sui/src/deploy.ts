import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import type { SuiRefs } from "./config.js";

/** Fixed (agent-independent) coordinates for an altheia-on-Sui deployment. */
export type SuiDeploy = {
  corePkg: string;
  adapterPkg: string;
  dbPkg: string;
  registry: string;
  pool: string;
  baseType: string;
  quoteType: string;
  cetusAdapterPkg?: string;
  cetusGlobalConfig?: string;
  cetusPool?: string;
  cetusTypeA?: string;
  cetusTypeB?: string;
};

/** Deployed altheia-on-Sui testnet coordinates (fixed — same for every agent). */
export const SUI_TESTNET: SuiDeploy = {
  corePkg: "0x786dfa134ccb4d5144bacf0998b356aafdef0c99121d8a35ed237627d173d917",
  adapterPkg: "0xac114631b134549c489b4f00ee693b1096a38027473202865bde52b7259ee8b7",
  dbPkg: "0x22be4cade64bf2d02412c7e8d0e8beea2f78828b948118d46735315409371a3c",
  registry: "0xe057edccd17e284c7c1307c7d2b260c29d72d4594bed5f49785f91daa5760d12",
  pool: "0x48c95963e9eac37a316b7ae04a0deb761bcdcc2b67912374d6036e7f0e9bae9f",
  baseType: "0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP",
  quoteType: "0x2::sui::SUI",
};

const DEPLOY_ENV: Record<keyof SuiDeploy, string> = {
  corePkg: "ALTHEIA_SUI_CORE_PKG",
  adapterPkg: "ALTHEIA_SUI_ADAPTER_PKG",
  dbPkg: "ALTHEIA_SUI_DB_PKG",
  registry: "ALTHEIA_SUI_REGISTRY",
  pool: "ALTHEIA_SUI_POOL",
  baseType: "ALTHEIA_SUI_BASE_TYPE",
  quoteType: "ALTHEIA_SUI_QUOTE_TYPE",
  cetusAdapterPkg: "ALTHEIA_SUI_CETUS_ADAPTER_PKG",
  cetusGlobalConfig: "ALTHEIA_SUI_CETUS_GLOBAL_CONFIG",
  cetusPool: "ALTHEIA_SUI_CETUS_POOL",
  cetusTypeA: "ALTHEIA_SUI_CETUS_TYPE_A",
  cetusTypeB: "ALTHEIA_SUI_CETUS_TYPE_B",
};

/**
 * Overlay ALTHEIA_SUI_* env vars onto a base deploy. Lets a redeploy (new
 * package/object ids) be picked up by setting env vars — no SDK rebuild.
 */
export function deployFromEnv(
  base: SuiDeploy = SUI_TESTNET,
  env: Record<string, string | undefined> = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {},
): SuiDeploy {
  const out: SuiDeploy = { ...base };
  for (const key of Object.keys(DEPLOY_ENV) as (keyof SuiDeploy)[]) {
    const v = env[DEPLOY_ENV[key]];
    if (v) out[key] = v;
  }
  return out;
}

/**
 * Build full SuiRefs for an agent from JUST its address — derives vault/policy/
 * cap from the AgentCap the agent owns on chain. An agent author needs only the
 * key; everything else the SDK resolves.
 */
export async function agentRefs(client: SuiJsonRpcClient, agentAddr: string, deploy: SuiDeploy = deployFromEnv(), recipient?: string): Promise<SuiRefs> {
  const owned = await client.getOwnedObjects({
    owner: agentAddr,
    filter: { StructType: `${deploy.corePkg}::agent::AgentCap` },
    options: { showContent: true },
  });
  const data = owned.data[0]?.data;
  if (!data) throw new Error(`no AgentCap owned by ${agentAddr} — wrong key, or the agent isn't provisioned`);
  const f = (data.content as unknown as { fields: { id: { id: string }; vault_id: string; policy_id: string } }).fields;
  return {
    corePkg: deploy.corePkg, adapterPkg: deploy.adapterPkg, dbPkg: deploy.dbPkg, registry: deploy.registry,
    vault: f.vault_id, policy: f.policy_id, cap: f.id.id, ownerCap: "",
    pool: deploy.pool, baseType: deploy.baseType, quoteType: deploy.quoteType, deepType: deploy.baseType,
    recipient: recipient ?? agentAddr,
    cetusAdapterPkg: deploy.cetusAdapterPkg, cetusGlobalConfig: deploy.cetusGlobalConfig,
    cetusPool: deploy.cetusPool, cetusTypeA: deploy.cetusTypeA, cetusTypeB: deploy.cetusTypeB,
  };
}
