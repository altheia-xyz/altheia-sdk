import type { SuiJsonRpcClient, SuiTransactionBlockResponse } from "@mysten/sui/jsonRpc";
import type { Signer } from "@mysten/sui/cryptography";
import type { Transaction } from "@mysten/sui/transactions";

/**
 * Signs + submits a built PTB and returns the response. Pluggable so the same
 * SDK works in Node (keypair) and the browser (dapp-kit's signAndExecute).
 */
export type Executor = (tx: Transaction) => Promise<SuiTransactionBlockResponse>;

/** Node/agent executor from a keypair. Waits for finality so sequential txs
 * from the same signer don't race on stale gas/object versions. */
export function keypairExecutor(client: SuiJsonRpcClient, signer: Signer): Executor {
  return async (tx) => {
    const res = await client.signAndExecuteTransaction({
      signer,
      transaction: tx,
      options: { showEffects: true, showObjectChanges: true, showEvents: true },
    });
    await client.waitForTransaction({ digest: res.digest });
    return res;
  };
}

/** Throw on a failed tx; return the response on success. */
export function assertOk(res: SuiTransactionBlockResponse): SuiTransactionBlockResponse {
  if (res.effects?.status.status !== "success") {
    throw new Error(res.effects?.status.error ?? "transaction failed");
  }
  return res;
}

/** First created object whose type contains `needle`. */
export function createdId(res: SuiTransactionBlockResponse, needle: string): string {
  for (const c of res.objectChanges ?? []) {
    if (c.type === "created" && (c.objectType ?? "").includes(needle)) return c.objectId;
  }
  throw new Error(`no created object matching ${needle}`);
}
