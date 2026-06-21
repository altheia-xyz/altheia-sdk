# @altheia-xyz/sui

TypeScript SDK for altheia on Sui: a non-custodial control plane for on-chain AI agents.

An agent gets its own key and a vault governed by an on-chain Move Policy object:
per-transaction and per-day spend caps, allowed protocols, an expiry, and instant
revocation. This SDK builds the policy-gated transactions; the chain enforces the
policy. An over-budget or out-of-scope action reverts on-chain.

## Install

```bash
npm i @altheia-xyz/sui
```

## An agent in about five lines

```ts
import {
  SuiJsonRpcClient, getJsonRpcFullnodeUrl, Ed25519Keypair, decodeSuiPrivateKey,
  AltheiaSui, keypairExecutor, agentRefs, decodePolicyAbort,
} from "@altheia-xyz/sui";

const client = new SuiJsonRpcClient({ url: getJsonRpcFullnodeUrl("testnet"), network: "testnet" });
const kp = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(process.env.AGENT_PRIVKEY!).secretKey);

const refs  = await agentRefs(client, kp.getPublicKey().toSuiAddress()); // vault/policy/cap, from the key
const agent = new AltheiaSui(client, refs, keypairExecutor(client, kp));

try {
  const r = await agent.swap(50_000_000n);          // 0.05 SUI; gated by the policy
  console.log("allowed", r.digest);
} catch (e) {
  const ab = decodePolicyAbort(e);                  // over_per_tx_cap, policy_revoked, ...
  console.log("denied", ab?.reason_code);
}
```

The agent needs only its private key. `agentRefs` derives the rest from the
`AgentCap` it owns on chain.

## Exports

- `AltheiaSui` — high-level client (`swap`, ...)
- `agentRefs(client, address)` — derive the agent's vault/policy/cap from its key
- `keypairExecutor(client, signer)` — Node executor (a dapp-kit browser executor is also provided)
- PTB builders — `buildSwap`, `buildSellSwap`, `buildPlaceLimit`, `buildCancelAll`,
  `buildRevoke`, `buildKillDrain`, `buildPause`, `buildUnpause`, `buildSetActions`,
  `buildSetValueGuard`, and the provision builders
- Chain reads — `readPolicyObject`, `vaultBalances`
- `decodePolicyAbort`, `dryRunResult`, `guardedSubmit`
- `SUI_TESTNET` — the deployed testnet package ids

## Links

- Contracts (Move): https://github.com/altheia-xyz/altheia-sui
- Demo agent: https://github.com/altheia-xyz/altheia-sui-demo

Sui-native; also on Solana.
