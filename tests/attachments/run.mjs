// Attaching files to a card, over a connection that takes its time.
//
// Between choosing a file and finding it on the card, nothing used to say that
// anything was happening. And a file the server did not take was sent a second
// time inside the card itself, refused again, and kept to be sent along with
// every later change — each of which was then refused too, so the card could
// not be edited any more until it was closed.
//
// This puts a slow proxy between the browser and the server and checks that a
// ring shows how far the files have come, that nothing more can be added while
// they go, that the view then offers the way back to the card and the way to
// more files, that a file which cannot be attached is named and leaves the card
// as it was,
// that a card closed and edited while its file is on the way keeps both, and
// that a card changed by an agent or over the API shows the files it has:
// such a change used to empty the list of a card that was open.
//
// A failed check prints what the browser and the server said while it was
// being checked — errors in the console, requests that failed or were
// refused, and the server's own errors — so a failure that comes and goes
// explains itself the time it comes.
//
// Requires a built app (`npm run build`), Playwright's Chromium and WebKit, and
// the credentials in `.env.local`. Creates and drops a database of its own,
// and keeps the uploaded files in a temporary folder.
import fs from "node:fs";
import net from "node:net";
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
const DB = "lokalboards_attachments";
const PORT = 3100, SLOW = 3101;
const SERVER = `http://127.0.0.1:${PORT}`, BASE = `http://127.0.0.1:${SLOW}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

// The server keeps uploads under the folder it is started in.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-attachments-"));
const child = spawn("node", [path.resolve(".output/server/index.mjs")], {
  cwd: folder,
  env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false",
         NUXT_PUBLIC_SIGNUP: "true", PORT: String(PORT), NITRO_PORT: String(PORT),
         NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: "en",
         // No mail server: signing up would otherwise wait on the one in
         // .env.local, which refuses the made-up addresses anyway.
         NUXT_EMAIL_HOST: "" },
  stdio: ["ignore", "pipe", "pipe"],
});

// What happened while a check was being made, for when it fails: the server's
// errors and, from every page (see openPage), the browser's.
const started = Date.now();
const trail = [];
const note = (line) => trail.push(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${line}`);
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (data) => {
    for (const line of String(data).split("\n")) if (line.trim()) note(`server: ${line.slice(0, 400)}`);
  });
}
for (let i = 0; i < 160; i++) {
  try { if ((await fetch(SERVER + "/")).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}
const c = await mysql.createConnection({ ...creds, database: DB });
for (let i = 0; i < 200; i++) {
  const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0036%'").catch(() => [[]]);
  if (r.length) break;
  await new Promise((r) => setTimeout(r, 250));
}

// ------------------------------------------------------------ the proxy ----
// What the browser sends goes on at `speed` bytes a second. Small requests are
// through at once; a file takes as long as it would on a real connection.
const proxy = { speed: Infinity, down: false, sent: 0 };
const pipes = new Set();
const slow = net.createServer((browserSide) => {
  if (proxy.down) return browserSide.destroy();
  const serverSide = net.connect(PORT, "127.0.0.1");
  pipes.add(browserSide);
  const end = () => { browserSide.destroy(); serverSide.destroy(); pipes.delete(browserSide); };
  for (const side of [browserSide, serverSide]) { side.on("error", end); side.on("close", end); }
  serverSide.pipe(browserSide);
  browserSide.on("data", (chunk) => {
    proxy.sent += chunk.length;
    serverSide.write(chunk);
    if (proxy.speed === Infinity) return;
    browserSide.pause();
    setTimeout(() => browserSide.resume(), (chunk.length / proxy.speed) * 1000);
  });
});
await new Promise((r) => slow.listen(SLOW, "127.0.0.1", r));
const cutConnections = () => { for (const pipe of pipes) pipe.destroy(); };

let failures = 0;
let browser;
// How much of the trail has been seen: a failed check prints what came since.
let seen = 0;
const tellTrail = () => {
  const lines = trail.slice(seen);
  console.log(lines.length ? lines.map((line) => `        ${line}`).join("\n") : "        (nothing said meanwhile)");
};
const stop = async () => {
  await browser?.close().catch(() => {});
  cutConnections();
  slow.close();
  child.kill("SIGKILL");
  await c.end().catch(() => {});
  const cleanup = await mysql.createConnection(creds);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await cleanup.end();
  fs.rmSync(folder, { recursive: true, force: true });
};

const MB = 1024 * 1024;
const pdf = (name, size) => {
  const buffer = Buffer.alloc(size, "x");
  buffer.write("%PDF-1.4\n");
  return { name, mimeType: "application/pdf", buffer };
};

try {
  const check = (name, ok, detail = "") => {
    console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? " — " + detail : ""}`);
    if (!ok) {
      failures++;
      tellTrail();
    }
    seen = trail.length;
  };
  const until = async (test, ms = 30000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (await test()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  const account = { email: "owner@example.test", password: "correct horse battery" };
  const post = (url, body) => fetch(SERVER + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await post("/api/auth/sign-up", { name: "Owner", ...account });
  const cookie = ((await post("/api/auth/sign-in", account)).headers.getSetCookie?.() ?? [])
    .map((x) => x.split(";")[0]).find((x) => x.startsWith("session_token="));
  const [[me]] = await c.query("SELECT id FROM `user` LIMIT 1");
  await c.query("UPDATE `user` SET onboarded = 1 WHERE id = ?", [me.id]);
  const [board] = await c.execute("INSERT INTO boards (user, name, status) VALUES (?,?,?)", [me.id, "Files", "private"]);
  const boardId = board.insertId;
  const [area] = await c.execute("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [boardId, "Todo", 0]);
  const newCard = async (name) =>
    (await c.execute("INSERT INTO cards (area, name, content, sort) VALUES (?,?,?,?)", [area.insertId, name, "As it was", 0]))[0].insertId;
  const filesOf = async (id) => (await c.query("SELECT filename, filetype, filesize, filedata FROM attachments WHERE card = ? ORDER BY id", [id]))[0];
  const cardOf = async (id) => (await c.query("SELECT name, content FROM cards WHERE id = ?", [id]))[0][0];

  const openPage = async (engine) => {
    browser = await engine.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name: "session_token", value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }]);
    const page = await context.newPage();
    const where = (url) => url.replace(BASE, "");
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") note(`console.${message.type()}: ${message.text().slice(0, 400)}`);
    });
    page.on("pageerror", (error) => note(`page error: ${error.message.slice(0, 400)}`));
    page.on("requestfailed", (request) => note(`${request.method()} ${where(request.url())} failed: ${request.failure()?.errorText}`));
    page.on("response", (response) => {
      if (response.status() >= 400) note(`${response.request().method()} ${where(response.url())} answered ${response.status()}`);
    });
    return page;
  };

  const tools = (page) => {
    const t = {
      ring: page.locator('.card-modal [role="progressbar"]'),
      // How far the ring says it is, and what is written under it.
      reading: () => t.ring.evaluate((ring) => ({
        value: Number(ring.getAttribute("aria-valuenow")),
        label: ring.getAttribute("aria-label"),
      })).catch(() => null),
      open: async (id) => {
        proxy.speed = Infinity;
        await page.goto(`${BASE}/board/${boardId}?card=${id}`, { waitUntil: "load" });
        await page.waitForFunction(() => !!document.querySelector("#__nuxt")?.__vue_app__);
        await page.locator(".card-modal").waitFor();
        await page.waitForTimeout(800);
      },
      add: () => page.locator(".card-modal button", { hasText: "Add attachment(s)" }).click(),
      choose: (files) => page.locator('.card-modal input[type="file"]').setInputFiles(files),
      names: () => page.locator(".card-modal li .fade-clip").allInnerTexts(),
      toast: (text) => page.locator(".pointer-events-auto", { hasText: text }),
      dropZone: page.locator(".card-modal .border-dashed"),
      outcome: page.locator('.card-modal [role="status"]'),
      button: (text) => page.locator(".card-modal button", { hasText: text }),
      // Until the view says what came of it, after the ring has filled.
      finished: () => until(async () => (await page.locator('.card-modal [role="status"]').count()) > 0),
      // A file dropped on the view, the way a person would drop one.
      drop: (name) => page.locator(".card-modal").evaluate((modal, name) => {
        const target = modal.querySelector('[role="progressbar"]') ?? modal;
        const data = new DataTransfer();
        data.items.add(new File(["%PDF-1.4"], name, { type: "application/pdf" }));
        for (const type of ["dragenter", "dragover", "drop"]) {
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
        }
      }, name),
    };
    return t;
  };

  // ----------------------------------------------- how far they have come ----
  for (const [label, engine] of [["Chromium", chromium], ["WebKit", webkit]]) {
    const page = await openPage(engine);
    const t = tools(page);
    const id = await newCard(`Progress in ${label}`);
    await t.open(id);
    await t.add();
    proxy.speed = 4 * MB;
    const choosing = t.choose([pdf("plans.pdf", 8 * MB), pdf("minutes.pdf", 12 * MB)]);
    const seen = [];
    let droppedWhileGoing = null;
    let doneBeforeFull = false;
    await until(async () => {
      const reading = await t.reading();
      if (reading) seen.push(reading);
      if (reading && droppedWhileGoing === null && reading.value > 20) {
        droppedWhileGoing = { zone: await t.dropZone.count(), back: await t.button("Back").count() };
        await t.drop("dropped.pdf");
      }
      if ((await t.outcome.count()) && !seen.some((r) => r.value === 100)) doneBeforeFull = true;
      return (await t.outcome.count()) > 0;
    });
    await choosing;
    const values = seen.map((r) => r.value);
    const steps = [...new Set(values)];
    check(`${label}: one ring for both files, growing with them`,
      steps.filter((v) => v > 0 && v < 100).length >= 5 && values.every((v, i) => !i || v >= values[i - 1]), steps.join(" "));
    check(`${label}: it says which file is going`,
      seen.some((r) => r.label === "Uploading file 1 of 2 …") && seen.some((r) => r.label === "Uploading file 2 of 2 …"),
      [...new Set(seen.map((r) => r.label))].join(" | "));
    check(`${label}: while they go, there is nothing to drop files on and no way back`,
      droppedWhileGoing?.zone === 0 && droppedWhileGoing?.back === 0, JSON.stringify(droppedWhileGoing));
    check(`${label}: and a file dropped anyway is not taken`, !(await filesOf(id)).some((f) => f.filename === "dropped.pdf"));
    check(`${label}: once the ring is full, the view says it is done`,
      !doneBeforeFull && (await t.outcome.innerText()).trim() === "Upload complete", (await t.outcome.innerText()).trim());
    check(`${label}: and offers the card and more files`,
      (await t.button("Back to card").count()) === 1 && (await t.button("Upload more files").count()) === 1);
    const files = await filesOf(id);
    check(`${label}: both are stored whole`,
      files.length === 2 && files[0].filesize === 8 * MB && files[1].filesize === 12 * MB && files.every((f) => f.filedata.startsWith("/api/uploads/")),
      files.map((f) => `${f.filename} ${f.filesize}`).join(", "));

    // ------------------------------------------------------ more files ----
    await t.button("Upload more files").click();
    check(`${label}: more files means the drop field again`, (await t.dropZone.count()) === 1 && (await t.outcome.count()) === 0);
    proxy.speed = 4 * MB;
    const more = t.choose(pdf("budget.pdf", 4 * MB));
    check(`${label}: the ring starts over`, await until(async () => {
      const reading = await t.reading();
      return reading && reading.value < 90 && reading.label === "Uploading file 1 of 1 …";
    }, 5000));
    await more;
    await t.finished();
    await t.button("Back to card").click();
    check(`${label}: back on the card, all three files are there`,
      await until(async () => (await t.dropZone.count()) === 0 && (await t.names()).join() === "plans.pdf,minutes.pdf,budget.pdf", 5000), (await t.names()).join());
    await t.add();
    check(`${label}: and the next upload starts at the drop field`, await until(() => t.dropZone.count(), 3000));
    await browser.close();
  }

  // -------------------------------------------------- what is not taken ----
  const page = await openPage(chromium);
  const t = tools(page);
  const refused = await newCard("Refused");
  await t.open(refused);
  await t.add();
  proxy.sent = 0;
  // From the disk: Playwright hands over no more than 50 MB in memory.
  const archive = path.join(folder, "archive.pdf");
  fs.writeFileSync(archive, "%PDF-1.4\n");
  fs.truncateSync(archive, 50 * MB + 1);
  await t.choose(archive);
  check("a file over 50 MB is turned down by name", await until(() => t.toast("“archive.pdf” is too large. A file can be up to 50 MB.").count(), 3000));
  check("before any of it is sent", proxy.sent < MB, `${proxy.sent} bytes`);

  check("and the drop field stays, for another choice", (await t.dropZone.count()) === 1);

  await t.choose([{ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not a picture") }, pdf("real.pdf", 2000)]);
  check("a file the server does not take is named", await until(() => t.toast("“fake.png” could not be uploaded.").count(), 5000));
  await t.finished();
  check("the view says how many were attached", (await t.outcome.innerText()).trim() === "Attached: 1 of 2", (await t.outcome.innerText()).trim());
  await t.button("Back to card").click();
  check("and the one after it is attached all the same", await until(async () => (await t.names()).join() === "real.pdf", 5000), (await t.names()).join());
  check("with nothing else on the card", (await filesOf(refused)).map((f) => f.filename).join() === "real.pdf");

  const title = page.locator(".card-modal [contenteditable]").first();
  const rename = async (name) => {
    await title.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(name);
    await title.blur();
  };
  await rename("Renamed after a refused file");
  check("the card can still be edited afterwards", await until(async () => (await cardOf(refused)).name === "Renamed after a refused file", 5000), (await cardOf(refused)).name);

  await t.add();
  proxy.speed = 2 * MB;
  const broken = t.choose(pdf("broken.pdf", 10 * MB));
  await until(async () => (await t.reading())?.value > 5);
  // Down for a while, not only cut: a browser tries a cut request once more.
  proxy.down = true;
  cutConnections();
  await broken;
  check("a connection that breaks off is said", await until(() => t.toast("“broken.pdf” could not be uploaded.").count(), 5000));
  await t.finished();
  check("and the view says nothing was attached", (await t.outcome.innerText()).trim() === "Attached: 0 of 1", (await t.outcome.innerText()).trim());
  proxy.down = false;
  await t.button("Back to card").click();

  // ------------------------------------------- closed while it is going ----
  const left = await newCard("Left alone");
  await t.open(left);
  await t.add();
  proxy.speed = 2 * MB;
  const late = t.choose(pdf("late.pdf", 12 * MB));
  await until(async () => (await t.reading())?.value > 5);
  await page.keyboard.press("Escape");
  await page.locator(".card-modal").waitFor({ state: "detached" });
  await page.getByText("Left alone").first().click();
  await page.locator(".card-modal").waitFor();
  await page.waitForTimeout(600);
  await rename("Edited meanwhile");
  check("the card is edited while its file is still going",
    (await until(async () => (await cardOf(left)).name === "Edited meanwhile", 5000)) && !(await filesOf(left)).length);
  await late;
  check("the file arrives on the card that was closed", await until(async () => (await filesOf(left)).length === 1));
  await page.waitForTimeout(500);
  check("without undoing the edit", (await cardOf(left)).name === "Edited meanwhile", (await cardOf(left)).name);
  check("and shows on the card opened again", await until(async () => (await t.names()).join() === "late.pdf", 3000), (await t.names()).join());
  await page.keyboard.press("Escape");
  await page.locator(".card-modal").waitFor({ state: "detached" });
  check("and is counted on the board", await page.evaluate(() =>
    [...document.querySelectorAll("*")].some((n) => n.children.length < 12 && /Edited meanwhile/.test(n.textContent) && n.querySelector("svg.lucide-paperclip")?.parentElement?.textContent.trim() === "1")));

  // Closed for good this time, and opened only once the file has arrived.
  const after = await newCard("Opened afterwards");
  await t.open(after);
  await t.add();
  proxy.speed = 4 * MB;
  const unseen = t.choose(pdf("unseen.pdf", 8 * MB));
  await until(async () => (await t.reading())?.value > 5);
  await page.keyboard.press("Escape");
  await page.locator(".card-modal").waitFor({ state: "detached" });
  await unseen;
  await until(async () => (await filesOf(after)).length === 1);
  await page.waitForTimeout(500);
  const openTile = async (name) => {
    await page.getByText(name).first().click();
    await page.locator(".card-modal").waitFor();
    await page.waitForTimeout(600);
  };
  await openTile("Opened afterwards");
  check("a card opened once its file has arrived shows it", (await t.names()).join() === "unseen.pdf", (await t.names()).join());

  // ------------------------------------------------ changed by an agent ----
  proxy.speed = Infinity;
  const { key } = await (await fetch(`${SERVER}/api/auth/api-key/create`, { method: "POST",
    headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "Agent" }) })).json();
  const put = (body) => fetch(`${SERVER}/api/data/card`, { method: "PUT",
    headers: { "content-type": "application/json", "x-api-key": key }, body: JSON.stringify(body) });
  const mcp = (name, args) => fetch(`${SERVER}/mcp`, { method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-api-key": key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const shown = async (name) => (await title.innerText()).trim() === name;
  const list = async () => (await t.names()).join();

  await put({ cardID: after, name: "Renamed over the API", content: "As it was" });
  check("a change over the API leaves an open card's files in their list",
    (await until(() => shown("Renamed over the API"), 3000)) && (await list()) === "unseen.pdf", await list());
  await mcp("updateCard", { cardId: after, name: "Renamed by an agent" });
  check("as does one by an agent", (await until(() => shown("Renamed by an agent"), 3000)) && (await list()) === "unseen.pdf", await list());
  await mcp("claimCard", { cardId: after });
  await page.waitForTimeout(700);
  const claimed = (await c.query("SELECT COUNT(*) AS n FROM card_assignees WHERE card = ?", [after]))[0][0].n;
  check("and an agent claiming it", claimed === 1 && (await list()) === "unseen.pdf", await list());
  await mcp("releaseCard", { cardId: after });
  await page.waitForTimeout(700);
  check("or giving it back", (await list()) === "unseen.pdf", await list());

  const file = { filename: "report.pdf", filetype: "application/pdf", filedata: pdf("", 2000).buffer.toString("base64") };
  const answer = await (await put({ cardID: after, name: "Renamed by an agent", content: "As it was", files: [file] })).json();
  check("a file added over the API joins the ones there",
    await until(async () => (await list()) === "unseen.pdf,report.pdf", 3000), await list());
  check("and the answer names only the new one", answer.attachments?.map((a) => a.filename).join() === "report.pdf");
  await page.keyboard.press("Escape");
  await page.locator(".card-modal").waitFor({ state: "detached" });
  await put({ cardID: after, name: "Renamed by an agent", content: "As it was", files: [{ ...file, filename: "second.pdf" }] });
  await page.waitForTimeout(700);
  await openTile("Renamed by an agent");
  check("one added while the card is closed is there when it is opened", (await list()) === "unseen.pdf,report.pdf,second.pdf", await list());
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n")[0]}`);
  tellTrail();
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
