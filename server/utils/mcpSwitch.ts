// NUXT_MCP=false turns the MCP server off: `/mcp` answers 404, and so does
// every OAuth endpoint that is only there for it — discovery, registration,
// authorization and tokens. Connections made earlier stay listed under
// Settings › Connected apps, where they can still be revoked; their tokens
// were only ever accepted at `/mcp`.
//
// Read when the server runs, not when it is built. It used to be the toolkit's
// `enabled` option in nuxt.config, which is settled at build time: in the
// Docker image, built once for everybody, the variable did nothing at all, and
// even a build of one's own kept the server on, because `"false" || true` is
// the string "false", which is truthy.

const OFF = /^(0|false|no|off)$/i;

export function mcpEnabled(config: any = useRuntimeConfig()): boolean {
  return !OFF.test(String(config.mcp ?? "").trim());
}

const MCP_ONLY = [
  "/mcp",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/api/oauth/register",
  "/api/oauth/authorize",
  "/api/oauth/token",
];

/** Whether a request path is one that exists only because the MCP server does. */
export function servesMcpOnly(path: string): boolean {
  let bare = path.split(/[?#]/)[0];
  try {
    bare = decodeURI(bare);
  } catch {
    // Not decodable: compared as it came.
  }
  bare = bare.toLowerCase().replace(/\/{2,}/g, "/");
  return MCP_ONLY.some((prefix) => bare === prefix || bare.startsWith(`${prefix}/`));
}
