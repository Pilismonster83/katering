// A nem megfelelőségi és incidensjelentés fajtái és fajtánkénti mezői (specifikáció 4.12).
export type FieldType = "text" | "textarea" | "bool" | "select";
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: Record<string, string>;
  required?: boolean;
  /** Csak akkor kell, ha egy másik mező értéke ez. */
  showIf?: { key: string; value: unknown };
}

export const KINDS = { nem_megfeleloseg: "Nem megfelelőségi jelentés", incidens: "Incidensjelentés" } as const;
export type Kind = keyof typeof KINDS;

export const SUBTYPES: Record<Kind, Record<string, string>> = {
  nem_megfeleloseg: { tores: "Törés, kár", berendezes: "Berendezés hibája", hiany: "Hiány", tisztasag: "Tisztasági hiba", egyeb: "Egyéb" },
  incidens: { baleset: "Baleset", szomszed: "Szomszéd panasza", vasarloi: "Vásárlói panasz", rendorseg: "Rendőrségi kiszállás", egyeb: "Egyéb" },
};

export const FIELDS: Record<string, FieldDef[]> = {
  "incidens:baleset": [
    { key: "injured", label: "Ki sérült?", type: "select", options: { vendeg: "Vendég", dolgozo: "Dolgozó" }, required: true },
    { key: "injured_name", label: "A sérült neve (ha tudható)", type: "text" },
    { key: "injury", label: "A sérülés leírása", type: "textarea", required: true },
    { key: "first_aid", label: "Elsősegély (mit adtunk)", type: "textarea" },
    { key: "ambulance", label: "Mentőt hívtunk", type: "bool" },
  ],
  "incidens:szomszed": [
    { key: "who", label: "Ki jelezte?", type: "text", required: true },
    { key: "complaint", label: "Mit kifogásolt?", type: "textarea", required: true },
  ],
  "incidens:vasarloi": [
    { key: "complaint", label: "Mit kifogásolt?", type: "textarea", required: true },
    { key: "item", label: "Érintett étel vagy ital", type: "text" },
    { key: "offered", label: "Mit ajánlottunk fel?", type: "textarea" },
    { key: "feedback_requested", label: "A vendég visszajelzést kér", type: "bool" },
    { key: "contact", label: "A vendég elérhetősége", type: "text", showIf: { key: "feedback_requested", value: true } },
    { key: "complaint_book", label: "Bekerült a vásárlók könyvébe", type: "bool" },
  ],
  "incidens:rendorseg": [
    { key: "why", label: "Miért jöttek?", type: "textarea", required: true },
    { key: "officer", label: "Az intézkedő neve", type: "text" },
    { key: "officer_id", label: "Az intézkedő azonosítója", type: "text" },
    { key: "case_number", label: "Ügyszám", type: "text" },
    { key: "requested", label: "Mit kértek?", type: "textarea" },
    { key: "outcome", label: "Mi történt?", type: "textarea" },
  ],
};

/** A balesetek és a rendőrségi esetek részletei csak a vezetőknek (és a rögzítőnek) látszanak. */
export const SENSITIVE = new Set(["incidens:baleset", "incidens:rendorseg"]);

export function cleanFields(kind: Kind, subtype: string, raw: unknown): { fields: Record<string, unknown>; missing: string[] } {
  const defs = FIELDS[`${kind}:${subtype}`] ?? [];
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const fields: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const d of defs) {
    if (d.showIf && src[d.showIf.key] !== d.showIf.value) continue;
    let v = src[d.key];
    if (d.type === "bool") v = v === true || v === "true" || v === "on";
    else if (d.type === "select") v = typeof v === "string" && d.options && v in d.options ? v : null;
    else v = typeof v === "string" ? v.trim().slice(0, 2000) || null : null;
    if (d.required && (v === null || v === "")) missing.push(d.label);
    if (v !== null && v !== false) fields[d.key] = v;
  }
  return { fields, missing };
}

export function fieldText(kind: string, subtype: string, fields: Record<string, unknown>): { label: string; value: string }[] {
  return (FIELDS[`${kind}:${subtype}`] ?? [])
    .filter((d) => fields[d.key] !== undefined)
    .map((d) => ({
      label: d.label.replace(/\?$/, ""),
      value: d.type === "bool" ? (fields[d.key] ? "igen" : "nem") : d.type === "select" ? (d.options?.[fields[d.key] as string] ?? String(fields[d.key])) : String(fields[d.key]),
    }));
}
