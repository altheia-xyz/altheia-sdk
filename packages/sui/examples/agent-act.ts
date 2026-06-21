/**
 * Demo agent action — runs ONE DeepBook swap AS THE AGENT, guarded + audited.
 * This is the developer's loop: the agent holds its own key, dry-runs the order
 * against the on-chain policy, records a denial if it would abort (so it reaches
 * the Chronicle), and submits a real DeepBook order if allowed.
 *
 * You get AGENT_PRIVKEY, VAULT, POLICY, CAP from the create-agent credentials
 * modal + the agent detail page. TOKEN is your operator session JWT, AGENT_ID is
 * the agent's id in the dashboard.
 *
 * Run a swap WITHIN the cap (allowed, real order):
 *   AGENT_PRIVKEY=suiprivkey1... VAULT=0x.. POLICY=0x.. CAP=0x.. \
 *   ALTHEIA_API=https://api.altheia.xyz TOKEN=... AGENT_ID=... \
 *   AMOUNT=0.4 npx tsx examples/agent-act.ts
 *
 * Run OVER the cap (denied, recorded, no order):  AMOUNT=0.9 ...
 */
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
  const c = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });
  const agent = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(process.env.AGENT_PRIVKEY!).secretKey);
  const agentAddr = agent.getPublicKey().toSuiAddress();
  const amountSui = Number(process.env.AMOUNT ?? "0.4");
  const amount = BigInt(Math.round(amountSui * 1e9));

  const refs: SuiRefs = {
    corePkg: CORE, adapterPkg: ADAPTER, dbPkg: DB, registry: REGISTRY,
    vault: process.env.VAULT!, policy: process.env.POLICY!, cap: process.env.CAP!,
    ownerCap: "", pool: POOL, baseType: DEEP, quoteType: SUI, deepType: DEEP, recipient: agentAddr,
  };

  console.log(`\n• agent ${agentAddr.slice(0, 10)} attempting DeepBook swap of ${amountSui} SUI`);
  const r = await guardedSubmit(c, keypairExecutor(c, agent), agentAddr, buildSwap(refs, amount), {
    baseUrl: process.env.ALTHEIA_API ?? "https://api.altheia.xyz",
    token: process.env.TOKEN ?? "",
    agent_id: process.env.AGENT_ID ?? "",
    action_type: "deepbook_swap",
    amount: amountSui,
    asset: "SUI",
  });

  if (r.ok) console.log(`\n✓ ALLOWED — real DeepBook order settled: ${r.digest}\n`);
  else console.log(`\n— DENIED on-chain (recorded to chronicle): ${r.reason_code}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
