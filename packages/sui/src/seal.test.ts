import { describe, it, expect } from "vitest";
import { fromHex } from "@mysten/sui/utils";
import { sealId, buildSetSealCustody, buildSealApprove } from "./seal.js";
import type { SuiRefs } from "./config.js";

const POLICY = "0x00000000000000000000000000000000000000000000000000000000000901c1";
const refs: SuiRefs = {
  corePkg: "0xc0de", adapterPkg: "0xada9", dbPkg: "0xdb", registry: "0x4e6",
  vault: "0xa11", policy: POLICY, cap: "0xcab", ownerCap: "0x0e",
  pool: "0x9001", baseType: "0xb::deep::DEEP", quoteType: "0x2::sui::SUI", deepType: "0xb::deep::DEEP",
  recipient: "0x5ec",
};
const dump = (tx: any) => JSON.stringify(tx.getData());

describe("sealId", () => {
  it("is the policy object id bytes when no suffix", () => {
    expect(sealId(POLICY)).toEqual(fromHex(POLICY));
  });
  it("appends the suffix after the policy prefix", () => {
    const out = sealId(POLICY, new Uint8Array([0xab, 0xcd]));
    const prefix = fromHex(POLICY);
    expect(out.length).toBe(prefix.length + 2);
    expect(Array.from(out.slice(0, prefix.length))).toEqual(Array.from(prefix));
    expect(Array.from(out.slice(prefix.length))).toEqual([0xab, 0xcd]);
  });
});

describe("buildSetSealCustody", () => {
  it("targets vault::admin_set_seal_custody", () => {
    expect(dump(buildSetSealCustody(refs, "0xd0e"))).toContain("admin_set_seal_custody");
  });
  it("throws without ownerCap", () => {
    const { ownerCap, ...noOwner } = refs;
    expect(() => buildSetSealCustody(noOwner as SuiRefs, "0xd0e")).toThrow();
  });
});

describe("buildSealApprove", () => {
  it("targets policy::seal_approve", () => {
    const tx = buildSealApprove(refs, sealId(POLICY, new Uint8Array([0x01])));
    const s = dump(tx);
    expect(s).toContain("seal_approve");
    expect(tx.getData().commands.length).toBe(1);
  });
});
