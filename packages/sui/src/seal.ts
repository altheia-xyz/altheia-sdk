import { Transaction } from "@mysten/sui/transactions";
import { fromHex } from "@mysten/sui/utils";
import { SuiRefs, CLOCK } from "./config.js";

/**
 * Seal custody helpers.
 *
 * The agent's signing key is Seal-encrypted under an identity namespaced to its
 * policy; `altheia::policy::seal_approve` gates decryption on the policy being
 * live + the requester being the operator-registered unseal authority. Revoke /
 * pause / expiry make the key permanently undecryptable.
 *
 * These are the pure PTB builders. The live SealClient encrypt/decrypt flow
 * (which needs testnet key servers + the deployed package) is wired at the e2e
 * step; `buildSealApprove` is the access-control tx that flow feeds to decrypt.
 */

/** The Seal identity for an agent's sealed key: the policy object id (the prefix
 * `seal_approve` enforces) + an optional suffix for multiple secrets per policy. */
export function sealId(policyId: string, suffix?: Uint8Array): Uint8Array {
  const prefix = fromHex(policyId);
  if (!suffix || suffix.length === 0) return prefix;
  const out = new Uint8Array(prefix.length + suffix.length);
  out.set(prefix);
  out.set(suffix, prefix.length);
  return out;
}

/** vault::admin_set_seal_custody — operator registers the device/runtime address
 * allowed to unseal the agent key while the policy is live. Owner-signed. */
export function buildSetSealCustody(refs: SuiRefs, unsealAuthority: string): Transaction {
  if (!refs.ownerCap) throw new Error("setSealCustody needs refs.ownerCap");
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::vault::admin_set_seal_custody`,
    arguments: [
      tx.object(refs.vault),
      tx.object(refs.ownerCap),
      tx.object(refs.policy),
      tx.pure.address(unsealAuthority),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

/** policy::seal_approve — the access-control tx Seal key servers dry-run before
 * releasing a decryption key share. Fed to SealClient.decrypt as the txBytes. */
export function buildSealApprove(refs: SuiRefs, id: Uint8Array): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${refs.corePkg}::policy::seal_approve`,
    arguments: [tx.pure.vector("u8", Array.from(id)), tx.object(refs.policy), tx.object(CLOCK)],
  });
  return tx;
}
