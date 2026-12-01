// A többi HACCP-napló (specifikáció 4.1, eljárásrend 9. fejezet és M4–M10, M12): naplótípusonkénti mezők,
// határértékek, teendők és időzítők. Tiszta függvények, hogy tesztelhetők legyenek; az adatbázis a routes/haccp.ts-ben.
import { localParts } from "./time";

export const LOG_KINDS = ["hokezeles", "lehutes", "halatvetel", "halbontas", "sushirizs", "fagyasztas", "olajcsere", "etelminta", "homero", "aruatvetel"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export type LogStatus = "megfelelo" | "elteres" | "selejt";
export type DueKind = "meres" | "ujrameres" | "lejarat" | "megsemmisites";

export type FieldType = "text" | "textarea" | "number" | "bool" | "select" | "datetime" | "date" | "freezer" | "fish" | "photos";
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: Record<string, string>;
  required?: boolean;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  showIf?: { key: string; value: unknown; not?: boolean };
  /** A bool mező alapértéke. */
  default?: unknown;
}

export interface LogDef {
  kind: LogKind;
  title: string;
  /** A papíros nyomtatvány jele és a kritikus pont. */
  form: string;
  /** Ki rögzítheti: a konyhai műszak (szakács) vagy bárki, aki műszakban van. Admin mindig. */
  area: "konyha" | "barki";
  /** Rövid szabály a képernyő tetején. */
  rule: string;
  /** Az esemény idejének felirata (mindegyik naplónál van; utólag 48 órán belül megadható). */
  timeLabel: string;
  /** Melyik mező adja a bejegyzés megnevezését a listában. */
  titleKey: string;
  fields: FieldDef[];
  followup?: { title: string; button: string; fields: FieldDef[] };
}

const YES_NO = { igen: "Igen", nem: "Nem" };

