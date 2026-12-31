-- 5. ütem: a többi HACCP-napló (M4–M10, M12, áruátvétel) egy közös táblában, naplótípusonkénti mezőkkel.
-- A bejegyzés nem törölhető és nem írható felül (5. fejezet 1. szabály): javítás új sor (corrects_id, indoklással).
-- Az utólagos lépés (lehűtés 2 órás mérése, maradék sorsa, minta megsemmisítése) egyszer, üres mezőbe kerül.
-- A csatolmány gazdája lehet HACCP-napló is (halátvételi okmány, szállítólevél). SQLite-ban a CHECK nem módosítható,
-- ezért a táblát újraépítjük (az adatok megmaradnak; más tábla nem hivatkozik rá).
-- Az eltérés forrása a deviations táblában 'kezi' marad (azt nem építjük újra, mert a selejtezés hivatkozik rá);
-- a kapcsolatot a haccp_logs.deviation_id tartja.
CREATE TABLE attachments_new (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  owner_type    TEXT CHECK (owner_type IN ('naplo', 'jelentes', 'jelentes_kieg', 'haccp')),
  owner_id      TEXT,
  r2_key        TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  name          TEXT
);
INSERT INTO attachments_new SELECT id, unit_id, owner_type, owner_id, r2_key, content_type, size, created_by, created_at, name FROM attachments;
DROP TABLE attachments;
ALTER TABLE attachments_new RENAME TO attachments;
CREATE INDEX attachments_owner ON attachments(owner_type, owner_id);


CREATE TABLE haccp_logs (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  kind             TEXT NOT NULL CHECK (kind IN ('hokezeles', 'lehutes', 'halatvetel', 'halbontas', 'sushirizs', 'fagyasztas', 'olajcsere', 'etelminta', 'homero', 'aruatvetel')),
  occurred_at      TEXT NOT NULL,                      -- az esemény ideje
  recorded_at      TEXT NOT NULL,                      -- a kiszolgáló órája
  late             INTEGER NOT NULL DEFAULT 0,         -- "utólag rögzítve"
  user_id          TEXT REFERENCES users(id),
  shift_id         TEXT REFERENCES shifts(id),
  title            TEXT NOT NULL,                      -- rövid megnevezés (étel, hal, termék, hőmérő)
  data             TEXT NOT NULL,                      -- JSON: a naplótípus mezői
  status           TEXT NOT NULL CHECK (status IN ('megfelelo', 'elteres', 'selejt')),
  problems         TEXT,                               -- JSON: a kiszolgáló által megállapított hibák
  action_taken     TEXT,                               -- kötelező, ha nem megfelelő
  raw_ok           INTEGER,                            -- halátvétel: nyersen adható-e (okmány alapján)
  use_by           TEXT,                               -- "felhasználható eddig" / lejárat / megsemmisítés ideje
  pending          INTEGER NOT NULL DEFAULT 0,         -- utólagos lépésre vár
  due_at           TEXT,                               -- az időzítő lejárta (értesítés)
  due_kind         TEXT CHECK (due_kind IN ('meres', 'ujrameres', 'lejarat', 'megsemmisites')),
  due_notified_at  TEXT,
  followup         TEXT,                               -- JSON: az utólagos lépés mezői
  followup_at      TEXT,
  followup_by      TEXT REFERENCES users(id),
  parent_id        TEXT REFERENCES haccp_logs(id),     -- hal felbontása → halátvétel; újramérés → előző mérés
  deviation_id     TEXT REFERENCES deviations(id),
  corrects_id      TEXT REFERENCES haccp_logs(id),
  correction_reason TEXT,
  client_id        TEXT UNIQUE
);
CREATE INDEX haccp_logs_unit_kind ON haccp_logs(unit_id, kind, occurred_at);
CREATE INDEX haccp_logs_pending ON haccp_logs(unit_id, pending, due_at);
