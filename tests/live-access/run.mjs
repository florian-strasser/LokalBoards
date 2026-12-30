// Who goes on hearing a board's live changes once they may no longer see it.
//
// A page that is open holds a connection, and the server used to decide once,
// when the page joined the board, whether it may listen. So:
//
//   * being taken off a board, leaving it, the board being made private, the
//     account being deleted, signing out and a new password that ends the other
//     sessions all end it at once,
//   * a session that runs out, an invitation gone some other way and a card
//     moved to a board one cannot see end it within half a minute,
//   * a connection that dropped is not handed back, with what it missed, to
//     somebody who lost access in between,
//   * whoever may still look is not disturbed: same connection, nothing missed,
//     and a dropped one comes back with what it missed,
//   * in a browser the page says what loading it afresh would say, or goes to
//     the login page.
//
// The connections reconnect and ask to join again, as the app's own do.
// Requires a built app (`npm run build`) and the credentials in `.env.local`.
// Creates and drops a database of its own; it never touches an existing one.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { chromium, webkit } from "playwright";
import { io } from "socket.io-client";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const DB = "lokalboards_liveaccess";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-liveaccess-"));
const child = spawn("node", [path.resolve(".output/server/index.mjs")], {
  cwd: folder,
  env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
         PORT: String(PORT), NITRO_PORT: String(PORT), NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: "en" },
  stdio: ["ignore", "ignore", "ignore"],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 160; i++) {
  try { if ((await fetch(BASE + "/")).ok) break; } catch {}
  await sleep(250);
}
const c = await mysql.createConnection({ ...creds, database: DB });
for (let i = 0; i < 200; i++) {
  const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0037%'").catch(() => [[]]);
  if (r.length) break;
  await sleep(250);
}