export const LOG_DEFS: Record<LogKind, LogDef> = {
  hokezeles: {
    kind: "hokezeles",
    title: "Hőkezelés, újramelegítés, melegen tartás",
    form: "M4 · CCP 2, CCP 4",
    area: "konyha",
    rule: "Maghőmérő a legvastagabb ponton. Sütés, főzés, újramelegítés: legalább 75 °C (vagy 72 °C 2 percig). Melegen tartás: legalább 63 °C, óránként mérve.",
    timeLabel: "Mérés ideje",
    titleKey: "etel",
    fields: [
      { key: "etel", label: "Étel", type: "text", required: true },
      { key: "muvelet", label: "Művelet", type: "select", required: true, options: { sutes: "Sütés, főzés", ujramelegites: "Újramelegítés", melegen_tartas: "Melegen tartás" } },
      { key: "mert_c", label: "Mért maghőmérséklet", type: "number", unit: "°C", min: -10, max: 250, step: 0.1, required: true },
      { key: "tartva_72", label: "72 °C-on legalább 2 percig tartottam", type: "bool", showIf: { key: "muvelet", value: "melegen_tartas", not: true } },
    ],
    followup: {
      title: "A melegen tartás vége",
      button: "Melegen tartás vége",
      fields: [
        { key: "vege", label: "Mi lett az étellel?", type: "select", required: true, options: { kiadva: "Elfogyott, kiadtuk", selejt: "Selejtezve" } },
        { key: "megjegyzes", label: "Megjegyzés", type: "text" },
      ],
    },
  },
  lehutes: {
    kind: "lehutes",
    title: "Lehűtés",
    form: "M5 · CCP 3",
    area: "konyha",
    rule: "A hűtést a főzés végétől 30 percen belül kezdd el; a főzés végétől 2 órán belül 10 °C alá kell hűlnie. Az alkalmazás szól, amikor a 2 órás mérés esedékes.",
    timeLabel: "Hűtés kezdete",
    titleKey: "etel",
    fields: [
      { key: "etel", label: "Étel", type: "text", required: true },
      { key: "mennyiseg", label: "Mennyiség", type: "text", hint: "pl. 6 l, 2 GN-tálca" },
      { key: "fozes_vege", label: "Főzés vége", type: "datetime", required: true },
    ],
    followup: {
      title: "2 órás mérés",
      button: "2 órás mérés rögzítése",
      fields: [
        { key: "mert_c", label: "Mért maghőmérséklet", type: "number", unit: "°C", min: -10, max: 100, step: 0.1, required: true },
        { key: "ido", label: "Mérés ideje", type: "datetime", required: true },
      ],
    },
  },
  halatvetel: {
    kind: "halatvetel",
    title: "Halátvétel (nyersen felhasznált hal)",
    form: "M6 · CCP 5",
    area: "konyha",
    rule: "Friss hal legfeljebb +2 °C, fagyasztott legfeljebb −15 °C. Okmány nélkül a hal nyersen nem adható: visszaküldjük, vagy csak átsütve (≥ 75 °C) használjuk.",
    timeLabel: "Átvétel ideje",
    titleKey: "hal",
    fields: [
      { key: "hal", label: "Hal", type: "text", required: true, hint: "pl. lazac, tonhal" },
      { key: "mennyiseg", label: "Mennyiség", type: "text", required: true },
      { key: "beszallito", label: "Beszállító", type: "text", required: true },
      { key: "bizonylat", label: "Szállítólevél vagy számla száma", type: "text" },
      { key: "allapot", label: "Hogyan érkezett?", type: "select", required: true, options: { friss: "Frissen, hűtve", fagyasztott: "Fagyasztva" } },
      {
        key: "okmany",
        label: "Okmány",
        type: "select",
        required: true,
        options: { F: "F – fagyasztás igazolása (−20 °C / 24 óra vagy −35 °C / 15 óra)", T: "T – tenyésztett, nyers fogyasztásra alkalmas", nincs: "Nincs okmány" },
      },
      { key: "foto", label: "Fénykép az okmányról", type: "photos", showIf: { key: "okmany", value: "nincs", not: true }, required: true },
      { key: "mert_c", label: "Mért hőmérséklet", type: "number", unit: "°C", min: -40, max: 30, step: 0.1, required: true },
      { key: "erzekszervi", label: "Érzékszervileg rendben? (szag, szín, állag)", type: "select", required: true, options: YES_NO },
      { key: "lejarat", label: "Lejárat", type: "date", required: true },
    ],
  },
  halbontas: {
    kind: "halbontas",
    title: "Hal felbontása, felengedése",
    form: "M6 · CCP 5",
    area: "konyha",
    rule: "A friss hal a felbontástól, a fagyasztott a felengedéstől számított 24 óráig mehet nyersen. Ami ezen túl marad: a lejáraton belül csak átsütve, különben selejt.",
    timeLabel: "Felbontás vagy felengedés ideje",
    titleKey: "hal",
    fields: [
      { key: "tetel", label: "Melyik átvett tétel?", type: "fish", hint: "Az elmúlt két hét halátvételei közül" },
      { key: "hal", label: "Hal", type: "text", required: true },
      { key: "esemeny", label: "Mi történt?", type: "select", required: true, options: { felbontas: "Felbontottam (friss)", felengedes: "Felengedtem (fagyasztott)" } },
    ],
    followup: {
      title: "A maradék sorsa",
      button: "Maradék sorsa",
      fields: [
        { key: "sors", label: "Mi lett a maradékkal?", type: "select", required: true, options: { elfogyott: "Elfogyott", atsutve: "Átsütve felhasználjuk", selejt: "Selejtezve" } },
        { key: "mennyiseg", label: "Mennyiség", type: "text" },
      ],
    },
  },
  sushirizs: {
    kind: "sushirizs",
    title: "Sushi-rizs",
    form: "M7 · CCP 6",
    area: "konyha",
    rule: "A kihűlt, ecetezett rizs pH-ja legfeljebb 4,6. A rizs a savanyítástól 3 óráig használható; utána kuka, hűtőbe nem tesszük.",
    timeLabel: "Savanyítás ideje",
    titleKey: "fozet_kg",
    fields: [
      { key: "fozet_kg", label: "Főzet", type: "number", unit: "kg rizs", min: 0.1, max: 50, step: 0.1, required: true },
      { key: "ph", label: "Mért pH", type: "number", min: 0, max: 14, step: 0.1, required: true },
    ],
    followup: {
      title: "Maradék",
      button: "Maradék rögzítése",
      fields: [
        { key: "sors", label: "Mi lett a rizzsel?", type: "select", required: true, options: { elfogyott: "Elfogyott", kidobva: "A maradékot kidobtam" } },
        { key: "mennyiseg", label: "Kidobott mennyiség", type: "text", showIf: { key: "sors", value: "kidobva" } },
      ],
    },
  },
  fagyasztas: {
    kind: "fagyasztas",
    title: "Saját fagyasztás",
    form: "M8",
    area: "konyha",
    rule: "Csak e célra frissen készített terméket fagyasztunk, adagolva, csomagolva, címkézve. Nyers darált hús és felengedett áru nem fagyasztható.",
    timeLabel: "Fagyasztás ideje",
    titleKey: "termek",
    fields: [
      { key: "termek", label: "Termék", type: "text", required: true },
      { key: "tipus", label: "Fajta", type: "select", required: true, options: { pelmenyi: "Pelmenyi, cseburek", buci: "Buci, pékáru", sutemeny: "Sütemény krém nélkül", alaple: "Alaplé, főtt alap", egyeb: "Egyéb" } },
      { key: "mennyiseg", label: "Mennyiség, adag", type: "text", required: true },
      { key: "fagyaszto", label: "Fagyasztó", type: "freezer", required: true },
      { key: "lejarat", label: "Lejárat", type: "date", showIf: { key: "tipus", value: "egyeb" }, required: true, hint: "A felsorolt fajtáknál magától 1 hónap." },
      { key: "cimke", label: "Felcímkéztem (megnevezés, fagyasztás dátuma, lejárat, készítő)", type: "bool", default: true },
      { key: "nem_tiltott", label: "Nem nyers darált hús, nem felengedett és nem melegen tartott vagy visszajött étel", type: "bool", required: true },
    ],
  },
  olajcsere: {
    kind: "olajcsere",
    title: "Sütőolaj-csere",
    form: "M9",
    area: "konyha",
    rule: "Cseréld az olajat, ha sötét, sűrű, habzik, füstöl vagy kesernyés a szaga. Hőfok legfeljebb 175 °C, szűrés naponta. Régi olajat nem frissítünk fel újjal.",
    timeLabel: "Csere ideje",
    titleKey: "olajsuto",
    fields: [
      { key: "olajsuto", label: "Olajsütő", type: "text", required: true, hint: "pl. O1" },
      { key: "ok", label: "Miért?", type: "select", required: true, options: { sotet: "Sötét, sűrű", hab: "Habzik", fust: "Füstöl", szag: "Szaga, íze rossz", tervezett: "Tervezett csere" } },
      { key: "uj_olaj", label: "Új olaj fajtája, mennyisége", type: "text", required: true },
      { key: "kitakaritva", label: "A sütőt kitakarítottam", type: "bool", default: true },
    ],
  },
  etelminta: {
    kind: "etelminta",
    title: "Ételminta",
    form: "M12",
    area: "konyha",
    rule: "29 adag fölötti főzetből: legalább 100 g, az utolsó adagból, a tálalás végén, zárt edénybe. 72 óráig 0–5 °C-on őrizzük, utána megsemmisítjük. Az alkalmazás szól.",
    timeLabel: "Mintavétel ideje",
    titleKey: "etel",
    fields: [
      { key: "alkalom", label: "Rendezvény vagy alkalom", type: "text" },
      { key: "etel", label: "Étel", type: "text", required: true },
      { key: "adag", label: "Adagszám", type: "number", min: 1, max: 5000, step: 1, required: true },
    ],
    followup: {
      title: "Megsemmisítés",
      button: "Megsemmisítettem",
      fields: [{ key: "megjegyzes", label: "Megjegyzés", type: "text" }],
    },
  },
  homero: {
    kind: "homero",
    title: "Hőmérő-ellenőrzés",
    form: "M10",
    area: "konyha",
    rule: "Havonta: a maghőmérő szondáját jeges vízbe mártod (zúzott jég, kevés víz, 2 perc keverés után). Megfelel, ha 0 °C ± 1 °C-ot mutat.",
    timeLabel: "Ellenőrzés ideje",
    titleKey: "homero",
    fields: [
      { key: "homero", label: "Hőmérő", type: "text", required: true, hint: "pl. konyhai maghőmérő, sushi-pult maghőmérő" },
      { key: "mert_c", label: "Jeges vízben mért érték", type: "number", unit: "°C", min: -20, max: 20, step: 0.1, required: true },
    ],
  },
  aruatvetel: {
    kind: "aruatvetel",
    title: "Áruátvétel",
    form: "11. fejezet",
    area: "barki",
    rule: "Hűtött áru legfeljebb +5 °C, friss hús +7 °C, baromfi és előkészített hús +4 °C, darált hús és friss hal +2 °C, fagyasztott −15 °C (két csomag közé tett maghőmérővel). Okmány nélküli, sérült, lejárt, nem megfelelő hőfokú árut nem veszünk át.",
    timeLabel: "Átvétel ideje",
    titleKey: "beszallito",
    fields: [
      { key: "beszallito", label: "Beszállító", type: "text", required: true },
      { key: "bizonylat", label: "Szállítólevél vagy számla száma", type: "text" },
      { key: "aru", label: "Áru", type: "text", hint: "röviden, pl. hús, tejtermék, zöldség" },
      { key: "jelleg", label: "Hőmérséklet szerint", type: "select", required: true, options: {
          hutott: "Hűtött áru általában (tejtermék, felvágott, kész saláta) · ≤ 5 °C",
          friss_hus: "Friss hús · ≤ 7 °C",
          baromfi: "Baromfi, előkészített hús (húspogácsa) · ≤ 4 °C",
          daralt_hal: "Darált hús, friss hal · ≤ 2 °C",
          fagyasztott: "Fagyasztott áru · ≤ −15 °C, kemény",
          szaraz: "Száraz, nem hűtött",
        } },
      { key: "mert_c", label: "Mért hőmérséklet", type: "number", unit: "°C", min: -40, max: 40, step: 0.1, showIf: { key: "jelleg", value: "szaraz", not: true }, required: true },
      { key: "foto", label: "Fénykép a szállítólevélről", type: "photos" },
      { key: "megfelelt", label: "Megfelelt? (csomagolás, lejárat, minőség)", type: "select", required: true, options: YES_NO },
    ],
  },
};

