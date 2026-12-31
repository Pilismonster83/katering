import { describe, expect, it } from "vitest";
import { applyCheck, dueForCheck, flags, njtDocId, parseVersions } from "../src/regwatch";
import { canEdit, commentRecipients } from "../src/devreq";

const v = (from: string, to: string | null, version: number, current = false) => ({
  comingIntoForce: `${from}T00:00:00+01:00`,
  expiresOn: to ? `${to}T00:00:00+01:00` : null,
  version,
  ...(current ? { current: true } : {}),
});

describe("njt-link", () => {
  it("azonosító a linkből", () => {
    expect(njtDocId("https://njt.jog.gov.hu/jogszabaly/2007-68-20-82")).toBe("2007-68-20-82");
    expect(njtDocId("https://njt.jog.gov.hu/jogszabaly/2013-48-20-2x.71")).toBe("2013-48-20-2X");
    expect(njtDocId("https://njt.jog.gov.hu/jogszabaly/2008-46-00-00/")).toBe("2008-46-00-00");
    expect(njtDocId("https://eur-lex.europa.eu/legal-content/HU/TXT/?uri=CELEX:32004R0852")).toBeNull();
    expect(njtDocId("https://evil.example/jogszabaly/2007-68-20-82")).toBeNull();
    expect(njtDocId("nem link")).toBeNull();
  });
});

describe("változatlista", () => {
  const json = { data: [v("2028-01-01", null, 80), v("2027-01-01", "2028-01-01", 54), v("2026-12-31", "2027-01-01", 83), v("2026-12-01", "2026-12-31", 82, true), v("2026-11-26", "2026-12-01", 81)] };
  it("hatályos és legközelebbi", () => {
    expect(parseVersions(json, "2026-12-04")).toEqual({ hataly: "2026-12-01", version: 82, next: "2026-12-31", nextUndated: false });
  });
  it("current jelző nélkül a mai nap dönt", () => {
    const j = { data: json.data.map(({ current, ...x }) => (void current, x)) };
    expect(parseVersions(j, "2026-11-28")?.hataly).toBe("2026-11-26");
  });
  it("dátum nélküli módosítás (3000-01-01)", () => {
    const p = parseVersions({ data: [v("3000-01-01", null, 66), v("2026-10-24", "3000-01-01", 65, true)] }, "2026-12-04");
    expect(p).toEqual({ hataly: "2026-10-24", version: 65, next: null, nextUndated: true });
  });
  it("üres válasz", () => {
    expect(parseVersions({}, "2026-12-04")).toBeNull();
    expect(parseVersions({ data: [] }, "2026-12-04")).toBeNull();
  });
});

describe("ellenőrzés eredménye", () => {
  const prev = { hataly: "2026-11-26", hataly_prev: null, version_no: 81, next_date: "2026-12-01", next_undated: 0, changed_at: null };
  it("új hatályos változat → változás, új várható → esemény", () => {
    const r = applyCheck(prev, { hataly: "2026-12-01", version: 82, next: "2026-12-31", nextUndated: false }, "2026-12-02T04:00:00Z");
    expect(r.update.hataly_prev).toBe("2026-11-26");
    expect(r.update.changed_at).toBe("2026-12-02T04:00:00Z");
    expect(r.events.map((e) => e.kind)).toEqual(["valtozas", "varhato"]);
  });
  it("első ellenőrzés nem változás", () => {
    const r = applyCheck({ ...prev, hataly: null, next_date: null }, { hataly: "2026-12-01", version: 82, next: null, nextUndated: false }, "x");
    expect(r.events).toEqual([]);
    expect(r.update.changed_at).toBeNull();
  });
  it("nincs változás", () => {
    const r = applyCheck(prev, { hataly: "2026-11-26", version: 81, next: "2026-12-01", nextUndated: false }, "x");
    expect(r.events).toEqual([]);
  });
});

