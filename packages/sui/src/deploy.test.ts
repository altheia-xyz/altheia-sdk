import { describe, it, expect } from "vitest";
import { deployFromEnv, SUI_TESTNET } from "./deploy.js";

describe("deployFromEnv", () => {
  it("returns the base deploy unchanged when no env vars are set", () => {
    expect(deployFromEnv(SUI_TESTNET, {})).toEqual(SUI_TESTNET);
  });

  it("overrides only the ids provided via ALTHEIA_SUI_* env vars", () => {
    const out = deployFromEnv(SUI_TESTNET, {
      ALTHEIA_SUI_CORE_PKG: "0xnewcore",
      ALTHEIA_SUI_REGISTRY: "0xnewreg",
    });
    expect(out.corePkg).toBe("0xnewcore");
    expect(out.registry).toBe("0xnewreg");
    expect(out.adapterPkg).toBe(SUI_TESTNET.adapterPkg); // untouched
  });

  it("threads cetus ids from env for the new venue", () => {
    const out = deployFromEnv(SUI_TESTNET, {
      ALTHEIA_SUI_CETUS_ADAPTER_PKG: "0xce70",
      ALTHEIA_SUI_CETUS_POOL: "0xc9001",
      ALTHEIA_SUI_CETUS_GLOBAL_CONFIG: "0xcf9",
      ALTHEIA_SUI_CETUS_TYPE_A: "0x2::sui::SUI",
      ALTHEIA_SUI_CETUS_TYPE_B: "0xd::usdc::USDC",
    });
    expect(out.cetusAdapterPkg).toBe("0xce70");
    expect(out.cetusPool).toBe("0xc9001");
    expect(out.cetusTypeB).toBe("0xd::usdc::USDC");
  });
});