/** Áruátvétel: átvehető legmagasabb hőmérséklet (HACCP-ER-01, 11. fejezet). */
export const RECEIPT_LIMITS: Record<string, { label: string; max: number }> = {
  hutott: { label: "Hűtött áru", max: 5 },
  friss_hus: { label: "Friss hús", max: 7 },
  baromfi: { label: "Baromfi, előkészített hús", max: 4 },
  daralt_hal: { label: "Darált hús, friss hal", max: 2 },
  fagyasztott: { label: "Fagyasztott áru", max: -15 },
};

const H = 3600_000;
const fmt = (n: number) => n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });

function shows(f: FieldDef, src: Record<string, unknown>): boolean {
  if (!f.showIf) return true;
  const eq = src[f.showIf.key] === f.showIf.value;
  return f.showIf.not ? !eq : eq;
}

/** A beküldött mezők tisztítása a definíció szerint. A fénykép és a hal-tétel külön kezelődik (csak jelölő). */
export function cleanData(fields: FieldDef[], raw: unknown): { data: Record<string, unknown>; missing: string[]; invalid: string[] } {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data: Record<string, unknown> = {};
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const f of fields) {
    if (f.type === "photos" || !shows(f, { ...src, ...data })) continue;
    const v = src[f.key];
    let out: unknown = null;
    if (f.type === "bool") out = v === true || v === "true" || v === "on";
    else if (f.type === "number") {
      if (v !== null && v !== undefined && v !== "") {
        const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
        if (!Number.isFinite(n) || (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) invalid.push(f.label);
        else out = n;
      }
    } else if (f.type === "select") out = typeof v === "string" && f.options && v in f.options ? v : null;
    else if (f.type === "datetime") {
      if (typeof v === "string" && v) {
        const t = new Date(v);
        if (Number.isNaN(t.getTime())) invalid.push(f.label);
        else out = t.toISOString();
      }
    } else if (f.type === "date") {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) out = v;
      else if (v) invalid.push(f.label);
    } else out = typeof v === "string" ? v.trim().slice(0, 300) || null : null;
    if (f.required && (out === null || out === "" || (f.type === "bool" && out === false))) {
      if (!invalid.includes(f.label)) missing.push(f.label);
    }
    if (out !== null) data[f.key] = out;
  }
  return { data, missing, invalid };
}