describe("jelzők", () => {
  const base = { active: 1, doc_id: "2008-46-00-00", hataly: "2026-12-01", next_date: null, next_undated: 0, changed_at: null, acked_at: null, register_date: "2026-12-01", last_error: null };
  it("rendben", () => expect(Object.values(flags(base)).some(Boolean)).toBe(false));
  it("változott, amíg nincs tudomásul véve", () => {
    expect(flags({ ...base, changed_at: "2026-12-02T04:00:00Z" }).changed).toBe(true);
    expect(flags({ ...base, changed_at: "2026-12-02T04:00:00Z", acked_at: "2026-12-02T08:00:00Z" }).changed).toBe(false);
  });
  it("átvezetendő, ha régebbi változathoz igazodik", () => {
    expect(flags({ ...base, register_date: "2026-11-26" }).stale).toBe(true);
    expect(flags({ ...base, register_date: null }).stale).toBe(true);
  });
  it("kézi figyelés", () => expect(flags({ ...base, doc_id: null, hataly: null }).manual).toBe(true));
});

describe("napi ellenőrzés", () => {
  const now = new Date("2026-12-04T05:30:00Z");
  it("hajnal 5 előtt nem", () => expect(dueForCheck(null, now, 4)).toBe(false));
  it("naponta egyszer", () => {
    expect(dueForCheck(null, now, 6)).toBe(true);
    expect(dueForCheck("2026-12-04T04:00:00Z", now, 6)).toBe(false);
    expect(dueForCheck("2026-12-03T05:00:00Z", now, 6)).toBe(true);
  });
});

describe("fejlesztési kérések", () => {
  it("szerkesztés: szerző csak beküldött állapotban, admin mindig", () => {
    expect(canEdit({ isAdmin: false, isAuthor: true, status: "bekuldve" })).toBe(true);
    expect(canEdit({ isAdmin: false, isAuthor: true, status: "elfogadva" })).toBe(false);
    expect(canEdit({ isAdmin: false, isAuthor: false, status: "bekuldve" })).toBe(false);
    expect(canEdit({ isAdmin: true, isAuthor: false, status: "kesz" })).toBe(true);
  });
  it("hozzászólás címzettjei", () => {
    expect(commentRecipients({ authorId: "a", commenterIds: ["b", "c"], adminIds: ["x"], actorId: "c", actorIsAdmin: false }).sort()).toEqual(["a", "b", "x"]);
    expect(commentRecipients({ authorId: "a", commenterIds: ["a"], adminIds: ["x"], actorId: "x", actorIsAdmin: true })).toEqual(["a"]);
  });
});

import { htmlToText, sanitizeHtml } from "../src/devreq";
describe("formázott leírás szűrése", () => {
  it("engedett tagok maradnak, attribútum nélkül", () => {
    expect(sanitizeHtml('<b style="color:red">vastag</b> <i>dőlt</i><ul><li>egy</li></ul>')).toBe("<b>vastag</b> <i>dőlt</i><ul><li>egy</li></ul>");
  });
  it("script, eseménykezelő, javascript: link eltűnik", () => {
    expect(sanitizeHtml('<img src=x onerror=alert(1)>szöveg<script>alert(1)</script>')).toBe("szöveg");
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeHtml('<a href="https://one.mtb.group/#requests" onclick="x()">ONE</a>')).toBe('<a href="https://one.mtb.group/#requests" target="_blank" rel="noopener noreferrer">ONE</a>');
    expect(sanitizeHtml('<div onmouseover="x()">a</div>')).toBe("<div>a</div>");
  });
  it("lezáratlan tag bezárul, entitás nem duplázódik", () => {
    expect(sanitizeHtml("<b>félkész")).toBe("<b>félkész</b>");
    expect(sanitizeHtml("A &amp; B &lt;c&gt; & d")).toBe("A &amp; B &lt;c&gt; &amp; d");
    expect(sanitizeHtml('"><svg onload=alert(1)>')).toBe("&quot;&gt;");
  });
  it("szöveges kivonat", () => {
    expect(htmlToText("<p>Első</p><ul><li>a &amp; b</li></ul>")).toBe("Első\na & b");
  });
});
