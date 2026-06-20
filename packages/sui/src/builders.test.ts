import { describe, it, expect } from "vitest";
import { buildSwap, buildKillDrain, buildPlaceLimit } from "./builders.js";
import { provisionAgent } from "./client.js";
import { SUI_ACTIONS, type SuiPolicyConfig } from "./policy.js";
import type { SuiRefs } from "./config.js";

const refs: SuiRefs = {
  corePkg: "0xc0de", adapterPkg: "0xada9", dbPkg: "0xdb",
  registry: "0x4e6", vault: "0xa11", policy: "0x901c1", cap: "0xcab", ownerCap: "0x0e",
  pool: "0x9001", baseType: "0xb::deep::DEEP", quoteType: "0x2::sui::SUI", deepType: "0xb::deep::DEEP",
  recipient: "0x5ec",
};

const dump = (tx: any) => JSON.stringify(tx.getData());

describe("builders", () => {
  it("swap = single execute_swap_quote_for_base call", () => {
    const s = dump(buildSwap(refs, 500n));
    expect(s).toContain("execute_swap_quote_for_base");
    expect(s).toContain("deep::DEEP");
    expect(s).toContain("sui::SUI");
    // exactly one command (no composer-wired primitives)
    expect(buildSwap(refs, 500n).getData().commands.length).toBe(1);
  });

  it("kill+drain = revoke + admin_withdraw_all", () => {
    const s = dump(buildKillDrain(refs, "0x0e"));
    expect(s).toContain("admin_revoke_policy");
    expect(s).toContain("admin_withdraw_all");
  });

  it("placeLimit requires tradingAccount + balanceManager", () => {
    expect(() => buildPlaceLimit(refs, { clientOrderId: 1n, orderType: 0, selfMatching: 0, price: 1n, quantity: 1n, isBid: true, payWithDeep: false, expireTimestampMs: 1n })).toThrow();
  });
});

describe("provisionAgent", () => {
  it("captures ids in order", async () => {
    const calls: string[] = [];
    const mk = (changes: any[]) => ({ digest: "d", effects: { status: { status: "success" } }, objectChanges: changes } as any);
    let n = 0;
    const exec = async (tx: any) => {
      calls.push(JSON.stringify(tx.getData()));
      const i = n++;
      if (i === 0) return mk([
        { type: "created", objectType: "0xc0de::vault::Vault<0x2::sui::SUI>", objectId: "0xfa17" },
        { type: "created", objectType: "0xc0de::vault::OwnerCap", objectId: "0x0e" },
      ]);
      if (i === 2) return mk([{ type: "created", objectType: "0xc0de::policy::Policy", objectId: "0xb01c" }]);
      if (i === 4) return mk([{ type: "created", objectType: "0xc0de::agent::AgentCap", objectId: "0xcab" }]);
      return mk([]);
    };
    const cfg: SuiPolicyConfig = {
      agentId: "a1", perDayCap: 1000n, allowedPackages: ["0x9001"],
      allowedActions: [SUI_ACTIONS.deepbookSwap], expiresAtMs: 9_999n, swapMinRate: 15_000_000n,
    };
    const out = await provisionAgent(exec, { corePkg: "0xc0de", quoteType: "0x2::sui::SUI", agentAddr: "0xa9e7", fundAmount: 600n, cfg });
    expect(out).toEqual({ vault: "0xfa17", ownerCap: "0x0e", policy: "0xb01c", cap: "0xcab" });
    // pv, deposit, mintPolicy, setActionParams(swap), mintAgentCap = 5 calls
    expect(calls.length).toBe(5);
    expect(calls[3]).toContain("admin_set_action_params");
  });
});
