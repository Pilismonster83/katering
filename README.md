# Katering – Kiskopár HACCP

A Kiskopár Bisztró HACCP eljárásrendjének (HACCP-ER-01) digitális naplója: mobil app a konyhának és pultnak, back-office a vezetőknek. Cím: **https://www.katering.mtb.group**

## Felépítés

| Rész | Megoldás |
|---|---|
| Futtatás | Cloudflare Worker (Hono) + statikus felület (Workers Static Assets) |
| Adatbázis | Cloudflare D1 (`migrations/`) |
| Felület | Build nélküli PWA (`public/`): telefonra telepíthető, egy app mobil és back-office nézettel |
| Belépés – vezetők | Microsoft-fiók (Entra ID, OAuth2 v2.0 + PKCE), az MTB-s tenant (`9fab2fd7-…`), ugyanaz, mint az MTB One-nál; mtb.group és kiskopar.hu fiókok |
| Belépés – dolgozók | Felhasználónév + jelszó (PBKDF2), saját mobilon; első belépéskor kötelező jelszócsere, 5 hibás próbálkozás után 15 perc zárolás |
| Munkamenet | `__Host-` HttpOnly süti, 30 nap, a D1-ben tárolt hash-sel; letiltás vagy jelszó-visszaállítás minden munkamenetet töröl |
| Védelem | CSP, same-origin ellenőrzés minden módosító kérésnél, változásnapló (`audit_log`) |

Szerepkörök (az eljárásrend 3. fejezete szerint): admin, üzletvezető – HACCP-felelős, konyhafelelős, sushi-felelős, műszakvezető pultos, dolgozó. Felhasználót az admin és a HACCP-felelős vehet fel; Microsoft-fiókos felhasználót e-mail cím alapján előre fel kell venni, az első belépéskor kötődik össze a fiókkal.

## Első telepítés (egyszer)

1. **Entra alkalmazásregisztráció** (Entra admin center → App registrations → New):
   - Név: `Katering`, *Accounts in this organizational directory only* (egytenantos)
   - Redirect URI (Web): `https://www.katering.mtb.group/auth/callback` (helyi teszthez: `http://localhost:8787/auth/callback`)
   - Certificates & secrets → új client secret
   - API permissions: `openid`, `profile`, `email` (Microsoft Graph, delegated) – alapból elég
   - Az *Application (client) ID* kerüljön a `wrangler.jsonc` → `ENTRA_CLIENT_ID` mezőbe
2. **D1 adatbázis:** `npx wrangler d1 create katering`, a kapott azonosító a `wrangler.jsonc` → `database_id` mezőbe, majd `npm run db:migrate:remote`.
3. **Titok:** `npx wrangler secret put ENTRA_CLIENT_SECRET` (csak itt, soha ne a repóba vagy chatbe).
4. **Első admin:** a `BOOTSTRAP_ADMIN_EMAILS` változóba a vezetők Microsoft e-mail címe (vesszővel). Első Microsoft-belépéskor admin szerepet kapnak; utána a lista kiüríthető.
5. **Telepítés:** `npm run deploy`. A `www.katering.mtb.group` Custom Domain akkor jön létre, ha az `mtb.group` zóna ugyanabban a Cloudflare-fiókban van.

## Helyi fejlesztés

```bash
npm install
cp .dev.vars.example .dev.vars   # APP_URL=http://localhost:8787
npm run db:migrate:local
npm run dev
```

Első jelszavas felhasználó helyben:

```bash
H=$(node scripts/hash-password.mjs 'legalabb-10-karakter')
npx wrangler d1 execute katering --local --command \
  "INSERT INTO users (id,display_name,auth_method,username,password_hash,role) VALUES ('u-admin','Admin','password','admin','$H','admin')"
```

Ellenőrzés: `npm run typecheck` és `npm test`.
