import { describe, expect, it } from "vitest";
import { LOG_DEFS, addMonths, cleanData, evaluateFollowup, evaluateLog, thermometerDue } from "../src/haccp";

const TZ = "Europe/Budapest";
const ctx = { tz: TZ };
const at = new Date("2026-12-04T12:00:00Z");
const H = 3600_000;

describe("HACCP-naplók", () => {
  it("hőkezelés: 75 °C, vagy 72 °C 2 percig; melegen tartás 63 °C és óránkénti újramérés", () => {
    expect(evaluateLog("hokezeles", { muvelet: "sutes", mert_c: 76 }, at, ctx).status).toBe("megfelelo");
    expect(evaluateLog("hokezeles", { muvelet: "sutes", mert_c: 73 }, at, ctx).status).toBe("elteres");
    expect(evaluateLog("hokezeles", { muvelet: "ujramelegites", mert_c: 73, tartva_72: true }, at, ctx).status).toBe("megfelelo");
    const m = evaluateLog("hokezeles", { muvelet: "melegen_tartas", mert_c: 61 }, at, ctx);
    expect(m.status).toBe("elteres");
    expect(m.pending).toBe(true);
    expect(m.dueAt).toBe(new Date(at.getTime() + H).toISOString());
  });

  it("lehűtés: 30 percen belüli kezdés, 2 órás mérés időzítővel, 48 órás felhasználhatóság", () => {
    const end = new Date(at.getTime() - 20 * 60_000).toISOString();
    const r = evaluateLog("lehutes", { fozes_vege: end }, at, ctx);
    expect(r.status).toBe("megfelelo");
    expect(r.dueAt).toBe(new Date(Date.parse(end) + 2 * H).toISOString());
    expect(evaluateLog("lehutes", { fozes_vege: new Date(at.getTime() - 45 * 60_000).toISOString() }, at, ctx).status).toBe("elteres");
    const ok = evaluateFollowup("lehutes", { fozes_vege: end }, { mert_c: 8, ido: new Date(Date.parse(end) + 2 * H).toISOString() });
    expect(ok.status).toBe("megfelelo");
    expect(ok.useBy).toBe(new Date(Date.parse(end) + 48 * H).toISOString());
    expect(evaluateFollowup("lehutes", { fozes_vege: end }, { mert_c: 14, ido: new Date(Date.parse(end) + 2 * H).toISOString() }).status).toBe("elteres");
    expect(evaluateFollowup("lehutes", { fozes_vege: end }, { mert_c: 14, ido: new Date(Date.parse(end) + 3.5 * H).toISOString() }).status).toBe("selejt");
  });

  it("halátvétel: hőmérséklet, és okmány nélkül nyersen nem adható", () => {
    const base = { allapot: "friss", mert_c: 1.5, erzekszervi: "igen", lejarat: "2026-12-06" };
    expect(evaluateLog("halatvetel", { ...base, okmany: "T" }, at, ctx).rawOk).toBe(true);
    const no = evaluateLog("halatvetel", { ...base, okmany: "nincs" }, at, ctx);
    expect(no.status).toBe("megfelelo");
    expect(no.rawOk).toBe(false);
    expect(no.notice).toMatch(/Nyersen nem adható/);
    expect(evaluateLog("halatvetel", { ...base, okmany: "F", mert_c: 3 }, at, ctx).status).toBe("elteres");
    expect(evaluateLog("halatvetel", { ...base, allapot: "fagyasztott", okmany: "F", mert_c: -16 }, at, ctx).status).toBe("megfelelo");
    expect(evaluateLog("halatvetel", { ...base, okmany: "F", lejarat: "2026-12-01" }, at, ctx).status).toBe("elteres");
  });

  it("hal felbontása +24 óra, sushi-rizs pH 4,6 és +3 óra", () => {
    expect(evaluateLog("halbontas", { hal: "lazac" }, at, ctx).useBy).toBe(new Date(at.getTime() + 24 * H).toISOString());
    const rice = evaluateLog("sushirizs", { fozet_kg: 2, ph: 4.4 }, at, ctx);
    expect(rice.status).toBe("megfelelo");
    expect(rice.dueAt).toBe(new Date(at.getTime() + 3 * H).toISOString());
    const bad = evaluateLog("sushirizs", { fozet_kg: 2, ph: 4.8 }, at, ctx);
    expect(bad.status).toBe("elteres");
    expect(bad.pending).toBe(false);
  });

  it("saját fagyasztás: lejárat fajta szerint 1 hónap; címke nélkül eltérés", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(evaluateLog("fagyasztas", { tipus: "pelmenyi", cimke: true }, at, ctx).useBy).toBe("2027-01-04");
    expect(evaluateLog("fagyasztas", { tipus: "egyeb", lejarat: "2027-03-01", cimke: true }, at, ctx).useBy).toBe("2027-03-01");
    expect(evaluateLog("fagyasztas", { tipus: "buci", cimke: false }, at, ctx).status).toBe("elteres");
  });

  it("ételminta 72 óra, hőmérő 0 ± 1 °C, áruátvétel hőfoka", () => {
    expect(evaluateLog("etelminta", { etel: "gulyás", adag: 40 }, at, ctx).dueAt).toBe(new Date(at.getTime() + 72 * H).toISOString());
    expect(evaluateLog("homero", { mert_c: 0.8 }, at, ctx).status).toBe("megfelelo");
    expect(evaluateLog("homero", { mert_c: -1.4 }, at, ctx).status).toBe("elteres");
    expect(evaluateLog("aruatvetel", { jelleg: "hutott", mert_c: 6, megfelelt: "igen" }, at, ctx).status).toBe("elteres");
    expect(evaluateLog("aruatvetel", { jelleg: "szaraz", megfelelt: "igen" }, at, ctx).status).toBe("megfelelo");
    // 11. fejezet: friss hús +7, baromfi +4, darált hús és friss hal +2, fagyasztott −15 °C.
    expect(evaluateLog("aruatvetel", { jelleg: "friss_hus", mert_c: 6.5, megfelelt: "igen" }, at, ctx).status).toBe("megfelelo");
    expect(evaluateLog("aruatvetel", { jelleg: "baromfi", mert_c: 4.5, megfelelt: "igen" }, at, ctx).status).toBe("elteres");
    expect(evaluateLog("aruatvetel", { jelleg: "daralt_hal", mert_c: 2.4, megfelelt: "igen" }, at, ctx).problems[0]).toContain("legfeljebb 2 °C");
    expect(evaluateLog("aruatvetel", { jelleg: "fagyasztott", mert_c: -16, megfelelt: "igen" }, at, ctx).status).toBe("megfelelo");
    expect(evaluateLog("aruatvetel", { jelleg: "fagyasztott", mert_c: -12, megfelelt: "igen" }, at, ctx).status).toBe("elteres");
    expect(thermometerDue(null, at).due).toBe(true);
    expect(thermometerDue(new Date(at.getTime() - 10 * 24 * H).toISOString(), at)).toEqual({ due: false, days: 10 });
  });

  it("mezők: kötelező, rejtett és hibás érték", () => {
    const f = LOG_DEFS.aruatvetel.fields;
    expect(cleanData(f, { beszallito: "Metro", jelleg: "szaraz", megfelelt: "igen" }).missing).toEqual([]);
    expect(cleanData(f, { beszallito: "Metro", jelleg: "hutott", megfelelt: "igen" }).missing).toContain("Mért hőmérséklet");
    expect(cleanData(f, { beszallito: "Metro", jelleg: "hutott", mert_c: "4,5", megfelelt: "igen" }).data.mert_c).toBe(4.5);
    expect(cleanData(LOG_DEFS.sushirizs.fields, { fozet_kg: 2, ph: 20 }).invalid).toEqual(["Mért pH"]);
    expect(cleanData(LOG_DEFS.fagyasztas.fields, { termek: "x", tipus: "buci", mennyiseg: "1", fagyaszto: "F1" }).missing).toEqual([
      "Nem nyers darált hús, nem felengedett és nem melegen tartott vagy visszajött étel",
    ]);
  });
});
