import { randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { deleteCookie, getCookie, setCookie } from "h3";
import { sendEmail } from "../../app/lib/sendEmail";
import { hashToken } from "./auth";
import { getTwoFactorEmail } from "./emails";
import { logger } from "./logger";
import { secureCookiesFor } from "./secureCookies";

// Two-factor sign-in: after the password, a six-digit code sent to the
// account's e-mail address. Somebody who has the password still needs the
// mailbox.
//
// An account asks for a code when any of three says so: its owner switched it
// on in the settings (`user.twoFactor`), an administrator requires it of that
// account (`user.twoFactorRequired`), or the instance requires it of every
// account (NUXT_REQUIRE_TWO_FACTOR). Only a sign-in with a password asks:
// single sign-on leaves the second factor to the identity provider, an API key
// is its own credential, and an administrator taking over an account has
// already signed in as themselves.
//
// A code waiting to be typed is a row of `two_factor_codes`, holding only the
// code's hash. For a sign-in the row is keyed by the hash of a token in a
// cookie of that browser, so the code is good only where the password was
// typed; for switching it on or off in the settings, by the account.
//
// Each code is good for ten minutes and five tries, counted before the code is
// compared so that requests sent together cannot try more. After the fifth the
// sign-in starts over, password and all. A new code can be had every thirty
// seconds, five in all; it replaces the one before and keeps the count of
// tries.

export const CODE_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
export const MAX_SENDS = 5;
export const RESEND_AFTER_SECONDS = 30;
// Sign-ins waiting for a code at once, per account. Each needs the password,
// so this only stops somebody who has it from filling the owner's inbox.
const MAX_PENDING_SIGN_INS = 5;

const COOKIE = "two_factor";
// Sent only to the endpoints that take the code, not with every request.
const COOKIE_PATH = "/api/auth/two-factor";

export type Purpose = "sign-in" | "enable" | "disable";

const truthy = (value: unknown) =>
  /^(1|true|yes|on)$/i.test(String(value ?? "").trim());

/** Whether the instance asks every account for a code (NUXT_REQUIRE_TWO_FACTOR). */
export function instanceRequiresTwoFactor(config: any = useRuntimeConfig()) {
  return truthy(config.requireTwoFactor);
}

/**
 * Whether a code can be sent at all. Without a mail server there is nowhere to
 * send one: switching it on is refused, and an account that asks for a code
 * cannot sign in with a password until there is one.
 */
export function twoFactorAvailable(config: any = useRuntimeConfig()) {
  return !!config.emailHost;
}

export type TwoFactorState = {
  /** Switched on by the account's owner. */
  own: boolean;
  /** Who requires it besides: the whole instance, an administrator, or nobody. */
  required: "instance" | "admin" | null;
  /** Whether signing in with a password asks for a code. */
  enabled: boolean;
};

export function twoFactorStateOf(
  user: { twoFactor?: unknown; twoFactorRequired?: unknown },
  config: any = useRuntimeConfig(),
): TwoFactorState {
  const own = !!Number(user.twoFactor);
  const required = instanceRequiresTwoFactor(config)
    ? "instance"
    : Number(user.twoFactorRequired)
      ? "admin"
      : null;
  return { own, required, enabled: own || required !== null };
}

/** Six random digits, leading zeros kept. */
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/**
 * What somebody typed, as six digits, or null. Spaces and dashes are allowed
 * in between, since a code is easier to read as "123 456" and gets copied so.
 */
export function readCode(input: unknown): string | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const digits = String(input).replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

// Not `hashToken`, which is for random tokens: there are only a million codes,
// so whoever can read the table could try them all against it in under a
// second. scrypt makes each try cost about a tenth of a second and 16 MB
// instead (OWASP's settings for it), and runs beside the event loop, not on it.
// The row's id is the salt, so a code is good for its own row only.
const SCRYPT = { N: 2 ** 14, r: 8, p: 5 };

export const hashCode = (id: string, code: string) =>
  new Promise<string>((resolve, reject) => {
    scrypt(code, id, 32, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key.toString("hex")),
    );
  });

const sameHash = (a: string, b: string) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

// The row of a settings change, one per account at a time. No secret, so no
// hash; a sign-in's row is always 64 hex digits, so the two cannot meet.
const settingsRow = (userId: string) => `settings:${userId}`;

