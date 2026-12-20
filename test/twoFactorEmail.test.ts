import { describe, it, expect } from "vitest";
import { getTwoFactorEmail } from "../server/utils/emails";

describe("the two-factor e-mail", () => {
  it("carries the code on its own line and not in the subject", () => {
    const { subject, html } = getTwoFactorEmail({
      appName: "LokalBoards",
      name: "Alice <b>",
      code: "042917",
      purpose: "sign-in",
      language: "en",
    });
    expect(subject).toBe("Your sign-in code | LokalBoards");
    expect(subject).not.toContain("042917");
    expect(html).toMatch(/letter-spacing:6px;">042917<\/p>/);
    // The name is somebody's input, and escaped like any other.
    expect(html).toContain("Alice &lt;b&gt;");
    expect(html).not.toContain("{code}");
    expect(html).not.toContain("{name}");
  });

  it("says what a code for the settings is for, in the instance's language", () => {
    const on = getTwoFactorEmail({
      appName: "App",
      name: "Bo",
      code: "111111",
      purpose: "enable",
      language: "de",
    });
    expect(on.subject).toBe("Dein Bestätigungscode | App");
    expect(on.html).toContain("Zwei-Faktor-Anmeldung");
    expect(on.html).toContain("111111");
    const off = getTwoFactorEmail({
      appName: "App",
      name: "Bo",
      code: "222222",
      purpose: "disable",
      language: "en",
    });
    expect(off.subject).toBe("Your confirmation code | App");
    expect(off.html).toContain("switches off");
    expect(off.html).toContain("222222");
  });
});
