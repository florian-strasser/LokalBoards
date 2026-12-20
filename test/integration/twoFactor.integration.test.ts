import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

// The code rules against a real database: a code works once, five tries and
// no more (also when they arrive together), a new code every thirty seconds,
// ten minutes and gone. The mails are caught here instead of sent.
const sent: { to: string; html: string }[] = [];
let mailWorks = true;
vi.mock("../../app/lib/sendEmail", () => ({
  sendEmail: vi.fn(async ({ to, text }: { to: string; text: string }) => {
    if (!mailWorks) return null;
    sent.push({ to, html: text });
    return { messageId: "test" };
  }),
}));
vi.stubGlobal("useRuntimeConfig", () => ({
  appName: "LokalBoards",
  language: "en",
  emailHost: "mail.example.test",
  requireTwoFactor: "",
}));

const { db, migrate, resetData, insertUser } = await import("./db");
const {
  changeRowOf,
  checkCode,
  MAX_ATTEMPTS,
  resendCode,
  startChange,
  twoFactorStateOf,
} = await import("../../server/utils/twoFactor");

const lastCode = () => sent.at(-1)?.html.match(/letter-spacing:6px;">(\d{6})</)?.[1] ?? "";
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

beforeAll(async () => {
  await migrate();
});
beforeEach(async () => {
  await resetData();
  sent.length = 0;
  mailWorks = true;
  await insertUser("u1");
});

describe("two-factor codes (integration, real MySQL)", () => {
  it("sends a code to the account's address that works once", async () => {
    expect(await startChange(db(), "u1", "enable")).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("u1@example.com");
    const code = lastCode();
    expect(code).toMatch(/^\d{6}$/);

    const row = changeRowOf("u1");
    // A code for switching on does not switch off.
    expect((await checkCode(db(), row, ["disable"], code)).result).toBe("expired");
  });

  it("is spent by the first right answer", async () => {
    await startChange(db(), "u1", "enable");
    const code = lastCode();
    const row = changeRowOf("u1");
    expect(await checkCode(db(), row, ["enable"], code)).toMatchObject({
      result: "ok",
      userId: "u1",
      purpose: "enable",
    });
    expect((await checkCode(db(), row, ["enable"], code)).result).toBe("expired");
  });

  it("allows five tries, and after the fifth not even the right code", async () => {
    await startChange(db(), "u1", "disable");
    const code = lastCode();
    const row = changeRowOf("u1");
    for (let left = MAX_ATTEMPTS - 1; left > 0; left--) {
      expect(await checkCode(db(), row, ["disable"], wrong(code))).toEqual({
        result: "wrong",
        attemptsLeft: left,
      });
    }
    expect((await checkCode(db(), row, ["disable"], wrong(code))).result).toBe("expired");
    expect((await checkCode(db(), row, ["disable"], code)).result).toBe("expired");
  });

  it("counts tries sent together, so twenty at once are still five", async () => {
    await startChange(db(), "u1", "enable");
    const code = lastCode();
    const row = changeRowOf("u1");
    const guesses = Array.from({ length: 20 }, (_, i) =>
      String((Number(code) + i + 1) % 1_000_000).padStart(6, "0"),
    );
    const results = await Promise.all(
      guesses.map((guess) => checkCode(db(), row, ["enable"], guess)),
    );
    const compared = results.filter((r) => r.result === "wrong").length;
    expect(compared).toBeLessThanOrEqual(MAX_ATTEMPTS - 1);
    expect((await checkCode(db(), row, ["enable"], code)).result).toBe("expired");
  });

  it("sends a new code no sooner than thirty seconds after the last, replacing it", async () => {
    await startChange(db(), "u1", "enable");
    const first = lastCode();
    const row = changeRowOf("u1");
    expect(await resendCode(db(), row)).toBe("wait");
    expect(await startChange(db(), "u1", "enable")).toBe("wait");

    await db().execute(
      "UPDATE `two_factor_codes` SET `sentAt` = NOW() - INTERVAL 31 SECOND WHERE `id` = ?",
      [row],
    );
    expect(await resendCode(db(), row)).toBe("sent");
    const second = lastCode();
    expect(sent).toHaveLength(2);
    if (second !== first) {
      expect((await checkCode(db(), row, ["enable"], first)).result).toBe("wrong");
    }
    expect((await checkCode(db(), row, ["enable"], second)).result).toBe("ok");
  });

  it("stops sending after five codes", async () => {
    await startChange(db(), "u1", "enable");
    const row = changeRowOf("u1");
    for (let i = 0; i < 4; i++) {
      await db().execute(
        "UPDATE `two_factor_codes` SET `sentAt` = NOW() - INTERVAL 31 SECOND WHERE `id` = ?",
        [row],
      );
      expect(await resendCode(db(), row)).toBe("sent");
    }
    await db().execute(
      "UPDATE `two_factor_codes` SET `sentAt` = NOW() - INTERVAL 31 SECOND WHERE `id` = ?",
      [row],
    );
    expect(await resendCode(db(), row)).toBe("limit");
  });

  it("forgets a code after ten minutes", async () => {
    await startChange(db(), "u1", "enable");
    const code = lastCode();
    const row = changeRowOf("u1");
    await db().execute(
      "UPDATE `two_factor_codes` SET `expiresAt` = NOW() - INTERVAL 1 SECOND WHERE `id` = ?",
      [row],
    );
    expect((await checkCode(db(), row, ["enable"], code)).result).toBe("expired");
    expect(await resendCode(db(), row)).toBe("expired");
  });

  it("keeps nothing waiting when the mail cannot go out", async () => {
    mailWorks = false;
    expect(await startChange(db(), "u1", "enable")).toBe("failed");
    const [rows]: any = await db().execute("SELECT COUNT(*) AS c FROM `two_factor_codes`");
    expect(Number(rows[0].c)).toBe(0);
  });

  it("stores the code's hash, not the code", async () => {
    await startChange(db(), "u1", "enable");
    const code = lastCode();
    const [rows]: any = await db().execute("SELECT `codeHash` FROM `two_factor_codes`");
    expect(rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].codeHash).not.toContain(code);
  });

  it("asks for a code when the owner, an administrator or the instance says so", () => {
    const off = { requireTwoFactor: "" };
    const on = { requireTwoFactor: "true" };
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 0 }, off)).toEqual({
      own: false,
      required: null,
      enabled: false,
    });
    expect(twoFactorStateOf({ twoFactor: 1, twoFactorRequired: 0 }, off).enabled).toBe(true);
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 1 }, off).required).toBe("admin");
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 1 }, on).required).toBe("instance");
    expect(twoFactorStateOf({}, { requireTwoFactor: "no" }).enabled).toBe(false);
  });
});
