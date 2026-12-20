import {
  instanceRequiresTwoFactor,
  twoFactorAvailable,
} from "../utils/twoFactor";

// An instance that asks every account for a code by e-mail, with no mail server
// to send one through, lets nobody in with a password: the code cannot go out,
// and a sign-in without it is refused rather than let through. Said once at
// startup, where whoever set the variables will look, as well as to everybody
// who then tries to sign in.
export default defineNitroPlugin(() => {
  if (instanceRequiresTwoFactor() && !twoFactorAvailable()) {
    logger.error(
      "NUXT_REQUIRE_TWO_FACTOR is set but NUXT_EMAIL_HOST is not: no sign-in code can be sent, " +
        "so nobody can sign in with a password until a mail server is configured.",
    );
  }
});