export interface LogEvaluation {
  status: LogStatus;
  /** Röviden, mi a hiba (a listában és az eltérés címében). */
  problems: string[];
  /** Mit tegyen a dolgozó (a 9. fejezet helyesbítő tevékenysége). */
  guidance: string | null;
  /** Halátvétel: nyersen adható-e. */
  rawOk: boolean | null;
  /** Felhasználható eddig / lejárat (ISO időpont vagy ÉÉÉÉ-HH-NN nap). */
  useBy: string | null;
  /** Utólagos lépésre vár-e, és mikor kell szólni. */
  pending: boolean;
  dueAt: string | null;
  dueKind: DueKind | null;
  /** Rövid kiemelés a dolgozónak (pl. „Nyersen nem adható”). */
  notice: string | null;
}

export interface EvalContext {
  tz: string;
  /** Hal felbontásánál a kiválasztott átvételi tétel. */
  fish?: { rawOk: boolean | null; useBy: string | null; title: string } | null;
}

/** Saját fagyasztás eltarthatósága fajtánként, hónapban (eljárásrend 16. fejezet). */
export const FREEZE_MONTHS: Record<string, number> = { pelmenyi: 1, buci: 1, sutemeny: 1, alaple: 1 };

export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

function base(): LogEvaluation {
  return { status: "megfelelo", problems: [], guidance: null, rawOk: null, useBy: null, pending: false, dueAt: null, dueKind: null, notice: null };
}

