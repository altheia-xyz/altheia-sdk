import { describe, it, expect } from "vitest";
import { buildSwap, buildSellSwap, buildKillDrain, buildPlaceLimit, buildPause, buildUnpause, buildSetActions, buildSetValueGuard, buildCetusSwap } from "./builders.js";
import { provisionAgentMulti } from "./client.js";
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
    expect(buildSwap(refs, 500n).getData().commands.length).toBe(1);
  });

  it("sellSwap = execute_swap_base_for_quote (unwind)", () => {
    const s = dump(buildSellSwap(refs, 100n));
    expect(s).toContain("execute_swap_base_for_quote");
  });

  it("kill+drain = revoke + admin_withdraw_all over assets", () => {
    const s = dump(buildKillDrain(refs, "0x0e"));
    expect(s).toContain("admin_revoke_policy");
    expect(s).toContain("admin_withdraw_all");
  });

  it("pause = admin_pause_policy call", () => {
    expect(dump(buildPause(refs))).toContain("admin_pause_policy");
  });

  it("unpause = admin_unpause_policy call", () => {
    expect(dump(buildUnpause(refs))).toContain("admin_unpause_policy");
  });

  it("setActions = admin_set_actions call", () => {
    expect(dump(buildSetActions(refs, [0, 1]))).toContain("admin_set_actions");
  });

  it("setValueGuard = admin_set_value_guard call", () => {
    expect(dump(buildSetValueGuard(refs, 100, 1_000_000))).toContain("admin_set_value_guard");
  });

  it("placeLimit requires tradingAccount + balanceManager", () => {
    expect(() => buildPlaceLimit(refs, { clientOrderId: 1n, orderType: 0, selfMatching: 0, price: 1n, quantity: 1n, isBid: true, payWithDeep: false, expireTimestampMs: 1n })).toThrow();
  });
});

const cetusRefs: SuiRefs = {
  ...refs,
  cetusAdapterPkg: "0xce70", cetusGlobalConfig: "0xcf9", cetusPool: "0xc9001",
  cetusTypeA: "0x2::sui::SUI", cetusTypeB: "0xd::usdc::USDC",
};

describe("cetus builders", () => {
  it("cetusSwap aToB = single execute_swap_a_for_b with A,B type args", () => {
    const tx = buildCetusSwap(cetusRefs, 500n, "aToB");
    const s = dump(tx);
    expect(s).toContain("cetus_adapter");
    expect(s).toContain("execute_swap_a_for_b");
    expect(s).toContain("sui::SUI");
    expect(s).toContain("usdc::USDC");
    expect(tx.getData().commands.length).toBe(1);
  });

  it("cetusSwap bToA = execute_swap_b_for_a", () => {
    expect(dump(buildCetusSwap(cetusRefs, 500n, "bToA"))).toContain("execute_swap_b_for_a");
  });

  it("cetusSwap throws when cetus refs missing", () => {
    expect(() => buildCetusSwap(refs, 500n, "aToB")).toThrow();
  });
});

describe("provisionAgentMulti", () => {
  it("provisions in ONE PTB and captures ids", async () => {
    const calls: string[] = [];
    const exec = async (tx: any) => {
      calls.push(JSON.stringify(tx.getData()));
      return {
        digest: "d",
        effects: { status: { status: "success" } },
        objectChanges: [
          { type: "created", objectType: "0xc0de::vault::Vault", objectId: "0xfa17" },
          { type: "created", objectType: "0xc0de::vault::OwnerCap", objectId: "0x0e" },
          { type: "created", objectType: "0xc0de::policy::Policy", objectId: "0xb01c" },
          { type: "created", objectType: "0xc0de::agent::AgentCap", objectId: "0xcab" },
        ],
      } as any;
    };
    const cfg: SuiPolicyConfig = {
      agentId: "a1", perDayCap: 1000n, perTxCap: 100n, allowedPackages: ["0x9001"],
      allowedActions: [SUI_ACTIONS.deepbookSwap], expiresAtMs: 9_999n, swapMinRate: 15_000_000n,
    };
    const out = await provisionAgentMulti(exec, { corePkg: "0xc0de", quoteType: "0x2::sui::SUI", agentAddr: "0xa9e7", ownerAddr: "0x5ec", fundAmount: 600n, agentGas: 100n, cfg });
    expect(out).toEqual({ vault: "0xfa17", ownerCap: "0x0e", policy: "0xb01c", cap: "0xcab" });
    expect(calls.length).toBe(1); // single owner signature
    expect(calls[0]).toContain("provision_open");
    expect(calls[0]).toContain("mint_policy_open");
    expect(calls[0]).toContain("add_asset_cap");
    expect(calls[0]).toContain("admin_set_action_params");
  });
});
