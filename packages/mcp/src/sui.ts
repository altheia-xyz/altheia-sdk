/**
 * @altheia-xyz/mcp — Sui-native MCP server.
 *
 * Exposes on-chain altheia-on-Sui tools to any MCP client. Reads
 * (status/history/preview) need only an RPC + the agent address; `swap` signs +
 * submits when an agent key is configured (hybrid), otherwise it dry-runs only.
 * Every swap is bounded by the on-chain policy.
 *
 * Tools:
 *   altheia_sui_status  — current policy (caps/scope/expiry/state) + vault balances
 *   altheia_sui_history — recent on-chain audit events for the agent
 *   altheia_sui_preview — dry-run a swap; returns the policy decision, no execution
 *   altheia_sui_swap    — gated swap on DeepBook or Cetus (dry-run guard, then submit if a key is set)
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import type { Transaction } from "@mysten/sui/transactions";
import { z } from "zod";
import {
  type SuiRefs,
  type Executor,
  buildSwap,
  buildSellSwap,
  buildCetusSwap,
  readPolicy,
  vaultBalances,
  readAuditLog,
  dryRunResult,
  assertOk,
} from "@altheia-xyz/sui";

export type Venue = "deepbook" | "cetus";
export type Direction = "buy" | "sell";
export type SwapInput = { venue: Venue; direction: Direction; amount: bigint };

/** Map venue+direction to the gated swap PTB. buy = spend the budget asset; sell = unwind. */
export function buildVenueSwap(refs: SuiRefs, p: SwapInput): Transaction {
  if (p.venue === "deepbook") return p.direction === "buy" ? buildSwap(refs, p.amount) : buildSellSwap(refs, p.amount);
  return buildCetusSwap(refs, p.amount, p.direction === "buy" ? "aToB" : "bToA");
}

export async function suiStatus(client: SuiJsonRpcClient, refs: SuiRefs) {
  const [policy, balances] = await Promise.all([readPolicy(client, refs.policy), vaultBalances(client, refs.vault)]);
  return { policy, balances };
}

export function suiHistory(client: SuiJsonRpcClient, refs: SuiRefs, limit?: number) {
  return readAuditLog(client, refs.corePkg, limit);
}

type DryShape = { effects?: { status?: { status?: string; error?: string } } };

/** Dry-run only: classify the policy decision without submitting. */
export async function suiPreview(client: SuiJsonRpcClient, refs: SuiRefs, sender: string, p: SwapInput) {
  const tx = buildVenueSwap(refs, p);
  const dry = await client.devInspectTransactionBlock({ sender, transactionBlock: tx });
  return dryRunResult(dry as DryShape);
}

export type SwapResult =
  | { ok: false; reason_code?: string; message?: string }
  | { ok: true; submitted: false; note: string }
  | { ok: true; submitted: true; digest: string };

/** Hybrid: dry-run guard, then submit if a signer is configured, else dry-run-only. */
export async function suiSwap(
  client: SuiJsonRpcClient,
  refs: SuiRefs,
  sender: string,
  p: SwapInput,
  exec?: Executor,
): Promise<SwapResult> {
  const tx = buildVenueSwap(refs, p);
  const dry = await client.devInspectTransactionBlock({ sender, transactionBlock: tx });
  const r = dryRunResult(dry as DryShape);
  if (!r.ok) return r.abort ? { ok: false, reason_code: r.abort.reason_code, message: r.abort.message } : { ok: false };
  if (!exec) return { ok: true, submitted: false, note: "no signer configured (set ALTHEIA_SUI_AGENT_KEY) — dry-run only" };
  const res = assertOk(await exec(tx));
  return { ok: true, submitted: true, digest: res.digest };
}

export interface AltheiaSuiMcpConfig {
  client: SuiJsonRpcClient;
  refs: SuiRefs;
  /** Agent address = devInspect sender. */
  agentAddr: string;
  /** Present => hybrid can sign+submit; absent => dry-run-only. */
  exec?: Executor;
}

const SERVER_INFO = { name: "altheia-sui-mcp", version: "0.0.1" };

export function createAltheiaSuiMcpServer(config: AltheiaSuiMcpConfig): {
  server: McpServer;
  start: (transport?: Transport) => Promise<void>;
} {
  const { client, refs, agentAddr, exec } = config;
  const server = new McpServer(SERVER_INFO, { capabilities: { tools: {} } });

  const swapShape = {
    venue: z.enum(["deepbook", "cetus"]).describe("Trading venue"),
    direction: z
      .enum(["buy", "sell"])
      .describe("buy = spend the vault budget asset to acquire a position; sell = unwind back to the budget asset"),
    amount: z.union([z.string(), z.number()]).describe("Amount in base units (u64) of the asset being spent"),
  };
  const toInput = (a: { venue: Venue; direction: Direction; amount: string | number }): SwapInput => ({
    venue: a.venue,
    direction: a.direction,
    amount: BigInt(a.amount),
  });
  const asText = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

  server.registerTool(
    "altheia_sui_status",
    {
      description: "Current on-chain policy (caps, scope, expiry, revoked/paused) plus the vault's coin balances for this agent.",
      inputSchema: {},
    },
    async () => asText(await suiStatus(client, refs)),
  );

  server.registerTool(
    "altheia_sui_history",
    {
      description: "Recent on-chain audit events for this agent (allowed actions, revocations) inscribed by altheia, newest first.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional().describe("Default 50") },
    },
    async (a) => asText(await suiHistory(client, refs, a.limit)),
  );

  server.registerTool(
    "altheia_sui_preview",
    {
      description: "Dry-run a swap against the on-chain policy WITHOUT executing. Returns whether it would be allowed, and if denied, the policy reason code.",
      inputSchema: swapShape,
    },
    async (a) => asText(await suiPreview(client, refs, agentAddr, toInput(a))),
  );

  server.registerTool(
    "altheia_sui_swap",
    {
      description: "Execute a gated swap on DeepBook or Cetus. Dry-runs first; if the policy denies it, nothing is submitted. If an agent key is configured it signs+submits and returns the tx digest; otherwise it returns a dry-run-only result.",
      inputSchema: swapShape,
    },
    async (a) => {
      const r = await suiSwap(client, refs, agentAddr, toInput(a), exec);
      return { ...asText(r), ...(r.ok ? {} : { isError: true }) };
    },
  );

  return {
    server,
    start: async (transport?: Transport) => {
      await server.connect(transport ?? new StdioServerTransport());
    },
  };
}
