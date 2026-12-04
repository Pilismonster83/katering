// Fejlesztési kérések (Ákos kérése, 2026-12-04, az MTB ONE kérés-kártyáinak mintájára): állapotok, modulok, szabályok.

export const STATUSES = {
  bekuldve: "Beküldve",
  elfogadva: "Elfogadva",
  folyamatban: "Folyamatban",
  kesz: "Kész",
  elutasitva: "Elutasítva",
} as const;
export type Status = keyof typeof STATUSES;
export const OPEN_STATUSES: Status[] = ["bekuldve", "elfogadva", "folyamatban"];

export const PRIORITIES = { 1: "Sürgős", 2: "Normál", 3: "Ráér" } as const;

/** Melyik részét érinti a kérés (a Katering menüi szerint). */
export const MODULES = {
  mai: "Mai teendők, mérés",
  haccp: "HACCP-naplók",
  naplo: "E-napló, jelentések",
  selejt: "Selejtezés",
  beosztas: "Beosztás, vállalás, csere",
  kassza: "Kassza, kasszazárás",
  rendezveny: "Rendezvények",
  tudastar: "Tudástár, allergének",
  hatosag: "Hatóság, iratok, oktatás",
  arres: "Árrés-figyelő",
  valtozasfigyelo: "Jogszabályfigyelő",
  ertesites: "Értesítések",
  fiok: "Belépés, fiók",
  backoffice: "Backoffice egyéb",
  egyeb: "Egyéb, új ötlet",
} as const;
export type Module = keyof typeof MODULES;

export function isStatus(s: unknown): s is Status {
  return typeof s === "string" && s in STATUSES;
}
export function isModule(s: unknown): s is Module {
  return typeof s === "string" && s in MODULES;
}
export function isOpen(s: Status): boolean {
  return OPEN_STATUSES.includes(s);
}

/** A szerző a saját kérését addig szerkesztheti, amíg az admin el nem fogadta (utána hozzászólással pontosít). */
export function canEdit(opts: { isAdmin: boolean; isAuthor: boolean; status: Status }): boolean {
  return opts.isAdmin || (opts.isAuthor && opts.status === "bekuldve");
}

/** Kik kapnak értesítést egy hozzászólásról: a szerző, a korábbi hozzászólók, és ha nem admin szólt hozzá, az adminok. */
export function commentRecipients(opts: { authorId: string; commenterIds: string[]; adminIds: string[]; actorId: string; actorIsAdmin: boolean }): string[] {
  const set = new Set<string>([opts.authorId, ...opts.commenterIds]);
  if (!opts.actorIsAdmin) for (const id of opts.adminIds) set.add(id);
  set.delete(opts.actorId);
  return [...set];
}
