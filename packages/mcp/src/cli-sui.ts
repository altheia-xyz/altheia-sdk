#!/usr/bin/env node
/**
 * altheia-sui-mcp — launch the Sui-native MCP server over stdio.
 *
 * Env:
 *   SUI_RPC_URL              RPC endpoint (default: testnet fullnode)
 *   SUI_NETWORK              testnet | mainnet | devnet | localnet (default testnet)
 *   ALTHEIA_SUI_AGENT_ADDR   agent address (required for reads if no key)
 *   ALTHEIA_SUI_AGENT_KEY    agent private key (suiprivkey…) — enables signing
 *   ALTHEIA_SUI_RECIPIENT    where swap outputs sweep (default: agent address)
 *   ALTHEIA_SUI_*            deploy id overrides (see @altheia-xyz/sui deployFromEnv)
 */

import { SuiJsonRpcClient, getJsonRpcFullnodeUrl } from "@mysten/sui/jsonRpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { agentRefs, keypairExecutor, type Executor } from "@altheia-xyz/sui";
import { createAltheiaSuiMcpServer } from "./sui.js";

const network = (process.env.SUI_NETWORK ?? "testnet") as "testnet" | "mainnet" | "devnet" | "localnet";
const rpc = process.env.SUI_RPC_URL ?? getJsonRpcFullnodeUrl(network);
const agentKey = process.env.ALTHEIA_SUI_AGENT_KEY;
let agentAddr = process.env.ALTHEIA_SUI_AGENT_ADDR;
const recipient = process.env.ALTHEIA_SUI_RECIPIENT;

if (!agentAddr && !agentKey) {
  console.error("altheia-sui-mcp: set ALTHEIA_SUI_AGENT_ADDR (reads) and/or ALTHEIA_SUI_AGENT_KEY (to sign).");
  process.exit(1);
}

const client = new SuiJsonRpcClient({ url: rpc, network });

let exec: Executor | undefined;
if (agentKey) {
  const kp = Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(agentKey).secretKey);
  exec = keypairExecutor(client, kp);
  agentAddr ??= kp.getPublicKey().toSuiAddress();
}

const refs = await agentRefs(client, agentAddr!, undefined, recipient);
const { start } = createAltheiaSuiMcpServer({ client, refs, agentAddr: agentAddr!, exec });
await start();
console.error(`altheia-sui-mcp: serving agent ${agentAddr} on ${network}${exec ? " (signing enabled)" : " (dry-run only)"}`);
