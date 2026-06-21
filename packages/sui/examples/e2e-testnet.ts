/**
 * Live SDK e2e against the deployed altheia testnet packages. Exercises the
 * published @altheia-xyz/sui surface end-to-end:
 *   provisionAgent (owner) -> swap (agent) -> readAuditLog -> revoke (owner)
 *   -> swap halts -> killAndDrain (owner).
 *
 * Run: OWNER_PRIVKEY=suiprivkey1... npx tsx examples/e2e-testnet.ts
 */
import { SuiJsonRpcClient, getJsonRpcFullnodeUrl } from "@mysten/sui/jsonRpc";
import { Transaction } from "@mysten/sui/transactions";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import {
  AltheiaSui, provisionAgentSingle, keypairExecutor, readAuditLog,
  SUI_ACTIONS, type SuiRefs, type SuiPolicyConfig,
} from "../dist/index.js";

// Original (type-origin) id — used for refs/types/events.
const CORE = "0x49bebb9672a8a4ca8c26f5784f0357164148358b712661fb33e388ee41c8c74e";
// Upgraded version exposing the single-PTB by-value fns (provision_open etc.).
const CORE_LATEST = "0x840a70897c7e950627c045981a29e26790693bb469ffd782093b74b24589f8f3";
const ADAPTER = "0xf6026a4f13724b9b6156951da0ac7322cf95feec61d4470107e728608dd55ab2";
const DB = "0x22be4cade64bf2d02412c7e8d0e8beea2f78828b948118d46735315409371a3c";
const REGISTRY = "0x7eb576f49a744db62b117129f33cb15439d6f25ea3b83f74ba522aed7cc29111";
const POOL = "0x48c95963e9eac37a316b7ae04a0deb761bcdcc2b67912374d6036e7f0e9bae9f";
const DEEP = "0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP";
const SUI = "0x2::sui::SUI";

const log = (m: string) => console.log(`\n• ${m}`);

async function main() {
  const c = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });
  const owner = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(process.env.OWNER_PRIVKEY!).secretKey);
  const ownerAddr = owner.getPublicKey().toSuiAddress();
  const ownerExec = keypairExecutor(c, owner);

  const agent = Ed25519Keypair.generate();
  const agentAddr = agent.getPublicKey().toSuiAddress();
  log(`owner ${ownerAddr.slice(0, 10)} | agent ${agentAddr.slice(0, 10)}`);

  // 1. provision in ONE owner signature: vault + deposit + policy (+swap guard)
  //    + agent cap + agent gas, all composed in a single PTB against the
  //    upgraded core. (Was 5-6 separate signatures via provisionAgent.)
  const cfg: SuiPolicyConfig = {
    agentId: "agent-e2e-1",
    perDayCap: 2_000_000_000n,
    perTxCap: 600_000_000n,
    allowedPackages: [POOL],
    allowedActions: [SUI_ACTIONS.deepbookSwap],
    expiresAtMs: 4_102_444_800_000n,
    swapMinRate: 15_000_000n,
  };
  const prov = await provisionAgentSingle(ownerExec, {
    corePkg: CORE_LATEST, quoteType: SUI, agentAddr, ownerAddr,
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

  // 2. agent swaps (gated)
  const swap = await asAgent.swap(500_000_000n);
  log(`SWAP settled ✓ ${swap.digest}`);

  // 3. read the on-chain activity log
  const events = await readAuditLog(c, CORE, 5);
  log(`audit log (latest ${events.length}): ${events.map((e) => e.type).join(", ")}`);

  // 4. owner revokes
  const rev = await asOwner.revoke();
  log(`REVOKE ✓ ${rev.digest}`);

  // 5. agent swap now halts
  try {
    await asAgent.swap(500_000_000n);
    log("UNEXPECTED: swap succeeded after revoke");
  } catch (e) {
    log(`swap after revoke HALTED ✓ (${String((e as Error).message).slice(0, 60)}...)`);
  }

  // 6. owner kill+drain
  const drain = await asOwner.killAndDrain(ownerAddr);
  log(`KILL+DRAIN ✓ ${drain.digest}`);

  console.log("\n=== e2e complete ===");
}

main().catch((e) => { console.error(e); process.exit(1); });