/** Egy bejegyzés értékelése a határértékek szerint. `at` az esemény ideje. */
export function evaluateLog(kind: LogKind, d: Record<string, unknown>, at: Date, ctx: EvalContext): LogEvaluation {
  const r = base();
  const num = (k: string) => (typeof d[k] === "number" ? (d[k] as number) : NaN);
  switch (kind) {
    case "hokezeles": {
      const c = num("mert_c");
      if (d.muvelet === "melegen_tartas") {
        r.pending = true;
        r.dueAt = new Date(at.getTime() + H).toISOString();
        r.dueKind = "ujrameres";
        if (c < 63) {
          r.status = "elteres";
          r.problems.push(`Melegen tartás 63 °C alatt: ${fmt(c)} °C`);
          r.guidance =
            "Ha biztosan 1 óránál rövidebb ideje van 63 °C alatt: egyszer újramelegíthető 75 °C-ra (rögzítsd újramelegítésként). Ha nem tudható, mióta, vagy 3 órán túl: selejt. A nap végén megmaradt, melegen tartott ételt nem hűtjük vissza.";
        }
      } else {
        const ok = c >= 75 || (c >= 72 && d.tartva_72 === true);
        if (!ok) {
          r.status = "elteres";
          r.problems.push(`Maghőmérséklet 75 °C alatt: ${fmt(c)} °C`);
          r.guidance = "Süsd vagy főzd tovább, amíg el nem éri a 75 °C-ot, és mérd újra (új bejegyzés). Ha az étel így már nem adható ki: selejt. Visszatérő alulsütésnél szólj a konyhafelelősnek.";
        }
      }
      return r;
    }
    case "lehutes": {
      const end = Date.parse(String(d.fozes_vege ?? ""));
      if (!Number.isFinite(end)) return r;
      const startDelay = (at.getTime() - end) / 60_000;
      if (startDelay > 30) {
        r.status = "elteres";
        r.problems.push(`A hűtés a főzés vége után ${Math.round(startDelay)} perccel indult (legfeljebb 30 perc)`);
        r.guidance = "Legközelebb a főzés végétől 30 percen belül kezdd a hűtést: kisebb adag, laposabb edény, több jég. A 2 órás mérést így is rögzítsd.";
      }
      if (startDelay < -5) {
        r.status = "elteres";
        r.problems.push("A hűtés kezdete korábbi, mint a főzés vége");
      }
      r.pending = true;
      r.dueAt = new Date(end + 2 * H).toISOString();
      r.dueKind = "meres";
      return r;
    }
    case "halatvetel": {
      const c = num("mert_c");
      const frozen = d.allapot === "fagyasztott";
      const limit = frozen ? -15 : 2;
      if (c > limit) {
        r.status = "elteres";
        r.problems.push(`${frozen ? "Fagyasztott" : "Friss"} hal ${fmt(c)} °C (legfeljebb ${fmt(limit)} °C)`);
      }
      if (d.erzekszervi === "nem") {
        r.status = "elteres";
        r.problems.push("Érzékszervileg nem megfelelő");
      }
      if (typeof d.lejarat === "string" && d.lejarat < localParts(at, ctx.tz).day) {
        r.status = "elteres";
        r.problems.push("A hal lejárt");
      }
      if (r.status !== "megfelelo") r.guidance = "Meleg, kellemetlen szagú, nyálkás, elszíneződött vagy lejárt hal: visszautasítjuk vagy selejt. Írd be, mi történt vele.";
      r.rawOk = r.status === "megfelelo" && (d.okmany === "F" || d.okmany === "T");
      if (r.status === "megfelelo" && !r.rawOk) r.notice = "Nyersen nem adható: nincs okmány. Visszaküldjük, vagy csak átsütve (≥ 75 °C) használjuk.";
      else if (r.rawOk) r.notice = "Nyersen adható. Felbontáskor vagy felengedéskor rögzítsd a „Hal felbontása” naplóban.";
      r.useBy = typeof d.lejarat === "string" ? d.lejarat : null;
      return r;
    }
    case "halbontas": {
      r.useBy = new Date(at.getTime() + 24 * H).toISOString();
      r.pending = true;
      r.dueAt = r.useBy;
      r.dueKind = "lejarat";
      if (ctx.fish && ctx.fish.rawOk === false) {
        r.notice = "Ez a tétel nyersen nem adható (nincs okmány vagy nem felelt meg az átvételkor): csak átsütve használható.";
      }
      return r;
    }
    case "sushirizs": {
      const ph = num("ph");
      if (ph > 4.6) {
        r.status = "elteres";
        r.problems.push(`pH ${fmt(ph)} (legfeljebb 4,6)`);
        r.guidance = "Adj hozzá még sushi-ecetet, forgasd át alaposan, és mérd újra: az új értéket új bejegyzésként rögzítsd. Ha rendszeresen magas, szólj a sushi-felelősnek.";
        return r;
      }
      r.useBy = new Date(at.getTime() + 3 * H).toISOString();
      r.pending = true;
      r.dueAt = r.useBy;
      r.dueKind = "lejarat";
      return r;
    }
    case "fagyasztas": {
      const day = localParts(at, ctx.tz).day;
      const months = FREEZE_MONTHS[String(d.tipus)];
      r.useBy = months ? addMonths(day, months) : typeof d.lejarat === "string" ? d.lejarat : null;
      if (d.cimke !== true) {
        r.status = "elteres";
        r.problems.push("Nincs felcímkézve");
        r.guidance = "Címkézd fel: megnevezés, a fagyasztás dátuma, a lejárat és a készítő neve.";
      }
      return r;
    }
    case "etelminta": {
      r.useBy = new Date(at.getTime() + 72 * H).toISOString();
      r.pending = true;
      r.dueAt = r.useBy;
      r.dueKind = "megsemmisites";
      if (num("adag") <= 29) r.notice = "Ételmintát 29 adag fölött kötelező venni; ennél kevesebbnél is megőrizzük 72 óráig.";
      return r;
    }
    case "homero": {
      const c = num("mert_c");
      if (Math.abs(c) > 1) {
        r.status = "elteres";
        r.problems.push(`A hőmérő jeges vízben ${fmt(c)} °C-ot mutat (0 ± 1 °C)`);
        r.guidance = "Állítsd be vagy cseréld a hőmérőt; addig nem használható. Írd be, melyik hőmérőt használjátok helyette.";
      }
      return r;
    }
    case "aruatvetel": {
      const c = num("mert_c");
      const lim = RECEIPT_LIMITS[String(d.jelleg)];
      if (lim && c > lim.max) {
        r.status = "elteres";
        r.problems.push(`${lim.label} ${fmt(c)} °C (legfeljebb ${fmt(lim.max).replace("-", "−")} °C)`);
      }
      if (d.megfelelt === "nem") {
        r.status = "elteres";
        r.problems.push("Az áru nem felelt meg");
      }
      if (r.status !== "megfelelo") r.guidance = "Nem megfelelő árut nem veszünk át: visszaküldjük, és a szállítólevélre ráírjuk. Írd be, mi történt.";
      return r;
    }
    case "olajcsere":
      return r;
  }
}

