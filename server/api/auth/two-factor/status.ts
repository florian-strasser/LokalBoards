import {
  hasLocalPassword,
  twoFactorAvailable,
  twoFactorStateOf,
} from "../../../utils/twoFactor";

// What the settings show about two-factor sign-in for the account signed in:
// whether it asks for a code, who decided that, and whether it can be changed
// here at all.
export default authHandler("GET", "user", async ({ db, session }) => {
  const [users]: any = await db.execute(
    "SELECT `email`, `twoFactor`, `twoFactorRequired` FROM `user` WHERE `id` = ?",
    [session.user.id],
  );
  if (users.length === 0) fail(401, "UNAUTHORIZED");
  const state = twoFactorStateOf(users[0]);
  return {
    ...state,
    email: users[0].email,
    // Without a mail server no code can be sent, so it cannot be switched on.
    available: twoFactorAvailable(),
    // An account that signs in through single sign-on only has no password to
    // put a second step behind; its provider decides.
    hasPassword: await hasLocalPassword(db, session.user.id),
  };
});
