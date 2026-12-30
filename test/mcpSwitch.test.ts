import { describe, expect, it } from "vitest";
import { mcpEnabled, servesMcpOnly } from "../server/utils/mcpSwitch";

// NUXT_MCP reaches the server through Nitro, which parses "false" into false
// and "0" into 0 before it gets here, so both spellings are covered.

describe("mcpEnabled", () => {
  it("is on unless turned off", () => {
    for (const value of [undefined, "", "true", true, "1", 1, "yes"]) {
      expect(mcpEnabled({ mcp: value }), String(value)).toBe(true);
    }
  });

  it("is off for false, 0, no and off, however they are written", () => {
    for (const value of [false, "false", "FALSE", " false ", 0, "0", "no", "off", "Off"]) {
      expect(mcpEnabled({ mcp: value }), String(value)).toBe(false);
    }
  });
});

describe("servesMcpOnly", () => {
  it("covers /mcp and the OAuth endpoints that only exist for it", () => {
    for (const path of [
      "/mcp",
      "/mcp/",
      "/mcp?session=1",
      "/MCP",
      "/%6Dcp",
      "//mcp",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/api/oauth/register",
      "/api/oauth/authorize?client_id=x",
      "/api/oauth/token/",
    ]) {
      expect(servesMcpOnly(path), path).toBe(true);
    }
  });

  it("leaves everything else alone, the connections list included", () => {
    for (const path of [
      "/",
      "/mcp-server",
      "/docs/mcp-server",
      "/api/oauth/connections",
      "/api/oauth/revoke",
      "/oauth/authorize",
      "/api/data/boards",
      "/.well-known/openid-configuration",
    ]) {
      expect(servesMcpOnly(path), path).toBe(false);
    }
  });
});
