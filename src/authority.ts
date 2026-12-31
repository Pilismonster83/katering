// Hatósági ellenőrzések és dokumentumtár (specifikáció 4.8): lépések, iratfajták, érvényesség. Tiszta függvények, tesztelhetők.
import { addDays } from "./time";

/** Az általános lépések: minden hatóságnál ezek jönnek először. */
export const GENERAL_STEPS = [
  "Fogadd udvariasan; kérd el és jegyezd fel az ellenőr nevét, igazolványát és megbízólevelét.",
  "Azonnal értesítsd a vezetőt (lent a gombbal: üzenet megy az üzletvezetőnek és az ügyvezetőnek).",
  "Azt mutasd be, amit kérnek; arról nyilatkozz, amit biztosan tudsz.",
  "A jegyzőkönyvet olvasd el, kérj belőle másolatot; észrevételt tehetsz bele.",
  "Az ellenőrzést rögzítsd az alkalmazásban: hatóság, ellenőr, időpont, mit kértek, megállapítások, határidők.",
];

export const COMPANY_KINDS = {
  mukodesi: "Működési igazolás",
  felir: "FELIR-visszaigazolás",
  haccp: "HACCP eljárásrend",
  kartevoirtas: "Kártevőirtás: szerződés, munkalap",
  hulladek_olaj: "Hulladék- és olajszállítás",
  penztargep: "Pénztárgép iratai",
  tuzvedelem: "Tűzvédelmi szabályzat",
  munkavedelem: "Munkavédelem, kockázatértékelés",
  felulvizsgalat: "Felülvizsgálati jegyzőkönyv",
  biztonsagi_adatlap: "Vegyszer biztonsági adatlap",
  biztositas: "Biztosítás",
  egyeb: "Egyéb céges irat",
} as const;

export const EMPLOYEE_KINDS = {
  munkaszerzodes: "Munkaszerződés",
  bejelentes: "Bejelentés igazolása",
  egeszsegugyi: "Egészségügyi alkalmasság",
  oktatas: "Oktatási igazolás",
  egyeb_dolgozoi: "Egyéb dolgozói irat",
} as const;

export type Scope = "ceges" | "dolgozoi";
export const kindLabel = (k: string) => (COMPANY_KINDS as Record<string, string>)[k] ?? (EMPLOYEE_KINDS as Record<string, string>)[k] ?? k;
export const scopeOfKind = (k: string): Scope | null => (k in COMPANY_KINDS ? "ceges" : k in EMPLOYEE_KINDS ? "dolgozoi" : null);

export const ACCESS_ACTIONS = { megnyitas: "megnyitás", letoltes: "letöltés", nyomtatas: "nyomtatás", bemutatas: "bemutatás" } as const;
export type AccessAction = keyof typeof ACCESS_ACTIONS;

/** Érvényesség: lejárt, hamarosan lejár (a megadott napon belül), vagy rendben / nincs megadva. */
export function validity(validUntil: string | null, today: string, leadDays: number): "lejart" | "hamarosan" | "ervenyes" | null {
  if (!validUntil) return null;
  if (validUntil < today) return "lejart";
  if (validUntil <= addDays(today, leadDays)) return "hamarosan";
  return "ervenyes";
}

/** Lejárati emlékeztető lépcsői (nap a lejáratig): az első belépéskor, 7 nappal előtte, a lejárat napján. */
export function reminderStage(validUntil: string | null, today: string, leadDays: number): "elore" | "het" | "lejar" | null {
  if (!validUntil) return null;
  if (validUntil <= today) return "lejar";
  if (validUntil <= addDays(today, 7)) return "het";
  if (validUntil <= addDays(today, leadDays)) return "elore";
  return null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export interface DocInput {
  scope: Scope;
  ownerUserId: string | null;
  kind: string;
  title: string;
  validUntil: string | null;
  authorities: string[];
  shiftVisible: boolean;
  note: string | null;
}

/** Irat adatainak ellenőrzése. A fajta dönti el, céges vagy dolgozói. */
export function cleanDoc(raw: unknown): { doc: DocInput } | { error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = str(r.kind, 40);
  const scope = scopeOfKind(kind);
  if (!scope) return { error: "Válaszd ki az irat fajtáját." };
  const title = str(r.title, 160) || kindLabel(kind);
  const validUntil = str(r.validUntil, 10);
  if (validUntil && !DAY.test(validUntil)) return { error: "Az érvényesség vége érvénytelen dátum." };
  const ownerUserId = scope === "dolgozoi" ? str(r.ownerUserId, 80) : "";
  if (scope === "dolgozoi" && !ownerUserId) return { error: "Válaszd ki, melyik dolgozó irata." };
  const authorities = Array.isArray(r.authorities) ? [...new Set(r.authorities.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 80)))].slice(0, 20) : [];
  return {
    doc: {
      scope,
      ownerUserId: ownerUserId || null,
      kind,
      title,
      validUntil: validUntil || null,
      authorities,
      // Dolgozói irat soha nem „műszakban bemutatható”: csak a dolgozó maga mutathatja be.
      shiftVisible: scope === "ceges" && r.shiftVisible === true,
      note: str(r.note, 2000) || null,
    },
  };
}

export interface TaskInput {
  text: string;
  dueDay: string;
  ownerId: string | null;
}

/** Ellenőrzés adatai és a határidős teendők. */
export function cleanInspection(raw: unknown): { insp: { authorityId: string | null; inspector: string; inspectorDoc: string | null; startedAt: string; requested: string | null; findings: string | null; note: string | null; tasks: TaskInput[] } } | { error: string } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const inspector = str(r.inspector, 160);
  if (!inspector) return { error: "Add meg az ellenőr nevét." };
  const startedAt = str(r.startedAt, 40);
  const t = Date.parse(startedAt);
  if (!startedAt || Number.isNaN(t)) return { error: "Add meg az ellenőrzés időpontját." };
  const tasks: TaskInput[] = [];
  for (const x of Array.isArray(r.tasks) ? r.tasks.slice(0, 20) : []) {
    const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const text = str(o.text, 300);
    const dueDay = str(o.dueDay, 10);
    if (!text && !dueDay) continue;
    if (!text) return { error: "A határidős teendőnél írd le, mi a teendő." };
    if (!DAY.test(dueDay)) return { error: `Add meg a határidőt: ${text}` };
    tasks.push({ text, dueDay, ownerId: str(o.ownerId, 80) || null });
  }
  return {
    insp: {
      authorityId: str(r.authorityId, 80) || null,
      inspector,
      inspectorDoc: str(r.inspectorDoc, 200) || null,
      startedAt: new Date(t).toISOString(),
      requested: str(r.requested, 4000) || null,
      findings: str(r.findings, 4000) || null,
      note: str(r.note, 2000) || null,
      tasks,
    },
  };
}
