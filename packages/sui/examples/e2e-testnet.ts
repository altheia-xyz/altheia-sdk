/**
 * Live SDK e2e against the deployed MULTI-ASSET altheia testnet packages:
 *   provisionAgentMulti (owner, 1 sig) -> swap buy (agent, DEEP settles into the
 *   vault) -> sellSwap (agent, sell the uncapped DEEP position back) ->
 *   readAuditLog -> revoke (owner) -> swap halts -> killAndDrain (owner, sweeps
 *   SUI + DEEP).
 *
 * Run: OWNER_PRIVKEY=suiprivkey1... npx tsx examples/e2e-testnet.ts
 */
import { SuiJsonRpcClient, getJsonRpcFullnodeUrl } from "@mysten/sui/jsonRpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import {
  AltheiaSui, provisionAgentMulti, keypairExecutor, readAuditLog,
  SUI_ACTIONS, type SuiRefs, type SuiPolicyConfig,
} from "../dist/index.js";

// Multi-asset deployment (fresh republish — one core id, no upgrade split).
const CORE = "0x786dfa134ccb4d5144bacf0998b356aafdef0c99121d8a35ed237627d173d917";
const ADAPTER = "0xac114631b134549c489b4f00ee693b1096a38027473202865bde52b7259ee8b7";
const REGISTRY = "0xe057edccd17e284c7c1307c7d2b260c29d72d4594bed5f49785f91daa5760d12";
const DB = "0x22be4cade64bf2d02412c7e8d0e8beea2f78828b948118d46735315409371a3c";
const POOL = "0x48c95963e9eac37a316b7ae04a0deb761bcdcc2b67912374d6036e7f0e9bae9f";
const DEEP = "0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP";
const SUI = "0x2::sui::SUI";

const log = (m: string) => console.log(`\n• ${m}`);

/** Read the vault's balance of `deepType` from its dynamic fields (0 if absent). */
async function vaultDeepBalance(c: SuiJsonRpcClient, vault: string, deepType: string): Promise<bigint> {
  const key = deepType.replace(/^0x/, "").toLowerCase();
  const dfs = await c.getDynamicFields({ parentId: vault });
  const field = dfs.data.find((d) => String((d.name as { value?: unknown })?.value ?? "").toLowerCase() === key);
  if (!field) return 0n;
  const obj = await c.getObject({ id: field.objectId, options: { showContent: true } });
  const value = ((obj.data?.content as { fields?: { value?: string } } | undefined)?.fields?.value) ?? 0;
  return BigInt(value);
}

async function main() {
  const c = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });
  const owner = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(process.env.OWNER_PRIVKEY!).secretKey);
  const ownerAddr = owner.getPublicKey().toSuiAddress();
  const ownerExec = keypairExecutor(c, owner);

  const agent = Ed25519Keypair.generate();
  const agentAddr = agent.getPublicKey().toSuiAddress();
  log(`owner ${ownerAddr.slice(0, 10)} | agent ${agentAddr.slice(0, 10)}`);

  // 1. provision in ONE owner signature: vault + deposit(SUI) + policy + cap(SUI)
  //    + swap guard + agent cap + agent gas, one PTB. SUI is the capped budget
  //    asset; DEEP acquired via swaps is an uncapped position.
  const cfg: SuiPolicyConfig = {
    agentId: "agent-ma-1",
    perDayCap: 2_000_000_000n,
    perTxCap: 600_000_000n,
    allowedPackages: [POOL],
    allowedActions: [SUI_ACTIONS.deepbookSwap],
    expiresAtMs: 4_102_444_800_000n,
    swapMinRate: 15_000_000n,
  };
  const prov = await provisionAgentMulti(ownerExec, {
    corePkg: CORE, quoteType: SUI, agentAddr, ownerAddr,
    fundAmount: 600_000_000n, agentGas: 100_000_000n, cfg,
  });
  log(`provisioned in ONE tx: vault ${prov.vault.slice(0, 10)} policy ${prov.policy.slice(0, 10)} cap ${prov.cap.slice(0, 10)}`);

  const refs: SuiRefs = {
    corePkg: CORE, adapterPkg: ADAPTER, dbPkg: DB, registry: REGISTRY,
    vault: prov.vault, policy: prov.policy, cap: prov.cap, ownerCap: prov.ownerCap,
    pool: POOL, baseType: DEEP, quoteType: SUI, deepType: DEEP, recipient: ownerAddr,
  };
  const asAgent = new AltheiaSui(c, refs, keypairExecutor(c, agent));
  const asOwner = new AltheiaSui(c, refs, ownerExec);

  // 2. agent BUYS: spend capped SUI, receive DEEP — DEEP settles INTO the vault.
  const buy = await asAgent.swap(500_000_000n);
  log(`BUY (SUI->DEEP) settled ✓ ${buy.digest} — DEEP settles into the vault`);

  // 3. agent SELLS the uncapped DEEP position back (round-trip). Sell exactly
  //    what the buy filled (testnet pool liquidity varies; a thin book can fill
  //    0, in which case there's nothing to unwind).
  const deepBal = await vaultDeepBalance(c, prov.vault, DEEP);
  if (deepBal > 0n) {
    const sell = await asAgent.sellSwap(deepBal);
    log(`SELL (DEEP->SUI) settled ✓ ${sell.digest} — unwound ${deepBal} uncapped DEEP`);
  } else {
    log("BUY filled 0 DEEP (DeepBook SUI->DEEP book empty right now) — vault SUI intact, skipping sell");
  }

  // 4. read the on-chain activity log
  const events = await readAuditLog(c, CORE, 6);
  log(`audit log (latest ${events.length}): ${events.map((e) => e.type).join(", ")}`);

  // 5. owner revokes
  const rev = await asOwner.revoke();
  log(`REVOKE ✓ ${rev.digest}`);

  // 6. agent swap now halts
  try {
    await asAgent.swap(500_000_000n);
    log("UNEXPECTED: swap succeeded after revoke");
  } catch (e) {
    log(`swap after revoke HALTED ✓ (${String((e as Error).message).slice(0, 60)}...)`);
  }

  // 7. owner kill+drain — sweeps SUI + DEEP (both assets) back to the owner
  const drain = await asOwner.killAndDrain(ownerAddr);
  log(`KILL+DRAIN ✓ ${drain.digest} — SUI + DEEP swept to owner`);

  console.log("\n=== multi-asset e2e complete ===");
}

main().catch((e) => { console.error(e); process.exit(1); });
