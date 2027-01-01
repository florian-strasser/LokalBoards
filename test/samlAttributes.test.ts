import { describe, expect, it } from "vitest";
import { profileFromAssertion, samlConfigFrom } from "../server/utils/saml";
import { pickClaim, profileFromClaims, ssoConfigFrom } from "../server/utils/sso";

// Which field of the provider's answer becomes the address and the name. SAML
// attributes are called by URLs and OIDs, which have dots in them, and a dot is
// also how a field inside another one is written for OpenID Connect. Up to
// v0.46.0 every name was read the second way, so no such attribute was found.

const EMAIL_URL = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress";
const NAME_URL = "http://schemas.microsoft.com/identity/claims/displayname";
const GIVEN_NAME_URL = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname";
const SURNAME_URL = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname";
const MAIL_OID = "urn:oid:0.9.2342.19200300.100.1.3";
const NAME_OID = "urn:oid:2.16.840.1.113730.3.1.241";

const saml = (extra: Record<string, unknown> = {}) =>
  samlConfigFrom({ boardsUrl: "https://boards.example.com", samlEnabled: "true", ...extra });

describe("profileFromAssertion", () => {
  it("finds the address and the name under Microsoft's spellings", () => {
    const profile = profileFromAssertion(
      { nameID: "u-17", attributes: { [EMAIL_URL]: "Alex@Example.com", [NAME_URL]: "Alex Morgan" } },
      saml(),
    );
    expect(profile).toEqual({
      subject: "u-17",
      email: "alex@example.com",
      name: "Alex Morgan",
      isAdmin: false,
    });
  });

  it("puts the name together from Microsoft's given name and surname", () => {
    const profile = profileFromAssertion(
      {
        nameID: "u-17",
        attributes: {
          [EMAIL_URL]: "alex@example.com",
          [GIVEN_NAME_URL]: "Alex",
          [SURNAME_URL]: "Morgan",
        },
      },
      saml(),
    );
    expect(profile?.name).toBe("Alex Morgan");
  });

  it("finds them under their OIDs, by default and when configured", () => {
    const assertion = {
      nameID: "u-17",
      attributes: { [MAIL_OID]: "alex@example.com", [NAME_OID]: "Alex Morgan" },
    };
    const configured = saml({ samlAttributeEmail: MAIL_OID, samlAttributeName: NAME_OID });
    for (const config of [saml(), configured]) {
      expect(profileFromAssertion(assertion, config)).toMatchObject({
        email: "alex@example.com",
        name: "Alex Morgan",
      });
    }
  });

  it("falls back to the name ID for the address when no attribute carries one", () => {
    expect(profileFromAssertion({ nameID: "alex@example.com" }, saml())?.email).toBe(
      "alex@example.com",
    );
  });
});

describe("pickClaim", () => {
  it("still steps into nested objects at the dots", () => {
    const claims = {
      sub: "42",
      email: "alex@example.com",
      data: { attributes: { name: "Alex Morgan" } },
    };
    expect(pickClaim(claims, "data.attributes.name")).toBe("Alex Morgan");
    expect(
      profileFromClaims(claims, ssoConfigFrom({ ssoClaimName: "data.attributes.name" }))?.name,
    ).toBe("Alex Morgan");
  });

  it("prefers a field called exactly that over a path", () => {
    expect(pickClaim({ "a.b": "whole", a: { b: "nested" } }, "a.b")).toBe("whole");
    expect(pickClaim({ "a.b": null, a: { b: "nested" } }, "a.b")).toBe("nested");
  });

  it("goes on to the next candidate when one is empty or missing", () => {
    expect(pickClaim({ email: "", mail: "alex@example.com" }, `${MAIL_OID}, email, mail`)).toBe(
      "alex@example.com",
    );
  });
});
