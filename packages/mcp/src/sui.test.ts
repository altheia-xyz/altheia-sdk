import { describe, it, expect, vi } from "vitest";
import { buildVenueSwap, suiPreview, suiSwap } from "./sui.js";
import type { SuiRefs } from "@altheia-xyz/sui";

const refs: SuiRefs = {
  corePkg: "0xc0de", adapterPkg: "0xada9", dbPkg: "0xdb", registry: "0x4e6",
  vault: "0xa11", policy: "0x901c1", cap: "0xcab", ownerCap: "0x0e",
  pool: "0x9001", baseType: "0xb::deep::DEEP", quoteType: "0x2::sui::SUI", deepType: "0xb::deep::DEEP",
  recipient: "0x5ec",
  cetusAdapterPkg: "0xce70", cetusGlobalConfig: "0xcf9", cetusPool: "0xc9001",
  cetusTypeA: "0x2::sui::SUI", cetusTypeB: "0xd::usdc::USDC",
};

const okClient = { devInspectTransactionBlock: async () => ({ effects: { status: { status: "success" } } }) } as any;
const deniedClient = {
  devInspectTransactionBlock: async () => ({
    effects: { status: { status: "failure", error: 'MoveAbort(MoveLocation { name: Identifier("policy") }, 4) in command 0' } },
  }),
} as any;

describe("buildVenueSwap", () => {
  const dump = (t: any) => JSON.stringify(t.getData());
  it("deepbook buy -> execute_swap_quote_for_base", () => {
    expect(dump(buildVenueSwap(refs, { venue: "deepbook", direction: "buy", amount: 1n }))).toContain("execute_swap_quote_for_base");
  });
  it("deepbook sell -> execute_swap_base_for_quote", () => {
    expect(dump(buildVenueSwap(refs, { venue: "deepbook", direction: "sell", amount: 1n }))).toContain("execute_swap_base_for_quote");
  });
  it("cetus buy -> execute_swap_a_for_b", () => {
    expect(dump(buildVenueSwap(refs, { venue: "cetus", direction: "buy", amount: 1n }))).toContain("execute_swap_a_for_b");
  });
  it("cetus sell -> execute_swap_b_for_a", () => {
    expect(dump(buildVenueSwap(refs, { venue: "cetus", direction: "sell", amount: 1n }))).toContain("execute_swap_b_for_a");
  });
});

describe("suiPreview", () => {
  it("allowed dry-run => ok:true", async () => {
    expect(await suiPreview(okClient, refs, "0xa9e7", { venue: "deepbook", direction: "buy", amount: 1n })).toEqual({ ok: true });
  });
  it("policy-denied dry-run => ok:false + decoded reason", async () => {
    const r = await suiPreview(deniedClient, refs, "0xa9e7", { venue: "deepbook", direction: "buy", amount: 1n });
    expect(r.ok).toBe(false);
    expect(r.abort?.reason_code).toBe("over_per_tx_cap");
  });
});

describe("suiSwap (hybrid)", () => {
  it("denied => nothing submitted", async () => {
    const exec = vi.fn();
    const r = await suiSwap(deniedClient, refs, "0xa9e7", { venue: "deepbook", direction: "buy", amount: 1n }, exec as any);
    expect(r).toEqual({ ok: false, reason_code: "over_per_tx_cap", message: "over per-tx cap" });
    expect(exec).not.toHaveBeenCalled();
  });
  it("allowed + no signer => dry-run-only", async () => {
    const r = await suiSwap(okClient, refs, "0xa9e7", { venue: "cetus", direction: "buy", amount: 1n });
    expect(r).toMatchObject({ ok: true, submitted: false });
  });
  it("allowed + signer => submits + returns digest", async () => {
    const exec = vi.fn(async () => ({ digest: "0xDIG", effects: { status: { status: "success" } } }));
    const r = await suiSwap(okClient, refs, "0xa9e7", { venue: "deepbook", direction: "buy", amount: 1n }, exec as any);
    expect(r).toEqual({ ok: true, submitted: true, digest: "0xDIG" });
    expect(exec).toHaveBeenCalledOnce();
  });
});
