import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "../src/auth/password";
import { redirectUri, validateIdTokenClaims } from "../src/auth/entra";
import { safeReturnTo } from "../src/routes/auth";
import type { Env } from "../src/types";

describe("jelszó", () => {
  it("helyes jelszót elfogad, hibásat elutasít", async () => {
    const h = await hashPassword("konyha-jelszo-123");
    expect(h.startsWith("pbkdf2$sha256$100000$")).toBe(true);
    expect(await verifyPassword("konyha-jelszo-123", h)).toBe(true);
    expect(await verifyPassword("konyha-jelszo-124", h)).toBe(false);
  });
  it("sérült hash-t elutasít", async () => {
    expect(await verifyPassword("x", "valami")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2$sha256$999999999$AA==$AA==")).toBe(false);
  });
  it("10 karakternél rövidebb jelszó nem jó", () => {
    expect(passwordProblem("rovid")).not.toBeNull();
    expect(passwordProblem("eleg-hosszu-jelszo")).toBeNull();
  });
});

describe("visszairányítás", () => {
  it("csak saját relatív útvonal", () => {
    expect(safeReturnTo("/#/felhasznalok")).toBe("/#/felhasznalok");
    expect(safeReturnTo("https://gonosz.example")).toBe("/");
    expect(safeReturnTo("//gonosz.example")).toBe("/");
    expect(safeReturnTo("/\\gonosz.example")).toBe("/");
    expect(safeReturnTo(undefined)).toBe("/");
  });
});

describe("Entra visszatérési cím", () => {
  const env = { APP_URL: "https://a.example/", APP_URLS_EXTRA: "https://b.example, https://c.example/" } as Env;
  it("a felsorolt címeknél a belépés címe, másnál az APP_URL", () => {
    expect(redirectUri(env, "https://a.example")).toBe("https://a.example/auth/callback");
    expect(redirectUri(env, "https://b.example")).toBe("https://b.example/auth/callback");
    expect(redirectUri(env, "https://c.example")).toBe("https://c.example/auth/callback");
    expect(redirectUri(env, "https://gonosz.example")).toBe("https://a.example/auth/callback");
    expect(redirectUri({ APP_URL: "https://a.example" } as Env, "")).toBe("https://a.example/auth/callback");
  });
});

describe("Entra id_token ellenőrzés", () => {
  const env = { ENTRA_TENANT_ID: "tenant-1", ENTRA_CLIENT_ID: "client-1" } as Env;
  const now = 1_800_000_000;
  const good = {
    iss: "https://login.microsoftonline.com/tenant-1/v2.0",
    aud: "client-1",
    tid: "tenant-1",
    nonce: "n1",
    exp: now + 3600,
    oid: "oid-1",
    preferred_username: "Hello@Kiskopar.hu",
    name: "Kiskopár Bisztró",
  };
  it("érvényes tokenből kiolvassa a fiókot", () => {
    expect(validateIdTokenClaims(good, env, "n1", now)).toEqual({
      oid: "oid-1",
      email: "hello@kiskopar.hu",
      name: "Kiskopár Bisztró",
    });
  });
  it.each([
    ["másik tenant", { tid: "tenant-2" }],
    ["másik kibocsátó", { iss: "https://login.microsoftonline.com/tenant-2/v2.0" }],
    ["másik alkalmazás", { aud: "client-2" }],
    ["hibás nonce", { nonce: "n2" }],
    ["lejárt", { exp: now - 3600 }],
    ["hiányzó oid", { oid: undefined }],
  ])("elutasítja: %s", (_n, patch) => {
    expect(() => validateIdTokenClaims({ ...good, ...patch }, env, "n1", now)).toThrow();
  });
});
