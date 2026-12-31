// Első szuperadmin az ÉLES adatbázisba, amíg a Microsoft-belépés nincs bekötve.
// Csak akkor hoz létre fiókot, ha még nincs jelszavas szuperadmin; meglévő jelszót nem ír felül.
// A jelszó a privát repó futás-összegzésébe kerül, első belépéskor kötelező lecserélni.
// Helyi próba: ELES_LOCAL=1 node scripts/elso-admin.mjs
import { execFileSync } from "node:child_process";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hova = process.env.ELES_LOCAL ? "--local" : "--remote";
const d1 = (...args) =>
  execFileSync("npx", ["wrangler", "d1", "execute", "katering", hova, "--yes", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });

const db = JSON.parse(d1("--json", "--command", "SELECT COUNT(*) AS n FROM users WHERE is_superadmin = 1 AND password_hash IS NOT NULL"))[0].results[0].n;
if (db > 0) {
  console.log("Már van jelszavas szuperadmin, nem készült új fiók.");
  process.exit(0);
}

const abc = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 jel: a maradékképzés nem torzít
const nyers = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => abc[x % abc.length]).join("");
const jelszo = nyers.match(/.{4}/g).join("-");
const hash = execFileSync("node", ["scripts/hash-password.mjs", jelszo], { encoding: "utf8" }).trim();

const file = join(tmpdir(), "elso-admin.sql");
writeFileSync(
  file,
  `INSERT INTO users (id, display_name, auth_method, username, password_hash, must_change_password, is_superadmin)
VALUES ('u-elso-admin', 'Katering Admin', 'password', 'katering.admin', '${hash}', 1, 1);
INSERT INTO memberships (user_id, unit_id, leader_role, work_roles, perms) VALUES ('u-elso-admin', 'kiskopar', 'admin', '[]', '[]');
`,
);
try {
  d1("--file", file);
} finally {
  rmSync(file, { force: true });
}

const szoveg = `### Első belépés\n\nFelhasználónév: \`katering.admin\`\n\nElső jelszó: \`${jelszo}\`\n\nBelépéskor új jelszót kell megadni, ez utána már nem érvényes.\n`;
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, szoveg);
  console.log("Az első admin elkészült, a belépési adatok a futás összegzésében vannak.");
} else {
  console.log(szoveg);
}
