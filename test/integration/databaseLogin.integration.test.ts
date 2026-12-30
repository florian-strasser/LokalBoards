import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { db } from "./db";

// MySQL remembers a password once it has been used, and asks for less the next
// time. Every other test here signs in as a user it already knows — in CI the
// container's health check has been in before them — so only this one sees what
// an instance sees when its database has just started.
const USER = `login_${randomBytes(4).toString("hex")}`;
const PASSWORD = randomBytes(12).toString("hex");

beforeAll(async () => {
  await db().query("CREATE USER ?@'%' IDENTIFIED WITH caching_sha2_password BY ?", [USER, PASSWORD]);
});

afterAll(async () => {
  await db().query("DROP USER IF EXISTS ?@'%'", [USER]);
  vi.unstubAllEnvs();
  await db().end();
});

describe("logging in to the database (integration, real MySQL)", () => {
  it("works for a user MySQL has not seen since it started", async () => {
    vi.stubEnv("NUXT_MYSQL_USER", USER);
    vi.stubEnv("NUXT_MYSQL_PASSWORD", PASSWORD);
    vi.stubEnv("NUXT_MYSQL_DATABASE", "");
    vi.resetModules();
    const fresh = (await import("../../app/lib/databaseSetup")).setupDatabase();
    try {
      const [rows]: any = await fresh.query("SELECT CURRENT_USER() AS `user`");
      expect(rows[0].user).toBe(`${USER}@%`);
    } finally {
      await fresh.end();
    }
  });
});