let failures = 0;
const browsers = [], sockets = [];
const stop = async () => {
  for (const socket of sockets) socket.close();
  for (const browser of browsers) await browser.close().catch(() => {});
  child.kill("SIGKILL");
  await c.end().catch(() => {});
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
  const soon = async (test, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return true;
    return false;
  };
  const insert = async (sql, values) => (await c.execute(sql, values))[0].insertId;

  // --- people, boards and their connections ---
  const PASSWORD = "correct horse battery";
  const hash = await bcrypt.hash(PASSWORD, 10);
  const signIn = async (userId) => {
    const token = crypto.randomUUID();
    await c.execute("INSERT INTO `session` (id, expiresAt, token, userId) VALUES (?, NOW() + INTERVAL 1 DAY, SHA2(?, 256), ?)",
      [crypto.randomUUID(), token, userId]);
    return token;
  };
  const person = async (name, role = "user") => {
    const id = crypto.randomUUID();
    await c.execute("INSERT INTO `user` (id, name, email, emailVerified, role, onboarded) VALUES (?,?,?,1,?,1)",
      [id, name, `${name.toLowerCase()}@example.test`, role]);
    await c.execute("INSERT INTO `account` (id, accountId, providerId, userId, password) VALUES (?,?,'local',?,?)",
      [crypto.randomUUID(), id, id, hash]);
    return { id, name, token: await signIn(id) };
  };
  const api = async (who, url, method = "GET", body) => {
    const response = await fetch(BASE + url, { method, headers: { cookie: `session_token=${who.token}`, "content-type": "application/json" },
      body: body && JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${(await response.text()).slice(0, 200)}`);
    return response.json();
  };
  const owner = await person("Owner", "admin");
  const newBoard = async (name, status = "private") => {
    const id = await insert("INSERT INTO boards (user, name, status, style) VALUES (?,?,?,'kanban')", [owner.id, name, status]);
    const area = await insert("INSERT INTO areas (board, name, sort) VALUES (?,'Todo',0)", [id]);
    const card = await insert("INSERT INTO cards (area, name, content, sort) VALUES (?,'A secret card','',0)", [area]);
    return { id, area, card };
  };
  const member = async (name, board) => {
    const who = await person(name);
    await c.execute("INSERT INTO invitations (board, user, permission) VALUES (?,?,'edit')", [board.id, who.id]);
    return who;
  };

  // A tab with the board and its card open: it joins whenever it connects.
  const open = async (who, board) => {
    const socket = io(BASE, { extraHeaders: { cookie: `session_token=${who.token}` }, transports: ["websocket"],
      forceNew: true, reconnectionDelay: 50, reconnectionDelayMax: 50 });
    sockets.push(socket);
    const tab = { socket, heard: [], hangups: 0, recovered: [] };
    socket.onAny((name, payload) => tab.heard.push(JSON.stringify([name, payload])));
    socket.on("connect", () => {
      tab.recovered.push(socket.recovered);
      socket.emit("joinBoard", { boardId: board.id });
      socket.emit("joinCard", { cardID: board.card, boardID: board.id });
    });
    socket.on("disconnect", () => tab.hangups++);
    await soon(() => tab.heard.some((line) => line.includes("boardPresence")) && tab.heard.some((line) => line.startsWith('["cardPresence"')));
    return tab;
  };
  // The owner changes the card and comments on it; who heard which of the two.
  let said = 0;
  const say = async (from, board) => {
    const mark = `mark-${++said}-`;
    from.socket.emit("cardUpdated", { boardId: board.id, card: { id: board.card, name: mark + "card", area: board.area } });
    from.socket.emit("commentCreated", { cardID: board.card, comment: { id: said, content: mark + "comment" } });
    await sleep(500);
    return (tab) => ["card", "comment"].filter((what) => tab.heard.some((line) => line.includes(mark + what))).join(" and ") || "nothing";
  };
  const BOTH = "card and comment";

  const board = await newBoard("Secret");
  const shown = await newBoard("Public for now", "public");
  const elsewhere = await newBoard("Not for everybody");
  const passing = await newBoard("With a card that moves");

  const [stays, removed, leaves, deleted, signsOut, stolen, expires, uninvited, gapKept, gapLost] = await Promise.all(
    ["Stays", "Removed", "Leaves", "Deleted", "Signsout", "Stolen", "Expires", "Uninvited", "Gapkept", "Gaplost"].map((name) => member(name, board)));
  const stranger = await person("Stranger");
  const watcher = await member("Watcher", passing);
  // The same account twice: `stolen` is the session somebody else holds.
  const rightful = { ...stolen, token: await signIn(stolen.id) };

  const [asOwner, onShown, onPassing] = await Promise.all([open(owner, board), open(owner, shown), open(owner, passing)]);
  const people = { stays, removed, leaves, deleted, signsOut, stolen, rightful, expires, uninvited, gapKept, gapLost };
  const tabs = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([key, who]) => [key, await open(who, board)])));
  const strangerTab = await open(stranger, shown);
  const watcherTab = await open(watcher, passing);

  let heardBy = await say(asOwner, board);
  check("everybody on the board hears a change and a comment",
    Object.values(tabs).every((tab) => heardBy(tab) === BOTH), Object.entries(tabs).filter(([, tab]) => heardBy(tab) !== BOTH).map(([key]) => key).join(", "));
  check("a public board is heard by anybody signed in", (await say(onShown, shown))(strangerTab) === BOTH);
  check("and the card that will move by whoever has it open", (await say(onPassing, passing))(watcherTab) === BOTH);

  // --- at once ---
  console.log("\nlosing access through the app");
  await Promise.all([
    api(owner, `/api/data/invite?boardId=${board.id}&userId=${removed.id}`, "DELETE"),
    api(leaves, "/api/data/leaveBoard", "POST", { boardId: board.id }),
    api(owner, "/api/data/board", "POST", { id: shown.id, name: "Private now", style: "kanban", status: "private", userId: owner.id }),
    api(owner, "/api/auth/admin/delete", "POST", { userId: deleted.id, reason: "Left the company" }),
    api(signsOut, "/api/auth/sign-out", "POST"),
    api(rightful, "/api/auth/update-password", "POST", { oldPassword: PASSWORD, newPassword: "another horse battery" }),
  ]);
  await sleep(1500);
  heardBy = await say(asOwner, board);
  check("taken off the board: hears nothing more", heardBy(tabs.removed) === "nothing", heardBy(tabs.removed));
  check("left the board", heardBy(tabs.leaves) === "nothing", heardBy(tabs.leaves));
  check("account deleted", heardBy(tabs.deleted) === "nothing", heardBy(tabs.deleted));
  check("signed out in another tab", heardBy(tabs.signsOut) === "nothing", heardBy(tabs.signsOut));
  check("a session ended by a new password", heardBy(tabs.stolen) === "nothing", heardBy(tabs.stolen));
  check("while the one that changed it goes on", heardBy(tabs.rightful) === BOTH && tabs.rightful.hangups === 0, heardBy(tabs.rightful));
  heardBy = await say(onShown, shown);
  check("a public board made private", heardBy(strangerTab) === "nothing", heardBy(strangerTab));

  // --- a dropped connection ---
  console.log("\na connection that dropped");
  for (const key of ["gapKept", "gapLost"]) {
    tabs[key].socket.io.reconnection(false);
    tabs[key].socket.io.engine.close();
  }
  await soon(() => tabs.gapKept.hangups && tabs.gapLost.hangups);
  await sleep(200);
  await api(owner, `/api/data/invite?boardId=${board.id}&userId=${gapLost.id}`, "DELETE");
  heardBy = await say(asOwner, board);
  tabs.gapKept.socket.connect();
  tabs.gapLost.socket.connect();
  await sleep(800);
  check("comes back with what it missed", tabs.gapKept.recovered.at(-1) === true && heardBy(tabs.gapKept) === BOTH, heardBy(tabs.gapKept));
  check("but not to somebody taken off the board meanwhile", tabs.gapLost.recovered.at(-1) === false && heardBy(tabs.gapLost) === "nothing", heardBy(tabs.gapLost));

  // --- in a browser ---
  console.log("\nin a browser");
  const pages = await Promise.all([["chromium", chromium], ["webkit", webkit]].map(async ([engine, launcher]) => {
    const browser = await launcher.launch();
    browsers.push(browser);
    const show = async (who) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addCookies([{ name: "session_token", value: who.token, domain: "127.0.0.1", path: "/" }]);
      const page = await context.newPage();
      await page.goto(`${BASE}/board/${board.id}?card=${board.card}`, { waitUntil: "networkidle" });
      await page.locator(".card-modal").waitFor();
      // Joined, so that there is something to lose.
      await sleep(1000);
      return page;
    };
    const [guest, leaver, done] = await Promise.all(["Guest", "Leaver", "Done"].map((name) => member(`${name}-${engine}`, board)));
    const [guestPage, leaverPage, donePage] = await Promise.all([guest, leaver, done].map(show));
    // Somebody signing out here is not somebody whose session has run out.
    await donePage.keyboard.press("Escape");
    await donePage.locator(".card-modal").waitFor({ state: "detached" });
    await donePage.locator("header button:has(.lucide-log-out)").click();
    await api(owner, `/api/data/invite?boardId=${board.id}&userId=${guest.id}`, "DELETE");
    await api(leaver, "/api/auth/sign-out", "POST");
    return [
      [`${engine}: a page taken off the board says so by itself`, await soon(async () => (await guestPage.locator("body").innerText()).includes("This board does not exist"), 8000)],
      [`${engine}: and shows neither the card nor the board any more`, (await guestPage.locator(".card-modal, [data-card-id]").count()) === 0],
      [`${engine}: a page signed out elsewhere goes to the login page`, await soon(() => new URL(leaverPage.url()).pathname === "/", 8000), leaverPage.url().replace(BASE, "")],
      [`${engine}: signing out in the page itself just leaves`, await soon(() => donePage.url() === BASE + "/"), donePage.url().replace(BASE, "")],
    ];
  }));

  for (const [name, ok, detail] of pages.flat()) check(name, ok, detail);

  // --- within half a minute ---
  // Last, and with nothing going on beside it: any of the above has every
  // connection looked at, and this is about the server doing so by itself.
  await c.execute("UPDATE `session` SET expiresAt = NOW() - INTERVAL 1 MINUTE WHERE userId = ?", [expires.id]);
  await c.execute("DELETE FROM invitations WHERE user = ?", [uninvited.id]);
  await c.execute("UPDATE cards SET area = ? WHERE id = ?", [elsewhere.area, passing.card]);
  const waited = Date.now();
  await soon(() => tabs.expires.hangups && tabs.uninvited.hangups && watcherTab.hangups, 33_000);
  const seconds = Math.round((Date.now() - waited) / 1000);
  console.log(`\nlosing access behind the app's back (${seconds} s)`);
  await sleep(300);
  heardBy = await say(asOwner, board);
  check("a session that ran out", heardBy(tabs.expires) === "nothing", heardBy(tabs.expires));
  check("an invitation that is gone", heardBy(tabs.uninvited) === "nothing", heardBy(tabs.uninvited));
  const movedTo = { ...elsewhere, card: passing.card };
  const moved = (await say(asOwner, movedTo))(watcherTab);
  check("a card moved to a board one cannot see", moved === "nothing", moved);

  check("whoever may still look was never disturbed", heardBy(tabs.stays) === BOTH && tabs.stays.hangups === 0 && asOwner.hangups === 0,
    `${heardBy(tabs.stays)}, ${tabs.stays.hangups} hang-ups`);
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n").slice(0, 3).join(" ")}`);
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
