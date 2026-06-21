import { SuiJsonRpcClient, getJsonRpcFullnodeUrl } from "@mysten/sui/jsonRpc";
import { agentRefs, readPolicyObject, vaultBalances, buildSwap, decodePolicyAbort } from "./dist/index.js";

const ADDR = "0x15e0c697fbccefb3dee103542af10ccf12e8b003d1e4544e5bfb3ad402a2e9a4";
const c = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });

const refs = await agentRefs(c, ADDR);
console.log("refs:", { vault: refs.vault.slice(0, 12), policy: refs.policy.slice(0, 12), cap: refs.cap.slice(0, 12) });

const pol = await readPolicyObject(c, refs.policy);
console.log("policy:", JSON.stringify(pol));

const bal = await vaultBalances(c, refs.vault);
console.log("vault balances:", bal);

const gas = await c.getBalance({ owner: ADDR });
console.log("agent gas (SUI):", Number(gas.totalBalance) / 1e9);

for (const [label, amt] of [["OK 0.05", 50_000_000n], ["OVER 0.2", 200_000_000n]]) {
  try {
    const tx = buildSwap(refs, amt);
    const dry = await c.devInspectTransactionBlock({ sender: ADDR, transactionBlock: tx });
    const st = dry.effects?.status;
    const ab = st?.error ? decodePolicyAbort({ message: st.error }) : null;
    console.log(`DRY ${label}: ${st?.status}${st?.error ? " | " + st.error : ""}${ab ? " | decoded=" + JSON.stringify(ab) : ""}`);
  } catch (e) {
    console.log(`DRY ${label}: threw ${String(e?.message ?? e).slice(0, 160)}`);
  }
}
