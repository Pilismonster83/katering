-- Vendéglátó egység logója a fejlécben (a kép a felület /units/ mappájában van).
ALTER TABLE units ADD COLUMN logo TEXT;
UPDATE units SET logo = '/units/kiskopar.png' WHERE id = 'kiskopar';