export interface FollowupEvaluation {
  status: LogStatus;
  problems: string[];
  guidance: string | null;
  useBy?: string | null;
}

/** Az utólagos lépés értékelése (lehűtés 2 órás mérése; a többinél csak rögzítés). */
export function evaluateFollowup(kind: LogKind, d: Record<string, unknown>, f: Record<string, unknown>): FollowupEvaluation {
  const r: FollowupEvaluation = { status: "megfelelo", problems: [], guidance: null };
  if (kind === "lehutes") {
    const end = Date.parse(String(d.fozes_vege ?? ""));
    const at = Date.parse(String(f.ido ?? ""));
    const c = typeof f.mert_c === "number" ? f.mert_c : NaN;
    const sinceEnd = (at - end) / H;
    if (c >= 10) {
      // 3 órán belül még újraforralható és aznap kiadható; utána selejt (CCP 3).
      r.status = sinceEnd < 3 ? "elteres" : "selejt";
      r.problems.push(`2 órás mérés: ${fmt(c)} °C (10 °C alatt kell lennie)`);
      r.guidance =
        r.status === "elteres"
          ? "A főzés vége óta még nem telt el 3 óra: azonnal forrald újra, és aznap add ki vagy tartsd melegen. Ha ez nem megoldható: selejt. Legközelebb kisebb adag, laposabb edény, több jég."
          : "A főzés vége óta 3 óránál több telt el: az étel selejt. Legközelebb kisebb adag, laposabb edény, több jég.";
    } else {
      if (sinceEnd > 2.5) {
        r.status = "elteres";
        r.problems.push(`A 2 órás mérés késve, a főzés vége után ${fmt(Math.round(sinceEnd * 10) / 10)} órával történt`);
        r.guidance = "Nem igazolható, hogy 2 órán belül 10 °C alá hűlt. Ha a hűtés rendben volt, írd be; különben az étel selejt.";
      }
      r.useBy = Number.isFinite(end) ? new Date(end + 48 * H).toISOString() : null;
    }
  }
  return r;
}

