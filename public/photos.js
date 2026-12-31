// Csatolmányok: kép (kamera, galéria, képernyőfotó) vagy PDF. Feltölthető tallózással, behúzással vagy beillesztéssel.
// A képeket feltöltés előtt kicsinyítjük (max. 1600 px); a PDF változatlanul megy fel.
import { esc, toast } from "./lib.js";

const MAX = 1600;
const MAX_BYTES = 10 * 1024 * 1024;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const isImage = (t) => String(t || "").startsWith("image/");

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    // Kicsi, már jó formátumú kép (pl. képernyőfotó PNG-ben): marad az eredeti, hogy a szöveg éles legyen.
    if (s === 1 && file.size < 2 * 1024 * 1024 && OK_TYPES.includes(file.type)) {
      bmp.close?.();
      return file;
    }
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

async function upload(blob, name) {
  let res;
  try {
    res = await fetch("/api/files", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": blob.type || "application/octet-stream", "x-file-name": encodeURIComponent(name || "") },
      body: blob,
    });
  } catch {
    throw new Error("Nincs kapcsolat: a feltöltéshez internet kell.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Hiba (${res.status})`);
  return data.id;
}

const pasteName = (type) => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `kepernyofoto-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${type === "image/png" ? "png" : "jpg"}`;
};

/**
 * Fájlfeltöltő mező egy tárolóba: tallózás (telefonon kamera is), behúzás, beillesztés (Ctrl+V vagy a Beillesztés gomb).
 * Visszaad: ids() – a feltöltött fájlok azonosítói; busy() – folyik-e feltöltés.
 */
export function photoPicker(root, { max = 6 } = {}) {
  const items = []; // { id, url, name, type, pending }
  const canRead = !!navigator.clipboard?.read;
  root.innerHTML = `
    <div class="dropzone" tabindex="0">
      <p class="dz-title">Fájl feltöltése</p>
      <p class="muted small dz-hint">Húzd ide a fájlt, illeszd be a képernyőfotót (Ctrl+V), vagy válassz:</p>
      <div class="dz-buttons">
        <label class="button secondary">Tallózás<input type="file" accept="image/*,application/pdf" multiple hidden></label>
        <label class="button secondary cam">Fénykép<input type="file" accept="image/*" capture="environment" hidden></label>
        ${canRead ? `<button type="button" class="secondary" data-paste>Beillesztés</button>` : ""}
      </div>
      <p class="muted small">Kép vagy PDF, legfeljebb ${max} db, egyenként max. 10 MB.</p>
    </div>
    <div class="photos"></div>`;
  const zone = root.querySelector(".dropzone");
  const list = root.querySelector(".photos");

  const draw = () => {
    list.innerHTML = items
      .map(
        (it, i) =>
          `<span class="thumb ${it.pending ? "pending" : ""} ${isImage(it.type) ? "" : "doc"}">${
            isImage(it.type) ? `<img src="${it.url}" alt="">` : `<span class="doc-label"><b>PDF</b><span>${esc(it.name || "dokumentum")}</span></span>`
          }<button type="button" class="icon" data-rm="${i}" title="Eltávolítás">✕</button></span>`,
      )
      .join("");
    for (const b of list.querySelectorAll("[data-rm]"))
      b.onclick = () => {
        const [it] = items.splice(Number(b.dataset.rm), 1);
        if (it.url) URL.revokeObjectURL(it.url);
        draw();
      };
    zone.hidden = items.length >= max;
  };

  const add = async (files) => {
    const chosen = [...files].slice(0, max - items.length);
    if (files.length > chosen.length) toast(`Legfeljebb ${max} fájl csatolható.`, "warn");
    for (const f of chosen) {
      const type = f.type || "";
      if (!isImage(type) && type !== "application/pdf") {
        toast(`${f.name || "A fájl"}: csak kép vagy PDF tölthető fel.`, "bad");
        continue;
      }
      const blob = isImage(type) ? await shrink(f) : f;
      if (blob.size > MAX_BYTES) {
        toast(`${f.name || "A fájl"} túl nagy (legfeljebb 10 MB).`, "bad");
        continue;
      }
      const name = f.name && f.name !== "image.png" ? f.name : pasteName(blob.type);
      const it = { id: null, url: isImage(blob.type) ? URL.createObjectURL(blob) : null, name, type: blob.type || type, pending: true };
      items.push(it);
      draw();
      try {
        it.id = await upload(blob, name);
        it.pending = false;
      } catch (e) {
        items.splice(items.indexOf(it), 1);
        if (it.url) URL.revokeObjectURL(it.url);
        toast(e.message, "bad");
      }
      draw();
    }
  };

  for (const input of root.querySelectorAll("input[type=file]"))
    input.onchange = () => {
      const files = [...input.files];
      input.value = "";
      add(files);
    };

  // Behúzás
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    if (e.dataTransfer?.files?.length) add(e.dataTransfer.files);
  });

  // Beillesztés billentyűvel (Ctrl+V / Cmd+V, telefonon a szövegmező „Beillesztés” menüje) az oldal bármely pontján.
  const onPaste = (e) => {
    if (!root.isConnected) return document.removeEventListener("paste", onPaste);
    const files = [...(e.clipboardData?.files || [])].filter((f) => isImage(f.type) || f.type === "application/pdf");
    if (!files.length) return;
    // Ha szövegmezőbe szöveg is jön (pl. Wordből), a szöveg menjen a mezőbe, kép ne.
    const t = e.target;
    const inText = t && (t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && t.type !== "file"));
    if (inText && e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    add(files);
  };
  document.addEventListener("paste", onPaste);

  // Beillesztés gombbal (telefonon nincs Ctrl+V): a vágólap olvasása, a böngésző engedélyt kérhet.
  root.querySelector("[data-paste]")?.addEventListener("click", async () => {
    try {
      const out = [];
      for (const ci of await navigator.clipboard.read()) {
        const type = ci.types.find((t) => isImage(t) || t === "application/pdf");
        if (type) {
          const b = await ci.getType(type);
          out.push(new File([b], pasteName(type), { type }));
        }
      }
      if (out.length) add(out);
      else toast("A vágólapon nincs kép. Készíts képernyőfotót, másold, majd próbáld újra.", "warn");
    } catch {
      toast("A vágólapot nem sikerült olvasni. Engedélyezd a böngészőben, vagy használd a Tallózást.", "warn");
    }
  });

  draw();
  return { ids: () => items.filter((x) => x.id).map((x) => x.id), busy: () => items.some((x) => x.pending) };
}

/** Feltöltött csatolmányok megjelenítése (képnél bélyegkép, PDF-nél fájlnév; koppintásra megnyílik). */
export function photoStrip(list) {
  if (!list?.length) return "";
  return `<div class="photos">${list
    .map((p) =>
      isImage(p.contentType ?? "image/")
        ? `<a class="thumb" href="/api/files/${p.id}" target="_blank" rel="noopener"><img src="/api/files/${p.id}" alt="fénykép" loading="lazy"></a>`
        : `<a class="thumb doc" href="/api/files/${p.id}" target="_blank" rel="noopener" title="${esc(p.name || "")}"><span class="doc-label"><b>PDF</b><span>${esc(p.name || "dokumentum")}</span></span></a>`,
    )
    .join("")}</div>`;
}
