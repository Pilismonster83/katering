-- Fejlesztési kérések a ONE Kérések moduljának mintájára (Ákos kérése, 2026-12-04): formázott leírás és kapcsolódó hivatkozás.
ALTER TABLE dev_requests ADD COLUMN description_format TEXT NOT NULL DEFAULT 'text';  -- text: sima szöveg; html: szűrt, formázott
ALTER TABLE dev_requests ADD COLUMN link_ref TEXT;                                     -- kapcsolódó hivatkozás (link, dokumentum, menü)
