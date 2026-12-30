// Dates read the same on the page as the server wrote them, in every browser.
//
// A date is written twice: by the server into the page, and by the browser
// again once the app takes over. If the two disagree, the text changes as the
// page loads and Vue reports a hydration mismatch. They did disagree: Safari
// joins a date with a month name to its time with a word — "Dec 18 at 03:30
// PM", "18 déc. à 15:30" — where the server wrote "Dec 18, 03:30 PM"; and
// Chrome has no Uzbek dates at all and wrote "M12 18" for "18-dek".
//
// This starts the server in several languages and opens a board with a due
// date, a card and a comment in Chromium and WebKit, then checks that every
// date on the page is one the server wrote, and that no mismatch is reported.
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
const DB = "lokalboards_dates";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };
// The languages Safari joins with a word, one that joins with a space, the one
// Chrome has no dates for, and one that never differed.
const LANGUAGES = ["en", "fr", "pl", "cs", "uz", "de"];

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-dates-"));
let child;
const start = async (language) => {
  child = spawn("node", [path.resolve(".output/server/index.mjs")], {
    cwd: folder,
    env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
           NUXT_PUBLIC_SIGNUP: "true", PORT: String(PORT), NITRO_PORT: String(PORT),
           NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: language, TZ: "Europe/Berlin" },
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
const stop = async () => {
  for (const browser of browsers) await browser.close().catch(() => {});
  await halt();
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

  await start("en");
  const c = await mysql.createConnection({ ...creds, database: DB });
  for (let i = 0; i < 200; i++) {
    const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0036%'").catch(() => [[]]);
    if (r.length) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const account = { email: "owner@example.test", password: "correct horse battery" };
  const post = (url, body) => fetch(BASE + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await post("/api/auth/sign-up", { name: "Owner", ...account });
  const cookie = ((await post("/api/auth/sign-in", account)).headers.getSetCookie?.() ?? [])
    .map((x) => x.split(";")[0]).find((x) => x.startsWith("session_token="));
  const [[me]] = await c.query("SELECT id FROM `user` LIMIT 1");
  await c.query("UPDATE `user` SET onboarded = 1 WHERE id = ?", [me.id]);
  const [board] = await c.execute("INSERT INTO boards (user, name, status) VALUES (?,?,?)", [me.id, "Dates", "private"]);
  const [area] = await c.execute("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [board.insertId, "Todo", 0]);
  // An afternoon, so a 12-hour clock has a PM to write.
  const [card] = await c.execute("INSERT INTO cards (area, name, content, sort, dueDate) VALUES (?,?,?,?,?)",
    [area.insertId, "Due on the eighteenth", "", 0, new Date("2026-12-18T14:30:00Z")]);
  await c.execute("INSERT INTO comments (card, user, content, date) VALUES (?,?,?,?)",
    [card.insertId, me.id, "Said on the third", new Date("2026-05-03T07:05:09Z")]);
  await c.end();
  const address = `${BASE}/board/${board.insertId}?card=${card.insertId}`;

  // The board, signed in, with or without the app running in it.
  const open = async (browser, javaScriptEnabled) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled });
    await context.addCookies([{ name: "session_token", value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }]);
    return { context, page: await context.newPage() };
  };
  // The text on a page, piece by piece, leaving out scripts and styles. It is
  // read from the page rather than from the HTML, so tags and entities are
  // taken the way the browser takes them. The walk has no filter function
  // because a page without JavaScript cannot call one.
  const textOf = (page) => page.evaluate(() => {
    const texts = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement.closest("script, style")) texts.push(walker.currentNode.textContent.trim());
    }
    return texts;
  });

  browsers = [await chromium.launch(), await webkit.launch()];
  for (const language of LANGUAGES) {
    await halt();
    await start(language);

    for (const browser of browsers) {
      const engine = browser.browserType().name();
      // What the server wrote: the page with JavaScript off, so nothing has
      // written a date again yet.
      const served = await open(browser, false);
      await served.page.goto(address, { waitUntil: "load" });
      const written = (await textOf(served.page)).join("\n");
      await served.context.close();

      const { context, page } = await open(browser, true);
      const mismatches = [];
      page.on("console", (message) => { if (/hydrat|mismatch/i.test(message.text())) mismatches.push(message.text().slice(0, 120)); });
      await page.goto(address, { waitUntil: "networkidle" });
      await page.waitForFunction(() => !!document.querySelector("#__nuxt")?.__vue_app__);
      await page.waitForTimeout(800);

      // Every piece of text with a time in it: the tile, the card, the comment.
      const dates = [...new Set((await textOf(page)).filter((text) => /\d{1,2}:\d{2}/.test(text) && text.length < 60))];
      const unknown = dates.filter((text) => !written.includes(text));
      check(`${language} in ${engine}: the dates on the page are the server's`,
        dates.length >= 2 && unknown.length === 0, unknown.length ? JSON.stringify(unknown) : dates.join(" · "));
      check(`${language} in ${engine}: and nothing changed as it loaded`, mismatches.length === 0, mismatches.join(" "));
      await context.close();
    }
  }
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n")[0]}`);
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
