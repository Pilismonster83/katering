// Jelszó-hash előállítása az első felhasználó kézi felvételéhez (pl. ha még nincs Microsoft-belépés).
// Használat: node scripts/hash-password.mjs 'a-jelszo'
// A kimenet a users.password_hash oszlopba kerül.
const password = process.argv[2];
if (!password || password.length < 10) {
  console.error("Adj meg legalább 10 karakteres jelszót.");
  process.exit(1);
}
const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = new Uint8Array(
  await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256),
);
const b64 = (x) => Buffer.from(x).toString("base64");
console.log(`pbkdf2$sha256$100000$${b64(salt)}$${b64(bits)}`);
