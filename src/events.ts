// Rendezvény (4.10) és kitelepülés (4.11): szakaszok, tételfajták, határidők, leltárív és HACCP-teendők. Tiszta függvények, tesztelhetők.
import { addDays } from "./time";

export type EventKind = "rendezveny" | "kitelepules";
export const EVENT_KINDS: Record<EventKind, string> = { rendezveny: "Rendezvény", kitelepules: "Kitelepülés" };

export interface PhaseDef {
  key: string;
  label: string;
  /** Ennyi nappal a nap előtt (negatív) / után (pozitív) nyílik meg; null = rögtön. */
  opens: number | null;
  /** Az alapértelmezett határidő a naphoz képest. */
  due: number;
}

/** Rendezvény: egyre részletesebb listák, ahogy közeledik a nap (4.10 táblázat). */
export const EVENT_PHASES: PhaseDef[] = [
  { key: "egyeztetes", label: "Egyeztetés", opens: null, due: -28 },
  { key: "het2_4", label: "2–4 héttel előtte", opens: -28, due: -14 },
  { key: "het1", label: "1 héttel előtte", opens: -7, due: -5 },
  { key: "nap2_3", label: "2–3 nappal előtte", opens: -3, due: -2 },
  { key: "elozo", label: "Előző nap", opens: -1, due: -1 },
  { key: "aznap", label: "Aznap", opens: 0, due: 0 },
  { key: "utana", label: "Utána", opens: 0, due: 2 },
];

/** Kitelepülés: a „Kitelepülés eljárásrendje” (2025, rev0) fejezetei. */
export const OUTDOOR_PHASES: PhaseDef[] = [
  { key: "megallapodas", label: "1. Jelentkezés és megállapodás", opens: null, due: -21 },
  { key: "arazas", label: "2. Árazás és költségterv", opens: null, due: -10 },
  { key: "termekek", label: "3. Termékek (leltárív)", opens: -14, due: -2 },
  { key: "eszkozok", label: "4. Eszközök – rakodólista (leltárív)", opens: -14, due: -1 },
  { key: "elotte", label: "5. A kitelepülés előtt", opens: -7, due: -1 },
  { key: "elelmiszer", label: "Élelmiszer-biztonság (ha ételt is viszünk)", opens: -7, due: 0 },
  { key: "helyszin", label: "6. A helyszínen", opens: 0, due: 0 },
  { key: "ertekesites", label: "7. Értékesítés", opens: 0, due: 0 },
  { key: "visszapakolas", label: "8. Visszapakolás", opens: 0, due: 1 },
];

export const phasesOf = (kind: EventKind) => (kind === "kitelepules" ? OUTDOOR_PHASES : EVENT_PHASES);
export const phaseDef = (kind: EventKind, key: string) => phasesOf(kind).find((p) => p.key === key) ?? null;

export const ITEM_KINDS = { teendo: "Teendő", termek: "Termék", eszkoz: "Eszköz", haccp: "HACCP" } as const;
export type ItemKind = keyof typeof ITEM_KINDS;

export const SERVICE = { meleg: "Melegen tartva tálalva", hideg: "Hidegen tálalva", lehutott: "Előre főzve, lehűtve, újramelegítve" } as const;
export type Service = keyof typeof SERVICE;

/** Mikor nyílik meg a szakasz (nap), és megnyílt-e már. */
export function phaseOpen(p: PhaseDef, eventDay: string, today: string): { opensOn: string | null; open: boolean } {
  if (p.opens === null) return { opensOn: null, open: true };
  const opensOn = addDays(eventDay, p.opens);
  return { opensOn, open: today >= opensOn };
}

/** Alapértelmezett határidő: a szakasz határideje, de nem korábbi a létrehozás napjánál. */
export function defaultDue(p: PhaseDef, eventDay: string, createdDay: string): string {
  const d = addDays(eventDay, p.due);
  return d < createdDay ? createdDay : d;
}

export interface MealInput {
  id: string;
  name: string;
  portions: number | null;
  service: Service;
}

