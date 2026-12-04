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

// ---------------- Formázott leírás ----------------
// A szerkesztő (contenteditable) HTML-jéből csak egy szűk, attribútum nélküli tagkészlet marad meg; hivatkozásnál
// csak http(s)/mailto href. Minden más tag eltűnik (a szövege marad), a script/style tartalma is.

const ALLOWED = new Set(["b", "strong", "i", "em", "u", "ul", "ol", "li", "p", "br", "div", "a"]);
const ENTITY = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i;

function escText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "&") out += ENTITY.test(s.slice(i)) ? "&" : "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === '"') out += "&quot;";
    else out += ch;
  }
  return out;
}

function decodeAttr(v: string): string {
  return v
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function safeHref(raw: string): string | null {
  const v = decodeAttr(raw).trim();
  if (/[\u0000-\u001f\s]/.test(v)) return null;
  if (!/^(https?:\/\/|mailto:)/i.test(v)) return null;
  return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function sanitizeHtml(input: string, max = 20000): string {
  const src = String(input ?? "").slice(0, max * 2).replace(/<(script|style|iframe|object|embed|template|noscript|svg|math)\b[\s\S]*?<\/\1\s*>/gi, "");
  let out = "";
  const open: string[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|<!--[\s\S]*?-->/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out += escText(src.slice(last, m.index));
    last = re.lastIndex;
    if (!m[1]) continue; // megjegyzés
    const tag = m[1].toLowerCase();
    const closing = m[0][1] === "/";
    if (!ALLOWED.has(tag)) continue;
    if (tag === "br") {
      out += "<br>";
      continue;
    }
    if (closing) {
      const idx = open.lastIndexOf(tag);
      if (idx === -1) continue;
      while (open.length > idx) out += `</${open.pop()}>`;
      continue;
    }
    if (tag === "a") {
      const h = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[2]);
      const href = h ? safeHref(h[2] ?? h[3] ?? h[4] ?? "") : null;
      out += href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">` : "<a>";
    } else out += `<${tag}>`;
    open.push(tag);
  }
  out += escText(src.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out.slice(0, max);
}

/** Szöveges kivonat (kereséshez, értesítéshez). */
export function htmlToText(html: string): string {
  return decodeAttr(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
