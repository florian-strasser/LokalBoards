import {
  blockIfRateLimited,
  recordFailure,
  signInLimiter,
} from "../../../utils/rateLimit";
import {
  changeRowOf,
  checkCode,
  readCode,
  startChange,
  twoFactorAvailable,
} from "../../../utils/twoFactor";

// Switching two-factor sign-in on or off for one's own account, in two calls:
// `{ on }` sends a code to the account's address, and `{ on, code }` with that
// code makes the change. On, because a code that arrives is the proof that
// codes will arrive — nobody locks themselves out with an address that does
// not work. Off, because a session left open somewhere should not be enough to
// take the second step away.
export default authHandler("POST", "user", async ({ event, db, session }) => {
  const { on, code } = await readBody(event);
  if (typeof on !== "boolean") fail(400, "Invalid input");
  const userId = String(session.user.id);
  const purpose = on ? "enable" : "disable";

  if (code === undefined) {
    if (on && !twoFactorAvailable()) fail(503, "two_factor_unavailable");
    const [users]: any = await db.execute(
      "SELECT `twoFactor` FROM `user` WHERE `id` = ?",
      [userId],
    );
    if (!!Number(users[0]?.twoFactor) === on) return { own: on };
    const started = await startChange(db, userId, purpose);
    if (started === "wait") fail(429, "two_factor_wait");
    if (started !== "sent") fail(503, "two_factor_send_failed");
    return { sent: true };
  }

  if (blockIfRateLimited(event, signInLimiter)) fail(429, "too_many_requests");
  const digits = readCode(code);
  if (!digits) fail(400, "two_factor_wrong_code");
  const checked = await checkCode(db, changeRowOf(userId), [purpose], digits);
  if (checked.result === "expired") fail(400, "two_factor_expired");
  if (checked.result === "wrong") {
    recordFailure(event, signInLimiter);
    fail(400, "two_factor_wrong_code", { attemptsLeft: checked.attemptsLeft });
  }

  await db.execute(
    "UPDATE `user` SET `twoFactor` = ?, `updatedAt` = CURRENT_TIMESTAMP(3) WHERE `id` = ?",
    [on ? 1 : 0, userId],
  );
  return { own: on };
});
