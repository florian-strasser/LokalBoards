import { requiresSession, safeRedirect, signInFor } from "@/utils/redirectTarget";

export default defineNuxtRouteMiddleware(async (to) => {
  const runtimeConfig = useRuntimeConfig();
  const allowSignup =
    runtimeConfig.public.signup === true
      ? true
      : runtimeConfig.public.signup === "true"
        ? true
        : false;
  // An invitation link carries a token, and the whole point of it is that it
  // works on an instance that takes no public signups — so `signup: false` must
  // not bounce it to the front page before the form can look the token up. Only
  // the shape is checked here; whether the token is real, unused and unexpired
  // is the server's answer, and an invalid one lands on the form with a message
  // rather than on a redirect with none.
  const invitePattern = /^[a-f0-9]{64}$/;
  const hasInvite = invitePattern.test(String(to.query.invite || ""));
  if (requiresSession(to.path)) {
    const { data: session } = await useFetch("/api/auth/get-session");

    if (!session.value) {
      // Carry the address that was asked for (see `signInFor`). A session that
      // runs out while its page stays open is caught by the `signed-out`
      // plugin instead: nobody navigates, so this never runs.
      return navigateTo(signInFor(to.fullPath));
    } else if (session.value.data.user.role !== "admin") {
      if (
        to.path.startsWith("/new-user") ||
        to.path.startsWith("/users") ||
        to.path.startsWith("/edit-user")
      ) {
        return navigateTo("/dashboard/");
      }
    }
  } else if (to.path.startsWith("/sign-up") && !allowSignup && !hasInvite) {
    return navigateTo("/");
  } else {
    // Redirect to dashboard
    const { data: session } = await useFetch("/api/auth/get-session");

    if (session.value) {
      // Already signed in and following a link that was saved while signed out:
      // honour it rather than dropping them on the dashboard.
      return navigateTo(safeRedirect(to.query.redirect));
    }
  }
});
