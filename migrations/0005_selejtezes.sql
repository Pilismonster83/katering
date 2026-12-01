-- Selejtezési jegyzőkönyv: az eltérésből (vagy önállóan) felvett selejtezés, a könyvelés felé leírási bizonylat.
-- Menet: a pultos vagy szakács rögzíti → az admin (üzletvezető vagy ügyvezető) hitelesíti, ekkor sorszámot kap →
-- az app e-mailben elküldi a PDF-et a beállított címzetteknek. Árat nem rögzítünk: az értéket a könyvelés (MTB One) adja.
CREATE TABLE scrap_reports (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  number        TEXT,                       -- SJ-ÉÉÉÉ-NNN, hitelesítéskor
  deviation_id  TEXT REFERENCES deviations(id),
  occurred_at   TEXT NOT NULL,
  location      TEXT,
  reason        TEXT NOT NULL,
  method        TEXT NOT NULL,              -- a megsemmisítés módja
  note          TEXT,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  status        TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'lezart')),
  closed_by     TEXT REFERENCES users(id),  -- hitelesítette (admin)
  closed_at     TEXT,
  mail_status   TEXT NOT NULL DEFAULT 'nincs' CHECK (mail_status IN ('nincs', 'elkuldve', 'hiba', 'nincs_beallitva')),
  mail_at       TEXT,
  mail_to       TEXT,
  mail_error    TEXT,
  UNIQUE (unit_id, number)
);
CREATE INDEX scrap_reports_unit ON scrap_reports(unit_id, status, occurred_at);

CREATE TABLE scrap_items (
  id          TEXT PRIMARY KEY,
  report_id   TEXT NOT NULL REFERENCES scrap_reports(id) ON DELETE CASCADE,
  sort        INTEGER NOT NULL,
  product     TEXT NOT NULL,
  quantity    REAL NOT NULL CHECK (quantity > 0),
  unit        TEXT NOT NULL
);
CREATE INDEX scrap_items_report ON scrap_items(report_id, sort);

INSERT INTO settings (unit_id, key, value) VALUES
  ('kiskopar', 'selejt_jkv_cimzettek', '["finance@mtb.group", "hello@kiskopar.hu"]'),
  ('kiskopar', 'selejt_jkv_felado', '"hello@kiskopar.hu"');
