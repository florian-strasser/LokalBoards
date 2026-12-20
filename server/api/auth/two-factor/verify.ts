import { createSession } from "../../../utils/auth";
import {
  blockIfRateLimited,
  recordFailure,
  signInLimiter,
} from "../../../utils/rateLimit";
import {
  checkCode,
  endSignIn,
  readCode,
  signInRowOf,
} from "../../../utils/twoFactor";

// The second step of signing in: the code from the e-mail, good only in the
// browser the password was typed in (see twoFactor.ts). Right, and the session
// starts as sign-in.ts would have started it.
export default authHandler("POST", "anyone", async ({ event, db }) => {
  // A wrong code counts against the same limit as a wrong password.
  if (blockIfRateLimited(event, signInLimiter)) fail(429, "too_many_requests");

  const { code, callbackURL } = await readBody(event);
  const row = signInRowOf(event);
  if (!row) fail(400, "two_factor_expired");
  const digits = readCode(code);
  if (!digits) fail(400, "two_factor_wrong_code");

  const checked = await checkCode(db, row, ["sign-in"], digits);
  if (checked.result === "expired") {
    endSignIn(event);
    fail(400, "two_factor_expired");
  }
  if (checked.result === "wrong") {
    recordFailure(event, signInLimiter);
    fail(400, "two_factor_wrong_code", { attemptsLeft: checked.attemptsLeft });
  }
  endSignIn(event);

  // The account may have gone in the minutes the code was on its way.
  const [users]: any = await db.execute(
    "SELECT `id`, `name`, `email`, `role` FROM `user` WHERE `id` = ?",
    [checked.userId],
  );
  if (users.length === 0) fail(400, "two_factor_expired");
  const user = users[0];

  const sessionResult = await createSession(event, user.id);
  if (sessionResult.error) {
    logger.error("Session creation failed:", sessionResult.error);
    fail(500, "authentication_failed");
  }

  return {
    data: {
      success: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      callbackURL,
    },
  };
});
