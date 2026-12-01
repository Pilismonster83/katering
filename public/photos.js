// Fényképek: a telefon kamerájával vagy a galériából; feltöltés előtt kicsinyítjük (max. 1600 px, JPEG).
import { esc, toast } from "./lib.js";

const MAX = 1600;

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    return await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
  } catch {
    return file; // ha a böngésző nem tudja átméretezni, az eredetit küldjük
  }
}

async function upload(blob) {
  let res;
  try {
    res = await fetch("/api/files", { method: "POST", credentials: "same-origin", headers: { "content-type": blob.type || "image/jpeg" }, body: blob });
  } catch {
    throw new Error("Nincs kapcsolat: a fénykép feltöltéséhez internet kell.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Hiba (${res.status})`);
  return data.id;
}

/**
 * Fényképválasztó egy tárolóba. Visszaad: ids() – a feltöltött fájlok azonosítói; busy() – folyik-e feltöltés.
 */
export function photoPicker(root, { max = 6, label = "Fénykép hozzáadása" } = {}) {
  const items = []; // { id, url, pending }
  root.innerHTML = `
    <div class="photos"></div>
    <label class="button photo-btn">${esc(label)}<input type="file" accept="image/*" capture="environment" multiple hidden></label>
    <p class="muted small photo-hint">Legfeljebb ${max} kép.</p>`;
  const list = root.querySelector(".photos");
  const input = root.querySelector("input");
  const draw = () => {
    list.innerHTML = items
      .map((it, i) => `<span class="thumb ${it.pending ? "pending" : ""}"><img src="${it.url}" alt=""><button type="button" class="icon" data-rm="${i}" title="Eltávolítás">✕</button></span>`)
      .join("");
    for (const b of list.querySelectorAll("[data-rm]"))
      b.onclick = () => {
        const [it] = items.splice(Number(b.dataset.rm), 1);
        URL.revokeObjectURL(it.url);
        draw();
      };
    root.querySelector(".photo-btn").hidden = items.length >= max;
  };
  input.onchange = async () => {
    const chosen = [...input.files].slice(0, max - items.length);
    input.value = "";
    for (const f of chosen) {
      const blob = await shrink(f);
      const it = { id: null, url: URL.createObjectURL(blob), pending: true };
      items.push(it);
      draw();
      try {
        it.id = await upload(blob);
        it.pending = false;
      } catch (e) {
        items.splice(items.indexOf(it), 1);
        toast(e.message, "bad");
      }
      draw();
    }
  };
  draw();
  return { ids: () => items.filter((x) => x.id).map((x) => x.id), busy: () => items.some((x) => x.pending) };
}

/** Feltöltött képek megjelenítése (bélyegkép, koppintásra teljes méret). */
export function photoStrip(list) {
  if (!list?.length) return "";
  return `<div class="photos">${list.map((p) => `<a class="thumb" href="/api/files/${p.id}" target="_blank" rel="noopener"><img src="/api/files/${p.id}" alt="fénykép" loading="lazy"></a>`).join("")}</div>`;
}
