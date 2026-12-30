// A session that runs out while its page is open ends on the login page.
//
// The route middleware sends a signed-out visitor to the login page, but only
// when they go somewhere. A page left open while its session ran out stayed
// where it was, and the next request it made was refused with the same 403 as
// a board one may not open: so the board said "You don't have access to this
// board", the dashboard showed nothing, and only a reload found the way out.
//
// So: the API answers a caller who is not signed in with 401, as its
// documentation always said, and still 403 to somebody signed in who may not
// do what they asked. And in Chromium and WebKit, a board and the dashboard
// whose session runs out go to the login page the next time they ask the server
// for anything — when the connection comes back and they read themselves
// again, or when a card is added — carrying their address, so that signing in
// brings them back. A wrong current password, which is a 401 to somebody very
// much signed in, leaves them where they are.
//
// The connection coming back is a server restarted under the page: nothing is
// replayed after that, so the page reads itself again, as it does after an
// hour in a background tab (see tests/background-tab, which waits that out).
//
// Requires a built app (`npm run build`), Playwright's Chromium and WebKit, and
// the credentials in `.env.local`. Creates and drops a database of its own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";
import { chromium, webkit } from "playwright";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const DB = "lokalboards_sessionexpiry";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-sessionexpiry-"));
let child;
const start = async () => {
  child = spawn("node", [path.resolve(".output/server/index.mjs")], {
    cwd: folder,
    env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
           NUXT_PUBLIC_SIGNUP: "true", PORT: String(PORT), NITRO_PORT: String(PORT),
           NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: "en" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  for (let i = 0; i < 160; i++) {
    try { if ((await fetch(BASE + "/")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
};
const halt = async () => {
  if (!child) return;
  const exited = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await exited;
  child = null;
};

let failures = 0;
let browsers = [];
let c;
const stop = async () => {
  for (const browser of browsers) await browser.close().catch(() => {});
  await halt();
  await c?.end().catch(() => {});
  const cleanup = await mysql.createConnection(creds);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await cleanup.end();
  fs.rmSync(folder, { recursive: true, force: true });
};

try {
  const check = (name, ok, detail = "") => {
    console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
  };

  await start();
  c = await mysql.createConnection({ ...creds, database: DB });
  for (let i = 0; i < 200; i++) {
    const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0036%'").catch(() => [[]]);
    if (r.length) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  const PASSWORD = "correct horse battery";
  const post = (url, body, cookie) => fetch(BASE + url, { method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const signIn = async (email) => ((await post("/api/auth/sign-in", { email, password: PASSWORD })).headers.getSetCookie?.() ?? [])
    .map((x) => x.split(";")[0]).find((x) => x.startsWith("session_token="));
  const account = async (name, email) => {
    await post("/api/auth/sign-up", { name, email, password: PASSWORD });
    const [[row]] = await c.query("SELECT id FROM `user` WHERE email = ?", [email]);
    await c.query("UPDATE `user` SET onboarded = 1 WHERE id = ?", [row.id]);
    return { id: row.id, email };
  };
  const owner = await account("Florian", "owner@example.test");
  const reader = await account("Anna", "anna@example.test");

  const [board] = await c.execute("INSERT INTO boards (user, name, status) VALUES (?,?,?)", [owner.id, "Expiry", "private"]);
  await c.execute("INSERT INTO invitations (board, user, permission) VALUES (?,?,?)", [board.insertId, reader.id, "read"]);
  const [area] = await c.execute("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [board.insertId, "Todo", 0]);
  const [card] = await c.execute("INSERT INTO cards (area, name, content, sort) VALUES (?,?,?,?)", [area.insertId, "Waiting card", "", 0]);
  const boardPath = `/board/${board.insertId}`;
  const cardPath = `${boardPath}?card=${card.insertId}`;
  // The login page, on its way back to `from`. The router writes the address
  // anew once the page is up, with the slashes unencoded, so it is the value
  // that is compared, not the spelling.
  const onSignIn = (url, from) => {
    const address = new URL(url);
    return address.pathname === "/" && address.searchParams.get("redirect") === from;
  };
  // Every session the owner has, run out — the way an expired one looks.
  const expire = () => c.query("UPDATE `session` SET expiresAt = NOW() - INTERVAL 1 MINUTE WHERE userId = ?", [owner.id]);

  // --- The API -----------------------------------------------------------------
  check("the API answers nobody signed in with 401", (await fetch(`${BASE}/api/data/my-work`)).status === 401);
  check("and a key that is not valid with 401",
    (await fetch(`${BASE}/api/data/my-work`, { headers: { "x-api-key": "lb_not_a_real_key" } })).status === 401);
  const readerCookie = await signIn(reader.email);
  const readerEdit = await fetch(`${BASE}/api/data/card`, { method: "PUT",
    headers: { "content-type": "application/json", cookie: readerCookie },
    body: JSON.stringify({ cardID: card.insertId, name: "Renamed by a reader", content: "", status: false }) });
  check("somebody signed in who may only read still gets 403 for a change", readerEdit.status === 403, String(readerEdit.status));

  browsers = [await chromium.launch(), await webkit.launch()];
  for (const browser of browsers) {
    const engine = browser.browserType().name();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const useSession = async (cookie) => {
      await context.clearCookies();
      await context.addCookies([{ name: "session_token", value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }]);
    };
    const page = await context.newPage();
    // Waits for the login page, noting whether "no access" was shown meanwhile.
    const awaitSignIn = async (from, seconds = 25) => {
      let refused = false;
      for (let i = 0; i < seconds * 4; i++) {
        if (onSignIn(page.url(), from)) break;
        refused ||= await page.getByText("You don't have access to this board").count().catch(() => 0) > 0;
        await page.waitForTimeout(250);
      }
      return { arrived: onSignIn(page.url(), from), refused, url: page.url() };
    };

    // A board with a card open, when the connection comes back after the
    // session ran out.
    await useSession(await signIn(owner.email));
    await page.goto(BASE + cardPath, { waitUntil: "networkidle" });
    check(`${engine}: the board is open, and the card on it`, (await page.locator(".card-modal").count()) === 1);
    await expire();
    await halt();
    await start();
    const fromBoard = await awaitSignIn(cardPath);
    check(`${engine}: a board whose session ran out goes to the login page with its address, card and all`, fromBoard.arrived, fromBoard.url);
    check(`${engine}: and never says there is no access`, !fromBoard.refused);

    // Signing in there brings the board back, with the card.
    await page.locator('input[type="email"]').fill(owner.email);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.locator('[type="submit"]').first().click();
    await page.waitForURL(BASE + cardPath, { timeout: 15000 }).catch(() => {});
    check(`${engine}: signing in there goes back to the board and the card`, page.url() === BASE + cardPath, page.url());
    await page.waitForTimeout(800);
    check(`${engine}: which shows its cards, and the card open`,
      await page.getByText("Waiting card").first().isVisible() && (await page.locator(".card-modal").count()) === 1);
    await page.keyboard.press("Escape");
    await page.waitForURL(BASE + boardPath, { timeout: 5000 }).catch(() => {});

    // A card added after the session ran out.
    await expire();
    const name = `Added after expiry in ${engine}`;
    await page.getByRole("button", { name: "Create new card" }).first().click();
    await page.locator('[data-testid="new-card-input"]').first().fill(name);
    await page.locator('form:has([data-testid="new-card-input"])').first().evaluate((form) => form.requestSubmit());
    const fromAdding = await awaitSignIn(boardPath, 15);
    check(`${engine}: adding a card after the session ran out goes to the login page`, fromAdding.arrived, fromAdding.url);
    const [made] = await c.query("SELECT id FROM cards WHERE name = ?", [name]);
    check(`${engine}: and the card was not made`, made.length === 0);

    // The dashboard, when the connection comes back after the session ran out.
    await useSession(await signIn(owner.email));
    await page.goto(`${BASE}/dashboard/`, { waitUntil: "networkidle" });
    check(`${engine}: the dashboard is open`, await page.getByText("Expiry").first().isVisible());
    await expire();
    await halt();
    await start();
    const fromDashboard = await awaitSignIn("/dashboard/");
    check(`${engine}: a dashboard whose session ran out goes to the login page`, fromDashboard.arrived, fromDashboard.url);

    // A wrong current password is a 401 too, and not a session that ran out.
    await useSession(await signIn(owner.email));
    await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
    const refusal = page.waitForResponse((r) => r.url().includes("/api/auth/update-password"));
    const fields = page.locator('form:has(input[type="password"]) input[type="password"]');
    await fields.nth(0).fill("not the password");
    await fields.nth(1).fill("a brand new password");
    await page.locator('form:has(input[type="password"]) [type="submit"]').first().click();
    const answer = await refusal;
    await page.waitForTimeout(1500);
    check(`${engine}: a wrong current password is refused with 401`, answer.status() === 401, String(answer.status()));
    check(`${engine}: and leaves the settings open`, new URL(page.url()).pathname.startsWith("/settings"), page.url());

    await context.close();
  }
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n")[0]}`);
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
