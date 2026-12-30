// Two-factor sign-in: a code by e-mail after the password.
//
// Through the API, against a small SMTP server that keeps what it is handed:
// the code comes only after the right password, and no session before it; the
// cookie it is good with is HttpOnly and sent to the code endpoints alone; a
// wrong code says how many tries are left, the fifth ends the attempt, a code
// works once, and a new one waits thirty seconds. An administrator taking
// over an account is not asked for one.
//
// In Chromium and WebKit: the login page gives way to the code, Back returns to
// the password, and the code brings the person where they were going. In
// Chromium: switching it on and off in the settings, each with a code; an
// administrator requiring it of an account, new or existing; an instance that
// requires it of everybody, signing up included and an invitation excepted;
// and an instance with no mail server, which lets nobody past the password
// and says so at startup.
//
// Requires a built app (`npm run build`), Playwright's Chromium and WebKit and
// the credentials in `.env.local`. Creates and drops a database of its own.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";
import { chromium, webkit } from "playwright";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const DB = "lokalboards_twofactor";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };
const PASSWORD = "correct horse battery";
const ADMIN = { email: "admin@example.test", password: "admin password 1234" };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

// --- A mail server ---------------------------------------------------------
// Enough SMTP for nodemailer to hand a message over (see tests/email for the
// fuller one).
const inbox = [];
const smtp = net.createServer((socket) => {
  let buffer = "", message = "", data = false, envelope = { to: [] };
  const say = (line) => socket.write(line + "\r\n");
  const line = (raw) => {
    if (data) {
      if (raw === ".") {
        inbox.push({ to: envelope.to.slice(), raw: message });
        message = ""; data = false; envelope = { to: [] };
        return say("250 Ok");
      }
      message += (raw.startsWith("..") ? raw.slice(1) : raw) + "\n";
      return;
    }
    const verb = raw.trim().split(/[ :]/)[0].toUpperCase();
    if (verb === "EHLO" || verb === "HELO") { say("250-localhost"); say("250-AUTH PLAIN LOGIN"); return say("250 8BITMIME"); }
    if (verb === "AUTH") return say("235 Accepted");
    if (verb === "RCPT") { envelope.to.push(raw.match(/<([^>]*)>/)?.[1] ?? ""); return say("250 Ok"); }
    if (verb === "DATA") { data = true; return say("354 Go ahead"); }
    if (verb === "QUIT") { say("221 Bye"); return socket.end(); }
    say("250 Ok");
  };
  say("220 localhost ESMTP test");
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let at;
    while ((at = buffer.indexOf("\r\n")) !== -1) { line(buffer.slice(0, at)); buffer = buffer.slice(at + 2); }
  });
  socket.on("error", () => {});
});
const smtpPort = await new Promise((r) => smtp.listen(0, "127.0.0.1", () => r(smtp.address().port)));

const decodeQP = (body) => Buffer.from(body.replace(/=\n/g, "")
  .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), "binary").toString("utf8");
const decodeWords = (text) => text.replace(/=\?[^?]+\?([BbQq])\?([^?]*)\?=/g, (_, kind, encoded) =>
  kind.toUpperCase() === "B" ? Buffer.from(encoded, "base64").toString("utf8") : decodeQP(encoded.replace(/_/g, " ")));
