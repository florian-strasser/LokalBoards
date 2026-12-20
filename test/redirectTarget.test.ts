import { describe, it, expect } from "vitest";
import { requiresSession, safeRedirect, signInFor } from "../app/utils/redirectTarget";

describe("safeRedirect", () => {
  it("keeps a path on this instance", () => {
    expect(safeRedirect("/board/12")).toBe("/board/12");
  });

  it("keeps the query, which is often the point of the link", () => {
    expect(safeRedirect("/board/12?card=345")).toBe("/board/12?card=345");
  });

  it("falls back when there is nothing to go back to", () => {
    expect(safeRedirect(undefined)).toBe("/dashboard/");
    expect(safeRedirect("")).toBe("/dashboard/");
    expect(safeRedirect(null)).toBe("/dashboard/");
    expect(safeRedirect(["/board/12"])).toBe("/dashboard/");
  });

  // The reason this function exists: a login page that forwards anywhere is a
  // phishing link that genuinely starts on this instance's own domain.
  it("refuses another origin", () => {
    expect(safeRedirect("https://example.com/")).toBe("/dashboard/");
    expect(safeRedirect("http://example.com/")).toBe("/dashboard/");
    expect(safeRedirect("javascript:alert(1)")).toBe("/dashboard/");
    expect(safeRedirect("data:text/html,hi")).toBe("/dashboard/");
  });

  it("refuses the protocol-relative forms a browser reads as another host", () => {
    expect(safeRedirect("//example.com")).toBe("/dashboard/");
    expect(safeRedirect("//example.com/board/12")).toBe("/dashboard/");
    expect(safeRedirect("/\\example.com")).toBe("/dashboard/");
    expect(safeRedirect("///example.com")).toBe("/dashboard/");
  });

  it("refuses anything that is not a path at all", () => {
    expect(safeRedirect("board/12")).toBe("/dashboard/");
    expect(safeRedirect(" ")).toBe("/dashboard/");
  });

  it("does not send anyone back to the way in", () => {
    expect(safeRedirect("/")).toBe("/dashboard/");
    expect(safeRedirect("/sign-up")).toBe("/dashboard/");
    expect(safeRedirect("/lost-password")).toBe("/dashboard/");
    expect(safeRedirect("/reset-password/2b1c")).toBe("/dashboard/");
  });

  it("is not fooled by a trailing slash on the way in", () => {
    expect(safeRedirect("/sign-up/")).toBe("/dashboard/");
  });

  it("does not mistake a real page for the way in", () => {
    expect(safeRedirect("/sign-up-guide")).toBe("/sign-up-guide");
    expect(safeRedirect("/dashboard/")).toBe("/dashboard/");
  });

  it("takes the caller's fallback when one is given", () => {
    expect(safeRedirect("https://example.com", "/board/1")).toBe("/board/1");
  });
});

describe("requiresSession", () => {
  it("is true for every page behind sign-in", () => {
    for (const path of ["/dashboard/", "/board/12", "/settings", "/users", "/edit-user/3", "/oauth/authorize"]) {
      expect(requiresSession(path)).toBe(true);
    }
  });

  it("is false for the way in and for the API", () => {
    for (const path of ["/", "/sign-up", "/lost-password", "/reset-password/0b6f1a2c-3d4e-4f50-8a6b-7c8d9e0f1a2b", "/api/data/board"]) {
      expect(requiresSession(path)).toBe(false);
    }
  });

  it("treats a reset path without a real token as a page behind sign-in, as it always did", () => {
    expect(requiresSession("/reset-password/nonsense")).toBe(true);
  });
});

describe("signInFor", () => {
  it("carries the whole address, card and all, and safeRedirect lets it back through", () => {
    const address = signInFor("/board/12?card=345");
    expect(address).toBe("/?redirect=%2Fboard%2F12%3Fcard%3D345");
    const back = new URLSearchParams(address.slice(2)).get("redirect");
    expect(safeRedirect(back)).toBe("/board/12?card=345");
  });
});
