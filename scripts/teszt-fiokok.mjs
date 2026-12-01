// Jelszavas próbafiókok a TESZTPÉLDÁNYHOZ (katering-teszt). Éles adatbázison ne futtasd!
// Használat: npm run teszt:fiokok
// Véletlen jelszavakat készít, beírja őket a katering-teszt D1-be, és csak ezen a gépen írja ki.
// Újrafuttatva új jelszavakat ad (a régi munkamenetek megmaradnak, a backoffice-ból visszavonhatók).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";

const enc = new TextEncoder();
const b64 = (x) => Buffer.from(x).toString("base64");
async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256),
  );
  return `pbkdf2$sha256$100000$${b64(salt)}$${b64(bits)}`;
}
function newPassword() {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(12));
  const s = Array.from(r, (x) => abc[x % abc.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
// TESZT_ELSO_CSERE=1: első belépéskor kötelező jelszócsere (pl. ha a jelszó a GitHub-futás összegzésébe kerül).
const MUST = process.env.TESZT_ELSO_CSERE ? 1 : 0;
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Vezetői próbafiók (szuperadmin, mobilon is dolgozhat), és három induló dolgozó.
const accounts = [
  { id: "u-teszt-admin", username: "tesztadmin", name: "Teszt Admin (vezető)", create: true },
  { id: "u-farkas-nikolett", username: "farkas.nikolett", name: "Farkas Nikolett – pultos + szakács" },
  { id: "u-kotyuk-beatrix", username: "kotyuk.beatrix", name: "Kótyuk Beatrix – szakács" },
  { id: "u-thuma-zsofia", username: "thuma.zsofia", name: "Thuma Zsófia – pultos" },
];

const sql = [];
const out = [];
for (const a of accounts) {
  const pw = newPassword();
  const h = await hash(pw);
  if (a.create) {
    sql.push(
      `INSERT INTO users (id, display_name, auth_method, username, password_hash, must_change_password, is_superadmin)
       VALUES (${q(a.id)}, 'Teszt Admin', 'password', ${q(a.username)}, ${q(h)}, ${MUST}, 1)
       ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, must_change_password = ${MUST}, is_superadmin = 1, active = 1;`,
      `INSERT INTO memberships (user_id, unit_id, leader_role, work_roles, perms)
       VALUES (${q(a.id)}, 'kiskopar', 'admin', '["pultos","szakacs"]', '["kombinalt"]')
       ON CONFLICT(user_id, unit_id) DO UPDATE SET leader_role = 'admin', work_roles = excluded.work_roles, perms = excluded.perms;`,
    );
  } else {
    sql.push(`UPDATE users SET password_hash = ${q(h)}, must_change_password = ${MUST} WHERE id = ${q(a.id)};`);
  }
  sql.push(`DELETE FROM login_failures WHERE username = ${q(a.username)};`);
  out.push([a.name, a.username, pw]);
}

mkdirSync(".wrangler", { recursive: true });
const file = ".wrangler/teszt-fiokok.sql";
writeFileSync(file, sql.join("\n"));
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "katering-teszt", "--env", "teszt", process.env.TESZT_LOCAL ? "--local" : "--remote", "--yes", "--file", file], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
} finally {
  rmSync(file, { force: true });
}

console.log("\nPróbafiókok (csak ezen a gépen látszanak, chatbe ne másold):\n");
for (const [name, user, pw] of out) console.log(`  ${name.padEnd(36)} ${user.padEnd(18)} ${pw}`);
console.log("");

// GitHub Actions: a privát repó futás-összegzésébe (csak a repó tulajdonosa látja).
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import("node:fs");
  const rows = out.map(([n, u, p]) => `| ${n} | \`${u}\` | \`${p}\` |`).join("\n");
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Próbafiókok\n\n| Név | Felhasználónév | Első jelszó |\n|---|---|---|\n${rows}\n\n` +
      (MUST ? "Első belépéskor új jelszót kell megadni, így ezek a jelszavak utána már nem érvényesek.\n" : ""),
  );
}
