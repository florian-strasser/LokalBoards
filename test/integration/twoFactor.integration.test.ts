import { scryptSync } from "node:crypto";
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
  startSignIn,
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

  // Hashing a code takes a tenth of a second, and a double click falls into it.
  it("sends one code for two clicks, and the one that was sent works", async () => {
    for (const gap of [0, 20, 60]) {
      await resetData();
      await insertUser("u1");
      sent.length = 0;
      const first = startChange(db(), "u1", "enable");
      await new Promise((resolve) => setTimeout(resolve, gap));
      const second = startChange(db(), "u1", "enable");
      expect((await Promise.all([first, second])).sort()).toEqual(["sent", "wait"]);
      expect(sent).toHaveLength(1);
      const checked = await checkCode(db(), changeRowOf("u1"), ["enable"], lastCode());
      expect(checked.result).toBe("ok");
    }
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

  // A fast hash of six digits is searched in a second by whoever has the table,
  // so what is stored has to be the slow one, salted with the row's id.
  it("stores the code's scrypt hash, not the code", async () => {
    await startChange(db(), "u1", "enable");
    const code = lastCode();
    const [rows]: any = await db().execute("SELECT `id`, `codeHash` FROM `two_factor_codes`");
    expect(rows[0].id).toBe("settings:u1");
    expect(rows[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].codeHash).toBe(
      scryptSync(code, rows[0].id, 32, { N: 2 ** 14, r: 8, p: 5 }).toString("hex"),
    );
  });

  it("has room for the row of an account with the longest id there can be", async () => {
    // `user`.`id` is varchar(36), which is also how long a UUID is.
    const id = "f".repeat(36);
    await insertUser(id);
    expect(await startChange(db(), id, "enable")).toBe("sent");
    const checked = await checkCode(db(), changeRowOf(id), ["enable"], lastCode());
    expect(checked).toMatchObject({ result: "ok", userId: id });
  });

  it("keeps a sign-in's row apart from a settings change's", async () => {
    const event: any = {
      node: {
        req: { headers: {}, socket: {} },
        res: { getHeader: () => undefined, setHeader: () => {}, removeHeader: () => {} },
      },
    };
    expect(await startSignIn(event, db(), "u1")).toBe("sent");
    const code = lastCode();
    expect(await startChange(db(), "u1", "enable")).toBe("sent");
    const [rows]: any = await db().execute(
      "SELECT `id`, `codeHash` FROM `two_factor_codes` WHERE `purpose` = 'sign-in'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].codeHash).toBe(
      scryptSync(code, rows[0].id, 32, { N: 2 ** 14, r: 8, p: 5 }).toString("hex"),
    );
    expect(await checkCode(db(), rows[0].id, ["sign-in"], code)).toMatchObject({ result: "ok" });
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
