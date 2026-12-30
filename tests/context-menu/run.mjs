// A right click on a card or on a board's tile, and what its menu does.
//
//   * a card offers opening, renaming, moving, duplicating and archiving, in
//     all three layouts, and each does it for everybody on the board,
//   * somebody else looking on, at the board in any layout or at their own
//     dashboard, sees every one of those changes without reloading,
//   * the name is typed over where the card is: Enter saves, Escape gives up,
//     and selecting text in it does not drag the card,
//   * renaming changes the name and nothing else: a description somebody wrote
//     after this page was loaded, the due date and the state stay,
//   * both reach the other people on the board,
//   * a card somebody else has moved in the meantime still goes when deleted,
//   * a board's tile opens the menu behind its ⋮, for its owner and for
//     somebody it is shared with,
//   * a person who may only read gets the browser's own menu, as does anybody
//     holding Shift, and a long press on a touch screen is still a drag,
//   * the menu stays on screen, works from the keyboard, and a right click
//     beside it moves it there.
//
// In Chromium and WebKit. Requires a built app (`npm run build`) and the
// credentials in `.env.local`. Creates and drops a database of its own; it
// never touches an existing one.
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
const DB = "lokalboards_ctxmenu";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };
// A folder to leave a picture of each menu in, to look at them.
const SHOTS = process.env.SHOTS;

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lokalboards-ctxmenu-"));
const child = spawn("node", [path.resolve(".output/server/index.mjs")], {
  cwd: folder,
  env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
         NUXT_PUBLIC_SIGNUP: "true", PORT: String(PORT), NITRO_PORT: String(PORT),
         NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error", NUXT_LANGUAGE: "en" },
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
const browsers = [];
const stop = async () => {
  for (const browser of browsers) await browser.close().catch(() => {});
  child.kill("SIGKILL");
  await c.end().catch(() => {});
  const cleanup = await mysql.createConnection(creds);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await cleanup.end();
  fs.rmSync(folder, { recursive: true, force: true });
};

try {
  // True as soon as `test` is, false when it has not been for five seconds.
  const soon = async (test, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return true;
    return false;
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
  const reader = await account("Ben", "ben@example.test");

  // Both browsers at once, each on boards of its own.
  await Promise.all([["chromium", chromium], ["webkit", webkit]].map(async ([engine, launcher]) => {
    const check = (name, ok, detail = "") => {
      console.log(`${ok ? "  ok  " : " FAIL "} ${engine}: ${name}${detail ? " — " + detail : ""}`);
      if (!ok) failures++;
    };
    const insert = async (sql, values) => (await c.execute(sql, values))[0].insertId;
    const newBoard = async (name, style) => {
      const id = await insert("INSERT INTO boards (user, name, status, style, color) VALUES (?,?,?,?,?)",
        [owner.id, name, "private", style, "#0f766e"]);
      await c.execute("INSERT INTO invitations (board, user, permission) VALUES (?,?,?)", [id, colleague.id, "edit"]);
      await c.execute("INSERT INTO invitations (board, user, permission) VALUES (?,?,?)", [id, reader.id, "read"]);
      const todo = await insert("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [id, "Todo", 0]);
      const doing = await insert("INSERT INTO areas (board, name, sort) VALUES (?,?,?)", [id, "Doing", 1]);
      const card = (name, sort) => insert("INSERT INTO cards (area, name, content, sort, status, dueDate) VALUES (?,?,?,?,1,'2027-03-01 09:30:00')",
        [todo, name, "The description", sort]);
      return { id, todo, doing, first: await card("First card", 0), second: await card("Second card", 1),
        third: await insert("INSERT INTO cards (area, name, content, sort) VALUES (?,?,'',0)", [doing, "Third card"]) };
    };
    const kanban = await newBoard("Launch", "kanban");
    const card = async (id) => (await c.query("SELECT * FROM cards WHERE id = ?", [id]))[0][0];
    const board = async (id) => (await c.query("SELECT archivedAt FROM boards WHERE id = ?", [id]))[0][0];

    const browser = await launcher.launch();
    browsers.push(browser);
    const open = async (who, url) => {
      // One in the light look and one in the dark, for the pictures.
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 },
        colorScheme: engine === "webkit" ? "dark" : "light" });
      await context.addCookies([{ name: "session_token", value: who.token, domain: "127.0.0.1", path: "/" }]);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      page.on("console", (m) => m.type() === "error" && page.errors.push(m.text()));
      await page.goto(BASE + url, { waitUntil: "networkidle" });
      // The page can be quiet before the app has taken it over, and until then
      // a right click is the browser's.
      await page.waitForFunction(() => document.querySelector("#__nuxt")?.__vue_app__?.$nuxt?.isHydrating === false);
      return page;
    };
    const menu = (page) => page.locator('[role="menu"]');
    const items = async (page) => (await menu(page).locator('[role="menuitem"]').allInnerTexts()).map((t) => t.trim());
    const pick = (page, name) => menu(page).getByRole("menuitem", { name }).click();
    const tile = (page, id) => page.locator(`[data-card-id="${id}"]`);
    const boardTile = (page, id) => page.locator(`[data-board-id="${id}"]`);
    // Scrolled to first: the menu goes when the page scrolls under it.
    const onBoard = async (page, id) => {
      await boardTile(page, id).scrollIntoViewIfNeeded();
      await sleep(200);
      await boardTile(page, id).click({ button: "right" });
    };
    const shot = (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${engine}-${name}.png`) });
    const CARD_MENU = ["Open card", "Rename card", "Move card", "Duplicate card", "Archive card"];
    // The field a card's name is typed over in, in place of the card, and
    // whether typing would replace the name.
    const naming = (page) => page.getByTestId("rename-card-input");
    const ready = async (page, name) => (await naming(page).count()) === 1 && naming(page).evaluate((el, name) =>
      document.activeElement === el && (name === undefined || el.value === name)
        && el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0, name);
    // Whether the page kept the browser's own menu from opening.
    const taken = (page, selector, init = {}) => page.evaluate(([selector, init]) => {
      const el = document.querySelector(selector);
      const box = el.getBoundingClientRect();
      const event = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, pointerType: "mouse",
        clientX: box.x + 10, clientY: box.y + 10, ...init });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }, [selector, init]);

    const mine = await open(owner, `/board/${kanban.id}`);
    const theirs = await open(colleague, `/board/${kanban.id}`);

    // --- a card in a column ---
    await tile(mine, kanban.first).click({ button: "right" });
    check("a right click on a card offers what can be done with it",
      JSON.stringify(await items(mine)) === JSON.stringify(CARD_MENU), JSON.stringify(await items(mine)));
    check("and does not open the card", (await mine.locator(".card-modal").count()) === 0);
    await shot(mine, "card-menu");
    const was = await tile(mine, kanban.first).boundingBox();
    await pick(mine, "Rename card");
    check("renaming puts a field with the name in it, selected and ready to type over", await soon(() => ready(mine, "First card")));
    const now = await naming(mine).locator("..").boundingBox();
    check("where the card was, as wide as the card, and nowhere else",
      ["x", "y", "width"].every((side) => Math.abs(now[side] - was[side]) < 2) && (await tile(mine, kanban.first).count()) === 0,
      JSON.stringify([was, now]));
    await shot(mine, "card-rename");
    // Selecting with the mouse is not dragging the card.
    const text = await naming(mine).boundingBox();
    await mine.mouse.click(text.x + 14, text.y + 18);
    await sleep(600);
    await mine.mouse.down();
    await mine.mouse.move(text.x + 60, text.y + 20, { steps: 6 });
    await mine.mouse.move(text.x + 60, text.y + 200, { steps: 10 });
    await mine.mouse.up();
    const pressed = { fields: await naming(mine).count(), dragged: await mine.locator(".sortable-chosen, .sortable-ghost").count(),
      selected: await naming(mine).evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), sort: (await card(kanban.first)).sort };
    check("a press in it selects text and drags nothing", pressed.fields === 1 && pressed.dragged === 0 && pressed.selected.length > 0
      && pressed.sort === 0, JSON.stringify(pressed));
    await mine.keyboard.type("Never mind");
    await mine.keyboard.press("Escape");
    check("Escape gives it up", await soon(async () => (await naming(mine).count()) === 0)
      && (await tile(mine, kanban.first).innerText()).includes("First card") && (await card(kanban.first)).name === "First card");
    await tile(mine, kanban.first).click({ button: "right" });
    await pick(mine, "Rename card");
    await soon(() => ready(mine, "First card"));
    // Written behind the page's back, as by a change it has not heard about.
    await c.execute("UPDATE cards SET content = 'Written since' WHERE id = ?", [kanban.first]);
    await mine.keyboard.type("A better name");
    await mine.keyboard.press("Enter");
    check("Enter saves the new name", await soon(async () => (await card(kanban.first)).name === "A better name"));
    const renamed = await card(kanban.first);
    check("and only the name: description, state and due date are as they were",
      renamed.content === "Written since" && renamed.status === 1 && String(renamed.dueDate) === String((await card(kanban.second)).dueDate),
      JSON.stringify([renamed.content, renamed.status, renamed.dueDate]));
    check("the tile says so", await soon(async () => (await tile(mine, kanban.first).innerText()).includes("A better name")));
    check("and so does the other person's", await soon(async () => (await tile(theirs, kanban.first).innerText()).includes("A better name")));
    check("and the field has gone", (await naming(mine).count()) === 0);

    // --- opening, duplicating and moving ---
    await tile(mine, kanban.second).click({ button: "right" });
    await pick(mine, "Open card");
    check("Open card opens it", await soon(async () => (await mine.locator(".card-modal").count()) === 1
      && new URL(mine.url()).searchParams.get("card") === String(kanban.second)));
    await sleep(450);
    await mine.keyboard.press("Escape");
    await soon(async () => (await mine.locator(".card-modal").count()) === 0);
    await tile(mine, kanban.second).click({ button: "right" });
    await pick(mine, "Duplicate card");
    const inArea = (page, area) => page.locator(`[data-area-id="${area}"] [data-card-id]`)
      .evaluateAll((all) => all.map((el) => Number(el.dataset.cardId)));
    await soon(async () => (await inArea(mine, kanban.todo)).length === 3);
    const [[copy]] = await c.query("SELECT * FROM cards WHERE area = ? AND id NOT IN (?, ?)", [kanban.todo, kanban.first, kanban.second]);
    check("Duplicate card puts a copy under it", copy?.name === "Second card" && copy.content === "The description"
      && (await inArea(mine, kanban.todo)).join() === [kanban.first, kanban.second, copy.id].join(), (await inArea(mine, kanban.todo)).join());
    check("for the other person too", await soon(async () => (await inArea(theirs, kanban.todo)).includes(copy.id)));
    await tile(mine, copy.id).click({ button: "right" });
    await pick(mine, "Move card");
    await sleep(450);
    await shot(mine, "card-move");
    await mine.locator("select").first().selectOption({ label: "Doing" });
    await mine.getByRole("button", { name: "Top", exact: true }).click();
    await mine.getByRole("button", { name: "Move card", exact: true }).click();
    const there = [copy.id, kanban.third].join();
    check("Move card puts it where it was told", await soon(async () => (await inArea(mine, kanban.doing)).join() === there
      && (await card(copy.id)).area === kanban.doing), (await inArea(mine, kanban.doing)).join());
    check("for the other person as well", await soon(async () => (await inArea(theirs, kanban.doing)).join() === there));
    // The form starts from where the card is by now, not from where it was.
    await sleep(500);
    await tile(mine, copy.id).click({ button: "right" });
    await pick(mine, "Move card");
    check("and asked again, it starts from there", await soon(async () => (await mine.locator("select").first()
      .evaluate((el) => el.selectedOptions[0].text)) === "Doing"));
    await sleep(450);
    await mine.getByRole("button", { name: "Cancel", exact: true }).click();
    await sleep(500);

    // --- moved by somebody else, then deleted ---
    const grab = await tile(theirs, kanban.first).boundingBox();
    const onto = await tile(theirs, kanban.third).boundingBox();
    await theirs.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await theirs.mouse.down();
    await theirs.mouse.move(grab.x + grab.width / 2, grab.y + 20, { steps: 5 });
    await theirs.mouse.move(onto.x + onto.width / 2, onto.y + onto.height - 4, { steps: 20 });
    await theirs.mouse.move(onto.x + onto.width / 2, onto.y + onto.height - 3, { steps: 5 });
    await theirs.mouse.up();
    const inDoing = (page) => page.locator(`[data-area-id="${kanban.doing}"] [data-card-id="${kanban.first}"]`).count();
    check("(the other person drags the card to another area)", await soon(async () => (await inDoing(mine)) === 1));
    await tile(mine, kanban.first).click({ button: "right" });
    await pick(mine, "Archive card");
    check("deleting asks first", (await card(kanban.first)).archivedAt === null);
    await sleep(450);
    await shot(mine, "card-delete");
    await mine.locator("button.button", { hasText: "Archive card" }).last().click();
    check("a confirmed card goes to the archive", await soon(async () => (await card(kanban.first)).archivedAt !== null));
    check("and leaves the board, although it had been moved", await soon(async () => (await tile(mine, kanban.first).count()) === 0));
    check("the other person's too", await soon(async () => (await tile(theirs, kanban.first).count()) === 0));

    // --- the menu itself ---
    await sleep(500);
    const second = await tile(mine, kanban.second).boundingBox();
    await mine.mouse.click(second.x + 20, second.y + 10, { button: "right" });
    const focused = () => mine.evaluate(() => document.activeElement.textContent.trim());
    await mine.keyboard.press("ArrowDown");
    await mine.keyboard.press("ArrowDown");
    const down = await focused();
    await mine.keyboard.press("End");
    check("the arrow keys go through it", down === "Rename card" && (await focused()) === "Archive card", down);
    await mine.keyboard.press("Escape");
    check("Escape closes it", await soon(async () => (await menu(mine).count()) === 0));
    await mine.mouse.click(second.x + 20, second.y + 10, { button: "right" });
    const at = await menu(mine).boundingBox();
    await mine.mouse.click(second.x + second.width - 15, second.y + 30, { button: "right" });
    check("a right click beside it moves it there", await soon(async () => {
      const box = await menu(mine).boundingBox(); return box && box.x > at.x; }));
    await mine.mouse.click(900, 700);
    check("a click beside it closes it and opens nothing",
      (await soon(async () => (await menu(mine).count()) === 0)) && (await mine.locator(".card-modal").count()) === 0);
    // In a window this small a message in the corner lies over the card.
    await soon(async () => (await mine.locator("div.fixed.bottom-8.right-8 > div").count()) === 0, 10000);
    await mine.setViewportSize({ width: 420, height: 430 });
    await tile(mine, kanban.second).scrollIntoViewIfNeeded();
    await sleep(300);
    const narrow = await tile(mine, kanban.second).boundingBox();
    await mine.mouse.click(narrow.x + narrow.width - 5, narrow.y + narrow.height - 5, { button: "right" });
    const kept = await menu(mine).boundingBox();
    check("in a small window it stays on screen", kept.x >= 0 && kept.y >= 0 && kept.x + kept.width <= 420 && kept.y + kept.height <= 430,
      JSON.stringify(kept));
    await mine.keyboard.press("Escape");
    await mine.setViewportSize({ width: 1280, height: 800 });

    const one = `[data-card-id="${kanban.second}"]`;
    check("Shift leaves the browser's own menu", !(await taken(mine, one, { shiftKey: true })));
    check("and so does a long press, which picks a card up", !(await taken(mine, one, { pointerType: "touch" })));
    check("which a mouse does not", await taken(mine, one));
    await mine.keyboard.press("Escape");
    const looking = await open(reader, `/board/${kanban.id}`);
    check("somebody who may only read gets the browser's own", !(await taken(looking, one)) && (await menu(looking).count()) === 0);

    // --- the other two layouts ---
    for (const style of ["todo", "mindmap"]) {
      const other = await newBoard(`As ${style}`, style);
      const page = await open(owner, `/board/${other.id}`);
      // In the mind map one with no description and no date, so nothing to keep.
      const which = style === "mindmap" ? other.third : other.first;
      const where = tile(page, which);
      if (style === "mindmap") await page.locator(".mindmap-tool").last().click();
      await where.click({ button: "right" });
      check(`${style}: the same menu`, JSON.stringify(await items(page)) === JSON.stringify(CARD_MENU), JSON.stringify(await items(page)));
      await shot(page, `${style}-menu`);
      await pick(page, "Rename card");
      check(`${style}: the field is on the board`, await soon(() => ready(page)) && (await where.count()) === 0);
      await shot(page, `${style}-rename`);
      await page.keyboard.type(`Renamed in ${style}`);
      await page.keyboard.press("Enter");
      check(`${style}: renames`, await soon(async () => (await where.innerText()).includes(`Renamed in ${style}`)));
      await sleep(500);
      // Ctrl and a click is a Mac's other right click, and starts like a press.
      const box = await where.boundingBox();
      await page.keyboard.down("Control");
      await page.mouse.move(box.x + 20, box.y + 12);
      await page.mouse.down();
      if (!(await menu(page).count())) await taken(page, `[data-card-id="${which}"]`, { ctrlKey: true });
      await page.mouse.up();
      await page.keyboard.up("Control");
      await sleep(300);
      check(`${style}: Ctrl and a click opens the menu, not the card`,
        (await menu(page).count()) === 1 && (await page.locator(".card-modal").count()) === 0);
      check(`${style}: no errors in the page`, page.errors.length === 0, page.errors.join(" | "));
      await page.context().close();
    }

    // --- what somebody else looking at the same board sees, action by action ---
    await Promise.all(["kanban", "todo", "mindmap"].map(async (style) => {
      const shared = await newBoard(`Live ${style}`, style);
      const [doer, onlooker] = await Promise.all([open(owner, `/board/${shared.id}`), open(colleague, `/board/${shared.id}`)]);
      if (style === "mindmap") await doer.locator(".mindmap-tool").last().click();
      const cards = (page) => page.locator("[data-card-id]").evaluateAll((all) => all.map((el) => Number(el.dataset.cardId)).join());
      const sees = async (what, order) => {
        const both = await soon(async () => (await cards(onlooker)) === order && (await cards(doer)) === order);
        check(`${style}, live: ${what}`, both, both ? "" : JSON.stringify([order, await cards(doer), await cards(onlooker)]));
      };
      const act = async (id, entry) => {
        // A dialog on its way out still lies over the board, and so may a message.
        await sleep(500);
        await soon(async () => (await doer.locator("div.fixed.bottom-8.right-8 > div").count()) === 0, 10000);
        await tile(doer, id).click({ button: "right" });
        await pick(doer, entry);
      };
      const { first, second, third } = shared;

      await act(first, "Rename card");
      await soon(() => ready(doer));
      check(`${style}, live: nobody else is shown the field`, (await naming(onlooker).count()) === 0);
      await doer.keyboard.type("Seen by both");
      await doer.keyboard.press("Enter");
      check(`${style}, live: a new name`, await soon(async () => (await tile(onlooker, first).innerText()).includes("Seen by both")));

      await act(first, "Open card");
      await doer.locator(".card-modal").waitFor();
      // The mind map shows titles only; there the open card itself says who is in it.
      if (style !== "mindmap") check(`${style}, live: who has a card open`, await soon(async () =>
        (await tile(onlooker, first).locator('[title*="Florian"], [aria-label*="Florian"], img[alt*="Florian"]').count()) > 0
          || (await tile(onlooker, first).innerText()).split("\n").includes("F")));
      await sleep(450);
      await doer.keyboard.press("Escape");

      await act(first, "Duplicate card");
      let copy;
      await soon(async () => (copy = (await c.query("SELECT id FROM cards WHERE area = ? AND id NOT IN (?, ?)", [shared.todo, first, second]))[0][0]?.id));
      await sees("a copy, under the original", [first, copy, second, third].join());

      const move = async (id, area, place) => {
        await act(id, "Move card");
        await sleep(450);
        await doer.locator("select").first().selectOption({ label: area });
        await doer.getByRole("button", { name: place, exact: true }).click();
        await doer.getByRole("button", { name: "Move card", exact: true }).click();
      };
      await move(second, "Todo", "Top");
      await sees("a card moved within its area", [second, first, copy, third].join());
      await move(copy, "Doing", "Bottom");
      await sees("a card moved to another area", [second, first, third, copy].join());

      await act(copy, "Archive card");
      await sleep(450);
      await doer.locator("button.button", { hasText: "Archive card" }).last().click();
      await sees("an archived card, gone", [second, first, third].join());
      check(`${style}, live: no errors in either page`, !doer.errors.length && !onlooker.errors.length, [...doer.errors, ...onlooker.errors].join(" | "));
      await Promise.all([doer.context().close(), onlooker.context().close()]);
    }));

    // --- boards ---
    const home = await open(owner, "/dashboard/");
    const guest = await open(colleague, "/dashboard/");
    // The tile's ⋮ opens a menu of the same role, with plain buttons in it.
    const behindDots = async (page) => {
      await boardTile(page, kanban.id).locator('button[aria-haspopup="menu"]').click();
      const entries = (await menu(page).locator("button").allInnerTexts()).map((text) => text.trim());
      await page.keyboard.press("Escape");
      await soon(async () => (await menu(page).count()) === 0);
      return entries;
    };
    for (const [page, whose, expected] of [
      [home, "one's own board", ["Board settings", "Invite users", "Duplicate board", "Archive board"]],
      [guest, "a shared board", ["Leave board"]],
    ]) {
      const dots = await behindDots(page);
      await onBoard(page, kanban.id);
      check(`${whose}: the menu behind its ⋮`, JSON.stringify(await items(page)) === JSON.stringify(expected)
        && JSON.stringify(dots) === JSON.stringify(expected), JSON.stringify([await items(page), dots]));
      if (page === home) await shot(home, "board-menu");
      await page.keyboard.press("Escape");
    }
    check("and the page is still the dashboard", home.url().includes("/dashboard") && guest.url().includes("/dashboard"));

    // What each entry opens, for the board that was clicked.
    const opens = async (entry, seen) => {
      await onBoard(home, kanban.id);
      await pick(home, entry);
      check(`${entry} opens for that board`, await soon(seen));
      await sleep(450);
      await home.keyboard.press("Escape");
      await sleep(500);
    };
    const values = () => home.locator("input[type=text]").evaluateAll((all) => all.filter((el) => {
      const box = el.getBoundingClientRect(); return box.width && box.x >= 0 && box.x < innerWidth; }).map((el) => el.value));
    await opens("Board settings", async () => (await values()).includes("Launch"));
    await opens("Invite users", async () => (await home.locator("li", { hasText: "Anna" }).count()) > 0);
    await opens("Duplicate board", async () => (await values()).includes("Launch"));

    // The same for somebody else, on their own dashboard and with the board open.
    const watching = await open(colleague, `/board/${kanban.id}`);
    const faces = (page, id) => boardTile(page, id).locator("[title]").evaluateAll((all) => all.map((el) => el.title).filter(Boolean).join());
    await onBoard(home, kanban.id);
    await pick(home, "Board settings");
    await sleep(450);
    const nameField = home.locator("input[type=text]").and(home.locator(":visible")).first();
    await nameField.fill("Launch day");
    await nameField.press("Enter");
    check("live: a board's new settings, on another's dashboard and on the open board",
      await soon(async () => (await boardTile(guest, kanban.id).innerText()).includes("Launch day"))
        && await soon(async () => (await watching.locator("h1").first().innerText()).includes("Launch day")));
    await sleep(500);
    await onBoard(home, kanban.id);
    await pick(home, "Invite users");
    await sleep(450);
    await home.locator("li", { hasText: "Ben" }).locator("button").last().click();
    check("live: who is on it", await soon(async () => { const now = await faces(guest, kanban.id); return now.includes("Anna") && !now.includes("Ben"); }),
      await faces(guest, kanban.id));
    await home.keyboard.press("Escape");
    // Another board, which the other person leaves.
    const goodbye = await newBoard(`Left in ${engine}`, "kanban");
    await Promise.all([home.reload({ waitUntil: "networkidle" }), guest.reload({ waitUntil: "networkidle" })]);
    await Promise.all([home, guest].map((page) => page.waitForFunction(() => document.querySelector("#__nuxt")?.__vue_app__?.$nuxt?.isHydrating === false)));
    await onBoard(guest, goodbye.id);
    await pick(guest, "Leave board");
    await sleep(450);
    await guest.locator("button.button", { hasText: "Leave board" }).last().click();
    check("live: somebody leaving a board", await soon(async () => { const now = await faces(home, goodbye.id); return now.includes("Ben") && !now.includes("Anna"); })
      && await soon(async () => (await boardTile(guest, goodbye.id).count()) === 0), await faces(home, goodbye.id));

    await sleep(500);
    await onBoard(home, kanban.id);
    await pick(home, "Archive board");
    check("deleting a board asks first", (await board(kanban.id)).archivedAt === null);
    await sleep(450);
    await home.locator("button.button", { hasText: "Archive board" }).last().click();
    check("then it goes to the archive", await soon(async () => (await board(kanban.id)).archivedAt !== null));
    check("and off the dashboard", await soon(async () => (await boardTile(home, kanban.id).count()) === 0));
    check("live: off the other person's as well", await soon(async () => (await boardTile(guest, kanban.id).count()) === 0));
    check("live: and the open board says so", await soon(async () => (await watching.locator("[data-card-id]").count()) === 0
      || /archiv|not exist/i.test(await watching.locator("body").innerText())), watching.url().replace(BASE, ""));

    const errors = [...mine.errors, ...home.errors, ...guest.errors];
    check("no errors in the pages", errors.length === 0, errors.join(" | "));
  }));
} catch (error) {
  console.error(`\n FAIL  the run stopped early — ${error.message.split("\n").slice(0, 3).join(" ")}`);
  failures++;
} finally {
  await stop();
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures ? 1 : 0);
