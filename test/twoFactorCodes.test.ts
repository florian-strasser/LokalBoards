import { scryptSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// Read by the mail helper as soon as it is imported; nothing is sent here.
vi.stubGlobal("useRuntimeConfig", () => ({}));
const { changeRowOf, hashCode, newCode, readCode } = await import(
  "../server/utils/twoFactor"
);

// The parts of a two-factor code that need no database. Its rules — five tries,
// ten minutes, once — are in test/integration/twoFactor.integration.test.ts.
describe("two-factor codes", () => {
  it("are six digits, leading zeros kept", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it("are read the way people type and copy them", () => {
    expect(readCode("123456")).toBe("123456");
    expect(readCode("123 456")).toBe("123456");
    expect(readCode("123-456")).toBe("123456");
    expect(readCode(12345)).toBeNull();
    expect(readCode("12345a")).toBeNull();
    expect(readCode("1234567")).toBeNull();
    expect(readCode(undefined)).toBeNull();
  });

  it("are hashed with their row, so a code is good for its own row only", async () => {
    const hash = await hashCode("a", "123456");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashCode("a", "123456")).toBe(hash);
    expect(await hashCode("b", "123456")).not.toBe(hash);
  });

  // A fast hash of six digits is searched in a second by whoever has the table,
  // so the cost is part of what is promised here.
  it("are hashed with scrypt, at a cost that makes searching them slow", async () => {
    expect(await hashCode("a", "123456")).toBe(
      scryptSync("123456", "a", 32, { N: 2 ** 14, r: 8, p: 5 }).toString("hex"),
    );
  });

  it("for the settings have a row that fits its column and is no sign-in's", () => {
    const row = changeRowOf("0b1f6a52-3c1e-4f0e-9a51-7d2f4f0c9a11");
    expect(row.length).toBeLessThanOrEqual(64);
    expect(row).not.toMatch(/^[0-9a-f]{64}$/);
  });
});