export interface AutoItem {
  autoKey: string;
  phase: string;
  text: string;
  link: string;
}

/** Az étkezési adatokból a HACCP-teendők (4.10): melegen tartás, lehűtés és újramelegítés, ételminta 29 adag fölött. */
export function haccpItems(kind: EventKind, eventName: string, meals: MealInput[]): AutoItem[] {
  const day = kind === "kitelepules" ? "helyszin" : "aznap";
  const before = kind === "kitelepules" ? "elelmiszer" : "elozo";
  const q = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
  const out: AutoItem[] = [];
  for (const m of meals) {
    if (m.service === "meleg")
      out.push({ autoKey: `${m.id}:meleg`, phase: day, text: `Melegen tartás mérése félóránként (63 °C fölött): ${m.name}`, link: `#/m/haccp/uj/hokezeles?${q({ etel: m.name, muvelet: "melegen_tartas" })}` });
    if (m.service === "lehutott") {
      out.push({ autoKey: `${m.id}:lehutes`, phase: before, text: `Lehűtés naplózása (2 óra alatt 10 °C alá): ${m.name}`, link: `#/m/haccp/uj/lehutes?${q({ etel: m.name })}` });
      out.push({ autoKey: `${m.id}:ujramelegites`, phase: day, text: `Újramelegítés legalább 75 °C-ra, mérve: ${m.name}`, link: `#/m/haccp/uj/hokezeles?${q({ etel: m.name, muvelet: "ujramelegites" })}` });
    }
    if ((m.portions ?? 0) > 29)
      out.push({ autoKey: `${m.id}:minta`, phase: day, text: `Ételminta (${m.portions} adag, 72 órán át megőrizve): ${m.name}`, link: `#/m/haccp/uj/etelminta?${q({ etel: m.name, adag: m.portions!, alkalom: eventName })}` });
  }
  return out;
}

export interface InvLine {
  kind: string;
  text: string;
  qty_out: number | null;
  qty_back: number | null;
  price: number | null;
  unit: string | null;
}

/** Leltárív: fogyás, várható bevétel, eszközhiány (4.11). */
export function inventory(items: InvLine[]) {
  const sold = items
    .filter((i) => i.kind === "termek" && i.qty_out !== null)
    .map((i) => {
      const used = i.qty_back === null ? null : Math.max(0, i.qty_out! - i.qty_back);
      return { text: i.text, unit: i.unit, out: i.qty_out!, back: i.qty_back, used, price: i.price, revenue: used !== null && i.price !== null ? Math.round(used * i.price) : null };
    });
  const missing = items
    .filter((i) => i.kind === "eszkoz" && i.qty_out !== null && i.qty_back !== null && i.qty_back < i.qty_out!)
    .map((i) => ({ text: i.text, unit: i.unit, out: i.qty_out!, back: i.qty_back!, missing: i.qty_out! - i.qty_back! }));
  const notBack = items.filter((i) => (i.kind === "eszkoz" || i.kind === "termek") && i.qty_out !== null && i.qty_back === null).length;
  return { sold, expectedRevenue: sold.reduce((s, l) => s + (l.revenue ?? 0), 0), missing, notBack };
}

/** Árak 100 forintra kerekítve (Kitelepülés eljárásrendje, 2. pont). */
export const roundPrice = (n: number) => Math.round(n / 100) * 100;

export interface Lessons {
  jol: string;
  hianyzott: string;
  maskepp: string;
}
export const LESSON_LABELS: Record<keyof Lessons, string> = { jol: "Mi ment jól?", hianyzott: "Mi hiányzott?", maskepp: "Mit kell legközelebb másképp?" };

export function cleanLessons(raw: unknown): Lessons | null {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const t = (k: string) => (typeof s[k] === "string" ? (s[k] as string).trim().slice(0, 4000) : "");
  const l = { jol: t("jol"), hianyzott: t("hianyzott"), maskepp: t("maskepp") };
  return l.jol && l.hianyzott && l.maskepp ? l : null;
}
