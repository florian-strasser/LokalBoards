import { resendCode, signInRowOf } from "../../../utils/twoFactor";

// A new code for the sign-in this browser is in the middle of, replacing the
// one before. Every thirty seconds at most, five in all (see twoFactor.ts).
export default authHandler("POST", "anyone", async ({ event, db }) => {
  const row = signInRowOf(event);
  if (!row) fail(400, "two_factor_expired");
  const sent = await resendCode(db, row);
  if (sent === "expired") fail(400, "two_factor_expired");
  if (sent === "wait") fail(429, "two_factor_wait");
  if (sent === "limit") fail(429, "two_factor_send_limit");
  if (sent === "failed") fail(503, "two_factor_send_failed");
  return { success: true };
});
