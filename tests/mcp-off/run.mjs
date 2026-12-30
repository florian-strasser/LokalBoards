// NUXT_MCP=false, read when the server starts.
//
// The switch used to be an option of the MCP module, settled when the app was
// built — so in the Docker image, which is built once for everybody, setting
// it did nothing, and `/mcp` stayed open. This starts the built app twice, as
// the image runs, with only the variable changed:
//
//   * left on, `/mcp` asks for a key or a token, and the OAuth discovery
//     documents are there for a client to find,
//   * turned off, `/mcp` is gone, and so are the OAuth endpoints that only
//     exist for it — discovery, registration, authorization, tokens — however
//     the path is spelt,
//   * while the rest of the app, and the list of connected apps a person may
//     still want to clear out, carry on as before.
//
// Requires a built app (`npm run build`) and the credentials in `.env.local`.
// Creates and drops a database of its own; it never touches an existing one.
import fs from "node:fs";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const DB = "lokalboards_mcp_off";
const PORT = 3100, BASE = `http://127.0.0.1:${PORT}`;
const creds = { host: env.NUXT_MYSQL_HOST, user: env.NUXT_MYSQL_USER, password: env.NUXT_MYSQL_PASSWORD, allowPublicKeyRetrieval: true };

const admin = await mysql.createConnection(creds);
await admin.query(`DROP DATABASE IF EXISTS \`${DB}\``);
await admin.query(`CREATE DATABASE \`${DB}\``);
await admin.end();

let child = null;
const start = async (mcp) => {
  child = spawn("node", [".output/server/index.mjs"], {
    env: { ...process.env, ...env, NUXT_MYSQL_DATABASE: DB, NUXT_MYSQL_SSL: "false", NUXT_EMAIL_HOST: "",
           NUXT_MCP: mcp, PORT: String(PORT), NITRO_PORT: String(PORT), NUXT_BOARDS_URL: BASE, NUXT_LOG_LEVEL: "error" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + "/")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("the server did not start");
};
const stopServer = async () => {
  if (!child) return;
  const exited = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await exited;
  child = null;
};

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const status = async (path, init = {}) => (await fetch(BASE + path, { redirect: "manual", ...init })).status;
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const mcpCall = post({ jsonrpc: "2.0", id: 1, method: "tools/list" });

try {
  console.log("— NUXT_MCP=true");
  await start("true");
  {
    const res = await fetch(BASE + "/mcp", mcpCall);
    check("/mcp asks for a key or a token", res.status === 401 && (res.headers.get("www-authenticate") || "").includes("resource_metadata"), String(res.status));
    check("the authorization server is there to discover", (await status("/.well-known/oauth-authorization-server")) === 200);
    check("so is the protected resource", (await status("/.well-known/oauth-protected-resource/mcp")) === 200);
  }
  await stopServer();

  for (const value of ["false", "0"]) {
    console.log(`— NUXT_MCP=${value}`);
    await start(value);
    const res = await fetch(BASE + "/mcp", mcpCall);
    const body = await res.json().catch(() => ({}));
    check("/mcp answers 404", res.status === 404, String(res.status));
    check("and says why", /turned off/.test(body.error_description || ""), JSON.stringify(body));
    for (const path of ["/mcp/", "/MCP", "/%6Dcp", "/mcp?x=1"]) {
      check(`${path} too`, (await status(path, mcpCall)) === 404);
    }
    for (const path of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/api/oauth/authorize?client_id=x",
    ]) {
      check(`${path} is gone`, (await status(path)) === 404);
    }
    check("/api/oauth/register is gone", (await status("/api/oauth/register", post({ redirect_uris: ["https://client.example/cb"] }))) === 404);
    check("/api/oauth/token is gone", (await status("/api/oauth/token", post({ grant_type: "authorization_code" }))) === 404);
    check("the app itself still answers", (await status("/")) === 200);
    check("the list of connected apps is still there (and wants a session)", (await status("/api/oauth/connections")) === 401);
    await stopServer();
  }
} catch (error) {
  console.log(" FAIL  run stopped early —", error?.message);
  failures++;
} finally {
  await stopServer();
  const cleanup = await mysql.createConnection(creds);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await cleanup.end();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