async function mailCode(
  db: any,
  userId: string,
  purpose: Purpose,
  code: string,
): Promise<boolean> {
  const [users]: any = await db.execute(
    "SELECT `name`, `email` FROM `user` WHERE `id` = ?",
    [userId],
  );
  const user = users[0];
  if (!user) return false;
  const config = useRuntimeConfig();
  const { subject, html } = getTwoFactorEmail({
    appName: config.appName,
    name: user.name,
    code,
    purpose,
    language: config.language,
  });
  try {
    // Null when the instance has no mail server.
    return (await sendEmail({ to: user.email, subject, text: html })) !== null;
  } catch (error) {
    // sendEmail has logged the failure itself.
    return false;
  }
}

export type StartResult = "sent" | "failed" | "busy" | "wait";

/**
 * After the right password: send a code, and give this browser the cookie that
 * the code is good with. No session yet.
 */
export async function startSignIn(
  event: any,
  db: any,
  userId: string,
): Promise<StartResult> {
  const token = uuidv4();
  const id = hashToken(token);
  const code = newCode();
  // Hashed before the count, not between it and the row: that takes long enough
  // for a burst of sign-ins to be counted before any of them has its row.
  const codeHash = await hashCode(id, code);

  await db.execute("DELETE FROM `two_factor_codes` WHERE `expiresAt` <= NOW()");
  const [pending]: any = await db.execute(
    "SELECT COUNT(*) AS c FROM `two_factor_codes` WHERE `userId` = ? AND `purpose` = 'sign-in'",
    [userId],
  );
  if (Number(pending[0]?.c ?? 0) >= MAX_PENDING_SIGN_INS) return "busy";

  await db.execute(
    `INSERT INTO \`two_factor_codes\` (\`id\`, \`userId\`, \`purpose\`, \`codeHash\`, \`expiresAt\`)
     VALUES (?, ?, 'sign-in', ?, DATE_ADD(NOW(), INTERVAL ${CODE_MINUTES} MINUTE))`,
    [id, userId, codeHash],
  );
  if (!(await mailCode(db, userId, "sign-in", code))) {
    await db.execute("DELETE FROM `two_factor_codes` WHERE `id` = ?", [id]);
    return "failed";
  }
  setCookie(event, COOKIE, token, {
    httpOnly: true,
    secure: secureCookiesFor(event),
    sameSite: "lax",
    maxAge: CODE_MINUTES * 60,
    path: COOKIE_PATH,
  });
  return "sent";
}

/** The row this browser's sign-in is waiting on, from its cookie. */
export function signInRowOf(event: any): string | null {
  const token = getCookie(event, COOKIE);
  return typeof token === "string" && token.length >= 10 ? hashToken(token) : null;
}

export function endSignIn(event: any) {
  deleteCookie(event, COOKIE, { path: COOKIE_PATH });
}

/**
 * Before a change in the settings — switching it on or off — send a code to
 * the account's own address. A change asked for again within thirty seconds
 * waits, like a new code does.
 */
export async function startChange(
  db: any,
  userId: string,
  purpose: "enable" | "disable",
): Promise<StartResult> {
  const id = settingsRow(userId);
  const [rows]: any = await db.execute(
    "SELECT TIMESTAMPDIFF(SECOND, `sentAt`, NOW()) AS age FROM `two_factor_codes` WHERE `id` = ? AND `expiresAt` > NOW()",
    [id],
  );
  if (rows[0] && Number(rows[0].age) < RESEND_AFTER_SECONDS) return "wait";

  const code = newCode();
  const codeHash = await hashCode(id, code);
  // A second click while the first was being hashed finds the first one's row
  // here: it is left alone, and the second waits like any other.
  await db.execute(
    `DELETE FROM \`two_factor_codes\` WHERE \`id\` = ?
        AND (\`expiresAt\` <= NOW() OR \`sentAt\` <= NOW() - INTERVAL ${RESEND_AFTER_SECONDS} SECOND)`,
    [id],
  );
  try {
    await db.execute(
      `INSERT INTO \`two_factor_codes\` (\`id\`, \`userId\`, \`purpose\`, \`codeHash\`, \`expiresAt\`)
       VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ${CODE_MINUTES} MINUTE))`,
      [id, userId, purpose, codeHash],
    );
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") return "wait";
    throw error;
  }
  if (!(await mailCode(db, userId, purpose, code))) {
    await db.execute("DELETE FROM `two_factor_codes` WHERE `id` = ?", [id]);
    return "failed";
  }
  return "sent";
}