/** A bejegyzés rövid megnevezése a listában. */
export function logTitle(kind: LogKind, d: Record<string, unknown>): string {
  if (kind === "sushirizs") return `${fmt(Number(d.fozet_kg))} kg rizs`;
  const v = d[LOG_DEFS[kind].titleKey];
  return String(v ?? LOG_DEFS[kind].title).slice(0, 120);
}

/** Olvasható mező–érték párok (backoffice, PDF). */
export function dataText(fields: FieldDef[], d: Record<string, unknown>, tz: string): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const f of fields) {
    const v = d[f.key];
    if (v === undefined || v === null || f.type === "photos" || f.type === "fish") continue;
    let s: string;
    if (f.type === "bool") s = v ? "igen" : "nem";
    else if (f.type === "select") s = f.options?.[String(v)] ?? String(v);
    else if (f.type === "number") s = `${fmt(Number(v))}${f.unit ? " " + f.unit : ""}`;
    else if (f.type === "datetime") {
      const p = localParts(new Date(String(v)), tz);
      s = `${p.day} ${p.time}`;
    } else s = String(v);
    out.push({ label: f.label.replace(/\?$/, ""), value: s });
  }
  return out;
}

/** Hány napja volt az utolsó hőmérő-ellenőrzés: havonta esedékes (M10). */
export function thermometerDue(lastAt: string | null, now: Date): { due: boolean; days: number | null } {
  if (!lastAt) return { due: true, days: null };
  const days = Math.floor((now.getTime() - Date.parse(lastAt)) / (24 * H));
  return { due: days >= 31, days };
}

