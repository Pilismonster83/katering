-- Tudástár-frissítés (Ákos döntése, 2026-12-07; HACCP-ER-01 11., 12., 13., 16. fejezet):
-- • vásárolt, hűtött húspogácsa a beérkezés napján, érintetlenül fagyasztható (szigorú feltételekkel);
-- • tojás: átvételkor ép, tiszta héj; mosatlanul tárolva; mosás csak közvetlenül feltörés előtt.
-- REPLACE: ha a kártyát a backoffice-ban már átírták, és a régi mondat nincs benne, nem változik.

UPDATE knowledge_cards SET body = REPLACE(body, 'süteményt, alaplevet. Adagolva, csomagolva, felcímkézve.

**Pelmenyi', 'süteményt, alaplevet. Adagolva, csomagolva, felcímkézve. Ezen felül a
vásárolt, hűtött húspogácsát, szigorú feltételekkel (lásd lent).

**Pelmenyi'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-08' OR id LIKE '%~sz-08') AND instr(body, 'süteményt, alaplevet. Adagolva, csomagolva, felcímkézve.

**Pelmenyi') > 0;
UPDATE knowledge_cards SET body = REPLACE(body, 'fejezet), nyersen vagy félkészen soha.

**Mit nem szabad?**

- **Nyers darált húst lefagyasztani tilos.** Ez a vásárolt, hűtött húspogácsára is vonatkozik: azt hűtve, a lejáratán belül használjuk fel, vagy **gyárilag fagyasztott** pogácsát rendelünk.', 'fejezet), nyersen vagy félkészen soha.

**Vásárolt, hűtött húspogácsa — csak a beérkezés napján, érintetlenül.** A burgert mindig teljesen átsütjük, ezért a pogácsa lefagyasztható, ha **mind** teljesül:

1. **A beérkezés napján**, az átvétel után fagyasztjuk, és a lejáratig még **legalább 3 nap** van hátra.
2. Csak **bontatlan vagy a hűtőből közvetlenül kivett, érintetlen** pogácsa. Ami a pulthűtőbe vagy a pultra kikerült, az már nem.
3. A gyártói címke nem tiltja a fagyasztást („fagyasztásra nem alkalmas”, „lefagyasztani tilos”).
4. Adagolva, laposan, sütőpapírral elválasztva; a címkén a fagyasztás dátuma mellett az **eredeti lejárat** és a **szállítólevél száma** is; beírjuk az M8 nyilvántartásba.
5. Legfeljebb **1 hónapig** tároljuk.
6. **Hűtőben** engedjük fel, felengedés után **24 órán belül** felhasználjuk, **mindig teljesen átsütve (legalább 75 °C)**. Visszafagyasztani tilos.

**Mit nem szabad?**

- **Nyers darált húst lefagyasztani tilos**, a fenti húspogácsa-szabály kivételével. **A nap végén megmaradt, pultra vagy pulthűtőbe már kikerült pogácsát nem fagyasztjuk:** hűtve, a lejáratán belül használjuk fel, vagy selejt.'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-08' OR id LIKE '%~sz-08') AND instr(body, 'fejezet), nyersen vagy félkészen soha.

**Mit nem szabad?**

- **Nyers darált húst lefagyasztani tilos.** Ez a vásárolt, hűtött húspogácsára is vonatkozik: azt hűtve, a lejáratán belül használjuk fel, vagy **gyárilag fagyasztott** pogácsát rendelünk.') > 0;
UPDATE knowledge_cards SET body = REPLACE(body, 'megállapított idő): pelmenyi 1 hónap · buci', 'megállapított idő): pelmenyi 1 hónap · vásárolt húspogácsa 1 hónap · buci'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-08' OR id LIKE '%~sz-08') AND instr(body, 'megállapított idő): pelmenyi 1 hónap · buci') > 0;
UPDATE knowledge_cards SET body = REPLACE(body, '4. **Csomagolás:** ép, tiszta, nem felfúvódott, nem ázott.', '4. **Csomagolás:** ép, tiszta, nem felfúvódott, nem ázott. **Tojás:** ép, tiszta, bélyegzett héj; repedt, törött vagy szennyezett (ürülékes, tollas) tojást nem veszünk át.'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-03' OR id LIKE '%~sz-03') AND instr(body, '4. **Csomagolás:** ép, tiszta, nem felfúvódott, nem ázott.') > 0;
UPDATE knowledge_cards SET body = REPLACE(body, '- **Fent a kész, lent a nyers.** Nyers hús, baromfi, hal mindig a legalsó polcon, tálcán, hogy ne csöpöghessen semmire.', '- **Fent a kész, lent a nyers.** Nyers hús, baromfi, hal mindig a legalsó polcon, tálcán, hogy ne csöpöghessen semmire.
- **Tojás:** az eredeti tálcájában, hűtőben, a kész ételektől elkülönítve, a nyers áru szintjén tároljuk. **Átvételkor és tárolás előtt nem mossuk meg:** a mosás leoldja a héj természetes védőrétegét, és a nedves héjon át a baktériumok (Salmonella) bejuthatnak a tojás belsejébe. Megmosott tojást nem teszünk vissza a hűtőbe.'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-04' OR id LIKE '%~sz-04') AND instr(body, '- **Fent a kész, lent a nyers.** Nyers hús, baromfi, hal mindig a legalsó polcon, tálcán, hogy ne csöpöghessen semmire.') > 0;
UPDATE knowledge_cards SET body = REPLACE(body, '- **Tojás:** csak ép héjú. A feltört tojást azonnal felhasználod; feltörés után kezet mosol.', '- **Tojás:** csak ép héjú. **Mosni csak közvetlenül feltörés előtt szabad**, és csak ha a héj láthatóan szennyezett: folyó, langyos ivóvízben (melegebb legyen, mint a tojás), a mosogató erre kijelölt részén, áztatás nélkül, majd azonnal feltöröd. A feltört tojást azonnal felhasználod; feltörés után kezet mosol.'), updated_at = '2026-12-07T10:00:00Z'
 WHERE (id = 'sz-05' OR id LIKE '%~sz-05') AND instr(body, '- **Tojás:** csak ép héjú. A feltört tojást azonnal felhasználod; feltörés után kezet mosol.') > 0;
