-- Induló adatok: Kiskopár Bisztró (specifikáció 2.5 és 4.1 pont).
-- A kiegészítő jogokat és a foglalkoztatás formáját az admin állítja be indulás után.
-- A dolgozói fiókoknak nincs jelszava: az első jelszót az admin adja ki a Jogosultságok lapon.

INSERT INTO units (id, name, company, address, felir, opening_hours) VALUES (
  'kiskopar', 'Kiskopár Bisztró', 'Pilis Sales Kft.', '2081 Piliscsaba, Szent István király útja 3.', 'AB4665934',
  '{"1":null,"2":null,"3":["12:00","23:00"],"4":["12:00","23:00"],"5":["12:00","23:30"],"6":["12:00","23:30"],"7":["12:00","20:00"]}'
);

INSERT INTO users (id, display_name, auth_method, email, username, is_superadmin, must_change_password) VALUES
  ('u-szeles-akos',     'Széles Ákos',     'm365', 'akos.szeles@mtb.group',     NULL, 1, 0),
  ('u-farkas-gyorgy',   'Farkas György',   'm365', 'hello@kiskopar.hu',         NULL, 0, 0),
  ('u-gebei-hajnalka',  'Gebei Hajnalka',  'm365', 'hajnalka.gebei@mtb.group',  NULL, 0, 0),
  ('u-farkas-nikolett', 'Farkas Nikolett', 'password', NULL, 'farkas.nikolett', 0, 1),
  ('u-kotyuk-beatrix',  'Kótyuk Beatrix',  'password', NULL, 'kotyuk.beatrix',  0, 1),
  ('u-szabo-barnabas',  'Szabó Barnabás',  'password', NULL, 'szabo.barnabas',  0, 1),
  ('u-thuma-zsofia',    'Thuma Zsófia',    'password', NULL, 'thuma.zsofia',    0, 1),
  ('u-thuma-emese',     'Thuma Emese',     'password', NULL, 'thuma.emese',     0, 1),
  ('u-santa-klaudia',   'Sánta Klaudia',   'password', NULL, 'santa.klaudia',   0, 1);

INSERT INTO memberships (user_id, unit_id, leader_role, work_roles, perms) VALUES
  ('u-szeles-akos',     'kiskopar', NULL,       '[]', '[]'),
  ('u-farkas-gyorgy',   'kiskopar', 'admin',    '[]', '[]'),
  ('u-gebei-hajnalka',  'kiskopar', 'konyvelo', '[]', '[]'),
  ('u-farkas-nikolett', 'kiskopar', NULL, '["pultos","szakacs"]', '[]'),
  ('u-kotyuk-beatrix',  'kiskopar', NULL, '["szakacs"]', '[]'),
  ('u-szabo-barnabas',  'kiskopar', NULL, '["pultos"]', '[]'),
  ('u-thuma-zsofia',    'kiskopar', NULL, '["pultos"]', '[]'),
  ('u-thuma-emese',     'kiskopar', NULL, '["pultos"]', '[]'),
  ('u-santa-klaudia',   'kiskopar', NULL, '["pultos"]', '[]');

-- Induló berendezéslista (4.1). H3: 0–2 °C az eljárásrend szerint; halnál 5 °C fölött selejt.
INSERT INTO equipment (id, unit_id, code, kind, area, location, name, contents, min_c, max_c, discard_above_c, sort) VALUES
  ('eq-h1', 'kiskopar', 'H1', 'huto',      'konyha', 'konyha',      'pulthűtő',                       'húspogácsa, felvágott', 0, 5, 10, 1),
  ('eq-h2', 'kiskopar', 'H2', 'huto',      'konyha', 'konyha',      'feltéthűtő',                     'készétel, tejtermék',   0, 5, 10, 2),
  ('eq-h3', 'kiskopar', 'H3', 'huto',      'konyha', 'konyha',      'kis hűtő',                       'csak hal',              0, 2, 5,  3),
  ('eq-f1', 'kiskopar', 'F1', 'fagyaszto', 'konyha', 'konyha',      'álló fagyasztó',                 'mirelit tészta, köret', NULL, -18, NULL, 4),
  ('eq-f2', 'kiskopar', 'F2', 'fagyaszto', 'konyha', 'előkészítő',  'fekvő fagyasztóláda',            'húsok',                 NULL, -18, NULL, 5),
  ('eq-h4', 'kiskopar', 'H4', 'huto',      'konyha', 'előkészítő',  'álló kombinált gép hűtőrésze',   'tisztázandó',           0, 5, 10, 6),
  ('eq-f3', 'kiskopar', 'F3', 'fagyaszto', 'konyha', 'előkészítő',  'kombinált gép fagyasztó része',  'tisztázandó',           NULL, -18, NULL, 7),
  ('eq-h5', 'kiskopar', 'H5', 'huto',      'konyha', 'előkészítő',  'álló üveges hűtő',               'zöldség',               0, 5, 10, 8);

INSERT INTO settings (unit_id, key, value) VALUES
  ('kiskopar', 'ertesites_ismetles_perc', '10'),
  ('kiskopar', 'muszak_elotti_emlekezteto_orak', '[12, 1]'),
  ('kiskopar', 'reakcioido_kimutatas', 'false'),
  ('kiskopar', 'pultos_kezdes_perc_nyitas_elott', '30'),
  ('kiskopar', 'szakacs_kezdes_perc_nyitas_elott', '60'),
  ('kiskopar', 'ottfelejtett_muszak_ora_zaras_utan', '3');