// The subject and the text of a mail, whichever way it was encoded.
function readMail(mail) {
  const unfolded = mail.raw.replace(/\n[ \t]+/g, " ");
  const subject = decodeWords(unfolded.match(/^subject:\s*(.*)$/im)?.[1] ?? "");
  const body = mail.raw.slice(mail.raw.indexOf("\n\n") + 2);
  const encoding = (unfolded.match(/^content-transfer-encoding:\s*(\S+)/im)?.[1] ?? "").toLowerCase();
  const text = encoding === "base64" ? Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8")
    : encoding === "quoted-printable" ? decodeQP(body) : body;
  return { to: mail.to, subject, text };
}
const mailCount = () => inbox.length;
// The next mail with a code to this address after `since` mails, waited for.
// Only those: signing up sends a welcome mail first.
async function mailTo(address, since) {
  for (let i = 0; i < 80; i++) {
    const found = inbox.slice(since).map(readMail).find((m) => m.to.includes(address) && codeIn(m));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 125));
  }
  return null;
}
const codeIn = (mail) => mail?.text.match(/letter-spacing:6px;">(\d{6})</)?.[1] ?? "";
const notThe = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

// --- The app ---------------------------------------------------------------
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-twofactor-"));
// What the server said since it last started, and in all.
let child = null, serverSaid = "", everSaid = "";
const mailEnv = { NUXT_EMAIL_HOST: "127.0.0.1", NUXT_EMAIL_PORT: String(smtpPort), NUXT_EMAIL_SECURE: "false",
                  NUXT_EMAIL_USER: "post@example.test", NUXT_EMAIL_PASS: "smtp-pass" };
async function start(extra = {}) {
  serverSaid = "";
  child = spawn("node", [path.resolve(".output/server/index.mjs")], {
    cwd: folder,
    env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_PUBLIC_SIGNUP: "true",
           PORT: String(PORT), NITRO_PORT: String(PORT), NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "info",
           NUXT_LANGUAGE: "en", NUXT_ADMIN_EMAIL: ADMIN.email, NUXT_ADMIN_PASSWORD: ADMIN.password,
           NUXT_REQUIRE_TWO_FACTOR: "", ...mailEnv, ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => { serverSaid += d; everSaid += d; });
  child.stderr.on("data", (d) => { serverSaid += d; everSaid += d; });
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(BASE + "/api/health")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
}
async function halt() {
  if (!child) return;
  const exited = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await exited;
  child = null;
}

// A client of the API with a cookie jar.
function client() {
  const jar = new Map();
  const call = async (method, url, body) => {
    const response = await fetch(BASE + url, {
      method,
      headers: { "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const cookies = response.headers.getSetCookie?.() ?? [];
    for (const header of cookies) {
      const [pair, ...attributes] = header.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1).trim();
      const gone = !value || attributes.some((a) => /max-age=0\b/i.test(a.trim()) ||
        (/^expires=/i.test(a.trim()) && new Date(a.trim().slice(8)) < new Date()));
      if (gone) jar.delete(name); else jar.set(name, value);
    }
    let json = null;
    try { json = await response.json(); } catch {}
    return { status: response.status, json, cookies };
  };
  return { jar, call };
}

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const c = await mysql.createConnection({ ...creds, database: DB });
let browsers = [];
const stop = async () => {
  for (const browser of browsers) await browser.close().catch(() => {});
  await halt();
  await new Promise((r) => smtp.close(r));
  await c.end().catch(() => {});
  const cleanup = await mysql.createConnection(creds);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await cleanup.end();
  fs.rmSync(folder, { recursive: true, force: true });
};

// Signed in through the API, the code included where one is asked for.
async function signedIn(email, password = PASSWORD) {
  const who = client();
  const since = mailCount();
  const first = await who.call("POST", "/api/auth/sign-in", { email, password });
  if (first.json?.data?.twoFactor) {
    const code = codeIn(await mailTo(email, since));
    await who.call("POST", "/api/auth/two-factor/verify", { code });
  }
  return who;
}
const sessionCookie = (who) => [{ name: "session_token", value: who.jar.get("session_token"), domain: "127.0.0.1", path: "/" }];

try {
  await start();
  for (let i = 0; i < 200; i++) {
    const [r] = await c.query("SELECT 1 FROM `migrations` WHERE `id` LIKE '0037%'").catch(() => [[]]);
    if (r.length) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  // ------------------------------------------------------ accounts ---------
  const boss = await signedIn(ADMIN.email, ADMIN.password);
  check("an administrator signs in with the password alone", (await boss.call("GET", "/api/auth/get-session")).status === 200);
  const make = async (name, email, twoFactorRequired = false) => {
    const made = await boss.call("POST", "/api/auth/admin/create", { name, email, password: PASSWORD, twoFactorRequired });
    await c.query("UPDATE `user` SET onboarded = 1 WHERE id = ?", [made.json?.user?.id]);
    return made.json?.user?.id;
  };
  const annId = await make("Ann", "ann@example.test");
  const bobId = await make("Bob", "bob@example.test", true);
  let listed = (await boss.call("GET", "/api/auth/admin/list")).json;
  check("an administrator can require it of a new account",
    listed.users.find((u) => u.id === bobId)?.twoFactorRequired === true &&
    listed.users.find((u) => u.id === annId)?.twoFactorRequired === false);
  check("the list says codes can be sent and the instance does not require them",
    listed.twoFactor?.available === true && listed.twoFactor?.instance === false);

  // ------------------------------------------------------- the API ---------
  const annApi = client();
  const annSignIn = await annApi.call("POST", "/api/auth/sign-in", { email: "ann@example.test", password: PASSWORD });
  check("an account that asks for nothing signs in at once",
    !annSignIn.json?.data?.twoFactor && annApi.jar.has("session_token"));

  const bob = client();
  let since = mailCount();
  const wrongPassword = await bob.call("POST", "/api/auth/sign-in", { email: "bob@example.test", password: "not the password" });
  await new Promise((r) => setTimeout(r, 500));
  check("a wrong password is refused as always, and no code goes out",
    wrongPassword.status === 401 && mailCount() === since);

  since = mailCount();
  const bobSignIn = await bob.call("POST", "/api/auth/sign-in", { email: "bob@example.test", password: PASSWORD });
  check("the right password asks for a code", bobSignIn.status === 200 && bobSignIn.json?.data?.twoFactor === true);
  check("and starts no session", !bob.jar.has("session_token") &&
    (await bob.call("GET", "/api/auth/get-session")).status === 401);
  const cookie = bobSignIn.cookies.find((h) => h.startsWith("two_factor="));
  check("the code is good with a cookie that scripts cannot read, sent to the code endpoints only",
    !!cookie && /httponly/i.test(cookie) && /path=\/api\/auth\/two-factor/i.test(cookie) && /samesite=lax/i.test(cookie), cookie);
  const bobMail = await mailTo("bob@example.test", since);
  const bobCode = codeIn(bobMail);
  check("the code arrives at the account's address", /^\d{6}$/.test(bobCode), bobMail?.subject);
  check("titled as a sign-in code, without the code", bobMail?.subject === "Your sign-in code | LokalBoards");
  check("and nothing of the password in it", !bobMail?.text.includes(PASSWORD));

  const stranger = client();
  check("the code is no good without that browser's cookie",
    (await stranger.call("POST", "/api/auth/two-factor/verify", { code: bobCode })).json?.error === "two_factor_expired");
  const wrong = await bob.call("POST", "/api/auth/two-factor/verify", { code: notThe(bobCode) });
  check("a wrong code says so, and how many tries are left",
    wrong.status === 400 && wrong.json?.error === "two_factor_wrong_code" && wrong.json?.attemptsLeft === 4, JSON.stringify(wrong.json));
  check("a new code has to wait thirty seconds",
    (await bob.call("POST", "/api/auth/two-factor/resend")).json?.error === "two_factor_wait");
  const right = await bob.call("POST", "/api/auth/two-factor/verify", { code: bobCode.slice(0, 3) + " " + bobCode.slice(3) });
  check("the right code, spaced as it reads, signs in", right.status === 200 && bob.jar.has("session_token"));
  check("as the account the code went to", (await bob.call("GET", "/api/auth/get-session")).json?.data?.user?.email === "bob@example.test");
  check("and the cookie for it is cleared", !bob.jar.has("two_factor"));

  const again = client();
  again.jar.set("two_factor", cookie.split(";")[0].split("=")[1]);
  check("a code works once", (await again.call("POST", "/api/auth/two-factor/verify", { code: bobCode })).json?.error === "two_factor_expired");

  const tries = client();
  since = mailCount();
  await tries.call("POST", "/api/auth/sign-in", { email: "bob@example.test", password: PASSWORD });
  const triesCode = codeIn(await mailTo("bob@example.test", since));
  let last;
  for (let i = 0; i < 5; i++) last = await tries.call("POST", "/api/auth/two-factor/verify", { code: notThe(triesCode) });
  check("the fifth wrong code ends the attempt", last.json?.error === "two_factor_expired");
  check("after which the right one is no good either",
    (await tries.call("POST", "/api/auth/two-factor/verify", { code: triesCode })).json?.error === "two_factor_expired");

  since = mailCount();
  const takeover = await boss.call("POST", "/api/auth/admin/impersonate", { userId: bobId });
  check("an administrator taking over the account is not asked for a code",
    takeover.status === 200 && (await boss.call("GET", "/api/auth/get-session")).json?.data?.user?.email === "bob@example.test" &&
    mailCount() === since);
  await boss.call("POST", "/api/auth/admin/stop-impersonate");

  // Wrong codes count against the sign-in limit; a fresh server starts it over.
  await halt();
  await start();

  // ------------------------------------------- signing in, in a browser ----
  browsers = [await chromium.launch(), await webkit.launch()];
  for (const [index, browser] of browsers.entries()) {
    const engine = index ? "WebKit" : "Chromium";
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${BASE}/settings/`, { waitUntil: "networkidle" });
    await page.locator("input[type=email]").fill("bob@example.test");
    await page.locator("input[type=password]").fill(PASSWORD);
    since = mailCount();
    await page.locator("input[type=submit]").click();
    const step = page.locator("[data-two-factor]");
    await step.waitFor();
    check(`${engine}: the password gives way to the code`,
      (await step.innerText()).includes("A code is on its way to bob@example.test"));
    const field = step.locator("input[autocomplete=one-time-code]");
    check(`${engine}: the field asks for digits and offers the code from the mail`,
      (await field.getAttribute("inputmode")) === "numeric" && await field.evaluate((el) => el === document.activeElement));

    if (index === 0) {
      await step.getByRole("button", { name: "Back" }).click();
      await page.locator("input[type=password]").waitFor();
      check(`${engine}: Back returns to the password, emptied`, (await page.locator("input[type=password]").inputValue()) === "");
      await page.locator("input[type=password]").fill(PASSWORD);
      since = mailCount();
      await page.locator("input[type=submit]").click();
      await step.waitFor();
      await step.getByRole("button", { name: "Send a new code" }).click();
      await page.getByText("Wait a few seconds before asking for another code.").waitFor({ timeout: 5000 })
        .then(() => check(`${engine}: a new code too soon is refused with a reason`, true))
        .catch(() => check(`${engine}: a new code too soon is refused with a reason`, false));
    }
    const code = codeIn(await mailTo("bob@example.test", since));
    await field.fill(notThe(code));
    await step.locator("input[type=submit]").click();
    await page.getByText("That code is not right.").waitFor({ timeout: 5000 })
      .then(() => check(`${engine}: a wrong code is refused`, true))
      .catch(() => check(`${engine}: a wrong code is refused`, false));
    check(`${engine}: and the field emptied for another go`, (await field.inputValue()) === "");
    await field.fill(code);
    await step.locator("input[type=submit]").click();
    // By its path: the login page's own address ends in /settings/ as well.
    await page.waitForURL((url) => url.pathname === "/settings/", { timeout: 10000 }).catch(() => {});
    check(`${engine}: the right code goes where the person was heading`, new URL(page.url()).pathname === "/settings/", page.url());
    if (index === 0) {
      const state = page.locator("[data-two-factor-state]");
      await state.waitFor();
      check("the settings say an administrator requires it",
        (await state.innerText()).includes("an administrator requires it"));
      check("and offer no way to switch it off",
        !(await page.locator("#two-factor").getByRole("button", { name: "Switch off" }).count()));
    }
    await context.close();
  }

  // --------------------------------------- switching it on and off ---------
  const [chrome] = browsers;
  {
    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await page.locator("input[type=email]").fill("ann@example.test");
    await page.locator("input[type=password]").fill(PASSWORD);
    await page.locator("input[type=submit]").click();
    await page.waitForURL((url) => url.pathname.startsWith("/dashboard"));
    await page.goto(`${BASE}/settings/#two-factor`, { waitUntil: "networkidle" });
    const box = page.locator("#two-factor");
    check("an account with it off says so", (await box.locator("[data-two-factor-state]").innerText()).startsWith("Off"));
    since = mailCount();
    await box.getByRole("button", { name: "Switch on" }).click();
    const onMail = await mailTo("ann@example.test", since);
    check("switching on sends a code first", onMail?.subject === "Your confirmation code | LokalBoards" &&
      onMail.text.includes("switches on"), onMail?.subject);
    const onField = box.locator("input[autocomplete=one-time-code]");
    await onField.waitFor();
    check("and asks for it", (await box.innerText()).includes("Enter it to switch two-factor sign-in on"));
    await onField.fill(notThe(codeIn(onMail)));
    await box.getByRole("button", { name: "Confirm" }).click();
    await page.getByText("That code is not right.").waitFor({ timeout: 5000 }).catch(() => {});
    const [[stillOff]] = await c.query("SELECT twoFactor FROM `user` WHERE id = ?", [annId]);
    check("a wrong code changes nothing", Number(stillOff.twoFactor) === 0);
    await onField.fill(codeIn(onMail));
    await box.getByRole("button", { name: "Confirm" }).click();
    await page.getByText("Two-factor sign-in is on").waitFor({ timeout: 5000 }).catch(() => {});
    check("the right one switches it on",
      (await box.locator("[data-two-factor-state]").innerText()).startsWith("On: every sign-in"));
    const [[nowOn]] = await c.query("SELECT twoFactor FROM `user` WHERE id = ?", [annId]);
    check("for good", Number(nowOn.twoFactor) === 1);

    await context.clearCookies();
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await page.locator("input[type=email]").fill("ann@example.test");
    await page.locator("input[type=password]").fill(PASSWORD);
    since = mailCount();
    await page.locator("input[type=submit]").click();
    await page.locator("[data-two-factor]").waitFor();
    await page.locator("[data-two-factor] input[autocomplete=one-time-code]").fill(codeIn(await mailTo("ann@example.test", since)));
    await page.locator("[data-two-factor] input[type=submit]").click();
    await page.waitForURL((url) => url.pathname.startsWith("/dashboard"), { timeout: 10000 }).catch(() => {});
    check("from then on, signing in asks for a code", new URL(page.url()).pathname.startsWith("/dashboard"));

    await page.goto(`${BASE}/settings/#two-factor`, { waitUntil: "networkidle" });
    since = mailCount();
    await box.getByRole("button", { name: "Switch off" }).click();
    const offMail = await mailTo("ann@example.test", since);
    check("switching off takes a code as well", !!offMail && offMail.text.includes("switches off"));
    await box.locator("input[autocomplete=one-time-code]").fill(codeIn(offMail));
    await box.getByRole("button", { name: "Confirm" }).click();
    await page.getByText("Two-factor sign-in is off").waitFor({ timeout: 5000 }).catch(() => {});
    check("and then it is off", (await box.locator("[data-two-factor-state]").innerText()).startsWith("Off"));
    const annAgain = client();
    check("and the password is enough again",
      !(await annAgain.call("POST", "/api/auth/sign-in", { email: "ann@example.test", password: PASSWORD })).json?.data?.twoFactor);
    await context.close();
  }

  // ------------------------------------------- an administrator's say ------
  {
    const boss2 = await signedIn(ADMIN.email, ADMIN.password);
    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies(sessionCookie(boss2));
    const page = await context.newPage();
    await page.goto(`${BASE}/edit-user/${annId}`, { waitUntil: "networkidle" });
    const box = page.getByLabel("Require two-factor sign-in");
    check("the edit form has the choice, unticked for an account without it", !(await box.isChecked()) && await box.isEnabled());
    await box.check();
    await page.getByRole("button", { name: "Save user information" }).or(page.locator("input[type=submit]")).first().click();
    await page.getByText("Here you can copy all data from the edited user").waitFor({ timeout: 5000 }).catch(() => {});
    listed = (await boss2.call("GET", "/api/auth/admin/list")).json;
    check("ticking it requires it of that account", listed.users.find((u) => u.id === annId)?.twoFactorRequired === true);
    since = mailCount();
    check("which asks for a code at its next sign-in",
      (await client().call("POST", "/api/auth/sign-in", { email: "ann@example.test", password: PASSWORD })).json?.data?.twoFactor === true &&
      !!(await mailTo("ann@example.test", since)));

    await c.query("UPDATE `user` SET twoFactor = 1 WHERE id = ?", [bobId]);
    await page.goto(`${BASE}/edit-user/${bobId}`, { waitUntil: "networkidle" });
    check("the form says when the owner has switched it on too", (await page.locator("form").first().innerText()).includes("Its owner has switched it on as well"));
    await c.query("UPDATE `user` SET twoFactor = 0 WHERE id = ?", [bobId]);

    await page.goto(`${BASE}/new-user/`, { waitUntil: "networkidle" });
    await page.locator("input[name=name], label:has-text('Name') input").first().fill("Cid");
    await page.locator("input[type=email]").fill("cid@example.test");
    await page.getByLabel("Require two-factor sign-in").check();
    await page.locator("input[type=submit]").click();
    await page.getByText("Account created").first().waitFor({ timeout: 5000 }).catch(() => {});
    listed = (await boss2.call("GET", "/api/auth/admin/list")).json;
    check("a new account made in the form can require it from the start",
      listed.users.find((u) => u.email === "cid@example.test")?.twoFactorRequired === true);
    await context.close();
  }

  // ----------------------------------------- the whole instance ------------
  await halt();
  await c.query("UPDATE `user` SET twoFactor = 0, twoFactorRequired = 0");
  await start({ NUXT_REQUIRE_TWO_FACTOR: "true" });
  {
    since = mailCount();
    const boss3 = client();
    const first = await boss3.call("POST", "/api/auth/sign-in", { email: ADMIN.email, password: ADMIN.password });
    check("with NUXT_REQUIRE_TWO_FACTOR every account asks for a code, administrators too", first.json?.data?.twoFactor === true);
    await boss3.call("POST", "/api/auth/two-factor/verify", { code: codeIn(await mailTo(ADMIN.email, since)) });
    listed = (await boss3.call("GET", "/api/auth/admin/list")).json;
    check("and the list says the instance requires it", listed.twoFactor?.instance === true);

    const ann3 = await signedIn("ann@example.test");
    const status = (await ann3.call("GET", "/api/auth/two-factor/status")).json;
    check("an account's own settings say who requires it", status?.required === "instance" && status?.enabled === true, JSON.stringify(status));

    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await context.addCookies(sessionCookie(boss3));
    await page.goto(`${BASE}/edit-user/${annId}`, { waitUntil: "networkidle" });
    const box = page.getByLabel("Require two-factor sign-in");
    check("the edit form shows it ticked and fixed", await box.isChecked() && await box.isDisabled());
    check("and says why", (await page.locator("form").first().innerText()).includes("This instance requires it for every account."));
    await context.clearCookies();
    await context.addCookies(sessionCookie(ann3));
    await page.goto(`${BASE}/settings/#two-factor`, { waitUntil: "networkidle" });
    check("the settings say it is on for everybody",
      (await page.locator("[data-two-factor-state]").innerText()) === "On for every account on this instance.");

    // Signing up asks for a code before the first session.
    await context.clearCookies();
    await page.goto(`${BASE}/sign-up/`, { waitUntil: "networkidle" });
    await page.locator("input[type=text]").first().fill("Dee");
    await page.locator("input[type=email]").fill("dee@example.test");
    await page.locator("input[type=password]").fill(PASSWORD);
    await page.locator("input[type=checkbox]").check();
    since = mailCount();
    await page.locator("input[type=submit]").click();
    await page.locator("[data-two-factor]").waitFor({ timeout: 10000 }).catch(() => {});
    check("signing up asks for a code before the first session", await page.locator("[data-two-factor]").isVisible());
    await page.locator("[data-two-factor] input[autocomplete=one-time-code]").fill(codeIn(await mailTo("dee@example.test", since)));
    await page.locator("[data-two-factor] input[type=submit]").click();
    await page.waitForURL((url) => url.pathname.startsWith("/dashboard"), { timeout: 10000 }).catch(() => {});
    check("and the code finishes it", new URL(page.url()).pathname.startsWith("/dashboard"), page.url());
    await context.close();

    // An invitation's link went to the address, which is proof enough.
    const [[board]] = await c.query("SELECT id FROM boards LIMIT 1").catch(() => [[null]]);
    let boardId = board?.id;
    if (!boardId) {
      const [made] = await c.query("INSERT INTO boards (user, name, status) VALUES (?, 'Invited to', 'private')", [annId]);
      boardId = made.insertId;
    }
    const token = randomBytes(32).toString("hex");
    await c.query(
      "INSERT INTO board_email_invites (board, email, permission, tokenHash, invitedBy, expiresAt) VALUES (?, ?, 'edit', ?, ?, NOW() + INTERVAL 1 DAY)",
      [boardId, "eve@example.test", createHash("sha256").update(token).digest("hex"), annId],
    );
    const eve = client();
    const invited = await eve.call("POST", "/api/auth/sign-up", { name: "Eve", password: PASSWORD, inviteToken: token });
    check("signing up through an invitation is not asked for one",
      invited.status === 200 && !invited.json?.data?.twoFactor && eve.jar.has("session_token"), JSON.stringify(invited.json));
  }

  // ------------------------------------------------- no mail server --------
  await halt();
  await start({ NUXT_REQUIRE_TWO_FACTOR: "true", NUXT_EMAIL_HOST: "" });
  {
    check("required with no mail server, the log says nobody can sign in with a password",
      serverSaid.includes("NUXT_REQUIRE_TWO_FACTOR is set but NUXT_EMAIL_HOST is not"));
    const ann4 = client();
    const refused = await ann4.call("POST", "/api/auth/sign-in", { email: "ann@example.test", password: PASSWORD });
    check("and refuses rather than letting the password through",
      refused.status === 503 && refused.json?.error === "two_factor_send_failed" && !ann4.jar.has("session_token"));
    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await page.locator("input[type=email]").fill("ann@example.test");
    await page.locator("input[type=password]").fill(PASSWORD);
    await page.locator("input[type=submit]").click();
    await page.getByText("The code could not be sent.").waitFor({ timeout: 5000 })
      .then(() => check("saying so on the login page", true))
      .catch(() => check("saying so on the login page", false));
    await context.close();
  }
  await halt();
  await c.query("UPDATE `user` SET twoFactorRequired = 1 WHERE id = ?", [bobId]);
  await start({ NUXT_EMAIL_HOST: "" });
  {
    check("an account an administrator requires it of cannot sign in without mail either",
      (await client().call("POST", "/api/auth/sign-in", { email: "bob@example.test", password: PASSWORD })).status === 503);
    const ann5 = await signedIn("ann@example.test");
    check("one that asks for nothing still can", ann5.jar.has("session_token"));
    check("but cannot switch it on",
      (await ann5.call("POST", "/api/auth/two-factor/change", { on: true })).json?.error === "two_factor_unavailable");
    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies(sessionCookie(ann5));
    const page = await context.newPage();
    await page.goto(`${BASE}/settings/#two-factor`, { waitUntil: "networkidle" });
    const box = page.locator("#two-factor");
    check("the switch is greyed out", await box.getByRole("button", { name: "Switch on" }).isDisabled());
    check("with the reason beside it", (await box.innerText()).includes("This instance sends no e-mail"));
    await context.close();
  }

  check("no code ever reached the server's log",
    !inbox.map(readMail).map(codeIn).filter(Boolean).some((code) => everSaid.includes(code)));
} catch (error) {
  console.error(error);
  failures++;
} finally {
  await stop();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll two-factor checks passed");
  process.exit(failures ? 1 : 0);
}
