import { requiresSession, signInFor } from "@/utils/redirectTarget";

// A session can run out while its page is open. Nobody navigates, so the route
// middleware that sends a signed-out visitor to the login page never runs, and
// the next request the page makes is refused: the board said "You don't have
// access to this board" and the dashboard showed nothing, until somebody
// thought of reloading.
//
// So a 401 from LokalBoards' own API, on a page that needs a session, sends the
// page to the login page with its address, and signing in brings it back. Not
// on the 401 alone: a wrong current password when changing it is a 401 as
// well, from somebody very much signed in. The session is asked first.
//
// It listens on `window.fetch`, not on `$fetch`. Nuxt makes its `$fetch` once,
// as the app starts, and what the pages call — `$fetch` and `useFetch` alike —
// is that one, which takes no hooks afterwards: a replaced `globalThis.$fetch`
// is called by nobody. Every request it makes goes out through `window.fetch`,
// looked up each time, and so does every plain `fetch()`.
//
// The login page is loaded afresh rather than navigated to. The live
// connection remembers who it belongs to from when it was opened, and a page
// that stays loaded through signing in again would go on using it; a new page
// starts a new one, as signing in on a fresh visit does.
export default defineNuxtPlugin(() => {
  const router = useRouter();
  const send = window.fetch.bind(window);
  let asking: Promise<void> | null = null;

  const leaveIfSignedOut = () => {
    asking ??= send("/api/auth/get-session", { credentials: "same-origin" })
      .then((response) => {
        const here = router.currentRoute.value;
        if (!response.ok && requiresSession(here.path)) {
          window.location.replace(signInFor(here.fullPath));
        }
      })
      // No answer at all is the network, not the session: stay.
      .catch(() => {})
      .finally(() => {
        asking = null;
      });
  };

  window.fetch = async (input, init) => {
    const response = await send(input, init);
    if (response.status === 401) {
      const address = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        window.location.origin,
      );
      if (
        address.origin === window.location.origin &&
        address.pathname.startsWith("/api/") &&
        address.pathname !== "/api/auth/get-session" &&
        requiresSession(router.currentRoute.value.path)
      ) {
        leaveIfSignedOut();
      }
    }
    return response;
  };
});