export const changeRowOf = settingsRow;

export type CodeCheck =
  | { result: "ok"; userId: string; purpose: Purpose }
  | { result: "wrong"; attemptsLeft: number }
  | { result: "expired" };

/**
 * Check a code against its row. Right: the row is spent and its account is
 * returned. Wrong: one try fewer, and after the last the row is gone. A row
 * that is missing, run out of time or of tries — or is for something else —
 * is "expired".
 */
export async function checkCode(
  db: any,
  id: string,
  purposes: Purpose[],
  code: string,
): Promise<CodeCheck> {
  // The try is counted first, in the same statement that checks there is one
  // left: two requests sent at once cannot both take the last.
  const [counted]: any = await db.execute(
    "UPDATE `two_factor_codes` SET `attempts` = `attempts` + 1 WHERE `id` = ? AND `attempts` < ? AND `expiresAt` > NOW()",
    [id, MAX_ATTEMPTS],
  );
  if (!counted.affectedRows) {
    await db.execute("DELETE FROM `two_factor_codes` WHERE `id` = ?", [id]);
    return { result: "expired" };
  }
  const [rows]: any = await db.execute(
    "SELECT `userId`, `purpose`, `codeHash`, `attempts` FROM `two_factor_codes` WHERE `id` = ?",
    [id],
  );
  const row = rows[0];
  if (!row || !purposes.includes(row.purpose)) return { result: "expired" };

  if (sameHash(row.codeHash, await hashCode(id, code))) {
    // Spent by the request that deletes it, so a code works once.
    const [spent]: any = await db.execute(
      "DELETE FROM `two_factor_codes` WHERE `id` = ?",
      [id],
    );
    if (!spent.affectedRows) return { result: "expired" };
    return { result: "ok", userId: String(row.userId), purpose: row.purpose };
  }

  const attemptsLeft = MAX_ATTEMPTS - Number(row.attempts);
  if (attemptsLeft <= 0) {
    await db.execute("DELETE FROM `two_factor_codes` WHERE `id` = ?", [id]);
    return { result: "expired" };
  }
  return { result: "wrong", attemptsLeft };
}

export type ResendResult = "sent" | "wait" | "limit" | "expired" | "failed";

/** A new code for a row still waiting, replacing the one before. */
export async function resendCode(db: any, id: string): Promise<ResendResult> {
  const [rows]: any = await db.execute(
    "SELECT `userId`, `purpose`, `sends`, TIMESTAMPDIFF(SECOND, `sentAt`, NOW()) AS age FROM `two_factor_codes` WHERE `id` = ? AND `expiresAt` > NOW() AND `attempts` < ?",
    [id, MAX_ATTEMPTS],
  );
  const row = rows[0];
  if (!row) return "expired";
  if (Number(row.sends) >= MAX_SENDS) return "limit";
  if (Number(row.age) < RESEND_AFTER_SECONDS) return "wait";

  const code = newCode();
  // Guarded by the count read above, so two requests at once send one code.
  const [updated]: any = await db.execute(
    `UPDATE \`two_factor_codes\`
        SET \`codeHash\` = ?, \`sends\` = \`sends\` + 1, \`sentAt\` = NOW(),
            \`expiresAt\` = DATE_ADD(NOW(), INTERVAL ${CODE_MINUTES} MINUTE)
      WHERE \`id\` = ? AND \`sends\` = ?`,
    [await hashCode(id, code), id, row.sends],
  );
  if (!updated.affectedRows) return "wait";
  if (!(await mailCode(db, String(row.userId), row.purpose, code))) {
    logger.warn("A new two-factor code could not be sent.");
    return "failed";
  }
  return "sent";
}

/** Whether the account has a password of its own to sign in with. */
export async function hasLocalPassword(db: any, userId: string) {
  const [rows]: any = await db.execute(
    "SELECT 1 FROM `account` WHERE `userId` = ? AND `providerId` = 'local' AND `password` IS NOT NULL LIMIT 1",
    [userId],
  );
  return rows.length > 0;
}
