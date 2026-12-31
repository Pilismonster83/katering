// 10. ütem: vezetői eszközök – havi belső ellenőrzőlista (eljárásrend 26.6), oktatás (25. fejezet, M13). Tiszta függvények.
import { addDays } from "./time";

/** Az eljárásrend 26.6 pontjának kérdései. */
export const MONTHLY_QUESTIONS = [
  "Minden hűtő és fagyasztó határértéken belül van, a lapok naprakészek",
  "A hűtőkben fent a kész, lent a nyers; minden fedett és címkézett",
  "Nincs lejárt vagy jelöletlen termék",
  "A maghőmérők megvannak, működnek, a havi ellenőrzésük megtörtént",
  "A hőkezelési, lehűtési és melegen tartási naplót vezetik",
  "Minden halszállítmányhoz megvan az okmány; az M6 teljes",
  "A sushi-rizs pH-ját minden főzetnél mérik; a 3 órás szabályt betartják",
  "A saját fagyasztású termékek címkézettek, az M8 naprakész; nincs fagyasztott nyers darált hús",
  "A színkódolt deszkákat és késeket rendeltetésszerűen használják",
  "A kézmosóknál van meleg víz, fertőtlenítő szappan, papírtörlő",
  "Az olajsütő olaja megfelelő, a cserék naplózva",
  "Az allergénmátrix egyezik az étlappal és a tényleges receptekkel",
  "A takarítási lapok, a mosdónapló és a sörcsap-lap naprakész",
  "Kártevőnek nincs nyoma; az utolsó irtás munkalapja megvan",
  "Minden dolgozónak van érvényes alkalmassága és oktatási aláírása",
  "Az előző havi eltérések le vannak zárva",
];

export interface Answer {
  q: string;
  ok: boolean | null;
  note: string | null;
  deviationId?: string | null;
}

/** Beküldött válaszok tisztítása a kérdéslista szerint. Lezáráshoz minden kérdésre válasz kell, eltérésnél leírás. */
export function cleanAnswers(raw: unknown, questions: string[], prev: Answer[] = []): { answers: Answer[]; missing: number; noNote: string[] } {
  const src = Array.isArray(raw) ? raw : [];
  const answers = questions.map((q, i) => {
    const r = src[i] && typeof src[i] === "object" ? (src[i] as Record<string, unknown>) : {};
    const ok = r.ok === true ? true : r.ok === false ? false : null;
    const note = typeof r.note === "string" ? r.note.trim().slice(0, 1000) || null : null;
    return { q, ok, note, deviationId: prev[i]?.q === q ? (prev[i].deviationId ?? null) : null };
  });
  return {
    answers,
    missing: answers.filter((a) => a.ok === null).length,
    noNote: answers.filter((a) => a.ok === false && !a.note).map((a) => a.q),
  };
}

export const TRAINING_KINDS = {
  belepo: "Belépő oktatás",
  allergen: "Allergén-oktatás",
  sushi: "Sushi-oktatás",
  eves: "Éves ismétlő oktatás",
  rendkivuli: "Rendkívüli oktatás",
} as const;
export type TrainingKind = keyof typeof TRAINING_KINDS;

/** Az M13 megismerési nyilatkozat szövege; a változat az elfogadással együtt tárolódik. */
export const STATEMENT_VERSION = "M13/2026-12";
export const STATEMENT_TEXT =
  "Kijelentem, hogy a Kiskopár Bisztró HACCP eljárásrendjét megismertem, a munkakörömre vonatkozó szabályokról oktatást kaptam, azokat megértettem és betartom. Tudomásul veszem, hogy fertőző betegség tüneteit a munka megkezdése előtt be kell jelentenem, és hogy a kritikus pontok mérését és naplózását a műveletet végző személyként nekem kell elvégeznem.";

export interface PersonTraining {
  kind: TrainingKind;
  day: string;
  accepted: boolean;
}

/**
 * Egy dolgozó oktatási hiányai (25. fejezet): belépő oktatás és allergén-oktatás mindenkinek, sushi-oktatás a sushi-felelősnek,
 * évente ismétlő oktatás (az utolsó belépő vagy éves óta 365 nap), és minden alkalomnál elfogadott nyilatkozat.
 */
export function trainingGaps(list: PersonTraining[], opts: { sushi: boolean }, today: string): string[] {
  const out: string[] = [];
  const last = (kinds: TrainingKind[]) =>
    list
      .filter((t) => kinds.includes(t.kind) && t.day <= today)
      .map((t) => t.day)
      .sort()
      .pop() ?? null;
  if (!last(["belepo"])) out.push("Belépő oktatás hiányzik");
  if (!last(["allergen"])) out.push("Allergén-oktatás hiányzik");
  if (opts.sushi && !last(["sushi"])) out.push("Sushi-oktatás hiányzik");
  const yearly = last(["belepo", "eves"]);
  if (yearly && yearly < addDays(today, -365)) out.push("Éves ismétlő oktatás esedékes");
  const unaccepted = list.filter((t) => !t.accepted).length;
  if (unaccepted) out.push(`${unaccepted} nyilatkozat nincs elfogadva`);
  return out;
}

/** A havi ellenőrzés időszaka (ÉÉÉÉ-HH) és az előző hónap. */
export const periodOf = (day: string) => day.slice(0, 7);
export function prevPeriod(p: string) {
  const [y, m] = p.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
