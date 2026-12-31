// Egyszerű, folyó szöveges PDF-készítő (A4, magyar ékezetek): címsor, mezők, bekezdések, képek, oldaltörés, lábléc.
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Fonts } from "./scrap";

const W = 595.28;
const H = 841.89;
const M = 48;
const GREY = rgb(0.42, 0.44, 0.47);

export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= width || !line) line = t;
      else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

export class PdfDoc {
  doc!: PDFDocument;
  f!: PDFFont;
  b!: PDFFont;
  page!: PDFPage;
  y = H - M;

  static async create(fonts: Fonts, title: string, author: string): Promise<PdfDoc> {
    const p = new PdfDoc();
    p.doc = await PDFDocument.create();
    p.doc.registerFontkit(fontkit);
    p.f = await p.doc.embedFont(fonts.regular, { subset: true });
    p.b = await p.doc.embedFont(fonts.bold, { subset: true });
    p.doc.setTitle(title);
    p.doc.setAuthor(author);
    p.doc.setCreator("Katering HACCP");
    p.newPage();
    return p;
  }

  newPage() {
    this.page = this.doc.addPage([W, H]);
    this.y = H - M;
  }
  need(h: number) {
    if (this.y - h < M + 30) this.newPage();
  }
  text(s: string, x: number, size = 10, font = this.f, color = rgb(0, 0, 0)) {
    this.page.drawText(s, { x, y: this.y, size, font, color });
  }
  right(s: string, xr: number, size = 10, font = this.f) {
    this.page.drawText(s, { x: xr - font.widthOfTextAtSize(s, size), y: this.y, size, font });
  }

  header(left: string, sub: string, rightText: string, title: string) {
    this.text(left, M, 10, this.b);
    this.right(rightText, W - M, 10, this.b);
    this.y -= 13;
    if (sub) this.text(sub, M, 9, this.f, GREY);
    this.y -= 28;
    for (const l of wrapText(title, this.b, 18, W - 2 * M)) {
      this.text(l, M, 18, this.b);
      this.y -= 22;
    }
    this.y += 14;
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 1.5 });
    this.y -= 22;
  }

  field(label: string, value: string) {
    const lines = wrapText(value || "–", this.f, 10, W - 2 * M - 150);
    const labels = wrapText(label, this.f, 9, 140);
    this.need(Math.max(lines.length, labels.length) * 13 + 4);
    const top = this.y;
    for (const l of labels) {
      this.text(l, M, 9, this.f, GREY);
      this.y -= 12;
    }
    const after = this.y;
    this.y = top;
    for (const l of lines) {
      this.text(l, M + 150, 10);
      this.y -= 13;
    }
    this.y = Math.min(this.y, after) - 3;
  }

  section(title: string) {
    this.y -= 8;
    this.need(30);
    this.text(title, M, 11, this.b);
    this.y -= 18;
  }

  paragraph(s: string, size = 10, color = rgb(0, 0, 0)) {
    for (const l of wrapText(s, this.f, size, W - 2 * M)) {
      this.need(size + 4);
      this.text(l, M, size, this.f, color);
      this.y -= size + 3;
    }
  }

  note(s: string) {
    this.paragraph(s, 8.5, GREY);
  }

  async image(bytes: Uint8Array, type: string, caption?: string) {
    let img: PDFImage;
    try {
      img = type === "image/png" ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes);
    } catch {
      this.note(`(${caption ?? "kép"}: ez a formátum nem jeleníthető meg a PDF-ben)`);
      return;
    }
    const maxW = W - 2 * M;
    const maxH = 330;
    const s = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * s;
    const h = img.height * s;
    this.need(h + 20);
    this.page.drawImage(img, { x: M, y: this.y - h, width: w, height: h });
    this.y -= h + 6;
    if (caption) {
      this.text(caption, M, 8, this.f, GREY);
      this.y -= 14;
    }
  }

  async save(footer: string): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => p.drawText(`${footer} · ${i + 1}/${pages.length} oldal`, { x: M, y: M - 20, size: 8, font: this.f, color: GREY }));
    return this.doc.save();
  }
}
