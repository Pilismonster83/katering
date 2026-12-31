import { describe, expect, it } from "vitest";
// @ts-ignore – a teszt Node alatt fut, a Worker-típusok közt nincs node:fs
import { readFileSync, writeFileSync } from "node:fs";
import { fmtQty, scrapMailBody, scrapPdf, type ScrapView } from "../src/scrap";

const unit = { id: "kiskopar", name: "Kiskopár Bisztró", company: "Kiskopár Kft.", address: "Budapest", felir: "123456", timezone: "Europe/Budapest", opening_hours: "{}" };
const view: ScrapView = {
  id: "x",
  number: "SJ-2026-001",
  status: "lezart",
  occurredAt: "2026-12-01T17:00:00Z",
  location: "H2 feltéthűtő",
  reason: "A hűtő 12 °C-on volt, ismeretlen ideje – selejtezési küszöb fölött.",
  method: "Állati eredetű melléktermék-gyűjtőbe (SZJ)",
  note: null,
  deviation: { id: "d", title: "H2 selejtezési küszöb fölött: 12 °C" },
  createdBy: { id: "u1", name: "Farkas Nikolett" },
  createdAt: "2026-12-01T17:05:00Z",
  closed: { id: "u3", name: "Széles Ákos", at: "2026-12-01T18:00:00Z" },
  mail: { status: "nincs", at: null, to: [], error: null },
  items: [
    { id: "i1", product: "Csirkemell filé", quantity: 2.5, unit: "kg" },
    { id: "i2", product: "Főzőtejszín 20% (Óvári), nagyon hosszú megnevezés, hogy a sortörés is látszódjon a jegyzőkönyvben", quantity: 3, unit: "l" },
  ],
};

describe("selejtezési jegyzőkönyv", () => {
  it("formázás", () => {
    expect(fmtQty(2.5)).toBe("2,5");
  });
  it("PDF készül ékezetes szöveggel", async () => {
    const fonts = { regular: readFileSync("public/fonts/LiberationSans-Regular.ttf"), bold: readFileSync("public/fonts/LiberationSans-Bold.ttf") };
    const pdf = await scrapPdf(view, unit, fonts, new Date("2026-12-01T18:00:00Z"));
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    expect(pdf.length).toBeLessThan(200_000);
    if ((globalThis as any).process?.env?.PDF_OUT) writeFileSync((globalThis as any).process?.env?.PDF_OUT, pdf);
  });
  it("levél törzse escape-el", () => {
    const html = scrapMailBody({ ...view, items: [{ ...view.items[0], product: "<b>x</b>" }] }, unit);
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("SJ-2026-001");
  });
});
