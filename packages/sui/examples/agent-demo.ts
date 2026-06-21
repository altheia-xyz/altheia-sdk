/**
 * Gated demo agent loop — press ENTER to run each action, so you can record a
 * clip per step and cut to the dashboard Chronicle between them.
 *
 * It acts AS THE AGENT (its own key, on-chain policy enforced):
 *   1) a swap WITHIN the per-tx cap   → allowed, real DeepBook order
 *   2) a swap OVER the per-tx cap      → denied on-chain, logged to Chronicle
 *   3) (you revoke in the dashboard)   → the same swap now HALTS
 *
 * Owner revoke + withdraw-to-wallet are done in the web dashboard (they use the
 * stored OwnerCap and sweep to your connected main wallet) — cleaner on camera.
 *
 * Run:
 *   AGENT_PRIVKEY=suiprivkey1... VAULT=0x.. POLICY=0x.. CAP=0x.. \
 *   ALTHEIA_API=https://api.altheia.xyz TOKEN=<operator jwt> AGENT_ID=<dashboard id> \
 *   npx tsx examples/agent-demo.ts
 *   (optional: AMOUNT_OK=0.05 AMOUNT_OVER=0.2  — relative to your per-tx cap)
 */
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { SuiJsonRpcClient, getJsonRpcFullnodeUrl } from "@mysten/sui/jsonRpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { buildSwap, keypairExecutor, guardedSubmit, type SuiRefs } from "../dist/index.js";

const CORE = "0x786dfa134ccb4d5144bacf0998b356aafdef0c99121d8a35ed237627d173d917";
const ADAPTER = "0xac114631b134549c489b4f00ee693b1096a38027473202865bde52b7259ee8b7";
const REGISTRY = "0xe057edccd17e284c7c1307c7d2b260c29d72d4594bed5f49785f91daa5760d12";
const DB = "0x22be4cade64bf2d02412c7e8d0e8beea2f78828b948118d46735315409371a3c";
const POOL = "0x48c95963e9eac37a316b7ae04a0deb761bcdcc2b67912374d6036e7f0e9bae9f";
const DEEP = "0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP";
const SUI = "0x2::sui::SUI";

async function main() {
  const rl = createInterface({ input, output });
  const gate = (label: string) => rl.question(`\n▶ ${label}\n  press ENTER to run… `);

  const c = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });
  const agent = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(process.env.AGENT_PRIVKEY!).secretKey);
  const agentAddr = agent.getPublicKey().toSuiAddress();
  const refs: SuiRefs = {
    corePkg: CORE, adapterPkg: ADAPTER, dbPkg: DB, registry: REGISTRY,
    vault: process.env.VAULT!, policy: process.env.POLICY!, cap: process.env.CAP!,
    ownerCap: "", pool: POOL, baseType: DEEP, quoteType: SUI, deepType: DEEP, recipient: agentAddr,
  };
  const audit = { baseUrl: process.env.ALTHEIA_API ?? "https://api.altheia.xyz", token: process.env.TOKEN ?? "", agent_id: process.env.AGENT_ID ?? "", action_type: "deepbook_swap", asset: "SUI" };
  const OK = Number(process.env.AMOUNT_OK ?? "0.05");
  const OVER = Number(process.env.AMOUNT_OVER ?? "0.2");

  async function swap(amountSui: number) {
    const r = await guardedSubmit(c, keypairExecutor(c, agent), agentAddr, buildSwap(refs, BigInt(Math.round(amountSui * 1e9))), { ...audit, amount: amountSui });
    if (r.ok) console.log(`  ✓ ALLOWED — real DeepBook order settled: ${r.digest}`);
    else console.log(`  — DENIED on-chain (logged to chronicle): ${r.reason_code}`);
  }

  console.log(`\nagent ${agentAddr.slice(0, 12)} · vault ${refs.vault.slice(0, 10)}`);

  await gate(`STEP 1 — agent swaps ${OK} SUI on DeepBook (within the per-tx cap)`);
  await swap(OK);

  await gate(`STEP 2 — agent attempts ${OVER} SUI (OVER the per-tx cap)`);
  await swap(OVER);

  await gate(`STEP 3 — revoke the agent in the dashboard first, then ENTER: agent retries ${OK} SUI`);
  await swap(OK);

  console.log("\n— done. Withdraw the funds to your main wallet from the dashboard. —\n");
  rl.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
