// A description being written stays with its writer until it is saved.
//
// The editor hands its text to the card when it loses focus, and the card saved
// every change of the description it was handed. So a click beside the editor —
// on the card's own background, say — saved the half-written description and
// sent it to everybody else with the card open, while the writer was still at
// it and the Save button had not been touched. Any other change to the card
// while the editor was open (a new title, a due date) sent the draft along too.
//
// So: one person writes, another has the card open. The draft must not reach
// the server or the other person until Save, or until the card is closed, which
// ends the writing as well. A change from elsewhere must not replace the draft,
// Save with nothing written must not send anything, and a box ticked in the
// description as it is shown is still saved at once.
//
// Requires a built app (`npm run build`) and the credentials in `.env.local`.
// Creates and drops a database of its own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";
import { chromium } from "playwright";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const DB = "lokalboards_descdraft";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-descdraft-"));
const child = spawn("node", [path.resolve(".output/server/index.mjs")], {
  cwd: folder,
  env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
         NUXT_PUBLIC_SIGNUP: "true", PORT: String(PORT), NITRO_PORT: String(PORT),
         NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: "en" },
  stdio: ["ignore", "ignore", "ignore"],
});
for (let i = 0; i < 160; i++) {
  try { if ((await fetch(BASE + "/")).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
const c = await mysql.createConnection({ ...creds, database: DB });
for (let i = 0; i < 200; i++) {
  const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0036%'").catch(() => [[]]);
  if (r.length) break;
  await new Promise((r) => setTimeout(r, 250));
}

let failures = 0;
let browser;
const stop = async () => {
  await browser?.close().catch(() => {});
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

  const account = async (name, email) => {
    await fetch(`${BASE}/api/auth/sign-up`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, password: "correct horse battery" }) });
    const signIn = await fetch(`${BASE}/api/auth/sign-in`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "correct horse battery" }) });
    const cookie = (signIn.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0])
      .find((x) => x.startsWith("session_token="));
    const [[row]] = await c.query("SELECT id FROM `user` WHERE email = ?", [email]);
    await c.query("UPDATE `user` SET onboarded = 1 WHERE id = ?", [row.id]);
    return { id: row.id, token: cookie.split("=").slice(1).join("=") };
  };
  const owner = await account("Florian", "owner@example.test");
  const colleague = await account("Anna", "anna@example.test");

  const [board] = await c.execute("INSERT INTO boards (user, name, status) VALUES (?,?,?)", [owner.id, "Drafts", "private"]);
  await c.execute("INSERT INTO invitations (board, user, permission) VALUES (?,?,?)", [board.insertId, colleague.id, "edit"]);
  const [area] = await c.execute("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [board.insertId, "Todo", 0]);
  const [card] = await c.execute("INSERT INTO cards (area, name, content, sort) VALUES (?,?,?,?)",
    [area.insertId, "A card", "Original text\n\n- [ ] Step one", 0]);
  const cardUrl = `${BASE}/board/${board.insertId}?card=${card.insertId}`;
  const stored = async () => (await c.query("SELECT name, content FROM cards WHERE id = ?", [card.insertId]))[0][0];

  browser = await chromium.launch();
  // Every save of the card a page sends, with what it sent.
  const open = async (who) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1200 } });
    await context.addCookies([{ name: "session_token", value: who.token, domain: "127.0.0.1", path: "/" }]);
    const page = await context.newPage();
    page.saves = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/api/data/card")) page.saves.push(request.postDataJSON());
    });
    await page.goto(cardUrl, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    return page;
  };
  const writer = await open(owner);
  const reader = await open(colleague);

  const description = (page) => page.locator(".card-modal .wysiwyg-wrapper").first().innerText().catch(() => "");
  const draft = (page) => page.locator(".card-modal .ProseMirror").first().innerText().catch(() => "");
  const editing = (page) => page.locator(".card-modal .ProseMirror").count();
  const title = (page) => page.locator('.card-modal [contenteditable="plaintext-only"]').first();
  const startWriting = async (page, text) => {
    await page.locator("button", { hasText: "Edit description" }).first().click();
    await page.waitForTimeout(300);
    if (text) {
      await page.locator(".card-modal .ProseMirror p").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(text);
    }
  };
  // Somewhere in the card that is neither the editor nor a control.
  const clickBeside = (page) => page.getByText("Comments and activity").first().click();
  const save = (page) => page.locator(".card-modal button", { hasText: /^\s*Save\s*$/ }).first().click();

  // A tick in the description as it is shown is a change, saved at once.
  await writer.locator(".card-modal .wysiwyg-wrapper input[type=checkbox]").first().click();
  await writer.waitForTimeout(1200);
  check("a box ticked in the shown description is saved", /- \[x\] Step one/.test((await stored()).content),
    JSON.stringify((await stored()).content));
  check("and reaches the other person", await reader.locator(".card-modal .wysiwyg-wrapper input[type=checkbox]").first().isChecked());

  // Writing, then a click beside the editor.
  writer.saves.length = 0;
  await startWriting(writer, " Draft one");
  await clickBeside(writer);
  await writer.waitForTimeout(1500);
  check("a click beside the editor sends nothing", writer.saves.length === 0, JSON.stringify(writer.saves));
  check("the server still has the saved description", !(await stored()).content.includes("Draft one"),
    JSON.stringify((await stored()).content));
  check("the other person still sees the saved description", !(await description(reader)).includes("Draft one"),
    JSON.stringify(await description(reader)));
  check("the writer is still writing, with the draft", (await editing(writer)) === 1 && (await draft(writer)).includes("Draft one"),
    JSON.stringify(await draft(writer)));

  // Another change to the card while the draft is open.
  await title(writer).click();
  await writer.keyboard.press("End");
  await writer.keyboard.type(" renamed");
  await clickBeside(writer);
  await writer.waitForTimeout(1500);
  const renamed = await stored();
  check("a new title is saved while the description is being written", renamed.name.includes("renamed"), renamed.name);
  check("without the draft", writer.saves.length === 1 && !String(writer.saves[0]?.content).includes("Draft one")
    && !renamed.content.includes("Draft one"), JSON.stringify(writer.saves.map((s) => s.content)));
  check("the other person gets the title and not the draft",
    (await title(reader).innerText()).includes("renamed") && !(await description(reader)).includes("Draft one"));
  check("the draft is still there", (await draft(writer)).includes("Draft one"), JSON.stringify(await draft(writer)));

  // A change from elsewhere while the draft is open.
  await title(reader).click();
  await reader.keyboard.press("End");
  await reader.keyboard.type(" by Anna");
  await reader.getByText("Comments and activity").first().click();
  await writer.waitForTimeout(1500);
  check("a change from elsewhere arrives", (await title(writer).innerText()).includes("by Anna"), await title(writer).innerText());
  check("and leaves the draft as it is", (await editing(writer)) === 1 && (await draft(writer)).includes("Draft one"),
    JSON.stringify(await draft(writer)));

  // Save.
  writer.saves.length = 0;
  await save(writer);
  await writer.waitForTimeout(1500);
  check("Save sends the draft", writer.saves.length === 1 && String(writer.saves[0]?.content).includes("Draft one"),
    JSON.stringify(writer.saves.map((s) => s.content)));
  check("the server has it", (await stored()).content.includes("Draft one"), JSON.stringify((await stored()).content));
  check("the other person sees it at once", (await description(reader)).includes("Draft one"), JSON.stringify(await description(reader)));
  check("and it keeps the other person's title", (await stored()).name.includes("by Anna"), (await stored()).name);

  // Opened and saved with nothing written.
  writer.saves.length = 0;
  await startWriting(writer, "");
  await save(writer);
  await writer.waitForTimeout(1200);
  check("Save with nothing written sends nothing", writer.saves.length === 0, JSON.stringify(writer.saves.map((s) => s.content)));

  // Nothing written, while somebody else saves a description.
  await startWriting(writer, "");
  await startWriting(reader, " Anna wrote this");
  await save(reader);
  await writer.waitForTimeout(1500);
  check("the writer's unchanged text is not replaced while the editor is open",
    (await editing(writer)) === 1 && !(await draft(writer)).includes("Anna wrote this"), JSON.stringify(await draft(writer)));
  writer.saves.length = 0;
  await save(writer);
  await writer.waitForTimeout(1200);
  check("saving it unchanged sends nothing", writer.saves.length === 0, JSON.stringify(writer.saves.map((s) => s.content)));
  check("and then shows what the other person saved", (await description(writer)).includes("Anna wrote this"),
    JSON.stringify(await description(writer)));
  check("which the server still has", (await stored()).content.includes("Anna wrote this"), JSON.stringify((await stored()).content));

  // Closing the card with Escape while the caret is still in the editor.
  writer.saves.length = 0;
  await startWriting(writer, " Closed with Escape");
  await writer.keyboard.press("Escape");
  await writer.waitForTimeout(1500);
  check("the card closes", (await writer.locator(".card-modal").count()) === 0);
  check("closing it saves what was written", (await stored()).content.includes("Closed with Escape"),
    JSON.stringify((await stored()).content));
  check("and the other person sees it", (await description(reader)).includes("Closed with Escape"),
    JSON.stringify(await description(reader)));
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n")[0]}`);
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
