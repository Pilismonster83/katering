// Az éles D1 azonosítóját (ID környezeti változó) írja a wrangler.jsonc felső szintű blokkjába.
// Az env.teszt blokkhoz nem nyúl. Csak a telepítő folyamat hívja, a módosítás nem kerül commitba.
import { readFileSync, writeFileSync } from "node:fs";

const id = process.env.ID;
if (!/^[0-9a-f-]{36}$/.test(id ?? "")) throw new Error("Érvénytelen D1 azonosító");
const s = readFileSync("wrangler.jsonc", "utf8");
const helyorzo = "00000000-0000-0000-0000-000000000000";
const j = s.indexOf(helyorzo);
if (j < 0 || j > s.indexOf('"teszt"')) throw new Error("Az éles helyőrző nem található");
writeFileSync("wrangler.jsonc", s.slice(0, j) + id + s.slice(j + helyorzo.length));
