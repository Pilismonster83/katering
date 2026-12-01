// HACCP szabályok a hűtőnaplóhoz (eljárásrend 9. fejezet, CCP 1).

export interface Limits {
  kind: "huto" | "fagyaszto";
  min_c: number | null;
  max_c: number | null;
  discard_above_c: number | null;
}

export type MeasurementStatus = "megfelelo" | "elteres" | "selejt";

export interface Evaluation {
  status: MeasurementStatus;
  /** Rövid, a dolgozónak szóló teendő (a 9. fejezet helyesbítő tevékenysége). */
  guidance: string | null;
  /** Ha újramérés kell, hány perc múlva. */
  recheckMinutes: number | null;
}

export const RECHECK_MINUTES = 60;

function fmt(n: number): string {
  return n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });
}

export function limitText(l: Limits): string {
  if (l.min_c !== null && l.max_c !== null) return `${fmt(l.min_c)} – ${fmt(l.max_c)} °C`;
  if (l.max_c !== null) return `≤ ${fmt(l.max_c)} °C`;
  if (l.min_c !== null) return `≥ ${fmt(l.min_c)} °C`;
  return "nincs megadva";
}

export function evaluate(value: number, l: Limits): Evaluation {
  const aboveMax = l.max_c !== null && value > l.max_c;
  const belowMin = l.min_c !== null && value < l.min_c;

  if (!aboveMax && !belowMin) return { status: "megfelelo", guidance: null, recheckMinutes: null };

  if (l.kind === "fagyaszto") {
    if (belowMin) {
      return { status: "elteres", guidance: "A fagyasztó a beállított tartomány alatt van. Ellenőrizd a beállítást.", recheckMinutes: RECHECK_MINUTES };
    }
    return {
      status: "elteres",
      guidance:
        "A fagyasztó melegebb −18 °C-nál. Ellenőrizd az ajtót, a terhelést és a beállítást, 1 óra múlva mérd újra. " +
        "Ha az áru felengedett: NEM fagyasztható vissza – 24 órán belül hőkezelve felhasználni, vagy selejt. Szólj a műszak felelősének.",
      recheckMinutes: RECHECK_MINUTES,
    };
  }

  // Hűtő
  if (belowMin) {
    return {
      status: "elteres",
      guidance: "A hűtő a megengedett tartomány alatt van (fagyhat). Ellenőrizd a beállítást, 1 óra múlva mérd újra.",
      recheckMinutes: RECHECK_MINUTES,
    };
  }
  if (l.discard_above_c !== null && value > l.discard_above_c) {
    return {
      status: "selejt",
      guidance:
        `A termék ${fmt(l.discard_above_c)} °C fölött volt: SELEJT. Különítsd el „NEM KIADHATÓ” jelöléssel, ` +
        "az árut helyezd át működő hűtőbe, értesítsd a műszak felelősét és a szervizt.",
      recheckMinutes: null,
    };
  }
  return {
    status: "elteres",
    guidance:
      "A hűtő a határérték fölött van. Ellenőrizd az ajtót, a terhelést és a beállítást, és 1 óra múlva mérd újra. " +
      "Ha nem javul: az árut helyezd át, és mérd meg a maghőmérsékletét. Ha nem tudható, mióta meleg: selejt.",
    recheckMinutes: RECHECK_MINUTES,
  };
}
